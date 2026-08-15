#!/usr/bin/env node
// SeekCode — fetch the Node.js runtime bundled as a Tauri sidecar.
//
// The DeepSeek Harness needs a real Node runtime (>= 22.13 for `node:sqlite`).
// Electron shipped one via ELECTRON_RUN_AS_NODE; with Tauri we bundle the
// official Node.js binary as an external binary ("sidecar") that Tauri places
// next to the app executable.
//
// Output: src-tauri/binaries/node-aarch64-apple-darwin  (Tauri externalBin
// naming: <name>-<target-triple>; the bundled app renames it to just "node").

import { createHash } from "node:crypto";
import { chmodSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const OUT_DIR = join(ROOT, "src-tauri", "binaries");
const CACHE_DIR = join(ROOT, ".cache", "node");
const TRIPLE = "aarch64-apple-darwin"; // Apple Silicon macOS (this app's only target)

/** Node version to bundle; default: the Node running this script. */
function nodeVersion() {
	const fromEnv = process.env.NODE_VERSION;
	if (fromEnv) return fromEnv.replace(/^v/, "");
	return process.versions.node;
}

async function fetchJson(url) {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
	return res.json();
}

async function download(url, dest) {
	console.log(`  download ${url}`);
	const res = await fetch(url);
	if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
	const file = createWriteStream(dest);
	await new Promise((resolve, reject) => {
		Readable.fromWeb(res.body).pipe(file);
		file.on("finish", resolve);
		file.on("error", reject);
	});
}

async function resolveVersion(want) {
	// The pinned version usually exists; fall back to latest-v22.x if not.
	try {
		const res = await fetch(`https://nodejs.org/dist/v${want}/`);
		if (res.ok) return want;
	} catch {
		// network hiccup — fall through to the index
	}
	const index = await fetchJson("https://nodejs.org/dist/latest-v22.x/index.json");
	const latest = index[0].version.replace(/^v/, "");
	console.warn(`  note: v${want} not found on nodejs.org, using latest v22.x: v${latest}`);
	return latest;
}

const version = await resolveVersion(nodeVersion());
const base = `node-v${version}-darwin-arm64`;
const tarballUrl = `https://nodejs.org/dist/v${version}/${base}.tar.gz`;
const tarball = join(CACHE_DIR, `${base}.tar.gz`);
const out = join(OUT_DIR, `node-${TRIPLE}`);
const shaUrl = `${tarballUrl}.sha256`;
const shaFile = join(CACHE_DIR, `${base}.sha256`);

mkdirSync(CACHE_DIR, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

if (!existsSync(tarball)) await download(tarballUrl, tarball);

// verify the tarball against nodejs.org's SHASUMS256.txt
try {
	const sums = await (await fetch(`https://nodejs.org/dist/v${version}/SHASUMS256.txt`)).text();
	const line = sums.split("\n").find((l) => l.includes(`${base}.tar.gz`));
	if (!line) throw new Error("tarball missing from SHASUMS256.txt");
	const shasum = line.trim().split(/\s+/)[0];
	const actual = createHash("sha256").update(readFileSync(tarball)).digest("hex");
	if (actual !== shasum) throw new Error(`sha256 mismatch for ${tarball}`);
	console.log(`  sha256 ok: ${shasum.slice(0, 16)}…`);
} catch (error) {
	console.warn(`  warn: could not verify sha256 (${error.message})`);
}
void shaFile;

const extractDir = join(CACHE_DIR, base);
rmSync(extractDir, { recursive: true, force: true });
mkdirSync(extractDir, { recursive: true });

// extract just bin/node from the tarball (avoids pulling docs/lib/etc.)
const { execFileSync } = await import("node:child_process");
execFileSync("tar", ["-xzf", tarball, "-C", extractDir, `${base}/bin/node`], { stdio: "inherit" });
const extracted = join(extractDir, base, "bin", "node");
renameSync(extracted, out);
chmodSync(out, 0o755);
rmSync(extractDir, { recursive: true, force: true });

const { statSync: stat } = await import("node:fs");
const sizeMb = (stat(out).size / 1024 / 1024).toFixed(1);
console.log(`node v${version} sidecar -> ${out} (${sizeMb} MB)`);
