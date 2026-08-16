#!/usr/bin/env node
// Build the static Tauri v2 updater manifest uploaded beside the signed
// macOS updater archive in each GitHub Release.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SCRIPT_DIR, "..");
const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const bundleDir = join(ROOT, "src-tauri", "target", "release", "bundle", "macos");
const archive = join(bundleDir, "SeekCode.app.tar.gz");
const signatureFile = `${archive}.sig`;
const output = join(ROOT, "src-tauri", "target", "release", "bundle", "latest.json");

function fail(message) {
	console.error(`make-updater-json: ${message}`);
	process.exit(1);
}

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
	fail(`package version is not valid semver: ${version}`);
}
if (!existsSync(archive)) fail(`missing updater archive: ${archive}`);
if (!existsSync(signatureFile)) {
	fail(`missing updater signature: ${signatureFile}; build with TAURI_SIGNING_PRIVATE_KEY`);
}

const signature = readFileSync(signatureFile, "utf8").trim();
if (!signature) fail(`empty updater signature: ${signatureFile}`);

const tag = `v${version}`;
const asset = basename(archive);
const notes = process.env.SEEKCODE_RELEASE_NOTES?.trim()
	|| "SeekCode desktop runtime, native macOS integration, default plugins, and application updates.";
const manifest = {
	version,
	notes,
	pub_date: new Date().toISOString(),
	platforms: {
		"darwin-aarch64": {
			signature,
			url: `https://github.com/woolson/seek-code-desktop/releases/download/${tag}/${asset}`,
		},
	},
};

writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`updater manifest ready: ${output}`);
