// SRT Manual Editor — main app.
// v1 (List + Focus) merged with v5 (command palette). Text-first, keyboard-driven:
//  - floating video (small, top-left)
//  - word-selectable two-line editor (click a word to set the break point)
//  - ← / → move the break point word-by-word
//  - ⌘K command palette for every action

(function () {
    'use strict';
    const $ = id => document.getElementById(id);

    // ── Renderers ────────────────────────────────────────────────────────────
    // A word in the main display moves OUT of the current subtitle, in the
    // direction of the line it sits on: line 1 takes the word and everything
    // before it back to the previous subtitle, line 2 takes the word and
    // everything after it on to the next.
    function makeWordChip(text, fullIdx, onLine1) {
        const w = document.createElement('span');
        w.className = 'me-word';
        w.textContent = wordText(text);
        w.title = onLine1
            ? 'Move this word and everything before it to the previous subtitle'
            : 'Move this word and everything after it to the next subtitle';
        w.onclick = () => (onLine1 ? SrtEditor.pushToPrevious(fullIdx) : SrtEditor.pushToNext(fullIdx));
        return w;
    }

    // Highlight the run a click would move, so the direction is visible first.
    // `inRun(hoveredIdx, idx)` decides membership.
    function bindRunHover(chips, inRun) {
        chips.forEach((w, k) => {
            w.addEventListener('mouseenter', () => chips.forEach((c, j) => c.classList.toggle('me-hot', inRun(k, j))));
            w.addEventListener('mouseleave', () => chips.forEach(c => c.classList.remove('me-hot')));
        });
    }

    const wordText = tok => (typeof tok === 'string') ? tok : String(tok.t);

    // ── 9:16 line-count PREVIEW (keys 3 / 4) ────────────────────────────────
    // A 16:9 caption is 2 lines everywhere in this tool — line1/line2 IS the
    // subtitle model (editing, undo, project files, the downloaded .srt all
    // read it directly). A 9:16 clip can carry more, shorter lines instead,
    // but that is a display choice for THIS preview only, not a redesign of
    // the model: it never touches `s.line1`/`s.line2`, undo, project export,
    // or `SrtEditor.srtText()` — the .srt you download is always the real
    // 2-line break. A WeakMap keyed by the sub OBJECT (not `s.id`, which is
    // just its position and gets renumbered by every split/merge/remove) is
    // the override store: it rides along for free on any operation that
    // mutates a sub in place (word push, force 1/2 lines, break move, JSON
    // retiming), and is naturally dropped — reverting to the normal 2-line
    // preview — whenever a sub is replaced by a new object (split, merge) or
    // the whole array is rebuilt (undo/redo, JSON rebuild). That's a feature,
    // not a bug: content that changed shape is worth re-deciding, not
    // silently carrying a stale line count.
    const vLineOverride = new WeakMap();

    // Reflow a flat word list into (up to) `n` lines, balanced by character
    // count. Each of the n-1 internal breaks independently targets its own
    // even share of the total length and snaps to the nearest word boundary,
    // rather than a single running greedy threshold — a greedy pass lets one
    // long word blow past several thresholds at once and under-fill the line
    // count, and produces lopsided lines. Two targets can snap to the same
    // boundary (very few words for `n`), which is why the result may have
    // fewer than `n` lines — there is no room to force more.
    function reflowLines(words, n) {
        const toks = words.map(wordText);
        if (!toks.length) return [];
        n = Math.min(n, toks.length);
        if (n <= 1) return [toks.join(' ')];
        const cum = []; // cum[i] = char offset at the END of word i (incl. its leading space)
        let running = 0;
        toks.forEach((w, i) => {
            running += w.length + (i > 0 ? 1 : 0);
            cum.push(running);
        });
        const total = cum[cum.length - 1];
        const breaks = new Set();
        for (let i = 1; i < n; i++) {
            const targetOffset = (total * i) / n;
            let bestIdx = 0, bestDiff = Infinity;
            for (let w = 0; w < cum.length - 1; w++) {
                const diff = Math.abs(cum[w] - targetOffset);
                if (diff < bestDiff) { bestDiff = diff; bestIdx = w; }
            }
            breaks.add(bestIdx);
        }
        const lines = [];
        let start = 0;
        Array.from(breaks).sort((a, b) => a - b).forEach(b => {
            lines.push(toks.slice(start, b + 1).join(' '));
            start = b + 1;
        });
        lines.push(toks.slice(start).join(' '));
        return lines;
    }

    // ── Neighbour previews (small + grey, above and below the screen) ───────
    // Clicking word k of the PREVIOUS subtitle pulls k and everything after it
    // into the current one; clicking word k of the NEXT subtitle pulls
    // everything up to and including k. Hovering highlights the run that would
    // move, so the direction is visible before committing to it.
    function renderNeighbour(el, sub, which) {
        el.innerHTML = '';
        el.classList.toggle('me-nb-empty', !sub);
        // The id badge and the words are separate flex children: the words then
        // lay out as one ordinary inline flow, so their spacing is the font's
        // own and not a per-chip margin.
        const idx = document.createElement('span');
        idx.className = 'me-nb-idx';
        idx.textContent = sub ? `#${sub.id}` : (which === 'prev' ? '↑' : '↓');
        el.appendChild(idx);
        const body = document.createElement('div');
        body.className = 'me-nb-text';
        el.appendChild(body);

        if (!sub) {
            body.textContent = which === 'prev' ? 'no previous subtitle' : 'no next subtitle';
            return;
        }
        // Rendered on the subtitle's own two lines, so the preview reads the way
        // the cue will. Words are separated by real spaces (the chips carry no
        // horizontal size of their own — see .me-nb-word) so the spacing is the
        // font's normal word spacing.
        const chips = [];
        const addLine = (tokens, offset) => {
            const row = document.createElement('div');
            row.className = 'me-nb-line';
            tokens.forEach((tok, k) => {
                if (k) row.appendChild(document.createTextNode(' '));
                const w = document.createElement('span');
                w.className = 'me-word me-nb-word';
                w.textContent = wordText(tok);
                w.title = which === 'prev'
                    ? 'Move this word and the rest of the subtitle into the current one'
                    : 'Move this word and everything before it into the current one';
                const full = offset + k;
                w.onclick = () => (which === 'prev' ? SrtEditor.pullFromPrevious(full) : SrtEditor.pullFromNext(full));
                row.appendChild(w);
                chips.push(w);
            });
            body.appendChild(row);
        };
        addLine(sub.line1, 0);
        if (sub.line2.length) addLine(sub.line2, sub.line1.length);
        // The run that would move: k..end for the previous, 0..k for the next.
        bindRunHover(chips, which === 'prev' ? (h, j) => j >= h : (h, j) => j <= h);
    }

    function renderNeighbours() {
        const i = SrtEditor.activeIndex();
        const subs = SrtEditor.subs();
        const has = i >= 0 && subs.length > 0;
        renderNeighbour($('prevSub'), has && i > 0 ? subs[i - 1] : null, 'prev');
        renderNeighbour($('nextSub'), has && i < subs.length - 1 ? subs[i + 1] : null, 'next');
    }

    // Autosave indicator. Every committed edit writes the session to
    // localStorage; showing when that last happened makes it checkable instead
    // of a matter of trust, and makes a failure impossible to miss.
    function renderSavedAt(ts) {
        const el = $('savedAt');
        if (!el) return;
        if (!ts) {
            el.textContent = '⚠ not saved';
            el.className = 'me-saved me-saved-bad';
            return;
        }
        const d = new Date(ts);
        const two = n => String(n).padStart(2, '0');
        el.textContent = `saved ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
        el.className = 'me-saved';
    }

    // JSON retiming state (T). Only shown for JSON imports — SRT word tokens
    // carry no timing, so there is nothing there for the toggle to switch off.
    function renderRetimeBadge() {
        const el = $('retimeBadge');
        if (!el) return;
        const show = SrtEditor.source() === 'json' && SrtEditor.count() > 0;
        el.classList.toggle('hidden', !show);
        if (!show) return;
        const on = SrtEditor.retiming();
        el.textContent = on ? '⏱ JSON retiming ON' : '⏱ JSON retiming OFF';
        el.classList.toggle('me-retime-on', on);
        el.classList.toggle('me-retime-off', !on);
        el.title = (on
            ? 'Splits and word moves follow the JSON word timing.'
            : 'Splits divide the span by text length; word moves keep the spans.')
            + ' Press T to toggle.';
    }

    // 9:16 line-count preview badge (3 / 4). Shown only while the ACTIVE
    // subtitle carries an override — see the note above `vLineOverride`.
    function renderVLineBadge() {
        const el = $('vlineBadge');
        if (!el) return;
        const s = SrtEditor.active();
        const n = s ? vLineOverride.get(s) : null;
        el.classList.toggle('hidden', !n);
        if (!n) return;
        el.textContent = `▤ ${n}-line preview`;
    }

    function renderSelect() {
        const s = SrtEditor.active();
        renderNeighbours();
        renderRetimeBadge();
        renderVLineBadge();
        if (!s) {
            $('focusTitle').textContent = 'No subtitle selected';
            $('focusTime').textContent = '';
            $('line1').textContent = '';
            $('line2').textContent = '';
            renderPreviewCaption(null);
            return;
        }
        $('focusTitle').textContent = `#${s.id}`;
        $('focusTime').textContent = SrtEditor.timecode(s);
        const l1 = $('line1'), l2 = $('line2');

        if (SrtEditor.isEditing()) {
            l1.innerHTML = ''; l2.innerHTML = '';
            if (!l1.parentElement.querySelector('textarea.me-edit-box')) {
                const ta = document.createElement('textarea');
                ta.className = 'me-edit-box';
                ta.value = SrtEditor.subText(s);
                ta.spellcheck = false;
                ta.addEventListener('keydown', e => {
                    e.stopPropagation();
                    if (e.key === 'Escape') { SrtEditor.exitEdit(); }
                    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); SrtEditor.setText(ta.value); }
                });
                l1.parentElement.insertBefore(ta, l1);
                ta.focus();
                ta.select();
            }
            return;
        }

        l1.innerHTML = ''; l2.innerHTML = '';
        l1.parentElement.querySelector('.me-edit-box')?.remove();
        // Each line's words highlight and move as their own run — line 1 back to
        // the previous subtitle, line 2 on to the next — so they get separate
        // hover groups rather than one list spanning the break.
        const c1 = s.line1.map((word, i) => { const w = makeWordChip(word, i, true); l1.appendChild(w); return w; });
        const c2 = s.line2.map((word, k) => { const w = makeWordChip(word, s.line1.length + k, false); l2.appendChild(w); return w; });
        bindRunHover(c1, (hovered, j) => j <= hovered);
        bindRunHover(c2, (hovered, j) => j >= hovered);
        if (!s.line1.length) l1.innerHTML = '<span class="me-nobrk">—</span>';
        if (!s.line2.length) l2.innerHTML = '<span class="me-nobrk">— (single line)</span>';
        renderPreviewCaption(s);
    }

    // The caption over the video is a preview, not a label: it has to break
    // exactly where the cue breaks, so it is drawn as the cue's own two lines
    // rather than as one string left to re-wrap at the window's width. (A single
    // `textContent` with a `\n` in it collapses to one line in HTML, which is
    // what made the old caption unable to show a bad line break at all.)
    function renderPreviewCaption(s) {
        const cap = $('floatCaption');
        if (!cap) return;
        cap.innerHTML = '';
        if (!s) return;
        const n = vLineOverride.get(s);
        const lines = n
            ? reflowLines([...s.line1, ...s.line2], n)
            : [s.line1, s.line2].filter(l => l && l.length).map(l => l.map(wordText).join(' '));
        lines.forEach(text => {
            const div = document.createElement('div');
            div.className = 'me-float-line';
            div.textContent = text;
            cap.appendChild(div);
        });
    }

    function renderList() {
        syncDensityUI();
        const subs = SrtEditor.subs();
        const active = SrtEditor.activeIndex();
        const list = $('list');
        list.innerHTML = '';
        if (!subs.length) {
            list.innerHTML = '<div class="me-list-empty">No subtitles</div>';
            $('count').textContent = '0 subtitles';
            return;
        }
        subs.forEach((s, i) => {
            const row = document.createElement('div');
            row.className = 'me-list-item' + (i === active ? ' me-active' : '');
            row.innerHTML =
                `<span class="me-idx">${s.id}</span>` +
                `<span class="me-txt">${SrtShell.escapeHtml(SrtEditor.subText(s).replace(/\n/g, ' / '))}</span>`;
            row.onclick = () => SrtEditor.setActive(i);
            list.appendChild(row);
        });
        const el = list.children[active];
        if (el) el.scrollIntoView({ block: 'nearest' });
        $('count').textContent = `${subs.length} subtitles`;
        updateToolbarLabels();
    }

    // Reflect loaded files on the toolbar buttons: "Load X…" when nothing is
    // loaded, "Replace X… <name>" when a file is present.
    function updateToolbarLabels() {
        const src = SrtEditor.source();
        const subsLoaded = (SrtEditor.subs() || []).length > 0;
        // One button for both formats; once something is loaded it names the
        // format actually in play so you can see which one you're replacing.
        const srtBtn = $('loadSrtBtn'), srtName = $('srtName');
        srtBtn.textContent = subsLoaded
            ? (src === 'json' ? 'Replace JSON…' : 'Replace SRT…')
            : 'Load SRT/JSON…';
        if (srtName) srtName.classList.toggle('me-has', subsLoaded);

        const hasVid = !!SrtEditor.videoName();
        const vidBtn = $('loadVideoBtn'), vidName = $('videoName');
        vidBtn.textContent = hasVid ? 'Replace video…' : 'Load video…';
        if (vidName) {
            vidName.textContent = hasVid ? 'Last selected video: ' + SrtEditor.videoName() : '';
            vidName.classList.toggle('me-has', hasVid);
        }
    }

    // ── Zoomed waveform strip (verified via audio peaks) ────────────────────
    const WAVE_MARGIN = 500; // ms of context shown before/after the subtitle
    let waveView = null;     // { vs, ve } last drawn view range (for the playhead)

    function renderWave() {
        const t = SrtEditor.timingTarget();
        const targetEl = $('waveTarget');
        targetEl.textContent = `Editing: ${t}`;
        targetEl.className = 'me-wave-target ' + t;
        $('waveFrame').textContent = `frame: ${Math.round(SrtEditor.frameMs())} ms · F to change`;

        const wrap = $('waveWrap'), canvas = $('waveCanvas');
        const buf = SrtEditor.audioBuffer();
        const s = SrtEditor.active();
        if (!buf || !s || !wrap || !canvas) { wrap.classList.add('hidden'); waveView = null; return; }

        const dur = buf.duration * 1000;
        let vs = Math.max(0, s.startMs - WAVE_MARGIN);
        let ve = Math.min(dur, s.endMs + WAVE_MARGIN);
        waveView = { vs, ve };

        wrap.classList.remove('hidden');
        Waveform.draw(canvas, buf, {
            viewStartMs: vs, viewEndMs: ve,
            subStartMs: s.startMs, subEndMs: s.endMs,
            target: t,
        });
        $('waveRange').textContent = `${SrtEngine.msToTime(vs)} – ${SrtEngine.msToTime(ve)}`;
    }

    // Cheap playhead overlay — updated every rAF tick without redrawing the canvas.
    function renderFrame(t) {
        const playhead = $('wavePlayhead');
        if (!playhead || !waveView) return;
        const v = waveView;
        if (t < v.vs || t > v.ve) { playhead.style.display = 'none'; return; }
        playhead.style.display = 'block';
        playhead.style.left = `${((t - v.vs) / (v.ve - v.vs)) * 100}%`;
    }

    window.addEventListener('resize', () => SrtEditor.refreshWave());

    // Keep the quicksheet's top edge level with the main subtitle display top.
    function alignLegend() {
        const editor = document.querySelector('.me-editor');
        const legend = $('legend');
        const toggle = $('legendToggle');
        if (!editor || !legend) return;
        const top = Math.round(editor.getBoundingClientRect().top + window.scrollY);
        legend.style.top = top + 'px';
        if (toggle) toggle.style.top = top + 'px';
    }
    window.addEventListener('resize', alignLegend);

    // ── Command palette (from v5) ────────────────────────────────────────────
    const COMMANDS = [
        { label: 'Next subtitle', keys: ['↓', 'J'], fn: () => SrtEditor.next() },
        { label: 'Previous subtitle', keys: ['↑', 'K'], fn: () => SrtEditor.prev() },
        { label: 'Move break point right (word by word)', keys: ['→'], fn: () => SrtEditor.moveBreak(1) },
        { label: 'Move break point left (word by word)', keys: ['←'], fn: () => SrtEditor.moveBreak(-1) },
        { label: 'Re-apply the line break (auto two-line split)', keys: ['R'], fn: () => SrtEditor.rebalanceLines() },
        { label: 'Force onto one line (whatever the length)', keys: ['1'], fn: () => SrtEditor.forceOneLine() },
        { label: 'Force onto two lines (whatever the length)', keys: ['2'], fn: () => SrtEditor.forceTwoLines() },
        { label: 'Preview onto 3 lines (9:16 only — preview, not the real break)', keys: ['3'], fn: () => setVLinePreview(3) },
        { label: 'Preview onto 4 lines (9:16 only — preview, not the real break)', keys: ['4'], fn: () => setVLinePreview(4) },
        { label: 'Split here into two subtitles', keys: ['Enter', 'S'], fn: () => SrtEditor.split() },
        { label: 'Merge with next subtitle', keys: ['M'], fn: () => SrtEditor.mergeNext() },
        { label: 'Merge with previous subtitle', keys: ['N'], fn: () => SrtEditor.mergePrevious() },
        { label: 'Move first word to previous subtitle', keys: ['P'], fn: () => SrtEditor.moveWordToPrevious() },
        { label: 'Move last word from previous subtitle', keys: ['Å'], fn: () => SrtEditor.moveWordFromPrevious() },
        { label: 'Move last word to next subtitle', keys: ['Æ'], fn: () => SrtEditor.moveWordToNext() },
        { label: 'Move first word from next subtitle', keys: ['Ø'], fn: () => SrtEditor.moveWordFromNext() },
        { label: 'Delete subtitle', keys: ['D', 'Delete'], fn: () => SrtEditor.remove() },
        { label: 'Play / pause video', keys: ['Space', 'Ctrl+Space'], fn: () => SrtEditor.playPause() },
        { label: 'Play / pause here (no seek)', keys: ['Ctrl+Shift+Space'], fn: () => SrtEditor.playHere() },
        { label: 'Nudge start earlier (-100ms)', keys: ['['], fn: () => SrtEditor.nudge('start', -100) },
        { label: 'Nudge start later (+100ms)', keys: ['{'], fn: () => SrtEditor.nudge('start', 100) },
        { label: 'Nudge end earlier (-100ms)', keys: [']'], fn: () => SrtEditor.nudge('end', -100) },
        { label: 'Nudge end later (+100ms)', keys: ['}'], fn: () => SrtEditor.nudge('end', 100) },
        { label: 'Nudge start earlier (1 frame)', keys: ['Z'], fn: () => SrtEditor.frameStep('start', -1) },
        { label: 'Nudge start later (1 frame)', keys: ['X'], fn: () => SrtEditor.frameStep('start', 1) },
        { label: 'Nudge end earlier (1 frame)', keys: ['C'], fn: () => SrtEditor.frameStep('end', -1) },
        { label: 'Nudge end later (1 frame)', keys: ['V'], fn: () => SrtEditor.frameStep('end', 1) },
        { label: 'Nudge start earlier (10 frames)', keys: ['⇧Z'], fn: () => SrtEditor.frameStep('start', -1, 10) },
        { label: 'Nudge start later (10 frames)', keys: ['⇧X'], fn: () => SrtEditor.frameStep('start', 1, 10) },
        { label: 'Nudge end earlier (10 frames)', keys: ['⇧C'], fn: () => SrtEditor.frameStep('end', -1, 10) },
        { label: 'Nudge end later (10 frames)', keys: ['⇧V'], fn: () => SrtEditor.frameStep('end', 1, 10) },
        { label: 'Set start to current video time', keys: ['I'], fn: () => SrtEditor.setBoundaryToCurrent('start') },
        { label: 'Set end to current video time', keys: ['O'], fn: () => SrtEditor.setBoundaryToCurrent('end') },
        { label: 'Toggle JSON retiming (splits + word moves)', keys: ['T'], fn: () => SrtEditor.toggleRetiming() },
        { label: 'Frame rate…', keys: ['F'], fn: () => openFrameRate() },
        { label: 'Subtitle length… (rebuilds every subtitle from the JSON)', keys: ['L'], fn: () => openDensity() },
        { label: 'Go to first subtitle', fn: () => SrtEditor.setActive(0) },
        { label: 'Go to last subtitle', fn: () => SrtEditor.setActive(SrtEditor.count() - 1) },
        { label: 'Edit subtitle text', keys: ['E'], fn: () => SrtEditor.enterEdit() },
        { label: 'Undo', keys: ['⌘Z'], fn: () => SrtEditor.undo() },
        { label: 'Redo', keys: ['⌘⇧Z', '⌘Y'], fn: () => SrtEditor.redo() },
        { label: 'Load SRT/JSON…', fn: () => document.getElementById('loadSrtBtn').click() },
        { label: 'Download SRT', fn: () => document.getElementById('downloadBtn').click() },
        { label: 'Export project (state + word timings)', fn: () => document.getElementById('exportProjectBtn').click() },
    ];

    let palSel = 0;
    function palItems() {
        const q = $('palInput').value.trim().toLowerCase();
        return COMMANDS.filter(c => !q || c.label.toLowerCase().includes(q));
    }
    function openPalette() {
        $('palOverlay').classList.remove('hidden');
        palSel = 0; $('palInput').value = ''; renderPalette(); $('palInput').focus();
    }
    function closePalette() { $('palOverlay').classList.add('hidden'); document.activeElement && document.activeElement.blur(); }
    function renderPalette() {
        const items = palItems();
        if (palSel >= items.length) palSel = 0;
        const list = $('palList'); list.innerHTML = '';
        items.forEach((c, i) => {
            const row = document.createElement('div');
            row.className = 'me-pal-item' + (i === palSel ? ' me-active' : '');
            row.innerHTML = `<span class="me-pal-label">${SrtShell.escapeHtml(c.label)}</span>` +
            (c.keys ? `<span class="me-pal-keys">${c.keys.map(k => `<kbd>${SrtShell.escapeHtml(k)}</kbd>`).join('')}</span>` : '');
            row.onclick = () => { c.fn(); closePalette(); };
            list.appendChild(row);
        });
    }
    function runPalette() {
        const items = palItems();
        const c = items[palSel];
        if (c) { c.fn(); closePalette(); }
    }
    function palCount() { return palItems().length; }
    function palItems() {
        const q = $('palInput').value.trim().toLowerCase();
        return COMMANDS.filter(c => !q || c.label.toLowerCase().includes(q));
    }

    $('palInput').addEventListener('input', () => { palSel = 0; renderPalette(); });
    $('palInput').addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'ArrowDown') { palSel = (palSel + 1) % palCount(); renderPalette(); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { palSel = (palSel - 1 + palCount()) % palCount(); renderPalette(); e.preventDefault(); }
        else if (e.key === 'Enter') runPalette();
        else if (e.key === 'Escape') closePalette();
    });

    // ── Frame-rate picker ────────────────────────────────────────────────────
    const FRAME_RATES = [
        { label: '23.976 fps', ms: 1000 / 23.976 },
        { label: '24 fps', ms: 1000 / 24 },
        { label: '25 fps (default)', ms: 40 },
        { label: '29.97 fps', ms: 1000 / 29.97 },
        { label: '30 fps', ms: 1000 / 30 },
    ];
    function renderFrameRates() {
        const cur = SrtEditor.frameMs();
        const list = $('frList'); list.innerHTML = '';
        FRAME_RATES.forEach(r => {
            const row = document.createElement('div');
            row.className = 'me-fr-item' + (Math.abs(r.ms - cur) < 0.01 ? ' me-active' : '');
            row.innerHTML = `<span>${r.label}</span><span class="me-fr-ms">${Math.round(r.ms)} ms</span>`;
            row.onclick = () => { SrtEditor.setFrameMs(r.ms); closeFrameRate(); };
            list.appendChild(row);
        });
    }
    function openFrameRate() { $('frOverlay').classList.remove('hidden'); renderFrameRates(); }
    function closeFrameRate() { $('frOverlay').classList.add('hidden'); }
    $('frOverlay').addEventListener('click', e => { if (e.target.id === 'frOverlay') closeFrameRate(); });

    // ── Wire up ──────────────────────────────────────────────────────────────
    SrtEditor.on({
        renderList,
        renderSelect,
        renderWave,
        renderFrame,
        onSelectChange: () => { if (SrtEditor.isEditing()) SrtEditor.exitEdit(); },
        // A project file carries its own option state — put it on the controls.
        onOptionsChanged: () => syncOptionUI(),
        onSaved: ts => renderSavedAt(ts),
        toast: msg => SrtShell.toast(msg),
    });

    SrtShell.setup({
        srtInput: 'srtInput', videoInput: 'videoInput', srtBtn: 'loadSrtBtn', videoBtn: 'loadVideoBtn',
        videoEl: 'video', downloadId: 'downloadBtn', projectId: 'exportProjectBtn', toastId: 'toast',
    });
    SrtShell.onVideoNameChanged = updateToolbarLabels;
    // Floating video: drag the corner to resize, drag elsewhere to move.
    SrtShell.makeFloating('floatVideo', 'floatVideoHandle');

    // ── Options: caption font size + alignment (display on top of the video) ──
    // The floating video's caption is a preview of the burned-in subtitle, sized
    // as a share of the frame HEIGHT so it scales with the frame at any window
    // size. The field is entered in **px against the engine's own 1080-tall
    // reference frame** — the same reference `SrtEngine.SPLIT_FONT` (48px) is
    // measured against — and converted here to the `cqh` that `--me-cap-fs`
    // actually carries, so the on-screen preview still scales correctly when
    // the floating video is resized. Defaults follow the clip's own shape:
    // centered at 48px (the engine's own line height) on 16:9, left-aligned and
    // larger (80px) on 9:16 so it clears a portrait player's chrome. Both
    // fields are editable, so either can be overridden.
    const CAP_REF_FRAME_H = 1080;
    const CAP_FS_KEY = 'srt-manual-editor-cap-font-px';
    const CAP_ALIGN_KEY = 'srt-manual-editor-cap-align';
    const CAP_ORIENT_KEY = 'srt-manual-editor-cap-orient';
    const CAP_DEFAULTS = {
        landscape: { fs: 48, align: 'center' },
        portrait: { fs: 80, align: 'left' },
    };
    const capFsEl = $('meCapFontSize');
    const capAlignEl = $('meCapAlign');
    // Which shape the current field values were set for — used so a resize or
    // a reload of the SAME shape of clip doesn't clobber a manual tweak; only
    // an actual change of orientation resets to that shape's default.
    let capOrient = null;

    function applyCaptionStyle() {
        const floatVideo = $('floatVideo');
        if (!floatVideo) return;
        const fs = (capFsEl && parseFloat(capFsEl.value)) || CAP_DEFAULTS.landscape.fs;
        const align = (capAlignEl && capAlignEl.value) || CAP_DEFAULTS.landscape.align;
        const cqh = (fs / CAP_REF_FRAME_H) * 100;
        floatVideo.style.setProperty('--me-cap-fs', cqh.toFixed(3) + 'cqh');
        floatVideo.style.setProperty('--me-cap-align', align);
        try {
            window.localStorage.setItem(CAP_FS_KEY, String(fs));
            window.localStorage.setItem(CAP_ALIGN_KEY, align);
        } catch (e) {}
    }

    function setCaptionOrientation(ratio) {
        const orient = ratio < 1 ? 'portrait' : 'landscape';
        if (orient === capOrient) return;
        capOrient = orient;
        const d = CAP_DEFAULTS[orient];
        if (capFsEl) capFsEl.value = d.fs;
        if (capAlignEl) capAlignEl.value = d.align;
        try { window.localStorage.setItem(CAP_ORIENT_KEY, orient); } catch (e) {}
        applyCaptionStyle();
    }

    // Keys 3 / 4 — set (or replace) the active subtitle's preview line count.
    // 9:16 only: on a landscape clip the real 2-line break is already what
    // ships, so there is nothing for a wider preview to demonstrate.
    function setVLinePreview(n) {
        if (capOrient !== 'portrait') { SrtShell.toast('3/4-line preview is for 9:16 video only'); return; }
        const s = SrtEditor.active();
        if (!s) return;
        if (vLineOverride.get(s) === n) { SrtShell.toast(`Already previewing ${n} lines`); return; }
        vLineOverride.set(s, n);
        renderVLineBadge();
        renderPreviewCaption(s);
        SrtShell.toast(`Previewing ${n} lines — preview only, the .srt is unaffected. Press 2 to clear.`);
    }
    // Key 2 also clears the preview override (see the forceTwoLines binding
    // below) — a real force to two lines should show two lines.
    function clearVLinePreview() {
        const s = SrtEditor.active();
        if (!s || !vLineOverride.has(s)) return;
        vLineOverride.delete(s);
        renderVLineBadge();
        renderPreviewCaption(s);
    }
    $('vlineBadge')?.addEventListener('click', clearVLinePreview);

    try {
        const savedFs = parseFloat(window.localStorage.getItem(CAP_FS_KEY));
        if (capFsEl && !isNaN(savedFs)) capFsEl.value = savedFs;
        const savedAlign = window.localStorage.getItem(CAP_ALIGN_KEY);
        if (capAlignEl && ['left', 'center', 'right'].includes(savedAlign)) capAlignEl.value = savedAlign;
        const savedOrient = window.localStorage.getItem(CAP_ORIENT_KEY);
        if (savedOrient === 'landscape' || savedOrient === 'portrait') capOrient = savedOrient;
    } catch (e) {}
    if (capFsEl && !capFsEl.value) capFsEl.value = CAP_DEFAULTS.landscape.fs;
    if (capAlignEl && !capAlignEl.value) capAlignEl.value = CAP_DEFAULTS.landscape.align;
    if (capFsEl) capFsEl.addEventListener('input', applyCaptionStyle);
    if (capAlignEl) capAlignEl.addEventListener('change', applyCaptionStyle);
    applyCaptionStyle();

    // Lock the preview frame to the file's own shape as soon as the browser
    // knows it, so a 9:16 clip gets a tall window instead of black bars inside a
    // landscape box. `loadedmetadata` fires again for every new file, and the
    // portrait class it sets is what lifts the caption clear of player chrome.
    $('video').addEventListener('loadedmetadata', () => {
        const v = $('video');
        if (v.videoWidth > 0 && v.videoHeight > 0) {
            const ratio = v.videoWidth / v.videoHeight;
            SrtShell.lockAspect('floatVideo', ratio);
            setCaptionOrientation(ratio);
        }
    });

    SrtShell.renderLegend('legendBody', [
        { title: 'Navigate', keys: [
            ['← / →', 'move break point'], ['R', 're-apply the line break'],
            ['1 / 2', 'force one / two lines'],
            ['3 / 4', '9:16 only: preview 3 / 4 lines (not the real break)'],
            ['↓ / ↑ or J / K', 'next / prev subtitle'],
            ['Enter / S', 'split subtitle'],
        ]},
        { title: 'Edit', keys: [
            ['E', 'edit text'], ['M / N', 'merge next / prev'],
            ['P / Å', 'move word to/from prev'], ['Ø / Æ', 'move word to/from next'],
            ['click line 1 / 2', 'push that word + its run to prev / next'],
            ['click a grey box', 'pull that word + its run back in'],
        ]},
        { title: 'Timing', keys: [
            ['T', 'JSON retiming on / off'],
            ['I / O', 'set start/end to video time'],
            ['Z / X', 'nudge start ±1 frame'], ['C / V', 'nudge end ±1 frame'],
            ['⇧Z/X/C/V', 'nudge ±10 frames'],
            ['Ctrl+Shift+Space', 'play / pause here'],
        ]},
        { title: 'Global', keys: [
            ['⌘Z / ⌘⇧Z', 'undo / redo'], ['⌘K', 'all commands'],
        ]},
    ]);
    SrtShell.bindLegendToggle('legendToggle', 'legendClose', 'legend');

    // ── Options: editor font size (main subtitle display only) ────────────
    // The display is sized around a reference line: this exact string fills the
    // screen edge to edge, so anything that fits on one line here is a legal
    // subtitle line. The size is measured rather than hard-coded, because the
    // word chips carry fixed padding that does not scale with the font — width
    // is linear in font size but has a constant offset, so two probes are
    // enough to solve for the size that fits exactly.
    const SCREEN_REF_LINE = 'Alle barn i Norge har gjennom Barnekonvensjonen rett på beskytte1';
    // The reference line is fitted to 95% of the available column width — at the
    // full width the frame read slightly too wide.
    const REF_WIDTH_FACTOR = 0.95;

    // Width of the reference line rendered as real word chips at `fontPx`.
    function measureRefWidth(fontPx) {
        const editor = document.querySelector('.me-editor');
        if (!editor) return 0;
        const probe = document.createElement('div');
        probe.className = 'me-line';
        probe.style.cssText =
            'position:absolute;left:-9999px;top:0;width:auto;max-width:none;white-space:nowrap;visibility:hidden';
        probe.style.fontSize = fontPx + 'px';
        SCREEN_REF_LINE.split(' ').forEach(t => {
            const w = document.createElement('span');
            w.className = 'me-word';
            w.textContent = t;
            probe.appendChild(w);
        });
        editor.appendChild(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        return width;
    }

    // Space a subtitle line may occupy inside the screen frame.
    function availableLineWidth() {
        const editor = document.querySelector('.me-editor');
        const screen = $('screen');
        if (!editor || !screen) return 0;
        const es = getComputedStyle(editor);
        const content = editor.clientWidth - parseFloat(es.paddingLeft || 0) - parseFloat(es.paddingRight || 0);
        const ss = getComputedStyle(screen);
        const chrome = parseFloat(ss.paddingLeft || 0) + parseFloat(ss.paddingRight || 0)
            + parseFloat(ss.borderLeftWidth || 0) + parseFloat(ss.borderRightWidth || 0);
        return content - chrome;
    }

    function applyFontSize() {
        const editor = document.querySelector('.me-editor');
        if (!editor) return;

        const avail = availableLineWidth();
        if (avail > 0) {
            // width(f) = a·f + b — solve from two probes, then fit to `avail`.
            const w1 = measureRefWidth(40);
            const w2 = measureRefWidth(80);
            const a = (w2 - w1) / 40;
            const b = w1 - a * 40;
            let fontPx = a > 0 ? (avail * REF_WIDTH_FACTOR - b) / a : 34;
            // Clamp so a very wide monitor doesn't give a giant display and a
            // narrow one doesn't shrink to nothing. The frame is re-measured at
            // whatever size wins, so the reference line still fills it exactly.
            fontPx = Math.min(46, Math.max(15, fontPx));
            editor.style.setProperty('--me-font-px', fontPx.toFixed(2) + 'px');
            // Re-measure at the chosen size so the frame hugs the reference line
            // exactly — it stays the maximum width at every setting. Set on the
            // editor, not the screen, so the neighbour previews inherit it and
            // line up with the frame.
            editor.style.setProperty('--me-screen-w', Math.ceil(measureRefWidth(fontPx)) + 'px');
        }
    }

    applyFontSize();
    // Lato loads asynchronously — a size measured with the fallback font is
    // wrong, so re-fit once the real font is in.
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
        document.fonts.ready.then(applyFontSize).catch(() => {});
    }
    window.addEventListener('resize', applyFontSize);

    // ── Subtitle length: an action, not an option ─────────────────────────
    // The stop decides how much text the chunker puts in one subtitle, and it
    // only ever takes effect at import time — so "changing it" with a JSON
    // loaded means re-chunking the transcript from scratch and throwing away
    // every manual edit. It is therefore a toolbar ACTION opening a picker
    // (like the frame-rate dialog), not a setting parked in the quicksheet:
    // picking a row IS the commit, and the warning lives in the same dialog
    // rather than behind a second one.
    //
    // With no re-chunkable JSON in memory — an SRT is loaded, or the session was
    // restored from localStorage, which keeps the subtitles but not the source —
    // nothing can be rebuilt, so the dialog says so and the pick is simply saved
    // for the next import.
    const densityBtn = $('densityBtn');
    const densityBtnVal = $('densityBtnVal');

    // Can the picked stop actually rebuild something right now?
    function canRebuildNow() {
        return SrtEditor.source() === 'json' && SrtEditor.count() > 0 && SrtEditor.canRebuildJSON();
    }
    function syncDensityUI() {
        if (densityBtnVal) densityBtnVal.textContent = SrtEditor.densityLabel();
        const row = $('densityOptRow');
        if (row) row.classList.toggle('hidden', !SrtEditor.canRebuildJSON());
    }

    function renderDensityList() {
        const list = $('denList');
        if (!list) return;
        const cur = SrtEditor.density();
        list.innerHTML = '';
        SrtEditor.densityLevels().forEach(d => {
            const row = document.createElement('div');
            row.className = 'me-fr-item me-den-item' + (d.level === cur ? ' me-active' : '');
            row.dataset.level = String(d.level);
            row.innerHTML =
                `<span class="me-den-name">${SrtShell.escapeHtml(d.label)}</span>` +
                `<span class="me-den-note">${SrtShell.escapeHtml(d.note || '')}</span>`;
            row.onclick = () => pickDensity(d.level);
            list.appendChild(row);
        });
        // The consequence of a pick, stated before it is made.
        $('denMsg').innerHTML = canRebuildNow()
            ? `<strong>⚠ Picking a length rebuilds all ${SrtEditor.count()} subtitles from the JSON.</strong> ` +
              `Splits, merges, moved words, edited text and timing adjustments are lost, along with the ` +
              `undo history. This cannot be undone.`
            : `No transcript to rebuild from${SrtEditor.count() ? '' : ' yet'} — the length you pick applies to the next JSON import.`;
        $('denMsg').classList.toggle('me-den-warn', canRebuildNow());
    }
    function openDensity() { $('denOverlay').classList.remove('hidden'); renderDensityList(); }
    function closeDensity() { $('denOverlay').classList.add('hidden'); }

    function pickDensity(level) {
        closeDensity();
        if (level === SrtEditor.density() && !canRebuildNow()) return;
        const rebuild = canRebuildNow();
        SrtEditor.setDensity(level);
        syncDensityUI();
        if (rebuild) {
            const n = SrtEditor.rebuildFromJSON();
            SrtShell.toast(`Rebuilt ${n} subtitles — ${SrtEditor.densityLabel()}`);
        } else {
            SrtShell.toast(`${SrtEditor.densityLabel()} — applies to the next JSON import`);
        }
    }

    if (densityBtn) {
        syncDensityUI();
        densityBtn.addEventListener('click', openDensity);
        $('denCancel').addEventListener('click', closeDensity);
        $('denOverlay').addEventListener('click', e => {
            if (e.target.id === 'denOverlay') closeDensity();
        });
    }

    // ── Options: continuation dashes on/off ───────────────────────────────
    // Applies to the whole pipeline (load, split, merge, word move) and is
    // re-derived across the loaded subtitles immediately, so the effect is
    // visible without re-importing. Undoable, so no confirmation is needed.
    const dashEl = $('meDashes');
    if (dashEl) {
        dashEl.checked = SrtEditor.dashes();
        dashEl.addEventListener('change', () => SrtEditor.setDashes(dashEl.checked));
    }

    // The retiming badge is also the control — clicking it toggles, same as T.
    $('retimeBadge')?.addEventListener('click', () => SrtEditor.toggleRetiming());

    // Put the editor's option state onto the controls. Called when a load brings
    // its own options with it (a project file), not on every render.
    function syncOptionUI() {
        if (dashEl) dashEl.checked = SrtEditor.dashes();
        syncDensityUI();
    }

    SrtShell.bindKeys({
        'ArrowDown': () => SrtEditor.next(),
        'ArrowUp': () => SrtEditor.prev(),
        'j': () => SrtEditor.next(),
        'k': () => SrtEditor.prev(),
        'Enter': () => SrtEditor.split(),
        'ArrowRight': () => SrtEditor.moveBreak(1),
        'ArrowLeft': () => SrtEditor.moveBreak(-1),
        ' ': 'playPause',
        'm': 'mergeNext',
        'n': 'mergePrevious',
        'p': () => SrtEditor.moveWordToPrevious(),
        'å': () => SrtEditor.moveWordFromPrevious(),
        'ø': () => SrtEditor.moveWordFromNext(),
        'æ': () => SrtEditor.moveWordToNext(),
        's': 'split',
        'r': () => SrtEditor.rebalanceLines(),
        '1': () => SrtEditor.forceOneLine(),
        '2': () => { SrtEditor.forceTwoLines(); clearVLinePreview(); },
        '3': () => setVLinePreview(3),
        '4': () => setVLinePreview(4),
        't': () => SrtEditor.toggleRetiming(),
        'e': () => SrtEditor.enterEdit(),
        'Delete': 'remove',
        'd': 'remove',
        'i': () => SrtEditor.setBoundaryToCurrent('start'),
        'o': () => SrtEditor.setBoundaryToCurrent('end'),
        'z': () => SrtEditor.frameStep('start', -1),
        'x': () => SrtEditor.frameStep('start', 1),
        'c': () => SrtEditor.frameStep('end', -1),
        'v': () => SrtEditor.frameStep('end', 1),
        'Z': () => SrtEditor.frameStep('start', -1, 10),
        'X': () => SrtEditor.frameStep('start', 1, 10),
        'C': () => SrtEditor.frameStep('end', -1, 10),
        'V': () => SrtEditor.frameStep('end', 1, 10),
        'f': () => openFrameRate(),
        'l': () => openDensity(),
        ']': () => SrtEditor.nudge('end', -100),
        '[': () => SrtEditor.nudge('start', -100),
        '}': () => SrtEditor.nudge('end', 100),
        '{': () => SrtEditor.nudge('start', 100),
    });
    document.addEventListener('keydown', e => {
        if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
            e.preventDefault();
            if ($('palOverlay').classList.contains('hidden')) openPalette(); else closePalette();
            return;
        }
        // Undo / redo
        if ((e.metaKey || e.ctrlKey) && (e.key === 'z' || e.key === 'Z')) {
            e.preventDefault();
            if (e.shiftKey) SrtEditor.redo(); else SrtEditor.undo();
        }
        if ((e.metaKey || e.ctrlKey) && e.key === 'y') { e.preventDefault(); SrtEditor.redo(); }
        // Close overlays
        if (e.key === 'Escape') {
            if (!$('denOverlay').classList.contains('hidden')) { closeDensity(); e.preventDefault(); return; }
            if (!$('frOverlay').classList.contains('hidden')) { closeFrameRate(); e.preventDefault(); return; }
            if (!$('palOverlay').classList.contains('hidden')) { closePalette(); e.preventDefault(); return; }
        }
    });

    renderList();
    renderSelect();
    alignLegend();
    updateToolbarLabels();
    // Pointed at a file (`?json=…`, as the transcriber app does when it hands a
    // finished transcript over)? Load it, and say nothing about the last
    // session: the page was opened to work on this file, not to resume.
    const opening = SrtShell.openFromQuery();
    if (opening) {
        opening.then(() => { alignLegend(); updateToolbarLabels(); }).catch(() => {});
    }

    // On boot, default to starting a new session (editor starts empty). If a
    // previous session exists, show a dismissible banner below the header asking
    // whether to load it (naming the video file used) — but don't block.
    const savedVideo = SrtEditor.persistedVideoName?.();
    if (!opening && savedVideo !== null && savedVideo !== undefined) {
        const banner = $('resumeBanner');
        banner.classList.remove('hidden');
        const vn = savedVideo ? ` <span class="me-resume-video">${SrtShell.escapeHtml(savedVideo)}</span>` : 'the same subtitles';
        $('resumeMsg').innerHTML = `Do you want to load the last session, where you used${vn}?`;
        $('resumeLoad').onclick = () => {
            SrtEditor.restorePersisted();
            banner.classList.add('hidden');
            alignLegend();
            updateToolbarLabels();
        };
        $('resumeDismiss').onclick = () => { banner.classList.add('hidden'); alignLegend(); };
    }
})();