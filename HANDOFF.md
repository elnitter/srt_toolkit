# HANDOFF — SRT Manual Editor

**Status:** The manual editor (`srt-manual-editor/index.html`) is the single,
keyboard-driven tool for fixing/merging/splitting SRT subtitles after the shared
`SrtEngine` auto-processing pipeline. It is the sole editor (the v1–v5 prototype
folders were removed). Committed as `6e7de95`.

> Note (from earlier session): "Alt mulig midlertidig" — treat layout as
> current/temporary; expect further direction.

## Features (current)

- **Auto-process first**: runs the srt-processor pipeline via
  `shared/srt-engine.js`, then lets you hand-edit the result.
- **Word-selectable split**: subtitle shown as clickable Lato word chips; click
  a word to set the break point, `← / →` moves it word-by-word.
- **Split** (`Enter`/`S`): splits into two subtitles with proportional timing.
  Adds continuation dashes `– … –` across the break when it's a mid-sentence
  continuation (matches srt-processor: dash when second part starts
  lowercase/digit or first part ends in comma/ellipsis; **no dash** when the
  first part ends a sentence `.?!:` or is already dashed).
- **Merge** (`M`): merges with the next subtitle, keeping the combined span.
- **Edit mode** (`E`): in-place textarea; `Enter` saves (re-splits by visual
  width), `Esc` cancels. Navigating away auto-exits edit mode.
- **Undo/redo**: multi-step `⌘Z` undo / `⌘⇧Z` or `⌘Y` redo.
- **Browser-history state**: every edit calls `history.pushState`, so
  Back/Forward steps through edits; the latest state persists to `localStorage`
  (`srt-manual-editor-state`) and is restored on reload (`restorePersisted`).
- **Floating video**: fixed top-left; drag the `↘` corner to resize, drag
  elsewhere to move. Auto-skips to the active subtitle's start on selection
  change.
- **Command palette** (`⌘K`/`Ctrl+K`): searchable list of every action.
- **Dummy data** auto-loads when nothing is persisted, so the page is populated
  without loading a file.
- **Load SRT / Load video** buttons + drag-and-drop. Download SRT exports the
  current subs.

## Architecture

- `shared/srt-engine.js` — auto-processing pipeline (parse, clean, visual-width
  two-line split, gap enforcement, continuation dashes). **Single source of
  truth shared with `srt-processor/`** — edit split logic here to affect both.
- `srt-manual-editor/editor-core.js` — model + ops (`moveBreak`, `setBreakAt`,
  `split` (+dashes), `mergeNext`, `nudge`, `remove`, `setText`, `undo`/`redo`,
  `playPause`, video sync, history persistence, `srtText`).
- `srt-manual-editor/editor-shared.js` — file/video/drop/download/toast/keymap
  wiring, `seedDummy`, `makeFloating` (drag/move/resize).
- `srt-manual-editor/app.js` — UI (list + word editor + palette).
- `srt-manual-editor/editor.css` — styles incl. `.me-float-video`,
  `.me-word`, `.me-edit-box`, `.me-editor`.
- `test/smoke.test.js` — jsdom smoke tests. Run with `npm test`.

## Current keyboard map

| Key | Action |
|-----|--------|
| `← / →` | Move breakpoint word-by-word |
| click word | Set breakpoint after that word |
| `Enter` / `S` | Split subtitle into two at the breakpoint |
| `E` | Edit subtitle text (in place) |
| `M` | Merge with next subtitle |
| `↑ / ↓` or `j / k` | Navigate subtitles |
| `Space` | Play / pause video |
| `⌘Z` / `⌘⇧Z` or `⌘Y` | Undo / redo |
| `⌘K` (or `Ctrl+K`) | Command palette |
| `[` / `]` `{` / `}` | Nudge start / end ±100 ms |
| `Delete` | Remove subtitle |

## Testing

`npm test` (jsdom) loads `srt-manual-editor` and `srt-processor`, asserts the
pages boot, dummy data + word chips render, load buttons open file pickers,
split/merge/undo/redo round-trip, edit mode works, video seeks on selection,
history push + restore works, and split dashes are added only on mid-sentence
continuations. Uses `getTextWidth` stub (visual width) + media/localStorage
shims.

## Next steps (open questions / backlog)

- [ ] **Confirm layout & interaction feel** in a real browser (list + big
      editor; floating video top-left may overlap on small screens — consider a
      dock/close toggle).
- [ ] **Fine timing edit UI** beyond nudging — e.g. drag handles on a mini
      timeline for start/end if re-timing becomes a focus.
- [ ] **Review/report panel** (from removed v4): a list of flagged subtitles
      (too short, duplicate, apostrophe, long lines) to jump to, integrated into
      the current single-editor UI.
- [ ] **Confirm dash rule on comma**: currently matches srt-processor (dash
      added on comma continuation). If no dash should be added when the first
      part ends in a comma, it's a one-line change in `applySplitDashes`.
- [ ] **Export naming**: confirm the download naming convention (currently the
      loaded filename's base).
- [ ] **Undo also recorded in history**: undo/redo call `pushHistory`, so they
      add history entries — confirm that's the desired Back/Forward behavior.
- [ ] Home page link exists; consider adding the Manual Editor description on
  the suite home. Browser-test the drag-resize + move + play for the floating
  video.