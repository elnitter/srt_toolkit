# HANDOFF — SRT Manual Editor

**Status:** The manual editor (`srt-manual-editor/index.html`) is the single,
keyboard-driven tool for fixing/merging/splitting SRT subtitles after the shared
`SrtEngine` auto-processing pipeline. It is the sole editor (the v1–v5 prototype
folders were removed).

**⚠ Open item before anything else:** the main editing screen's auto-fit font
size is flagged **needs review** — see the first backlog item. It works, but
the sizing model is not what the user wants. Do not build on it until that is
settled. (This is the `.me-editor` two-line display only — unrelated to the
**Caption font size** / **Caption alignment** fields, which size the
burned-in-subtitle preview over the floating video and are not flagged.)

## Recent changes (this round)

0. **The editor can be pointed at a file: `?json=<url>&name=<base>`** (or
   `?srt=<url>`). `SrtShell.openFromQuery()` fetches it on boot and loads it
   like a picked file; the "load last session" banner stays hidden when it
   fires, because the page was opened to work on *that* file. A failed fetch is
   a toast, never a blank page. It needs the page served over **http** — on a
   `file://` URL the browser refuses to fetch anything — which is what the
   Whisper Transcriber app now does: it serves this suite on
   `http://127.0.0.1:8781` and opens the editor with a finished transcript's
   `_transcript.json` already loaded, so a subtitle fix no longer starts with
   hunting for the file in a picker. Note that a `file://` visit and a
   `127.0.0.1` visit are **different origins**, so they do not share the
   localStorage session.
   `?media=<url>&mediaName=<name>` loads the audio or video the same way, so
   the page opens ready to play with a waveform. It is fetched **whole, as a
   Blob** — an object URL seeks instantly and the waveform is decoded from the
   same read, which is what avoids needing HTTP range requests from whatever is
   serving it. It comes second and cannot take the subtitles down with it: a
   media failure is a toast saying the subtitles loaded but the audio did not.
   Audio-only is a normal case (the transcriber hands over the interview's
   mp3) — the preview frame stays black, everything else works.
   The loaders behind the pickers collapsed into two entry points:
   `loadSubtitleText(text, base, isJson)` and `loadMedia(blob, name)`, each
   shared by the file input, the drop handler and the URL.

1. **The quicksheet lost its "Shortcuts" title bar.** The sheet holds the
   Options section as well as the key list, so a header naming only one of them
   labelled the wrong thing. `.me-legend-head` is gone; `#legendClose` (`✕`) is
   now absolutely positioned in the panel's top-right corner and still
   collapses the sheet.
2. **Subtitle length became an action, not an option.** It was a 5-stop slider
   parked in the quicksheet Options, which read as a preference — but it only
   ever takes effect at import time, so touching it with a JSON loaded means
   re-chunking from scratch and discarding every manual edit. It is now a
   **toolbar button** (`#densityBtn`, `⇋ Subtitle length: <stop>`) opening a
   **picker** (`#denOverlay` → `#denList`), built on the same dialog shell as the
   frame-rate picker (`F`). **Choosing a row is the commit** — there is no second
   confirm dialog; the warning ("rebuilds all N subtitles, manual changes and
   undo history lost") sits in the picker's footer, stated before the pick rather
   than after it. With no re-chunkable transcript in memory the footer instead
   reads "applies to the next JSON import" and the pick is simply saved.
   Also on `L` and in the command palette. The stop names got shorter
   (`Shortest / Short / Standard / Long / Longest`) so they fit the button, with
   the old wording moved to a per-stop `note` shown in the picker.
3. **The floating video became a real preview of the burned-in subtitle.** Three
   things changed together; see the feature note for the numbers and why they
   are what they are. The frame **locks to the loaded file's own aspect ratio**
   (`SrtShell.lockAspect`, fired from the video's `loadedmetadata`), so a 9:16
   clip gets a tall window instead of black bars in a landscape box. The caption
   is **sized as a share of the frame height** (`4.444cqh`) rather than in page
   pixels, and is drawn on the **cue's own two lines** instead of one string that
   re-wrapped to the window width. **Native controls are gone** — the control bar
   sat exactly where the subtitle is, and it was never clickable anyway (the
   whole surface is a drag handle).
   The white `.me-screen` frame is unchanged and is still where you edit; the
   floater is the second, faithful view. That was a deliberate choice over
   merging the two.
4. **`1` / `2` force one / two lines** — the manual override of the width budget
   in both directions. See the feature note; the only shared-engine change is a
   `force` flag on `splitTextIntoTwoLines` that skips its "already fits on one
   line" early return.
5. **A cue built from JSON is cut off 1.5 s after its last spoken word**
   (`DEFAULTS.tailMaxS` + `lastSpokenEnd` in `builder-core.js`). Cues timed
   straight off their words already ended there, so nothing moves for them; what
   changes is the cases where the end came from the transcript *segment* instead
   — unreliable word timings and words with no `end` — which used to leave the
   subtitle sitting over seconds of silence. Applies to the standalone builder
   too, since it is the same code path.
6. **`whisper-srt-builder/` moved to `lib/whisper-srt-builder/`.** Every other
   top-level folder here is a page you can open and a card on the home page;
   that one is a library plus a CLI, so sitting in the same namespace made it
   read as a tool nobody could find the entry point for. `lib/` is now where
   non-page packages go — see `lib/README.md` for why they don't belong in
   `shared/` (which is specifically browser globals, none of it runnable).
   Nothing about the code changed. What moved with it: the two `<script src>`
   paths in `srt-manual-editor/index.html`, `cli.js`'s `JSROOT` (now two levels
   up, not one), and **`whisper_transcriber/app.py`**, which invokes the CLI by
   absolute path and is in a separate repo — see the note at the end.
7. **The Options panel's font-size `<select>` was replaced with a caption
   font-size field + alignment `<select>`, and now targets the floating
   video's caption, not the main editing screen.** The old control (Default /
   Small / Smaller / Smallest) only ever scaled `.me-editor`'s two-line
   display — it never touched the burned-in-subtitle preview over the video,
   which was hard-coded to `4.444cqh`, centered. The new **Caption font size**
   and **Caption alignment** (`--me-cap-align`) style `.me-float-caption`
   directly, and both persist to localStorage. They default per the loaded
   video's own shape — read off `videoWidth/videoHeight` in the same
   `loadedmetadata` handler that calls `lockAspect`. `app.js`'s
   `setCaptionOrientation()` only resets the fields when the orientation
   actually *changes* (tracked in `srt-manual-editor-cap-orient`), so
   reloading or resizing the same clip never clobbers a manual tweak.
   The main-editor auto-fit sizing (`--me-font-px`, the reference-line
   measurement described below) is unchanged and still runs unconditionally —
   only the small/smaller/smallest *scale* on top of it (`--me-fs-scale`,
   `.me-fs-small/smaller/smallest`) was removed along with the `<select>` that
   drove it. That does not resolve the "needs review" backlog item below; it
   just removes the option that no longer has a home in the Options panel.
   (The field's unit and defaults changed again immediately after — see item 8.)
8. **Caption font size is entered in px, not %, and the 9:16 default is
   larger.** The field now reads/writes **px against the engine's own
   1080-tall reference frame** — the same reference `SrtEngine.SPLIT_FONT`
   (48px) is already measured against — rather than a raw `cqh` percentage;
   `app.js` converts it (`cqh = px / 1080 * 100`) before writing
   `--me-cap-fs`, so the preview still scales correctly when the floating
   video is resized (the `cqh` mechanism from item 7 is unchanged, only the
   field's unit is). Defaults: **48px / center on 16:9** (`48/1080 = 4.444%`,
   numerically identical to the old default) and **80px / left on 9:16**
   (up from the 6% — 64.8px — in item 7). The localStorage key changed from
   `srt-manual-editor-cap-font-size` to `srt-manual-editor-cap-font-px` so an
   old stored percentage is never misread as a pixel value.
9. **Captions get a 10% left margin, not 2%.** `.me-float-caption`'s `left`
   inset moved from `2%` to `10%` (the `right` inset is still `2%`) so
   left-aligned text — the 9:16 default from item 7 — isn't flush against the
   frame edge. Applies to every orientation and alignment, not just portrait.
   (Started at 5%, bumped to 10% right after.)
10. **Subtitle length moved back into the Options panel, and now hides itself
    when there is nothing to rebuild.** Supersedes the toolbar placement from
    item 2 above — `#densityBtn` / `#densityBtnVal` are unchanged, but they now
    live in `#densityOptRow` at the bottom of the Options section (after
    Continuation dashes), instead of the toolbar. `syncDensityUI()` — called
    from `renderList()`, so it runs after every load and edit — toggles
    `.hidden` on that row from `SrtEditor.canRebuildJSON()`: an SRT load or a
    restored session (`state.jsonData` is `null` either way) hides the row
    outright, rather than showing a button whose picker just says "nothing to
    rebuild." The `L` key and the command-palette entry still open the picker
    regardless of the row's visibility, so a stop can still be pre-set before a
    JSON import — the picker's own "applies to the next JSON import" footer
    (item 2) still covers that case.
11. **9:16-only 3/4-line caption PREVIEW (keys `3` / `4`), deliberately
    preview-only.** The subtitle model is `line1`/`line2` everywhere in this
    tool — editing, undo, project files, and the downloaded `.srt` (via
    `SrtEditor.srtText()`) all read those two fields directly, and none of
    that changed. `3` / `4` set (or replace) the ACTIVE subtitle's line count
    in a **`WeakMap` keyed by the sub object itself**, gated to when a 9:16
    clip is loaded (`capOrient === 'portrait'`, from item 7/8's orientation
    tracking) — a landscape clip toasts and no-ops. `reflowLines()` (app.js,
    new — not `SrtEngine`) then re-splits `[...line1, ...line2]`'s flat word
    list into up to `n` lines for the **floating-video caption only**: each of
    the `n-1` breaks independently targets its own even share of the total
    character length and snaps to the nearest word boundary (a single
    running-greedy threshold, tried first, let one long word blow past
    several thresholds at once and under-fill the line count — see the
    algorithm's own comment). `2` (the real "force two lines" action) also
    clears the override, and a `▤ N-line preview` badge next to the retiming
    badge (`#vlineBadge`, same `.me-retime` pill, click to clear) makes clear
    you're looking at a reflow, not the editable break.
    **Keying by the sub object, not `s.id`** (item 10's note about `id` being
    a renumbered position, not an identity, applies here too) means the
    override rides along for free through any operation that mutates a sub
    in place (word push, force 1/2 lines, break move, JSON retiming) and is
    silently dropped — reverting to the normal 2-line preview — whenever a
    sub is replaced by a new object (split, merge) or `state.subs` is rebuilt
    wholesale (undo/redo: `editor-core.js`'s `restore()` swaps in a fresh
    `snapshot()` copy of every sub, even ones the edit didn't touch — so
    undoing/redoing ANYTHING drops every override in the file, not just the
    touched cue). That is accepted, not a bug to fix: content whose shape
    changed is worth re-deciding, and it is what keeps this feature from ever
    touching `editor-core.js`.
    **This does not solve "ship a real 3/4-line 9:16 `.srt`"** — that was
    proposal B/C in the design discussion (reflow at download time, or
    persist the override durably); this is deliberately proposal A, the
    lowest-risk one, chosen to validate the idea before spending the
    `editor-core.js`/download-path work that a real export would need.

## Earlier rounds

1. **Subtitle-length slider (JSON import only)** — 5 stops in the quicksheet
   Options section deciding how much text goes into one subtitle when a
   transcript JSON is chunked. See the feature note below. Changing it while a
   JSON is loaded re-chunks from scratch and therefore **warns first** — a
   confirm dialog spelling out that every manual edit and the undo history go
   away. The top stop is sized from a user-supplied sample line (~2940px, about
   1.6× `MAX_LINE_PX` per line) and is the one case where a subtitle is wider
   than two standard lines — which is why `splitTextIntoTwoLines` grew a
   `maxLinePx` parameter.
2. **Continuation-dash checkbox** — turns the `– … –` pair off across the whole
   pipeline, and re-derives the dashes in the loaded list when toggled.
3. **Words move by clicking, in both directions.** In the main display a click
   pushes a run OUT — line 1 → previous subtitle, line 2 → next. In the grey
   prev/next preview cards above and below the screen a click pulls a run IN.
   Hovering highlights the whole run first. Clicking no longer sets the line
   break (`← / →` still does). See the feature notes.
4. **Subtitle display restyled** — the `.me-screen` frame is now white with a
   2px black border and black text (was a dark "video screen" look).
5. **Line balance fixed.** `splitTextIntoTwoLines` ranked grammatical break
   points *above* balance, so any comma/conjunction won outright no matter how
   lopsided the result — JSON loads produced `"Det er sant,"` / `"og derfor må
   vi gjøre noe helt annet med dette her nå"` (257px vs 1129px), and nothing
   checked that a line fit the budget at all (some came out at 1330px, well over
   the 900px `MAX_LINE_PX`). Balance now leads and grammar is a bounded bonus.
   The same bug existed one level up in `splitIntoChunks`, where an early comma
   left a three-word subtitle before a full one. Measured end-to-end on a JSON
   build: average line imbalance 86px → 71px, worst 872px → 156px, over-budget
   lines 1 → 0.
6. **Combined SRT/JSON picker** — one button and one file input for both.
7. **Video-subtitle display frame** (`.me-screen`) sized from a reference line.
8. **Frame-grid snapping on load** — off-grid timecodes like `00:01:09,032`
   used to survive until a cue was hand-edited. See the frame-grid feature note.

A behaviour change worth knowing: word moves and JSON-mode splits now enforce
the minimum gap, so cues no longer come out exactly touching. Two test
expectations moved with it (3400 → 3320, 2000 → 1920).

## Features (current)

- **Auto-process first**: runs the srt-processor pipeline via
  `shared/srt-engine.js`, then lets you hand-edit the result.
- **Word chips**: the subtitle is shown as clickable Lato word chips. Clicking
  one **moves a run out of the subtitle** in the direction of the line it sits
  on — a word on **line 1** takes itself and everything *before* it back to the
  previous subtitle (`pushToPrevious`), a word on **line 2** takes itself and
  everything *after* it on to the next (`pushToNext`). Clicking no longer sets
  the line break; `← / →` still moves it word-by-word (`moveBreak`), and
  `setBreakAt` is still the API behind it.
- **JSON retiming on/off** (`T`, `toggleRetiming`, persisted as
  `srt-manual-editor-retime`, default on): whether the JSON's word timings drive
  a subtitle's span. Off, a split falls back to the SRT-mode cut — the span
  divided in proportion to the text — and word moves/pushes/pulls leave both
  spans exactly as they were. Gated in two places, so everything downstream
  follows: `retimeSubtitle` returns early, and `split`'s `useTiming` is false.
  The state shows as a **badge in the editor header** (`#retimeBadge`), which is
  also the toggle — clicking it is the same as pressing `T`. Both states are
  spelled out ("JSON retiming ON" / "OFF") rather than shown as a lit dot, since
  which way round is "on" isn't guessable and getting it wrong silently changes
  every split. The badge only appears for JSON imports: SRT word tokens carry no
  timing, so there is nothing there for the toggle to switch off.
- **Force one / two lines** (`1` → `forceOneLine`, `2` → `forceTwoLines`): the
  manual override of the width budget, in both directions. Everything automatic
  in the editor respects `MAX_LINE_PX`, so `1` is the only way to keep a long cue
  on a single line, and `2` the only way to break a cue that fits on one.
  `2` puts the break where the engine's balance + grammar ranking wants it — the
  same ranking `R` uses; the only difference is that
  `splitTextIntoTwoLines`'s "it already fits on one line" early return is
  skipped (`force`, threaded through `splitTokensLines`). **`2` leaves an
  existing two-line break alone** — moving one is `R`'s job, not this one — and
  `1` on a one-line cue does nothing. Both no-ops skip `commit`/`pushHistory`
  so an idle press doesn't fill the undo stack and browser history.
  Neither sticks against later automatic wrapping: an edit, split, merge or word
  move goes through `setLines` and re-wraps normally.
- **9:16 3/4-line caption preview** (`3` / `4`, app.js only — not
  `SrtEditor`): unlike everything else on this list, this does **not** touch
  `line1`/`line2`. It only reflows the floating-video caption for a currently
  loaded 9:16 clip, into up to 3 or 4 lines instead of 2, so you can eyeball
  how a cue would read with shorter lines. The real break, the editing
  screen, undo, project files, and the downloaded `.srt` are all unaffected —
  see round 11 in "Recent changes" for the full design and why (proposal A of
  three options, chosen deliberately as the lowest-risk one). No-ops with a
  toast on a landscape (or no) video. A `▤ N-line preview` badge next to the
  retiming badge shows it's active; `2`, or clicking the badge, clears it.
- **Re-apply the line break** (`R`, `rebalanceLines`): runs the engine's
  `splitTextIntoTwoLines` over the subtitle as it now stands and puts the break
  where the balance + grammar ranking wants it. Word moves, pushes, pulls and
  `← / →` all leave the break wherever the last wrap put it, so this is the way
  back to the automatic split without retyping the cue. It is a no-op when the
  break is already there — deliberately skipping `commit`/`pushHistory` so an
  idle press doesn't fill the undo stack and browser history.
- **Split** (`Enter`/`S`): splits into two subtitles. **Both halves get the
  engine's two-line split immediately** (the same logic `R` applies), so a half
  still too wide for one line comes out wrapped rather than left over-wide for
  the user to fix by hand. SRT mode uses proportional
  timing; JSON mode retimes both halves from the JSON word timing of the words
  around the break. Adds continuation dashes `– … –` across the break when it's
  a mid-sentence continuation (matches srt-processor: dash when second part
  starts lowercase/digit or first part ends in comma/ellipsis; **no dash** when
  the first part ends a sentence `.?!:` or is already dashed).
- **Merge** (`M`): merges with the next subtitle, keeping the combined span.
  Continuation dashes at the seam are stripped so no doubled/orphaned `–` remain.
   **Merge with previous** (`N`): merges with the previous subtitle.
- **No overlap / frame grid**: subtitles never overlap — a ≥60ms gap
  (rounded to 80ms @ 25fps) is always kept between neighbours. When a
  timing edit would collide, the prev/next subtitle's boundary is shifted along.

  All timing is snapped UP to the frame grid (40ms @ 25fps, adjustable via `F`),
  **including on load** — `loadSRT`/`loadJSON` run `snapAllToFrameGrid`, so a
  source file's off-grid codes (`00:01:09,032`) never survive into the editor or
  the export. Changing the frame rate re-snaps everything onto the new grid.
  JSON word timings are snapped too (`retimeSubtitle`): word moves and splits
  derive spans from arbitrary-millisecond word data, so they are put back on the
  grid and separated by the minimum gap (`separateAdjacent`, which takes the gap
  out of the EARLIER cue's end — unlike `resolveNeighbors`, which treats the
  edited cue as authoritative and shifts its neighbours).
- **Edit mode** (`E`): in-place textarea; `Enter` saves (re-splits by visual
  width), `Esc` cancels. Navigating away auto-exits edit mode. The subtitle's
  span is kept; in JSON mode unchanged words keep their word timing, and the
  cue's span is pinned onto whatever the first/last words end up being
  (`syncSpanToWords`) — so editing the first word can't hand a later split or
  word move a different start than the one on screen.
- **Manual timing is written back onto the word data** (`syncSpanToWords` /
  `syncSpanRange`): a hand-adjusted span has to reach the JSON word timings, or
  it only lives on the cue and the next operation that derives a span from the
  words (split, word move, text edit) silently restores the original transcript
  timing. So after `nudge` and `setBoundaryToCurrent` the first word is made to
  start when the cue starts and the last to end when it ends, across the whole
  range the edit touched (a gap fix can move a neighbour's boundary too).
  **Tokens are replaced, never mutated** — undo snapshots copy the line arrays
  but *share* the token objects, so mutating one in place would rewrite the
  history along with the present. No-ops in SRT mode, where there is no word
  timing to write to.
- **Undo/redo**: multi-step `⌘Z` undo / `⌘⇧Z` or `⌘Y` redo. (Plain-key handler
  ignores ⌘/Ctrl/Alt combos so `⌘Z` reaches undo, not the `Z` nudge.)
- **Autosave + browser-history state**: every committed edit saves the whole
  session to `localStorage` (`srt-manual-editor-state`, restored by
  `restorePersisted` via the resume banner) and adds a `history.pushState`
  entry, so Back/Forward steps through edits.
  **The two are deliberately independent** (`saveLocal` runs first, `pushState`
  after, each with its own `try`). They used to share one `try`: browsers
  rate-limit history writes — Safari throws after ~100 calls in 30 s — so on a
  long session pushState began throwing, the shared `catch` swallowed it, and
  **every edit from that point on went unsaved, silently**. That is what made
  "Load last session" restore a stale state. Keep the save first and separately
  guarded. A rolling budget (`HISTORY_BUDGET` per `HISTORY_WINDOW_MS`) now also
  skips the pushState before the browser can reject it, so Back/Forward loses
  granularity on a very long session but the saved state never does.
  A failed save (quota, private mode) toasts once and shows `⚠ not saved` in the
  toolbar rather than failing quietly; a good save shows `saved HH:MM:SS`
  (`onSaved` → `renderSavedAt`, `editor.lastSavedAt`).
- **Floating video preview**: fixed top-left; drag the `↘` corner to resize, drag
  elsewhere to move. Auto-skips to the active subtitle's start on selection
  change. **Size + position persist** to localStorage across sessions.
  It is a **preview of the burned-in subtitle**, not just a monitor, which is
  what fixes the three numbers below:
  - **The frame takes the file's aspect ratio.** `loadedmetadata` reads
    `videoWidth/videoHeight` and calls `SrtShell.lockAspect('floatVideo', r)`;
    from then on a resize drags the **width** and the height follows, so the
    frame is never letterboxed and a vertical clip gets a tall window. The
    corner still tracks the cursor diagonally (the drag takes whichever axis
    moved further). A portrait ratio adds `.me-portrait`. The height is capped at
    `innerHeight - 40` and the width re-derived, so a 9:16 file replacing a 16:9
    one can't push the frame off screen. `<video>` is `object-fit: cover` — the
    frame already matches the file, and `contain` would quietly bring the black
    bars back on a rounding mismatch. In jsdom (and before first layout)
    `offsetWidth` is 0, so `currentWidth()` falls back to the inline width and
    then to the stylesheet's.
  - **The caption is sized as a share of the frame height, not in page pixels.**
    `container-type: size` on `.me-float-video` plus `font-size: var(--me-cap-fs)`
    on the caption, a `cqh` value `app.js` computes from the **Caption font
    size** field in the Options panel — entered in **px against the engine's
    1080-tall reference frame** (`cqh = px / 1080 * 100`) — and
    `--me-cap-align` for **Caption alignment**. The 16:9 default is **48px**
    (`48/1080 = 4.444%`), the engine's own model read as a proportion: a 48px
    Lato line (`SPLIT_FONT`) on a 1080-high frame — so at that default the
    subtitle occupies the same share of the picture at any window size, and
    the engine's 900px `MAX_LINE_PX` is 46.9% of the frame width. **If
    `SPLIT_FONT` or the assumed 1080 reference frame ever changes, the 16:9
    default has to move with it** — nothing derives it at runtime. The 9:16
    default is **80px**, left-aligned. Both fields are user-editable and
    persist to localStorage (`srt-manual-editor-cap-font-px` /
    `-cap-align`); `setCaptionOrientation()` in `app.js` resets them to the
    shape's default only when the video's orientation actually changes.
  - **Vertical placement differs by orientation**: `bottom: 5%` for landscape,
    `25%` under `.me-portrait`, since 9:16 subtitles have to clear the chrome
    social players stack over the bottom of the frame. **Horizontal inset is
    `left: 10%; right: 2%`** — the wider left margin keeps left-aligned text
    (the 9:16 default) off the frame edge; it applies at every orientation.
  - **No native controls** (`videoEl.controls = false` in both load paths). The
    bar rendered over the bottom of the frame — where the subtitle is — and it
    was never usable anyway, since `pointer-events: none` on the video makes the
    whole surface a drag handle. Playback is keyboard-driven: `Space` /
    `Ctrl+Space` / `Ctrl+Shift+Space`, with the waveform for fine positioning.
  - The caption is rendered as the cue's **own two lines**
    (`renderPreviewCaption` in `app.js`, one `.me-float-line` per line), not as
    `subText`'s newline-joined string — HTML collapses that `\n`, so the old
    caption physically could not show a bad line break. It re-renders with every
    selection and break move.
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
- **Neighbour previews + word pull**: the previous subtitle sits in its own grey
  card **above** the screen frame, the next one **below**
  (`#prevSub`/`#nextSub`, `renderNeighbours` in `app.js`), each **74% of the
  frame's width** so the current subtitle stays the widest thing on the page.
  A preview is drawn on the cue's **own two lines**, centred, at a flat 20px, so
  it reads the way the subtitle will; the `#id` badge is absolutely positioned in
  the card's left gutter so it can't pull the lines off centre. Words are
  separated by **real spaces** and the chips carry no horizontal size
  (`padding: 0 2px; margin: 0 -2px`), so spacing is the font's own and the hover
  tint just bleeds a couple of pixels either side — per-chip padding for spacing
  is what made the gaps look uneven. Clicking a word pulls a whole run *into* the current
  subtitle: word *k* of the **previous** brings *k and everything after it*;
  word *k* of the **next** brings *everything up to and including k*
  (`pullFromPrevious`/`pullFromNext`) — the mirror of the main display's
  push-out clicks. The previews render continuation dashes too (they are real
  tokens), so indices include them; the ops strip them off the moved run and
  re-derive the boundary dash, and the run's timing drives `retimeSubtitle` +
  `separateAdjacent` in JSON mode exactly as the single-word moves do. Pulling
  *every* word out of a neighbour is refused with a toast pointing at `M`/`N` —
  that is a merge.
- **Run hover**: every word chip — main display and both previews — highlights
  as part of the *run a click would move*, not on its own (`bindRunHover` sets
  `.me-hot` across the range). `.me-word` therefore has **no plain `:hover`
  background**; adding one back would tint the hovered word differently from
  the rest of its own run.
- **Move words across subtitles** (both directions): `P` moves the first word
  of the current subtitle to the end of the previous; `Å` moves the last word
  of the previous into the current; `Ø` moves the first word of the next into
  the current; `Æ` moves the last word of the current to the start of the next.
  Continuation dashes (`… –` / `– …`) are preserved/re-derived, so no doubled
  or orphaned dashes. In JSON mode the affected subtitles' start/end are
  recomputed from the moved words' JSON timings; SRT mode keeps existing times.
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
  top edge is kept level with the main subtitle display top. It has **no title
  bar** — it carries options as well as shortcuts, so a "Shortcuts" header named
  the wrong thing; `✕` floats in the top-right corner instead. An **Options**
  section at the top holds, in order: the **Caption font size** field (px) and
  **Caption alignment** `<select>` — these style the burned-in-subtitle
  preview over the floating video, defaulting per the loaded clip's aspect
  ratio (see rounds 7–9 above) — the **continuation dashes** checkbox, and
  the **Subtitle length** row (`#densityOptRow`), which shows only when there
  is a JSON transcript in memory to rebuild from (round 10). All persist
  except subtitle length's visibility, which is re-derived on every render.
  The main two-line subtitle display (`.me-editor .me-line` + the in-place edit
  box) has no user-facing size control any more; it always auto-fits (the
  flagged sizing model — see backlog).
  Note the whole quicksheet — and therefore all three options — is hidden below
  1300px, same as before. **Subtitle length is deliberately NOT here** — it is a
  destructive action, so it lives on the toolbar (see below) where it is visible
  at every width.
- **Load SRT/JSON** (one combined picker — one button, one input) + **Load video** + drag-and-drop. The
  single subtitle picker takes `.srt` and `.json`, routed by extension (a `.txt`
  holding JSON is detected by its first character). A WhisperX /
  Premiere transcript `{ segments[].words[] }` builds the subtitles in JS from
  the JSON alone — no SRT needed. Words carry their JSON word timings, and
  word moves (`P/Å/Ø/Æ`) and splits retime the subtitles from those timings.
  JSON words with no `end` get `end = start + duration`. A built cue is cut off
  **1.5 s after its last spoken word** (`tailMaxS`, see the builder note), so it
  never hangs over the silence at the end of a transcript segment. No video is required
  for JSON timing (video is only needed for the waveform / frame-nudge / play
  UX). Download SRT exports the current subs. When a file is present the
  buttons read **Replace SRT…/Replace JSON…** (naming whichever format is loaded)
  and **Replace video…**; the full video
  filename is shown with the "Last selected video: " prefix (no SRT name shown).
- **Empty list state**: when no subtitles are loaded the nav list shows an
  italic "No subtitles" placeholder.
- **Export / import project** (`↓ Export project` → `<base>.project.json`,
  `projectJSON` / `loadProject` / `isProjectData`): the whole editor state in one
  file — every cue's span and exact line break, the per-word `{t,s,e}` JSON
  timings, the frame rate, the line budget, and the option state (density,
  dashes, retiming), plus the **source transcript** under `transcript` so the
  density slider can still re-chunk after the project is reopened. (That is the
  bulk of the file size; drop it if exports get unwieldy.)
  **Importing one applies no logic at all** — `loadProject` deliberately skips
  `processSRTText`, the builder, `ensureBoundaryDash`, `splitTokensLines` and
  `snapAllToFrameGrid`. An off-grid span, a lopsided line break or two touching
  cues come back exactly as saved. It is routed by the `format:
  "srt-manual-editor-project"` marker in `readJsonText`, so the one combined
  picker still takes SRT, transcript JSON and project JSON. Restored options are
  written back to localStorage and pushed onto the UI controls via the
  `onOptionsChanged` callback.
  **Caveat**: the *localStorage session* restore (resume banner) is a different
  path and still runs `snapAllToFrameGrid` by design, so a project holding
  off-grid spans would be snapped if reloaded that way rather than re-imported.
  In practice nothing moves, since `loadProject` restores the frame rate the
  spans were saved under.
- **Subtitle length (JSON import only)**: an **Options-panel row**
  (`#densityOptRow`, bottom of the Options section) naming the current stop
  (`#densityBtn` / `#densityBtnVal`), also on `L` and in the palette. The row
  itself only shows when `SrtEditor.canRebuildJSON()` is true — `syncDensityUI()`
  toggles `.hidden` on it from `renderList()`, so it tracks every load/edit —
  since a rebuild picker is meaningless with no transcript to rebuild from
  (round 10; before that it was a toolbar button, always visible — round 2).
  The button opens a **picker** (`#denOverlay`, list `#denList`, footer
  `#denMsg`) reusing the frame-rate dialog's shell. Five stops,
  `Shortest → Longest`, each row showing the stop name plus its `note`; the
  current one is `.me-active`.
  **This is an action, not a setting** — the stop only ever applies at import
  time, so picking one *is* the commit: with a re-chunkable transcript in memory
  it calls `setDensity` + `rebuildFromJSON` straight away, discarding every
  manual change and the undo history. That consequence is spelled out in the
  picker footer (`.me-den-warn`) **before** the pick, which is why there is no
  longer a second confirm dialog. With nothing to rebuild — an SRT is loaded, or
  the session came back from localStorage, which keeps the subtitles but not the
  source JSON — the row is hidden (see above), but the picker remains reachable
  via `L` / the palette, where the footer instead says the stop applies to the
  next JSON import, and the pick is only saved (`canRebuildNow()` in `app.js`
  decides which of the two it is, and is read *before* `setDensity` so the
  branch can't flip mid-pick).

  Each stop is a *total visual width budget* for one subtitle
  (`DENSITY_LEVELS` in `editor-core.js`, resolved by `levelAt`):
  700 / 1250 / 1800 / 1800 / ~2940 px.
  **Stop 3 (`Standard`) is the default and reproduces exactly what the importer
  did before the option existed.** 1800px is two lines of the engine's 900px
  `MAX_LINE_PX` — the standard two-line subtitle.

  Stops 4 and 5 go past it in two different ways:
  - **Packing across transcript segments.** The builder never chunks across a
    segment boundary, so on a JSON whose own segments are shorter than the
    budget the width alone can't fill a subtitle up. `mergeGapS` is the longest
    pause between two segments that may still be packed together (stop 4: 1.0 s,
    stop 5: 2.0 s; 0 = never, stops 1–3), and `mergeSpanPx` is how wide a merged
    cue may get. Stop 4 allows one subtitle's worth (1800px), so it only fuses
    short neighbours. Stop 5 allows a long run (`mergeSpanFactor` 6 × budget),
    which lets the chunker repack the whole run: three 1000px segments become
    two full subtitles instead of three short ones.
  - **A wider subtitle (stop 5 only).** Its budget is not a fixed number — it is
    the measured width of `LONGEST_SAMPLE`, the longest subtitle the user asked
    for ("Vold og seksuelle overgrep mot barn skjer oftere og nærmere / enn vi
    tror. …"). At 48px Lato that is ~2940px, i.e. **~1470px per line — about
    1.6× `MAX_LINE_PX`, and almost exactly the width of the on-screen display
    frame**, so a full stop-5 subtitle fills the frame edge to edge. The sample
    is measured at *call* time, not load time (Lato arrives asynchronously and a
    width measured with the fallback font is wrong), and is clamped up to 1800px
    so the top stop can never come out narrower than the default. In a jsdom test
    with the 10px/char stub the sample measures 1280px, so the clamp is what
    applies there.

  Because stop 5's subtitle is wider than two standard lines, it also raises the
  **line** budget (`lineMaxPx` = `max(MAX_LINE_PX, budget/2)`) and threads it
  through every later line split. Without that, `splitTextIntoTwoLines` would
  find no break where both lines fit and fall into its "nothing fits" fallback,
  which ranks only by narrowest-wide-line and drops the balance + grammar
  ranking — the srt-processor logic that should be deciding where the line
  turns. `state.lineMaxPx` is set on load (`loadJSON` → the stop's budget,
  `loadSRT` → always `MAX_LINE_PX`, so the stop never re-wraps a hand-made SRT)
  and is serialised (`lmx`) so a restored session re-wraps the same way.
  Note stop 5 deliberately emits lines wider than the 900px broadcast budget;
  `report.longLines` (>60 chars) will flag them.

  A consequence worth knowing: which stops actually differ depends on the JSON's
  segment structure, since that — not the budget — is often the binding
  constraint. On the test fixture the five stops give 12 → 7 → 7 → 6 → 5 (with
  the stub font, so stop 5 there is only the packing difference).
  The stop is applied at import and persists (`srt-manual-editor-density`).
- **Continuation dashes on/off**: a checkbox in the same Options section
  (`srt-manual-editor-dashes`, on by default) gating every place a `–` is added
  — the engine pipeline on load (`processSRTText`'s new `dashes` option),
  `applySplitDashes` on split, and `ensureBoundaryDash` after word moves and on
  JSON load. Stripping an existing boundary dash is *never* gated, only adding
  one, so the two directions can't fight. Toggling it re-derives the dashes
  across the loaded list immediately (`syncBoundaryDashes`) rather than waiting
  for a re-import, and that is **undoable** — which matters, because turning it
  off also removes a dash the source file itself carried at a cue boundary: a
  dialogue dash opening a cue is indistinguishable from a continuation dash to
  the model. `processSRTText` with `dashes: false` still *reports* the
  continuations, it just doesn't write the dashes into the text, so
  srt-processor's report is unaffected (it never passes the option, and the
  default is on).

## Architecture

- `shared/srt-engine.js` — auto-processing pipeline (parse, clean, visual-width
  two-line split, gap enforcement, continuation dashes). **Single source of
  truth shared with `srt-processor/`** — edit split logic here to affect both.
  `splitTextIntoTwoLines` balances the two lines first and treats a grammatical
  break as a *bonus* worth a limited number of pixels
  (`LINE_GRAMMAR_PX_PER_POINT`), and never returns a line wider than
  `MAX_LINE_PX`. Grammar must not outrank balance here — doing so is what
  produced one-long-one-short lines.
  `processSRTText` takes a `dashes` option (default true) that suppresses
  writing the `– … –` continuation pair while still reporting it; the editor
  passes the checkbox through, srt-processor doesn't pass it at all.
  `splitTextIntoTwoLines(text, maxLinePx, force)` and `processSRTText`'s
  `maxLinePx` option override the one-line budget (default `MAX_LINE_PX`).
  `force` skips the "text already fits on one line" early return so the editor's
  `2` can break a short cue; nothing else passes it, and the ranking after that
  point is untouched — when the whole text fits, every candidate break fits too,
  so balance + grammar still decide where the line turns. This exists for
  the editor's longest density stop — a subtitle wider than two standard lines
  must still be split by the balance + grammar ranking rather than the
  "nothing fits" fallback. `MAX_LINE_PX` itself is unchanged, so every caller
  that doesn't pass the option behaves exactly as before.
- `lib/whisper-srt-builder/builder-core.js` — `buildSubtitleSRT` (grammatical
  word-timed chunking). Now derives a word's `end = start + duration` when the
  JSON omits `end`, and returns `chunks` (word-timed, pre-wrap units) alongside
  the final SRT — the editor uses `chunks` to load word-timed subtitles.
  `alignChunk` caps every cue's end at **`tailMaxS` (1.5 s) after the last
  spoken word** (`DEFAULTS.tailMaxS`, overridable per call). The cap can only
  ever shorten a cue, so a chunk timed straight off its words — where the end
  already *is* the last word's end — is untouched. It bites where the end came
  from somewhere other than the words: the proportional fallback for unreliable
  timings, which spans the whole synthetic cue, and words carrying no `end`,
  which fall back to the segment end. Both otherwise leave the subtitle sitting
  over the trailing silence of a transcript segment. `lastSpokenEnd` is the
  **max** over the chunk's words, not the last word's end, so one word with a
  nonsense-early end can't pull the cap in and truncate a cue that was timed
  fine. Applies to the standalone builder as well as the editor's JSON import —
  it is the same code path.
  `splitIntoChunks` picks the fewest chunks, then aims each chunk at an *equal
  share* of the text still to place (so an early comma can't leave a three-word
  subtitle), with grammar weighted heavily (`CHUNK_GRAMMAR_PX_PER_POINT`) since
  a chunk boundary is a subtitle boundary. That bonus is measured in **pixels**,
  so it is scaled by `budget / CHUNK_GRAMMAR_REF_BUDGET_PX` — at the editor's
  widest density stop a fixed pixel bonus would carry proportionally less weight
  and the boundaries would drift off the sentence ends. The constant is tuned at
  the standard 1800px budget, which is the default stop, so that stop is
  unchanged.
  **Note:** this file and `shared/srt-engine.js` are both plain `<script>`s in
  the browser and share one global scope — top-level names must stay distinct
  between them, or the page dies with a redeclaration error and JSON loading
  silently stops working.
  `lib/whisper-srt-builder/browser.js` shims `global`/`module` so the CommonJS
  builder loads via `<script>`.
- `srt-manual-editor/editor-core.js` — model + ops (`moveBreak`, `setBreakAt`,
  `split` (+dashes), `mergeNext`, `mergePrevious`, `moveWordToPrevious`,
  `moveWordFromPrevious`, `moveWordToNext`, `moveWordFromNext` (dash-aware word
  transfer), `nudge`, `setBoundaryToCurrent`, `remove`, `setText`, `undo`/`redo`,
  `playPause`, `playHere`, video sync, frame-step (`frameStep`, `setFrameMs`),
  audio buffer, history persistence, `videoName`/`setVideoName`/
  `persistedVideoName`, `srtText`, `source` (`'srt'`|`'json'`), `loadJSON`,
  `density`/`setDensity`/`densityLabel`/`densityLevels`, `canRebuildJSON`,
  `rebuildFromJSON`, `dashes`/`setDashes`, `densityConfig`, `lineMaxPx`,
  `pullFromPrevious`/`pullFromNext`, `pushToPrevious`/`pushToNext`,
  `rebalanceLines`, `forceOneLine`/`forceTwoLines`,
  `retiming`/`setRetiming`/`toggleRetiming`,
  `projectJSON`/`loadProject`/`isProjectData`).
  `DENSITY_LEVELS` + `levelAt` + `groupSegments` live here: the level's
  `budgetPx/2` is handed to the builder as `maxLinePx`, and `groupSegments`
  builds the synthetic SRT cues the builder matches against (one per transcript
  segment, or several packed together at the top stop). `state.jsonData` holds
  the last imported transcript **in memory only** (never serialised — it would
  bloat localStorage), which is why `canRebuildJSON()` is false after a reload.
  Word tokens are plain strings (SRT mode) or `{t,s,e}` objects (JSON mode,
  seconds); `retimeSubtitle`/`timingOfTokens` recompute a subtitle's span from
  its word timing after `P/Å/Ø/Æ` moves and on split. `setText` keeps the span
  and carries timing onto unchanged words. Merges keep the combined span.
- `srt-manual-editor/waveform.js` — decodes a video's audio to an `AudioBuffer`
  (`Waveform.decode`, with read-progress callback) and draws a zoomed window
  with subtitle-span markers (`Waveform.draw`). Peaks are computed per render,
  no large caches.
- `srt-manual-editor/editor-shared.js` — file/video/drop/download/toast/keymap
  wiring (plain-key handler skips ⌘/Ctrl/Alt combos), `renderLegend` (grouped
  quicksheet), `bindLegendToggle` (collapsible sidebar, persisted),
  `makeFloating` (drag/move/resize, persisted rect) + `lockAspect` (ties a
  floater to the loaded video's width/height ratio). `loadMedia(blob, name)` is
  the single entry point for anything that plays — picked, dropped or fetched —
  and always works from a Blob, so playback and the waveform share one read. `loadSubtitleText(text, base,
  isJson)` is the single entry point for all three formats — a `.json` carrying
  the project marker goes to `SrtEditor.loadProject`, any other `.json` to
  `SrtEditor.loadJSON`,
  anything else is read as SRT text, and a `.txt` that actually holds JSON is
  caught by its first non-space character. The button, drag-and-drop
  (`readSubtitleFile`) and `openFromQuery` (`?json=`/`?srt=`, fetched) all
  share it.
  `saveFile` backs both downloads (`downloadId` → SRT, `projectId` → project).
- `srt-manual-editor/app.js` — UI (list + word editor + palette), toolbar
  labels (`updateToolbarLabels`: one Load/Replace button naming the loaded
  format, + video name), `alignLegend` (quicksheet aligned to the editor top),
  `renderList` (incl. empty state), and the display sizing
  (`applyFontSize`/`measureRefWidth`, see `.me-screen` above).
- `srt-manual-editor/editor.css` — styles incl. `.me-float-video`,
  `.me-word`, `.me-edit-box`, `.me-editor`, `.me-screen`, `.me-neighbour`,
  `.me-den-*` (the subtitle-length picker, built on the `.me-fr-*` dialog
  shell), and `.me-float-caption` / `.me-portrait` (the proportional subtitle
  preview — `.me-float-video` carries `container-type: size` so the caption can
  be sized in `cqh`).
  `--me-screen-w` is set on `.me-editor` (not `.me-screen`) so the neighbour
  previews inherit it and line up with the frame.
  `.me-screen` is the subtitle frame around the two lines: **white background,
  2px black border, black text** (`.me-editor .me-line`). Its content
  width (`--me-screen-w`) and the display font (`--me-font-px`) are **measured at
  runtime** by `app.js`, not hard-coded: the reference line
  `Alle barn i Norge har gjennom Barnekonvensjonen rett på beskytte1` is rendered
  as real word chips and the font is fitted so it fills the frame. Word
  chips carry fixed padding that does not scale with the font, so width is
  `a·fontSize + b` — two probes solve it. Re-fitted on resize and after
  `document.fonts.ready` (a size measured with the fallback font is wrong).
  The fit targets `REF_WIDTH_FACTOR` (0.95) of the available column width — at
  the full width the frame read slightly too wide. There is no user-facing
  scale on top of the fit any more (the old font-size `<select>` and
  `--me-fs-scale` were removed — see round 7 above).
  **The font size this produces is flagged needs review — see backlog.**
- `test/smoke.test.js` — jsdom smoke tests. Run with `npm test`.

## Current keyboard map

| Key | Action |
|-----|--------|
| `← / →` | Move breakpoint word-by-word |
| `R` | Re-apply the engine's two-line split to this subtitle |
| `1` / `2` | Force onto one line / two lines, whatever the length |
| `3` / `4` | 9:16 only: PREVIEW the floating caption reflowed onto 3 / 4 lines (not the real break — `2` or clicking the badge clears it) |
| `T` | JSON retiming on / off (splits + word moves) |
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
| `L` | Subtitle-length picker (rebuilds every subtitle from the JSON) |
| `D` / `Delete` | Remove subtitle |

## Testing

`npm test` (jsdom) loads `srt-manual-editor` and `srt-processor`, asserts the
pages boot, the editor starts empty (no dummy data), sample SRT + word chips
render, load buttons open file pickers, split/merge/undo/redo round-trip, edit
mode works, video seeks on selection, history push + restore works, split
dashes are added only on mid-sentence continuations, and word moves across
subtitle boundaries preserve dashes without doubling. A second pass loads a
WhisperX JSON through `loadJSON` and asserts the builder loads, word tokens
carry `{t,s,e}` timing (end derived from duration), word moves + split retime
from the JSON, and manual edits keep span + word timing for unchanged words.
A frame-grid pass asserts that no exported timecode is ever off the grid — after
an SRT load with off-grid codes, after a JSON load, after split/word moves, and
after a frame-rate change. Another pass asserts the two-line split keeps both
lines within `MAX_LINE_PX`
and similar in length, while still preferring a grammatical break when it costs
little balance. A density pass asserts the subtitle count never rises as the
stop moves toward "longer", that the two ends differ in both count and longest
subtitle, that only stop 5 merges two short adjacent segments, and that the
toolbar button + picker behave (the button names the current stop and follows a
change; opening the picker marks the current row, warns that the manual changes
are lost, and rebuilds nothing; cancel touches nothing; clicking a row rebuilds
and persists), while an SRT load leaves nothing to re-chunk so the footer says
"next JSON import" instead of warning and the pick changes no subtitles. It also asserts the top stop is never narrower than the
default and that it widens the line budget to half its subtitle budget, and the
line-balance pass asserts a caller-supplied `maxLinePx` really replaces
`MAX_LINE_PX` in both directions. Three passes cover the click-to-move model: the
neighbour pulls, the main-display pushes (line 1 → previous, line 2 → next), the
run each click moves, the hover highlight on both, undo, the refusal to empty a
subtitle or a neighbour, the ends of the list, the empty prev/next states, dash
re-derivation, and (in JSON mode) that a pull retimes both cues from the moved
words and keeps them on the frame grid. An `R` pass drags the break point off
the balanced split and asserts the key restores it, that both lines come back
inside `MAX_LINE_PX`, that a split wraps both halves the same way, that it
undoes, and that a second press writes nothing to the history. A `T` pass uses
deliberately lopsided word timing so the two split modes land far apart, and
asserts the cut follows the word boundary with retiming on and the text
proportion with it off (still on the frame grid), that a word move then leaves
both spans untouched, and that the badge spells out the state, toggles on click,
and hides for an SRT load. A project pass round-trips an edited session through
`projectJSON` → `loadProject` (text, breaks, spans, options, source, the source
transcript and the per-word timings) and then loads a hand-built project holding
an off-grid span, a lopsided break, two touching cues and a dash-worthy boundary,
asserting the pipeline left every one of them alone.
An autosave pass asserts every committed edit reaches localStorage, that edits
keep saving after `history.pushState` starts throwing (the rate-limit
regression), and that a failing `localStorage.setItem` warns and shows
`⚠ not saved` instead of being swallowed.
A write-back pass nudges a cue's start, asserts the first word's timing followed
it, edits the text (including that first word) and asserts the span held, then
runs a retiming operation and asserts it kept the hand-set start rather than the
transcript's — plus that undo restores both span and word timing (the
replace-don't-mutate rule) and that SRT tokens stay plain strings.
A tail-cap pass builds from a transcript whose segment is declared to run six
seconds past its last word (with a hole between words wide enough to trigger the
proportional fallback) and asserts the cue ends within 1.5 s of the last word
rather than at the segment end, that it does not end before the last word
finishes, that a well-timed cue is left exactly on its last word, and that the
tail is a named default rather than a number buried in `alignChunk`. The
assertions allow one frame of slack for the editor's own grid snap, which rounds
an end up after the builder has capped it.
A force-lines pass drives `1` and `2` through the real keydown path: `1` keeps a
cue the engine wrapped on one line and the line really is over `MAX_LINE_PX`
(so the override is doing something), it is undoable, a second press writes
nothing to the history, `2` puts it back at the same break the engine chose, `2`
also breaks a cue that fits on one line — balanced, not orphaned — and leaves an
existing two-line break alone. It also asserts the shared engine is unchanged for
every other caller: short text stays on one line unless the `force` flag is
passed.
A video-preview pass asserts the caption is drawn on the cue's own two lines and
follows the break point, that `lockAspect` puts the frame on 16:9 and then on
9:16 (marking the tall one `.me-portrait`), that the native controls are off, and
that deselecting empties the caption rather than leaving a stale cue on it.
Note: compare restored arrays as JSON, not with `deepStrictEqual` — a project
parsed by Node's `JSON` and the jsdom-created originals have different `Array`
prototypes, so a strict compare fails on the realm rather than the contents. A dash pass asserts the checkbox strips the dashes already
in the list (undoably), that nothing re-adds them while off — not a load, a
split or a word move — and that turning it back on re-derives them without
doubling. Uses `getTextWidth` stub (visual width) + media/localStorage
shims. `loadPage` waits for the page's scripts to publish their globals rather
than sleeping a fixed interval (the old fixed sleep raced and made the suite
intermittently fail).

## Next steps (open questions / backlog)

- [ ] **⚠ NEEDS REVIEW — display font size doesn't make sense.** Flagged by the
      user; left as-is deliberately, do not "fix" it blind. The problem: the
      font size is *derived* from the column width by fitting the reference
      line, so "Default" is not a fixed point size — it changes with the window
      and is only pinned by the `[15, 46]px` clamp. The reference **width** is
      good (confirmed by the user, then trimmed 5% via `REF_WIDTH_FACTOR`);
      it is the font size falling out of that fit that is wrong.
      Worth settling first: should "Default" be a fixed point size (e.g. 32px)
      with the frame width measured from it — the inverse of today's
      computation — or should the display mirror the real broadcast size?
      Note also that the reference line is **1482px at 48px Lato, 1.65× the
      engine's 900px `MAX_LINE_PX`**, so the engine never emits a line that
      long and real lines sit well inside the frame. If the reference is meant
      to be the true maximum legal line, `MAX_LINE_PX` should move to ~1480 —
      a one-line change, but it re-wraps every subtitle the tools produce.
      Code: `applyFontSize` / `measureRefWidth` in `srt-manual-editor/app.js`
      (search `NEEDS REVIEW`).
- [ ] **Confirm layout & interaction feel** in a real browser (list + big
      editor; floating video top-left may overlap on small screens — consider a
      dock/close toggle). Browser-test the quicksheet float/collapse (now with
      no title bar — the `✕` sits in the corner), the drag-resize + move + play
      of the floating video, and the resume banner. Also the subtitle-length
      row (shows/hides with a JSON transcript, opens the same picker) and the
      caption font-size/alignment fields in the Options panel, the
      continuation-dash checkbox, and the white/black subtitle frame against
      the white editor card.
- [ ] **Verify the preview against a real render.** The caption's 48px (16:9)
      / 80px (9:16) defaults, entered against the engine's 1080-tall reference
      frame, come from the engine's 48px-on-1080 model, not from a measured
      output — put the same cue through the real burn-in and compare. Same for
      the 5% / 25% bottom margins (landscape / vertical) and the 10% / 2%
      left / right margins. All are one-line changes in `editor.css`
      (`.me-float-caption`, `.me-portrait`) or the `CAP_DEFAULTS` in `app.js`.
      Also worth checking with an actual 9:16 file that the frame doesn't fight
      the `innerHeight - 40` cap on a short window.
- [ ] **Preview has no way to be hidden.** With the native controls gone the
      floater is purely a preview, so a close/dock toggle (already noted below)
      matters more than it did — there is now nothing to interact with in it.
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

## Notes

- JSON loading requires `window.SubtitleBuilder` (from
  `lib/whisper-srt-builder/browser.js` + `builder-core.js`, loaded on the page
  after the shared engine). If a session was started before those scripts were
  added, a **hard refresh** is needed — the browser may serve cached old JS
  where `SubtitleBuilder` is missing and "Load JSON…" silently does nothing.
- The subtitle builder (`builder-core.js`) is CommonJS; `browser.js` shims
  `global`/`module`. Keep the shim when editing — `global.SrtEngine` is what
  the builder reads its engine from.
- **`lib/whisper-srt-builder/` has a consumer outside this repo.**
  `whisper_transcriber` (`~/Documents/scripts/whisper_transcriber`, its own git
  repo) shells out to `cli.js` by absolute path, built in `app.py` from its
  `js_srt_prosessors_path` setting. **Moving or renaming this folder breaks that
  app silently** — it only fails when a user hits "build subtitle SRT". If it
  moves again, update `app.py`'s `os.path.join(jsroot, "lib",
  "whisper-srt-builder", "cli.js")` in the same change.