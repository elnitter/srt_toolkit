// ── Whisper SRT builder core ──────────────────────────────────────────────────
// Builds a "subtitle SRT" from a WhisperX `_transcript.json` + its `_transcript.srt`:
//
//   1. Match each SRT cue's text to a contiguous range of word-level timings
//      from the JSON (handles cues produced with `--max-subtitle-chars`, which
//      are sub-sequences of the JSON words).
//   2. If a cue's text would overflow two subtitle lines (visual width budget),
//      split it into chunks at grammatically sensible Norwegian break points
//      (sentence punctuation, commas, after "som", before "og" & other
//      conjunctions/subjunctions).
//   3. Time each resulting chunk from the first/last word's start/end. When a
//      chunk's word timings look implausible (very long word spans / big gaps),
//      fall back to distributing the cue's SRT span proportionally by word length.
//      Either way the cue is cut off `tailMaxS` (1.5 s) after the last spoken
//      word, so it never hangs over trailing silence.
//   4. Emit SRT and run it through the real shared `SrtEngine.processSRTText`
//      (two-line visual wrap, continuation dashes, 80 ms gaps) so the srt-processor
//      logic stays the single source of truth.
//
// Requires the browser shims set up by cli.js (window/document/getTextWidth and
// global.SrtEngine) to be loaded first.
'use strict';

const SrtEngine = global.SrtEngine;

const DEFAULTS = {
    maxLinePx:   900,   // one subtitle line's width budget (srt-engine SPLIT threshold)
    wordDurMax:  3.0,   // s; a word spanning longer than this is considered unreliable
    gapMax:      3.0,   // s; gap to the next word longer than this is considered unreliable
    // s; how long a cue may stay on screen after its last word is spoken. The
    // cue end is capped at (last spoken word's end + this). It only ever
    // SHORTENS a cue, so a chunk timed straight off its words — where the end
    // already IS the last word's end — is unaffected. It bites where the end
    // came from somewhere other than the words: the proportional fallback for
    // unreliable timings (which spans the whole synthetic cue) and words whose
    // `end` is missing, both of which otherwise leave the subtitle hanging over
    // the silence at the end of a transcript segment.
    tailMaxS:    1.5,
};

// ── Norwegian grammatical break points ────────────────────────────────────────
// Strong: sentence-ending punctuation — clean break, no continuation dash.
// Soft:   comma/colon/semicolon — continuation (dash added by srt-engine).
// After:  split AFTER this word (user: "som").
// Before: split BEFORE this word (user: "og") — conjunctions/subjunctions.

const STRONG_END   = new Set(['.', '?', '!']);
const SOFT_END     = new Set([',', ':', ';']);
const SPLIT_AFTER  = new Set(['som']);
const SPLIT_BEFORE = new Set([
    'og', 'men', 'eller', 'for', 'så', 'at', 'hvis', 'fordi', 'når', 'dersom',
    'mens', 'derfor', 'dessuten', 'likevel', 'altså', 'imidlertid', 'da',
    'siden', 'om', 'dermed', 'derved', 'samtidig', 'uansett', 'riktignok',
]);

function normWord(w) {
    return String(w || '').toLowerCase().replace(/[.,;:!?…"']+$/g, '').trim();
}

function grammarScore(i, words) {
    const cur     = wt(words[i]).trim();
    const curNorm = normWord(cur);
    const cEnd    = cur[cur.length - 1];
    const nxt     = wt(words[i + 1]).trim();
    const nxtNorm = normWord(nxt);

    let score = 0;
    if (cur === '...' || cur === '…' || cur === '.') score = 100;
    else if (STRONG_END.has(cEnd)) score = 100;
    else if (SOFT_END.has(cEnd))   score = 80;
    else if (SPLIT_AFTER.has(curNorm))  score = 70;
    else if (SPLIT_BEFORE.has(nxtNorm)) score = 60;

    // Penalties: avoid orphan single-word chunks at either end.
    if (i === 0) score -= 40;                                // chunk1 = one word
    if (words.length - (i + 1) === 1 && nxt.length <= 4) score -= 40;  // chunk2 = one short word
    return score;
}

// ── Width helpers ─────────────────────────────────────────────────────────────
// Words may be plain strings or stream entries ({word, ...}); `wt` normalizes.

function wt(w) {
    if (typeof w === 'string') return w;
    return String(w.word != null ? w.word : w.text || '').trim();
}

function textWidth(text) {
    return getTextWidth(text, SrtEngine.SPLIT_FONT);
}

function rangeWidth(words, a, b) {
    return textWidth(words.slice(a, b).map(wt).join(' '));
}

// ── Chunk splitting (minimum chunk count, then balance nudged by grammar) ─────
// Returns an array of word-arrays, each with total width <= 2 * maxLinePx.
//
// Chunk count comes first (don't fragment more than necessary). Within a given
// count each chunk aims at an EQUAL SHARE of the text still to be placed, which
// is what stops an early comma from yielding a three-word subtitle followed by a
// full one. Grammar is weighted heavily here (much more than in the engine's
// line split) because a chunk boundary is a *subtitle* boundary — breaking a
// phrase across two on-screen cues costs the viewer more than an uneven line.

// The bonus is measured in PIXELS of allowed deviation from the target chunk
// width, so it has to scale with the width budget — at a budget twice as wide, a
// fixed pixel bonus would carry half the influence and the boundaries would drift
// off the sentence ends. The constant is tuned at the standard two-line budget.
const CHUNK_GRAMMAR_PX_PER_POINT = 6.0;
const CHUNK_GRAMMAR_REF_BUDGET_PX = 1800;

function splitIntoChunks(words, maxLinePx) {
    const budget = 2 * maxLinePx;
    const grammarPx = CHUNK_GRAMMAR_PX_PER_POINT * (budget / CHUNK_GRAMMAR_REF_BUDGET_PX);
    const end = words.length;
    if (end === 0) return [];
    if (rangeWidth(words, 0, end) <= budget) return [words.slice()];

    const memo = new Map();

    function minCuts(start) {
        if (start >= end) return { cuts: [] };
        if (rangeWidth(words, start, end) <= budget) return { cuts: [] };
        if (memo.has(start)) return memo.get(start);

        const remaining = rangeWidth(words, start, end);
        let best = null;
        for (let i = start; i < end - 1; i++) {
            const chunkW = rangeWidth(words, start, i + 1);
            if (chunkW > budget) break;
            const sub = minCuts(i + 1);
            const ncuts = sub.cuts.length + 1;
            // Aim this chunk at an equal share of what is left to place, so the
            // cuts spread evenly instead of front-loading one fat chunk.
            const target = remaining / (ncuts + 1);
            const cand = {
                cuts: [i].concat(sub.cuts),
                ncuts,
                cost: Math.abs(chunkW - target) - grammarScore(i, words) * grammarPx,
            };
            if (!best
                || cand.ncuts < best.ncuts
                || (cand.ncuts === best.ncuts && cand.cost < best.cost)) {
                best = cand;
            }
        }
        const res = best ? best : { cuts: [] };
        memo.set(start, res);
        return res;
    }

    const { cuts } = minCuts(0);
    const chunks = [];
    let prev = 0;
    for (const c of cuts) { chunks.push(words.slice(prev, c + 1)); prev = c + 1; }
    chunks.push(words.slice(prev));
    return chunks.filter(c => c.length > 0);
}

// ── Timing / alignment ────────────────────────────────────────────────────────

function numOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

function isImplausibleWord(w, cfg) {
    const s = numOrNull(w.start);
    const e = numOrNull(w.end);
    if (s === null || e === null) return true;
    if (e - s > cfg.wordDurMax) return true;
    return false;
}

function gapOk(w, nxt, cfg) {
    const a = numOrNull(w.end);
    const b = numOrNull(nxt.start);
    if (a === null || b === null) return true;
    return (b - a) <= cfg.gapMax;
}

function chunkUnreliable(words, cfg) {
    for (let i = 0; i < words.length; i++) {
        if (isImplausibleWord(words[i], cfg)) return true;
        if (i > 0 && !gapOk(words[i - 1], words[i], cfg)) return true;
    }
    return false;
}

// The last moment anything in this chunk is spoken, from the word data alone.
// Deliberately the MAX over the words rather than "the last word's end": a
// single word with a nonsense-early end would otherwise pull the cap in and
// truncate a cue that is timed fine. Falls back to a word's `start` when it
// carries no `end`, and returns null when the chunk has no usable timing at
// all — in which case there is nothing to cap against.
function lastSpokenEnd(words) {
    let last = null;
    for (const w of words) {
        const e = numOrNull(w.end);
        const t = e !== null ? e : numOrNull(w.start);
        if (t !== null && (last === null || t > last)) last = t;
    }
    return last;
}

// Time a chunk from word timings. On unreliable timings, distribute the cue's
// [segStart, segEnd] span proportionally across the chunk's words by length.
// Either way the end is capped at `tailMaxS` after the last spoken word, so a
// subtitle never hangs over the silence at the end of a segment.
function alignChunk(words, segStart, segEnd, cfg) {
    let start, end;
    if (chunkUnreliable(words, cfg)) {
        const lens = words.map(w => wt(w).length || 1);
        const total = lens.reduce((a, b) => a + b, 0) || 1;
        const dur = Math.max(0, segEnd - segStart);
        let acc = 0;
        let firstS = segStart;
        let lastE = segStart;
        lens.forEach((len, idx) => {
            const s = segStart + dur * (acc / total);
            acc += len;
            const e = segStart + dur * (acc / total);
            if (idx === 0) firstS = s;
            lastE = e;
        });
        start = firstS;
        end = lastE;
    } else {
        const first = words[0];
        const last = words[words.length - 1];
        start = numOrNull(first.start);
        end = numOrNull(last.end);
        if (start === null) start = segStart;
        if (end === null) end = segEnd;
    }
    // Never linger more than `tailMaxS` past the last spoken word.
    const spoken = lastSpokenEnd(words);
    if (spoken !== null && cfg.tailMaxS > 0) end = Math.min(end, spoken + cfg.tailMaxS);
    if (end < start) end = start;
    return { startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) };
}

// ── SRT cue → JSON word matching ──────────────────────────────────────────────

function buildWordStream(segments) {
    const stream = [];
    for (const seg of segments) {
        const ws = seg.words || [];
        const segStart = numOrNull(seg.start) || 0;
        const segEnd = numOrNull(seg.end) || 0;
        for (const w of ws) {
            let end = numOrNull(w.end);
            // WhisperX / Premiere word objects often carry only `start` + `duration`
            // (no `end`). Derive the end so real word timing is used instead of the
            // proportional fallback.
            if (end === null) {
                const s = numOrNull(w.start);
                const d = numOrNull(w.duration);
                if (s !== null && d !== null) end = s + d;
            }
            stream.push({
                word: String(w.word != null ? w.word : w.text || '').trim(),
                start: numOrNull(w.start),
                end,
                segStart,
                segEnd,
            });
        }
    }
    return stream;
}

function normalize(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
}

function matchFrom(target, stream, from) {
    let acc = '';
    let to = from;
    while (to < stream.length) {
        if (acc) acc += ' ';
        acc += stream[to].word;
        to++;
        if (acc === target) return { from, to, words: stream.slice(from, to) };
        if (acc.length > target.length + 2) break;
    }
    return null;
}

function matchCue(cueText, stream, from) {
    const target = normalize(cueText);
    if (!target) return { from, to: from, words: [] };

    let m = matchFrom(target, stream, from);
    if (m) return m;

    // Tolerate a few leading unmatched words (e.g. an earlier cue that didn't
    // match exactly) by scanning forward for the next aligned position.
    for (let p = from + 1; p < stream.length; p++) {
        m = matchFrom(target, stream, p);
        if (m) return m;
    }
    return { from, to: from, words: [] };
}

// ── Public entry point ────────────────────────────────────────────────────────

function buildSubtitleSRT(jsonData, srtText, opts) {
    const cfg = Object.assign({}, DEFAULTS, opts || {});
    const segments = (jsonData && jsonData.segments) || [];
    const stream = buildWordStream(segments);

    const parsed = SrtEngine.parseSRTEntries(srtText);
    const cues = parsed.entries;
    if (!cues.length) return { srt: '', report: parsed.report || {}, cueCount: 0, unmatched: 0 };

    const out = [];
    let ptr = 0;
    let matchedWords = 0;
    let unmatched = 0;

    for (const cue of cues) {
        const m = matchCue(cue.text, stream, ptr);
        ptr = m.to;
        if (!m.words.length) { unmatched++; continue; }
        matchedWords += m.words.length;

        const cueStart = cue.startMs / 1000;
        const cueEnd = cue.endMs / 1000;
        let chunks;
        if (rangeWidth(m.words, 0, m.words.length) <= 2 * cfg.maxLinePx) {
            chunks = [m.words];
        } else {
            chunks = splitIntoChunks(m.words, cfg.maxLinePx);
        }

        for (const ch of chunks) {
            const t = alignChunk(ch, cueStart, cueEnd, cfg);
            out.push({
                text: ch.map(wt).join(' ').trim(),
                startMs: t.startMs,
                endMs: t.endMs,
                // Word-level timing (seconds) for the editor's timing-aware
                // word moves. Preserved even if alignChunk fell back to a
                // proportional distribution — the editor retimes from real words.
                words: ch.map(w => ({
                    t: wt(w),
                    s: numOrNull(w.start),
                    e: numOrNull(w.end),
                })),
            });
        }
    }

    if (!out.length) {
        return { srt: '', chunks: [], report: {}, cueCount: 0, splitBefore: 0, totalWords: stream.length, matchedWords, unmatched };
    }

    const rawSrt = out
        .map((o, i) => `${i + 1}\n${SrtEngine.msToTime(o.startMs)} --> ${SrtEngine.msToTime(o.endMs)}\n${o.text}`)
        .join('\n\n') + '\n';

    // The line budget follows the chunk budget: a wider chunk needs a wider line
    // or the two-line split can't place it.
    const processed = SrtEngine.processSRTText(rawSrt, {
        splitLines: true, ignoreLineBreaks: true,
        maxLinePx: Math.max(SrtEngine.MAX_LINE_PX, cfg.maxLinePx),
    });
    const finalSrt = processed.entries
        .map(e => `${e.id}\n${SrtEngine.msToTime(e.startMs)} --> ${SrtEngine.msToTime(e.endMs)}\n${e.text}`)
        .join('\n\n') + '\n';

    return {
        srt: finalSrt,
        chunks: out,              // pre-processSRTText, grammatically-split units with word timing
        report: processed.report,
        cueCount: processed.entries.length,
        splitBefore: out.length,
        totalWords: stream.length,
        matchedWords,
        unmatched,
    };
}

module.exports = { buildSubtitleSRT, DEFAULTS, splitIntoChunks, grammarScore };