#!/usr/bin/env node
// SeekCode — install @deepseek-ai/dsh (and its dependency tree) into
// src-tauri/resources/dsh so the Tauri app can bundle it as app resources.
//
// The Electron build shipped the harness inside the app's own node_modules.
// With Tauri we keep a dedicated, clean install under src-tauri/resources/dsh;
// `tauri.conf.json` → `bundle.resources: ["resources/dsh"]` copies it into the
// .app bundle, and the Rust shell resolves the entry script relative to the
// resource dir. Production deps only (--omit=dev) — matching what the CLI
// needs to boot `--profile web`.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DEST = join(ROOT, "src-tauri", "resources", "dsh");
const ENTRY = join(DEST, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");

const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = manifest.dependencies?.["@deepseek-ai/dsh"];
if (!version) {
	console.error("package.json has no dependencies.@deepseek-ai/dsh — refusing to guess.");
	process.exit(1);
}

mkdirSync(DEST, { recursive: true });

if (existsSync(ENTRY)) {
	console.log(`@deepseek-ai/dsh@${version} already installed at ${DEST}`);
} else {
	console.log(`installing @deepseek-ai/dsh@${version} into ${DEST} …`);
	execFileSync(
		"npm",
		[
			"install",
			"--prefix", DEST,
			`@deepseek-ai/dsh@${version}`,
			"--omit=dev",
			"--no-audit", "--no-fund",
			"--loglevel=error",
			"--cache", join(ROOT, ".cache", "npm"),
		],
		{ stdio: "inherit" },
	);
}

if (!existsSync(ENTRY)) {
	console.error(`entry not found after install: ${ENTRY}`);
	process.exit(1);
}
console.log(`harness entry ready: ${ENTRY}`);
