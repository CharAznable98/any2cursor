#!/usr/bin/env bash
# Regenerate only the requested assets, never the artist's checked-in blend.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
export OPENBLAS_NUM_THREADS=1
export OMP_NUM_THREADS="${OMP_NUM_THREADS:-4}"
export FUR_LENGTH="${FUR_LENGTH:-1.19}"
threads="${THREADS:-4}"
blender_bin="${BLENDER:-blender}"
models() {
  local -a flags=(-std=c++17 -O3 -ffp-contract=off)
  if [[ "$OSTYPE" == linux* ]]; then flags+=(-fopenmp); fi
  "${CXX:-c++}" "${flags[@]}" occlude.cpp -o build/occlude
  node cloth.mjs
  node cloth.mjs --compact
  python3 pack.py
  python3 compact.py
}
preview() {
  node verify_model.mjs
  node verify_model.mjs --compact
  node bundle.mjs
  (cd ../../review && node build.mjs --nunu)
}
blend() {
  SAVE=1 SPP=128 W=1250 H=1440 ANGLE=-23 TILT=5 SHOTS='' \
    "$blender_bin" -b -t "$threads" --python-exit-code 1 -P studio.py
  "$blender_bin" -b build/Kotone-Nunu.blend -t "$threads" --python-exit-code 1 -P verify_blend.py
}
pictures() {
  WOOD=1 SPAN=.214 SPP=120 W=1400 H=1400 SHOTS='Kotone-Nunu,idle,0,1.2,2.6' \
    "$blender_bin" -b -t "$threads" --python-exit-code 1 -P studio.py
  SHEET=1 W=2520 H=1080 SPP=136 \
    "$blender_bin" -b -t "$threads" --python-exit-code 1 -P studio.py
  PAPER=mint W=1120 H=1280 SPP=128 SHOTS='Kotone-Nunu-hug,lucky,1.29,15,4' \
    "$blender_bin" -b -t "$threads" --python-exit-code 1 -P studio.py
}
movie() {
  node bundle.mjs --film
  python3 film.py
}
verify() {
  python3 verify_eyes.py
  node verify_model.mjs
  node verify_model.mjs --compact
  "$blender_bin" -b build/Kotone-Nunu.blend -t "$threads" --python-exit-code 1 -P verify_blend.py
  python3 verify_pages.py
}
case "${1:-help}" in
  models) models ;;
  blend) blend ;;
  preview) preview ;;
  pictures) pictures ;;
  movie) movie ;;
  package) python3 guide.py; python3 archive.py ;;
  verify) verify ;;
  all) models; blend; preview; verify; pictures; movie; python3 guide.py; python3 archive.py ;;
  *) printf '%s\n' 'Usage: bash make.sh {models|blend|preview|pictures|movie|verify|package|all}' ;;
esac
