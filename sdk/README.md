# @solisoft/eui-score

Sheet music in any web page, from LilyPond source: engraved to SVG in the
browser (or in Node) by **eui-score**, the engraver of
[Score](https://score.solisoft.net), compiled to WebAssembly. No server, no
account, nothing sent anywhere. MIDI, PDF, MusicXML import and playback
included.

- A `<score-sheet>` element that works in plain HTML, React, Vue, Svelte…
- `render(source)` → an SVG string, in the browser and in Node (server-side rendering).
- `toMidi`, `toPdf`, `check`, `fromMusicXML`, `play`.
- TypeScript types included.

**Licence: AGPL-3.0-or-later, or a commercial licence.** Read [Licence](#licence)
before you ship it in a product.

## Install

```sh
npm install @solisoft/eui-score
```

The package has no dependencies. The engraver is one WebAssembly file of
1.8 MB (about 600 KB gzipped), loaded once, beside the package's modules.

## Plain HTML

```html
<script type="module">import "@solisoft/eui-score";</script>

<score-sheet note-events>
  <script type="text/x-lilypond">
    \relative c'' { \key g \major \time 3/4 d4 g,8( a b c) | d4 g, g \bar "|." }
  </script>
</score-sheet>
```

The source goes in a `<script type="text/x-lilypond">` because LilyPond is full
of `<` and `>`, which the browser would read as tags. A source without angle
brackets may be the element's own text; `src="piece.ly"` fetches one. Without
a bundler, map the package's name with an import map: `examples/vanilla/`
shows how.

## React (19)

```tsx
import { useState } from "react";
import "@solisoft/eui-score";
import type {} from "@solisoft/eui-score/jsx"; // <score-sheet> in JSX

export function Minuet({ source }: { source: string }) {
  const [picked, setPicked] = useState<number | null>(null);
  return (
    <score-sheet source={source} staff-space="8" note-events
      marks={picked === null ? {} : { [picked]: "#d33" }}
      onnoteclick={(e) => setPicked(e.detail.item)} />
  );
}
```

React 19 hands a custom element its properties (`source`, `marks`) and its
events (`onnoteclick`: the event's own name, lower case). React 18 does
neither: set them through a `ref` instead.

## Vue (3)

```vue
<script setup lang="ts">
import { ref } from "vue";
import "@solisoft/eui-score";
import type { Note } from "@solisoft/eui-score";
defineProps<{ source: string }>();
const picked = ref<Note | null>(null);
</script>

<template>
  <score-sheet :source.prop="source" note-events :marks.prop="picked ? { [picked.item]: '#d33' } : {}"
    @noteclick="picked = ($event as CustomEvent<Note>).detail" />
</template>
```

Tell Vue it is a custom element, in `vite.config.ts`:
`vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === "score-sheet" } } })`.

## Node, or a server that renders

```js
import { render } from "@solisoft/eui-score"; // Node gets the same API, without the element
const svg = await render(String.raw`\relative c' { c4 d e f | g1 }`, { width: 640 });
```

## API

### `<score-sheet>`

| Attribute | |
|---|---|
| `src` | A `.ly` file to fetch. |
| `width` | Width in px. Default: the element's own width, engraved again when it is resized. |
| `staff-space` | Space between two staff lines, in px (default 7): the size of the music. |
| `note-events` | Fire `noteclick` and `notehover`; the cursor becomes a pointer over a note. |

| Property / method | |
|---|---|
| `source` | The LilyPond source; setting it engraves again. |
| `marks` | `{ [item]: cssColour }`: those notes and rests drawn again in their colour (a highlight, a wrong note, a follower). |
| `noteAt(clientX, clientY)` | The note or rest under a point of the page, or `null`. |

| Event | `detail` |
|---|---|
| `render` | `{ width, ms }`, after each engraving. |
| `refuse` | The engraver's message, also shown in the element, for a source it cannot set. |
| `noteclick` | A `Note` (with `note-events`). |
| `notehover` | A `Note` when the pointer comes onto one, `null` when it leaves it (with `note-events`). |

A `Note` is `{ item, kind, span, text, heads }`: its number among the notes
and rests (the key of `marks`), `"note"` or `"rest"`, where it is written in
the source (`span`, `[start, end)` in UTF-16 units, and `text`, e.g. `"e'4"`),
and its note heads (`{ index, d, alter, box }`).

**Colours and dark mode.** The music is drawn in `currentColor`: it follows
the CSS `color` of the element. A dark page only has to set it:

```css
@media (prefers-color-scheme: dark) { score-sheet { color: #e8e6e3; } }
```

### Functions

Each waits for the engraver to load; `loaded()` resolves when it has.

| | |
|---|---|
| `render(source, { width = 760, staffSpace = 7, marks })` | The score as an SVG string. Rejects with the engraver's refusal, `"score: … (at character N)"`. A short piece is narrower than `width`: the SVG is as wide as its music. |
| `check(source)` | That refusal, or `""` when the source is fine. |
| `toMidi(source, { bpm = 100, beat = 4, program = 0, unfold = true })` | A Standard MIDI File (`Uint8Array`), played as it sounds: repeats, D.S. and D.C. played out. `bpm`/`beat` for a source that sets no tempo; `program` for a staff that names no instrument. |
| `toPdf(source, title?)` | A PDF as a binary string, on the paper the source's `\paper` sets (A4 by default). |
| `fromMusicXML(file)` | A MusicXML file (its text, its bytes, a compressed `.mxl`, a `File`) as `{ source, warnings }`: LilyPond, and what was left out. |
| `play(source \| midi, { soundfont, at, onStop, onProgress, …midiOptions })` | Browser only. Plays the piece; answers a `Playback` (`time`, `duration`, `pause()`, `resume()`, `stop()`, `rate`), or `null` when another `play()` came first. |
| `stop()` | Browser only. Stops it. |
| `download(data, fileName, type)` | Browser only. Saves bytes or a string as a file. |
| `engine` | The raw WebAssembly binding, for what the functions above do not cover. |

### Playback

The package ships no sounds: `play()` needs the URL of a General MIDI
SoundFont (SF2 or SF3), which it downloads at the first play and keeps in
the browser's Cache Storage. MuseScore_General (MIT, 38 MB) is a good one:
download it from
`https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3`
and serve it from your own site (from another origin, it must be sent with
CORS headers). The first SoundFont a page plays with is the one it keeps.

```js
import { play } from "@solisoft/eui-score";
button.onclick = async () => {
  const playing = await play(source, { soundfont: "/sounds/MuseScore_General.sf3" });
};
```

Call `play()` from the click itself: browsers start audio only from a user
gesture. The synthesizer is SpessaSynth (Apache-2.0), in an AudioWorklet.

### Bundlers

The modules are plain ES modules with no top-level `await`; the WebAssembly
is found with `new URL("./eui_score_web_bg.wasm", import.meta.url)`, which
Vite, webpack 5, Rollup and Parcel follow. Checked with Vite 8, dev server
and build. If a bundler's pre-bundling loses the file, leave the package out
of it (Vite: `optimizeDeps: { exclude: ["@solisoft/eui-score"] }`).

## What it does not do (yet)

- A one-line, horizontally scrolling layout: the engraver lays the music out
  in systems at the width it is given, as on a page.
- Editing: `<score-editor>`, the site's editor element, is not in the package.

## Licence

eui-score and this package are © 2026 Olivier Bonnaure, offered under the
**GNU Affero General Public License, version 3 or later**
(`AGPL-3.0-or-later`, see `LICENSE`) **or a commercial licence** (see
`LICENSING.md`).

Under the AGPL you may use and modify it, including in a web site or a
network service, provided that you offer the complete source code of your
version, the whole application that uses it included, to its users under the
same licence. If you cannot or do not want to (a closed-source product, a
hosted service whose source stays private), a commercial licence grants the
same rights without those obligations: contact Solisoft through
https://solisoft.net.

The package also carries, each under its own licence:

- Emmentaler, the music glyphs inside the engraver: SIL Open Font License 1.1 (`LICENSE-Emmentaler.txt`);
- TeX Gyre Schola, its letters: GUST Font License (`LICENSE-TeX-Gyre.txt`);
- the Rust crates the engraver links: MIT / Apache-2.0 (`THIRD-PARTY-NOTICES.txt`);
- SpessaSynth, the synthesizer of `play()`: Apache-2.0 (`vendor/SPESSASYNTH_LICENSE`).

## Developing the package

It is built from the site's own browser modules (`public/eui-score/` in
[solisoft/score](https://github.com/solisoft/score)):

```sh
cd sdk
npm install                  # typescript, for the type checks
node build.mjs --pack        # dist/package/ and dist/solisoft-eui-score-<version>.tgz
npm test                     # the packed tarball installed in a project, used from Node
npm run typecheck            # the .d.ts files
cd examples/react && npm install && npm run typecheck && npm run build   # and examples/vue
cd .. && node check.mjs <shots-dir> [soundfont.sf3]   # the three examples in headless Chromium
```

`build.mjs` lists no files: it follows the imports of `src/index.js` and
`src/node.js`, so the package follows the site's modules however they are
split, and rewrites what a bundler cannot follow (the site's versioned
`` import(`./x.js${V}`) ``, top-level `await import`).
