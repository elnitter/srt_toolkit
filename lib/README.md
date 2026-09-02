# lib/ — packages that are not pages

Every other top-level folder in this suite is a **tool you can open**:
`srt-processor/`, `srt-splitter/`, `srt-validator/`, `srt-manual-editor/` and so
on each hold an `index.html` and are listed on the home page.

`lib/` is for the things that are not. A folder in here is a self-contained
package — a core plus whatever adapters it needs to be loaded — with no page of
its own and no card on the home page.

## Why not `shared/`?

`shared/` is specifically **browser globals**: `utils.js` and `styles.css` are
includes every page pulls in, and `srt-engine.js` is a plain `<script>` that
defines globals. Nothing in there is runnable on its own.

A `lib/` package is a different kind of thing:

- it may use a different module system (`whisper-srt-builder` is CommonJS, and
  needs an adapter in *both* environments to be loaded at all);
- it ships its own loaders/entry points as siblings of the core;
- it may be executable (`node lib/whisper-srt-builder/cli.js`), which nothing in
  `shared/` is;
- it is domain-specific rather than generic SRT machinery every tool uses.

## Contents

- **`whisper-srt-builder/`** — builds word-timed subtitles from a WhisperX /
  Premiere transcript JSON. `builder-core.js` (CommonJS core, reads its engine
  from `global.SrtEngine`), `browser.js` (shims `global`/`module` so the core
  loads as a plain `<script>`; used by `srt-manual-editor`) and `cli.js` (Node
  runner; shims `window`/`document`/canvas and `vm`-loads `shared/utils.js` +
  `shared/srt-engine.js` verbatim).
  **Two consumers, so a change here lands in both:** the editor's JSON import
  and the CLI — which `whisper_transcriber` invokes by path.
