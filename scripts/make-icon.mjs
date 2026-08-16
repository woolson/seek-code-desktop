// SeekCode app icon source copier (pure Node, zero dependencies).
//
// The artwork lives in assets/app-icon.png so `npm run icon` is deterministic:
// it copies the 1024x1024 source to build/icon.png, then Tauri generates the
// platform icon set. The source includes a transparent macOS safe area so the
// glass tile's rounded corners remain visible at every generated size.

import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const source = join(root, "assets", "app-icon.png");
const output = join(root, "build", "icon.png");

mkdirSync(join(root, "build"), { recursive: true });
copyFileSync(source, output);
console.log(`copied ${source} -> ${output}`);
