#!/usr/bin/env node
// SeekCode — create the distributable drag-to-install DMG with Finder-native
// layout metadata. create-dmg places the artwork at
// .background/background.png and asks Finder itself to write .DS_Store.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
const appDir = join(ROOT, "src-tauri", "target", "release", "bundle", "macos", "SeekCode.app");
const outDir = join(ROOT, "src-tauri", "target", "release", "bundle", "dmg");
const dmgPath = join(outDir, `SeekCode_${version}_${arch}.dmg`);
const createDmg = join(ROOT, ".cache", "create-dmg", "create-dmg");
const staging = join(ROOT, "build", "dmg", "staging");
const background = join(ROOT, "build", "dmg", "background.png");
const volumeName = `SeekCode ${version}`;
const volumeIcon = join(ROOT, "assets", "dmg-volume-icon.icns");

if (!existsSync(appDir)) {
	console.error(`SeekCode.app not found at ${appDir} — run "npm run pack" first.`);
	process.exit(1);
}
if (!existsSync(volumeIcon)) {
	console.error(`DMG volume icon not found at ${volumeIcon}.`);
	process.exit(1);
}

// A Rust release binary carries a linker-generated ad-hoc signature, but that
// is not a valid signature for an App bundle with resources. Gatekeeper often
// reports the resulting package as "damaged". Preserve a valid Developer ID
// signature when one exists; only repair the local ad-hoc case used by this
// self-use DMG workflow.
function codesign(args) {
	return spawnSync("/usr/bin/codesign", args, { encoding: "utf8" });
}

let verification = codesign(["--verify", "--deep", "--strict", "--verbose=4", appDir]);
if (verification.status !== 0) {
	const inspection = codesign(["-dvvv", appDir]);
	const details = `${inspection.stdout || ""}${inspection.stderr || ""}`;
	if (!details.includes("Signature=adhoc")) {
		process.stderr.write(verification.stderr || verification.stdout || "App signature validation failed.\n");
		console.error("Refusing to replace a non-ad-hoc App signature.");
		process.exit(1);
	}

	console.log("repairing incomplete local ad-hoc App signature …");
	execFileSync(
		"/usr/bin/codesign",
		["--force", "--deep", "--sign", "-", appDir],
		{ stdio: "inherit" },
	);
	verification = codesign(["--verify", "--deep", "--strict", "--verbose=4", appDir]);
	if (verification.status !== 0) {
		process.stderr.write(verification.stderr || verification.stdout || "App signature validation failed after repair.\n");
		process.exit(1);
	}
	console.log("local App signature verified");
}

execFileSync(process.execPath, [join(__dirname, "setup-create-dmg.mjs")], { stdio: "inherit" });
execFileSync(process.execPath, [join(__dirname, "make-dmg-background.mjs")], { stdio: "inherit" });

rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
execFileSync("/usr/bin/ditto", [appDir, join(staging, "SeekCode.app")], { stdio: "inherit" });

rmSync(dmgPath, { force: true });
console.log(`creating styled ${dmgPath} …`);
execFileSync(
	createDmg,
	[
		"--overwrite",
		"--volname", volumeName,
		"--volicon", volumeIcon,
		"--background", background,
		"--window-pos", "200", "160",
		"--window-size", "660", "400",
		"--text-size", "13",
		"--icon-size", "112",
		"--icon", "SeekCode.app", "175", "203",
		"--app-drop-link", "485", "203",
		"--filesystem", "HFS+",
		"--format", "UDZO",
		"--applescript-sleep-duration", "8",
		dmgPath,
		staging,
	],
	{ stdio: "inherit" },
);
console.log(`dmg ready: ${dmgPath}`);
