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
  **Merge with previous** (`N`): merges with the previous subtitle.
- **Edit mode** (`E`): in-place textarea; `Enter` saves (re-splits by visual
  width), `Esc` cancels. Navigating away auto-exits edit mode.
- **Undo/redo**: multi-step `⌘Z` undo / `⌘⇧Z` or `⌘Y` redo. (Plain-key handler
  ignores ⌘/Ctrl/Alt combos so `⌘Z` reaches undo, not the `Z` nudge.)
- **Browser-history state**: every edit calls `history.pushState`, so
  Back/Forward steps through edits; the latest state persists to `localStorage`
  (`srt-manual-editor-state`) and is restored on reload (`restorePersisted`).
- **Floating video**: fixed top-left; drag the `↘` corner to resize, drag
  elsewhere to move. Auto-skips to the active subtitle's start on selection
  change. **Size + position persist** to localStorage across sessions.
- **Zoomed waveform**: the video's audio is decoded (Web Audio) on load and a
  waveform strip renders under the subtitle editor, showing the active
  subtitle's span ±500ms so you can verify it starts at the right place. A
  progress bar shows file-read % then an indeterminate "Decoding audio…" sweep
  while decoding (decodeAudioData has no progress events). Start and end
  boundary markers are drawn; the marker you're editing is bold and labelled. A
  red playhead tracks playback. The strip re-centres on the active subtitle
  (selection change **and** playback auto-advance).
- **Frame-accurate timing**: `Z`/`X` nudge **start** by 1 frame, `C`/`V` nudge
  **end** by 1 frame (default 40ms @ 25fps). `F` opens a frame-rate picker
  (23.976/24/25/29.97/30 fps). `I`/`O` set the start/end to the video's current
  playhead time.
- **Move words across subtitles**: `P`/`Å` move the first word of the current
  subtitle to the end of the previous; `Ø`/`Æ` move the last word to the start
  of the next. Continuation dashes (`… –` / `– …`) are preserved/re-derived, so
  no doubled or orphaned dashes.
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
  `split` (+dashes), `mergeNext`, `mergePrevious`, `moveWordToPrevious`,
  `moveWordToNext` (dash-aware word transfer), `nudge`, `setBoundaryToCurrent`,
  `remove`, `setText`, `undo`/`redo`, `playPause`, video sync, frame-step
  (`frameStep`, `setFrameMs`), audio buffer, history persistence, `srtText`).
- `srt-manual-editor/waveform.js` — decodes a video's audio to an `AudioBuffer`
  (`Waveform.decode`, with read-progress callback) and draws a zoomed window
  with subtitle-span markers (`Waveform.draw`). Peaks are computed per render,
  no large caches.
- `srt-manual-editor/editor-shared.js` — file/video/drop/download/toast/keymap
  wiring (plain-key handler skips ⌘/Ctrl/Alt combos), `seedDummy`,
  `makeFloating` (drag/move/resize, persisted rect).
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
| `M` / `N` | Merge with next / previous subtitle |
| `↑ / ↓` or `j / k` | Navigate subtitles |
| `Space` | Play / pause video |
| `⌘Z` / `⌘⇧Z` or `⌘Y` | Undo / redo |
| `⌘K` (or `Ctrl+K`) | Command palette |
| `[` / `]` `{` / `}` | Nudge start / end ±100 ms |
| `Z` / `X` | Nudge start ±1 frame (frame-accurate) |
| `C` / `V` | Nudge end ±1 frame (frame-accurate) |
| `I` / `O` | Set start / end to current video time |
| `P` / `Å` | Move first word → previous subtitle |
| `Ø` / `Æ` | Move last word → next subtitle |
| `F` | Frame-rate picker (sets the 1-frame step) |
| `D` / `Delete` | Remove subtitle |

## Testing

`npm test` (jsdom) loads `srt-manual-editor` and `srt-processor`, asserts the
pages boot, dummy data + word chips render, load buttons open file pickers,
split/merge/undo/redo round-trip, edit mode works, video seeks on selection,
history push + restore works, split dashes are added only on mid-sentence
continuations, and word moves across subtitle boundaries preserve dashes
without doubling. Uses `getTextWidth` stub (visual width) + media/localStorage
shims.

## Next steps (open questions / backlog)

- [ ] **Confirm layout & interaction feel** in a real browser (list + big
      editor; floating video top-left may overlap on small screens — consider a
      dock/close toggle).
- [ ] **Drag-edit timing on the waveform**: frame-step keys + markers exist;
      adding draggable markers on the waveform strip would be a natural next
      step for re-timing.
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