#!/usr/bin/env bash
# Deploy into the launcher's extensions dir on the Mac, or into dist/ elsewhere (devcontainer).
set -euo pipefail

name=reponizer
staging=/tmp/reponizer-deploy

if [ -n "${EXTENSIONS_DIR:-}" ]; then
  dir="$EXTENSIONS_DIR"
elif [ "$(uname -s)" = "Darwin" ]; then
  tinycast="$HOME/Library/Application Support/com.abueammar.tinycast/extensions"
  if [ -d "$tinycast" ]; then dir="$tinycast"; else dir="$HOME/.config/raycast/extensions"; fi
else
  dir=""
fi

if [ -n "$dir" ]; then
  [ -d "$dir" ] || { echo "extensions dir not found: $dir (set EXTENSIONS_DIR)" >&2; exit 1; }
  ext="$dir/$name"
  # Replace the symlink's target, not the link itself.
  if [ -L "$ext" ]; then ext="$(cd "$ext" && pwd -P)"; fi
else
  ext="$PWD/dist"
fi

# Never build into a virtiofs mount directly: it can leave 0-byte phantom files.
rm -rf "$staging"
ray build -e dist -o "$staging"

rm -rf "$ext".trash-* 2>/dev/null || true

if [ -e "$ext" ] && ! rm -rf "$ext" 2>/dev/null; then
  parked="$ext.trash-$(date +%s)"
  mv "$ext" "$parked"
  # Without a package.json the launcher ignores the parked copy.
  rm -f "$parked/package.json" 2>/dev/null || true
fi

if ! cp -R "$staging" "$ext"; then
  echo "copy failed, retrying once…" >&2
  rm -rf "$ext" 2>/dev/null || true
  cp -R "$staging" "$ext"
fi

echo "Deployed to $ext"
