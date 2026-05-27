// ── Blob URLs for each part (revoked on re-render) ───────────────────────────
let _partBlobUrls = [];

function revokePartUrls() {
    _partBlobUrls.forEach(u => URL.revokeObjectURL(u));
    _partBlobUrls = [];
}

// ── Base name derived from input SRT ─────────────────────────────────────────
let _baseName = 'output';

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('input').addEventListener('input', handleInput);
    document.getElementById('maxChars').addEventListener('input', handleInput);
    document.getElementById('fileInput').addEventListener('change', handleFileInput);
});

// ── File input ────────────────────────────────────────────────────────────────
function handleFileInput(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('text/') && !file.name.endsWith('.srt')) {
        document.getElementById('error').textContent = 'Error: please choose an .srt or text file.';
        return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
        document.getElementById('error').textContent = 'Error: could not read file.';
    };
    reader.onload = e => {
        document.getElementById('input').value = e.target.result;
        _baseName = file.name.replace(/\.[^/.]+$/, '');
        handleInput();
    };
    reader.readAsText(file, 'UTF-8');
}

// ── Main handler ──────────────────────────────────────────────────────────────
function handleInput() {
    splitSRT();
}

// ── Core logic ────────────────────────────────────────────────────────────────
function splitSRT() {
    try {
        const rawInput = document.getElementById('input').value;
        const maxChars = parseInt(document.getElementById('maxChars').value, 10) || 1500;

        document.getElementById('error').textContent = '';
        revokePartUrls();

        if (!rawInput.trim()) {
            document.getElementById('parts-container').innerHTML = '';
            document.getElementById('summary').style.display = 'none';
            return;
        }

        const entries = parseSRT(rawInput);
        if (entries.length === 0) {
            document.getElementById('parts-container').innerHTML = '';
            document.getElementById('summary').style.display = 'none';
            return;
        }

        // Update suggested base name from content if not from a file
        if (_baseName === 'output') {
            _baseName = suggestBaseName(rawInput);
        }

        const chunks = buildChunks(entries, maxChars);
        renderParts(chunks, maxChars);
        renderSummary(entries.length, chunks);
    } catch (err) {
        console.error('Error in splitSRT:', err);
        document.getElementById('error').textContent = `Error: ${err.message}`;
    }
}

// ── Parse SRT into entry objects ──────────────────────────────────────────────
function parseSRT(raw) {
    const text = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const blocks = text.trim().split(/\n\n+/);
    const entries = [];

    for (const block of blocks) {
        const lines = block.split('\n');
        if (lines.length < 2) continue;

        // Find the timestamp line (may be at index 0 or 1)
        let tsIndex = -1;
        for (let i = 0; i < Math.min(lines.length, 3); i++) {
            if (lines[i].includes(' --> ')) { tsIndex = i; break; }
        }
        if (tsIndex === -1) continue;

        const [startTime, endTime] = lines[tsIndex].trim().split(' --> ');
        const text = lines.slice(tsIndex + 1).join('\n').trim();
        if (!text) continue;

        entries.push({ startTime: startTime.trim(), endTime: endTime.trim(), text });
    }

    // Stamp each entry with its 1-based global sequence number so chunks
    // continue numbering across parts instead of restarting from 1.
    entries.forEach((e, i) => { e.globalIndex = i + 1; });

    return entries;
}

// ── Serialise a chunk of entries as SRT (preserves global numbering) ──────────
function formatChunk(entries) {
    return entries
        .map(e => `${e.globalIndex}\n${e.startTime} --> ${e.endTime}\n${e.text}`)
        .join('\n\n');
}

// ── Split entries into chunks respecting maxChars ─────────────────────────────
function buildChunks(entries, maxChars) {
    const chunks = [];
    let current = [];

    for (const entry of entries) {
        const trial = [...current, entry];
        const size = formatChunk(trial).length;

        if (current.length > 0 && size > maxChars) {
            // Flush the current chunk and start a new one
            chunks.push(current);
            current = [entry];
        } else {
            current = trial;
        }
    }

    if (current.length > 0) chunks.push(current);
    return chunks;
}

// ── Render the output parts ───────────────────────────────────────────────────
function renderParts(chunks, maxChars) {
    const container = document.getElementById('parts-container');
    container.innerHTML = '';

    if (chunks.length === 0) return;

    // Track cumulative entry index for "entries N–M" labels
    let entryOffset = 0;

    chunks.forEach((chunk, idx) => {
        const srtText = formatChunk(chunk);
        const charCount = srtText.length;
        const overLimit = charCount > maxChars;
        const firstEntry = entryOffset + 1;
        const lastEntry = entryOffset + chunk.length;
        entryOffset = lastEntry;

        // Create blob URL for download
        const url = URL.createObjectURL(new Blob([srtText], { type: 'text/plain' }));
        _partBlobUrls.push(url);

        const block = document.createElement('div');
        block.className = 'part-block';
        block.innerHTML = `
            <div class="part-header">
                <span class="part-label">Part ${idx + 1} of ${chunks.length}</span>
                <span class="part-meta ${overLimit ? 'over-limit' : ''}">
                    ${charCount.toLocaleString()} chars${overLimit ? ' ⚠ exceeds limit' : ''} · subtitles ${firstEntry}–${lastEntry}
                </span>
                <button class="part-btn" data-copy-idx="${idx}" title="Copy to clipboard">Copy</button>
                <a class="part-btn" href="${url}" download="${_baseName}_part${idx + 1}.srt" title="Download as .srt">↓ Download</a>
            </div>
            <textarea class="part-textarea" readonly spellcheck="false">${escapeHtml(srtText)}</textarea>
        `;
        container.appendChild(block);
    });

    // Wire copy buttons
    container.querySelectorAll('[data-copy-idx]').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = parseInt(btn.dataset.copyIdx, 10);
            const textarea = container.querySelectorAll('.part-textarea')[idx];
            navigator.clipboard.writeText(textarea.value).then(() => {
                btn.textContent = 'Copied!';
                btn.classList.add('copied');
                setTimeout(() => {
                    btn.textContent = 'Copy';
                    btn.classList.remove('copied');
                }, 1800);
            }).catch(() => {
                // Fallback: select text in textarea
                textarea.select();
                document.execCommand('copy');
                btn.textContent = 'Copied!';
                btn.classList.add('copied');
                setTimeout(() => {
                    btn.textContent = 'Copy';
                    btn.classList.remove('copied');
                }, 1800);
            });
        });
    });
}

// ── Render summary info-box ───────────────────────────────────────────────────
function renderSummary(totalEntries, chunks) {
    const summaryEl = document.getElementById('summary');
    if (chunks.length === 0) {
        summaryEl.style.display = 'none';
        return;
    }
    const sizes = chunks.map(c => formatChunk(c).length);
    const maxSize = Math.max(...sizes);
    const minSize = Math.min(...sizes);
    summaryEl.innerHTML = `
        <p>
            <strong>Total subtitles:</strong> ${totalEntries}<br>
            <strong>Parts:</strong> ${chunks.length}<br>
            <strong>Largest part:</strong> ${maxSize.toLocaleString()} chars
            ${chunks.length > 1 ? `· <strong>Smallest:</strong> ${minSize.toLocaleString()} chars` : ''}
        </p>`;
    summaryEl.style.display = '';
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function suggestBaseName(raw) {
    const lines = raw.split('\n');
    for (const line of lines) {
        const t = line.trim();
        if (t && !/^\d+$/.test(t) && !/^\d{2}:\d{2}:\d{2}/.test(t)) {
            return t.substring(0, 40).replace(/[<>:"/\\|?*]/g, '_') || 'output';
        }
    }
    return 'output';
}

function escapeHtml(str) {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
