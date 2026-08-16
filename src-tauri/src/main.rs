// SeekCode — Tauri shell (the successor of the Electron main process).
//
// Responsibilities:
//   - boot the DeepSeek Harness (dsh --profile web) as a managed child
//     process via the bundled Node sidecar (see harness.rs);
//   - present its UI in a native macOS window (overlay title bar, traffic
//     lights over the page);
//   - own app lifecycle: single instance, graceful quit, restart with backoff;
//   - dev affordances: smoke mode (SEEKCODE_SMOKE=1) and screenshots
//     (SEEKCODE_SCREENSHOT=<path>).

// The legacy `objc`/`block` crates emit cosmetic `unexpected_cfgs` warnings.
#![allow(unexpected_cfgs)]

mod dsh_home_lock;
mod harness;
mod menu;
mod runtime;

use std::env;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use dsh_home_lock::DshHomeLock;
use harness::{Event, HarnessConfig, HarnessSupervisor, SupervisorHandle};
use tauri::menu::MenuEvent;
use tauri::webview::PageLoadEvent;
use tauri::{
	AppHandle, LogicalPosition, Manager, Position, RunEvent, TitleBarStyle, WebviewUrl,
	WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Where the harness keeps user data; override with SEEKCODE_DSH_HOME.
const DEFAULT_DSH_HOME_NAME: &str = ".dsh";
/// Loading page (also shipped as `web/index.html` via `build.frontendDist`).
///
/// The window's fallback start page is a `data:` URL instead of the tauri://
/// custom protocol: navigating away from a custom-protocol page while its
/// scheme task is still in flight makes wry raise an Objective-C exception
/// ("Rust cannot catch foreign exceptions"). `data:` loads are plain WebKit
/// loads — cancellation is harmless.
const LOADING_HTML: &str = include_str!("../../web/index.html");

/// Injected into every page before it loads: forbid document-level
/// overscroll (`overscroll-behavior: none`) so the page can never be
/// rubber-banded past its bounds, revealing what is behind it.
/// Complements the native fix in [`disable_webview_rubber_band`].
const OVERSCROLL_SCRIPT: &str = r#"
(function () {
	function add() {
		var d = document;
		var s = d.createElement("style");
		s.setAttribute("data-seekcode", "overscroll");
		s.textContent = "html,body{overscroll-behavior:none !important;}";
		(d.head || d.documentElement).appendChild(s);
	}
	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", add);
	} else {
		add();
	}
})();
"#;

/// Injected into every page: turns the sidebar's brand row (the "DeepSeek
/// Harness" wordmark at the top of the sidebar) and the conversation header
/// (the top strip of the center column) into native window drag handles via
/// Tauri's `data-tauri-drag-region` contract. The window uses an overlay
/// title bar with no native titlebar to grab, so the page must provide its
/// own grab surface.
///
/// The regions are located structurally (aria-labels / slot markers) instead
/// of by hashed CSS module class, so the script survives harness UI updates:
///   - the brand row is the parent of the "new session" brand button (and of
///     the sidebar collapse toggle — both live directly inside the row,
///     Tooltip clones without a wrapper). The brand button is told apart from
///     the identically-labelled "new session" action button by its wordmark
///     svg (`viewBox="0 0 182 24"`),
///   - the whole sidebar root is marked too, covering its top padding around
///     the logo row; content and footer siblings explicitly block dragging,
///     and
///   - the conversation header is the `conversation.session.header` slot
///     outlet (`div[data-slot=...]`, `display:contents`).
///
/// `deep` lets any non-interactive part of a region drag the window, while
/// Tauri's handler keeps plain buttons/links/inputs clickable. The brand
/// button itself also carries the attribute, so it acts as a drag region
/// too: press-and-drag on the wordmark moves the window, while a plain click
/// still starts a new session. The workspace/session list and footer are
/// explicitly excluded, so only the top strip moves the window. A
/// MutationObserver re-applies the attributes after React re-renders; the rAF
/// throttle keeps it cheap on chat-heavy pages.
const DRAG_REGION_SCRIPT: &str = r#"
(function () {
	var ATTR = "data-tauri-drag-region";
	var NEW_SESSION_LABELS = ["新建会话", "New session"];
	var TOGGLE_LABELS = ["收起侧边栏", "Collapse sidebar", "打开侧边栏", "Open sidebar"];

	function labelOf(el) {
		return (el.getAttribute("aria-label") || "").trim();
	}
	function isLabel(el, labels) {
		var l = labelOf(el);
		for (var i = 0; i < labels.length; i++) if (l === labels[i]) return true;
		return false;
	}
	function markDeep(el) {
		if (el !== null && el.getAttribute(ATTR) !== "deep") el.setAttribute(ATTR, "deep");
	}
	function markBlocked(el) {
		if (el !== null && el.getAttribute(ATTR) !== "false") el.setAttribute(ATTR, "false");
	}

	function apply() {
		var row = null;
		var brand = null;
		var buttons = document.querySelectorAll("button[aria-label]");
		for (var i = 0; i < buttons.length; i++) {
			var b = buttons[i];
			if (isLabel(b, NEW_SESSION_LABELS) && b.querySelector('svg[viewBox="0 0 182 24"]') !== null) {
				// The wordmark button — distinguishable from the identically
				// labelled "new session" action button by its brand svg.
				brand = b;
				row = b.parentElement; // brand lives directly inside the logo row
			} else if (isLabel(b, TOGGLE_LABELS)) {
				row = b.parentElement; // collapse toggle lives in the same row
			}
		}
		// The wordmark button itself: press-and-drag moves the window (a plain
		// click still starts a new session). The row's own padding (and the
		// collapsed rail) also drags.
		markDeep(brand);
		markDeep(row);
		// Include the root's top padding around the logo row. Explicitly block
		// the content/footer siblings so list scrolling and controls retain
		// their normal pointer behaviour.
		var sidebarRoot = row !== null ? row.parentElement : null;
		markDeep(sidebarRoot);
		if (row !== null) {
			var sibling = row.nextElementSibling;
			while (sibling !== null) {
				markBlocked(sibling);
				sibling = sibling.nextElementSibling;
			}
		}
		markDeep(document.querySelector('[data-slot="conversation.session.header"]'));
	}

	var scheduled = false;
	function schedule() {
		if (scheduled) return;
		scheduled = true;
		requestAnimationFrame(function () {
			scheduled = false;
			apply();
		});
	}

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", apply);
	} else {
		apply();
	}
	try {
		new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
	} catch (e) { /* keep dragging working even if observation fails */ }
})();
"#;

/// Eval'd into the live page the moment a harness restart begins. The page's
/// HTTP origin is about to die (SIGTERM), so every fetch it makes will fail
/// and the UI would look frozen; without feedback users close the window at
/// exactly the moment the restart is mid-flight. A native overlay keeps the
/// intent visible for the whole (multi-second) dead window. Framework-free
/// DOM so it works on any harness UI; idempotent.
const RESTART_MASK_SCRIPT: &str = r#"
(function () {
	var d = document.getElementById("seekcode-restart-mask");
	if (d !== null) return;
	d = document.createElement("div");
	d.id = "seekcode-restart-mask";
	d.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(13,17,23,.82);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;color:#e6e8eb;font:14px -apple-system,'system-ui',sans-serif;cursor:wait;";
	var keyframes = document.createElement("style");
	keyframes.textContent = "@keyframes seekcode-spin{to{transform:rotate(360deg)}}";
	var spinner = document.createElement("div");
	spinner.style.cssText = "width:30px;height:30px;border:3px solid rgba(255,255,255,.22);border-top-color:#fff;border-radius:50%;animation:seekcode-spin .8s linear infinite;";
	var title = document.createElement("div");
	title.textContent = "正在重启 Harness，请稍候…";
	var sub = document.createElement("div");
	sub.style.cssText = "font-size:12px;opacity:.7;";
	sub.textContent = "Restarting to activate changes — the window will return automatically";
	d.appendChild(keyframes);
	d.appendChild(spinner);
	d.appendChild(title);
	d.appendChild(sub);
	(document.body || document.documentElement).appendChild(d);
})();
"#;

/// Reuse the live Harness page as a lightweight progress surface while an
/// application update downloads. The overlay intentionally has no cancel
/// action: once the user accepts an update, keeping the supervised Harness
/// stable until the verified package is ready is the safest transition.
const UPDATE_MASK_SCRIPT: &str = r#"
(function () {
	var existing = document.getElementById("seekcode-update-mask");
	if (existing !== null) return;
	var mask = document.createElement("div");
	mask.id = "seekcode-update-mask";
	mask.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(13,17,23,.82);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;color:#e6e8eb;font:14px -apple-system,'system-ui',sans-serif;cursor:wait;";
	var keyframes = document.createElement("style");
	keyframes.textContent = "@keyframes seekcode-update-spin{to{transform:rotate(360deg)}}";
	var spinner = document.createElement("div");
	spinner.style.cssText = "width:30px;height:30px;border:3px solid rgba(255,255,255,.22);border-top-color:#fff;border-radius:50%;animation:seekcode-update-spin .8s linear infinite;";
	var title = document.createElement("div");
	title.textContent = "正在下载并安装 SeekCode 更新…";
	var sub = document.createElement("div");
	sub.style.cssText = "font-size:12px;opacity:.7;";
	sub.textContent = "完成后应用会自动重启";
	mask.appendChild(keyframes);
	mask.appendChild(spinner);
	mask.appendChild(title);
	mask.appendChild(sub);
	(document.body || document.documentElement).appendChild(mask);
})();
"#;

const REMOVE_UPDATE_MASK_SCRIPT: &str =
	"document.getElementById('seekcode-update-mask')?.remove();";

/// Eval'd into the live page when the user presses Cmd+, (or picks
/// Settings… from the app menu). The harness UI owns no script API for
/// opening its Settings dialog, so the sidebar trigger button is located
/// structurally instead, matching what `dsh-client-ui-settings-general`
/// renders: a `button[aria-haspopup="dialog"]` whose content is the
/// localized trigger label (设置/Settings — wide sidebar) or the gear glyph
/// (collapsed rail). Framework-free DOM; idempotent (a no-op when the
/// dialog is already open, like native macOS apps).
const OPEN_SETTINGS_SCRIPT: &str = r#"
(function () {
	var titles = ["设置", "Settings"];
	function isSettingsTitle(text) {
		return titles.indexOf((text || "").trim()) !== -1;
	}
	var dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
	for (var i = 0; i < dialogs.length; i++) {
		var dialog = dialogs[i];
		var labelledBy = dialog.getAttribute("aria-labelledby");
		var title = labelledBy ? document.getElementById(labelledBy) : null;
		if (isSettingsTitle(dialog.getAttribute("aria-label")) || isSettingsTitle(title && title.textContent)) return;
	}
	var buttons = document.querySelectorAll('button[aria-haspopup="dialog"]');
	for (var j = 0; j < buttons.length; j++) {
		var button = buttons[j];
		if (button.closest('[role="dialog"]') !== null) continue;
		if (isSettingsTitle(button.textContent) || button.querySelector('svg g[clip-path="url(#clip0_1450_63327)"], svg g[clip-path="url(#clip0_2580_121189)"]') !== null) {
			button.click();
			return;
		}
	}
})();
"#;

fn loading_page_url() -> tauri::Url {
	let encoded: String = LOADING_HTML
		.bytes()
		.map(|b| match b {
			b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
			_ => format!("%{b:02X}"),
		})
		.collect();
	tauri::Url::parse(&format!("data:text/html;charset=utf-8,{encoded}")).expect("valid loading page URL")
}

/// Window geometry captured before a restart-driven recreate, so the new
/// window reopens exactly where the user left it (logical pixels).
#[derive(Clone, Copy, Debug)]
struct WindowGeometry {
	x: f64,
	y: f64,
	w: f64,
	h: f64,
	maximized: bool,
}

struct AppState {
	_dsh_home_lock: DshHomeLock,
	supervisor: SupervisorHandle,
	last_url: Mutex<Option<String>>,
	last_pid: Mutex<Option<u32>>,
	zoom: Mutex<f64>,
	quitting: AtomicBool,
	/// A harness restart is in flight (SIGTERM sent → waiting for the new
	/// harness Ready). Guards the quit paths: closing the window or pressing
	/// Cmd+Q during the dead window must not tear the app down — the pending
	/// Ready event rebuilds the window at the new URL.
	restarting: AtomicBool,
	/// Geometry to restore in the next recreated window.
	saved_geometry: Mutex<Option<WindowGeometry>>,
	/// Harness URL waiting for the old window to be destroyed before the
	/// window is recreated there (see [`recreate_window_at`]).
	pending_recreate: Mutex<Option<String>>,
	smoke: bool,
	smoke_finished: AtomicBool,
	screenshot_path: String,
	dsh_home: PathBuf,
	log_file: PathBuf,
	node_version: Mutex<Option<String>>,
	active_runtime_dir: Option<PathBuf>,
	runtime_cleanup_done: AtomicBool,
	/// Automatic update checks run once, after the first healthy Harness boot.
	auto_update_checked: AtomicBool,
	/// Serializes automatic and menu-triggered checks/downloads.
	update_check_running: AtomicBool,
}

fn main() {
	let smoke = env::var("SEEKCODE_SMOKE").as_deref() == Ok("1");

	let mut builder = tauri::Builder::default();
	// Smoke runs use isolated data and must still execute when the developer's
	// regular SeekCode instance is open.
	if !smoke {
		builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
			if let Some(window) = app.get_webview_window("main") {
				let _ = window.show();
				let _ = window.set_focus();
			}
		}));
	}

	builder
		.plugin(tauri_plugin_dialog::init())
		.plugin(tauri_plugin_updater::Builder::new().build())
		.setup(move |app| {
			let app = app.handle();

			// --- paths -----------------------------------------------------
			let smoke_root = env::temp_dir().join(format!("seekcode-smoke-{}", std::process::id()));
			let dsh_home = env::var("SEEKCODE_DSH_HOME")
				.map(PathBuf::from)
				.unwrap_or_else(|_| {
					if smoke {
						smoke_root.join("dsh-home")
					} else {
						let home = env::var("HOME").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("."));
						home.join(DEFAULT_DSH_HOME_NAME)
					}
				});
			let data_dir = env::var("SEEKCODE_APP_DATA_DIR")
				.map(PathBuf::from)
				.unwrap_or_else(|_| {
					if smoke {
						smoke_root.join("app-data")
					} else {
						app.path().app_data_dir().expect("no app data dir")
					}
				});
			let log_file = data_dir.join("logs").join("harness.log");
			if let Some(parent) = log_file.parent() {
				let _ = std::fs::create_dir_all(parent);
			}
			let resource_dir = app.path().resource_dir().expect("no resource dir");
			let dsh_home_lock = DshHomeLock::acquire(&dsh_home).map_err(std::io::Error::other)?;
			let node_bin = resolve_node_bin(&resource_dir);
			let prepared_runtime = runtime::prepare_dsh_entry(&resource_dir, &data_dir, &node_bin)
				.map_err(std::io::Error::other)?;
			let runtime_modules = prepared_runtime
				.active_runtime_dir
				.as_ref()
				.map(|runtime| runtime.join("dsh/node_modules"));
			let dsh_entry = prepared_runtime.dsh_entry;
			let bundled_tool_dir = runtime::prepare_bundled_tool_dir(&data_dir, &dsh_entry)
				.map_err(std::io::Error::other)?;

			// Register every App-bundled default plugin before the harness boots,
			// so a clean DSH home gets the same baseline feature set offline.
			for &plugin in DEFAULT_PLUGINS {
				if let Err(error) = ensure_bundled_plugin_injection(
					&resource_dir,
					runtime_modules.as_deref(),
					&dsh_home,
					plugin,
				) {
					eprintln!("[seekcode] default plugin {} injection failed: {error}", plugin.name);
				}
			}

			// The market's own detached-restart must stay off: the harness
			// runs under our supervisor, and a self-restarted harness would
			// escape it (two instances would then share one DSH home). The
			// overlay only patches the market row's config; a missing row
			// (market not injected) is skipped with a warning by dsh itself.
			let market_patch = write_market_patch(&data_dir);
			if let Err(error) = &market_patch {
				eprintln!("[seekcode] market patch unavailable: {error}");
			}

			let node_version = bundled_node_version(&node_bin);
			let mut tool_paths = vec![bundled_tool_dir];
			if let Some(node_dir) = node_bin.parent() {
				tool_paths.push(node_dir.to_path_buf());
			}

			let config = HarnessConfig {
				tool_paths,
				node_bin,
				dsh_entry,
				dsh_home: dsh_home.clone(),
				log_file: log_file.clone(),
				market_patch: market_patch.ok(),
			};
			let supervisor = HarnessSupervisor::spawn(config, {
				let app = app.clone();
				move |event| on_harness_event(&app, event)
			});

			app.manage(AppState {
				_dsh_home_lock: dsh_home_lock,
				supervisor: supervisor.handle(),
				last_url: Mutex::new(None),
				last_pid: Mutex::new(None),
				zoom: Mutex::new(1.0),
				quitting: AtomicBool::new(false),
				restarting: AtomicBool::new(false),
				saved_geometry: Mutex::new(None),
				pending_recreate: Mutex::new(None),
				smoke,
				smoke_finished: AtomicBool::new(false),
				screenshot_path: env::var("SEEKCODE_SCREENSHOT").unwrap_or_else(|_| "/tmp/seekcode-smoke.png".into()),
				dsh_home,
				log_file,
				node_version: Mutex::new(node_version),
				active_runtime_dir: prepared_runtime.active_runtime_dir,
				runtime_cleanup_done: AtomicBool::new(false),
				auto_update_checked: AtomicBool::new(false),
				update_check_running: AtomicBool::new(false),
			});

			// The window is created lazily once the harness is ready: the
			// first URL the webview loads IS the harness UI. This avoids a
			// second load in the same webview, which is unstable on this
			// macOS build (see the comment in `recreate_window`).
			if !smoke {
				menu::build(app)?;
			}
			app.on_menu_event(on_menu_event);

			if smoke {
				// watchdog: never hang a smoke run
				let app = app.clone();
				std::thread::spawn(move || {
					std::thread::sleep(Duration::from_secs(45));
					let state = app.state::<AppState>();
					if !state.smoke_finished.load(Ordering::SeqCst) {
						eprintln!("{}", serde_json::json!({ "ok": false, "error": "timed out waiting for page load" }));
						quit_gracefully(&app, 1);
					}
				});
			}

			app.state::<AppState>().supervisor.start();
			Ok(())
		})
		.on_window_event(|window, event| {
			// The destroyed window is already removed from the manager when
			// this fires. If a recreation is pending (harness restart), build
			// the new window now; otherwise the last window closing quits.
			if let tauri::WindowEvent::Destroyed = event {
				let app = window.app_handle();
				println!("[seekcode][trace] window destroyed; remaining={}", app.webview_windows().len());
				if app.webview_windows().is_empty() {
					let state = app.state::<AppState>();
					let pending = state.pending_recreate.lock().unwrap().take();
					if let Some(url) = pending {
						let _ = create_window(app, Some(url));
					} else if state.restarting.load(Ordering::SeqCst) {
						// The window was closed mid-restart (the harness is
						// down, the page looks dead, so this *will* happen).
						// Keep the app alive: the pending Ready event rebuilds
						// the window at the new harness URL. The placeholder
						// keeps ExitRequested from quitting us first.
						println!("[seekcode] window closed during restart; waiting for the harness to come back");
						*state.pending_recreate.lock().unwrap() = state.last_url.lock().unwrap().clone();
					} else {
						quit_gracefully(app, 0);
					}
				}
			}
		})
		.build(tauri::generate_context!())
		.expect("error while building SeekCode")
		.run(|app, event| match event {
			RunEvent::ExitRequested { api, .. } => {
				let state = app.state::<AppState>();
				if state.quitting.load(Ordering::SeqCst) {
					return; // our own app.exit() — let it proceed
				}
				// Last-window-closed exit while a recreation is in flight
				// (or a harness restart is mid-flight): keep the app alive
				// until the new window is up; quitting right after an install
				// would otherwise kill the restart for good.
				if state.pending_recreate.lock().unwrap().is_some()
					|| state.restarting.load(Ordering::SeqCst)
					|| app.get_webview_window("main").is_some()
				{
					api.prevent_exit();
					return;
				}
				api.prevent_exit();
				quit_gracefully(app, 0);
			}
			RunEvent::Reopen { .. } => {
				let state = app.state::<AppState>();
				if app.get_webview_window("main").is_none() && !state.quitting.load(Ordering::SeqCst) {
					let url = state.last_url.lock().unwrap().clone();
					// Create the window directly at the harness URL when we
					// have one — never navigate an existing webview twice.
					let _ = create_window(app, url);
				}
			}
			_ => {}
		});
}

// ---------------------------------------------------------------------------
// Path resolution
// ---------------------------------------------------------------------------

/// Find the bundled Node binary. Release: externalBin lands next to the
/// executable as `node`. Dev/raw debug runs: sidecar in the crate's binaries/.
fn resolve_node_bin(resource_dir: &std::path::Path) -> PathBuf {
	let _ = resource_dir;
	if let Ok(exe) = env::current_exe() {
		if let Some(dir) = exe.parent() {
			let candidate = dir.join("node");
			if candidate.exists() {
				return candidate;
			}
		}
	}
	let triple = if std::env::consts::ARCH == "aarch64" { "aarch64-apple-darwin" } else { "x86_64-apple-darwin" };
	let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries").join(format!("node-{triple}"));
	dev // may not exist yet — spawn() will report a clear error
}

/// `node --version` of the bundled sidecar (used by the smoke report).
fn bundled_node_version(node_bin: &std::path::Path) -> Option<String> {
	if !node_bin.exists() {
		return None;
	}
	let output = std::process::Command::new(node_bin).arg("--version").output().ok()?;
	if !output.status.success() {
		return None;
	}
	Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

/// Name of the bundled plugin-market plugin (github.com/dsh-market/dsh-market).
const MARKET_PLUGIN_NAME: &str = "dshmarket";
/// Name of SeekCode's former in-house market plugin. Earlier builds injected
/// it the same way; it is cleaned up on every launch so upgrades land cleanly.
const LEGACY_MARKET_PLUGIN_NAME: &str = "seekcode-market";
/// Bundled client theme that owns all webpage-level transparency and visual
/// overrides. The App itself only supplies a transparent window and the
/// native macOS vibrancy surface underneath it.
const CODEX_THEME_PLUGIN_NAME: &str = "seekcode-codex-theme";
const LEGACY_GLASS_PLUGIN_NAME: &str = "seekcode-sidebar-glass";

#[derive(Clone, Copy)]
struct BundledPlugin {
	name: &'static str,
	resource_path: &'static str,
}

const DEFAULT_PLUGINS: &[BundledPlugin] = &[
	BundledPlugin {
		name: "dsh-better-sidebar",
		resource_path: "resources/default-plugins/node_modules/dsh-better-sidebar",
	},
	BundledPlugin {
		name: "dsh-global-rules",
		resource_path: "resources/default-plugins/node_modules/dsh-global-rules",
	},
	BundledPlugin {
		name: MARKET_PLUGIN_NAME,
		resource_path: "resources/default-plugins/node_modules/dshmarket",
	},
	BundledPlugin {
		name: CODEX_THEME_PLUGIN_NAME,
		resource_path: "resources/seekcode-codex-theme",
	},
];

/// Resolve an App-bundled plugin. Release builds use `Contents/Resources`;
/// debug runs fall back to the checked-out `src-tauri/resources` tree.
fn bundled_plugin_dir(
	resource_dir: &std::path::Path,
	runtime_modules: Option<&std::path::Path>,
	plugin: BundledPlugin,
) -> Option<PathBuf> {
	runtime_modules
		.map(|modules| modules.join(plugin.name))
		.into_iter()
		.chain([
			resource_dir.join(plugin.resource_path),
			PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(plugin.resource_path),
		])
		.find(|dir| dir.join("package.json").is_file())
}

/// Make one default plugin visible to the web profile without copying it into
/// user data. SeekCode-owned symlinks track App upgrades; a real directory is
/// treated as a user-managed install and is never overwritten or re-labelled.
fn ensure_bundled_plugin_injection(
	resource_dir: &std::path::Path,
	runtime_modules: Option<&std::path::Path>,
	dsh_home: &std::path::Path,
	plugin: BundledPlugin,
) -> Result<(), String> {
	let profile = dsh_home.join("profiles").join("web");
	if plugin.name == MARKET_PLUGIN_NAME {
		remove_plugin_injection(&profile, LEGACY_MARKET_PLUGIN_NAME);
	}
	if plugin.name == CODEX_THEME_PLUGIN_NAME {
		remove_plugin_injection(&profile, LEGACY_GLASS_PLUGIN_NAME);
	}

	let Some(plugin_dir) = bundled_plugin_dir(resource_dir, runtime_modules, plugin) else {
		remove_bundled_plugin_injection(&profile, plugin.name);
		return Err(format!("bundled {} not found at {}", plugin.name, plugin.resource_path));
	};

	let modules = profile.join("node_modules");
	std::fs::create_dir_all(&modules).map_err(|error| error.to_string())?;
	let module_path = modules.join(plugin.name);
	let app_managed = match std::fs::symlink_metadata(&module_path) {
		Ok(metadata) if metadata.file_type().is_symlink() => {
			let target = std::fs::read_link(&module_path).map_err(|error| error.to_string())?;
			if target != plugin_dir {
				std::fs::remove_file(&module_path).map_err(|error| error.to_string())?;
				#[cfg(unix)]
				std::os::unix::fs::symlink(&plugin_dir, &module_path).map_err(|error| error.to_string())?;
				println!("[seekcode] {} symlink re-pointed -> {}", plugin.name, plugin_dir.display());
			}
			true
		}
		Ok(_) => {
			println!("[seekcode] user-managed {} install found; keeping it", plugin.name);
			false
		}
		Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
			#[cfg(unix)]
			std::os::unix::fs::symlink(&plugin_dir, &module_path).map_err(|error| error.to_string())?;
			println!("[seekcode] default plugin {} symlinked at {}", plugin.name, module_path.display());
			true
		}
		Err(error) => return Err(format!("inspect {}: {error}", module_path.display())),
	};

	let manifest_path = profile.join("package.json");
	let manifest_text = std::fs::read_to_string(&manifest_path).unwrap_or_default();
	let mut manifest: serde_json::Value = if manifest_text.trim().is_empty() {
		serde_json::json!({
			"name": "dsh-profile-web",
			"private": true,
			"dependencies": {},
			"dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"] } }
		})
	} else {
		serde_json::from_str(&manifest_text).map_err(|error| format!("invalid profile manifest: {error}"))?
	};

	let changed = {
		let dependencies = manifest["dependencies"]
			.as_object_mut()
			.ok_or("profile manifest has no dependencies object")?;
		let dependency_changed = if app_managed {
			let spec = format!("link:{}", plugin_dir.display());
			let changed = dependencies.get(plugin.name).and_then(|value| value.as_str()) != Some(spec.as_str());
			if changed {
				dependencies.insert(plugin.name.into(), serde_json::Value::String(spec));
			}
			changed
		} else {
			false
		};
		let bundles = manifest["dsh"]["profile"]["bundles"]
			.as_array_mut()
			.ok_or("profile manifest has no dsh.profile.bundles array")?;
		let bundle_changed = !bundles.iter().any(|bundle| bundle.as_str() == Some(plugin.name));
		if bundle_changed {
			bundles.push(serde_json::Value::String(plugin.name.into()));
		}
		dependency_changed || bundle_changed
	};

	if changed {
		let mut text = serde_json::to_string_pretty(&manifest).map_err(|error| error.to_string())?;
		text.push('\n');
		std::fs::write(&manifest_path, text).map_err(|error| error.to_string())?;
		println!("[seekcode] default plugin {} registered in {}", plugin.name, manifest_path.display());
	}
	Ok(())
}

/// Roll back only an App-owned symlink. A real user-managed install and its
/// manifest entry survive even if this App build is missing a bundled copy.
fn remove_bundled_plugin_injection(profile: &std::path::Path, name: &str) -> bool {
	let link = profile.join("node_modules").join(name);
	let managed = std::fs::symlink_metadata(&link)
		.map(|metadata| metadata.file_type().is_symlink())
		.unwrap_or(false);
	managed && remove_plugin_injection(profile, name)
}

/// Write (and keep updated) the `--patch` overlay that configures the
/// bundled market plugin: `allowRestart: false`. dshmarket's one-click
/// restart spawns a *detached* replacement process — correct for a terminal
/// launch, wrong under this app's supervisor, which would see the harness
/// "crash" and restart it into a second instance sharing the same DSH home.
/// The overlay is applied after every profile layer, targets only the
/// `dsh-market` row, and is inert when the row is absent (dsh warns and
/// skips), so a missing market can never block a boot.
fn write_market_patch(data_dir: &std::path::Path) -> Result<PathBuf, String> {
	let patch_path = data_dir.join("patches").join("dshmarket.yml");
	let content = "# SeekCode-managed overlay: the harness is supervised by the app,
# so the market's detached self-restart must stay off. Restart through
# the app (menu -> Restart Harness) instead.
- id: dsh-market
  config:
    allowRestart: false
";
	if let Some(parent) = patch_path.parent() {
		std::fs::create_dir_all(parent).map_err(|e| format!("create {}: {e}", parent.display()))?;
	}
	let unchanged = std::fs::read_to_string(&patch_path).is_ok_and(|existing| existing == content);
	if !unchanged {
		std::fs::write(&patch_path, content).map_err(|e| format!("write {}: {e}", patch_path.display()))?;
	}
	Ok(patch_path)
}

/// Undo an injection of `name`: remove the symlink SeekCode created (never a
/// real directory) and drop the plugin's entries from the profile manifest.
/// Only ever removes what SeekCode itself created. Returns whether anything
/// changed.
fn remove_plugin_injection(profile: &std::path::Path, name: &str) -> bool {
	// 1. Remove our symlink (never a real directory).
	let link = profile.join("node_modules").join(name);
	if let Ok(meta) = std::fs::symlink_metadata(&link) {
		if meta.file_type().is_symlink() && std::fs::remove_file(&link).is_ok() {
			println!("[seekcode] {name} symlink removed");
		}
	}

	// 2. Drop the manifest entries.
	let manifest_path = profile.join("package.json");
	let Ok(text) = std::fs::read_to_string(&manifest_path) else { return false };
	let Ok(mut manifest) = serde_json::from_str::<serde_json::Value>(&text) else { return false };
	let mut changed = false;
	if let Some(deps) = manifest["dependencies"].as_object_mut() {
		changed |= deps.remove(name).is_some();
	}
	if let Some(bundles) = manifest["dsh"]["profile"]["bundles"].as_array_mut() {
		let before = bundles.len();
		bundles.retain(|b| b.as_str() != Some(name));
		changed |= bundles.len() != before;
	}
	if changed {
		if let Ok(rendered) = serde_json::to_string_pretty(&manifest) {
			if std::fs::write(&manifest_path, rendered + "\n").is_ok() {
				println!("[seekcode] {name} entry removed from {}", manifest_path.display());
			}
		}
	}
	changed
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

fn create_window(app: &AppHandle, initial_url: Option<String>) -> tauri::Result<WebviewWindow> {
	let overlay = env::var("SEEKCODE_TITLEBAR").as_deref() != Ok("default");
	let init_script = format!(
		"Object.defineProperty(window, 'seekcode', {{ value: Object.freeze({{ isDesktop: true, platform: 'darwin', versions: {{ tauri: '{}' }} }}), writable: false, configurable: false }});",
		tauri::VERSION
	);

	let url = match initial_url {
		Some(url) => WebviewUrl::External(tauri::Url::parse(&url).expect("valid initial URL")),
		None => WebviewUrl::External(loading_page_url()),
	};

	let app_for_nav = app.clone();
	let saved_geometry = app.state::<AppState>().saved_geometry.lock().unwrap().clone();
	let mut builder = WebviewWindowBuilder::new(app, "main", url)
		.title("SeekCode")
		.inner_size(1280.0, 840.0)
		.min_inner_size(960.0, 600.0)
		.visible(false)
		// The native shell stays transparent. The bundled
		// `seekcode-codex-theme` client plugin owns all webpage transparency,
		// tint, typography, and divider styling.
		.transparent(true)
		.hidden_title(true)
		.initialization_script(&init_script)
		.initialization_script(OVERSCROLL_SCRIPT)
		.initialization_script(DRAG_REGION_SCRIPT)
		// Real external links go to the system browser; never in-app windows.
		.on_navigation(move |url| {
			let state = app_for_nav.state::<AppState>();
			// While the harness restarts, its origin is dying (or dead): any
			// navigation the page attempts — reconnect reloads included —
			// must not proceed, both because the target is about to 404 and
			// because a second document load in this WKWebView is the known
			// crash the whole destroy-and-recreate dance exists to avoid.
			if state.restarting.load(Ordering::SeqCst) {
				return false;
			}
			let is_harness = state
				.last_url
				.lock()
				.unwrap()
				.as_deref()
				.map(|serving| url.as_str().starts_with(serving))
				.unwrap_or(false);
			if is_harness {
				return true;
			}
			match url.scheme() {
				"data" => true, // loading page
				"tauri" => true, // loading page (release custom protocol fallback)
				"http" | "https" => {
					if url.host_str() == Some("tauri.localhost") {
						return true; // loading page (dev server)
					}
					open_in_browser(url.as_str());
					false
				}
				_ => false,
			}
		})
		.on_page_load(|window, payload| {
			if let PageLoadEvent::Finished = payload.event() {
				let app = window.app_handle();
				let _ = window.show();
				let _ = window.set_focus();
				disable_webview_rubber_band(&window);
				let state = app.state::<AppState>();
				// The restart is complete: a fresh window is showing the new
				// harness UI. Quit paths are unguarded from here on.
				state.restarting.store(false, Ordering::SeqCst);
				if state.smoke && !state.smoke_finished.load(Ordering::SeqCst) {
					finish_smoke(window.clone());
				}
			}
		});

	// Reopen where the user left the previous window (restart recreate).
	if let Some(g) = saved_geometry {
		builder = builder.position(g.x, g.y).inner_size(g.w.max(960.0), g.h.max(600.0));
	}

	if overlay {
		builder = builder
			.title_bar_style(TitleBarStyle::Overlay)
			// x=16 puts the close button's left edge exactly on the sidebar brand
		// whale's left edge: 12px sidebar inline padding + 4px logoRow padding.
		.traffic_light_position(Position::Logical(LogicalPosition::new(16.0, 24.0)));
	}

	let window = builder.build();
	if let Ok(window) = &window {
		disable_webview_rubber_band(window);
		apply_sidebar_vibrancy(window);
		// A restart recreate re-opens a previously zoomed window zoomed.
		let maximized = app
			.state::<AppState>()
			.saved_geometry
			.lock()
			.unwrap()
			.map(|g| g.maximized)
			.unwrap_or(false);
		if maximized {
			let _ = window.maximize();
		}
	}
	window
}

/// Add a full-content `NSVisualEffectView` behind the transparent WKWebView.
///
/// The Harness sidebar is 280pt by default and user-resizable. Covering the
/// full native content view avoids a fixed-width seam whenever that web column
/// changes; the center/details web columns paint opaque backgrounds, so the
/// native material is visible only through the transparent sidebar.
#[cfg(target_os = "macos")]
fn apply_sidebar_vibrancy(window: &WebviewWindow) {
	use objc2_app_kit::{
		NSAutoresizingMaskOptions, NSView, NSVisualEffectBlendingMode, NSVisualEffectMaterial,
		NSVisualEffectState, NSVisualEffectView, NSWindowOrderingMode,
	};
	use objc2_foundation::{MainThreadMarker, NSPoint, NSRect, NSSize};
	use std::ptr::NonNull;

	let app = window.app_handle().clone();
	let window = window.clone();
	let _ = app.run_on_main_thread(move || unsafe {
		let Ok(raw_view) = window.ns_view() else {
			eprintln!("seekcode: failed to obtain the native content view for vibrancy");
			return;
		};
		let Some(raw_view) = NonNull::new(raw_view.cast()) else { return };
		let root: &NSView = raw_view.as_ref();

		let Some(mtm) = MainThreadMarker::new() else { return };
		let bounds = root.bounds();
		let frame = NSRect::new(
			NSPoint::new(bounds.origin.x, bounds.origin.y),
			NSSize::new(bounds.size.width, bounds.size.height),
		);
		let effect = NSVisualEffectView::initWithFrame(mtm.alloc(), frame);
		effect.setMaterial(NSVisualEffectMaterial::Sidebar);
		effect.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
		effect.setState(NSVisualEffectState::Active);
		effect.setAutoresizingMask(
			NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
		);
		root.addSubview_positioned_relativeTo(
			&effect,
			NSWindowOrderingMode::Below,
			None,
		);
	});
}

#[cfg(not(target_os = "macos"))]
fn apply_sidebar_vibrancy(_window: &WebviewWindow) {}

// ---------------------------------------------------------------------------
// Overscroll (rubber-band) suppression
// ---------------------------------------------------------------------------

/// Stop the whole webview from rubber-banding past its content bounds.
///
/// On macOS, scrolling past the top/bottom of the document makes WKWebView
/// elastically over-scroll, sliding the page aside and exposing the window
/// background behind it (wry has no switch for this — see
/// tauri-apps/wry#557). The bounce is the *native* scroll elasticity of the
/// (private) NSScrollView inside the WKWebView, so we pin every scroll view
/// in the hierarchy to `NSScrollElasticityNone`. Page-level scrolling and
/// inner scrollable areas are unaffected; only the bounce is gone.
///
/// Re-applied on every page load (the harness UI replaces the loading page,
/// and WebKit may rebuild its internal views per document).
#[cfg(target_os = "macos")]
fn disable_webview_rubber_band(window: &WebviewWindow) {
	let app = window.app_handle().clone();
	let window = window.clone();
	let _ = app.run_on_main_thread(move || unsafe {
		let Ok(ptr) = window.ns_view() else { return };
		pin_scroll_elasticity(ptr as *mut objc::runtime::Object);
	});
}

/// Depth-first walk: pin every `NSScrollView` at/below `view` to no-elasticity.
/// Must run on the main thread (AppKit view access).
#[cfg(target_os = "macos")]
unsafe fn pin_scroll_elasticity(view: *mut objc::runtime::Object) {
	use objc::runtime::Object;
	use objc::{class, msg_send, sel, sel_impl};

	let is_scroll_view: bool = msg_send![view, isKindOfClass: class!(NSScrollView)];
	if is_scroll_view {
		// NSScrollElasticity: Automatic = 0, None = 1, Allowed = 2.
		let _: () = msg_send![view, setVerticalScrollElasticity: 1u64];
		let _: () = msg_send![view, setHorizontalScrollElasticity: 1u64];
	}

	let subviews: *mut Object = msg_send![view, subviews];
	if subviews.is_null() {
		return;
	}
	let count: usize = msg_send![subviews, count];
	let mut index = 0usize;
	while index < count {
		let sub: *mut Object = msg_send![subviews, objectAtIndex: index];
		if !sub.is_null() {
			pin_scroll_elasticity(sub);
		}
		index += 1;
	}
}

/// No-op off macOS (other platforms do not elastic-scroll the webview).
#[cfg(not(target_os = "macos"))]
fn disable_webview_rubber_band(_window: &WebviewWindow) {}

/// Point the main window at a new harness URL.
///
/// We deliberately *destroy and recreate* the window instead of calling
/// `navigate()`: loading a second document in the same WKWebView raises an
/// Objective-C exception on this macOS build ("Rust cannot catch foreign
/// exceptions"), so the harness UI must always be the webview's first load.
/// (This is also why the window is created lazily once the harness is ready.)
///
/// `destroy()` is asynchronous (the old window still owns the "main" label),
/// so the replacement window is built from the `WindowEvent::Destroyed`
/// handler, which runs once the old window has been removed.
fn recreate_window_at(app: &AppHandle, url: String) {
	let state = app.state::<AppState>();
	// Capture the user's window frame first so the recreated window reopens
	// in the same place and size (the builder defaults would snap it back to
	// 1280x840 centered).
	if let Some(old) = app.get_webview_window("main") {
		if let (Ok(pos), Ok(size), Ok(scale)) =
			(old.outer_position(), old.inner_size(), old.scale_factor())
		{
			if scale > 0.0 {
				*state.saved_geometry.lock().unwrap() = Some(WindowGeometry {
					x: pos.x as f64 / scale,
					y: pos.y as f64 / scale,
					w: size.width as f64 / scale,
					h: size.height as f64 / scale,
					maximized: old.is_maximized().unwrap_or(false),
				});
			}
		}
	}
	*state.pending_recreate.lock().unwrap() = Some(url);
	if let Some(old) = app.get_webview_window("main") {
		let _ = old.destroy();
	}
}

fn open_in_browser(url: &str) {
	#[cfg(target_os = "macos")]
	let status = std::process::Command::new("open").arg(url).spawn();
	#[cfg(not(target_os = "macos"))]
	let status = std::process::Command::new("xdg-open").arg(url).spawn();
	if let Err(error) = status {
		eprintln!("[seekcode] failed to open {url}: {error}");
	}
}

// ---------------------------------------------------------------------------
// Harness lifecycle
// ---------------------------------------------------------------------------

fn on_harness_event(app: &AppHandle, event: Event) {
	match event {
		Event::Ready { url, pid } => {
			println!("[seekcode] harness ready at {url} (pid {pid})");
			let state = app.state::<AppState>();
			*state.last_url.lock().unwrap() = Some(url.clone());
			*state.last_pid.lock().unwrap() = Some(pid);
			if !state.runtime_cleanup_done.swap(true, Ordering::SeqCst) {
				if let Some(active) = state.active_runtime_dir.clone() {
					std::thread::spawn(move || match runtime::cleanup_old_runtimes(&active, 1) {
						Ok(removed) => {
							for path in removed {
								println!("[seekcode] removed old runtime {}", path.display());
							}
						}
						Err(error) => eprintln!("[seekcode] old runtime cleanup failed: {error}"),
					});
				}
			}
			let app = app.clone();
			let should_check_update = !state.smoke
				&& !state.auto_update_checked.swap(true, Ordering::SeqCst);
			let window_app = app.clone();
			let _ = app.clone().run_on_main_thread(move || {
				if window_app.get_webview_window("main").is_some() {
					// Harness restarted: rebuild the window at the new URL.
					recreate_window_at(&window_app, url);
				} else {
					// First boot (or the user closed the window mid-restart):
					// create the window directly at the harness URL. Any
					// placeholder pending_recreate from that close is stale.
					*window_app.state::<AppState>().pending_recreate.lock().unwrap() = None;
					let _ = create_window(&window_app, Some(url));
				}
			});
			if should_check_update {
				check_for_updates(app, false);
			}
		}
		Event::Log { line } => println!("[harness] {line}"),
		Event::Exited { code, signal } => {
			println!("[seekcode] harness exited: code={code:?} signal={signal:?}");
		}
		Event::Failed { message } => {
			eprintln!("[seekcode] harness failed: {message}");
			let app = app.clone();
			let _ = app.clone().run_on_main_thread(move || on_harness_failed(&app, &message));
		}
	}
}

fn on_harness_failed(app: &AppHandle, message: &str) {
	let state = app.state::<AppState>();
	if state.smoke {
		eprintln!("{}", serde_json::json!({ "ok": false, "error": message }));
		quit_gracefully(app, 1);
		return;
	}
	use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
	let handle = state.supervisor.clone();
	let app = app.clone();
	let rollback = if state.restarting.load(Ordering::SeqCst) {
		// A restart that never comes back is very likely a freshly installed
		// plugin breaking boot — hand the user the exact undo command.
		"\n\nIf a freshly installed plugin broke startup, roll it back in a terminal:\n  dsh plugin --profile web remove <package>\n"
	} else {
		""
	};
	let detail = format!("{message}{rollback}\n\nLog: {}", state.log_file.display());
	app.dialog()
		.message(detail)
		.title("SeekCode")
		.kind(MessageDialogKind::Error)
		.buttons(MessageDialogButtons::OkCancelCustom("Quit".into(), "Try Again".into()))
		.show_with_result(move |result| match result {
			MessageDialogResult::Custom(button) if button == "Quit" => quit_gracefully(&app, 0),
			_ => handle.start(), // "Try Again" (also Esc)
		});
}

// ---------------------------------------------------------------------------
// Application updates
// ---------------------------------------------------------------------------

/// Check the signed GitHub Release feed. Automatic checks stay silent when
/// the network is unavailable; menu-triggered checks always report a result.
fn check_for_updates(app: AppHandle, manual: bool) {
	let state = app.state::<AppState>();
	if state.update_check_running.swap(true, Ordering::SeqCst) {
		if manual {
			show_update_message(&app, "正在检查更新", "另一个更新检查或下载任务正在进行。", false);
		}
		return;
	}

	tauri::async_runtime::spawn(async move {
		let result = match app.updater() {
			Ok(updater) => updater.check().await.map_err(|error| error.to_string()),
			Err(error) => Err(error.to_string()),
		};
		match result {
			Ok(Some(update)) => prompt_to_install_update(app, update),
			Ok(None) if manual => {
				app.state::<AppState>().update_check_running.store(false, Ordering::SeqCst);
				let version = app.package_info().version.to_string();
				show_update_message(&app, "已经是最新版本", &format!("当前版本：{version}"), false);
			}
			Ok(None) => {
				app.state::<AppState>().update_check_running.store(false, Ordering::SeqCst);
				println!("[seekcode] update check: already current");
			}
			Err(error) if manual => {
				app.state::<AppState>().update_check_running.store(false, Ordering::SeqCst);
				show_update_message(&app, "无法检查更新", &error, true);
			}
			Err(error) => {
				app.state::<AppState>().update_check_running.store(false, Ordering::SeqCst);
				eprintln!("[seekcode] automatic update check failed: {error}");
			}
		}
	});
}

fn show_update_message(app: &AppHandle, title: &str, message: &str, error: bool) {
	use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
	let mut dialog = app
		.dialog()
		.message(message)
		.title(title)
		.buttons(MessageDialogButtons::Ok);
	if error {
		dialog = dialog.kind(MessageDialogKind::Error);
	} else {
		dialog = dialog.kind(MessageDialogKind::Info);
	}
	dialog.show(|_| {});
}

fn prompt_to_install_update(app: AppHandle, update: Update) {
	use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
	let current = update.current_version.clone();
	let version = update.version.clone();
	let notes = update.body.as_deref().unwrap_or("本次更新未提供说明。");
	let detail = format!("发现 SeekCode {version}（当前 {current}）。\n\n{notes}");
	let callback_app = app.clone();
	app.dialog()
		.message(detail)
		.title("发现新版本")
		.kind(MessageDialogKind::Info)
		.buttons(MessageDialogButtons::OkCancelCustom("下载并安装".into(), "稍后".into()))
		.show_with_result(move |result| {
			if matches!(result, MessageDialogResult::Custom(ref button) if button == "下载并安装") {
				install_update(callback_app, update);
			} else {
				callback_app
					.state::<AppState>()
					.update_check_running
					.store(false, Ordering::SeqCst);
			}
		});
}

fn install_update(app: AppHandle, update: Update) {
	app.state::<AppState>().update_check_running.store(true, Ordering::SeqCst);
	if let Some(window) = app.get_webview_window("main") {
		let _ = window.eval(UPDATE_MASK_SCRIPT);
	}

	tauri::async_runtime::spawn(async move {
		let bytes = update
			.download(
				|chunk, total| println!("[seekcode] update download: +{chunk} bytes / {total:?}"),
				|| println!("[seekcode] update download complete"),
			)
			.await;

		let bytes = match bytes {
			Ok(bytes) => bytes,
			Err(error) => {
				finish_update_failure(&app, format!("下载或验签失败：{error}"), false);
				return;
			}
		};

		// Installation replaces the app bundle. Stop the managed Harness first
		// so its runtime and session files are settled before the shell restarts.
		let stopped = app
			.state::<AppState>()
			.supervisor
			.stop_blocking(Duration::from_secs(8));
		if !stopped {
			finish_update_failure(&app, "Harness 未能在超时前停止，已取消安装。".into(), true);
			return;
		}

		if let Err(error) = update.install(&bytes) {
			finish_update_failure(&app, format!("安装失败：{error}"), true);
			return;
		}

		let state = app.state::<AppState>();
		state.update_check_running.store(false, Ordering::SeqCst);
		state.quitting.store(true, Ordering::SeqCst);
		app.request_restart();
	});
}

fn finish_update_failure(app: &AppHandle, message: String, harness_was_stopped: bool) {
	let state = app.state::<AppState>();
	state.update_check_running.store(false, Ordering::SeqCst);
	if harness_was_stopped {
		state.supervisor.start();
	}
	if let Some(window) = app.get_webview_window("main") {
		let _ = window.eval(REMOVE_UPDATE_MASK_SCRIPT);
	}
	show_update_message(app, "更新未完成", &message, true);
}

// ---------------------------------------------------------------------------
// Menu events
// ---------------------------------------------------------------------------

fn on_menu_event(app: &AppHandle, event: MenuEvent) {
	let window = app.get_webview_window("main");
	match event.id().as_ref() {
		menu::ID_OPEN_SETTINGS => {
		if let Some(window) = &window {
			let _ = window.eval(OPEN_SETTINGS_SCRIPT);
		}
	}
	menu::ID_RELOAD => {
			if let Some(window) = &window {
				let _ = window.eval("location.reload()");
			}
		}
		menu::ID_FORCE_RELOAD => {
			if let Some(window) = &window {
				let _ = window.eval("location.reload(true)");
			}
		}
		menu::ID_DEVTOOLS => {
			if let Some(window) = &window {
				window.open_devtools();
			}
		}
		menu::ID_ZOOM_IN | menu::ID_ZOOM_OUT | menu::ID_ZOOM_RESET => {
			let state = app.state::<AppState>();
			let mut zoom = state.zoom.lock().unwrap();
			*zoom = match event.id().as_ref() {
				menu::ID_ZOOM_IN => (*zoom * 1.1).min(3.0),
				menu::ID_ZOOM_OUT => (*zoom / 1.1).max(0.5),
				_ => 1.0,
			};
			if let Some(window) = &window {
				let _ = window.set_zoom(*zoom);
			}
		}
		menu::ID_RESTART_HARNESS => begin_restart(app),
		menu::ID_OPEN_DSH_HOME => {
			let path = app.state::<AppState>().dsh_home.clone();
			let _ = std::process::Command::new("open").arg(path).spawn();
		}
		menu::ID_OPEN_LOG => {
			let path = app.state::<AppState>().log_file.clone();
			let _ = std::process::Command::new("open").arg(path).spawn();
		}
		menu::ID_CHECK_UPDATES => check_for_updates(app.clone(), true),
		menu::ID_OPEN_GITHUB => open_in_browser("https://github.com/deepseek-ai/deepseek-harness"),
		_ => {}
	}
}

// ---------------------------------------------------------------------------
// Smoke mode: load, screenshot, report, exit.
// ---------------------------------------------------------------------------

fn finish_smoke(window: WebviewWindow) {
	let app = window.app_handle().clone();
	let state = app.state::<AppState>();
	state.smoke_finished.store(true, Ordering::SeqCst);
	let screenshot_path = state.screenshot_path.clone();
	let dsh_home = state.dsh_home.display().to_string();
	let node_version = state.node_version.lock().unwrap().clone();
	let pid = state.last_pid.lock().unwrap().clone();
	let url = state.last_url.lock().unwrap().clone();

	std::thread::spawn(move || {
		// give the SPA a moment to paint
		std::thread::sleep(Duration::from_millis(2_500));
		let screenshot = capture_window(&window, &screenshot_path);
		let report = serde_json::json!({
			"ok": true,
			"url": url,
			"title": window.title().unwrap_or_else(|_| String::new()),
			"screenshot": match &screenshot {
				Ok(_) => screenshot_path.clone(),
				Err(error) => format!("error: {error}"),
			},
			"harnessPid": pid,
			"dshHome": dsh_home,
			"tauri": tauri::VERSION,
			"node": node_version,
		});
		println!("{report}");
		quit_gracefully(&app, 0);
	});
}

/// Capture the webview. Preferred: WKWebView `takeSnapshotWithConfiguration`
/// (no screen-recording permission needed, like Electron's capturePage).
/// Fallback: `screencapture -l <windowNumber>` (needs Screen Recording).
///
/// All AppKit access happens on the main thread; the caller (any thread)
/// blocks on a channel until the snapshot is done.
#[cfg(target_os = "macos")]
fn capture_window(window: &WebviewWindow, path: &str) -> Result<(), String> {
	let (done_tx, done_rx) = std::sync::mpsc::channel();
	let app = window.app_handle().clone();
	let window = window.clone();
	let path = path.to_string();
	app.clone()
		.run_on_main_thread(move || {
			capture_on_main_thread(&window, &path, done_tx);
		})
		.map_err(|e| e.to_string())?;
	done_rx
		.recv_timeout(Duration::from_secs(15))
		.unwrap_or_else(|_| Err("capture timed out".into()))
}

/// Main-thread half of [`capture_window`].
#[cfg(target_os = "macos")]
fn capture_on_main_thread(window: &WebviewWindow, path: &str, done: std::sync::mpsc::Sender<Result<(), String>>) {
	use objc::runtime::Object;

	// The WKWebView is a *subview* of the window's content view (wry uses
	// addSubview); sending takeSnapshot to the content view itself raises an
	// "unrecognized selector" Objective-C exception. Walk the hierarchy.
	let webview = match window.ns_view() {
		Ok(ptr) if !ptr.is_null() => unsafe { find_wkwebview(ptr as *mut Object) },
		_ => std::ptr::null_mut(),
	};

	if !webview.is_null() && env::var("SEEKCODE_SNAPSHOT_WKWEBVIEW").as_deref() != Ok("0") {
		// Preferred: WKWebView takeSnapshot — no screen-recording permission.
		snapshot_wkwebview(webview as *mut std::ffi::c_void, path.to_string(), done);
		return;
	}

	// Fallback: screencapture by window number.
	use objc::{msg_send, sel, sel_impl};
	let ns_window = match window.ns_window() {
		Ok(ptr) => ptr as *mut Object,
		Err(error) => {
			let _ = done.send(Err(format!("no ns_window: {error}")));
			return;
		}
	};
	let window_number: isize = unsafe { msg_send![ns_window, windowNumber] };
	let output = std::process::Command::new("/usr/sbin/screencapture")
		.args(["-x", "-l", &window_number.to_string(), path])
		.output();
	let result = match output {
		Ok(output) if output.status.success() && std::path::Path::new(path).exists() => Ok(()),
		Ok(output) => Err(String::from_utf8_lossy(&output.stderr).into_owned()),
		Err(error) => Err(error.to_string()),
	};
	let _ = done.send(result);
}

/// Depth-first search for the WKWebView below `view` (main thread only).
#[cfg(target_os = "macos")]
unsafe fn find_wkwebview(view: *mut objc::runtime::Object) -> *mut objc::runtime::Object {
	use objc::runtime::Object;
	use objc::{class, msg_send, sel, sel_impl};

	let is_wk: bool = msg_send![view, isKindOfClass: class!(WKWebView)];
	if is_wk {
		return view;
	}
	let subviews: *mut Object = msg_send![view, subviews];
	if subviews.is_null() {
		return std::ptr::null_mut();
	}
	let count: usize = msg_send![subviews, count];
	let mut index = 0usize;
	while index < count {
		let sub: *mut Object = msg_send![subviews, objectAtIndex: index];
		if !sub.is_null() {
			let found = find_wkwebview(sub);
			if !found.is_null() {
				return found;
			}
		}
		index += 1;
	}
	std::ptr::null_mut()
}

/// WKWebView takeSnapshot → PNG at `path`; reports on `done`.
/// Must be called on the main thread (the completion handler also fires there).
#[cfg(target_os = "macos")]
fn snapshot_wkwebview(webview: *mut std::ffi::c_void, path: String, done: std::sync::mpsc::Sender<Result<(), String>>) {
	use objc::rc::autoreleasepool;
	use objc::runtime::Object;
	use objc::{class, msg_send, sel, sel_impl};

	unsafe {
		let wk = webview as *mut Object;
		autoreleasepool(|| {
			let config: *mut Object = msg_send![class!(WKSnapshotConfiguration), new];
			let block = block::ConcreteBlock::new(move |image: *mut Object, error: *mut Object| {
				let result = if !error.is_null() || image.is_null() {
					Err("wkwebview takeSnapshot failed".to_string())
				} else {
					autoreleasepool(|| {
						// On macOS the snapshot is an NSImage, not UIImage.
						let tiff: *mut Object = msg_send![image, TIFFRepresentation];
						if tiff.is_null() {
							return Err("TIFFRepresentation failed".to_string());
						}
						let rep: *mut Object = msg_send![class!(NSBitmapImageRep), imageRepWithData: tiff];
						if rep.is_null() {
							return Err("NSBitmapImageRep failed".to_string());
						}
						let properties: *mut Object = msg_send![class!(NSDictionary), dictionary];
						// NSBitmapImageFileTypePNG == 4
						let png: *mut Object = msg_send![rep, representationUsingType: 4u64 properties: properties];
						if png.is_null() {
							return Err("PNG representation failed".to_string());
						}
						let c_path = std::ffi::CString::new(path.as_str()).map_err(|_| "invalid path".to_string())?;
						let ns_path: *mut Object = msg_send![class!(NSString), stringWithUTF8String: c_path.as_ptr()];
						let written: bool = msg_send![png, writeToFile: ns_path atomically: true];
						if written {
							Ok(())
						} else {
							Err("writeToFile failed".to_string())
						}
					})
				};
				let _ = done.send(result);
			});
			let block = block.copy();
			// WKWebView retains the handler; leak the copy anyway so the block
			// stays valid even if it does not (smoke mode: one tiny leak).
			let block = Box::leak(Box::new(block));
			let block_ptr: *mut std::ffi::c_void = &**block as *const _ as *mut std::ffi::c_void;
			let _: () = msg_send![wk, takeSnapshotWithConfiguration: config completionHandler: block_ptr];
		});
	}
}

// ---------------------------------------------------------------------------
// Restart (the Harness menu; also the path to apply market installs that
// cannot hot-load — the market's own restart button is disabled via overlay)
// ---------------------------------------------------------------------------

/// Begin a harness restart with full shell-side guardrails.
///
/// The restart has an unavoidable dead window: SIGTERM → the harness shuts
/// down (its own controller force-exits within ~5s) → the supervisor spawns
/// the new process → health check → Ready → the window is recreated at the
/// new URL. For those seconds the page's origin is gone and the UI looks
/// frozen. Three things make that survivable:
///
/// 1. A native "restarting" overlay is eval'd into the live page first, so
///    the user sees intent instead of a dead app (and does not close it).
/// 2. `restarting` arms the quit guards: closing the window or Cmd+Q during
///    the dead window keeps the app alive until Ready rebuilds the window —
///    previously that quit raced the restart and killed it silently.
/// 3. Navigation is blocked while restarting, so a reconnecting page can
///    never trigger a second document load (the known WKWebView crash the
///    destroy-and-recreate dance exists to avoid).
fn begin_restart(app: &AppHandle) {
	println!("[seekcode] restart harness requested; overlaying the page and restarting");
	let state = app.state::<AppState>();
	state.restarting.store(true, Ordering::SeqCst);
	if let Some(window) = app.get_webview_window("main") {
		let _ = window.eval(RESTART_MASK_SCRIPT);
	}
	state.supervisor.restart();
}

// ---------------------------------------------------------------------------
// Quit
// ---------------------------------------------------------------------------

/// Stop the harness (blocking up to 8s), then exit with `code`.
/// The first caller wins; later calls are no-ops while quitting.
fn quit_gracefully(app: &AppHandle, code: i32) {
	let state = app.state::<AppState>();
	if state.quitting.swap(true, Ordering::SeqCst) {
		return;
	}
	state.supervisor.stop_blocking(Duration::from_secs(8));
	let app = app.clone();
	let _ = app.clone().run_on_main_thread(move || app.exit(code));
}

#[cfg(all(test, unix))]
mod tests {
	use super::*;

	fn temp_root(label: &str) -> PathBuf {
		let nonce = std::time::SystemTime::now()
			.duration_since(std::time::UNIX_EPOCH)
			.unwrap_or_default()
			.as_nanos();
		std::env::temp_dir().join(format!("seekcode-{label}-{}-{nonce}", std::process::id()))
	}

	#[test]
	fn bundled_plugin_injection_links_clean_profiles_and_preserves_user_installs() {
		let root = temp_root("default-plugin-test");
		let resources = root.join("app-resources");
		let dsh_home = root.join("dsh-home");
		let plugin = BundledPlugin {
			name: "test-default-plugin",
			resource_path: "resources/default-plugins/node_modules/test-default-plugin",
		};
		let bundled = resources.join(plugin.resource_path);
		std::fs::create_dir_all(&bundled).unwrap();
		std::fs::write(bundled.join("package.json"), r#"{"name":"test-default-plugin","version":"1.0.0"}"#).unwrap();

		ensure_bundled_plugin_injection(&resources, None, &dsh_home, plugin).unwrap();
		let profile = dsh_home.join("profiles/web");
		let module = profile.join("node_modules/test-default-plugin");
		assert_eq!(std::fs::read_link(&module).unwrap(), bundled);
		let manifest: serde_json::Value = serde_json::from_slice(&std::fs::read(profile.join("package.json")).unwrap()).unwrap();
		assert!(manifest["dependencies"][plugin.name].as_str().unwrap().starts_with("link:"));
		assert!(manifest["dsh"]["profile"]["bundles"].as_array().unwrap().iter().any(|entry| entry == plugin.name));

		std::fs::remove_file(&module).unwrap();
		std::fs::create_dir(&module).unwrap();
		let mut manifest = manifest;
		manifest["dependencies"][plugin.name] = serde_json::Value::String("github:owner/test-default-plugin".into());
		std::fs::write(profile.join("package.json"), serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();

		ensure_bundled_plugin_injection(&resources, None, &dsh_home, plugin).unwrap();
		assert!(module.is_dir());
		let preserved: serde_json::Value = serde_json::from_slice(&std::fs::read(profile.join("package.json")).unwrap()).unwrap();
		assert_eq!(preserved["dependencies"][plugin.name], "github:owner/test-default-plugin");

		std::fs::remove_dir_all(root).unwrap();
	}
}
