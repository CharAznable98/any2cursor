#!/bin/bash
set -euo pipefail
dir=$(dirname "$0")
cd desktop/release/publish

# Check both downloads on macOS, then run the native copy with the disk ejected.
mount=$(mktemp -d "${TMPDIR:-/tmp}/Any2Cursor.XXXXXX")
attached=false
app=
cleanup(){
    if [[ -n "${app:-}" ]]; then kill "$app" 2>/dev/null || true; fi
    if [[ "$attached" == true ]]; then hdiutil detach "$mount" || true; fi
    rmdir "$mount" 2>/dev/null || true
}
trap cleanup EXIT
for arch in arm64 x64; do
    image="Any2Cursor-macOS-$arch.dmg"
    cpu=$arch
    if [[ "$arch" == x64 ]]; then cpu=x86_64; fi
    hdiutil verify "$image"
    format=$(hdiutil imageinfo -plist "$image" | plutil -extract Format raw -)
    echo "$image: $format"
    [[ "$format" == UDRO ]]
    mkdir -p "$mount"
    hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$mount" "$image"
    attached=true
    [[ "$(readlink "$mount/Applications")" == /Applications ]]
    bundle="$mount/Any2Cursor.app"
    binary="$bundle/Contents/MacOS/Any2Cursor"
    [[ -x "$binary" && "$(lipo -archs "$binary")" == "$cpu" ]]
    codesign --verify --deep --strict "$bundle"
    if [[ "$cpu" == "$(uname -m)" ]]; then ditto "$bundle" Any2Cursor.app; fi
    hdiutil detach "$mount"
    attached=false
done
codesign --verify --deep --strict Any2Cursor.app
xcrun clang -arch arm64 -arch x86_64 -fobjc-arc -framework AppKit -framework CoreGraphics \
    "$GITHUB_WORKSPACE/$dir/mac.m" -o window
mkdir -p shots
capture(){
    Any2Cursor.app/Contents/MacOS/Any2Cursor &
    app=$!
    local id
    id=$(./window "$app")
    if [[ "$1" == welcome ]]; then
        sleep 2
        screencapture -x -o -l "$id" "shots/$1.png"
    else
        "$GITHUB_WORKSPACE/$UI_PYTHON" "$GITHUB_WORKSPACE/$dir/preview.py" "$id" "shots/$1.png"
    fi
    kill "$app"
    wait "$app" || true
    unset app
}
capture welcome
python3 "$GITHUB_WORKSPACE/$dir/profile.py" nunu-desktop
capture settings
python3 "$GITHUB_WORKSPACE/$dir/profile.py" midnight
capture midnight
