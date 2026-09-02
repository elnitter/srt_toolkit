#!/usr/bin/env node
// ── Whisper SRT builder CLI ───────────────────────────────────────────────────
// Node runner that shims the browser globals the shared srt tools expect
// (window/document/canvas getTextWidth), loads the real shared/utils.js and
// shared/srt-engine.js VERBATIM (so edits there propagate with no recoding),
// then runs builder-core.js.
//
// Usage:
//   node cli.js --srt <file.srt> --json <file.json> --out <out.srt>
//              [--max-line-px 900] [--word-dur-max 3.0] [--gap-max 1.0]
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ── Args ──────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (!a.startsWith('--')) continue;
        const key = a.slice(2);
        const val = argv[i + 1];
        if (val === undefined || val.startsWith('--')) args[key] = true;
        else { args[key] = val; i++; }
    }
    return args;
}

// ── Text-width approximation (replaces canvas measureText in Node) ────────────
// Per-char width in em units, scaled by the font-size parsed from the CSS font
// string (e.g. "48px Lato, sans-serif" → 48). Close to Lato's real metrics.

function approxWidthEm(ch) {
    if (ch === ' ') return 0.29;
    if (/[iljtfrI]/.test(ch)) return 0.32;
    if (/[.,!?'":;()\-]/.test(ch)) return 0.35;
    if (/[A-ZÆØÅ0-9]/.test(ch)) return 0.72;
    return 0.55;
}

function measureTextWidth(text, font) {
    const m = /(\d+(?:\.\d+)?)px/.exec(font || '');
    const fs = m ? parseFloat(m[1]) : 48;
    let w = 0;
    for (const ch of text) w += approxWidthEm(ch);
    return w * fs;
}

// ── Browser shims, loaded before the shared scripts ──────────────────────────

const _ctx = {
    _font: '',
    set font(v) { this._font = v; },
    get font() { return this._font; },
    measureText(t) { return { width: measureTextWidth(String(t), this._font) }; },
};

global.window = global;
global.document = {
    createElement(tag) {
        if (tag === 'canvas') return { getContext: () => _ctx };
        return {};
    },
};

// …/lib/whisper-srt-builder/cli.js → the suite root is two levels up.
const JSROOT = path.join(__dirname, '..', '..');
vm.runInThisContext(
    fs.readFileSync(path.join(JSROOT, 'shared', 'utils.js'), 'utf8'),
    { filename: 'shared/utils.js' }
);
vm.runInThisContext(
    fs.readFileSync(path.join(JSROOT, 'shared', 'srt-engine.js'), 'utf8'),
    { filename: 'shared/srt-engine.js' }
);

const { buildSubtitleSRT } = require('./builder-core.js');

// ── Main ──────────────────────────────────────────────────────────────────────

function main() {
    const args = parseArgs(process.argv.slice(2));
    const srtPath = args.srt;
    const jsonPath = args.json;
    const outPath = args.out || args.output;

    if (!srtPath || !jsonPath || !outPath) {
        console.error(
            'Usage: node cli.js --srt <file.srt> --json <file.json> --out <out.srt> ' +
            '[--max-line-px 900] [--word-dur-max 3.0] [--gap-max 1.0]'
        );
        process.exit(2);
    }

    if (!fs.existsSync(srtPath)) { console.error(`SRT file not found: ${srtPath}`); process.exit(1); }
    if (!fs.existsSync(jsonPath)) { console.error(`JSON file not found: ${jsonPath}`); process.exit(1); }

    const opts = {};
    if (args['max-line-px']) opts.maxLinePx = parseFloat(args['max-line-px']);
    if (args['word-dur-max']) opts.wordDurMax = parseFloat(args['word-dur-max']);
    if (args['gap-max']) opts.gapMax = parseFloat(args['gap-max']);

    const srtText = fs.readFileSync(srtPath, 'utf8');
    const jsonData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

    const result = buildSubtitleSRT(jsonData, srtText, opts);
    fs.writeFileSync(outPath, result.srt, 'utf8');

    console.log(`Wrote ${outPath} (${result.cueCount} cues)`);
    console.log(`Words: ${result.matchedWords}/${result.totalWords} matched, ${result.unmatched} cue(s) unmatched`);
    const r = result.report || {};
    console.log(`Processor: ${result.splitBefore} pre-split cues → ${result.cueCount} final; ` +
        `gaps=${(r.timingGapsFixed || []).length} continuations=${(r.commaContinuations || []).length} ` +
        `short=${(r.shortDuration || []).length} longLines=${(r.longLines || []).length}`);
    if (result.unmatched > 0) {
        console.error(`Warning: ${result.unmatched} SRT cue(s) had no matching word range in JSON.`);
    }
}

main();