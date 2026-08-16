// SeekCode — DSH harness child-process supervisor.
//
// The DeepSeek Harness (the `@deepseek-ai/dsh` web profile) is a long-lived
// Node.js server. Instead of embedding it in the app process (its shutdown
// controller owns SIGINT/SIGTERM and `process.exit`), we run it as a child
// process through the bundled Node sidecar. That gives us:
//   - crash isolation: a harness fault cannot take the app shell down;
//   - a single Node ABI story: the bundled Node (22.x, whatever fetch-node
//     pinned) matches what the harness is developed against, incl. `node:sqlite`;
//   - graceful lifecycle: we own start/stop/restart with backoff.
//
// The harness announces its listening URL as `dsh web: http://127.0.0.1:<port>`
// on stdout once the server is up; we parse that line, health-check the HTTP
// endpoint, and only then hand the URL to the shell (window navigation).

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{sync_channel, Receiver, Sender, SyncSender};
use std::sync::Arc;
use std::time::{Duration, Instant};

use libc::{SIGKILL, SIGTERM};

/// stdout line announcing the serving URL, e.g. `dsh web: http://127.0.0.1:54352`.
const URL_MARKER: &str = "dsh web: ";
/// How long we wait for the URL line and a healthy endpoint before giving up.
const START_TIMEOUT: Duration = Duration::from_secs(90);
/// Poll interval while health-checking the HTTP endpoint.
const HEALTH_POLL: Duration = Duration::from_millis(300);
/// Grace period after SIGTERM before we SIGKILL the harness. The harness's
/// own shutdown controller force-exits after at most 5s, so 8s gives it a
/// comfortable margin — SIGKILL should be a last resort, not a coin flip at
/// the 5s boundary.
const STOP_GRACE: Duration = Duration::from_secs(8);
/// Restart backoff between crash restarts (1s / 2.5s / 6s).
const RESTART_DELAYS_MS: [u64; 3] = [1_000, 2_500, 6_000];

/// Everything the supervisor needs to boot the harness.
#[derive(Clone, Debug)]
pub struct HarnessConfig {
	/// Bundled Node.js binary (sidecar).
	pub node_bin: PathBuf,
	/// `@deepseek-ai/dsh/lib/bin.js` inside the bundled resources.
	pub dsh_entry: PathBuf,
	/// `$DSH_HOME` for the child (`~/.dsh` by default).
	pub dsh_home: PathBuf,
	/// Where stdout/stderr + supervisor lines are appended.
	pub log_file: PathBuf,
	/// Optional `--patch` overlay for the harness invocation. The shell uses
	/// it to configure bundled plugins (e.g. `allowRestart: false` for the
	/// market: its detached self-restart would escape this supervisor). Only
	/// passed when the file exists, so a missing overlay never blocks a boot.
	pub market_patch: Option<PathBuf>,
	/// Directories prepended to PATH for GUI launches. This exposes the
	/// bundled Node and DSH's vendored pnpm to plugins such as dshmarket.
	pub tool_paths: Vec<PathBuf>,
}

/// Events the supervisor emits on its worker thread.
#[derive(Debug)]
pub enum Event {
	/// The harness HTTP endpoint is healthy; `url` is its serving URL.
	Ready { url: String, pid: u32 },
	/// A log line (already appended to the log file by the supervisor).
	Log { line: String },
	/// The harness child exited unexpectedly (restart policy handled inside).
	Exited { code: Option<i32>, signal: Option<i32> },
	/// Startup failed, or we gave up restarting. The shell should tell the user.
	Failed { message: String },
}

enum Msg {
	Start,
	Restart,
	Stop { ack: Option<SyncSender<()>> },
	Line { stream: &'static str, line: String },
	Healthy { url: String },
	HealthFailed { message: String },
}

/// Cheap cloneable handle: send commands to the supervisor thread.
#[derive(Clone)]
pub struct SupervisorHandle {
	tx: Sender<Msg>,
}

impl SupervisorHandle {
	pub fn start(&self) {
		let _ = self.tx.send(Msg::Start);
	}

	pub fn restart(&self) {
		let _ = self.tx.send(Msg::Restart);
	}

	/// Stop the harness (SIGTERM → SIGKILL) and block until it is reaped.
	/// Returns false if the supervisor did not acknowledge in time.
	pub fn stop_blocking(&self, timeout: Duration) -> bool {
		let (ack_tx, ack_rx) = sync_channel(0);
		if self.tx.send(Msg::Stop { ack: Some(ack_tx) }).is_err() {
			return true; // supervisor already gone
		}
		ack_rx.recv_timeout(timeout).is_ok()
	}
}

/// Owns the supervisor thread; the app holds it for the supervisor's lifetime.
pub struct HarnessSupervisor {
	handle: SupervisorHandle,
}

impl HarnessSupervisor {
	/// Spawn the supervisor thread. `on_event` runs on that thread.
	pub fn spawn<F>(config: HarnessConfig, on_event: F) -> Self
	where
		F: Fn(Event) + Send + 'static,
	{
		let (tx, rx) = std::sync::mpsc::channel();
		let handle_tx = tx.clone();
		std::thread::Builder::new()
			.name("harness-supervisor".into())
			.spawn(move || run(Inner { config, on_event: Arc::new(on_event), rx, tx, child: None, url: None, pid: None, restart_count: 0, stopping: false }))
			.expect("failed to spawn harness supervisor thread");
		Self { handle: SupervisorHandle { tx: handle_tx } }
	}

	pub fn handle(&self) -> SupervisorHandle {
		self.handle.clone()
	}
}

struct Inner<F> {
	config: HarnessConfig,
	on_event: Arc<F>,
	rx: Receiver<Msg>,
	tx: Sender<Msg>,
	child: Option<Child>,
	url: Option<String>,
	pid: Option<u32>,
	restart_count: u32,
	stopping: bool,
}

fn run<F: Fn(Event) + Send + 'static>(mut inner: Inner<F>) {
	loop {
		match inner.rx.recv_timeout(Duration::from_millis(100)) {
			Ok(Msg::Start) => {
				inner.restart_count = 0;
				inner.start();
			}
			Ok(Msg::Restart) => {
				inner.stop();
				inner.restart_count = 0;
				inner.start();
			}
			Ok(Msg::Stop { ack }) => {
				inner.stop();
				if let Some(ack) = ack {
					let _ = ack.send(());
				}
			}
			Ok(Msg::Line { stream, line }) => inner.on_line(stream, &line),
			Ok(Msg::Healthy { url }) => inner.on_healthy(url),
			Ok(Msg::HealthFailed { message }) => (inner.on_event)(Event::Failed { message }),
			Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
				let exited = inner.child.as_mut().and_then(|c| c.try_wait().ok().flatten());
				if exited.is_some() {
					inner.on_child_exit();
				}
			}
			Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
		}
	}
}

impl<F: Fn(Event) + Send + 'static> Inner<F> {
	fn emit(&self, event: Event) {
		(self.on_event)(event);
	}

	fn log(&self, line: &str) {
		use std::fs::OpenOptions;
		if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&self.config.log_file) {
			let _ = writeln!(file, "{} {line}", now_iso());
		}
		self.emit(Event::Log { line: line.to_string() });
	}

	fn start(&mut self) {
		if self.child.is_some() {
			return;
		}
		self.stopping = false;

		let entry = self.config.dsh_entry.display().to_string();
		let mut args = vec![entry, "--profile".into(), "web".into()];
		if let Some(patch) = &self.config.market_patch {
			if patch.is_file() {
				args.push("--patch".into());
				args.push(patch.display().to_string());
			}
		}
		// Launcher flags must precede the web app's own arguments: dsh uses
		// pass-through parsing, so everything after --port belongs to the app.
		args.extend(["--port".into(), "0".into(), "--host".into(), "127.0.0.1".into()]);
		self.log(&format!("spawn: {} {}", self.config.node_bin.display(), args.join(" ")));

		let mut cmd = Command::new(&self.config.node_bin);
		cmd.args(&args);
		cmd.env("DSH_HOME", &self.config.dsh_home);
		let mut path_parts = self.config.tool_paths.clone();
		if let Some(inherited) = std::env::var_os("PATH") {
			path_parts.extend(std::env::split_paths(&inherited));
		} else {
			path_parts.extend([PathBuf::from("/usr/bin"), PathBuf::from("/bin"), PathBuf::from("/usr/sbin"), PathBuf::from("/sbin")]);
		}
		if let Ok(path) = std::env::join_paths(path_parts) {
			cmd.env("PATH", path);
		}
		cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());

		let mut child = match cmd.spawn() {
			Ok(child) => child,
			Err(error) => {
				self.emit(Event::Failed { message: format!("failed to spawn node: {error}") });
				return;
			}
		};

		let tx_out = self.tx.clone();
		let tx_err = self.tx.clone();
		if let Some(stdout) = child.stdout.take() {
			std::thread::spawn(move || pump(stdout, tx_out, "out"));
		}
		if let Some(stderr) = child.stderr.take() {
			std::thread::spawn(move || pump(stderr, tx_err, "err"));
		}

		self.pid = Some(child.id());
		self.url = None;
		self.child = Some(child);
	}

	fn on_line(&mut self, stream: &'static str, line: &str) {
		self.log(&format!("[{stream}] {line}"));
		if self.url.is_none() && stream == "out" {
			if let Some(pos) = line.find(URL_MARKER) {
				let rest = line[pos + URL_MARKER.len()..].trim();
				if let Some(url) = rest.split_whitespace().next() {
					if url.starts_with("http://") || url.starts_with("https://") {
						self.spawn_health_check(url.to_string());
					}
				}
			}
		}
	}

	fn spawn_health_check(&mut self, url: String) {
		self.url = Some(url.clone()); // URL announced; not yet healthy
		let tx = self.tx.clone();
		std::thread::spawn(move || {
			let deadline = Instant::now() + START_TIMEOUT;
			loop {
				match check_endpoint(&url) {
					Ok(true) => {
						let _ = tx.send(Msg::Healthy { url });
						return;
					}
					Ok(false) => {}
					Err(_) => {}
				}
				if Instant::now() >= deadline {
					let _ = tx.send(Msg::HealthFailed {
						message: format!("harness endpoint never became healthy: {url}"),
					});
					return;
				}
				std::thread::sleep(HEALTH_POLL);
			}
		});
	}

	fn on_healthy(&mut self, url: String) {
		self.url = Some(url.clone());
		self.restart_count = 0;
		self.log(&format!("ready: {url}"));
		let pid = self.pid.unwrap_or(0);
		self.emit(Event::Ready { url, pid });
	}

	fn on_child_exit(&mut self) {
		let mut child = match self.child.take() {
			Some(child) => child,
			None => return,
		};
		self.url = None;
		self.pid = None;
		let status = child.wait();
		#[cfg(unix)]
		let (code, signal) = match status {
			Ok(status) => (status.code(), std::os::unix::process::ExitStatusExt::signal(&status)),
			Err(_) => (None, None),
		};
		#[cfg(not(unix))]
		let (code, signal) = (status.ok().and_then(|s| s.code()), None);
		self.log(&format!("exit: code={code:?} signal={signal:?}"));
		if self.stopping {
			return;
		}
		self.emit(Event::Exited { code, signal });

		if self.restart_count as usize >= RESTART_DELAYS_MS.len() {
			self.emit(Event::Failed { message: "The DeepSeek Harness keeps crashing".into() });
			return;
		}
		let delay_ms = RESTART_DELAYS_MS[self.restart_count as usize];
		self.restart_count += 1;
		self.log(&format!("restarting harness in {delay_ms}ms (attempt {}/3)", self.restart_count));
		if !self.interruptible_sleep(Duration::from_millis(delay_ms)) {
			return; // a Stop/Shutdown arrived during the backoff
		}
		self.start();
	}

	/// Sleep, but abort early (returning false) on Stop.
	fn interruptible_sleep(&mut self, duration: Duration) -> bool {
		let deadline = Instant::now() + duration;
		loop {
			let remaining = deadline.saturating_duration_since(Instant::now());
			if remaining.is_zero() {
				return true;
			}
			match self.rx.recv_timeout(remaining.min(Duration::from_millis(100))) {
				Ok(Msg::Stop { ack }) => {
					self.stop();
					if let Some(ack) = ack {
						let _ = ack.send(());
					}
					return false;
				}
				Ok(_) => {}          // ignore everything else during backoff
				Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
				Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return false,
			}
		}
	}

	/// Stop the harness: SIGTERM, then SIGKILL after the grace period.
	fn stop(&mut self) {
		self.stopping = true;
		let mut child = match self.child.take() {
			Some(child) => child,
			None => {
				self.stopping = false;
				return;
			}
		};
		self.url = None;
		self.pid = None;

		let pid = child.id() as i32;
		unsafe {
			libc::kill(pid, SIGTERM);
		}
		self.log("stop: SIGTERM");

		let deadline = Instant::now() + STOP_GRACE;
		loop {
			match child.try_wait() {
				Ok(Some(_)) => break,
				Ok(None) => {
					if Instant::now() >= deadline {
						unsafe {
							libc::kill(pid, SIGKILL);
						}
						self.log("stop: SIGKILL (grace expired)");
						break;
					}
					std::thread::sleep(Duration::from_millis(50));
				}
				Err(_) => break,
			}
		}
		let _ = child.wait(); // reap
		self.stopping = false;
	}
}

/// Drain a piped stream line-by-line into the supervisor.
fn pump<R: std::io::Read + Send + 'static>(reader: R, tx: Sender<Msg>, stream: &'static str) {
	for line in BufReader::new(reader).lines() {
		match line {
			Ok(line) => {
				if tx.send(Msg::Line { stream, line }).is_err() {
					break;
				}
			}
			Err(_) => break,
		}
	}
}

/// Minimal HTTP/1.0 GET health check over TCP; follows up to 5 redirects.
/// Returns Ok(true) once a 2xx response is seen.
fn check_endpoint(url: &str) -> Result<bool, String> {
	let mut current = tauri::Url::parse(url).map_err(|e| e.to_string())?;
	for _ in 0..5 {
		let host = current.host_str().ok_or("url has no host")?.to_string();
		let port = current.port_or_known_default().ok_or("url has no port")?;
		let path = {
			let p = current.path();
			if p.is_empty() { "/".to_string() } else { p.to_string() }
		};

		let addrs = format!("{host}:{port}")
			.parse::<std::net::SocketAddr>()
			.map_err(|e| e.to_string())?;
		let mut stream = TcpStream::connect_timeout(&addrs, Duration::from_secs(2)).map_err(|e| e.to_string())?;
		let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
		let request = format!("GET {path} HTTP/1.0\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n");
		stream.write_all(request.as_bytes()).map_err(|e| e.to_string())?;

		let mut reader = BufReader::new(stream);
		let mut status_line = String::new();
		reader.read_line(&mut status_line).map_err(|e| e.to_string())?;
		let code: u16 = status_line
			.split_whitespace()
			.nth(1)
			.and_then(|c| c.parse().ok())
			.unwrap_or(0);

		if (200..300).contains(&code) {
			return Ok(true);
		}
		if (300..400).contains(&code) {
			let mut location: Option<String> = None;
			for line in reader.lines() {
				let line = line.map_err(|e| e.to_string())?;
				if line.is_empty() {
					break;
				}
				if let Some(value) = line.strip_prefix("Location:") {
					location = Some(value.trim().to_string());
				} else if let Some(value) = line.strip_prefix("location:") {
					location = Some(value.trim().to_string());
				}
			}
			match location {
				Some(location) => {
					current = current.join(&location).map_err(|e| e.to_string())?;
					continue;
				}
				None => return Ok(false),
			}
		}
		return Ok(false);
	}
	Ok(false)
}

/// ISO-8601-ish local timestamp for log lines (no chrono dependency).
fn now_iso() -> String {
	let seconds = std::time::SystemTime::now()
		.duration_since(std::time::UNIX_EPOCH)
		.unwrap_or_default()
		.as_secs() as libc::time_t;
	unsafe {
		let mut tm: libc::tm = std::mem::zeroed();
		libc::localtime_r(&seconds, &mut tm);
		format!(
			"{:04}-{:02}-{:02}T{:02}:{:02}:{:02}",
			tm.tm_year + 1900,
			tm.tm_mon + 1,
			tm.tm_mday,
			tm.tm_hour,
			tm.tm_min,
			tm.tm_sec
		)
	}
}
