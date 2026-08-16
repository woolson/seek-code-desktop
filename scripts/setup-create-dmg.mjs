#!/usr/bin/env node
// Fetch the pinned Finder-native DMG builder into the App-private build cache.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DEST = join(ROOT, ".cache", "create-dmg");
const ENTRY = join(DEST, "create-dmg");
const TEMPLATE = join(DEST, "support", "template.applescript");
const REPOSITORY = "https://github.com/create-dmg/create-dmg.git";
const TAG = "v1.3.0";
const COMMIT = "a2b71d0fda6d0df2a86dc7f67082d4d73e84c59f";

if (!existsSync(join(DEST, ".git"))) {
	execFileSync("git", ["clone", "--branch", TAG, "--depth", "1", REPOSITORY, DEST], {
		stdio: "inherit",
	});
}

const actual = execFileSync("git", ["-C", DEST, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (actual !== COMMIT) {
	console.error(`create-dmg cache mismatch: expected ${COMMIT}, got ${actual}`);
	process.exit(1);
}
if (!existsSync(ENTRY) || !existsSync(TEMPLATE)) {
	console.error(`create-dmg ${TAG} is incomplete at ${DEST}`);
	process.exit(1);
}

console.log(`create-dmg ${TAG} ready: ${ENTRY}`);
