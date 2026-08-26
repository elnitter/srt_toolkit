document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('input').addEventListener('input', handleInput);
    document.getElementById('fileName').addEventListener('input', () => {
        _userEditedFileName = true;
        updateDownloadFilename();
    });
    document.getElementById('splitLines').addEventListener('change', handleInput);
    document.getElementById('ignoreLineBreaks').addEventListener('change', handleInput);

    // File chooser
    document.getElementById('fileInput').addEventListener('change', e => {
        const file = e.target.files[0];
        if (file) loadFile(file);
        e.target.value = ''; // allow re-selecting same file
    });

    // Drag & drop on the input textarea
    const inputTA = document.getElementById('input');
    inputTA.addEventListener('dragover', e => {
        e.preventDefault();
        inputTA.classList.add('drag-over');
    });
    inputTA.addEventListener('dragleave', () => inputTA.classList.remove('drag-over'));
    inputTA.addEventListener('drop', e => {
        e.preventDefault();
        inputTA.classList.remove('drag-over');
        const file = e.dataTransfer.files[0];
        if (file) loadFile(file);
    });

    // Report panel interactions
    document.getElementById('reportContent').addEventListener('click', e => {
        const entryLink = e.target.closest('.entry-link');
        if (entryLink) {
            scrollTextareaToEntry('input', entryLink.dataset.entry);
            scrollTextareaToEntry('output', entryLink.dataset.entry);
            return;
        }

        const checkSectionBtn = e.target.closest('.check-section-btn');
        if (checkSectionBtn) {
            e.preventDefault();
            const sKey = checkSectionBtn.dataset.sectionKey;
            _reportState.checkedSections.add(sKey);
            [..._reportState.checkedItems].filter(k => k.startsWith(`${sKey}:`))
                .forEach(k => _reportState.checkedItems.delete(k));
            _reportState.openSections.add('__checked__');
            if (_lastReport) updateReport(_lastReport);
            return;
        }

        const checkItemBtn = e.target.closest('.check-item-btn');
        if (checkItemBtn) {
            _reportState.checkedItems.add(checkItemBtn.dataset.itemKey);
            _reportState.openSections.add('__checked__');
            if (_lastReport) updateReport(_lastReport);
            return;
        }

        const revertItemBtn = e.target.closest('.revert-item-btn');
        if (revertItemBtn) {
            _revertedChanges.add(revertItemBtn.dataset.revertKey);
            _reportState.openSections.add('__reverted__');
            processSRT(); // re-run without applying this change
            return;
        }

        const restoreItemBtn = e.target.closest('.restore-item-btn');
        if (restoreItemBtn) {
            _revertedChanges.delete(restoreItemBtn.dataset.revertKey);
            processSRT(); // re-run with the change applied again
            return;
        }

        const uncheckSectionBtn = e.target.closest('.uncheck-section-btn');
        if (uncheckSectionBtn) {
            e.preventDefault();
            _reportState.checkedSections.delete(uncheckSectionBtn.dataset.sectionKey);
            if (_lastReport) updateReport(_lastReport);
            return;
        }

        const uncheckItemBtn = e.target.closest('.uncheck-item-btn');
        if (uncheckItemBtn) {
            _reportState.checkedItems.delete(uncheckItemBtn.dataset.itemKey);
            if (_lastReport) updateReport(_lastReport);
            return;
        }

        const clearCheckedBtn = e.target.closest('.clear-checked-btn');
        if (clearCheckedBtn) {
            e.preventDefault();
            _reportState.checkedSections.clear();
            _reportState.checkedItems.clear();
            if (_lastReport) updateReport(_lastReport);
            return;
        }
    });
});

const setBlobUrl = makeBlobUrlSetter();

// ── Filename edit tracking ────────────────────────────────────────────────────
// True once the user has manually typed in the filename field; prevents
// auto-suggestion from overwriting their choice on subsequent re-processes.
let _userEditedFileName = false;

// ── Report state (session-persistent across re-renders) ───────────────────────

const _reportState = {
    openSections: new Set(),
    checkedSections: new Set(),
    checkedItems: new Set(),
};
let _lastReport = null;

// Keys of changes the user has explicitly reverted, e.g. "periodAdded:42".
// Cleared whenever the input text changes; survives re-renders triggered by
// revert/restore clicks (those call processSRT() directly, not handleInput()).
const _revertedChanges = new Set();

// ── File loading ─────────────────────────────────────────────────────────────

function loadFile(file) {
    const reader = new FileReader();
    reader.onerror = () => {
        document.getElementById('error').textContent = 'Error: could not read file.';
    };
    reader.onload = e => {
        _userEditedFileName = false; // file load resets the suggestion
        document.getElementById('input').value = e.target.result;
        handleInput();
    };
    reader.readAsText(file, 'UTF-8');
}

// ── Input handling ────────────────────────────────────────────────────────────

function handleInput() {
    _revertedChanges.clear();
    processSRT();
    updateFileName();
}

function updateFileName() {
    if (!_userEditedFileName) {
        const fileNameInput = document.getElementById('fileName');
        fileNameInput.value = getSuggestedFileName(document.getElementById('input').value);
    }
    updateDownloadFilename();
}

function getSuggestedFileName(input) {
    const lines = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    let textLine = '';
    for (let i = 0; i < lines.length; i++) {
        if (/-->/.test(lines[i]) && i + 1 < lines.length) {
            textLine = lines[i + 1].trim();
            break;
        }
    }
    const fileName = textLine || 'output';
    return (fileName.substring(0, 50).replace(/[<>:"/\\|?*]/g, '_')) || 'output';
}

function updateDownloadFilename() {
    const downloadLink = document.getElementById('download');
    let fileName = document.getElementById('fileName').value.trim() || 'output';
    fileName = fileName.replace(/\.[^/.]+$/, '').replace(/[<>:"/\\|?*]/g, '_') || 'output';
    downloadLink.download = `${fileName}.srt`;
}

// ── Scroll textarea to entry ─────────────────────────────────────────────────

function scrollTextareaToEntry(textareaId, entryId) {
    const textarea = document.getElementById(textareaId);
    if (!textarea) return;
    const text = textarea.value;
    if (!text) return;

    const lines = text.split('\n');
    let charOffset = 0;
    let entryStartChar = -1;
    let entryEndChar = -1;

    for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim() === String(entryId)) {
            if (i + 1 < lines.length && /-->/.test(lines[i + 1])) {
                entryStartChar = charOffset;
                let j = i;
                while (j < lines.length && (j === i || lines[j].trim() !== '')) j++;
                entryEndChar = charOffset;
                for (let k = i; k < j; k++) entryEndChar += lines[k].length + 1;
                entryEndChar = Math.max(entryStartChar, entryEndChar - 1);
                break;
            }
        }
        charOffset += lines[i].length + 1;
    }

    if (entryStartChar === -1) return;

    textarea.setSelectionRange(entryStartChar, entryEndChar);
    const style = window.getComputedStyle(textarea);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.65;
    const linesBefore = text.substring(0, entryStartChar).split('\n').length - 1;
    textarea.scrollTop = Math.max(0, linesBefore * lineHeight - textarea.clientHeight / 3);
}

// The shared processing pipeline (parse, clean, two-line split, gaps, dashes)
// lives in ../shared/srt-engine.js. processSRT() above calls SrtEngine.processSRTText().

// ── Main processor ───────────────────────────────────────────────────────────

function processSRT() {
    try {
        const input = document.getElementById('input').value;
        const splitLines = document.getElementById('splitLines').checked;
        const ignoreLineBreaks = document.getElementById('ignoreLineBreaks').checked;

        if (!input.trim()) {
            document.getElementById('output').value = '';
            document.getElementById('summary').innerHTML = '';
            document.getElementById('download').style.display = 'none';
            document.getElementById('reportMeta').textContent = 'Paste an SRT file to see the report.';
            document.getElementById('reportContent').innerHTML = '<p class="report-placeholder">No content yet.</p>';
            return;
        }

        const { entries: processedEntries, report } = SrtEngine.processSRTText(input, {
            splitLines,
            ignoreLineBreaks,
            revert: _revertedChanges,
        });

        const outputText = processedEntries
            .map(e => `${e.id}\n${SrtEngine.msToTime(e.startMs)} --> ${SrtEngine.msToTime(e.endMs)}\n${e.text}`)
            .join('\n\n');

        document.getElementById('output').value = outputText;
        document.getElementById('error').textContent = '';
        updateSummary(processedEntries);
        updateReport(report);

        const downloadLink = document.getElementById('download');
        setBlobUrl(downloadLink, outputText);
        downloadLink.style.display = outputText ? 'inline-block' : 'none';
        updateDownloadFilename();

    } catch (error) {
        console.error('Error in processSRT:', error);
        document.getElementById('error').textContent = `Error: ${error.message}`;
    }
}

// ── Report rendering ─────────────────────────────────────────────────────────

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function entryBtn(id) {
    return `<button class="entry-link" data-entry="${id}">#${id}</button>`;
}

function snippet(text, max = 68) {
    const t = text.length > max ? text.substring(0, max) + '…' : text;
    return `<code class="report-code">${escapeHtml(t)}</code>`;
}

function buildSectionData(report) {
    const S = [];

    if (report.timingGapsFixed.length > 0) S.push({
        key: 'timingGaps', warn: false, revertable: true,
        title: `Timing gaps enforced (${report.timingGapsFixed.length})`,
        metaCount: report.timingGapsFixed.length,
        items: report.timingGapsFixed.map(g => ({
            key: g.id,
            html: `${entryBtn(g.id)} end adjusted: ${escapeHtml(g.oldEnd)} → ${escapeHtml(g.newEnd)}`,
        })),
    });

    if (report.whitespaceCleaned.length > 0) S.push({
        key: 'whitespace', warn: false, revertable: true,
        title: `Whitespace cleaned (${report.whitespaceCleaned.length})`,
        metaCount: report.whitespaceCleaned.length,
        items: report.whitespaceCleaned.map(w => ({
            key: w.id,
            html: `${entryBtn(w.id)} ${escapeHtml(w.issues.length ? w.issues.join(', ') : 'whitespace')}${snippet(w.sampleAfter)}`,
        })),
    });

    if (report.renumbered > 0) S.push({
        key: 'renumbered', warn: false,
        title: `Entries renumbered (${report.renumbered})`,
        metaCount: report.renumbered,
        items: [{ key: '0', html: `${report.renumbered} entries had out-of-sequence IDs — renumbered` }],
    });

    if (report.emptyRemoved > 0) S.push({
        key: 'emptyRemoved', warn: false,
        title: `Empty entries removed (${report.emptyRemoved})`,
        metaCount: report.emptyRemoved,
        items: [{ key: '0', html: `${report.emptyRemoved} entries with no text were removed` }],
    });

    if (report.commaContinuations.length > 0) S.push({
        key: 'commaCont', warn: false, revertable: true,
        title: `Comma/ellipsis continuations dashed (${report.commaContinuations.length})`,
        metaCount: report.commaContinuations.length,
        items: report.commaContinuations.map(c => ({
            key: c.id,
            html: `${entryBtn(c.id)} → ${entryBtn(c.nextId)} comma/ellipsis continuation${snippet(c.endLine)}${snippet(c.startLine)}`,
        })),
    });

    if (report.shortDuration.length > 0) S.push({
        key: 'shortDuration', warn: true,
        title: `Very short entries under 500ms (${report.shortDuration.length})`,
        metaCount: report.shortDuration.length,
        items: report.shortDuration.map(s => ({
            key: s.id,
            html: `${entryBtn(s.id)} ${s.ms}ms${snippet(s.text)}`,
        })),
    });

    if (report.voPrefix.length > 0) S.push({
        key: 'voPrefix', warn: true,
        title: `VO: prefix detected (${report.voPrefix.length})`,
        metaCount: report.voPrefix.length,
        items: report.voPrefix.map(v => ({
            key: v.id,
            html: `${entryBtn(v.id)}${snippet(v.text)}`,
        })),
    });

    if (report.duplicates.length > 0) S.push({
        key: 'duplicates', warn: true,
        title: `Duplicate entries (${report.duplicates.length})`,
        metaCount: report.duplicates.length,
        items: report.duplicates.map(d => ({
            key: d.id,
            html: `${entryBtn(d.id)} = duplicate of ${entryBtn(d.duplicateOf)}${snippet(d.text)}`,
        })),
    });

    if (report.periodAdded.length > 0) S.push({
        key: 'periodAdded', warn: true, revertable: true,
        title: `Period added — verify (${report.periodAdded.length})`,
        metaCount: report.periodAdded.length,
        items: report.periodAdded.map(p => ({
            key: p.id,
            html: `${entryBtn(p.id)} → ${entryBtn(p.nextId)} period added — please verify${snippet(p.lineFixed)}${snippet(p.startText)}`,
        })),
    });

    if (report.missingApostrophes.length > 0) S.push({
        key: 'missingApos', warn: true,
        title: `Possible missing apostrophes (${report.missingApostrophes.length})`,
        metaCount: report.missingApostrophes.length,
        items: report.missingApostrophes.map(m => ({
            key: m.id,
            html: `${entryBtn(m.id)} <em>${escapeHtml(m.words.join(', '))}</em>${snippet(m.context)}`,
        })),
    });

    if (report.longLines.length > 0) S.push({
        key: 'longLines', warn: true,
        title: `Lines over 60 characters (${report.longLines.length})`,
        metaCount: report.longLines.length,
        items: report.longLines.map(l => ({
            key: l.id,
            html: `${entryBtn(l.id)} ${l.len} chars${snippet(l.line)}`,
        })),
    });

    return S;
}

function renderSectionHtml(section) {
    const sKey = section.key;
    const isOpen = _reportState.openSections.has(sKey);
    const warnCls = section.warn ? ' report-warn' : '';
    const visibleItems = section.items.filter(item => {
        const fullKey = `${sKey}:${item.key}`;
        return !_reportState.checkedItems.has(fullKey) && !_revertedChanges.has(fullKey);
    });
    if (visibleItems.length === 0) return '';
    const itemsHtml = visibleItems.map(item => {
        const iKey = escapeHtml(`${sKey}:${item.key}`);
        const revertBtn = section.revertable
            ? `<button class="revert-item-btn" data-revert-key="${iKey}" title="Revert this change">↩</button>`
            : '';
        return `<li><button class="check-item-btn" data-item-key="${iKey}" title="Check off">✓</button>${revertBtn}<span class="item-body">${item.html}</span></li>`;
    }).join('');
    return `<details class="report-section${warnCls}" data-section-key="${escapeHtml(sKey)}"${isOpen ? ' open' : ''}><summary><span class="summary-label">${escapeHtml(section.title)}</span><button class="check-section-btn" data-section-key="${escapeHtml(sKey)}" title="Check off section">✓</button></summary><div class="report-section-body"><ul>${itemsHtml}</ul></div></details>`;
}

function renderCheckedZoneHtml(allSections) {
    const groups = [];
    for (const section of allSections) {
        const sKey = section.key;
        if (_reportState.checkedSections.has(sKey)) {
            groups.push({ section, items: section.items, fullSection: true });
        } else {
            const items = section.items.filter(item =>
                _reportState.checkedItems.has(`${sKey}:${item.key}`)
            );
            if (items.length > 0) groups.push({ section, items, fullSection: false });
        }
    }
    if (groups.length === 0) return '';

    const total = groups.reduce((s, g) => s + g.items.length, 0);
    const isOpen = _reportState.openSections.has('__checked__');

    const innerHtml = groups.map(({ section, items, fullSection }) => {
        const sKey = section.key;
        const itemsHtml = items.map(item => {
            const iKey = escapeHtml(`${sKey}:${item.key}`);
            return `<li class="checked-item"><button class="uncheck-item-btn" data-item-key="${iKey}" title="Restore">↩</button><span class="item-body">${item.html}</span></li>`;
        }).join('');
        const restoreBtn = fullSection
            ? `<button class="uncheck-section-btn" data-section-key="${escapeHtml(sKey)}" title="Restore section">↩</button>`
            : '';
        return `<div class="checked-group"><div class="checked-group-title"><span>${escapeHtml(section.title)}</span>${restoreBtn}</div><ul>${itemsHtml}</ul></div>`;
    }).join('');

    return `<details class="report-section report-checked-zone" data-section-key="__checked__"${isOpen ? ' open' : ''}><summary><span class="summary-label">Checked (${total})</span><button class="clear-checked-btn" title="Clear all checked">Clear all</button></summary><div class="report-section-body">${innerHtml}</div></details>`;
}

function renderRevertedZoneHtml(allSections) {
    const groups = [];
    for (const section of allSections) {
        if (!section.revertable) continue;
        const sKey = section.key;
        const items = section.items.filter(item =>
            _revertedChanges.has(`${sKey}:${item.key}`)
        );
        if (items.length > 0) groups.push({ section, items });
    }
    if (groups.length === 0) return '';

    const total = groups.reduce((s, g) => s + g.items.length, 0);
    const isOpen = _reportState.openSections.has('__reverted__');

    const innerHtml = groups.map(({ section, items }) => {
        const sKey = section.key;
        const itemsHtml = items.map(item => {
            const iKey = escapeHtml(`${sKey}:${item.key}`);
            return `<li class="checked-item"><button class="restore-item-btn" data-revert-key="${iKey}" title="Re-apply change">↺</button><span class="item-body">${item.html}</span></li>`;
        }).join('');
        return `<div class="checked-group"><div class="checked-group-title"><span>${escapeHtml(section.title)}</span></div><ul>${itemsHtml}</ul></div>`;
    }).join('');

    return `<details class="report-section report-reverted-zone" data-section-key="__reverted__"${isOpen ? ' open' : ''}><summary><span class="summary-label">Reverted (${total})</span></summary><div class="report-section-body">${innerHtml}</div></details>`;
}

function updateReport(report) {
    _lastReport = report;
    const contentEl = document.getElementById('reportContent');
    const metaEl = document.getElementById('reportMeta');

    // Capture open/closed state before replacing DOM
    contentEl.querySelectorAll('details[data-section-key]').forEach(d => {
        if (d.open) _reportState.openSections.add(d.dataset.sectionKey);
        else _reportState.openSections.delete(d.dataset.sectionKey);
    });

    const allSections = buildSectionData(report);

    let mainHtml = '';
    for (const section of allSections) {
        if (!_reportState.checkedSections.has(section.key)) {
            mainHtml += renderSectionHtml(section);
        }
    }
    const checkedHtml  = renderCheckedZoneHtml(allSections);
    const revertedHtml = renderRevertedZoneHtml(allSections);

    if (!mainHtml && !checkedHtml && !revertedHtml) {
        contentEl.innerHTML = '<p class="report-placeholder" style="padding:14px 16px">No issues found.</p>';
        metaEl.textContent = 'No issues found.';
        return;
    }

    contentEl.innerHTML = mainHtml + revertedHtml + checkedHtml;

    let fixCount = 0, warnCount = 0;
    for (const section of allSections) {
        if (_reportState.checkedSections.has(section.key)) continue;
        const n = section.items.filter(item => {
            const fullKey = `${section.key}:${item.key}`;
            return !_reportState.checkedItems.has(fullKey) && !_revertedChanges.has(fullKey);
        }).length;
        if (n === 0) continue;
        const count = section.items.length === 1 ? section.metaCount : n;
        if (section.warn) warnCount += count;
        else fixCount += count;
    }

    const parts = [];
    if (fixCount > 0) parts.push(`${fixCount} fix${fixCount !== 1 ? 'es' : ''}`);
    if (warnCount > 0) parts.push(`${warnCount} warning${warnCount !== 1 ? 's' : ''}`);
    metaEl.textContent = parts.join(', ') || (checkedHtml ? 'All checked.' : 'No issues found.');
}


// ── Summary ───────────────────────────────────────────────────────────────────

function updateSummary(processedEntries) {
    document.getElementById('summary').innerHTML =
        `<p><strong>Processed entries:</strong> ${processedEntries.length}</p>`;
}
