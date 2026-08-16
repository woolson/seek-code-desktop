#!/usr/bin/env node
// Install the exact third-party plugin set that ships with SeekCode. The
// package-lock next to the manifest is the dependency source of truth; the
// generated node_modules tree is bundled as an App resource and stays ignored.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SCRIPT_DIR, "..");
const DEST = join(ROOT, "src-tauri", "resources", "default-plugins");
const MANIFEST = join(DEST, "package.json");
const LOCKFILE = join(DEST, "package-lock.json");
const REQUIRED = ["dsh-better-sidebar", "dsh-global-rules", "dshmarket"];

function fail(message) {
	console.error(`install-default-plugins: ${message}`);
	process.exit(1);
}

if (!existsSync(MANIFEST) || !existsSync(LOCKFILE)) {
	fail(`missing pinned package manifest or lockfile in ${DEST}`);
}

const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
const lock = JSON.parse(readFileSync(LOCKFILE, "utf8"));
for (const name of REQUIRED) {
	if (typeof manifest.dependencies?.[name] !== "string") fail(`package.json has no pinned ${name} dependency`);
}

const ready = REQUIRED.every((name) => {
	const root = join(DEST, "node_modules", name);
	if (!existsSync(join(root, "package.json"))) return false;
	const installed = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	const expected = lock.packages?.[`node_modules/${name}`];
	return installed.name === name
		&& installed.version === expected?.version
		&& existsSync(join(root, "cordis.patch.yml"))
		&& existsSync(join(root, "lib", "index.js"));
});

if (ready) {
	console.log(`default plugins already installed at ${DEST}`);
} else {
	console.log(`installing ${REQUIRED.join(", ")} into ${DEST} …`);
	execFileSync("npm", ["ci", "--prefix", DEST, "--omit=dev", "--legacy-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", "--cache", join(ROOT, ".cache", "npm")], {
		stdio: "inherit",
	});
}

for (const name of REQUIRED) {
	const packagePath = join(DEST, "node_modules", name, "package.json");
	if (!existsSync(packagePath)) fail(`${name} is missing after install`);
	const installed = JSON.parse(readFileSync(packagePath, "utf8"));
	if (installed.name !== name || typeof installed.version !== "string") fail(`${name} has invalid package metadata`);
	console.log(`default plugin ready: ${name}@${installed.version}`);
}
