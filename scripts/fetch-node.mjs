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

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { Readable } from "node:stream";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const OUT_DIR = join(ROOT, "src-tauri", "binaries");
const CACHE_DIR = join(ROOT, ".cache", "node");
const TRIPLE = "aarch64-apple-darwin"; // Apple Silicon macOS (this app's only target)
const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = manifest.seekcodeRuntime?.nodeVersion;
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
	throw new Error("package.json seekcodeRuntime.nodeVersion must be an exact x.y.z version");
}
const expectedSha256 = manifest.seekcodeRuntime?.nodeDarwinArm64ArchiveSha256;
if (!/^[0-9a-f]{64}$/.test(expectedSha256 ?? "")) {
	throw new Error("package.json seekcodeRuntime.nodeDarwinArm64ArchiveSha256 must be a SHA-256 digest");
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

const base = `node-v${version}-darwin-arm64`;
const tarballUrl = `https://nodejs.org/dist/v${version}/${base}.tar.gz`;
const tarball = join(CACHE_DIR, `${base}.tar.gz`);
const out = join(OUT_DIR, `node-${TRIPLE}`);

mkdirSync(CACHE_DIR, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

if (!existsSync(tarball)) await download(tarballUrl, tarball);

// Verify every cached or freshly downloaded tarball against the official
// digest pinned beside the exact Node version. This stays fail-closed while
// allowing repeat development builds to work offline.
const actual = createHash("sha256").update(readFileSync(tarball)).digest("hex");
if (actual !== expectedSha256) throw new Error(`sha256 mismatch for ${tarball}`);
console.log(`  sha256 ok: ${expectedSha256.slice(0, 16)}…`);

const extractDir = join(CACHE_DIR, base);
rmSync(extractDir, { recursive: true, force: true });
mkdirSync(extractDir, { recursive: true });

// extract just bin/node from the tarball (avoids pulling docs/lib/etc.)
execFileSync("tar", ["-xzf", tarball, "-C", extractDir, `${base}/bin/node`], { stdio: "inherit" });
const extracted = join(extractDir, base, "bin", "node");

// The official binary carries local symbols that are unnecessary in the
// packaged sidecar. Strip before bundling, then restore a valid ad-hoc code
// signature so raw debug/smoke runs can execute it too. A configured Tauri
// release identity will replace this signature while signing the app bundle.
execFileSync("/usr/bin/strip", ["-x", extracted], { stdio: "inherit" });
execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", extracted], { stdio: "inherit" });
renameSync(extracted, out);
chmodSync(out, 0o755);
rmSync(extractDir, { recursive: true, force: true });

const { statSync: stat } = await import("node:fs");
const sizeMb = (stat(out).size / 1024 / 1024).toFixed(1);
console.log(`node v${version} sidecar -> ${out} (${sizeMb} MB)`);
