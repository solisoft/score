# HT-Demucs (voice separation)

The audio import's voice separation (`public/eui-score/audio-separate.js`, #1245):
a recording split into its voice, drums, bass and the rest before Basic Pitch
hears each. Fetched the first time "Separate the voice" is ticked, then kept by
the browser; run by ONNX Runtime Web (`../basic-pitch/`). Nothing leaves the browser.

- **HT-Demucs v4 (`htdemucs_fp16weights.onnx`, 166 MB)** — Meta, MIT (`LICENSE-Demucs.txt`):
  https://github.com/facebookresearch/demucs. Exported to ONNX by StemSplit, MIT:
  https://huggingface.co/StemSplitio/htdemucs-onnx (revision `d54ed9e`).

The model is not in git; run `deploy/demucs.sh` once locally (and the deploy
workflow runs it before rsync). ONNX Runtime 1.21 aborts on it with graph
optimisations on: the session is made with them off.
