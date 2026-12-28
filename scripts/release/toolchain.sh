#!/usr/bin/env bash
# Run from the repository root after npm ci in desktop/. Linux x86_64 only.
set -euo pipefail
[[ $(uname -sm) == "Linux x86_64" ]] || { echo "Requires Linux x86_64" >&2; exit 1; }
out=$1
mkdir "$out"
python3 -m pip install --no-deps --only-binary=:all: --target "$out" --require-hashes -r /dev/stdin <<'REQUIREMENTS'
ziglang==0.14.1 --hash=sha256:6eb9d4d759b292c83810dbee2e9e8e3fbfbf01d864e6e9811bae711fd74e1c2f
REQUIREMENTS

download() {
  curl --fail --silent --show-error --location --retry 3 "$1" --output "$out/$2"
  printf '%s  %s\n' "$3" "$out/$2" | sha256sum --check -
}

signer=apple-codesign-0.29.0-x86_64-unknown-linux-musl
download "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/$signer.tar.gz" \
  "$signer.tar.gz" dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002
tar -xzf "$out/$signer.tar.gz" -C "$out" --strip-components=1 "$signer/rcodesign"

image=dmgr-cli-v0.1.1-x86_64-unknown-linux-musl
download "https://github.com/worriedarrow/dmgr/releases/download/v0.1.1/$image.tar.gz" \
  "$image.tar.gz" 67b4f367b8579e080d718f63a8eb09c6d82431824c0f467bb9064ce9ede3307c
tar -xzf "$out/$image.tar.gz" -C "$out" --strip-components=1 "$image/dmgr"
