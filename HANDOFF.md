# HANDOFF — SRT Manual Editor

**Status:** v1 (List + Focus) merged with v5 (command palette) is now the single
editor at `srt-manual-editor/index.html`. Prototype folders `v1`–`v5` were
removed. The tool runs the shared `srt-processor` pipeline first, then lets you
edit the result by hand.

> Note (from previous session): "Alt mulig midlertidig" — treat this as the
> current/temporary layout; expect further direction.

## What was implemented this round

- **Single editor** replacing the 5 prototypes. Landing page
  `srt-manual-editor/index.html` now *is* the tool.
- **Command palette** from v5: `⌘K` opens a searchable list of every action.
- **Floating video**, small and top-left, out of the way (`#floatVideo`,
  `position: fixed; top/left: 14px`). Shows the active caption over the frame.
- **Word-selectable split**: the subtitle is shown as clickable word chips
  (`Lato`). Clicking a word sets the break point after it; `← / →` still moves
  the break word-by-word.
- **`/` removed** as a breakpoint key (was v3-only; now `← / →` and word clicks).
- **Text-first layout**: big `Lato` editor, minimal timing display
  (timecode shown small/muted; subtitle list shows text only, no timecode).
- Dummy data auto-loads on open (`SrtShell.seedDummy`), so the editor is
  populated without needing to load a file.

## Architecture (single source of truth)

- `shared/srt-engine.js` — the auto-processing pipeline (parse, clean,
  visual-width two-line split, gaps, continuation dashes). **Also used by
  `srt-processor/`** — edit split logic here to affect both tools.
- `srt-manual-editor/editor-core.js` — subtitle model + operations
  (`moveBreak`, `setBreakAt`, `split`, `mergeNext`, `nudge`, `remove`,
  `playPause`, video sync, `srtText`).
- `srt-manual-editor/editor-shared.js` — file/video/drop/download/toast/keymap
  wiring + `seedDummy`.
- `srt-manual-editor/app.js` — the current UI (list + word editor + palette).
- `srt-manual-editor/editor.css` — styles, incl. `.me-float-video`,
  `.me-word`, `.me-editor`.

## Current keyboard map

| Key | Action |
|-----|--------|
| `← / →` | Move breakpoint word-by-word |
| click word | Set breakpoint after that word |
| `Enter` / `S` | Split subtitle into two at the breakpoint |
| `M` | Merge with next subtitle |
| `↑ / ↓` or `j / k` | Navigate subtitles |
| `Space` | Play / pause video |
| `⌘K` (or `Ctrl+K`) | Command palette |
| `[` / `]` `{` / `}` | Nudge start / end ±100 ms |
| `Delete` | Remove subtitle |

## Next steps (open questions / backlog)

- [ ] **Confirm layout & interaction feel.** The `me-main` split (240px list +
      big editor) may need tuning once seen in a browser.
- [ ] **Video placement.** Floating top-left was requested; if it overlaps the
      editor on small screens, decide a responsive rule (e.g. dock/close toggle).
- [ ] **Typing / text editing.** Currently words are edited only via
      breakpoint/move/merge/split. Add in-place word/text editing (click a word
      to retype it) if wanted.
- [ ] **Fine timing edit UI.** Nudging exists but is keyboard-only; consider
      small on-canvas start/end handles on a timeline if re-timing becomes a
      focus.
- [ ] **Persist edited SRT** on load so reopening keeps manual fixes.
- [ ] **Undo/redo** stack — strongly recommended before real use.
- [ ] **Review panel** (from removed v4): reintroduce a report/review list of
      flagged subtitles (too short, duplicate, apostrophe, long lines) to jump
      to — integrate with the current single-editor UI.
- [ ] **Export naming**: baseName is the loaded filename; confirm download
      naming convention.
- [ ] Add the tool to home page already done (`index.html`).
- [ ] Browser-test: dummy data renders, palette opens, word chips clickable,
      floating video stays in corner, download outputs valid SRT.