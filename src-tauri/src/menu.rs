// SeekCode — native macOS application menu (Tauri v2).
//
// Mirrors the Electron menu: app menu, File/Edit/View/Window/Help plus a
// Harness menu with restart + log/home shortcuts. WebView affordances
// (Reload / DevTools / zoom) are wired to WebviewWindow APIs in main.rs.

use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::AppHandle;

pub const ID_OPEN_SETTINGS: &str = "seekcode.open-settings";
pub const ID_RELOAD: &str = "seekcode.reload";
pub const ID_FORCE_RELOAD: &str = "seekcode.force-reload";
pub const ID_DEVTOOLS: &str = "seekcode.devtools";
pub const ID_ZOOM_IN: &str = "seekcode.zoom-in";
pub const ID_ZOOM_OUT: &str = "seekcode.zoom-out";
pub const ID_ZOOM_RESET: &str = "seekcode.zoom-reset";
pub const ID_RESTART_HARNESS: &str = "seekcode.restart-harness";
pub const ID_OPEN_DSH_HOME: &str = "seekcode.open-dsh-home";
pub const ID_OPEN_LOG: &str = "seekcode.open-log";
pub const ID_CHECK_UPDATES: &str = "seekcode.check-updates";
pub const ID_OPEN_GITHUB: &str = "seekcode.open-github";

pub fn build(app: &AppHandle) -> tauri::Result<()> {
	let about = AboutMetadata {
		name: Some("SeekCode".into()),
		version: Some(app.package_info().version.to_string()),
		short_version: None,
		comments: None,
		authors: None,
		website: None,
		website_label: None,
		copyright: Some("© SeekCode".into()),
		license: None,
		credits: None,
		icon: None,
	};

	let app_menu = Submenu::with_items(
		app,
		"SeekCode",
		true,
		&[
			&PredefinedMenuItem::about(app, Some("SeekCode"), Some(about))?,
			&MenuItem::with_id(app, ID_CHECK_UPDATES, "Check for Updates…", true, None::<&str>)?,
			&PredefinedMenuItem::separator(app)?,
			// macOS convention: Settings… right after About, on Cmd+,.
			&MenuItem::with_id(app, ID_OPEN_SETTINGS, "Settings…", true, Some("CmdOrCtrl+,"))?,
			&PredefinedMenuItem::separator(app)?,
			&PredefinedMenuItem::services(app, None)?,
			&PredefinedMenuItem::separator(app)?,
			&PredefinedMenuItem::hide(app, None)?,
			&PredefinedMenuItem::hide_others(app, None)?,
			&PredefinedMenuItem::show_all(app, None)?,
			&PredefinedMenuItem::separator(app)?,
			&PredefinedMenuItem::quit(app, None)?,
		],
	)?;

	let file_menu = Submenu::with_items(
		app,
		"File",
		true,
		&[&PredefinedMenuItem::close_window(app, None)?],
	)?;

	let edit_menu = Submenu::with_items(
		app,
		"Edit",
		true,
		&[
			&PredefinedMenuItem::undo(app, None)?,
			&PredefinedMenuItem::redo(app, None)?,
			&PredefinedMenuItem::separator(app)?,
			&PredefinedMenuItem::cut(app, None)?,
			&PredefinedMenuItem::copy(app, None)?,
			&PredefinedMenuItem::paste(app, None)?,
			&PredefinedMenuItem::select_all(app, None)?,
		],
	)?;

	let view_menu = Submenu::with_items(
		app,
		"View",
		true,
		&[
			// Cmd+R accelerator deliberately omitted: keyboard refresh of the
			// harness UI is disabled; Reload stays available via the menu only.
			&MenuItem::with_id(app, ID_RELOAD, "Reload", true, None::<&str>)?,
			&MenuItem::with_id(app, ID_FORCE_RELOAD, "Force Reload", true, Some("CmdOrCtrl+Shift+F"))?,
			&MenuItem::with_id(app, ID_DEVTOOLS, "Toggle Developer Tools", true, Some("CmdOrCtrl+Alt+I"))?,
			&PredefinedMenuItem::separator(app)?,
			&MenuItem::with_id(app, ID_ZOOM_RESET, "Actual Size", true, Some("CmdOrCtrl+0"))?,
			&MenuItem::with_id(app, ID_ZOOM_IN, "Zoom In", true, Some("CmdOrCtrl+Plus"))?,
			&MenuItem::with_id(app, ID_ZOOM_OUT, "Zoom Out", true, Some("CmdOrCtrl+-"))?,
			&PredefinedMenuItem::separator(app)?,
			&PredefinedMenuItem::fullscreen(app, None)?,
		],
	)?;

	let harness_menu = Submenu::with_items(
		app,
		"Harness",
		true,
		&[
			&MenuItem::with_id(app, ID_RESTART_HARNESS, "Restart Harness", true, Some("CmdOrCtrl+Shift+R"))?,
			&PredefinedMenuItem::separator(app)?,
			&MenuItem::with_id(app, ID_OPEN_DSH_HOME, "Open DSH Home in Finder", true, None::<&str>)?,
			&MenuItem::with_id(app, ID_OPEN_LOG, "Open Harness Log", true, None::<&str>)?,
		],
	)?;

	let window_menu = Submenu::with_items(
		app,
		"Window",
		true,
		&[
			&PredefinedMenuItem::minimize(app, None)?,
			&PredefinedMenuItem::maximize(app, None)?,
			&PredefinedMenuItem::separator(app)?,
			&PredefinedMenuItem::fullscreen(app, None)?,
		],
	)?;

	let help_menu = Submenu::with_items(
		app,
		"Help",
		true,
		&[&MenuItem::with_id(app, ID_OPEN_GITHUB, "DeepSeek Harness on GitHub", true, None::<&str>)?],
	)?;

	let menu = Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &view_menu, &harness_menu, &window_menu, &help_menu])?;
	app.set_menu(menu)?;
	Ok(())
}
