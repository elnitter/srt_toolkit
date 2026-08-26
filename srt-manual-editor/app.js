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
    function makeWordChip(text, fullIdx) {
        const w = document.createElement('span');
        w.className = 'me-word';
        w.textContent = text;
        w.title = 'Set break point after this word';
        w.onclick = () => SrtEditor.setBreakAt(fullIdx);
        return w;
    }

    function renderSelect() {
        const s = SrtEditor.active();
        if (!s) {
            $('focusTitle').textContent = 'No subtitle selected';
            $('focusTime').textContent = '';
            $('line1').textContent = '';
            $('line2').textContent = '';
            $('floatCaption').textContent = '';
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
        s.line1.forEach((word, i) => l1.appendChild(makeWordChip(word, i)));
        s.line2.forEach((word, k) => l2.appendChild(makeWordChip(word, s.line1.length + k)));
        if (!s.line1.length) l1.innerHTML = '<span class="me-nobrk">—</span>';
        if (!s.line2.length) l2.innerHTML = '<span class="me-nobrk">— (single line)</span>';
        $('floatCaption').textContent = SrtEditor.subText(s);
    }

    function renderList() {
        const subs = SrtEditor.subs();
        const active = SrtEditor.activeIndex();
        const list = $('list');
        list.innerHTML = '';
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
    }

    // ── Command palette (from v5) ────────────────────────────────────────────
    const COMMANDS = [
        { label: 'Next subtitle', fn: () => SrtEditor.next() },
        { label: 'Previous subtitle', fn: () => SrtEditor.prev() },
        { label: 'Move break point right (word by word)', fn: () => SrtEditor.moveBreak(1) },
        { label: 'Move break point left (word by word)', fn: () => SrtEditor.moveBreak(-1) },
        { label: 'Split here into two subtitles', fn: () => SrtEditor.split() },
        { label: 'Merge with next subtitle', fn: () => SrtEditor.mergeNext() },
        { label: 'Delete subtitle', fn: () => SrtEditor.remove() },
        { label: 'Play / pause video', fn: () => SrtEditor.playPause() },
        { label: 'Nudge start earlier (-100ms)', fn: () => SrtEditor.nudge('start', -100) },
        { label: 'Nudge start later (+100ms)', fn: () => SrtEditor.nudge('start', 100) },
        { label: 'Nudge end earlier (-100ms)', fn: () => SrtEditor.nudge('end', -100) },
        { label: 'Nudge end later (+100ms)', fn: () => SrtEditor.nudge('end', 100) },
        { label: 'Go to first subtitle', fn: () => SrtEditor.setActive(0) },
        { label: 'Go to last subtitle', fn: () => SrtEditor.setActive(SrtEditor.count() - 1) },
        { label: 'Edit subtitle text', fn: () => SrtEditor.enterEdit() },
        { label: 'Undo', fn: () => SrtEditor.undo() },
        { label: 'Redo', fn: () => SrtEditor.redo() },
        { label: 'Download SRT', fn: () => document.getElementById('downloadBtn').click() },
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
            row.innerHTML = `<span class="me-pal-label">${SrtShell.escapeHtml(c.label)}</span>`;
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

    // ── Wire up ──────────────────────────────────────────────────────────────
    SrtEditor.on({
        renderList,
        renderSelect,
        onSelectChange: () => { if (SrtEditor.isEditing()) SrtEditor.exitEdit(); },
        toast: msg => SrtShell.toast(msg),
    });

    SrtShell.setup({
        srtInput: 'srtInput', videoInput: 'videoInput', srtBtn: 'loadSrtBtn', videoBtn: 'loadVideoBtn',
        videoEl: 'video', downloadId: 'downloadBtn', toastId: 'toast',
    });
    // Floating video: drag the corner to resize, drag elsewhere to move.
    SrtShell.makeFloating('floatVideo', 'floatVideoHandle');

    SrtShell.renderLegend('legend', [
        ['← / →', 'move break point'], ['click word', 'split there'], ['Enter', 'split subtitle'],
        ['E', 'edit text'], ['M', 'merge with next'], ['Space', 'play / pause'],
        ['⌘Z / ⌘⇧Z', 'undo / redo'], ['⌘K', 'all commands'], ['Del', 'remove'],
    ]);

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
        's': 'split',
        'e': () => SrtEditor.enterEdit(),
        'Delete': 'remove',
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
    });

    renderList();
    renderSelect();
    // Restore a previous session from browser history/localStorage if present,
    // otherwise seed demo data.
    if (!SrtEditor.restorePersisted?.()) {
        SrtShell.seedDummy(true);
    }
})();