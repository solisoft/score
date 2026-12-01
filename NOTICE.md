# Third-party components

Score is © 2026 Olivier Bonnaure, under the GNU AGPL 3.0 or later or a
commercial licence (see `LICENSING.md`). It ships the components below, each under its own licence; their notices travel with them.

| Component | Where | Licence | Notice |
|---|---|---|---|
| eui-score, the engraver (AGPL 3.0 or later, or commercial, same author), and the Rust crates it links (serde_json, wasm-bindgen…) | `public/eui-score/eui_score_web_bg.wasm`, `engraver/eui_score_server.wasm` | AGPL-3.0-or-later; MIT / Apache-2.0 | `public/eui-score/THIRD-PARTY-NOTICES.txt`, written by `wasm/build.sh` |
| Emmentaler, the music glyphs inside the engraver (and inside the PDFs it writes, as EUIMusic) | the two modules above | SIL Open Font License 1.1, © the LilyPond authors | `public/eui-score/LICENSE-Emmentaler.txt` |
| TeX Gyre Schola, Pagella and Termes, the letters inside the engraver (and inside the PDFs it writes, as EUISchola, EUIPagella and EUITermes) | the two modules above | GUST Font License, © B. Jackowski and J.M. Nowacki | `public/eui-score/LICENSE-TeX-Gyre.txt` |
| SpessaSynth (spessasynth_lib 4.3.14, spessasynth_core 4.3.20) | `public/eui-score/vendor/` | Apache-2.0 | `public/eui-score/vendor/SPESSASYNTH_LICENSE` |
| stb-vorbis 0.0.6 (spessasus), the Vorbis decoder inside SpessaSynth's two bundles, built from stb_vorbis.c v1.22 (Sean Barrett) | `public/eui-score/vendor/spessasynth.js`, `spessasynth_processor.min.js` | Apache-2.0 (the wrapper); MIT or public domain, at one's choice (stb_vorbis.c) | `public/eui-score/vendor/STB_VORBIS_LICENSE` |
| fflate (Arjun Barrett), inside the same two bundles | the same | MIT | `public/eui-score/vendor/FFLATE_LICENSE` |
| qrcode-generator 1.4.4, Kazuhiko Arase | `public/js/vendor/qrcode.js` | MIT | in the file's header |
| Tailwind CSS 4 (compiled) | `public/css/application.css` | MIT | in the file's header |
| MuseScore_General v0.2 soundfont, its SF3 edition (downloaded at deploy, see below) | `public/soundfonts/` | MIT | `public/soundfonts/MuseScore_General_License.txt` |
| The built-in orchestra: VSCO 2 Community Edition (Versilian Studios), Salamander Grand Piano (Alexander Holm) | served from the server's `sounds/` | CC0-1.0; CC BY 3.0 | `public/soundfonts/orchestra_License.txt`, credited in the footer |
| lamejs 1.2.1, the MP3 encoder, unmodified, loaded as a separate script | `public/eui-score/vendor/lamejs/` | LGPL-3.0 | `COPYING.LESSER`, `COPYING` and `README.md` (its source) beside it |
| Fraunces, Inter, JetBrains Mono, Noto Music (latin, latin-ext, music subsets) | `public/fonts/`, `public/css/fonts.css` | SIL Open Font License 1.1 | `public/fonts/OFL.txt` |

## Where the sounds come from

`deploy/soundfont.sh` fetches `MuseScore_General.sf3` (39,900,972 bytes,
SHA-256 `5b85b6c2…6fa3`, checked) from MuseScore's mirror,
<https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/>. The
file says what it is in its own INFO chunk: "MuseScore_General v0.2",
SoundFont 3.1 (its samples compressed as Ogg Vorbis, which SpessaSynth's
stb-vorbis decodes), "Released under the MIT license", © Frank Wen
2000-02, Michael Cowgill 2014-17, S. Christian Collins 2018-20. The
mirror's `VERSION` says 0.2.0, and `public/soundfonts/MuseScore_General_License.txt`
is its `MuseScore_General_License.md`, word for word (checked 2026-12-01).
The mirror's `MuseScore_General_Sample_Sources.csv` credits the samples not
from FluidR3Mono: public domain (the AKAI grand piano, a trumpet, a synth
bass), CC0 (VCSL cymbals), MIT, or made by the soundfont's authors.

## Pictures

Every picture under `public/images/` was made for this project:

| File | What it is |
|---|---|
| `favicon.svg` | the site's mark: a pair of eighth notes on a dark square, drawn as one SVG path for this project |
| `app/icon-192.png`, `app/icon-512.png` | the same mark, as the installed app's icons (#324) |
| `og.png` | the share card: the site's name and line over a minuet engraved by Score's own engraver (Petzold's Minuet in G, public domain), set in Fraunces and Inter (OFL, above) |
| `home/*.jpg` (editor, export, hero-editor, midi-view, mixer, practice, sharing, start-photo, together) | screenshots of Score's own editor and pages (#397, #425), showing Pachelbel's Canon and Au clair de la lune (public domain) and made-up example addresses |

The editor's other images are drawn by the page itself (SVG in the code),
and the music on screen is engraved by eui-score with Emmentaler.

The example scores under `scores/` are public-domain works (four from the
Mutopia Project, public domain), traditional tunes, or written for this
site. Soli, the runtime, is MIT (github.com/solisoft/soli_lang).
