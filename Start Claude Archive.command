#!/bin/bash
cd "$(dirname "$0")" || exit 1
DIR="$(pwd)"

# Clear quarantine on the bundled runtime if this folder was downloaded as a ZIP.
xattr -dr com.apple.quarantine "$DIR" 2>/dev/null || true

NODE=""
case "$(uname -m)" in
  arm64) [ -x "$DIR/runtime/node-arm64" ] && NODE="$DIR/runtime/node-arm64" ;;
  x86_64) [ -x "$DIR/runtime/node-x64" ] && NODE="$DIR/runtime/node-x64" ;;
esac
[ -z "$NODE" ] && [ -x "$DIR/runtime/node" ] && NODE="$DIR/runtime/node"
[ -z "$NODE" ] && command -v node >/dev/null 2>&1 && NODE="$(command -v node)"
if [ -z "$NODE" ]; then
  echo "Node.js 22.5+ is required, or include a runtime/ folder next to this file."
  echo "Download: https://nodejs.org"
  read -r -p "Press return to close..."
  exit 1
fi

exec "$NODE" --experimental-sqlite server.mjs --open
