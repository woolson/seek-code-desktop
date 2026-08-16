//! Versioned extraction of the compressed DSH runtime shipped in release apps.
//!
//! Debug builds keep using `src-tauri/resources/dsh` directly. Release builds
//! verify the signed bundle archive, extract it into the app data directory,
//! and atomically publish a ready runtime. A content-addressed directory makes
//! repeat launches cheap and lets app upgrades coexist safely.

use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const BUNDLE_DIR: &str = "resources/runtime-bundle";
const MANIFEST_NAME: &str = "dsh-runtime.json";
const READY_NAME: &str = ".seekcode-runtime-ready";
const LOCK_STALE_AFTER: Duration = Duration::from_secs(5 * 60);
const LOCK_WAIT: Duration = Duration::from_secs(2 * 60);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeManifest {
	schema_version: u32,
	runtime_id: String,
	seekcode_version: String,
	minimum_seekcode_version: String,
	dsh_version: String,
	node_version: String,
	node_archive_sha256: String,
	pnpm_version: String,
	default_plugins: BTreeMap<String, String>,
	platform: String,
	arch: String,
	archive: String,
	archive_sha256: String,
	entry: String,
	archive_bytes: u64,
}

pub struct PreparedRuntime {
	pub dsh_entry: PathBuf,
	/// Release-only content-addressed directory. Cleanup is deliberately
	/// deferred until the harness reports Ready, so a bad upgrade preserves
	/// every previously bootable runtime.
	pub active_runtime_dir: Option<PathBuf>,
}

struct ExtractionLock {
	path: PathBuf,
}

impl Drop for ExtractionLock {
	fn drop(&mut self) {
		let _ = fs::remove_file(&self.path);
	}
}

/// Return the DSH CLI entry, extracting the release archive on first launch.
pub fn prepare_dsh_entry(resource_dir: &Path, app_data_dir: &Path, node_bin: &Path) -> Result<PreparedRuntime, String> {
	let dev_entry = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
		.join("resources/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js");
	if cfg!(debug_assertions) {
		return dev_entry.exists().then_some(PreparedRuntime {
			dsh_entry: dev_entry.clone(),
			active_runtime_dir: None,
		}).ok_or_else(|| format!("development DSH entry not found at {}", dev_entry.display()));
	}

	let bundle_dir = resource_dir.join(BUNDLE_DIR);
	let manifest_path = bundle_dir.join(MANIFEST_NAME);
	let manifest: RuntimeManifest = serde_json::from_slice(
		&fs::read(&manifest_path)
			.map_err(|error| format!("read runtime manifest {}: {error}", manifest_path.display()))?,
	)
	.map_err(|error| format!("parse runtime manifest {}: {error}", manifest_path.display()))?;
	validate_manifest(&manifest)?;
	validate_bundled_node(node_bin, &manifest)?;

	let archive_path = bundle_dir.join(&manifest.archive);
	let metadata = fs::metadata(&archive_path)
		.map_err(|error| format!("stat runtime archive {}: {error}", archive_path.display()))?;
	if metadata.len() != manifest.archive_bytes {
		return Err(format!(
			"runtime archive size mismatch: expected {}, got {}",
			manifest.archive_bytes,
			metadata.len()
		));
	}
	let actual_sha256 = sha256_file(&archive_path)?;
	if actual_sha256 != manifest.archive_sha256 {
		return Err(format!(
			"runtime archive checksum mismatch: expected {}, got {actual_sha256}",
			manifest.archive_sha256
		));
	}

	let fingerprint = &actual_sha256[..16];
	let runtime_root = app_data_dir.join("runtime");
	let target = runtime_root.join(format!("{}-{fingerprint}", manifest.runtime_id));
	let entry = target.join(&manifest.entry);
	if runtime_ready(&target, &manifest.archive_sha256, &entry) {
		return Ok(PreparedRuntime { dsh_entry: entry, active_runtime_dir: Some(target) });
	}

	fs::create_dir_all(&runtime_root)
		.map_err(|error| format!("create runtime root {}: {error}", runtime_root.display()))?;
	let lock_path = runtime_root.join(format!(".extract-{fingerprint}.lock"));
	let _lock = acquire_lock(&lock_path, &target, &manifest.archive_sha256, &entry)?;
	if runtime_ready(&target, &manifest.archive_sha256, &entry) {
		return Ok(PreparedRuntime { dsh_entry: entry, active_runtime_dir: Some(target) });
	}

	if target.exists() {
		fs::remove_dir_all(&target)
			.map_err(|error| format!("remove incomplete runtime {}: {error}", target.display()))?;
	}
	let nonce = SystemTime::now()
		.duration_since(UNIX_EPOCH)
		.unwrap_or_default()
		.as_nanos();
	let staging = runtime_root.join(format!(".extract-{}-{nonce}", std::process::id()));
	fs::create_dir(&staging)
		.map_err(|error| format!("create runtime staging directory {}: {error}", staging.display()))?;

	let extraction = (|| {
		validate_archive_listing(&archive_path)?;
		let output = Command::new("/usr/bin/tar")
			.args(["-xzf"])
			.arg(&archive_path)
			.arg("-C")
			.arg(&staging)
			.env("COPYFILE_DISABLE", "1")
			.output()
			.map_err(|error| format!("launch /usr/bin/tar: {error}"))?;
		if !output.status.success() {
			return Err(format!(
				"extract runtime archive: {}",
				String::from_utf8_lossy(&output.stderr).trim()
			));
		}

		let staged_entry = staging.join(&manifest.entry);
		if !staged_entry.is_file() {
			return Err(format!("runtime entry missing after extraction: {}", staged_entry.display()));
		}
		let staged_pnpm = staging.join("dsh/node_modules/@deepseek-ai/dsh/vendor/pnpm/bin/pnpm.cjs");
		if !staged_pnpm.is_file() {
			return Err(format!("bundled pnpm missing after extraction: {}", staged_pnpm.display()));
		}

		fs::write(staging.join(READY_NAME), format!("{}\n", manifest.archive_sha256))
			.map_err(|error| format!("write runtime ready marker: {error}"))?;
		fs::rename(&staging, &target).map_err(|error| {
			format!(
				"publish extracted runtime {} -> {}: {error}",
				staging.display(),
				target.display()
			)
		})?;
		Ok(())
	})();
	if let Err(error) = extraction {
		let _ = fs::remove_dir_all(&staging);
		return Err(error);
	}

	println!("[seekcode] DSH runtime extracted -> {}", target.display());
	Ok(PreparedRuntime {
		dsh_entry: target.join(&manifest.entry),
		active_runtime_dir: Some(target),
	})
}

/// Expose DSH's vendored pnpm on PATH for plugins that probe a bare `pnpm`.
///
/// DSH itself can fall back to `vendor/pnpm`, but dshmarket intentionally
/// probes PATH before enabling install actions. Finder-launched apps do not
/// inherit the user's shell PATH, so provide a stable app-managed symlink.
pub fn prepare_bundled_tool_dir(app_data_dir: &Path, dsh_entry: &Path) -> Result<PathBuf, String> {
	let package_root = dsh_entry
		.parent()
		.and_then(Path::parent)
		.ok_or_else(|| format!("cannot resolve DSH package root from {}", dsh_entry.display()))?;
	let pnpm_entry = package_root.join("vendor/pnpm/bin/pnpm.mjs");
	if !pnpm_entry.is_file() {
		return Err(format!("bundled pnpm entry not found at {}", pnpm_entry.display()));
	}

	let tool_dir = app_data_dir.join("bin");
	fs::create_dir_all(&tool_dir)
		.map_err(|error| format!("create bundled tool directory {}: {error}", tool_dir.display()))?;
	let pnpm_link = tool_dir.join("pnpm");
	match fs::symlink_metadata(&pnpm_link) {
		Ok(metadata) if metadata.file_type().is_symlink() => {
			let current = fs::read_link(&pnpm_link)
				.map_err(|error| format!("read bundled pnpm symlink {}: {error}", pnpm_link.display()))?;
			if current != pnpm_entry {
				fs::remove_file(&pnpm_link)
					.map_err(|error| format!("replace bundled pnpm symlink {}: {error}", pnpm_link.display()))?;
				#[cfg(unix)]
				std::os::unix::fs::symlink(&pnpm_entry, &pnpm_link)
					.map_err(|error| format!("create bundled pnpm symlink {}: {error}", pnpm_link.display()))?;
			}
		}
		Ok(_) => {
			return Err(format!(
				"{} exists and is not a SeekCode-managed symlink",
				pnpm_link.display()
			));
		}
		Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
			#[cfg(unix)]
			std::os::unix::fs::symlink(&pnpm_entry, &pnpm_link)
				.map_err(|error| format!("create bundled pnpm symlink {}: {error}", pnpm_link.display()))?;
		}
		Err(error) => return Err(format!("inspect bundled pnpm symlink {}: {error}", pnpm_link.display())),
	}
	Ok(tool_dir)
}

/// After the active harness has booted successfully, retain the active
/// runtime plus the newest `keep_previous` ready versions. Unknown entries,
/// symlinks, incomplete extractions, and lock files are never touched.
pub fn cleanup_old_runtimes(active: &Path, keep_previous: usize) -> Result<Vec<PathBuf>, String> {
	let runtime_root = active
		.parent()
		.ok_or_else(|| format!("active runtime has no parent: {}", active.display()))?;
	let mut candidates = Vec::new();
	for item in fs::read_dir(runtime_root)
		.map_err(|error| format!("read runtime root {}: {error}", runtime_root.display()))?
	{
		let item = item.map_err(|error| format!("read runtime directory entry: {error}"))?;
		let path = item.path();
		let file_type = item.file_type().map_err(|error| format!("inspect {}: {error}", path.display()))?;
		let managed_name = item.file_name().to_string_lossy().starts_with("dsh-");
		if path == active || !file_type.is_dir() || !managed_name || !path.join(READY_NAME).is_file() {
			continue;
		}
		let modified = item.metadata().and_then(|metadata| metadata.modified()).unwrap_or(UNIX_EPOCH);
		candidates.push((modified, path));
	}
	candidates.sort_by(|left, right| right.0.cmp(&left.0));
	let mut removed = Vec::new();
	for (_, path) in candidates.into_iter().skip(keep_previous) {
		fs::remove_dir_all(&path).map_err(|error| format!("remove old runtime {}: {error}", path.display()))?;
		removed.push(path);
	}
	Ok(removed)
}

fn validate_bundled_node(node_bin: &Path, manifest: &RuntimeManifest) -> Result<(), String> {
	if !node_bin.is_file() {
		return Err(format!("bundled Node not found at {}", node_bin.display()));
	}
	// Do not hash the packaged Mach-O here: Developer ID signing legitimately
	// rewrites its LC_CODE_SIGNATURE after this manifest is generated. The
	// official input archive digest is pinned in the manifest, the exact
	// runtime version is checked below, and macOS validates the final signed
	// nested executable as part of the app bundle.
	let output = Command::new(node_bin)
		.arg("--version")
		.output()
		.map_err(|error| format!("launch bundled Node for version check: {error}"))?;
	if !output.status.success() {
		return Err("bundled Node version check failed".into());
	}
	let actual_version = String::from_utf8_lossy(&output.stdout).trim().trim_start_matches('v').to_string();
	if actual_version != manifest.node_version {
		return Err(format!(
			"bundled Node version mismatch: expected {}, got {actual_version}",
			manifest.node_version
		));
	}
	Ok(())
}

fn validate_manifest(manifest: &RuntimeManifest) -> Result<(), String> {
	if manifest.schema_version != 3 {
		return Err(format!("unsupported runtime manifest schema {}", manifest.schema_version));
	}
	for (name, value) in [
		("seekcodeVersion", manifest.seekcode_version.as_str()),
		("minimumSeekcodeVersion", manifest.minimum_seekcode_version.as_str()),
		("dshVersion", manifest.dsh_version.as_str()),
		("nodeVersion", manifest.node_version.as_str()),
		("pnpmVersion", manifest.pnpm_version.as_str()),
	] {
		if value.is_empty() || value.chars().any(char::is_whitespace) {
			return Err(format!("{name} is missing or invalid"));
		}
	}
	for name in ["dsh-better-sidebar", "dsh-global-rules", "dshmarket", "seekcode-codex-theme"] {
		let version = manifest.default_plugins.get(name).map(String::as_str).unwrap_or_default();
		if version.is_empty() || version.chars().any(char::is_whitespace) {
			return Err(format!("defaultPlugins.{name} is missing or invalid"));
		}
	}
	if manifest.seekcode_version != env!("CARGO_PKG_VERSION") {
		return Err(format!(
			"runtime was built for SeekCode {}, app is {}",
			manifest.seekcode_version,
			env!("CARGO_PKG_VERSION")
		));
	}
	if manifest.minimum_seekcode_version != manifest.seekcode_version {
		return Err("minimumSeekcodeVersion must match seekcodeVersion for bundled runtimes".into());
	}
	let expected_platform = if std::env::consts::OS == "macos" { "darwin" } else { std::env::consts::OS };
	let expected_arch = if std::env::consts::ARCH == "aarch64" { "arm64" } else { std::env::consts::ARCH };
	if manifest.platform != expected_platform || manifest.arch != expected_arch {
		return Err(format!(
			"runtime target {}-{} does not match {}-{}",
			manifest.platform,
			manifest.arch,
			expected_platform,
			expected_arch
		));
	}
	if manifest.runtime_id.is_empty()
		|| !manifest.runtime_id.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_'))
	{
		return Err("runtimeId contains unsafe path characters".into());
	}
	if !is_safe_relative_path(Path::new(&manifest.archive)) || Path::new(&manifest.archive).components().count() != 1 {
		return Err("archive must be a safe file name".into());
	}
	if !is_safe_relative_path(Path::new(&manifest.entry)) || !manifest.entry.starts_with("dsh/") {
		return Err("entry must be a safe path below dsh/".into());
	}
	if manifest.archive_sha256.len() != 64
		|| !manifest.archive_sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
	{
		return Err("archiveSha256 is not a SHA-256 hex digest".into());
	}
	if manifest.node_archive_sha256.len() != 64
		|| !manifest.node_archive_sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
	{
		return Err("nodeArchiveSha256 is not a SHA-256 hex digest".into());
	}
	Ok(())
}

fn is_safe_relative_path(path: &Path) -> bool {
	!path.as_os_str().is_empty() && path.components().all(|component| matches!(component, Component::Normal(_)))
}

fn sha256_file(path: &Path) -> Result<String, String> {
	let mut file = File::open(path).map_err(|error| format!("open {} for checksum: {error}", path.display()))?;
	let mut digest = Sha256::new();
	let mut buffer = [0_u8; 1024 * 1024];
	loop {
		let count = file.read(&mut buffer).map_err(|error| format!("read {} for checksum: {error}", path.display()))?;
		if count == 0 {
			break;
		}
		digest.update(&buffer[..count]);
	}
	Ok(format!("{:x}", digest.finalize()))
}

fn runtime_ready(target: &Path, expected_sha256: &str, entry: &Path) -> bool {
	entry.is_file()
		&& fs::read_to_string(target.join(READY_NAME))
			.map(|value| value.trim() == expected_sha256)
			.unwrap_or(false)
}

fn acquire_lock(lock_path: &Path, target: &Path, expected_sha256: &str, entry: &Path) -> Result<ExtractionLock, String> {
	let deadline = Instant::now() + LOCK_WAIT;
	loop {
		match OpenOptions::new().write(true).create_new(true).open(lock_path) {
			Ok(mut file) => {
				let _ = writeln!(file, "pid={}", std::process::id());
				return Ok(ExtractionLock { path: lock_path.to_path_buf() });
			}
			Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
				if runtime_ready(target, expected_sha256, entry) {
					return Ok(ExtractionLock { path: PathBuf::new() });
				}
				let stale = fs::metadata(lock_path)
					.and_then(|metadata| metadata.modified())
					.ok()
					.and_then(|modified| modified.elapsed().ok())
					.is_some_and(|age| age > LOCK_STALE_AFTER);
				if stale {
					let _ = fs::remove_file(lock_path);
					continue;
				}
				if Instant::now() >= deadline {
					return Err(format!("timed out waiting for runtime extraction lock {}", lock_path.display()));
				}
				thread::sleep(Duration::from_millis(250));
			}
			Err(error) => return Err(format!("create extraction lock {}: {error}", lock_path.display())),
		}
	}
}

fn validate_archive_listing(archive_path: &Path) -> Result<(), String> {
	let output = Command::new("/usr/bin/tar")
		.args(["-tzf"])
		.arg(archive_path)
		.output()
		.map_err(|error| format!("inspect runtime archive: {error}"))?;
	if !output.status.success() {
		return Err(format!(
			"inspect runtime archive: {}",
			String::from_utf8_lossy(&output.stderr).trim()
		));
	}
	for line in String::from_utf8_lossy(&output.stdout).lines() {
		let normalized = line.strip_suffix('/').unwrap_or(line);
		if !normalized.is_empty() && !is_safe_relative_path(Path::new(normalized)) {
			return Err(format!("runtime archive contains unsafe path: {line}"));
		}
	}
	Ok(())
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn accepts_only_normal_relative_paths() {
		assert!(is_safe_relative_path(Path::new("dsh/node_modules/pkg/index.js")));
		assert!(!is_safe_relative_path(Path::new("../escape")));
		assert!(!is_safe_relative_path(Path::new("/absolute")));
		assert!(!is_safe_relative_path(Path::new("dsh/../escape")));
	}

	#[test]
	#[cfg(target_os = "macos")]
	fn accepts_node_style_macos_target_names() {
		let manifest = RuntimeManifest {
			schema_version: 3,
			runtime_id: "dsh-test-darwin-arm64".into(),
			seekcode_version: env!("CARGO_PKG_VERSION").into(),
			minimum_seekcode_version: env!("CARGO_PKG_VERSION").into(),
			dsh_version: "0.1.0-test".into(),
			node_version: "22.19.0".into(),
			node_archive_sha256: "1".repeat(64),
			pnpm_version: "10.0.0".into(),
			default_plugins: BTreeMap::from([
				("dsh-better-sidebar".into(), "0.12.2".into()),
				("dsh-global-rules".into(), "0.1.0".into()),
				("dshmarket".into(), "1.5.0".into()),
				("seekcode-codex-theme".into(), "0.1.0".into()),
			]),
			platform: "darwin".into(),
			arch: "arm64".into(),
			archive: "dsh-runtime.tar.gz".into(),
			archive_sha256: "0".repeat(64),
			entry: "dsh/node_modules/@deepseek-ai/dsh/lib/bin.js".into(),
			archive_bytes: 1,
		};
		assert!(validate_manifest(&manifest).is_ok());
	}

	#[test]
	fn cleanup_keeps_active_and_newest_previous_runtime() {
		let nonce = SystemTime::now()
			.duration_since(UNIX_EPOCH)
			.unwrap_or_default()
			.as_nanos();
		let root = std::env::temp_dir().join(format!("seekcode-runtime-cleanup-{}-{nonce}", std::process::id()));
		fs::create_dir_all(&root).unwrap();
		let make_ready = |name: &str| {
			let path = root.join(name);
			fs::create_dir(&path).unwrap();
			fs::write(path.join(READY_NAME), "digest\n").unwrap();
			path
		};
		let oldest = make_ready("dsh-oldest");
		thread::sleep(Duration::from_millis(10));
		let previous = make_ready("dsh-previous");
		thread::sleep(Duration::from_millis(10));
		let active = make_ready("dsh-active");
		let unknown = make_ready("other-runtime");

		let removed = cleanup_old_runtimes(&active, 1).unwrap();
		assert_eq!(removed, vec![oldest.clone()]);
		assert!(!oldest.exists());
		assert!(previous.exists());
		assert!(active.exists());
		assert!(unknown.exists());
		fs::remove_dir_all(root).unwrap();
	}

	#[test]
	#[cfg(unix)]
	fn bundled_pnpm_symlink_tracks_the_active_runtime() {
		let nonce = SystemTime::now()
			.duration_since(UNIX_EPOCH)
			.unwrap_or_default()
			.as_nanos();
		let root = std::env::temp_dir().join(format!("seekcode-runtime-test-{}-{nonce}", std::process::id()));
		let data_dir = root.join("data");

		let make_runtime = |name: &str| {
			let package = root.join(name).join("dsh/node_modules/@deepseek-ai/dsh");
			let entry = package.join("lib/bin.js");
			let pnpm = package.join("vendor/pnpm/bin/pnpm.mjs");
			fs::create_dir_all(entry.parent().unwrap()).unwrap();
			fs::create_dir_all(pnpm.parent().unwrap()).unwrap();
			fs::write(&entry, "").unwrap();
			fs::write(&pnpm, "").unwrap();
			(entry, pnpm)
		};

		let (first_entry, first_pnpm) = make_runtime("one");
		let tool_dir = prepare_bundled_tool_dir(&data_dir, &first_entry).unwrap();
		assert_eq!(fs::read_link(tool_dir.join("pnpm")).unwrap(), first_pnpm);

		let (second_entry, second_pnpm) = make_runtime("two");
		prepare_bundled_tool_dir(&data_dir, &second_entry).unwrap();
		assert_eq!(fs::read_link(tool_dir.join("pnpm")).unwrap(), second_pnpm);

		fs::remove_dir_all(root).unwrap();
	}
}
