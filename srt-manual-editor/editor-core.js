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
    };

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
    function wordsOf(text) {
        return String(text).replace(/\s+/g, ' ').trim().split(' ').filter(w => w.length > 0);
    }
    function joinWords(arr) { return arr.join(' '); }

    // Split a flat string into two visual-width lines.
    function defaultBreak(text) {
        const two = SrtEngine.splitTextIntoTwoLines(text.replace(/\s+/g, ' ').trim());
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
        if (!l1.length || !l2.length) return;
        const firstLine = joinWords(l1).trim();
        const secondLine = joinWords(l2).trim();
        if (/[-–—]$/.test(l1[l1.length - 1])) return; // already dashed
        const isSentenceEnd = SrtEngine.endsWithSentencePunct(firstLine);
        const isCommaCont = SrtEngine.endsWithContinuationPunct(firstLine);
        const fc = secondLine[0] || '';
        const startsLower = fc !== '' && fc === fc.toLowerCase() && isNaN(parseInt(fc));
        const startsDigit = !isNaN(parseInt(fc));
        if (!isSentenceEnd && (isCommaCont || startsLower || startsDigit)) {
            l1[l1.length - 1] = l1[l1.length - 1] + ' –';
            l2[0] = '– ' + l2[0];
        }
    }

    // Renderer callbacks (set by each prototype) --------------------------------
    let cb = { renderList: null, renderSelect: null, renderFrame: null, toast: null, onSelectChange: null };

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
            return true;
        } catch (e) { return null; }
    }

    let historyEnabled = true;
    editor.enableHistory = (on) => { historyEnabled = !!on; };

    // Write current state to history (a new entry) + localStorage. Called after
    // every committed edit, not on navigation.
    function pushHistory() {
        if (!historyEnabled || !window.history || typeof window.history.pushState !== 'function') return;
        try {
            const data = serializeState();
            window.history.pushState({ srt: data }, '');
            try { window.localStorage.setItem(STORAGE_KEY, data); } catch (e) {}
        } catch (e) {}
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
        const { entries, report } = SrtEngine.processSRTText(raw, { splitLines: true });
        undoStack.length = 0;
        redoStack.length = 0;
        state.originalRaw = raw;
        state.subs = entries.map(e => {
            const [l1, l2] = defaultBreak(e.text);
            return { id: e.id, startMs: e.startMs, endMs: e.endMs, line1: l1, line2: l2 };
        });
        state.report = report;
        state.base = baseName || 'output';
        state.active = state.subs.length ? 0 : -1;
        if (state.videoEl && state.active >= 0) {
            state.videoEl.currentTime = state.subs[state.active].startMs / 1000;
        }
        refreshAll();
        // Establish the initial history entry (replace, not push).
        if (window.history && typeof window.history.replaceState === 'function') {
            try {
                window.history.replaceState({ srt: serializeState() }, '');
                try { window.localStorage.setItem(STORAGE_KEY, serializeState()); } catch (e) {}
            } catch (e) {}
        }
        return state.subs.length;
    };

    editor.setVideo = function (el) {
        state.videoEl = el;
        if (el) startLoop();
    };
    editor.setVideoName = function (name) {
        state.videoName = name || '';
        try { window.localStorage.setItem(STORAGE_KEY, serializeState()); } catch (e) {}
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
        state.frameMs = ms;
        toast(`Frame step = ${Math.round(ms)} ms`);
        refreshWave();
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
        if (which === 'start') s.startMs = Math.max(0, Math.min(t, s.endMs - 50));
        else s.endMs = Math.max(s.startMs + 50, t);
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
        s.line1 = l1; s.line2 = [];
        s.endMs = Math.max(cut, s.startMs + 100);

        const newSub = { id: '', startMs: s.endMs, endMs: Math.max(s.endMs + 100, newEnd), line1: l2, line2: [] };
        state.subs.splice(state.active + 1, 0, newSub);
        renumber();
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
        const [l1, l2] = defaultBreak(joinWords([...a.line1, ...a.line2, ...b.line1, ...b.line2]));
        const merged = { id: '', startMs: a.startMs, endMs: b.endMs, line1: l1, line2: l2 };
        commit();
        state.subs.splice(i, 2, merged);
        renumber();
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
        const [l1, l2] = defaultBreak(joinWords([...a.line1, ...a.line2, ...b.line1, ...b.line2]));
        const merged = { id: '', startMs: a.startMs, endMs: b.endMs, line1: l1, line2: l2 };
        commit();
        state.subs.splice(i - 1, 2, merged);
        renumber();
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
    const isDashToken = w => /^[–—]$/.test(String(w).trim());
    const realWordCount = s => [...s.line1, ...s.line2].filter(w => !isDashToken(w)).length;
    // Strip leading or trailing standalone-dash tokens from a word list.
    function stripLeadingDashes(arr) { while (arr.length && isDashToken(arr[0])) arr.shift(); return arr; }
    function stripTrailingDashes(arr) { while (arr.length && isDashToken(arr[arr.length - 1])) arr.pop(); return arr; }
    // Split a flat word list into two visual-width lines (dashes already removed).
    function setLines(s, tokens) {
        if (tokens.length <= 1) { s.line1 = tokens.slice(); s.line2 = []; return; }
        const two = SrtEngine.splitTextIntoTwoLines(tokens.join(' '));
        const lines = two.split('\n');
        s.line1 = wordsOf(lines[0]);
        s.line2 = lines.length > 1 ? wordsOf(lines[1]) : [];
    }
    // Re-derive the continuation dash across the boundary prevS → nextS.
    function ensureBoundaryDash(prevS, nextS) {
        const pa = prevS.line2.length ? prevS.line2 : prevS.line1;
        const nb = nextS.line1;
        if (!pa.length || !nb.length) return;
        stripTrailingDashes(pa);
        stripLeadingDashes(nb);
        if (!pa.length || !nb.length) return;
        const lastTok = pa[pa.length - 1];
        if (/[-–—]$/.test(lastTok)) return;
        const isSentenceEnd = SrtEngine.endsWithSentencePunct(pa.join(' '));
        const isCommaCont = SrtEngine.endsWithContinuationPunct(pa.join(' '));
        const fc = (nb[0] || '')[0];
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
        toast('Moved last word from previous subtitle');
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
        toast('Moved last word to next subtitle');
        refreshAll();
        pushHistory();
    };

    // ── Nudge timing ─────────────────────────────────────────────────────────
    editor.nudge = function (which, deltaMs) {
        const s = editor.active();
        if (!s) return;
        commit();
        if (which === 'start') s.startMs = Math.max(0, Math.min(s.startMs + deltaMs, s.endMs - 50));
        else s.endMs = Math.max(s.startMs + 50, s.endMs + deltaMs);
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
    // newlines, else re-split by visual width).
    editor.setText = function (raw) {
        const s = editor.active();
        if (!s) return;
        commit();
        const [l1, l2] = defaultBreak(raw.replace(/\s+/g, ' ').trim());
        s.line1 = l1; s.line2 = l2;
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