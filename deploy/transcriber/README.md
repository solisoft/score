# Score's transcriber (#1259)

Songs sent from the editor's audio import are written down here, never on the
site's server: `worker.py` asks Score for the next song waiting, fetches its
sound, reports the notes it hears as it goes, and hands back a MIDI file.
Nothing listens on this machine; it only calls Score.

- MuScriptor (Kyutai and Mirelo): code MIT, weights CC BY-NC 4.0. Score is
  free and non-commercial, which those weights ask.
- The voice is set apart with the editor's own model
  (`public/models/demucs/htdemucs_fp16weights.onnx`), run by onnxruntime
  (`separate.py`).

## On its machine (rocky-build2)

In `~/muscriptor`:

| File | What it is |
|---|---|
| `worker.py`, `separate.py` | from this folder |
| `htdemucs_fp16weights.onnx` | from `public/models/demucs/` |
| `weights/{small,medium,large}/` | `model.safetensors` and `config.json` of each MuScriptor model (Hugging Face, gated: accept their terms) |
| `worker.key` | its key, made there (`head -c 32 /dev/urandom \| base64 > worker.key; chmod 600 worker.key`), never copied anywhere |
| `.venv` | Python 3.12, `requirements.txt` |

Score keeps only the key's SHA-256, `TRANSCRIBER_KEY_DIGEST` in
`app/services/transcriber.sl`: `sha256sum worker.key`. A new key means a new
digest in a new release.

It runs as a user service: `score-transcriber.service` (see its head).

## The efforts

| Effort | Band | Voice | Time for 45 s of song |
|---|---|---|---|
| fast (everyone) | small | small | about 1 min 20 |
| careful | small | medium | about 1 min 40 |
| finest | large | large | about 14 min |

An admin allows careful and finest to an account (Admin › Customers).
