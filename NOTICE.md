# Third-party components

Score is © 2026 Olivier Bonnaure (see `LICENSE`). It ships the components
below, each under its own licence; their notices travel with them.

| Component | Where | Licence | Notice |
|---|---|---|---|
| eui-score, the engraver, and the Rust crates it links (serde_json, wasm-bindgen…) | `public/eui-score/eui_score_web_bg.wasm`, `engraver/eui_score_server.wasm` | MIT / Apache-2.0 | `public/eui-score/THIRD-PARTY-NOTICES.txt`, written by `wasm/build.sh` |
| Emmentaler, the music glyphs inside the engraver | the two modules above | SIL Open Font License 1.1, © the LilyPond authors | `public/eui-score/LICENSE-Emmentaler.txt` |
| TeX Gyre Schola, the letters inside the engraver | the two modules above | GUST Font License | `public/eui-score/LICENSE-TeX-Gyre.txt` |
| SpessaSynth (spessasynth_lib, spessasynth_core) | `public/eui-score/vendor/` | Apache-2.0 | `public/eui-score/vendor/SPESSASYNTH_LICENSE` |
| qrcode-generator 1.4.4, Kazuhiko Arase | `public/js/vendor/qrcode.js` | MIT | in the file's header |
| Tailwind CSS 4 (compiled) | `public/css/application.css` | MIT | in the file's header |
| MuseScore_General soundfont (downloaded at deploy) | `public/soundfonts/` | MIT | `public/soundfonts/MuseScore_General_License.txt` |
| The built-in orchestra: VSCO 2 Community Edition (Versilian Studios), Salamander Grand Piano (Alexander Holm) | served from the server's `sounds/` | CC0-1.0; CC BY 3.0 | `public/soundfonts/orchestra_License.txt`, credited in the footer |
| lamejs 1.2.1, MP3 export (loaded from jsDelivr) | `public/eui-score/audio-export.js` | LGPL-3.0 | not served here (#1112) |
| Fraunces, Inter, JetBrains Mono (loaded from Google Fonts) | the layouts | SIL Open Font License 1.1 | served by Google (#1112) |

The example scores under `scores/` are public-domain works (four from the
Mutopia Project, public domain), traditional tunes, or written for this
site. Soli, the runtime, is MIT (github.com/solisoft/soli_lang).
