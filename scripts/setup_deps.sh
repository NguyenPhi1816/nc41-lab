#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

echo "=== 1/2 Downloading LibRaw 0.21.2 ==="
CPP_DIR="modules/nc41-engine/cpp"
LIBRAW_DIR="$CPP_DIR/libraw"
if [ ! -f "$LIBRAW_DIR/libraw/libraw.h" ]; then
  mkdir -p "$CPP_DIR"
  curl -L "https://github.com/LibRaw/LibRaw/archive/refs/tags/0.21.2.tar.gz" -o libraw.tar.gz
  tar -xzf libraw.tar.gz -C "$CPP_DIR"
  rm -rf "$LIBRAW_DIR"
  mv "$CPP_DIR/LibRaw-0.21.2" "$LIBRAW_DIR"
  rm -f libraw.tar.gz
fi

echo "=== 2/2 Downloading LUTs from abpy/FujifilmCameraProfiles ==="
LUT_DIR="modules/nc41-engine/assets/luts/abpy"
mkdir -p "$LUT_DIR"
rm -rf _tmp_abpy_luts
git clone --depth 1 https://github.com/abpy/FujifilmCameraProfiles.git _tmp_abpy_luts

find _tmp_abpy_luts -type f -iname "*.cube" | while read -r f; do
  base="$(basename "$f")"
  rel="${f#_tmp_abpy_luts/}"
  if echo "$rel" | grep -iq "linear"; then
    cp "$f" "$LUT_DIR/linear_$base"
  elif echo "$rel" | grep -iq "provia"; then
    cp "$f" "$LUT_DIR/provia_$base"
  else
    cp "$f" "$LUT_DIR/$base"
  fi
done

rm -rf _tmp_abpy_luts
echo "Done! LUTs installed in $LUT_DIR"
