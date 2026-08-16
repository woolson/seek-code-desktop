#!/usr/bin/env node
// Build a macOS-only, production DSH runtime archive for the Tauri bundle.
// The source install remains untouched; all pruning happens in build/runtime.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	existsSync,
	lstatSync,
	lutimesSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SCRIPT_DIR, "..");
const SOURCE = join(ROOT, "src-tauri", "resources", "dsh");
const WORK_ROOT = join(ROOT, "build", "runtime");
const STAGE = join(WORK_ROOT, "stage");
const STAGED_DSH = join(STAGE, "dsh");
const OUTPUT_DIR = join(ROOT, "src-tauri", "resources", "runtime-bundle");
const ARCHIVE = join(OUTPUT_DIR, "dsh-runtime.tar.gz");
const MANIFEST = join(OUTPUT_DIR, "dsh-runtime.json");
const ENTRY = join("dsh", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
const PNPM_ENTRY = join("dsh", "node_modules", "@deepseek-ai", "dsh", "vendor", "pnpm", "bin", "pnpm.cjs");
const NODE = join(ROOT, "src-tauri", "binaries", "node-aarch64-apple-darwin");
const DEFAULT_PLUGIN_ROOT = join(ROOT, "src-tauri", "resources", "default-plugins", "node_modules");
const DEFAULT_PLUGIN_MANIFESTS = Object.freeze({
	"dsh-better-sidebar": join(DEFAULT_PLUGIN_ROOT, "dsh-better-sidebar", "package.json"),
	"dsh-global-rules": join(DEFAULT_PLUGIN_ROOT, "dsh-global-rules", "package.json"),
	dshmarket: join(DEFAULT_PLUGIN_ROOT, "dshmarket", "package.json"),
	"seekcode-codex-theme": join(ROOT, "src-tauri", "resources", "seekcode-codex-theme", "package.json"),
});

function mergeTree(source, destination) {
	mkdirSync(destination, { recursive: true });
	for (const entry of readdirSync(source, { withFileTypes: true })) {
		const sourcePath = join(source, entry.name);
		const destinationPath = join(destination, entry.name);
		if (entry.isDirectory()) {
			mergeTree(sourcePath, destinationPath);
		} else if (!existsSync(destinationPath)) {
			cpSync(sourcePath, destinationPath, {
				dereference: false,
				preserveTimestamps: true,
			});
		}
	}
}

function fail(message) {
	console.error(`prepare-runtime: ${message}`);
	process.exit(1);
}

function sizeOf(path) {
	if (!existsSync(path)) return 0;
	const stat = lstatSync(path);
	if (!stat.isDirectory()) return stat.size;
	let total = 0;
	for (const name of readdirSync(path)) total += sizeOf(join(path, name));
	return total;
}

function remove(path, reason, counters) {
	if (!existsSync(path)) return;
	const bytes = sizeOf(path);
	rmSync(path, { recursive: true, force: true });
	counters.removedBytes += bytes;
	counters.removed.push({ path: relative(STAGED_DSH, path), reason, bytes });
}

function walk(path, visit) {
	for (const entry of readdirSync(path, { withFileTypes: true })) {
		const child = join(path, entry.name);
		if (entry.isDirectory()) walk(child, visit);
		else if (entry.isFile() || entry.isSymbolicLink()) visit(child, entry);
	}
}

function normalizeTimestamps(path, date) {
	const stat = lstatSync(path);
	if (stat.isDirectory()) {
		for (const name of readdirSync(path)) normalizeTimestamps(join(path, name), date);
		utimesSync(path, date, date);
	} else if (stat.isSymbolicLink()) {
		lutimesSync(path, date, date);
	} else {
		utimesSync(path, date, date);
	}
}

function sha256(path) {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

if (!existsSync(join(SOURCE, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"))) {
	fail(`DSH source install is missing at ${SOURCE}; run npm run setup first`);
}
if (!existsSync(NODE)) fail(`bundled Node is missing at ${NODE}; run npm run setup first`);

const rootManifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const dshVersion = rootManifest.dependencies?.["@deepseek-ai/dsh"];
if (!dshVersion) fail("package.json has no dependencies.@deepseek-ai/dsh");
const schemaVersion = rootManifest.seekcodeRuntime?.manifestSchemaVersion;
const pinnedNodeVersion = rootManifest.seekcodeRuntime?.nodeVersion;
const nodeArchiveSha256 = rootManifest.seekcodeRuntime?.nodeDarwinArm64ArchiveSha256;
if (schemaVersion !== 3) fail("package.json seekcodeRuntime.manifestSchemaVersion must be 3");
if (!/^\d+\.\d+\.\d+$/.test(pinnedNodeVersion ?? "")) fail("Node version must be exactly pinned");
if (!/^[0-9a-f]{64}$/.test(nodeArchiveSha256 ?? "")) fail("Node archive SHA-256 must be pinned");
const defaultPlugins = {};
for (const [name, manifestPath] of Object.entries(DEFAULT_PLUGIN_MANIFESTS)) {
	if (!existsSync(manifestPath)) fail(`bundled ${name} is missing at ${manifestPath}; run npm run setup first`);
	const plugin = JSON.parse(readFileSync(manifestPath, "utf8"));
	if (plugin.name !== name || !/^\d+\.\d+\.\d+(?:-.+)?$/.test(plugin.version ?? "")) {
		fail(`bundled ${name} has invalid package metadata`);
	}
	defaultPlugins[name] = plugin.version;
}

rmSync(WORK_ROOT, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
mkdirSync(OUTPUT_DIR, { recursive: true });
console.log(`copying DSH runtime into staging (${(sizeOf(SOURCE) / 1048576).toFixed(1)} MiB) …`);
cpSync(SOURCE, STAGED_DSH, { recursive: true, dereference: false, preserveTimestamps: true });

const counters = { removedBytes: 0, removed: [] };
const modules = join(STAGED_DSH, "node_modules");

// Default plugins execute as regular ESM packages. Keeping their real files
// next to DSH's packages lets Node resolve peer imports (for example
// @deepseek-ai/dsh-settings) from the shared runtime graph. A profile symlink
// to a separate App resource tree resolves to that real path and cannot see
// DSH's node_modules on another machine.
mergeTree(DEFAULT_PLUGIN_ROOT, modules);

// node-pty publishes every Windows prebuild (including large PDB files) in
// one npm package. SeekCode currently ships only Apple Silicon macOS.
remove(join(modules, "node-pty", "prebuilds", "win32-arm64"), "foreign node-pty prebuild", counters);
remove(join(modules, "node-pty", "prebuilds", "win32-x64"), "foreign node-pty prebuild", counters);
remove(join(modules, "node-pty", "prebuilds", "darwin-x64"), "foreign node-pty prebuild", counters);
remove(join(modules, "node-pty", "third_party", "conpty"), "Windows ConPTY sources", counters);

// The published DSH tarball contains a second byte-identical pnpm dist under
// artifacts/exe. Runtime plugin installation resolves vendor/pnpm/bin/pnpm.cjs
// and imports vendor/pnpm/dist/pnpm.mjs, so artifacts is packaging residue.
remove(join(modules, "@deepseek-ai", "dsh", "vendor", "pnpm", "artifacts"), "duplicate pnpm artifact", counters);

// sharp's native darwin-arm64 package and libvips are present. The WASM build
// is an optional cross-runtime fallback and is not selected on this target.
const sharpNative = join(modules, "@img", "sharp-darwin-arm64");
const sharpLibvips = join(modules, "@img", "sharp-libvips-darwin-arm64");
if (existsSync(sharpNative) && existsSync(sharpLibvips)) {
	remove(join(modules, "@img", "sharp-wasm32"), "unused sharp WASM fallback", counters);
}

// Remove diagnostic/type-only files. Keep licenses and package manifests;
// avoid blanket directory pruning because some packages load data from
// directories named docs/examples at runtime.
const filePatterns = [
	[/\.map$/i, "source map"],
	[/\.pdb$/i, "Windows debug symbols"],
	[/\.d\.(?:ts|cts|mts)$/i, "TypeScript declaration"],
	[/\/(?:README|CHANGELOG|HISTORY)(?:\.[^/]*)?$/i, "package documentation"],
];
const filesToRemove = [];
walk(modules, (path) => {
	const normalized = path.replaceAll("\\", "/");
	for (const [pattern, reason] of filePatterns) {
		if (pattern.test(normalized)) {
			filesToRemove.push([path, reason]);
			break;
		}
	}
});
for (const [path, reason] of filesToRemove) remove(path, reason, counters);

const stagedEntry = join(STAGE, ENTRY);
const stagedPnpm = join(STAGE, PNPM_ENTRY);
if (!existsSync(stagedEntry)) fail(`pruning removed the DSH entry: ${stagedEntry}`);
if (!existsSync(stagedPnpm)) fail(`pruning removed the pnpm entry: ${stagedPnpm}`);

// Test both public entry points against the pruned tree before archiving.
const actualDshVersion = execFileSync(NODE, [stagedEntry, "--version"], { encoding: "utf8" }).trim();
const pnpmVersion = execFileSync(NODE, [stagedPnpm, "--version"], { encoding: "utf8" }).trim();
const nodeVersion = execFileSync(NODE, ["--version"], { encoding: "utf8" }).trim().replace(/^v/, "");
const betterSidebarEntry = join(modules, "dsh-better-sidebar", "lib", "index.js");
execFileSync(NODE, ["--input-type=module", "--eval", `await import(${JSON.stringify(betterSidebarEntry)})`], {
	stdio: "inherit",
});
if (actualDshVersion !== dshVersion) fail(`DSH version mismatch: package.json=${dshVersion}, runtime=${actualDshVersion}`);
if (nodeVersion !== pinnedNodeVersion) fail(`Node version mismatch: package.json=${pinnedNodeVersion}, binary=${nodeVersion}`);
if (!/^\d+\.\d+\.\d+(?:-.+)?$/.test(pnpmVersion)) fail(`invalid pnpm version: ${pnpmVersion}`);

// npm package timestamps and the newly-created staging directories otherwise
// make byte-identical runtimes hash differently on every build.
normalizeTimestamps(STAGED_DSH, new Date("2000-01-01T00:00:00.000Z"));

// Build a reproducible gzip stream (`-n` omits the current timestamp). This
// keeps the content-addressed extraction directory stable across identical
// release builds instead of forcing a fresh extraction every time.
const tempTar = `${ARCHIVE}.tar.tmp`;
const tempGzip = `${tempTar}.gz`;
rmSync(tempTar, { force: true });
rmSync(tempGzip, { force: true });
execFileSync(
	"/usr/bin/tar",
	["-cf", tempTar, "--format", "ustar", "--no-xattrs", "--no-mac-metadata", "--uid", "0", "--gid", "0", "--numeric-owner", "-C", STAGE, "dsh"],
	{
	stdio: "inherit",
	env: { ...process.env, COPYFILE_DISABLE: "1" },
	},
);
execFileSync("/usr/bin/gzip", ["-n", "-9", "-f", tempTar], { stdio: "inherit" });
renameSync(tempGzip, ARCHIVE);

const archiveBytes = statSync(ARCHIVE).size;
const unpackedBytes = sizeOf(STAGED_DSH);
const archiveSha256 = sha256(ARCHIVE);
const runtimeId = `dsh-${dshVersion}-darwin-arm64`;
const manifest = {
	schemaVersion,
	runtimeId,
	seekcodeVersion: rootManifest.version,
	minimumSeekcodeVersion: rootManifest.version,
	dshVersion,
	nodeVersion,
	nodeArchiveSha256,
	pnpmVersion,
	defaultPlugins,
	platform: "darwin",
	arch: "arm64",
	archive: "dsh-runtime.tar.gz",
	archiveSha256,
	entry: ENTRY,
	pnpmEntry: PNPM_ENTRY,
	unpackedBytes,
	archiveBytes,
	removedBytes: counters.removedBytes,
	generatedAt: new Date().toISOString(),
};
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(join(WORK_ROOT, "prune-report.json"), `${JSON.stringify({ ...manifest, removed: counters.removed }, null, 2)}\n`);

console.log(`removed ${(counters.removedBytes / 1048576).toFixed(1)} MiB`);
console.log(`runtime ${(unpackedBytes / 1048576).toFixed(1)} MiB -> archive ${(archiveBytes / 1048576).toFixed(1)} MiB`);
console.log(`sha256 ${archiveSha256}`);
console.log(`bundle ready: ${ARCHIVE}`);
