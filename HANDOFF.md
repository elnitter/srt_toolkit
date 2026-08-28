# HANDOFF — SRT Manual Editor

**Status:** The manual editor (`srt-manual-editor/index.html`) is the single,
keyboard-driven tool for fixing/merging/splitting SRT subtitles after the shared
`SrtEngine` auto-processing pipeline. It is the sole editor (the v1–v5 prototype
folders were removed). Committed as `6e7de95`.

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
- **Move words across subtitles** (both directions): `P` moves the first word
  of the current subtitle to the end of the previous; `Å` moves the last word
  of the previous into the current; `Ø` moves the first word of the next into
  the current; `Æ` moves the last word of the current to the start of the next.
  Continuation dashes (`… –` / `– …`) are preserved/re-derived, so no doubled
  or orphaned dashes.
- **Frame-step with ⇧**: `Z`/`X`/`C`/`V` nudge ±1 frame; `⇧Z`/`⇧X`/`⇧C`/`⇧V`
  nudge ±10 frames.
- **Play controls**: `Space`/`Ctrl+Space` play/pause (seek to subtitle start);
  `Ctrl+Shift+Space` (`playHere`) plays/pauses at the current playhead without
  seeking.
- **Command palette** (`⌘K`/`Ctrl+K`): searchable list of every action, each
  showing its key shortcut.
- **Empty start / resume prompt**: the editor boots empty (no dummy data). If a
  previous session is persisted, a dismissible banner (centred, 50% width,
  warning-styled) below the header asks whether to load the last session
  (naming the video file used). Loading a video records its filename
  (`videoName`) for that banner.
- **Quicksheet sidebar**: collapsible shortcut panel floats to the right of the
  editor column (`left: calc(50% + 622px)`), shown only on wide screens (≥1300px);
  collapsed via `✕` or the `⌨ Shortcuts` tab. Collapse state persists. The sheet's
  top edge is kept level with the main subtitle display top.
- **Load SRT / Load video** buttons + drag-and-drop. Download SRT exports the
  current subs. When a file is present the buttons read **Replace SRT…/Replace
  video…**; the full video filename is shown with the "Last selected video: "
  prefix (no SRT name shown).
- **Empty list state**: when no subtitles are loaded the nav list shows an
  italic "No subtitles" placeholder.

## Architecture

- `shared/srt-engine.js` — auto-processing pipeline (parse, clean, visual-width
  two-line split, gap enforcement, continuation dashes). **Single source of
  truth shared with `srt-processor/`** — edit split logic here to affect both.
- `srt-manual-editor/editor-core.js` — model + ops (`moveBreak`, `setBreakAt`,
  `split` (+dashes), `mergeNext`, `mergePrevious`, `moveWordToPrevious`,
  `moveWordFromPrevious`, `moveWordToNext`, `moveWordFromNext` (dash-aware word
transfer), `nudge`, `setBoundaryToCurrent`, `remove`, `setText`, `undo`/`redo`,
  `playPause`, `playHere`, video sync, frame-step (`frameStep`, `setFrameMs`),
  audio buffer, history persistence, `videoName`/`setVideoName`/
  `persistedVideoName`, `srtText`).
- `srt-manual-editor/waveform.js` — decodes a video's audio to an `AudioBuffer`
  (`Waveform.decode`, with read-progress callback) and draws a zoomed window
  with subtitle-span markers (`Waveform.draw`). Peaks are computed per render,
  no large caches.
- `srt-manual-editor/editor-shared.js` — file/video/drop/download/toast/keymap
  wiring (plain-key handler skips ⌘/Ctrl/Alt combos), `renderLegend` (grouped
  quicksheet), `bindLegendToggle` (collapsible sidebar, persisted),
  `makeFloating` (drag/move/resize, persisted rect).
- `srt-manual-editor/app.js` — UI (list + word editor + palette), toolbar
  labels (`updateToolbarLabels`: Load/Replace + video name), `alignLegend`
  (quicksheet aligned to the editor top), `renderList` (incl. empty state).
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
| `Space` / `Ctrl+Space` | Play / pause video (seek to sub start) |
| `Ctrl+Shift+Space` | Play / pause at current playhead (no seek) |
| `⌘Z` / `⌘⇧Z` or `⌘Y` | Undo / redo |
| `⌘K` (or `Ctrl+K`) | Command palette |
| `[` / `]` `{` / `}` | Nudge start / end ±100 ms |
| `Z` / `X` | Nudge start ±1 frame (frame-accurate) |
| `C` / `V` | Nudge end ±1 frame (frame-accurate) |
| `⇧Z` / `⇧X` / `⇧C` / `⇧V` | Nudge ±10 frames |
| `I` / `O` | Set start / end to current video time |
| `P` | Move first word of current → previous subtitle |
| `Å` | Move last word of previous → current subtitle |
| `Ø` | Move first word of next → current subtitle |
| `Æ` | Move last word of current → next subtitle |
| `F` | Frame-rate picker (sets the 1-frame step) |
| `D` / `Delete` | Remove subtitle |

## Testing

`npm test` (jsdom) loads `srt-manual-editor` and `srt-processor`, asserts the
pages boot, the editor starts empty (no dummy data), sample SRT + word chips
render, load buttons open file pickers, split/merge/undo/redo round-trip, edit
mode works, video seeks on selection, history push + restore works, split
dashes are added only on mid-sentence continuations, and word moves across
subtitle boundaries preserve dashes without doubling. Uses `getTextWidth` stub
(visual width) + media/localStorage shims.

## Next steps (open questions / backlog)

- [ ] **Confirm layout & interaction feel** in a real browser (list + big
      editor; floating video top-left may overlap on small screens — consider a
      dock/close toggle). Browser-test the quicksheet float/collapse, the
      drag-resize + move + play of the floating video, and the resume banner.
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
  the suite home.