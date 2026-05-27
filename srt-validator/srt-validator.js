document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('input').addEventListener('input', handleInput);
    document.getElementById('fileInput').addEventListener('change', handleFileInput);
});

// ── File input ────────────────────────────────────────────────────────────────
function handleFileInput(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => { document.getElementById('error').textContent = 'Error: could not read file.'; };
    reader.onload = e => {
        document.getElementById('input').value = e.target.result;
        handleInput();
    };
    reader.readAsText(file, 'UTF-8');
}

function handleInput() {
    runValidation();
}

// ── Top-level orchestrator ────────────────────────────────────────────────────
function runValidation() {
    const rawInput = document.getElementById('input').value;
    document.getElementById('error').textContent = '';

    if (!rawInput.trim()) {
        document.getElementById('summary').style.display = 'none';
        document.getElementById('reportMeta').textContent = 'Paste an SRT file to begin.';
        document.getElementById('reportContent').innerHTML =
            '<p class="report-placeholder" style="padding:12px 14px">Paste or open an SRT file to validate it.</p>';
        return;
    }

    const { entries, parseErrors } = parseSRT(rawInput);
    const { errors, warnings, notes } = runChecks(entries, parseErrors);
    renderStats(entries);
    renderReport(errors, warnings, notes, entries.length);
}

// ── SRT Parser ────────────────────────────────────────────────────────────────
function parseSRT(raw) {
    const text = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const blocks = text.trim().split(/\n\n+/);
    const entries = [];
    const parseErrors = [];

    blocks.forEach((block, blockIdx) => {
        const lines = block.split('\n');
        if (!lines.some(l => l.trim())) return; // skip all-blank blocks

        // Locate the timestamp line (first line containing ' --> ')
        let tsIndex = -1;
        for (let i = 0; i < Math.min(lines.length, 4); i++) {
            if (lines[i].includes(' --> ')) { tsIndex = i; break; }
        }

        if (tsIndex === -1) {
            parseErrors.push({
                block: blockIdx + 1,
                message: 'Cannot find a timestamp line',
                raw: block.replace(/\n/g, ' ').substring(0, 80)
            });
            return;
        }

        const seqLine  = tsIndex > 0 ? lines[tsIndex - 1].trim() : null;
        const seqNum   = seqLine && /^\d+$/.test(seqLine) ? parseInt(seqLine, 10) : null;
        const tsLine   = lines[tsIndex].trim();
        const [startRaw, endRaw] = tsLine.split(' --> ');

        // Validate timestamp format  HH:MM:SS,mmm  (comma or period allowed)
        const TS_RE = /^\d{2}:\d{2}:\d{2}[,.]\d{3}$/;
        const validFormat = TS_RE.test(startRaw.trim()) && TS_RE.test((endRaw || '').trim());

        const startMs = validFormat ? timeToMs(startRaw.trim()) : NaN;
        const endMs   = validFormat ? timeToMs(endRaw.trim())   : NaN;

        const textLines = lines.slice(tsIndex + 1).filter(l => l.trim() !== '');
        const text = textLines.join('\n');

        entries.push({
            position:   entries.length + 1,   // 1-based order in file
            seqNum,                            // number written in the SRT (may be null)
            startTime:  (startRaw || '').trim(),
            endTime:    (endRaw   || '').trim(),
            startMs,
            endMs,
            text,
            textLines,
            validFormat
        });
    });

    return { entries, parseErrors };
}

// ── Validation checks ─────────────────────────────────────────────────────────
function runChecks(entries, parseErrors) {
    const errors   = [];
    const warnings = [];
    const notes    = [];

    // Parse-level errors
    parseErrors.forEach(e => {
        errors.push({ entry: null, msg: e.message, detail: e.raw });
    });

    const seenSeq = new Map(); // seqNum → position

    entries.forEach((entry, idx) => {
        const { position: pos, seqNum, startMs, endMs, text, textLines, validFormat } = entry;
        const tsStr = `${entry.startTime} → ${entry.endTime}`;

        // ── Errors ──────────────────────────────────────────────────────────

        if (!validFormat) {
            errors.push({ entry: pos, msg: 'Invalid timestamp format', detail: tsStr });
        }

        if (!isNaN(startMs) && !isNaN(endMs)) {
            if (endMs < startMs) {
                errors.push({ entry: pos, msg: 'End time is before start time', detail: tsStr });
            } else if (endMs === startMs) {
                errors.push({ entry: pos, msg: 'Zero-duration subtitle', detail: tsStr });
            }
        }

        if (seqNum !== null) {
            if (seenSeq.has(seqNum)) {
                errors.push({
                    entry: pos,
                    msg: `Duplicate sequence number ${seqNum}`,
                    detail: `Also at position ${seenSeq.get(seqNum)}`
                });
            } else {
                seenSeq.set(seqNum, pos);
            }
        }

        // ── Warnings ────────────────────────────────────────────────────────

        // Sequence number not matching position
        if (seqNum !== null && seqNum !== pos && !seenSeq.has(seqNum - 1 + 1)) {
            // Only warn if not already flagged as duplicate
            const isDup = errors.some(e => e.entry === pos && e.msg.startsWith('Duplicate'));
            if (!isDup && seqNum !== pos) {
                warnings.push({
                    entry: pos,
                    msg: `Sequence number ${seqNum} (expected ${pos})`,
                    detail: tsStr
                });
            }
        }

        if (!text.trim()) {
            warnings.push({ entry: pos, msg: 'Empty subtitle text', detail: tsStr });
        }

        // Chronological order of start times
        if (idx > 0 && !isNaN(startMs)) {
            const prev = entries[idx - 1];
            if (!isNaN(prev.startMs) && startMs < prev.startMs) {
                warnings.push({
                    entry: pos,
                    msg: 'Start time is earlier than previous subtitle',
                    detail: `${entry.startTime} < ${prev.startTime}`
                });
            }
        }

        // Overlap with next entry
        if (idx < entries.length - 1 && !isNaN(endMs)) {
            const next = entries[idx + 1];
            if (!isNaN(next.startMs) && endMs > next.startMs) {
                const overlapMs = endMs - next.startMs;
                warnings.push({
                    entry: pos,
                    msg: `Overlaps next subtitle by ${overlapMs} ms`,
                    detail: `ends ${entry.endTime}, next starts ${next.startTime}`
                });
            }
        }

        // Very short display time
        const dur = endMs - startMs;
        if (!isNaN(dur) && dur > 0 && dur < 700 && text.trim()) {
            warnings.push({
                entry: pos,
                msg: `Very short display time (${dur} ms)`,
                detail: trunc(text, 55)
            });
        }

        // ── Notes (style / guideline) ────────────────────────────────────────

        // Long lines (TV broadcast standard: 42 chars)
        textLines.forEach((line, li) => {
            const clean = stripTags(line);
            if (clean.length > 42) {
                notes.push({
                    entry: pos,
                    msg: `Line ${li + 1}: ${clean.length} chars (guideline: ≤42)`,
                    detail: trunc(line, 55)
                });
            }
        });

        // Too many lines
        if (textLines.length > 2) {
            notes.push({
                entry: pos,
                msg: `${textLines.length} lines per subtitle (guideline: ≤2)`,
                detail: trunc(text, 55)
            });
        }

        // Long duration
        if (!isNaN(dur) && dur > 7000) {
            notes.push({
                entry: pos,
                msg: `Long display time: ${(dur / 1000).toFixed(1)} s (guideline: ≤7 s)`,
                detail: tsStr
            });
        }

        // High reading speed (>20 chars/sec)
        if (!isNaN(dur) && dur > 0) {
            const cleanLen = stripTags(text).replace(/\s+/g, ' ').trim().length;
            const cps = cleanLen / (dur / 1000);
            if (cps > 20 && cleanLen > 8) {
                notes.push({
                    entry: pos,
                    msg: `Reading speed ${cps.toFixed(1)} chars/s (guideline: ≤20)`,
                    detail: trunc(text, 55)
                });
            }
        }

        // Unclosed HTML/formatting tags
        const openTags  = (text.match(/<[a-zA-Z][^/>\s]*[^>]*>/g)  || []).length;
        const closeTags = (text.match(/<\/[a-zA-Z][^>]*>/g) || []).length;
        if (openTags !== closeTags) {
            notes.push({
                entry: pos,
                msg: `Possibly unclosed formatting tag (${openTags} open, ${closeTags} close)`,
                detail: trunc(text, 55)
            });
        }

        // Large gap to next entry (>10 s)
        if (idx < entries.length - 1 && !isNaN(endMs)) {
            const next = entries[idx + 1];
            if (!isNaN(next.startMs)) {
                const gap = next.startMs - endMs;
                if (gap > 10000) {
                    notes.push({
                        entry: pos,
                        msg: `${(gap / 1000).toFixed(1)} s gap to next subtitle`,
                        detail: `${entry.endTime} → ${next.startTime}`
                    });
                }
            }
        }
    });

    return { errors, warnings, notes };
}

// ── Stats ─────────────────────────────────────────────────────────────────────
function renderStats(entries) {
    const panel = document.getElementById('summary');

    if (entries.length === 0) { panel.style.display = 'none'; return; }

    const validEntries = entries.filter(e => !isNaN(e.startMs) && !isNaN(e.endMs) && e.endMs > e.startMs);
    const durations    = validEntries.map(e => e.endMs - e.startMs);
    const totalCov     = durations.reduce((a, b) => a + b, 0);
    const avgDur       = durations.length ? totalCov / durations.length : 0;

    const textLens  = entries.map(e => stripTags(e.text).length);
    const avgChars  = textLens.reduce((a, b) => a + b, 0) / entries.length;
    const maxLen    = Math.max(...textLens);
    const maxEntry  = entries[textLens.indexOf(maxLen)];

    const minDur    = durations.length ? Math.min(...durations) : 0;
    const minEntry  = validEntries[durations.indexOf(minDur)];

    const firstStart = entries[0].startTime.replace(/[,.](\d{3})$/, '');
    const lastEnd    = entries[entries.length - 1].endTime.replace(/[,.](\d{3})$/, '');

    panel.innerHTML = `<div class="stats-grid">
        <div class="stat-item">
            <span class="stat-value">${entries.length}</span>
            <span class="stat-label">Subtitles</span>
        </div>
        <div class="stat-item">
            <span class="stat-value" style="font-size:0.85rem">${firstStart} → ${lastEnd}</span>
            <span class="stat-label">Time span</span>
        </div>
        <div class="stat-item">
            <span class="stat-value">${fmtDur(totalCov)}</span>
            <span class="stat-label">Total coverage</span>
        </div>
        <div class="stat-item">
            <span class="stat-value">${(avgDur / 1000).toFixed(2)} s</span>
            <span class="stat-label">Avg duration</span>
        </div>
        <div class="stat-item">
            <span class="stat-value">${Math.round(avgChars)}</span>
            <span class="stat-label">Avg chars / subtitle</span>
        </div>
        <div class="stat-item">
            <span class="stat-value">${maxLen} chars <small style="font-weight:400;font-size:0.75rem">(#${maxEntry.position})</small></span>
            <span class="stat-label">Longest subtitle</span>
        </div>
        ${minEntry ? `<div class="stat-item">
            <span class="stat-value">${minDur} ms <small style="font-weight:400;font-size:0.75rem">(#${minEntry.position})</small></span>
            <span class="stat-label">Shortest duration</span>
        </div>` : ''}
    </div>`;
    panel.style.display = '';
}

// ── Report panel ──────────────────────────────────────────────────────────────
function renderReport(errors, warnings, notes, totalEntries) {
    const meta    = document.getElementById('reportMeta');
    const content = document.getElementById('reportContent');

    // Meta line
    const parts = [];
    if (errors.length)   parts.push(`${errors.length} error${errors.length   > 1 ? 's' : ''}`);
    if (warnings.length) parts.push(`${warnings.length} warning${warnings.length > 1 ? 's' : ''}`);
    if (notes.length)    parts.push(`${notes.length} note${notes.length > 1 ? 's' : ''}`);
    meta.textContent = parts.length ? parts.join(' · ') : 'All clear';

    // Status badge
    let statusClass, statusText;
    if (errors.length) {
        statusClass = 'v-status-err';
        statusText  = `✗ ${errors.length} error${errors.length > 1 ? 's' : ''}` +
                      (warnings.length ? `, ${warnings.length} warning${warnings.length > 1 ? 's' : ''}` : '');
    } else if (warnings.length) {
        statusClass = 'v-status-warn';
        statusText  = `⚠ ${warnings.length} warning${warnings.length > 1 ? 's' : ''}, no errors`;
    } else {
        statusClass = 'v-status-ok';
        statusText  = '✓ No errors or warnings found';
    }

    let html = `<div class="v-status ${statusClass}" style="margin:10px 14px 4px">${esc(statusText)}</div>`;

    html += buildSection('Errors',   errors,   'report-error', errors.length   > 0);
    html += buildSection('Warnings', warnings, 'report-warn',  warnings.length > 0 && warnings.length <= 40);
    html += buildSection('Notes',    notes,    'report-note',  false);

    if (!errors.length && !warnings.length && !notes.length) {
        html += `<p style="padding:10px 14px;font-size:0.82rem;color:var(--text-muted)">
                    Nothing to report — the file looks clean.</p>`;
    }

    content.innerHTML = html;
}

function buildSection(title, items, cssClass, openByDefault) {
    if (items.length === 0) return '';

    const rows = items.map(item => {
        const badge = item.entry
            ? `<span class="issue-entry-badge">#${item.entry}</span>`
            : '';
        const detail = item.detail
            ? `<span class="issue-detail">${esc(item.detail)}</span>`
            : '';
        return `<li>
                    ${badge}
                    <span class="issue-body">
                        <span class="issue-msg">${esc(item.msg)}</span>
                        ${detail}
                    </span>
                </li>`;
    }).join('');

    return `<details class="report-section ${cssClass}" ${openByDefault ? 'open' : ''}>
                <summary>${esc(title)} <span style="opacity:0.6;font-weight:400">(${items.length})</span></summary>
                <div class="report-section-body"><ul>${rows}</ul></div>
            </details>`;
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function stripTags(str) {
    return str.replace(/<[^>]+>/g, '');
}

function trunc(str, max) {
    const s = str.replace(/\n/g, ' ');
    return s.length > max ? s.substring(0, max) + '…' : s;
}

function fmtDur(ms) {
    const s  = Math.round(ms / 1000);
    const h  = Math.floor(s / 3600);
    const m  = Math.floor((s % 3600) / 60);
    const sc = s % 60;
    if (h > 0)  return `${h}h ${m}m ${sc}s`;
    if (m > 0)  return `${m}m ${sc}s`;
    return `${sc}s`;
}

function esc(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
