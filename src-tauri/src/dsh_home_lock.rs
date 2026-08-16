//! Advisory ownership lock for a DSH home used by SeekCode.
//!
//! `flock` is attached to the open file descriptor, so crashes and forced
//! exits release it automatically. The small JSON payload is diagnostic only;
//! lock ownership comes from the kernel, never from stale-file timestamps.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

#[derive(Debug)]
pub struct DshHomeLock {
	file: File,
}

impl DshHomeLock {
	pub fn acquire(dsh_home: &Path) -> Result<Self, String> {
		fs::create_dir_all(dsh_home)
			.map_err(|error| format!("create DSH home {}: {error}", dsh_home.display()))?;
		let path = dsh_home.join(".seekcode.lock");
		let mut file = OpenOptions::new()
			.read(true)
			.write(true)
			.create(true)
			.open(&path)
			.map_err(|error| format!("open DSH home lock {}: {error}", path.display()))?;

		#[cfg(unix)]
		{
			let result = unsafe { libc::flock(std::os::fd::AsRawFd::as_raw_fd(&file), libc::LOCK_EX | libc::LOCK_NB) };
			if result != 0 {
				let mut owner = String::new();
				let _ = file.read_to_string(&mut owner);
				let detail = owner.trim();
				return Err(if detail.is_empty() {
					format!("DSH home is already in use: {}", dsh_home.display())
				} else {
					format!("DSH home is already in use: {} ({detail})", dsh_home.display())
				});
			}
		}

		file.set_len(0).map_err(|error| format!("reset DSH home lock: {error}"))?;
		file.seek(SeekFrom::Start(0)).map_err(|error| format!("seek DSH home lock: {error}"))?;
		write!(file, "pid={} app=SeekCode\n", std::process::id())
			.map_err(|error| format!("write DSH home lock: {error}"))?;
		file.sync_data().map_err(|error| format!("sync DSH home lock: {error}"))?;
		Ok(Self { file })
	}
}

impl Drop for DshHomeLock {
	fn drop(&mut self) {
		#[cfg(unix)]
		unsafe {
			libc::flock(std::os::fd::AsRawFd::as_raw_fd(&self.file), libc::LOCK_UN);
		}
		// Keep the inode in place: unlinking a flock file creates a race where
		// another process can lock a new inode while the old one is still held.
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::time::{SystemTime, UNIX_EPOCH};

	#[test]
	#[cfg(unix)]
	fn a_second_owner_cannot_lock_the_same_home() {
		let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
		let home = std::env::temp_dir().join(format!("seekcode-dsh-lock-{}-{nonce}", std::process::id()));
		let first = DshHomeLock::acquire(&home).unwrap();
		assert!(DshHomeLock::acquire(&home).unwrap_err().contains("already in use"));
		drop(first);
		DshHomeLock::acquire(&home).unwrap();
		fs::remove_dir_all(home).unwrap();
	}
}
