fn main() {
	// Strip local symbols only from the final app executable. Cargo profile
	// stripping also touches host proc-macro dylibs and is broken on the
	// current beta macOS/Rust toolchain.
	#[cfg(target_os = "macos")]
	println!("cargo:rustc-link-arg-bin=seekcode=-Wl,-x");
	tauri_build::build()
}
