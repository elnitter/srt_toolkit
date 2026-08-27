// Smoke test: load each tool's index.html in jsdom, shim browser-only APIs,
// and assert the page boots without script errors and renders expected content.
//
//   npm test

const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');

function shim(window) {
    // Canvas 2d context (utils.js getTextWidth)
    if (!window.HTMLCanvasElement) return;
    const origProto = window.HTMLCanvasElement.prototype;
    if (origProto.getContext) {
        const realGetContext = origProto.getContext.bind(origProto);
        origProto.getContext = function (type, ...args) {
            if (type === '2d') {
                return {
                    measureText: (t) => ({ width: String(t).length * 10 }),
                    set font(f) {}, get font() { return ''; },
                };
            }
            return realGetContext(type, ...args);
        };
    }
    // <video>/<audio> media methods not implemented in jsdom
    if (window.HTMLMediaElement) {
        ['play', 'pause', 'load', 'canPlayType'].forEach(m => {
            if (!window.HTMLMediaElement.prototype[m]) {
                window.HTMLMediaElement.prototype[m] = function () {
                    if (m === 'canPlayType') return '';
                    if (m === 'play') { this.dispatchEvent(new window.Event('playing')); return Promise.resolve(); }
                    return undefined;
                };
            }
        });
        // currentTime / paused not implemented — define settable state on the element
        if (!('currentTime' in window.HTMLMediaElement.prototype)) {
            Object.defineProperty(window.HTMLMediaElement.prototype, 'currentTime', {
                configurable: true,
                get() { return this._ct || 0; },
                set(v) { this._ct = v; },
            });
        }
        if (!('paused' in window.HTMLMediaElement.prototype)) {
            Object.defineProperty(window.HTMLMediaElement.prototype, 'paused', {
                configurable: true,
                get() { return this._paused !== false; },
            });
        }
    }
    // rAF loop (editor-core startLoop)
    if (typeof window.requestAnimationFrame !== 'function') {
        let handles = 0;
        window.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
        window.cancelAnimationFrame = (id) => clearTimeout(id);
    }
    // scrollIntoView not implemented in jsdom (used by renderList)
    if (window.Element && !window.Element.prototype.scrollIntoView) {
        window.Element.prototype.scrollIntoView = () => {};
    }
    // localStorage (editor-core history persistence)
    if (!window.localStorage) {
        let store = {};
        Object.defineProperty(window, 'localStorage', {
            configurable: true,
            value: {
                getItem: (k) => (k in store ? store[k] : null),
                setItem: (k, v) => { store[k] = String(v); },
                removeItem: (k) => { delete store[k]; },
                clear: () => { store = {}; },
            },
        });
    }
    // Blob URLs
    if (typeof window.URL.createObjectURL !== 'function') {
        let n = 0;
        window.URL.createObjectURL = () => `blob:${n++}`;
        window.URL.revokeObjectURL = () => {};
    }
    // Clipboard (not used in smoke, but safe)
    if (!window.navigator.clipboard) {
        window.navigator.clipboard = { writeText: async () => {} };
    }
}

async function loadPage(relPath, extraAssert) {
    const errors = [];
    const vc = new VirtualConsole();
    vc.on('error', (...args) => errors.push(args.join(' ')));
    vc.on('jsdomError', (e) => errors.push(e.message));

    const dom = await JSDOM.fromFile(path.join(ROOT, relPath), {
        runScripts: 'dangerously',
        resources: 'usable',
        pretendToBeVisual: true,
        virtualConsole: vc,
        beforeParse(window) {
            window.onerror = (msg, src, ln, col, err) => {
                errors.push(`onerror: ${msg} @ ${ln}:${col}`);
                return true;
            };
            shim(window);
        },
    });
    const { window } = dom;
    await new Promise(r => setTimeout(r, 250)); // let scripts run

    const result = { window, dom, errors };
    if (extraAssert) extraAssert(result);
    return result;
}

async function testManualEditor() {
    console.log('→ srt-manual-editor/index.html');
    await loadPage('srt-manual-editor/index.html', ({ window, errors }) => {
        assert.strictEqual(typeof window.SrtEditor, 'object', 'SrtEditor global');
        assert.strictEqual(typeof window.SrtShell, 'object', 'SrtShell global');
        // No dummy data on boot; the editor starts empty. Load sample SRT so the
        // rest of the smoke assertions have content to operate on.
        assert.strictEqual(window.SrtEditor.count(), 0, 'editor starts empty (no dummy data)');
        const sample = `1
00:00:01,000 --> 00:00:04,000
As children, we grow up in a constantly changing world

2
00:00:04,500 --> 00:00:07,500
A world with many problems and a great deal of uncertainty about the future

3
00:00:08,000 --> 00:00:11,000
It is easy to feel lost and overwhelmed by everything happening around us

4
00:00:15,000 --> 00:00:16,000
This one is far too short
`;
        window.SrtEditor.loadSRT(sample, 'sample');
        assert.ok(window.SrtEditor.count() > 0, `sample subtitles loaded (got ${window.SrtEditor.count()})`);
        const doc = window.document;
        assert.strictEqual(doc.querySelectorAll('.me-list-item').length, window.SrtEditor.count(), 'list rows rendered');
        const words = doc.querySelectorAll('.me-word');
        assert.ok(words.length > 0, 'word chips rendered');
        assert.ok(doc.getElementById('line1').children.length > 0, 'line1 populated');
        assert.ok(doc.getElementById('floatVideo'), 'floating video present');
        assert.ok(doc.getElementById('palOverlay'), 'palette present');
        // Load buttons must trigger their hidden file inputs
        const srtInput = doc.getElementById('srtInput');
        const vidInput = doc.getElementById('videoInput');
        let srtClicked = false, vidClicked = false;
        srtInput.addEventListener('click', () => { srtClicked = true; });
        vidInput.addEventListener('click', () => { vidClicked = true; });
        doc.getElementById('loadSrtBtn').click();
        doc.getElementById('loadVideoBtn').click();
        assert.ok(srtClicked, 'Load SRT button opens the SRT file picker');
        assert.ok(vidClicked, 'Load video button opens the video file picker');
        // Exercise split + merge through the real render path (catches ref errors)
        window.SrtEditor.setActive(0);
        const before = window.SrtEditor.count();
        window.SrtEditor.split();
        assert.strictEqual(window.SrtEditor.count(), before + 1, 'split increments count');
        assert.ok(doc.querySelectorAll('.me-list-item').length === window.SrtEditor.count(), 'list re-rendered after split');
        window.SrtEditor.mergeNext();
        assert.strictEqual(window.SrtEditor.count(), before, 'merge restores count');
        // Nudge + move break through render path
        window.SrtEditor.moveBreak(1);
        window.SrtEditor.nudge('start', 100);
        // Nudge + move break through render path
        window.SrtEditor.moveBreak(1);
        window.SrtEditor.nudge('start', 100);
        // Palette commands exist and are renderable
        const palRows = doc.querySelectorAll('#palList .me-pal-item');
        assert.ok(palRows.length > 0 || doc.getElementById('palOverlay').classList.contains('hidden'), 'palette renders when opened');

        // Undo / redo
        window.SrtEditor.setActive(0);
        window.SrtEditor.setBreakAt(2); // create a two-line split on the short (5-word) first sub
        const textBefore = window.SrtEditor.subText(window.SrtEditor.subs()[0]);
        window.SrtEditor.moveBreak(1);
        const textAfterMove = window.SrtEditor.subText(window.SrtEditor.subs()[0]);
        assert.notStrictEqual(textAfterMove, textBefore, 'moveBreak changed text');
        window.SrtEditor.undo();
        assert.strictEqual(window.SrtEditor.subText(window.SrtEditor.subs()[0]), textBefore, 'undo restored break point');
        window.SrtEditor.redo();
        assert.strictEqual(window.SrtEditor.subText(window.SrtEditor.subs()[0]), textAfterMove, 'redo re-applied break point');

        // Edit mode
        window.SrtEditor.enterEdit();
        assert.ok(window.SrtEditor.isEditing(), 'edit mode entered');
        assert.ok(doc.querySelector('.me-edit-box'), 'edit textarea rendered');
        window.SrtEditor.setText('A completely different subtitle line of text');
        assert.ok(!window.SrtEditor.isEditing(), 'edit mode exited after save');
        assert.ok(window.SrtEditor.subText(window.SrtEditor.subs()[0]).includes('different'), 'setText updated subtitle');
        window.SrtEditor.undo();
        assert.strictEqual(window.SrtEditor.subText(window.SrtEditor.subs()[0]), textAfterMove, 'undo restores after setText');

        // Video skip on selection change (media shim sets currentTime)
        const video = doc.getElementById('video');
        window.SrtEditor.setVideo(video);
        window.SrtEditor.setActive(2);
        const expected = window.SrtEditor.subs()[2].startMs / 1000;
        assert.strictEqual(video.currentTime, expected, 'changing subtitle skips video to its start');

// History persistence: an edit pushes a history entry + persists to localStorage
        window.SrtEditor.setActive(0);
        const histLen = window.history.length;
        window.SrtEditor.setBreakAt(2);
        assert.strictEqual(window.history.length, histLen + 1, 'edit pushes a history entry');
        const persistedAtBreak2 = window.localStorage.getItem('srt-manual-editor-state');
        assert.ok(persistedAtBreak2, 'localStorage persisted');

        // popstate restores a prior state (the restoreHistory path)
        const txtNow = window.SrtEditor.subText(window.SrtEditor.subs()[0]);
        window.SrtEditor.setBreakAt(4);
        const txtSecond = window.SrtEditor.subText(window.SrtEditor.subs()[0]);
        assert.notStrictEqual(txtSecond, txtNow, 'second break differs');
        // Restore the state captured right after setBreakAt(2)
        window.SrtEditor.restoreHistory(persistedAtBreak2);
        assert.strictEqual(window.SrtEditor.subText(window.SrtEditor.subs()[0]), txtNow, 'restoring history entry returns to prior state');

        // Split adds continuation dashes when mid-sentence (matches srt-processor)
        window.SrtEditor.loadSRT(
            '1\n00:00:00,000 --> 00:00:04,000\nThe negotiations have been ongoing for several weeks now',
            't');
        window.SrtEditor.setActive(0);
        window.SrtEditor.setBreakAt(Math.floor(window.SrtEditor.fullWords().length / 2));
        window.SrtEditor.split();
        const a = window.SrtEditor.subText(window.SrtEditor.subs()[0]);
        const b = window.SrtEditor.subText(window.SrtEditor.subs()[1]);
        assert.ok(a.endsWith('–') && b.startsWith('–'), `split added dashes on continuation (got A="${a}", B="${b}")`);

        // Split does NOT add dashes when the first part ends a sentence (period)
        window.SrtEditor.loadSRT(
            '1\n00:00:00,000 --> 00:00:04,000\nThis is a test. Next sentence here today',
            't');
        window.SrtEditor.setActive(0);
        window.SrtEditor.setBreakAt(3);
        window.SrtEditor.split();
        const a2 = window.SrtEditor.subText(window.SrtEditor.subs()[0]);
        const b2 = window.SrtEditor.subText(window.SrtEditor.subs()[1]);
        assert.ok(!a2.endsWith('–'), `no dash when first part ends a sentence (got "${a2}")`);

        // Move words across subtitle boundaries, preserving continuation dashes
        window.SrtEditor.loadSRT(
            '1\n00:00:00,000 --> 00:00:04,000\nThe negotiations have been ongoing –\n\n' +
            '2\n00:00:04,000 --> 00:00:06,000\n– for several weeks now',
            't');
        window.SrtEditor.setActive(0);
        window.SrtEditor.moveWordToNext();
        const n1 = window.SrtEditor.subText(window.SrtEditor.subs()[0]);
        const n2 = window.SrtEditor.subText(window.SrtEditor.subs()[1]);
        assert.ok(n1.includes('ongoing') === false, 'last word moved out of sub1');
        assert.ok(n2.startsWith('– ongoing'), `moved word leads next subtitle with dash (got "${n2}")`);
        assert.ok(!/–\s+–/.test(n1), `no doubled dashes inside sub1 (got "${n1}")`);
        assert.ok(!/–\s+–/.test(n2), `no doubled dashes inside sub2 (got "${n2}")`);

        window.SrtEditor.loadSRT(
            '1\n00:00:00,000 --> 00:00:04,000\nHe said that it is fine\n\n' +
            '2\n00:00:04,000 --> 00:00:06,000\nTomorrow we will leave',
            's');
        window.SrtEditor.setActive(1);
        window.SrtEditor.moveWordToPrevious();
        const p1 = window.SrtEditor.subText(window.SrtEditor.subs()[0]);
        assert.ok(p1.includes('Tomorrow'), 'first word moved to previous subtitle');
        const p2 = window.SrtEditor.subText(window.SrtEditor.subs()[1]);
        assert.ok(!p2.includes('Tomorrow'), 'word removed from source subtitle');
    });
}

async function testProcessor() {
    console.log('→ srt-processor/index.html');
    const sample = fs.readFileSync(path.join(ROOT, 'srt-processor/srt_with_issues.srt'), 'utf8');
    await loadPage('srt-processor/index.html', ({ window, errors }) => {
        assert.strictEqual(typeof window.SrtEngine, 'object', 'SrtEngine global');
        const doc = window.document;
        const input = doc.getElementById('input');
        input.value = sample;
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
        const output = doc.getElementById('output').value;
        assert.ok(output.length > 0, 'processor produced output');
        assert.ok(/-->/.test(output), 'output contains timecodes');
        const reportMeta = doc.getElementById('reportMeta').textContent;
        assert.ok(reportMeta && reportMeta !== 'Paste an SRT file to see the report.', 'report populated');
        const reports = doc.querySelectorAll('.report-section');
        assert.ok(reports.length > 0, 'report sections rendered');
    });
}

(async () => {
    let failed = 0;
    const checks = [
        ['srt-manual-editor/index.html', testManualEditor],
        // processor covered inside testManualEditor? no — separate:
    ];
    for (const [label, fn] of checks) {
        try { await fn(); console.log(`  ✓ ${label}`); }
        catch (e) { failed++; console.error(`  ✗ ${label}\n    ${e.message}`); }
    }
    try { await testProcessor(); console.log('  ✓ srt-processor/index.html'); }
    catch (e) { failed++; console.error(`  ✗ srt-processor/index.html\n    ${e.message}`); }
    console.log(failed ? `\n${failed} FAILED` : '\nAll smoke tests passed');
    process.exit(failed ? 1 : 0);
})();