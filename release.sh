#!/bin/bash
# Build one signed SeekCode release: prepare the private DSH runtime, create
# the Tauri updater archive/signature, generate latest.json, and package DMG.
#
# The updater private key stays outside the repository. Its random password is
# stored in the macOS login Keychain under the service below.
set -euo pipefail
cd "$(dirname "$0")"

PRIVATE_KEY="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/seekcode-updater.key}"
PUBLIC_KEY_FILE=".tauri-updater-public-key"
KEYCHAIN_SERVICE="SeekCode Tauri Updater"

if [[ ! -s "$PRIVATE_KEY" ]]; then
  echo "ERROR: updater private key missing: $PRIVATE_KEY" >&2
  exit 1
fi
if [[ ! -s "$PUBLIC_KEY_FILE" ]]; then
  echo "ERROR: updater public key missing: $PUBLIC_KEY_FILE" >&2
  exit 1
fi

CONFIG_PUBLIC_KEY="$(node -p "require('./src-tauri/tauri.conf.json').plugins.updater.pubkey")"
TRACKED_PUBLIC_KEY="$(tr -d '[:space:]' < "$PUBLIC_KEY_FILE")"
if [[ "$CONFIG_PUBLIC_KEY" != "$TRACKED_PUBLIC_KEY" ]]; then
  echo "ERROR: tauri.conf.json updater public key does not match $PUBLIC_KEY_FILE" >&2
  exit 1
fi

PACKAGE_VERSION="$(node -p "require('./package.json').version")"
TAURI_VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
CARGO_VERSION="$(sed -n '/^\[package\]/,/^\[/s/^version = "\([^"]*\)"/\1/p' src-tauri/Cargo.toml | head -1)"
if [[ "$PACKAGE_VERSION" != "$TAURI_VERSION" || "$PACKAGE_VERSION" != "$CARGO_VERSION" ]]; then
  echo "ERROR: version mismatch: package=$PACKAGE_VERSION tauri=$TAURI_VERSION cargo=$CARGO_VERSION" >&2
  exit 1
fi

if [[ -z "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" ]]; then
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(security find-generic-password -s "$KEYCHAIN_SERVICE" -w 2>/dev/null || true)"
fi
if [[ -z "$TAURI_SIGNING_PRIVATE_KEY_PASSWORD" ]]; then
  echo "ERROR: updater key password missing from environment and Keychain service '$KEYCHAIN_SERVICE'" >&2
  exit 1
fi

export TAURI_SIGNING_PRIVATE_KEY="$PRIVATE_KEY"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD

echo "Preparing SeekCode $PACKAGE_VERSION release…"
npm run prepare:bundle
npm exec tauri build -- --bundles app
npm run updater:manifest
node scripts/make-dmg.mjs

APP="src-tauri/target/release/bundle/macos/SeekCode.app"
BUNDLE_DIR="$(dirname "$APP")"
ARCHIVE="$BUNDLE_DIR/SeekCode.app.tar.gz"
SIGNATURE="$ARCHIVE.sig"
DMG="src-tauri/target/release/bundle/dmg/SeekCode_${PACKAGE_VERSION}_aarch64.dmg"
MANIFEST="src-tauri/target/release/bundle/latest.json"

BUILT_VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
if [[ "$BUILT_VERSION" != "$PACKAGE_VERSION" ]]; then
  echo "ERROR: built app version $BUILT_VERSION does not match $PACKAGE_VERSION" >&2
  exit 1
fi
BUILT_ARCHS="$(/usr/bin/lipo -archs "$APP/Contents/MacOS/seekcode")"
if [[ "$BUILT_ARCHS" != "arm64" ]]; then
  echo "ERROR: expected arm64 release binary, got: $BUILT_ARCHS" >&2
  exit 1
fi

for artifact in "$ARCHIVE" "$SIGNATURE" "$DMG" "$MANIFEST"; do
  if [[ ! -s "$artifact" ]]; then
    echo "ERROR: release artifact missing or empty: $artifact" >&2
    exit 1
  fi
done

node --input-type=module --eval '
  import { readFileSync } from "node:fs";
  const manifest = JSON.parse(readFileSync(process.argv[1], "utf8"));
  if (manifest.version !== process.argv[2]) throw new Error("latest.json version mismatch");
  const item = manifest.platforms?.["darwin-aarch64"];
  if (!item?.url || !item?.signature) throw new Error("latest.json darwin-aarch64 entry is incomplete");
' "$MANIFEST" "$PACKAGE_VERSION"

/usr/bin/codesign --verify --deep --strict --verbose=2 "$APP"

echo ""
echo "✓ SeekCode v$PACKAGE_VERSION release ready"
echo "  DMG      : $DMG"
echo "  updater  : $ARCHIVE"
echo "  signature: $SIGNATURE"
echo "  manifest : $MANIFEST"
