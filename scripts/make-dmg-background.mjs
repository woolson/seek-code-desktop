#!/usr/bin/env node
// Render the vector artwork as a plain PNG. Finder reads this file from inside
// the mounted DMG, avoiding multi-page TIFF compatibility differences across
// macOS/Finder versions.

import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const source = join(ROOT, "assets", "dmg-background.svg");
const outputDir = join(ROOT, "build", "dmg");
const output = join(outputDir, "background.png");

mkdirSync(outputDir, { recursive: true });
rmSync(join(outputDir, "background@2x.png"), { force: true });
rmSync(join(outputDir, "background.tiff"), { force: true });
await sharp(source, { density: 72 }).resize(660, 400).png().toFile(output);
console.log(`DMG background ready: ${output}`);
