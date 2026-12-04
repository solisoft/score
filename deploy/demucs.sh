#!/usr/bin/env bash
# Fetches HT-Demucs (Meta, MIT) exported to ONNX by StemSplit (MIT), 166 MB,
# into public/models/demucs/ for the audio import's voice separation (#1245),
# run in the browser on ONNX Runtime Web (deploy/basic-pitch.sh fetches it).
#
# Too heavy for git: the deploy workflow runs this before rsync, and a local
# checkout runs it once. Does nothing when the file is already there with
# the expected SHA-256.
set -euo pipefail

DEST="$(cd "$(dirname "$0")/.." && pwd)/public/models/demucs"
mkdir -p "$DEST"

MODEL_URL="https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/htdemucs_fp16weights.onnx"
MODEL_SHA="d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a"
MODEL="$DEST/htdemucs_fp16weights.onnx"

if [ -f "$MODEL" ] && echo "$MODEL_SHA  $MODEL" | sha256sum -c --status; then
  echo "HT-Demucs is there"
  exit 0
fi

curl -fsSL --retry 3 "$MODEL_URL" -o "$MODEL.part"
echo "$MODEL_SHA  $MODEL.part" | sha256sum -c --status || { rm -f "$MODEL.part"; echo "htdemucs_fp16weights.onnx: checksum mismatch" >&2; exit 1; }
mv "$MODEL.part" "$MODEL"
echo "HT-Demucs fetched"
