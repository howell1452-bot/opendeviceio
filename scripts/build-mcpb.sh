#!/usr/bin/env bash
# Bundle @opendeviceio/mcp into a single-file MCPB (no node_modules in the package).
# Usage: scripts/build-mcpb.sh [outfile]
# Requires the SDK to be built first (`npm run build -w @opendeviceio/sdk`) so
# esbuild can resolve @opendeviceio/sdk.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

OUT="${1:-$ROOT/opendeviceio-mcp.mcpb}"
STAGE="$(mktemp -d)"
cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT

mkdir -p "$STAGE/server"
npx esbuild packages/mcp/src/index.ts \
  --bundle --platform=node --format=esm --target=node18 \
  --outfile="$STAGE/server/index.mjs" \
  --banner:js="import { createRequire } from 'module'; const require = createRequire(import.meta.url);"

cp packages/mcp/mcpb/manifest.json "$STAGE/manifest.json"
cp LICENSE "$STAGE/LICENSE"

npx -y @anthropic-ai/mcpb pack "$STAGE" "$OUT"
echo "Wrote $OUT"
