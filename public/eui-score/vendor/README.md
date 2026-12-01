# Vendored: SpessaSynth

The sound of the players (`../player.js`): a SoundFont synthesizer that runs
in an AudioWorklet and reads SF2 and SF3 files. Apache-2.0, see
`SPESSASYNTH_LICENSE`; https://github.com/spessasus/spessasynth_lib.

- `spessasynth.js` — `WorkletSynthesizer`, `Sequencer` and
  `audioBufferToWav` from spessasynth_lib 4.3.14, and `BasicMIDI` from
  spessasynth_core 4.3.20 (the core its processor was built with), bundled
  into one ES module — the last two for rendering a piece to a WAV file:

  ```sh
  npm i spessasynth_lib@4.3.14 spessasynth_core@4.3.20
  printf '%s\n' 'export { WorkletSynthesizer, Sequencer, audioBufferToWav } from "spessasynth_lib";' \
    'export { BasicMIDI } from "spessasynth_core";' > entry.js
  npx esbuild@0.24.0 entry.js --bundle --format=esm --minify --outfile=spessasynth.js
  ```

- `spessasynth_processor.min.js` — the AudioWorklet processor, as
  spessasynth_lib 4.3.14 ships it (`dist/`), source-map line removed.

Inside both bundles, from spessasynth_core and the processor's build:

- the Vorbis decoder for SF3 soundfonts (MuseScore_General.sf3): stb-vorbis
  0.0.6 (npm, Apache-2.0, https://github.com/spessasus/stb-vorbis), a
  WebAssembly build of Sean Barrett's stb_vorbis.c v1.22 (MIT or public
  domain) — `STB_VORBIS_LICENSE`. Checked byte for byte: both bundles hold
  stb-vorbis 0.0.6's WebAssembly, not 0.0.5's, 0.0.7's or 0.0.8's.
- fflate (MIT, Arjun Barrett), for XMF files and the reverb — `FFLATE_LICENSE`.

`spessasynth_processor.min.js` is npm's spessasynth_lib 4.3.14
`dist/spessasynth_processor.min.js` byte for byte (its source-map line
off). spessasynth_core asks for `stb-vorbis@latest`: after an upgrade, see
which version the bundles carry and update `STB_VORBIS_LICENSE`.

Upgrade the two together: the processor and the library talk through
messages, and their versions must match.
