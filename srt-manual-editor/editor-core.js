// ── SRT Manual Editor — shared core engine ───────────────────────────────────
// State + shared operations used by every prototype. Each prototype supplies a
// renderer (list / detail / frame) and its own keybindings.
//
// Subtitle model: { id, startMs, endMs, line1: [words], line2: [words] }
//   - The "break point" is the boundary between line1 and line2 (a two-line split).
//   - An empty line2 means the subtitle is a single line.
//
// The auto-pipeline (srt-processor's logic) runs first via SrtEngine.processSRTText,
// so every prototype starts from the same processed, visually-width-split result.

(function () {
    'use strict';

    const state = {
        subs: [],
        active: -1,
        report: null,
        base: 'output',
        videoEl: null,
        originalRaw: '',
        audioBuffer: null,
        frameMs: 40,            // 1 frame at 25 fps
        timingTarget: 'start',  // which boundary the frame-step keys move
        videoName: '',          // last loaded video file name (for resume prompt)
        source: '',             // 'srt' | 'json' — how the current subs were loaded
        density: 3,             // JSON import density stop (1..5, see DENSITY_LEVELS)
        jsonData: null,         // last imported transcript JSON, kept for re-chunking
        dashes: true,           // add continuation dashes (–) at cue boundaries
        lineMaxPx: 0,           // one line's width budget (0 = the engine default)
        retime: true,           // let JSON word timing drive splits + word moves
    };

    // ── JSON import density ──────────────────────────────────────────────────
    // Five stops controlling how much text goes into one subtitle when a
    // transcript JSON is chunked. `budgetPx` is the total visual width one
    // subtitle may occupy: two lines of SrtEngine.MAX_LINE_PX (900px) = 1800px
    // is the widest a legal two-line subtitle can be, so no stop goes above it.
    // Level 3 is the default and reproduces exactly what the importer did before
    // this option existed.
    //
    // Since the width is capped, the two stops above the default get their extra
    // length another way: by packing whole transcript segments into one cue
    // before it is chunked. The builder never chunks across a segment boundary,
    // so on a JSON whose own segments are shorter than the budget the width
    // alone cannot fill a subtitle up.
    //   mergeGapS   — longest pause between two segments that may still be
    //                 packed together (0 = never merge). The guard is what stops
    //                 a merged cue from swallowing a long silence.
    //   mergeSpanPx — how wide a merged cue may get (`mergeSpanFactor` × the
    //                 budget when given). At level 4 it is one subtitle's worth,
    //                 so merging only ever fuses short neighbours. Level 5
    //                 allows a long run, which lets the chunker repack the whole
    //                 run and fill every subtitle to the budget — three 1000px
    //                 segments become two full subtitles instead of three short
    //                 ones.
    //
    // Level 5 is the only stop whose budget is not a fixed number: it is the
    // measured width of LONGEST_SAMPLE, the longest subtitle the user wants. It
    // is wider than two standard 900px lines, so that stop also raises the line
    // budget (`lineMaxPx`) — see levelAt().
    const LONGEST_SAMPLE =
        'Vold og seksuelle overgrep mot barn skjer oftere og nærmere ' +
        'enn vi tror. Lang lang lang tekst. Lang tekst. Siste siste. Enda mer.';
    // `label` is the short name the UI shows on its own (toolbar button, toast);
    // `note` is the one-line explanation beside it in the picker.
    const DENSITY_LEVELS = [
        { label: 'Shortest', note: 'many short subtitles, about one line each', budgetPx: 700,  mergeGapS: 0,   mergeSpanPx: 0 },
        { label: 'Short',    note: 'roughly a line and a half',                 budgetPx: 1250, mergeGapS: 0,   mergeSpanPx: 0 },
        { label: 'Standard', note: 'two full lines — the default',              budgetPx: 1800, mergeGapS: 0,   mergeSpanPx: 0 },
        { label: 'Long',     note: 'packs short transcript segments together',  budgetPx: 1800, mergeGapS: 1.0, mergeSpanPx: 1800 },
        { label: 'Longest',  note: 'fills the subtitle frame edge to edge',     budgetPx: 0,    mergeGapS: 2.0, mergeSpanFactor: 6 },
    ];

    // Resolve a stop into concrete numbers. The sample is measured at CALL time,
    // not at load time: Lato arrives asynchronously and a width measured with the
    // fallback font is wrong. The budget never drops below the standard two-line
    // budget, so the top stop can't end up shorter than the default.
    function levelAt(n) {
        const lvl = DENSITY_LEVELS[n - 1] || DENSITY_LEVELS[DEFAULT_DENSITY - 1];
        const budgetPx = lvl.budgetPx > 0
            ? lvl.budgetPx
            : Math.max(2 * SrtEngine.MAX_LINE_PX,
                       Math.round(getTextWidth(LONGEST_SAMPLE, SrtEngine.SPLIT_FONT)));
        return {
            label: lvl.label,
            note: lvl.note,
            budgetPx,
            mergeGapS: lvl.mergeGapS,
            mergeSpanPx: lvl.mergeSpanPx > 0 ? lvl.mergeSpanPx : (lvl.mergeSpanFactor || 0) * budgetPx,
            // A subtitle is two lines. A budget wider than two standard lines has
            // to widen the line budget too, or splitTextIntoTwoLines drops into
            // its "nothing fits" fallback and stops ranking breaks by balance +
            // grammar — exactly the srt-processor logic we want deciding where
            // the line turns.
            lineMaxPx: Math.max(SrtEngine.MAX_LINE_PX, Math.ceil(budgetPx / 2)),
        };
    }
    const DEFAULT_DENSITY = 3;
    const DENSITY_KEY = 'srt-manual-editor-density';
    const DASH_KEY = 'srt-manual-editor-dashes';
    const RETIME_KEY = 'srt-manual-editor-retime';
    try {
        const saved = parseInt(window.localStorage.getItem(DENSITY_KEY), 10);
        if (saved >= 1 && saved <= DENSITY_LEVELS.length) state.density = saved;
        state.dashes = window.localStorage.getItem(DASH_KEY) !== '0';
        state.retime = window.localStorage.getItem(RETIME_KEY) !== '0';
    } catch (e) {}

    // Undo/redo stacks — snapshots of { subs, active }. Cap to bound memory.
    const undoStack = [];
    const redoStack = [];
    const UNDO_LIMIT = 200;

    function snapshot() {
        return {
            subs: state.subs.map(s => ({
                id: s.id, startMs: s.startMs, endMs: s.endMs,
                line1: s.line1.slice(), line2: s.line2.slice(),
            })),
            active: state.active,
        };
    }
    function restore(snap) {
        state.subs = snap.subs;
        state.active = snap.active;
    }
    // Push the current state onto the undo stack before an edit, clear redo.
    function commit() {
        undoStack.push(snapshot());
        if (undoStack.length > UNDO_LIMIT) undoStack.shift();
        redoStack.length = 0;
    }


    // Shared word/time helpers -------------------------------------------------
    // A word token is either a plain string (SRT mode, no timing) or an object
    // { t, s, e } (JSON mode: text + word start/end in seconds). All ops go
    // through the helpers below so both kinds interoperate.

    function wordsOf(text) {
        return String(text).replace(/\s+/g, ' ').trim().split(' ').filter(w => w.length > 0);
    }
    function tokText(tok) {
        return typeof tok === 'string' ? tok : String(tok.t);
    }
    function tokS(tok) { return (tok && typeof tok === 'object' && typeof tok.s === 'number') ? tok.s : null; }
    function tokE(tok) { return (tok && typeof tok === 'object' && typeof tok.e === 'number') ? tok.e : null; }
    function setTokText(tok, text) {
        if (tok && typeof tok === 'object') return { t: text, s: tok.s, e: tok.e };
        return text;
    }
    function joinWords(arr) { return arr.map(tokText).join(' '); }

    // Split a token array into two visual-width lines, preserving token objects
    // (and their timing) across the break.
    // `force` wraps onto two lines even when the text would fit on one — only
    // the "force two lines" command passes it.
    function splitTokensLines(tokens, force) {
        if (tokens.length <= 1) return [tokens.slice(), []];
        const texts = tokens.map(tokText);
        const two = SrtEngine.splitTextIntoTwoLines(texts.join(' '), state.lineMaxPx, force);
        const lines = two.split('\n');
        if (lines.length < 2) return [tokens.slice(), []];
        // The engine works on words; map the word count of line 1 back onto the
        // token index, since a token's text may itself hold more than one word.
        const n1 = lines[0].split(' ').filter(w => w.length > 0).length;
        let seen = 0;
        let cut = tokens.length;
        for (let i = 0; i < texts.length; i++) {
            seen += texts[i].split(' ').filter(w => w.length > 0).length;
            if (seen >= n1) { cut = i + 1; break; }
        }
        return [tokens.slice(0, cut), tokens.slice(cut)];
    }

    // Split a flat string into two visual-width lines.
    function defaultBreak(text) {
        const two = SrtEngine.splitTextIntoTwoLines(text.replace(/\s+/g, ' ').trim(), state.lineMaxPx);
        const lines = two.split('\n');
        if (lines.length === 2) return [wordsOf(lines[0]), wordsOf(lines[1])];
        return [wordsOf(lines[0]), []];
    }

    // Add continuation dashes across a split, mirroring srt-processor's logic:
    // a dash is put before and after the break only when the first line does NOT
    // end a sentence (period/question/exclamation) but continues (ends in a
    // comma/ellipsis, or the second line starts lowercase/digit). No dash is
    // added when the first line already ends in a dash.
    function applySplitDashes(l1, l2) {
        if (!state.dashes) return;
        if (!l1.length || !l2.length) return;
        const firstLine = joinWords(l1).trim();
        const secondLine = joinWords(l2).trim();
        if (/[-–—]$/.test(tokText(l1[l1.length - 1]))) return; // already dashed
        const isSentenceEnd = SrtEngine.endsWithSentencePunct(firstLine);
        const isCommaCont = SrtEngine.endsWithContinuationPunct(firstLine);
        const fc = tokText(l2[0] || '')[0] || '';
        const startsLower = fc !== '' && fc === fc.toLowerCase() && isNaN(parseInt(fc));
        const startsDigit = !isNaN(parseInt(fc));
        if (!isSentenceEnd && (isCommaCont || startsLower || startsDigit)) {
            // Store dashes as standalone '–' tokens (same as ensureBoundaryDash) so
            // merges can strip them cleanly whether they came from a split or a load.
            l1.push('–');
            l2.unshift('–');
        }
    }

    // Renderer callbacks (set by each prototype) --------------------------------
    let cb = {
        renderList: null, renderSelect: null, renderFrame: null, toast: null,
        onSelectChange: null,
        // Fired when a load replaces the option state (a project file carries its
        // own), so the UI controls can be re-synced to it.
        onOptionsChanged: null,
    };

    const editor = {};
    // ── History persistence ──────────────────────────────────────────────────
    // Serialise the full editor state so it can live in the browser history
    // (pushState) and localStorage. Back/forward steps through edits; a reload
    // restores the latest saved state.
    const STORAGE_KEY = 'srt-manual-editor-state';

    function serializeState() {
        return JSON.stringify({
            subs: state.subs.map(s => ({
                s: s.startMs, e: s.endMs, a: s.line1, b: s.line2,
            })),
            active: state.active,
            base: state.base,
            raw: state.originalRaw,
            frameMs: state.frameMs,
            target: state.timingTarget,
            vn: state.videoName,
            src: state.source,
            lmx: state.lineMaxPx,
        });
    }
    function deserializeState(str) {
        try {
            const d = JSON.parse(str);
            if (!Array.isArray(d.subs)) return null;
            state.subs = d.subs.map((s, i) => ({
                id: String(i + 1), startMs: s.s, endMs: s.e, line1: s.a, line2: s.b,
            }));
            state.active = Math.min(d.active || 0, state.subs.length - 1);
            if (typeof d.base === 'string') state.base = d.base;
            if (typeof d.raw === 'string') state.originalRaw = d.raw;
            if (typeof d.frameMs === 'number' && d.frameMs > 0) state.frameMs = d.frameMs;
            if (d.target === 'start' || d.target === 'end') state.timingTarget = d.target;
            if (typeof d.vn === 'string') state.videoName = d.vn;
            if (d.src === 'srt' || d.src === 'json') state.source = d.src;
            // A session imported at the longest stop re-wraps at its own line
            // budget, not the engine default.
            state.lineMaxPx = (typeof d.lmx === 'number' && d.lmx > 0) ? d.lmx : 0;
            // A session saved before frame-grid snapping (or under another fps)
            // can hold off-grid boundaries — put them back on the grid.
            snapAllToFrameGrid();
            return true;
        } catch (e) { return null; }
    }

    let historyEnabled = true;
    editor.enableHistory = (on) => { historyEnabled = !!on; };

    // ── Autosave ─────────────────────────────────────────────────────────────
    // The localStorage write is what a reload restores from, so it must never be
    // able to fail as a side effect of the history write. It used to sit INSIDE
    // the same try as pushState: browsers rate-limit history writes (Safari
    // throws after ~100 calls in 30s), so on a long editing session pushState
    // began throwing, the shared catch swallowed it, and every edit from that
    // point on went unsaved — silently.
    let lastSaved = 0;
    let saveFailed = false;
    editor.lastSavedAt = () => lastSaved;

    function saveLocal(data) {
        try {
            window.localStorage.setItem(STORAGE_KEY, data);
            lastSaved = Date.now();
            saveFailed = false;
            if (cb.onSaved) cb.onSaved(lastSaved);
            return true;
        } catch (e) {
            // Quota or a private-mode storage block. Say so once — silently
            // losing the session is what this whole path exists to prevent.
            if (!saveFailed) {
                saveFailed = true;
                toast('Autosave failed — use “Export project” to save your work');
                if (cb.onSaved) cb.onSaved(0);
            }
            return false;
        }
    }

    // Browsers cap history writes over a rolling window; past the cap they
    // throw and (in some) kill the entry. Autosave must not depend on staying
    // under it, so the budget only gates the pushState — Back/Forward loses
    // granularity on a very long session, the saved state never does.
    const HISTORY_WINDOW_MS = 30000;
    const HISTORY_BUDGET = 80;
    let historyWrites = [];
    function historyBudgetLeft() {
        const cutoff = Date.now() - HISTORY_WINDOW_MS;
        historyWrites = historyWrites.filter(t => t > cutoff);
        return historyWrites.length < HISTORY_BUDGET;
    }

    // Save the current state, and add a history entry for it when there is room.
    // Called after every committed edit, not on navigation.
    function pushHistory() {
        const data = serializeState();
        saveLocal(data);
        if (!historyEnabled || !window.history || typeof window.history.pushState !== 'function') return;
        if (!historyBudgetLeft()) return;
        try {
            window.history.pushState({ srt: data }, '');
            historyWrites.push(Date.now());
        } catch (e) {
            // Rate-limited after all — stop trying for the rest of the window.
            historyWrites = new Array(HISTORY_BUDGET).fill(Date.now());
        }
    }

    // Establish the initial entry for a freshly loaded file: save, then replace
    // (not push) the current history entry. Same split as pushHistory — the save
    // must not ride on the history call succeeding.
    function replaceHistory() {
        const data = serializeState();
        saveLocal(data);
        if (!window.history || typeof window.history.replaceState !== 'function') return;
        try { window.history.replaceState({ srt: data }, ''); } catch (e) {}
    }

    // Restore from a serialised state (history entry or storage), without
    // adding a new history entry.
    editor.restoreHistory = function (data) {
        if (!data) return;
        if (restoreFromSerialized(data)) {
            if (state.videoEl && state.active >= 0) state.videoEl.currentTime = state.subs[state.active].startMs / 1000;
            refreshAll();
        }
    };
    function restoreFromSerialized(data) {
        const prev = snapshot();
        if (deserializeState(data) !== true) return false;
        undoStack.push(prev);
        if (undoStack.length > UNDO_LIMIT) undoStack.shift();
        redoStack.length = 0;
        return true;
    }

    // Wire history navigation: back/forward restores editor state.
    if (typeof window.addEventListener === 'function') {
        window.addEventListener('popstate', e => {
            if (e.state && typeof e.state.srt === 'string') {
                editor.restoreHistory(e.state.srt);
            }
        });
    }

    // Restore any previously saved state on first boot (after a reload).
    editor.restorePersisted = function () {
        try {
            const saved = window.localStorage.getItem(STORAGE_KEY);
            if (saved) {
                if (deserializeState(saved)) {
                    if (state.videoEl && state.active >= 0) state.videoEl.currentTime = state.subs[state.active].startMs / 1000;
                    refreshAll();
                    return true;
                }
            }
        } catch (e) {}
        return false;
    };

    // Whether a previous session exists, and the video file name used ('' if
    // none was loaded, null if no persisted session at all).
    editor.persistedVideoName = function () {
        try {
            const saved = window.localStorage.getItem(STORAGE_KEY);
            if (!saved) return null;
            const d = JSON.parse(saved);
            if (!Array.isArray(d.subs) || !d.subs.length) return null;
            return (typeof d.vn === 'string' && d.vn) ? d.vn : '';
        } catch (e) { return null; }
    };

    editor.on = (handlers) => { cb = Object.assign({}, cb, handlers || {}); };

    // ── Loading ──────────────────────────────────────────────────────────────
    editor.loadSRT = function (raw, baseName) {
        // An SRT is taken at the engine's own line budget — the density stop is
        // a JSON-import setting and must not re-wrap a hand-made SRT.
        state.lineMaxPx = SrtEngine.MAX_LINE_PX;
        const { entries, report } = SrtEngine.processSRTText(raw, { splitLines: true, dashes: state.dashes });
        undoStack.length = 0;
        redoStack.length = 0;
        state.originalRaw = raw;
        state.jsonData = null;   // an SRT load leaves nothing to re-chunk
        state.subs = entries.map(e => {
            const [l1, l2] = defaultBreak(e.text);
            return { id: e.id, startMs: e.startMs, endMs: e.endMs, line1: l1, line2: l2 };
        });
        state.report = report;
        state.base = baseName || 'output';
        state.source = 'srt';
        // The engine skips ADDING dashes when the option is off; a source file
        // that already carried them at a boundary still needs them stripped.
        if (!state.dashes) syncBoundaryDashes();
        snapAllToFrameGrid();
        state.active = state.subs.length ? 0 : -1;
        if (state.videoEl && state.active >= 0) {
            state.videoEl.currentTime = state.subs[state.active].startMs / 1000;
        }
        refreshAll();
        // Establish the initial history entry (replace, not push).
        replaceHistory();
        return state.subs.length;
    };

    // Recompute a subtitle's start/end from its word tokens' timings. Only
    // applies when the tokens carry timing (JSON mode); SRT mode tokens are
    // plain strings so nothing changes.
    function timingOfTokens(tokens) {
        const real = tokens.filter(t => !isDashToken(t));
        const first = real.find(t => tokS(t) != null);
        const last = real.reduce((acc, t) => (tokE(t) != null ? t : acc), null);
        return {
            s: first ? Math.round(tokS(first) * 1000) : null,
            e: last ? Math.round(tokE(last) * 1000) : null,
        };
    }
    // Word timings from the JSON are arbitrary milliseconds, so the derived span
    // is snapped back onto the frame grid — a frame-accurate SRT must never emit
    // a boundary between two frames.
    function retimeSubtitle(s) {
        if (!s) return false;
        // The retiming toggle (T): off, a word move leaves both spans as they are.
        if (!state.retime) return false;
        const t = timingOfTokens([...s.line1, ...s.line2]);
        const startMs = t.s != null ? roundUpToFrame(t.s) : s.startMs;
        let endMs = t.e != null ? roundUpToFrame(t.e) : s.endMs;
        if (endMs <= startMs) endMs = roundUpToFrame(startMs + 100);
        const changed = startMs !== s.startMs || endMs !== s.endMs;
        s.startMs = startMs;
        s.endMs = endMs;
        return changed;
    }

    // ── Transcript-segment helpers (WhisperX / Premiere JSON) ────────────────
    function segWordText(w) { return String(w.text != null ? w.text : w.word || '').trim(); }
    function segText(sg) { return (sg.words || []).map(segWordText).filter(Boolean).join(' '); }
    function segStart(sg) { return typeof sg.start === 'number' ? sg.start : 0; }
    function segEnd(sg) {
        if (typeof sg.end === 'number') return sg.end;
        if (typeof sg.start === 'number' && typeof sg.duration === 'number') return sg.start + sg.duration;
        return segStart(sg);
    }

    // Group the transcript's segments into the cues the builder chunks. One cue
    // per segment, except at a density level with `mergeGapS`, where adjacent
    // segments are packed together while the merged text stays inside
    // `mergeSpanPx` and the pause between them is short enough that the cue
    // won't span a silence. Without this a subtitle can never grow past its own
    // segment.
    function groupSegments(segs, level) {
        const groups = [];
        for (const sg of segs) {
            const prev = groups[groups.length - 1];
            let merge = false;
            if (prev && level.mergeGapS > 0) {
                const gap = segStart(sg) - segEnd(prev[prev.length - 1]);
                const width = getTextWidth(prev.concat([sg]).map(segText).join(' '), SrtEngine.SPLIT_FONT);
                merge = gap <= level.mergeGapS && width <= level.mergeSpanPx;
            }
            if (merge) prev.push(sg);
            else groups.push([sg]);
        }
        return groups;
    }

    // ── Density accessors ────────────────────────────────────────────────────
    editor.densityLevels = () => DENSITY_LEVELS.map((d, i) => ({ level: i + 1, label: d.label, note: d.note }));
    editor.density = () => state.density;
    editor.densityLabel = (n) => (DENSITY_LEVELS[(n || state.density) - 1] || {}).label || '';
    // Resolved numbers for a stop (budget / merge rules / line budget).
    editor.densityConfig = (n) => levelAt(n || state.density);
    editor.lineMaxPx = () => state.lineMaxPx || SrtEngine.MAX_LINE_PX;
    editor.setDensity = function (n) {
        const lvl = Math.min(DENSITY_LEVELS.length, Math.max(1, Math.round(Number(n) || DEFAULT_DENSITY)));
        state.density = lvl;
        try { window.localStorage.setItem(DENSITY_KEY, String(lvl)); } catch (e) {}
        return lvl;
    };
    // Whether the source JSON is still in memory, i.e. the subtitles can be
    // rebuilt at another density. A session restored from localStorage has the
    // subtitles but not the JSON, so there the density only applies to the next
    // import.
    editor.canRebuildJSON = () => !!state.jsonData;
    // Re-chunk the loaded JSON at the current density. Destructive: this is a
    // fresh load, so every manual edit and the undo history are discarded — the
    // caller is responsible for warning first.
    editor.rebuildFromJSON = function () {
        if (!state.jsonData) return 0;
        return editor.loadJSON(state.jsonData, state.base);
    };

    // ── JSON retiming on/off ─────────────────────────────────────────────────
    // Whether the JSON's word timings drive a subtitle's span when it is split
    // or has words moved in or out. Off, a split falls back to the SRT-mode cut
    // — the span divided in proportion to the text — and word moves leave both
    // spans alone. Only meaningful for JSON-imported subtitles; SRT word tokens
    // carry no timing, so there is nothing to switch off.
    editor.retiming = () => state.retime;
    editor.setRetiming = function (on) {
        state.retime = !!on;
        try { window.localStorage.setItem(RETIME_KEY, state.retime ? '1' : '0'); } catch (e) {}
        refreshAll();
    };
    editor.toggleRetiming = function () {
        editor.setRetiming(!state.retime);
        toast(state.retime
            ? 'JSON retiming ON — splits and word moves follow the word timing'
            : 'JSON retiming OFF — splits divide the span by text length');
    };

    // ── Continuation dashes on/off ───────────────────────────────────────────
    // Whether the tools add the `– … –` pair across a mid-sentence cue boundary.
    // Off means none are added on load, split, merge or word move.
    editor.dashes = () => state.dashes;
    editor.setDashes = function (on) {
        const want = !!on;
        if (want === state.dashes) return;
        state.dashes = want;
        try { window.localStorage.setItem(DASH_KEY, want ? '1' : '0'); } catch (e) {}
        reapplyBoundaryDashes();
    };
    // Re-derive every boundary dash in the list for the current setting: strip
    // the ones sitting at cue boundaries, then put them back if the option is
    // on. Undoable (⌘Z), because turning the option off also removes a dash the
    // source file itself carried at a boundary — a dialogue dash opening a cue
    // reads the same as a continuation dash to the model.
    function syncBoundaryDashes() {
        for (let i = 0; i < state.subs.length - 1; i++) {
            const a = state.subs[i], b = state.subs[i + 1];
            const pa = a.line2.length ? a.line2 : a.line1;
            stripTrailingDashes(pa);
            stripLeadingDashes(b.line1);
            if (state.dashes) ensureBoundaryDash(a, b);
        }
    }
    function reapplyBoundaryDashes() {
        if (!state.subs.length) return;
        commit();
        syncBoundaryDashes();
        toast(state.dashes ? 'Continuation dashes added' : 'Continuation dashes removed');
        refreshAll();
        pushHistory();
    }

    // Load subtitles from a WhisperX / Premiere transcript JSON (`segments[].words[]`).
    // The JSON alone drives everything: the shared builder chunks it grammatically,
    // word-timed, and we load the resulting chunks as the editor model with
    // per-word timing attached, so word moves / splits retime from the JSON.
    // How much text lands in each subtitle is set by the density level.
    editor.loadJSON = function (jsonData, baseName) {
        if (!window.SubtitleBuilder || typeof window.SubtitleBuilder.buildSubtitleSRT !== 'function') {
            toast('JSON support not loaded (whisper-srt-builder missing)');
            return 0;
        }
        const segs = (jsonData && jsonData.segments) || [];
        if (!segs.length) { toast('No segments found in JSON'); return 0; }

        const level = levelAt(state.density);
        // Every later line split (merge, word move, edit) must re-wrap at the
        // same budget the import used, so it is part of the editor state.
        state.lineMaxPx = level.lineMaxPx;
        const synthetic = groupSegments(segs, level).map((g, i) => {
            const text = g.map(segText).filter(Boolean).join(' ');
            const from = SrtEngine.msToTime(Math.round(segStart(g[0]) * 1000));
            const to = SrtEngine.msToTime(Math.round(segEnd(g[g.length - 1]) * 1000));
            return `${i + 1}\n${from} --> ${to}\n${text}`;
        }).join('\n\n');

        // The builder's budget is per LINE; a subtitle is two of them.
        const res = window.SubtitleBuilder.buildSubtitleSRT(jsonData, synthetic, { maxLinePx: level.budgetPx / 2 });
        const chunks = res.chunks || [];
        if (!chunks.length) { toast('No subtitles could be built from the JSON'); return 0; }

        undoStack.length = 0;
        redoStack.length = 0;
        state.originalRaw = '';
        state.jsonData = jsonData;
        state.subs = chunks.map((c) => {
            const toks = (c.words || []).map(w => ({ t: String(w.t), s: w.s, e: w.e }));
            const [l1, l2] = splitTokensLines(toks);
            return { id: '', startMs: c.startMs, endMs: c.endMs, line1: l1, line2: l2 };
        });
        // Re-derive the continuation dashes the processor would add between cues.
        for (let i = 0; i < state.subs.length - 1; i++) ensureBoundaryDash(state.subs[i], state.subs[i + 1]);
        state.report = res.report;
        state.base = baseName || 'output';
        state.source = 'json';
        snapAllToFrameGrid();
        state.active = state.subs.length ? 0 : -1;
        if (state.videoEl && state.active >= 0) {
            state.videoEl.currentTime = state.subs[state.active].startMs / 1000;
        }
        refreshAll();
        replaceHistory();
        return state.subs.length;
    };

    // ── Project file (the whole editor state, restored verbatim) ─────────────
    // Unlike an SRT or a transcript JSON, a project file is NOT run through the
    // pipeline on the way back in: no re-processing, no re-chunking, no dash
    // derivation, no re-wrapping, no frame snapping. What was exported is what
    // comes back — every cue's span (off-grid or not), its exact line break, its
    // per-word JSON timings, and the option state.
    const PROJECT_FORMAT = 'srt-manual-editor-project';
    const PROJECT_VERSION = 1;

    editor.isProjectData = (d) => !!(d && d.format === PROJECT_FORMAT && Array.isArray(d.subs));

    editor.projectJSON = function () {
        return JSON.stringify({
            format: PROJECT_FORMAT,
            version: PROJECT_VERSION,
            base: state.base,
            videoName: state.videoName,
            source: state.source,
            active: state.active,
            frameMs: state.frameMs,
            lineMaxPx: state.lineMaxPx,
            density: state.density,
            dashes: state.dashes,
            retime: state.retime,
            // Word tokens go out as they are: plain strings in SRT mode, or
            // { t, s, e } objects carrying the JSON word timing.
            subs: state.subs.map(s => ({
                id: s.id, startMs: s.startMs, endMs: s.endMs,
                line1: s.line1, line2: s.line2,
            })),
            // The source transcript, when there is one, so the density slider can
            // still re-chunk after the project is reopened.
            transcript: state.jsonData || null,
        }, null, 2);
    };

    editor.loadProject = function (d, baseName) {
        if (!editor.isProjectData(d)) { toast('Not a project file'); return 0; }
        undoStack.length = 0;
        redoStack.length = 0;
        state.subs = d.subs.map((s, i) => ({
            id: (typeof s.id === 'string' && s.id) ? s.id : String(i + 1),
            startMs: Number(s.startMs) || 0,
            endMs: Number(s.endMs) || 0,
            line1: Array.isArray(s.line1) ? s.line1 : [],
            line2: Array.isArray(s.line2) ? s.line2 : [],
        }));
        state.originalRaw = '';
        state.report = null;
        state.base = d.base || baseName || 'output';
        state.source = (d.source === 'srt' || d.source === 'json') ? d.source : '';
        state.jsonData = d.transcript || null;
        if (typeof d.videoName === 'string') state.videoName = d.videoName;
        if (typeof d.frameMs === 'number' && d.frameMs > 0) state.frameMs = d.frameMs;
        state.lineMaxPx = (typeof d.lineMaxPx === 'number' && d.lineMaxPx > 0) ? d.lineMaxPx : 0;
        if (d.density >= 1 && d.density <= DENSITY_LEVELS.length) state.density = d.density;
        if (typeof d.dashes === 'boolean') state.dashes = d.dashes;
        if (typeof d.retime === 'boolean') state.retime = d.retime;
        try {
            window.localStorage.setItem(DENSITY_KEY, String(state.density));
            window.localStorage.setItem(DASH_KEY, state.dashes ? '1' : '0');
            window.localStorage.setItem(RETIME_KEY, state.retime ? '1' : '0');
        } catch (e) {}
        state.active = state.subs.length
            ? Math.min(Math.max(0, Number(d.active) || 0), state.subs.length - 1)
            : -1;
        // Deliberately NO snapAllToFrameGrid / dash pass / re-wrap here.
        if (state.videoEl && state.active >= 0) {
            state.videoEl.currentTime = state.subs[state.active].startMs / 1000;
        }
        if (cb.onOptionsChanged) cb.onOptionsChanged();
        refreshAll();
        replaceHistory();
        return state.subs.length;
    };

    editor.setVideo = function (el) {
        state.videoEl = el;
        if (el) startLoop();
    };
    editor.setVideoName = function (name) {
        state.videoName = name || '';
        saveLocal(serializeState());
    };
    editor.videoName = () => state.videoName;

    // ── Waveform / frame stepping ───────────────────────────────────────────
    editor.audioBuffer = () => state.audioBuffer;
    editor.setAudioBuffer = function (buf) {
        state.audioBuffer = buf || null;
        refreshWave();
    };
    editor.frameMs = () => state.frameMs;
    editor.setFrameMs = function (ms) {
        if (!(ms > 0)) return;
        if (state.frameMs === ms) { refreshWave(); return; }
        // The grid itself changed, so every existing boundary has to move onto it.
        if (state.subs.length) commit();
        state.frameMs = ms;
        snapAllToFrameGrid();
        toast(`Frame step = ${Math.round(ms)} ms`);
        refreshAll();
        if (state.subs.length) pushHistory();
    };
    editor.timingTarget = () => state.timingTarget;
    editor.refreshWave = refreshWave;
    // Nudge a specific boundary (start or end) by one frame.
    //   which: 'start' | 'end'   dir: -1 earlier, +1 later
    editor.frameStep = function (which, dir, frames) {
        if (state.active < 0) return;
        if (which !== 'start' && which !== 'end') which = 'start';
        state.timingTarget = which;
        const n = frames || 1;
        editor.nudge(which, (dir < 0 ? -1 : 1) * n * state.frameMs);
    };
    // Set the active boundary to the video's current playhead time.
    //   which: 'start' | 'end'
    editor.setBoundaryToCurrent = function (which) {
        const s = editor.active();
        if (!s) return;
        if (!state.videoEl) { toast('Load a video first'); return; }
        if (which !== 'start' && which !== 'end') which = 'start';
        const t = Math.round((state.videoEl.currentTime || 0) * 1000);
        commit();
        if (which === 'start') s.startMs = Math.max(0, Math.min(t, s.endMs - MIN_GAP_MS));
        else s.endMs = Math.max(s.startMs + MIN_GAP_MS, t);
        resolveNeighbors(state.active);
        syncSpanRange(state.active);
        toast(`Set ${which} to ${SrtEngine.msToTime(which === 'start' ? s.startMs : s.endMs)}`);
        refreshAll();
        pushHistory();
    };

    // ── Accessors ────────────────────────────────────────────────────────────
    editor.count = () => state.subs.length;
    editor.subs = () => state.subs;
    editor.activeIndex = () => state.active;
    editor.active = () => (state.active >= 0 ? state.subs[state.active] : null);
    editor.report = () => state.report;
    editor.originalRaw = () => state.originalRaw;
    editor.video = () => state.videoEl;
    editor.baseName = () => state.base;
    editor.source = () => state.source;

    editor.subText = function (s) {
        const parts = [joinWords(s.line1)];
        if (s.line2.length) parts.push(joinWords(s.line2));
        return parts.join('\n');
    };
    editor.timecode = (s) => `${SrtEngine.msToTime(s.startMs)} --> ${SrtEngine.msToTime(s.endMs)}`;

    // ── Rendering triggers ───────────────────────────────────────────────────
    function refreshAll() {
        if (cb.renderList) cb.renderList();
        if (cb.renderSelect) cb.renderSelect();
        if (cb.renderWave) cb.renderWave();
    }
    function refreshSelect() { if (cb.renderSelect) cb.renderSelect(); }
    function toast(msg) { if (cb.toast) cb.toast(msg); }
    function refreshWave() { if (cb.renderWave) cb.renderWave(); }

    // ── Selection ────────────────────────────────────────────────────────────
    editor.setActive = function (i) {
        if (i < 0 || i >= state.subs.length) return;
        state.active = i;
        if (cb.onSelectChange) cb.onSelectChange();
        if (cb.renderSelect) cb.renderSelect();
        if (cb.renderList) cb.renderList();
        refreshWave();
        if (state.videoEl) state.videoEl.currentTime = state.subs[i].startMs / 1000;
    };
    editor.next = (n) => editor.setActive(state.active + (n || 1));
    editor.prev = (n) => editor.setActive(state.active - (n || 1));

    // ── Break point editing ──────────────────────────────────────────────────
    editor.fullWords = () => {
        const s = editor.active();
        return s ? [...s.line1, ...s.line2] : [];
    };
    // Set the break point so the word at fullIdx is the last word of line 1.
    editor.setBreakAt = function (fullIdx) {
        const s = editor.active();
        if (!s) return;
        const full = [...s.line1, ...s.line2];
        if (fullIdx < 0 || fullIdx >= full.length) return;
        commit();
        s.line1 = full.slice(0, fullIdx + 1);
        s.line2 = full.slice(fullIdx + 1);
        refreshAll();
        pushHistory();
    };
    // Re-apply the engine's two-line split to the current subtitle, throwing
    // away wherever the break happens to sit. Word moves, pushes and pulls all
    // leave the break where the previous wrap put it, so this is the way back to
    // the balanced + grammatical break for the text as it now stands.
    editor.rebalanceLines = function () {
        const s = editor.active();
        if (!s) return;
        const toks = [...s.line1, ...s.line2];
        if (toks.length < 2) { toast('Nothing to re-wrap'); return; }
        const [l1] = splitTokensLines(toks);
        // Same break as now — skip the commit so a no-op doesn't land in the
        // undo stack and the browser history.
        if (l1.length === s.line1.length) { toast('Line break is already where the split wants it'); return; }
        commit();
        setLines(s, toks);
        toast('Line break re-applied');
        refreshAll();
        pushHistory();
    };

    // Force the subtitle onto ONE line, however long it is. Deliberately ignores
    // the line budget — `R` and every automatic wrap respect `MAX_LINE_PX`, so
    // this is the only way to keep a cue on one line when the engine would split
    // it. Nothing downstream re-wraps on its own, but an edit, a split or a word
    // move goes through `setLines` and will undo it.
    editor.forceOneLine = function () {
        const s = editor.active();
        if (!s) return;
        if (!s.line2.length) { toast('Already one line'); return; }
        const toks = [...s.line1, ...s.line2];
        commit();
        s.line1 = toks;
        s.line2 = [];
        toast('Forced onto one line');
        refreshAll();
        pushHistory();
    };
    // Force the subtitle onto TWO lines, however short it is — the break goes
    // where the engine's balance + grammar ranking wants it (the same ranking
    // `R` uses; the difference is only that the "it already fits on one line"
    // early return is skipped). A cue that is already two lines is left alone:
    // moving an existing break is `R`'s job, not this one.
    editor.forceTwoLines = function () {
        const s = editor.active();
        if (!s) return;
        if (s.line2.length) { toast('Already two lines — R re-applies the balanced break'); return; }
        const toks = [...s.line1, ...s.line2];
        if (toks.length < 2) { toast('Needs at least two words to make two lines'); return; }
        const [l1, l2] = splitTokensLines(toks, true);
        if (!l2.length) { toast('Nothing to break on'); return; }
        commit();
        s.line1 = l1;
        s.line2 = l2;
        toast('Forced onto two lines');
        refreshAll();
        pushHistory();
    };

    editor.moveBreak = function (dir) {
        const s = editor.active();
        if (!s) return;
        if (dir > 0) {
            if (!s.line2.length) return;
            commit();
            s.line1.push(s.line2.shift());
        } else {
            if (!s.line1.length) return;
            commit();
            s.line2.unshift(s.line1.pop());
        }
        toast(dir > 0 ? 'Break point moved right' : 'Break point moved left');
        refreshAll();
        pushHistory();
    };

    // ── Split current subtitle at its break point ────────────────────────────
    editor.split = function () {
        const s = editor.active();
        if (!s) return;
        const all = [...s.line1, ...s.line2];
        if (all.length < 2) { toast('Nothing to split'); return; }

        let l1, l2;
        if (s.line2.length) { l1 = s.line1.slice(); l2 = s.line2.slice(); }
        else {
            const mid = Math.ceil(s.line1.length / 2);
            l1 = s.line1.slice(0, mid);
            l2 = s.line1.slice(mid);
        }

        const c1 = joinWords(l1).length, c2 = joinWords(l2).length;
        const total = (c1 + c2) || 1;
        const span = s.endMs - s.startMs;
        const cut = Math.min(s.endMs - 100, s.startMs + Math.round(span * (c1 / total)));

        applySplitDashes(l1, l2);
        commit();
        const newEnd = s.endMs;
        // Both halves get the engine's two-line split straight away (same logic
        // as `R`), so a half that no longer fits one line is wrapped instead of
        // being left as one over-wide line for the user to fix by hand.
        setLines(s, l1);

        // JSON mode: retime both halves from their word tokens (the break point
        // gets the timing of the words around it). SRT mode keeps the proportional cut.
        const t1 = timingOfTokens(l1);
        const t2 = timingOfTokens(l2);
        // With retiming off (T) the JSON timings are ignored and both halves take
        // the proportional cut, exactly as an SRT-loaded subtitle would.
        const useTiming = state.retime && ((t1 && t1.s != null) || (t2 && t2.s != null));
        if (useTiming && t1) {
            if (t1.s != null) s.startMs = t1.s;
            if (t1.e != null) s.endMs = t1.e;
            if (s.endMs <= s.startMs) s.endMs = s.startMs + 100;
        } else {
            s.endMs = Math.max(cut, s.startMs + 100);
        }
        const start2 = (useTiming && t2 && t2.s != null) ? t2.s : Math.max(s.endMs, cut);
        let end2 = (useTiming && t2 && t2.e != null) ? t2.e : Math.max(start2 + 100, newEnd);
        if (end2 < start2) end2 = start2 + 100;

        const newSub = { id: '', startMs: start2, endMs: end2, line1: [], line2: [] };
        setLines(newSub, l2);
        state.subs.splice(state.active + 1, 0, newSub);
        renumber();
        // Snap both halves to the frame grid + keep the min gap to the next
        // subtitle. This runs in JSON mode too: word timings are arbitrary
        // milliseconds, and an export must stay frame-aligned.
        resolveNeighbors(state.active + 1);
        toast('Split into two subtitles');
        editor.setActive(state.active + 1);
        refreshAll();
        pushHistory();
    };

    // ── Merge with next (combined span) ──────────────────────────────────────
    editor.mergeNext = function () {
        const i = state.active;
        if (i < 0 || i >= state.subs.length - 1) { toast('No next subtitle to merge'); return; }
        const a = state.subs[i], b = state.subs[i + 1];
        const combined = [...stripTrailingDashes([...a.line1, ...a.line2]), ...stripLeadingDashes([...b.line1, ...b.line2])];
        const [l1, l2] = splitTokensLines(combined);
        const merged = { id: '', startMs: a.startMs, endMs: b.endMs, line1: l1, line2: l2 };
        commit();
        state.subs.splice(i, 2, merged);
        renumber();
        resolveNeighbors(i);
        toast(`Merged #${i + 1} with next`);
        editor.setActive(i);
        refreshAll();
        pushHistory();
    };

    // Merge with the previous subtitle (combined span, keeps previous start).
    editor.mergePrevious = function () {
        const i = state.active;
        if (i <= 0) { toast('No previous subtitle to merge'); return; }
        const a = state.subs[i - 1], b = state.subs[i];
        const combined = [...stripTrailingDashes([...a.line1, ...a.line2]), ...stripLeadingDashes([...b.line1, ...b.line2])];
        const [l1, l2] = splitTokensLines(combined);
        const merged = { id: '', startMs: a.startMs, endMs: b.endMs, line1: l1, line2: l2 };
        commit();
        state.subs.splice(i - 1, 2, merged);
        renumber();
        resolveNeighbors(i - 1);
        toast(`Merged #${i} with previous`);
        editor.setActive(i - 1);
        refreshAll();
        pushHistory();
    };

    // ── Move words across subtitle boundaries ────────────────────────────────
    // Move a word from one subtitle to its neighbour. Continuation dashes live
    // as separate '–' tokens at the boundary of a subtitle (the editor's word
    // model after loadSRT), so they are stripped from the moved word and the
    // boundary dash is re-derived after each move.

    // True when a token is a standalone dash.
    const isDashToken = w => /^[–—]$/.test(tokText(w).trim());
    const realWordCount = s => [...s.line1, ...s.line2].filter(w => !isDashToken(w)).length;
    // Strip leading or trailing standalone-dash tokens from a word list.
    function stripLeadingDashes(arr) { while (arr.length && isDashToken(arr[0])) arr.shift(); return arr; }
    function stripTrailingDashes(arr) { while (arr.length && isDashToken(arr[arr.length - 1])) arr.pop(); return arr; }
    // Split a flat word list into two visual-width lines, preserving tokens
    // (and their timing) across the break.
    function setLines(s, tokens) {
        if (tokens.length <= 1) { s.line1 = tokens.slice(); s.line2 = []; return; }
        const [l1, l2] = splitTokensLines(tokens);
        s.line1 = l1;
        s.line2 = l2;
    }
    // Re-derive the continuation dash across the boundary prevS → nextS.
    function ensureBoundaryDash(prevS, nextS) {
        const pa = prevS.line2.length ? prevS.line2 : prevS.line1;
        const nb = nextS.line1;
        if (!pa.length || !nb.length) return;
        stripTrailingDashes(pa);
        stripLeadingDashes(nb);
        // The strip above always runs, so an existing boundary dash is cleaned
        // up even with the option off; only ADDING one is gated.
        if (!state.dashes) return;
        if (!pa.length || !nb.length) return;
        const lastTok = pa[pa.length - 1];
        if (/[-–—]$/.test(tokText(lastTok))) return;
        const isSentenceEnd = SrtEngine.endsWithSentencePunct(joinWords(pa));
        const isCommaCont = SrtEngine.endsWithContinuationPunct(joinWords(pa));
        const fc = (tokText(nb[0] || '') || '')[0];
        const startsLower = fc !== '' && fc === fc.toLowerCase() && isNaN(parseInt(fc));
        const startsDigit = !isNaN(parseInt(fc));
        if (!isSentenceEnd && (isCommaCont || startsLower || startsDigit)) {
            pa.push('–');
            nb.unshift('–');
        }
    }

    // Move the FIRST word of the current subtitle to the END of the previous.
    editor.moveWordToPrevious = function () {
        const i = state.active;
        if (i <= 0) { toast('No previous subtitle'); return; }
        const a = state.subs[i], p = state.subs[i - 1];
        const aWords = [...a.line1, ...a.line2];
        if (realWordCount(a) < 2) { toast('Need ≥ 2 words to move one from the start'); return; }
        commit();
        stripLeadingDashes(aWords);
        const word = aWords.shift();
        setLines(a, aWords);
        const pWords = stripTrailingDashes([...p.line1, ...p.line2]);
        pWords.push(word);
        setLines(p, pWords);
        ensureBoundaryDash(p, a);
        retimeSubtitle(p); retimeSubtitle(a);
        // Retiming from word timings leaves the pair touching — re-apply the
        // frame grid + minimum gap so the invariant holds after word moves too.
        separateAdjacent(state.active - 1);
        toast('Moved first word to previous subtitle');
        refreshAll();
        pushHistory();
    };

    // Move the LAST word of the PREVIOUS subtitle to the START of the current.
    editor.moveWordFromPrevious = function () {
        const i = state.active;
        if (i <= 0) { toast('No previous subtitle'); return; }
        const p = state.subs[i - 1], a = state.subs[i];
        if (realWordCount(p) < 2) { toast('Need ≥ 2 words to move one from the previous'); return; }
        commit();
        const pWords = stripTrailingDashes([...p.line1, ...p.line2]);
        const word = pWords.pop();
        setLines(p, pWords);
        const aWords = stripLeadingDashes([...a.line1, ...a.line2]);
        aWords.unshift(word);
        setLines(a, aWords);
        ensureBoundaryDash(p, a);
        retimeSubtitle(p); retimeSubtitle(a);
        // Retiming from word timings leaves the pair touching — re-apply the
        // frame grid + minimum gap so the invariant holds after word moves too.
        separateAdjacent(state.active - 1);
        toast('Moved last word from previous subtitle');
        refreshAll();
        pushHistory();
    };

    // ── Pull a run of words in from a neighbour ─────────────────────────────
    // The bulk form of the single-word moves above, driven by clicking a word in
    // the neighbour previews: clicking word k of the PREVIOUS subtitle brings k
    // and everything after it into the current one; clicking word k of the NEXT
    // subtitle brings everything up to and including k. Emptying the neighbour
    // is refused — that is a merge, and there are keys for it.
    const realWords = arr => arr.filter(w => !isDashToken(w));

    editor.pullFromPrevious = function (idx) {
        const i = state.active;
        if (i <= 0) { toast('No previous subtitle'); return; }
        const p = state.subs[i - 1], a = state.subs[i];
        const pAll = [...p.line1, ...p.line2];
        if (idx < 0 || idx >= pAll.length) return;
        const moved = stripLeadingDashes(stripTrailingDashes(pAll.slice(idx)));
        const kept = stripTrailingDashes(pAll.slice(0, idx));
        if (!realWords(moved).length) { toast('Nothing to move'); return; }
        if (!realWords(kept).length) { toast('That would empty the previous subtitle — press N to merge instead'); return; }
        commit();
        setLines(p, kept);
        setLines(a, moved.concat(stripLeadingDashes([...a.line1, ...a.line2])));
        ensureBoundaryDash(p, a);
        retimeSubtitle(p); retimeSubtitle(a);
        separateAdjacent(i - 1);
        const n = realWords(moved).length;
        toast(`Moved ${n} word${n === 1 ? '' : 's'} from the previous subtitle`);
        refreshAll();
        pushHistory();
    };

    // Clicking a word in the main display pushes a run OUT of the current
    // subtitle, in whichever direction that word is closest to: a word on line 1
    // takes itself and everything before it back to the previous subtitle, a
    // word on line 2 takes itself and everything after it on to the next. Both
    // are the mirror of the neighbour-preview pulls above.

    // Word `idx` and everything BEFORE it → end of the previous subtitle.
    editor.pushToPrevious = function (idx) {
        const i = state.active;
        if (i < 0) return;
        if (i === 0) { toast('No previous subtitle to move the words into'); return; }
        const p = state.subs[i - 1], a = state.subs[i];
        const aAll = [...a.line1, ...a.line2];
        if (idx < 0 || idx >= aAll.length) return;
        const moved = stripTrailingDashes(stripLeadingDashes(aAll.slice(0, idx + 1)));
        const kept = stripLeadingDashes(aAll.slice(idx + 1));
        if (!realWords(moved).length) { toast('Nothing to move'); return; }
        if (!realWords(kept).length) { toast('That would empty this subtitle — press N to merge instead'); return; }
        commit();
        setLines(a, kept);
        setLines(p, stripTrailingDashes([...p.line1, ...p.line2]).concat(moved));
        ensureBoundaryDash(p, a);
        retimeSubtitle(p); retimeSubtitle(a);
        separateAdjacent(i - 1);
        const n = realWords(moved).length;
        toast(`Moved ${n} word${n === 1 ? '' : 's'} to the previous subtitle`);
        refreshAll();
        pushHistory();
    };

    // Word `idx` and everything AFTER it → start of the next subtitle.
    editor.pushToNext = function (idx) {
        const i = state.active;
        if (i < 0) return;
        if (i >= state.subs.length - 1) { toast('No next subtitle to move the words into'); return; }
        const a = state.subs[i], b = state.subs[i + 1];
        const aAll = [...a.line1, ...a.line2];
        if (idx < 0 || idx >= aAll.length) return;
        const moved = stripLeadingDashes(stripTrailingDashes(aAll.slice(idx)));
        const kept = stripTrailingDashes(aAll.slice(0, idx));
        if (!realWords(moved).length) { toast('Nothing to move'); return; }
        if (!realWords(kept).length) { toast('That would empty this subtitle — press M to merge instead'); return; }
        commit();
        setLines(a, kept);
        setLines(b, moved.concat(stripLeadingDashes([...b.line1, ...b.line2])));
        ensureBoundaryDash(a, b);
        retimeSubtitle(a); retimeSubtitle(b);
        separateAdjacent(i);
        const n = realWords(moved).length;
        toast(`Moved ${n} word${n === 1 ? '' : 's'} to the next subtitle`);
        refreshAll();
        pushHistory();
    };

    editor.pullFromNext = function (idx) {
        const i = state.active;
        if (i < 0 || i >= state.subs.length - 1) { toast('No next subtitle'); return; }
        const a = state.subs[i], b = state.subs[i + 1];
        const bAll = [...b.line1, ...b.line2];
        if (idx < 0 || idx >= bAll.length) return;
        const moved = stripTrailingDashes(stripLeadingDashes(bAll.slice(0, idx + 1)));
        const kept = stripLeadingDashes(bAll.slice(idx + 1));
        if (!realWords(moved).length) { toast('Nothing to move'); return; }
        if (!realWords(kept).length) { toast('That would empty the next subtitle — press M to merge instead'); return; }
        commit();
        setLines(b, kept);
        setLines(a, stripTrailingDashes([...a.line1, ...a.line2]).concat(moved));
        ensureBoundaryDash(a, b);
        retimeSubtitle(a); retimeSubtitle(b);
        separateAdjacent(i);
        const n = realWords(moved).length;
        toast(`Moved ${n} word${n === 1 ? '' : 's'} from the next subtitle`);
        refreshAll();
        pushHistory();
    };

    // Move the FIRST word of the NEXT subtitle to the END of the current.
    editor.moveWordFromNext = function () {
        const i = state.active;
        if (i < 0 || i >= state.subs.length - 1) { toast('No next subtitle'); return; }
        const a = state.subs[i], b = state.subs[i + 1];
        if (realWordCount(b) < 2) { toast('Need ≥ 2 words to move one from the next'); return; }
        commit();
        const bWords = stripLeadingDashes([...b.line1, ...b.line2]);
        const word = bWords.shift();
        setLines(b, bWords);
        const aWords = stripTrailingDashes([...a.line1, ...a.line2]);
        aWords.push(word);
        setLines(a, aWords);
        ensureBoundaryDash(a, b);
        retimeSubtitle(a); retimeSubtitle(b);
        separateAdjacent(state.active);
        toast('Moved first word from next subtitle');
        refreshAll();
        pushHistory();
    };

    // Move the LAST word of the current subtitle to the START of the next.
    editor.moveWordToNext = function () {
        const i = state.active;
        if (i < 0 || i >= state.subs.length - 1) { toast('No next subtitle'); return; }
        const a = state.subs[i], b = state.subs[i + 1];
        if (realWordCount(a) < 2) { toast('Need ≥ 2 words to move one from the end'); return; }
        commit();
        const aWords = stripTrailingDashes([...a.line1, ...a.line2]);
        const word = aWords.pop();
        setLines(a, aWords);
        const bWords = stripLeadingDashes([...b.line1, ...b.line2]);
        bWords.unshift(word);
        setLines(b, bWords);
        ensureBoundaryDash(a, b);
        retimeSubtitle(a); retimeSubtitle(b);
        separateAdjacent(state.active);
        toast('Moved last word to next subtitle');
        refreshAll();
        pushHistory();
    };

    // ── Gap + frame-grid enforcement ─────────────────────────────────────────
    // Subtitles must never overlap: at least MIN_GAP_MS between neighbours. All
    // timing is kept on the frame grid (round UP to the fps frame, 40ms @ 25fps).
    const MIN_GAP_MS = 60;
    function roundUpToFrame(ms) {
        return Math.max(0, Math.ceil(ms / state.frameMs) * state.frameMs);
    }

    // Snap one subtitle's span to the frame grid, keeping it non-empty.
    function snapSub(s) {
        if (!s) return;
        s.startMs = roundUpToFrame(s.startMs);
        s.endMs = roundUpToFrame(s.endMs);
        if (s.endMs <= s.startMs) s.endMs = roundUpToFrame(s.startMs + 100);
    }

    // Snap EVERY subtitle to the frame grid and enforce the minimum gap across
    // the whole list. Run on load and whenever the frame rate changes, so a file
    // never shows off-grid timecodes like 00:01:09,032 before it is hand-edited.
    // Rounding up an end can collide with the next start, so gaps are re-checked
    // afterwards; the current subtitle's end gives way first (matching the
    // engine's ensureGapsBetweenSubtitles), and only if it cannot shrink is the
    // next start pushed later.
    function snapAllToFrameGrid() {
        for (const s of state.subs) snapSub(s);
        for (let i = 0; i < state.subs.length - 1; i++) separateAdjacent(i);
    }

    // Put subtitles i and i+1 on the grid with the minimum gap between them.
    // Unlike resolveNeighbors — which treats the edited subtitle as authoritative
    // and shifts its neighbours out of the way — this takes the gap out of the
    // EARLIER subtitle's end. That is what retiming from word timing needs: both
    // spans are derived from the words, and the outgoing cue is the one that
    // should end early rather than the incoming one starting late.
    function separateAdjacent(i) {
        const cur = state.subs[i];
        const nxt = state.subs[i + 1];
        if (!cur || !nxt) return;
        snapSub(cur); snapSub(nxt);
        const gap = roundUpToFrame(MIN_GAP_MS);
        if (cur.endMs + gap <= nxt.startMs) return;
        const shrunk = nxt.startMs - gap;
        if (shrunk >= cur.startMs + state.frameMs) {
            cur.endMs = shrunk;
        } else {
            nxt.startMs = roundUpToFrame(cur.endMs + gap);
            if (nxt.endMs <= nxt.startMs) nxt.endMs = roundUpToFrame(nxt.startMs + 100);
        }
    }

    // After a timing edit on subtitle i, re-align the affected range: round to
    // the frame grid, then shift the prev/next subtitles so the minimum gap holds
    // (moving a start earlier shifts the prev's end; moving an end later shifts the
    // next's start). Cascades outward so no overlap is ever introduced.

    function resolveNeighbors(i) {
        if (i < 0 || i >= state.subs.length) return;
        // Min gap rounded UP to the frame grid (60ms → 80ms @ 25fps), so the
        // gap between two grid-aligned boundaries stays a whole number of frames.
        const gap = roundUpToFrame(MIN_GAP_MS);
        const round = s => {
            s.startMs = roundUpToFrame(s.startMs);
            s.endMs = roundUpToFrame(s.endMs);
            if (s.endMs <= s.startMs) s.endMs = roundUpToFrame(s.startMs + 100);
        };
        // Snap the affected subtitles to the frame grid first.
        round(state.subs[i]);
        if (i > 0) round(state.subs[i - 1]);
        if (i < state.subs.length - 1) round(state.subs[i + 1]);
        // Backward pass: shift prev ends earlier to keep the gap before i.
        for (let k = i; k > 0; k--) {
            const cur = state.subs[k];
            const prev = state.subs[k - 1];
            if (prev.endMs + gap > cur.startMs) {
                const newEnd = cur.startMs - gap;
                if (newEnd >= prev.startMs + gap) {
                    prev.endMs = newEnd;
                } else {
                    // Prev can-t shrink further — push cur start later instead.
                    cur.startMs = prev.endMs + gap;
                    if (cur.endMs <= cur.startMs) cur.endMs = cur.startMs + gap;
                }
            }
        }
        // Forward pass: shift next starts later to keep the gap after i.
        for (let k = i; k < state.subs.length - 1; k++) {
            const cur = state.subs[k];
            const nxt = state.subs[k + 1];
            if (cur.endMs + gap > nxt.startMs) {
                nxt.startMs = cur.endMs + gap;
                if (nxt.endMs <= nxt.startMs) nxt.endMs = nxt.startMs + gap;
            }
        }
    }

    // ── Writing a manual timing edit back onto the word data ─────────────────
    // A hand-adjusted span has to reach the JSON word timings, or it only lives
    // on the cue: the next operation that derives a span from the words (a
    // split, a word move, a text edit) would silently restore the original
    // transcript timing and throw the adjustment away. So the first word is made
    // to start when the cue starts and the last to end when it ends.
    //
    // Tokens are REPLACED, never mutated in place: undo snapshots copy the line
    // arrays but share the token objects, so mutating one would rewrite history
    // along with the present.
    function syncSpanToWords(s) {
        if (!s || state.source !== 'json') return;
        const put = (arr, k, patch) => {
            const tok = arr[k];
            const base = (tok && typeof tok === 'object') ? tok : { t: String(tok), s: null, e: null };
            arr[k] = Object.assign({}, base, patch);
        };
        // First real word ← the cue's start.
        let done = false;
        for (const arr of [s.line1, s.line2]) {
            for (let k = 0; k < arr.length && !done; k++) {
                if (isDashToken(arr[k])) continue;
                put(arr, k, { s: s.startMs / 1000 });
                done = true;
            }
            if (done) break;
        }
        // Last real word ← the cue's end.
        done = false;
        for (const arr of [s.line2, s.line1]) {
            for (let k = arr.length - 1; k >= 0 && !done; k--) {
                if (isDashToken(arr[k])) continue;
                put(arr, k, { e: s.endMs / 1000 });
                done = true;
            }
            if (done) break;
        }
    }
    // A timing edit can shift a neighbour's boundary too (gap + grid), so the
    // whole affected range is written back, not just the edited cue.
    function syncSpanRange(i) {
        for (let k = i - 1; k <= i + 1; k++) {
            if (k >= 0 && k < state.subs.length) syncSpanToWords(state.subs[k]);
        }
    }

    // ── Nudge timing ─────────────────────────────────────────────────────────
    editor.nudge = function (which, deltaMs) {
        const s = editor.active();
        if (!s) return;
        commit();
        if (which === 'start') s.startMs = Math.max(0, s.startMs + deltaMs);
        else s.endMs = s.endMs + deltaMs;
        // Moving the start/end shifts the prev/next timing to keep the gap + grid.
        resolveNeighbors(state.active);
        syncSpanRange(state.active);
        toast(`Nudged ${which} ${deltaMs >= 0 ? '+' : ''}${Math.round(deltaMs)}ms`);
        refreshAll();
        pushHistory();
    };

    // ── Delete ───────────────────────────────────────────────────────────────
    editor.remove = function () {
        if (!state.subs.length) return;
        commit();
        state.subs.splice(state.active, 1);
        renumber();
        if (state.active >= state.subs.length) state.active = state.subs.length - 1;
        toast('Subtitle deleted');
        refreshAll();
        pushHistory();
    };

    function renumber() { state.subs.forEach((s, i) => { s.id = String(i + 1); }); }

    // ── Undo / Redo ──────────────────────────────────────────────────────────
    editor.undo = function () {
        if (!undoStack.length) { toast('Nothing to undo'); return; }
        redoStack.push(snapshot());
        restore(undoStack.pop());
        toast('Undo');
        refreshAll();
        pushHistory();
    };
    editor.redo = function () {
        if (!redoStack.length) { toast('Nothing to redo'); return; }
        undoStack.push(snapshot());
        restore(redoStack.pop());
        toast('Redo');
        refreshAll();
        pushHistory();
    };

    // ── Edit mode (in-place text editing) ────────────────────────────────────
    let editMode = false;
    editor.isEditing = () => editMode;
    editor.enterEdit = function () { editMode = true; refreshAll(); };
    editor.exitEdit = function () { editMode = false; refreshAll(); };

    // Replace the current subtitle's text with a free-form string (split by
    // newlines, else re-split by visual width). The subtitle's span is kept, and
    // in JSON mode unchanged words keep their word timing (only words the user
    // actually changed / added lose their timing).
    editor.setText = function (raw) {
        const s = editor.active();
        if (!s) return;
        commit();
        const newWords = wordsOf(raw.replace(/\s+/g, ' ').trim());
        const oldToks = [...s.line1, ...s.line2].filter(t => !isDashToken(t));
        // Greedy sequential match: carry an old token's timing onto the new word
        // when the text matches (case + trailing punctuation tolerant).
        const norm = t => tokText(t).toLowerCase().replace(/[.,;:!?…"']+$/g, '');
        let oi = 0;
        const newToks = newWords.map(w => {
            for (let j = oi; j < oldToks.length; j++) {
                if (norm(oldToks[j]) === norm(w)) {
                    oi = j + 1;
                    const sTok = tokS(oldToks[j]), eTok = tokE(oldToks[j]);
                    return { t: w, s: sTok, e: eTok };
                }
            }
            return w;
        });
        const [l1, l2] = splitTokensLines(newToks);
        s.line1 = l1; s.line2 = l2;
        // The span survives the edit untouched, so pin it onto whatever the
        // first and last words now are. Otherwise editing the first word — which
        // drops its timing, or restores the transcript's original — would let a
        // later split or word move move a cue the user had already timed by hand.
        syncSpanToWords(s);
        editMode = false;
        toast('Text updated');
        refreshAll();
        pushHistory();
    };

    // ── Video control + sync loop ────────────────────────────────────────────
    editor.playPause = function () {
        if (!state.videoEl) { toast('Load a video first'); return; }
        if (state.videoEl.paused) {
            if (state.active >= 0) state.videoEl.currentTime = state.subs[state.active].startMs / 1000;
            state.videoEl.play();
        } else {
            state.videoEl.pause();
        }
    };
    // Play / pause WITHOUT seeking to the subtitle start — resumes wherever the
    // playhead currently is (Ctrl+Shift+Space).
    editor.playHere = function () {
        if (!state.videoEl) { toast('Load a video first'); return; }
        if (state.videoEl.paused) state.videoEl.play();
        else state.videoEl.pause();
    };
    editor.seekTo = function (i) { editor.setActive(i); };

    let rafId = null;
    function startLoop() {
        if (rafId) cancelAnimationFrame(rafId);
        let lastT = -1;
        const loop = () => {
            rafId = requestAnimationFrame(loop);
            const el = state.videoEl;
            if (!el) return;
            const t = el.currentTime * 1000;
            if (cb.renderFrame) cb.renderFrame(t);
            if (!el.paused && Math.abs(t - lastT) > 1) {
                lastT = t;
                const idx = state.subs.findIndex(s => t >= s.startMs && t <= s.endMs);
                if (idx >= 0 && idx !== state.active) {
                    state.active = idx;
                    if (cb.onSelectChange) cb.onSelectChange();
                    if (cb.renderSelect) cb.renderSelect();
                    if (cb.renderList) cb.renderList();
                    refreshWave();
                }
            }
        };
        rafId = requestAnimationFrame(loop);
    }

    // ── Serialisation ────────────────────────────────────────────────────────
    editor.srtText = function () {
        return state.subs
            .map(s => `${s.id}\n${SrtEngine.msToTime(s.startMs)} --> ${SrtEngine.msToTime(s.endMs)}\n${editor.subText(s)}`)
            .join('\n\n');
    };

    window.SrtEditor = editor;
})();