#!/usr/bin/env node
// SeekCode — create the distributable DMG with hdiutil.
//
// Tauri's built-in DMG bundler (create-dmg) drives Finder via AppleScript to
// arrange the volume layout, which times out on recent macOS versions
// ("AppleEvent已超时 -1712"). A plain hdiutil DMG has no fancy Finder
// background, but is fully installable — good enough for self-use builds.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
const appDir = join(ROOT, "src-tauri", "target", "release", "bundle", "macos", "SeekCode.app");
const outDir = join(ROOT, "src-tauri", "target", "release", "bundle", "dmg");
const dmgPath = join(outDir, `SeekCode_0.1.0_${arch}.dmg`);

if (!existsSync(appDir)) {
	console.error(`SeekCode.app not found at ${appDir} — run "npm run pack" first.`);
	process.exit(1);
}

console.log(`creating ${dmgPath} …`);
execFileSync(
	"hdiutil",
	[
		"create",
		"-volname", "SeekCode",
		"-srcfolder", appDir,
		"-ov",
		"-format", "UDZO",
		dmgPath,
	],
	{ stdio: "inherit" },
);
console.log(`dmg ready: ${dmgPath}`);
