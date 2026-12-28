#!/bin/bash
set -euo pipefail
dir=$(dirname "$0")
cd desktop/release/publish
arch=$(uname -m)
if [[ "$arch" == "x86_64" ]]; then arch=x64; fi
unzip -q "Any2Cursor-macOS-$arch.zip"
codesign --verify --deep --strict Any2Cursor.app
xcrun clang -arch arm64 -arch x86_64 -fobjc-arc -framework AppKit -framework CoreGraphics \
    "$GITHUB_WORKSPACE/$dir/mac.m" -o window
mkdir -p shots
capture(){
    Any2Cursor.app/Contents/MacOS/Any2Cursor &
    app=$!
    trap 'kill "$app" 2>/dev/null || true' EXIT
    local id
    id=$(./window "$app")
    sleep 2
    screencapture -x -o -l "$id" "shots/$1.png"
    kill "$app"
    wait "$app" || true
    trap - EXIT
}
capture welcome
python3 "$GITHUB_WORKSPACE/$dir/profile.py"
capture settings
