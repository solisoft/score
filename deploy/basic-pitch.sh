#!/usr/bin/env bash
# Fetches Spotify's Basic Pitch model (nmp.onnx, 226 KB, Apache-2.0) and
# ONNX Runtime Web 1.21.0 (WASM backend, MIT) into public/models/basic-pitch/
# for 100% browser-side polyphonic audio-to-score transcription.
#
# Too heavy for git (ort-wasm-simd-threaded.wasm is ~13 MB): the deploy
# workflow runs this before rsync, and a local checkout runs it once.
# Does nothing when every file is already there with the expected SHA-256.
set -euo pipefail

DEST="$(cd "$(dirname "$0")/.." && pwd)/public/models/basic-pitch"
mkdir -p "$DEST"

MODEL_URL="https://raw.githubusercontent.com/spotify/basic-pitch/v0.4.0/basic_pitch/saved_models/icassp_2022/nmp.onnx"
MODEL_SHA="2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec"

ORT_URL="https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.21.0.tgz"
ORT_TGZ_SHA="9c6b3e0955aa8bc61b69f62873bb3bdb021010a6d1550b6a638a74af353f445c"
ORT_MJS_SHA="5118f6b62b123b74a7af80dccd6dc96d3651a39d02b37edfc0d9831982f1f898"
ORT_SIMD_MJS_SHA="e9ba2350c370278fc90108f1514fb9ce6a4051341ab977b5b0dca7eca9e78dfa"
ORT_SIMD_WASM_SHA="06b3f98e5aa2fffec1e3ac57a48bf1073828c6624e14d210750bc596c2e35d65"

check_file() {
  local path="$1" sha="$2"
  [ -f "$path" ] && echo "$sha  $path" | sha256sum -c --status
}

all_ok() {
  check_file "$DEST/nmp.onnx" "$MODEL_SHA" &&
  check_file "$DEST/ort.wasm.min.mjs" "$ORT_MJS_SHA" &&
  check_file "$DEST/ort-wasm-simd-threaded.mjs" "$ORT_SIMD_MJS_SHA" &&
  check_file "$DEST/ort-wasm-simd-threaded.wasm" "$ORT_SIMD_WASM_SHA"
}

if all_ok; then
  echo "Basic Pitch model and ONNX Runtime Web are there"
  exit 0
fi

if ! check_file "$DEST/nmp.onnx" "$MODEL_SHA"; then
  curl -fsSL --retry 3 "$MODEL_URL" -o "$DEST/nmp.onnx.part"
  mv "$DEST/nmp.onnx.part" "$DEST/nmp.onnx"
  check_file "$DEST/nmp.onnx" "$MODEL_SHA" || { rm -f "$DEST/nmp.onnx"; echo "nmp.onnx: checksum mismatch" >&2; exit 1; }
fi

if ! check_file "$DEST/ort.wasm.min.mjs" "$ORT_MJS_SHA" \
  || ! check_file "$DEST/ort-wasm-simd-threaded.mjs" "$ORT_SIMD_MJS_SHA" \
  || ! check_file "$DEST/ort-wasm-simd-threaded.wasm" "$ORT_SIMD_WASM_SHA"; then
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL --retry 3 "$ORT_URL" -o "$tmp/ort.tgz"
  check_file "$tmp/ort.tgz" "$ORT_TGZ_SHA" || { echo "onnxruntime-web tarball: checksum mismatch" >&2; exit 1; }
  tar -xzf "$tmp/ort.tgz" -C "$tmp"
  cp "$tmp/package/dist/ort.wasm.min.mjs" \
     "$tmp/package/dist/ort-wasm-simd-threaded.mjs" \
     "$tmp/package/dist/ort-wasm-simd-threaded.wasm" \
     "$DEST/"
fi

all_ok || { echo "Basic Pitch assets: checksum mismatch" >&2; exit 1; }
echo "Basic Pitch model and ONNX Runtime Web fetched"
