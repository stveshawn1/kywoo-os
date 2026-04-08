#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
OUT_DIR="$(cd "$SCRIPT_DIR/../../resources/bin" && pwd)"

mkdir -p "$OUT_DIR"

echo "[kywoo-context] Compiling Swift daemon..."
swiftc -O \
    -framework Cocoa \
    -framework ApplicationServices \
    -lsqlite3 \
    "$SCRIPT_DIR/ScreenCapture.swift" \
    "$SCRIPT_DIR/ScreenDB.swift" \
    "$SCRIPT_DIR/main.swift" \
    -o "$OUT_DIR/kywoo-context"

echo "[kywoo-context] Built: $OUT_DIR/kywoo-context"
