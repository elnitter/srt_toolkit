// ── Shared SRT pipeline engine ────────────────────────────────────────────────
// Single source of truth for the SRT auto-processing logic, used by both
// srt-processor and the srt-manual-editor suite. Edit it ONCE to change the
// pipeline everywhere.
//
// The engine is pure (no DOM except the canvas text-measurer). It reads raw
// SRT text, applies the full pipeline (parse → clean → editor markers →
// two-line split by visual width → gap enforcement → continuation dashes) and
// returns { entries, report }.
//
// Entry shape: { id, timecode, text, startMs, endMs }

// ── Time helpers ─────────────────────────────────────────────────────────────

function timeToMs(timeString) {
    const sep = timeString.includes(',') ? ',' : '.';
    const [time, ms] = timeString.split(sep);
    const [hours, minutes, seconds] = time.split(':').map(Number);
    return (hours * 3600 + minutes * 60 + seconds) * 1000 + Number(ms || 0);
}

function msToTime(ms) {
    const hours = Math.floor(ms / 3600000);
    const minutes = Math.floor((ms % 3600000) / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    const milliseconds = ms % 1000;
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')},${milliseconds.toString().padStart(3, '0')}`;
}

function parseTimecode(timecode) {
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
        const t = parseTimecode(timecode);
        entries.push({
            id: String(seq),
            timecode,
            text: textLines.join('\n'),
            startMs: t ? t.startMs : 0,
            endMs: t ? t.endMs : 0,
        });
        seq++;
    }

    return { entries, renumbered };
}

// ── Editor shortcuts (markers) ───────────────────────────────────────────────
// %%% split entry (timing proportional to char count) · %% force a line break
// >>> push remainder into next entry · <<< push start into previous entry.

function applyEditorShortcuts(entries) {
    const expanded = [];
    for (const e of entries) {
        if (!e.text.includes('%%%')) { expanded.push(e); continue; }
        const pieces = e.text.split(/%%%+/).map(p => p.trim()).filter(p => p.length > 0);
        if (pieces.length <= 1) {
            e.text = pieces[0] || '';
            if (e.text) expanded.push(e);
            continue;
        }
        const total = pieces.reduce((s, p) => s + p.length, 0) || 1;
        const totalMs = Math.max(0, e.endMs - e.startMs);
        let acc = e.startMs;
        pieces.forEach((piece, idx) => {
            const isLast = idx === pieces.length - 1;
            const endMs = isLast ? e.endMs : acc + Math.round(totalMs * (piece.length / total));
            expanded.push({
                id: '',
                timecode: `${msToTime(acc)} --> ${msToTime(endMs)}`,
                text: piece,
                startMs: acc,
                endMs,
            });
            acc = endMs;
        });
    }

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

    for (const e of expanded) {
        if (e.text.includes('%%')) e.text = e.text.split('%%').join('\n');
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

// ── Apostrophes ──────────────────────────────────────────────────────────────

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

// ── Continuation punctuation ─────────────────────────────────────────────────

const CLOSING_QUOTE_RE = /["'«»‘’‚‛“”„‟‹›]+$/;

function endsWithSentencePunct(line) {
    const t = line.trim();
    const stripped = t.replace(CLOSING_QUOTE_RE, '');
    return /[.?!:»«]$/.test(t) || /[-–—]$/.test(t) || /[.?!:]$/.test(stripped);
}

function endsWithContinuationPunct(line) {
    const t = line.trim();
    return /,$/.test(t) || /…$/.test(t) || /\.\.\.$/.test(t);
}

// ── Gap enforcement ──────────────────────────────────────────────────────────

function ensureGapsBetweenSubtitles(entries, stats, revert) {
    const gapMs = 80;
    for (let i = 0; i < entries.length - 1; i++) {
        const cur = entries[i];
        const nxt = entries[i + 1];
        if (cur.endMs > nxt.startMs - gapMs) {
            const newEndMs = Math.max(nxt.startMs - gapMs, cur.startMs + 200);
            if (newEndMs !== cur.endMs) {
                stats.timingGapsFixed.push({ id: cur.id, oldEnd: msToTime(cur.endMs), newEnd: msToTime(newEndMs) });
                if (!revert.has(`timingGaps:${cur.id}`)) cur.endMs = newEndMs;
            }
        }
    }
}

// ── Line splitting (visual width) ────────────────────────────────────────────
// Font Lato 48px, threshold ~900px. Split as evenly as possible by width; prefer
// second line >= first line on ties.

const SPLIT_FONT = '48px Lato, sans-serif';

function splitTextIntoTwoLines(text) {
    const words = text.split(' ').filter(w => w.length > 0);
    if (words.length <= 1) return text;

    const totalWidth = getTextWidth(words.join(' '), SPLIT_FONT);
    if (totalWidth <= 900) return text;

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
        const w1 = getTextWidth(words.slice(0, i).join(' '), SPLIT_FONT);
        const w2 = getTextWidth(words.slice(i).join(' '), SPLIT_FONT);
        const score = Math.abs(w1 - w2) + (w1 > w2 ? 0.5 : 0);
        if (score < bestScore) {
            bestScore = score;
            bestSplit = i;
        }
    }

    return words.slice(0, bestSplit).join(' ') + '\n' + words.slice(bestSplit).join(' ');
}

// ── Full pipeline ────────────────────────────────────────────────────────────
// options: { splitLines, ignoreLineBreaks, revert: Set<string> }
// Returns { entries, report } where report mirrors the srt-processor report data.

function processSRTText(input, options) {
    const opts = options || {};
    const splitLines = opts.splitLines !== false;
    const ignoreLineBreaks = !!opts.ignoreLineBreaks;
    const revert = opts.revert || new Set();

    const report = {
        timingGapsFixed:    [],
        whitespaceCleaned:  [],
        renumbered:         0,
        emptyRemoved:       0,
        shortDuration:      [],
        voPrefix:           [],
        duplicates:         [],
        periodAdded:        [],
        commaContinuations: [],
        missingApostrophes: [],
        longLines:          [],
    };

    const { entries: raw, renumbered } = parseSRTEntries(input);
    report.renumbered = renumbered;

    let nonEmpty = raw.filter(e => e.text.trim() !== '');
    report.emptyRemoved = raw.length - nonEmpty.length;

    nonEmpty = applyEditorShortcuts(nonEmpty);
    nonEmpty.forEach((e, i) => { e.id = String(i + 1); });

    const processedEntries = [];
    for (const entry of nonEmpty) {
        const originalText = entry.text;
        const { text: cleaned, changed } = cleanTextEntry(entry.text);
        if (changed) {
            if (!revert.has(`whitespace:${entry.id}`)) entry.text = cleaned;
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

        const dur = entry.endMs - entry.startMs;
        if (dur < 500) {
            report.shortDuration.push({ id: entry.id, ms: dur, text: entry.text.replace(/\n/g, ' ').trim() });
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

    // Two-line split
    for (const entry of processedEntries) {
        if (splitLines && (ignoreLineBreaks || !entry.text.includes('\n'))) {
            entry.text = splitTextIntoTwoLines(entry.text.replace(/\n/g, ' ').trim());
        }
    }

    // Long lines (after split)
    for (const entry of processedEntries) {
        let maxLen = 0, longestLine = '';
        for (const l of entry.text.split('\n')) {
            if (l.trim().length > maxLen) { maxLen = l.trim().length; longestLine = l.trim(); }
        }
        if (maxLen > 60) report.longLines.push({ id: entry.id, len: maxLen, line: longestLine });
    }

    ensureGapsBetweenSubtitles(processedEntries, report, revert);

    // Duplicates + continuation dashes
    for (let i = 0; i < processedEntries.length - 1; i++) {
        const cur = processedEntries[i];
        const nxt = processedEntries[i + 1];

        const curFlat = cur.text.replace(/\n/g, ' ').trim();
        const nxtFlat = nxt.text.replace(/\n/g, ' ').trim();
        if (curFlat === nxtFlat) report.duplicates.push({ id: nxt.id, duplicateOf: cur.id, text: curFlat });

        const curLines = cur.text.split('\n');
        const nxtLines = nxt.text.split('\n');
        const lastLine = curLines[curLines.length - 1];
        const firstNxtLine = nxtLines[0];

        if (/[-–—]$/.test(lastLine.trim())) continue;

        const isSentenceEnd = endsWithSentencePunct(lastLine);
        const isCommaCont = endsWithContinuationPunct(lastLine);
        const fc = firstNxtLine.trim()[0] || '';
        const startsLower = fc !== '' && fc === fc.toLowerCase() && isNaN(parseInt(fc));
        const startsDigit = !isNaN(parseInt(fc));
        const startsCap = /^[A-Z]/.test(firstNxtLine.trim());

        if (isCommaCont) {
            if (!revert.has(`commaCont:${cur.id}`)) {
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
            if (!revert.has(`commaCont:${cur.id}`)) {
                if (!/[-–—]$/.test(lastLine.trim())) curLines[curLines.length - 1] += ' –';
                if (!/^[-–—]/.test(firstNxtLine.trim())) nxtLines[0] = '– ' + nxtLines[0].trim();
                cur.text = curLines.join('\n');
                nxt.text = nxtLines.join('\n');
            }
        } else if (!isSentenceEnd && startsCap) {
            if (!revert.has(`periodAdded:${cur.id}`)) {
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

    return { entries: processedEntries, report };
}

// ── Export to global namespace (browser, no module system) ───────────────────

window.SrtEngine = {
    timeToMs, msToTime, parseTimecode, parseSRTEntries,
    cleanTextEntry, describeWhitespaceIssues, firstChangedPair,
    checkMissingApostrophes, endsWithSentencePunct, endsWithContinuationPunct,
    ensureGapsBetweenSubtitles, applyEditorShortcuts,
    splitTextIntoTwoLines, SPLIT_FONT, processSRTText,
    MISSING_APOSTROPHE_WORDS,
};