# Basic Pitch + ONNX Runtime Web

Browser-side polyphonic audio-to-score transcription (`public/eui-score/audio-import.js`),
loaded on demand the first time an audio file is imported. Nothing leaves the browser.

- **Basic Pitch (`nmp.onnx`, 226 KB)** — Spotify, ICASSP 2022 (`v0.4.0`), Apache-2.0 (`LICENSE-BasicPitch.txt`): https://github.com/spotify/basic-pitch
- **ONNX Runtime Web (`1.21.0`)** — Microsoft, MIT (`LICENSE-ONNXRuntime.txt`): https://github.com/microsoft/onnxruntime

The binaries (`*.onnx`, `*.mjs`, `*.wasm`) are not in git; run `deploy/basic-pitch.sh` once locally (and the deploy workflow runs it before rsync).
