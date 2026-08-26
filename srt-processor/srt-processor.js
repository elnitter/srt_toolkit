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

// ── Timecode helpers ─────────────────────────────────────────────────────────

function parseTimecode(timecode) {
    // Accept both ',' and '.' as ms separator
    const normalized = timecode.replace(/(\d{2}:\d{2}:\d{2})\.(\d{1,3})/g, '$1,$2');
    const parts = normalized.split(' --> ');
    if (parts.length !== 2) return null;
    const [s, e] = parts;
    return {
        start: s.trim(),
        end: e.trim(),
        startMs: timeToMs(s.trim()),
        endMs: timeToMs(e.trim()),
    };
}

// ── Robust SRT parser ────────────────────────────────────────────────────────

function parseSRTEntries(raw) {
    const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = text.split('\n');
    const entries = [];
    let i = 0;
    let renumbered = 0;
    let seq = 1;

    while (i < lines.length) {
        while (i < lines.length && lines[i].trim() === '') i++;
        if (i >= lines.length) break;

        if (!/^\d+\s*$/.test(lines[i])) { i++; continue; }
        const parsedId = parseInt(lines[i].trim(), 10);
        i++;

        if (i >= lines.length || !/-->/.test(lines[i])) continue;
        const timecode = lines[i].trim();
        i++;

        const textLines = [];
        while (i < lines.length) {
            if (lines[i].trim() === '') break;
            if (/^\d+\s*$/.test(lines[i]) && i + 1 < lines.length && /-->/.test(lines[i + 1])) break;
            textLines.push(lines[i]);
            i++;
        }

        if (parsedId !== seq) renumbered++;
        entries.push({ id: String(seq), timecode, text: textLines.join('\n') });
        seq++;
    }

    return { entries, renumbered };
}

// ── Editor shortcuts ─────────────────────────────────────────────────────────
//
// %%% — split this entry at the marker(s). Timing is divided proportionally
//       to the character count of each piece.
// %%  — force a line break in this caption (kept within the same entry).
// >>> — move text after the marker into the start of the next entry.
// <<< — move text before the marker into the end of the previous entry.
// Markers at the boundary (nothing to move, or no neighbour) are stripped.

function applyEditorShortcuts(entries) {
    // %%% — split entries, allocating time proportionally.
    const expanded = [];
    for (const e of entries) {
        if (!e.text.includes('%%%')) { expanded.push(e); continue; }
        const pieces = e.text.split(/%%%+/).map(p => p.trim()).filter(p => p.length > 0);
        if (pieces.length <= 1) {
            e.text = pieces[0] || '';
            if (e.text) expanded.push(e);
            continue;
        }
        const t = parseTimecode(e.timecode);
        if (!t) {
            e.text = pieces.join('\n');
            expanded.push(e);
            continue;
        }
        const total = pieces.reduce((s, p) => s + p.length, 0) || 1;
        const totalMs = Math.max(0, t.endMs - t.startMs);
        let acc = t.startMs;
        pieces.forEach((piece, idx) => {
            const isLast = idx === pieces.length - 1;
            const endMs = isLast ? t.endMs : acc + Math.round(totalMs * (piece.length / total));
            expanded.push({
                id: '',
                timecode: `${msToTime(acc)} --> ${msToTime(endMs)}`,
                text: piece,
            });
            acc = endMs;
        });
    }

    // >>> — push remainder into the next entry.
    for (let i = 0; i < expanded.length; i++) {
        const e = expanded[i];
        const idx = e.text.indexOf('>>>');
        if (idx === -1) continue;
        const before = e.text.slice(0, idx).replace(/\s+$/, '');
        const after = e.text.slice(idx + 3).replace(/^\s+/, '');
        e.text = before;
        if (after && i + 1 < expanded.length) {
            const nxt = expanded[i + 1];
            nxt.text = nxt.text.trim() === '' ? after : `${after} ${nxt.text.replace(/^\s+/, '')}`;
        }
    }

    // <<< — push start into the previous entry.
    for (let i = 0; i < expanded.length; i++) {
        const e = expanded[i];
        const idx = e.text.indexOf('<<<');
        if (idx === -1) continue;
        const before = e.text.slice(0, idx).replace(/\s+$/, '');
        const after = e.text.slice(idx + 3).replace(/^\s+/, '');
        e.text = after;
        if (before && i > 0) {
            const prev = expanded[i - 1];
            prev.text = prev.text.trim() === '' ? before : `${prev.text.replace(/\s+$/, '')} ${before}`;
        }
    }

    // %% — force a line break within this caption.
    // Runs after %%% splitting so that any leftover %% in the original text
    // (e.g. "a%%%b%%c") becomes a newline in its resulting piece.
    for (const e of expanded) {
        if (e.text.includes('%%')) {
            e.text = e.text.split('%%').join('\n');
        }
    }

    return expanded.filter(e => e.text.trim() !== '');
}

// ── Text cleaning ────────────────────────────────────────────────────────────

function cleanTextEntry(text) {
    let changed = false;
    const cleaned = text.split('\n').map(line => {
        const c = line
            .replace(/\u00A0/g, ' ')
            .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')
            .replace(/ {2,}/g, ' ')
            .trim();
        if (c !== line) changed = true;
        return c;
    }).join('\n');
    return { text: cleaned, changed };
}

function describeWhitespaceIssues(original) {
    const issues = new Set();
    for (const line of original.split('\n')) {
        if (/^ /.test(line)) issues.add('leading space');
        if (/ $/.test(line)) issues.add('trailing space');
        if (/ {2,}/.test(line)) issues.add('double space');
        if (/\u00A0/.test(line)) issues.add('non-breaking space');
        if (/[\u200B\u200C\u200D]/.test(line)) issues.add('zero-width char');
    }
    return [...issues];
}

function firstChangedPair(before, after) {
    const bl = before.split('\n');
    const al = after.split('\n');
    for (let i = 0; i < bl.length; i++) {
        if (bl[i] !== (al[i] || '')) return { before: bl[i], after: al[i] || '' };
    }
    return { before: bl[0], after: al[0] || '' };
}

// ── Apostrophe detection ─────────────────────────────────────────────────────

const MISSING_APOSTROPHE_WORDS = [
    'dont', 'cant', 'wont', 'didnt', 'doesnt', 'isnt', 'wasnt', 'werent',
    'couldnt', 'wouldnt', 'shouldnt', 'hadnt', 'hasnt', 'havent',
    'youre', 'youve', 'youll', 'youd',
    'theyre', 'theyve', 'theyll', 'theyd',
    'weve', 'thats', 'whats', 'whos',
];

function checkMissingApostrophes(text) {
    return MISSING_APOSTROPHE_WORDS.filter(w =>
        new RegExp(`\\b${w}\\b`, 'i').test(text)
    );
}

// ── Continuation helpers ─────────────────────────────────────────────────────

// All closing-quote characters that can legitimately follow sentence punctuation.
// Written as explicit Unicode escapes so the actual codepoints are unambiguous —
// pasting curly quotes into a regex character class silently folds them into
// their straight-quote lookalikes in most editors.
//   U+0022 "   straight double quote
//   U+0027 '   straight single quote / apostrophe
//   U+00AB «   left-pointing double angle quotation mark
//   U+00BB »   right-pointing double angle quotation mark
//   U+2018 '   left single quotation mark
//   U+2019 '   right single quotation mark
//   U+201A ‚   single low-9 quotation mark
//   U+201B ‛   single high-reversed-9 quotation mark
//   U+201C "   left double quotation mark
//   U+201D "   right double quotation mark
//   U+201E „   double low-9 quotation mark
//   U+201F ‟   double high-reversed-9 quotation mark
//   U+2039 ‹   single left-pointing angle quotation mark
//   U+203A ›   single right-pointing angle quotation mark
const CLOSING_QUOTE_RE = /["'«»‘’‚‛“”„‟‹›]+$/;

function endsWithSentencePunct(line) {
    const t = line.trim();
    // Strip any trailing quote characters before checking punctuation so that
    // lines ending with ."  ."  .'  !"  etc. are correctly recognised as
    // sentence endings and don't get a spurious extra period added.
    const stripped = t.replace(CLOSING_QUOTE_RE, '');
    return /[.?!:»«]$/.test(t) || /[-–—]$/.test(t) || /[.?!:]$/.test(stripped);
}

function endsWithContinuationPunct(line) {
    const t = line.trim();
    return /,$/.test(t) || /…$/.test(t) || /\.\.\.$/.test(t);
}

// ── Gap enforcement ──────────────────────────────────────────────────────────

function ensureGapsBetweenSubtitles(entries, report) {
    const gapMs = 80;
    for (let i = 0; i < entries.length - 1; i++) {
        const cur = entries[i];
        const nxt = entries[i + 1];
        const curT = parseTimecode(cur.timecode);
        const nxtT = parseTimecode(nxt.timecode);
        if (!curT || !nxtT) continue;

        if (curT.endMs > nxtT.startMs - gapMs) {
            const newEndMs = Math.max(nxtT.startMs - gapMs, curT.startMs + 200);
            if (newEndMs !== curT.endMs) {
                report.timingGapsFixed.push({ id: cur.id, oldEnd: curT.end, newEnd: msToTime(newEndMs) });
                if (!_revertedChanges.has(`timingGaps:${cur.id}`)) {
                    cur.timecode = `${curT.start} --> ${msToTime(newEndMs)}`;
                }
            }
        }
    }
    return entries;
}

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

        const report = {
            timingGapsFixed:   [],  // { id, oldEnd, newEnd }
            whitespaceCleaned: [],  // { id, issues: string[], sampleAfter: string }
            renumbered:        0,
            emptyRemoved:      0,
            shortDuration:     [],  // { id, ms, text: string }
            voPrefix:          [],  // { id, text: string }
            duplicates:        [],  // { id, duplicateOf, text: string }
            periodAdded:       [],  // { id, nextId, lineFixed: string, startText: string }
            commaContinuations:[],  // { id, nextId, endLine: string, startLine: string }
            missingApostrophes:[],  // { id, words: string[], context: string }
            longLines:         [],  // { id, len: number, line: string }
        };

        // PHASE 1: Parse
        const { entries: raw, renumbered } = parseSRTEntries(input);
        report.renumbered = renumbered;

        // PHASE 2: Remove empties + renumber
        let nonEmpty = raw.filter(e => e.text.trim() !== '');
        report.emptyRemoved = raw.length - nonEmpty.length;

        // PHASE 2.5: Editor shortcuts — %%% splits an entry, >>> pushes the
        // remainder into the next entry, <<< pushes the start into the previous.
        nonEmpty = applyEditorShortcuts(nonEmpty);
        nonEmpty.forEach((e, i) => { e.id = String(i + 1); });

        // PHASE 3: Clean + inspect (with final IDs)
        const processedEntries = [];
        for (const entry of nonEmpty) {
            const originalText = entry.text;
            const { text: cleaned, changed } = cleanTextEntry(entry.text);
            if (changed) {
                if (!_revertedChanges.has(`whitespace:${entry.id}`)) {
                    entry.text = cleaned;
                }
                const pair = firstChangedPair(originalText, cleaned);
                report.whitespaceCleaned.push({
                    id: entry.id,
                    issues: describeWhitespaceIssues(originalText),
                    sampleAfter: pair.after,
                });
            }

            if (/^VO:/i.test(entry.text.trim())) {
                report.voPrefix.push({ id: entry.id, text: entry.text.split('\n')[0].trim() });
            }

            const timing = parseTimecode(entry.timecode);
            if (timing) {
                const dur = timing.endMs - timing.startMs;
                if (dur < 500) {
                    report.shortDuration.push({
                        id: entry.id, ms: dur,
                        text: entry.text.replace(/\n/g, ' ').trim(),
                    });
                }
            }

            const missingApos = checkMissingApostrophes(entry.text);
            if (missingApos.length > 0) {
                report.missingApostrophes.push({
                    id: entry.id,
                    words: missingApos,
                    context: entry.text.replace(/\n/g, ' ').trim(),
                });
            }

            processedEntries.push(entry);
        }

        // PHASE 4: Line splitting
        for (const entry of processedEntries) {
            if (splitLines) {
                if (ignoreLineBreaks || !entry.text.includes('\n')) {
                    entry.text = splitTextIntoTwoLines(entry.text.replace(/\n/g, ' ').trim());
                }
            }
        }

        // PHASE 5: Long lines (after splitting)
        for (const entry of processedEntries) {
            let maxLen = 0;
            let longestLine = '';
            for (const l of entry.text.split('\n')) {
                if (l.trim().length > maxLen) {
                    maxLen = l.trim().length;
                    longestLine = l.trim();
                }
            }
            if (maxLen > 60) {
                report.longLines.push({ id: entry.id, len: maxLen, line: longestLine });
            }
        }

        // PHASE 6: Timing gaps
        ensureGapsBetweenSubtitles(processedEntries, report);

        // PHASE 7: Duplicates + continuation dashes
        for (let i = 0; i < processedEntries.length - 1; i++) {
            const cur = processedEntries[i];
            const nxt = processedEntries[i + 1];

            // Duplicate check
            const curFlat = cur.text.replace(/\n/g, ' ').trim();
            const nxtFlat = nxt.text.replace(/\n/g, ' ').trim();
            if (curFlat === nxtFlat) {
                report.duplicates.push({ id: nxt.id, duplicateOf: cur.id, text: curFlat });
            }

            // Continuation dashes
            const curLines = cur.text.split('\n');
            const nxtLines = nxt.text.split('\n');
            const lastLine = curLines[curLines.length - 1];
            const firstNxtLine = nxtLines[0];

            if (/[-–—]$/.test(lastLine.trim())) continue; // already dashed

            const isSentenceEnd = endsWithSentencePunct(lastLine);
            const isCommaCont = endsWithContinuationPunct(lastLine);
            const fc = firstNxtLine.trim()[0] || '';
            const startsLower = fc !== '' && fc === fc.toLowerCase() && isNaN(parseInt(fc));
            const startsDigit = !isNaN(parseInt(fc));
            const startsCap = /^[A-Z]/.test(firstNxtLine.trim());

            if (isCommaCont) {
                if (!_revertedChanges.has(`commaCont:${cur.id}`)) {
                    if (!/[-–—]$/.test(lastLine.trim())) curLines[curLines.length - 1] += ' –';
                    if (!/^[-–—]/.test(firstNxtLine.trim())) nxtLines[0] = '– ' + nxtLines[0].trim();
                    cur.text = curLines.join('\n');
                    nxt.text = nxtLines.join('\n');
                }
                report.commaContinuations.push({
                    id: cur.id, nextId: nxt.id,
                    endLine: curLines[curLines.length - 1],
                    startLine: nxtLines[0],
                });
            } else if (!isSentenceEnd && (startsLower || startsDigit)) {
                if (!/[-–—]$/.test(lastLine.trim())) curLines[curLines.length - 1] += ' –';
                if (!/^[-–—]/.test(firstNxtLine.trim())) nxtLines[0] = '– ' + nxtLines[0].trim();
                cur.text = curLines.join('\n');
                nxt.text = nxtLines.join('\n');
            } else if (!isSentenceEnd && startsCap) {
                // No sentence end + capital start → add period, flag for review
                if (!_revertedChanges.has(`periodAdded:${cur.id}`)) {
                    curLines[curLines.length - 1] = curLines[curLines.length - 1].trimEnd() + '.';
                    cur.text = curLines.join('\n');
                }
                report.periodAdded.push({
                    id: cur.id, nextId: nxt.id,
                    lineFixed: curLines[curLines.length - 1].trim(),
                    startText: firstNxtLine.trim(),
                });
            }
        }

        // PHASE 8: Output
        const outputText = processedEntries
            .map(e => `${e.id}\n${e.timecode}\n${e.text}`)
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

// ── Line splitter ─────────────────────────────────────────────────────────────
//
// Font: Lato 48px — matches Premiere Pro HD timeline at standard subtitle size.
// Rule: split as evenly as possible by visual width. When two adjacent splits
// are equally balanced, prefer the one where the second line is longer.
// Threshold: ~900 px ≈ 35–36 average Lato characters; shorter text is left alone.

const _SPLIT_FONT = '48px Lato, sans-serif';

function splitTextIntoTwoLines(text) {
    const words = text.split(' ').filter(w => w.length > 0);
    if (words.length <= 1) return text;

    const totalWidth = getTextWidth(words.join(' '), _SPLIT_FONT);
    if (totalWidth <= 900) return text;

    // Prefer breaks after punctuation (. , ! ? – —), but only when the
    // punctuation is followed by a single word (so "…, word" or "…. word"
    // hangs off the end of the line). If more words follow the punctuation,
    // don't force the break there — fall back to balancing the lines by
    // visual width instead.
    const punctRe = /[,.!?–—-]$/;
    const punctCandidates = [];
    for (let i = 2; i <= words.length - 2; i++) {
        const prev = words[i - 1];
        if (punctRe.test(prev) && words.length - i === 1) punctCandidates.push(i);
    }
    const candidates = punctCandidates.length > 0
        ? punctCandidates
        : Array.from({ length: words.length - 1 }, (_, k) => k + 1);

    let bestSplit = candidates[0];
    let bestScore = Infinity;

    for (const i of candidates) {
        const w1 = getTextWidth(words.slice(0, i).join(' '), _SPLIT_FONT);
        const w2 = getTextWidth(words.slice(i).join(' '), _SPLIT_FONT);
        // Primary: minimise visual imbalance.
        // Tiebreaker (+0.5): prefer second line >= first line when balance is equal.
        const score = Math.abs(w1 - w2) + (w1 > w2 ? 0.5 : 0);
        if (score < bestScore) {
            bestScore = score;
            bestSplit = i;
        }
    }

    return words.slice(0, bestSplit).join(' ') + '\n' + words.slice(bestSplit).join(' ');
}

// Run _testSplitLines() in the browser console to verify split behaviour.
function _testSplitLines() {
    const cases = [
        // Short — should NOT split
        'Yes.',
        'Hello there.',
        'Where are you going?',
        "I'm not sure about that.",
        'She told me to meet her there.',
        // Long — should split, second line >= first
        'She told me to meet her there tomorrow morning.',
        "She said she'd come back but nobody believed her.",
        'The negotiations have been ongoing for several weeks now.',
        "I can't believe what just happened to her yesterday.",
        'The quick brown fox jumps over the lazy dog.',
        'We need to discuss this matter before making any important decisions.',
        'In the beginning there was nothing and then suddenly everything changed.',
        // Tricky: odd word counts, long words
        'Congratulations on your outstanding achievement this year.',
        'She was absolutely certain that nobody would ever find out what happened.',
        'He walked into the room and immediately noticed something was wrong.',
    ];
    console.group('splitTextIntoTwoLines (48 px Lato)');
    for (const text of cases) {
        const result = splitTextIntoTwoLines(text);
        const parts = result.split('\n');
        if (parts.length === 2) {
            const w1 = getTextWidth(parts[0], _SPLIT_FONT);
            const w2 = getTextWidth(parts[1], _SPLIT_FONT);
            const diff = Math.round(w1 - w2);
            const flag = diff > 20 ? ' ⚠ first longer' : diff < -20 ? ' ← second longer' : '';
            console.log(`SPLIT  "${parts[0]}" / "${parts[1]}"  [${Math.round(w1)} / ${Math.round(w2)} px, Δ${diff > 0 ? '+' : ''}${diff}]${flag}`);
        } else {
            console.log(`KEEP   "${text}"  [${Math.round(getTextWidth(text, _SPLIT_FONT))} px]`);
        }
    }
    console.groupEnd();
}

// ── Summary ───────────────────────────────────────────────────────────────────

function updateSummary(processedEntries) {
    document.getElementById('summary').innerHTML =
        `<p><strong>Processed entries:</strong> ${processedEntries.length}</p>`;
}
