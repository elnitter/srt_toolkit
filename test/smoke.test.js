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

// Wait until the page's <script src> tags have actually run. jsdom loads them
// asynchronously, so a fixed sleep races under load and made the suite flaky
// (SrtEngine/SubtitleBuilder intermittently undefined).
async function waitForReady(window, ready, timeoutMs) {
    const deadline = Date.now() + (timeoutMs || 10000);
    if (window.document.readyState !== 'complete') {
        await new Promise(r => {
            window.addEventListener('load', r, { once: true });
            setTimeout(r, Math.max(0, deadline - Date.now()));
        });
    }
    while (!ready(window)) {
        if (Date.now() > deadline) {
            throw new Error(`page scripts not ready within ${timeoutMs || 10000}ms: ${relPathOf(window)}`);
        }
        await new Promise(r => setTimeout(r, 20));
    }
    // Let the page's own load/DOMContentLoaded handlers finish their first pass.
    await new Promise(r => setTimeout(r, 20));
}

function relPathOf(window) {
    try { return window.location.href; } catch (e) { return '(unknown page)'; }
}

// A page is ready when every script it declares has published its global.
function defaultReady(window) {
    if (!window.SrtEngine) return false;
    const needsBuilder = !!window.document.querySelector('script[src*="builder-core"]');
    if (needsBuilder && typeof window.SubtitleBuilder !== 'object') return false;
    const needsEditor = !!window.document.querySelector('script[src*="editor-core"]');
    if (needsEditor && !window.SrtEditor) return false;
    return true;
}

async function loadPage(relPath, extraAssert, ready) {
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
    await waitForReady(window, ready || defaultReady);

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
        // With nothing loaded the single picker advertises both formats.
        assert.strictEqual(window.document.getElementById('loadSrtBtn').textContent, 'Load SRT/JSON…',
            'combined button advertises both formats when empty');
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
        // One combined picker for both subtitle formats — no separate JSON button.
        assert.ok(!doc.getElementById('loadJsonBtn'), 'no separate Load JSON button');
        assert.ok(!doc.getElementById('jsonInput'), 'no separate JSON file input');
        const accept = srtInput.getAttribute('accept') || '';
        assert.ok(/\.srt/.test(accept) && /\.json/.test(accept),
            `combined picker accepts both formats (accept="${accept}")`);
        // Once loaded it names the format in play, so you see what you'd replace.
        assert.strictEqual(doc.getElementById('loadSrtBtn').textContent, 'Replace SRT…',
            'combined button names the loaded format');
        // Video-subtitle screen frame wraps the two lines.
        const screen = doc.getElementById('screen');
        assert.ok(screen, 'subtitle screen frame present');
        assert.ok(screen.contains(doc.getElementById('line1')) && screen.contains(doc.getElementById('line2')),
            'both subtitle lines live inside the screen frame');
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

        // Merge strips continuation dashes at the seam (no doubled/orphaned dashes).
        window.SrtEditor.loadSRT(
            '1\n00:00:00,000 --> 00:00:04,000\nThe negotiations have been ongoing –\n\n' +
            '2\n00:00:04,000 --> 00:00:06,000\n– for several weeks now',
            't');
        window.SrtEditor.setActive(0);
        window.SrtEditor.mergeNext();
        const mergedText = window.SrtEditor.subText(window.SrtEditor.subs()[0]);
        assert.ok(mergedText.includes('ongoing for'), `merge concatenates across dash seam (got "${mergedText}")`);
        assert.ok(!/–/.test(mergedText), `merge leaves no dashes (got "${mergedText}")`);

        // Timing stays on the frame grid + never overlaps: nudging a start earlier
        // pulls the prev's end along to keep the minimum gap (60ms → 80ms @ 25fps).
        window.SrtEditor.loadSRT(
            '1\n00:00:02,000 --> 00:00:03,000\nFirst subtitle here\n\n' +
            '2\n00:00:03,000 --> 00:00:05,000\nSecond subtitle here',
            't');
        window.SrtEditor.setActive(1);
        window.SrtEditor.nudge('start', -100);
        const s1 = window.SrtEditor.subs()[0];
        const s2 = window.SrtEditor.subs()[1];
        assert.strictEqual(s1.endMs, 2840, 'prev end shifted earlier to keep the min gap (2920 - 80ms = 2840ms)');
        assert.strictEqual(s2.startMs, 2920, 'nudged start rounds UP to the frame grid (2920ms)');
        assert.ok(s2.startMs - s1.endMs >= 80, `min gap kept between neighbours (gap=${s2.startMs - s1.endMs}ms)`);
        assert.ok(s1.endMs % 40 === 0 && s2.startMs % 40 === 0, 'boundaries stay on the frame grid');

        // Options: caption font-size field (entered in px, against the engine's
        // 1080-tall reference frame) + alignment <select> in the quicksheet
        // style the burned-in-subtitle preview over the floating video.
        const capFsEl = doc.getElementById('meCapFontSize');
        const capAlignEl = doc.getElementById('meCapAlign');
        assert.ok(capFsEl, 'Options caption font-size field present');
        assert.ok(capAlignEl, 'Options caption alignment select present');
        capFsEl.value = '108';
        capFsEl.dispatchEvent(new window.Event('input', { bubbles: true }));
        capAlignEl.value = 'right';
        capAlignEl.dispatchEvent(new window.Event('change', { bubbles: true }));
        const floatVideo = doc.getElementById('floatVideo');
        assert.strictEqual(floatVideo.style.getPropertyValue('--me-cap-fs'), '10.000cqh', 'caption font size converted from px (108/1080 = 10%)');
        assert.strictEqual(floatVideo.style.getPropertyValue('--me-cap-align'), 'right', 'caption alignment applied');
        assert.strictEqual(window.localStorage.getItem('srt-manual-editor-cap-font-px'), '108', 'caption font size (px) persisted');
        assert.strictEqual(window.localStorage.getItem('srt-manual-editor-cap-align'), 'right', 'caption alignment persisted');
    });
}

async function testJsonLoad() {
    console.log('→ srt-manual-editor JSON loading + retiming');
    await loadPage('srt-manual-editor/index.html', ({ window, errors }) => {
        assert.strictEqual(typeof window.SubtitleBuilder, 'object', 'SubtitleBuilder (builder-core) loaded');
        const jsonData = {
            language: 'nb-no',
            segments: [
                { start: 1.0, duration: 2.0, words: [
                    { text: 'Hei', start: 1.0, duration: 0.3 },
                    { text: 'der', start: 1.3, duration: 0.4 },
                    { text: 'dette', start: 1.7, duration: 0.3 },
                    { text: 'er', start: 2.0, duration: 0.2 },
                    { text: 'en', start: 2.2, duration: 0.3 },
                    { text: 'test', start: 2.5, duration: 0.5 },
                ]},
{ start: 3.0, duration: 1.2, words: [
                    { text: 'Neste', start: 3.0, duration: 0.4 },
                    { text: 'setning', start: 3.4, duration: 0.5 },
                    { text: 'her', start: 3.9, duration: 0.3 },
                ]},
{ start: 5.0, duration: 20.0, words: [
                    { text: 'Vi', start: 5.0, duration: 0.2 },
                    { text: 'må', start: 5.2, duration: 0.2 },
                    { text: 'huske', start: 5.4, duration: 0.3 },
                    { text: 'at', start: 5.7, duration: 0.2 },
                    { text: 'det', start: 5.9, duration: 0.2 },
                    { text: 'er', start: 6.1, duration: 0.2 },
                    { text: 'mange', start: 6.3, duration: 0.3 },
                    { text: 'ting', start: 6.6, duration: 0.3 },
                    { text: 'vi', start: 6.9, duration: 0.2 },
                    { text: 'trenger', start: 7.1, duration: 0.4 },
                    { text: 'å', start: 7.5, duration: 0.2 },
                    { text: 'gjøre', start: 7.7, duration: 0.3 },
                    { text: 'for', start: 8.0, duration: 0.2 },
                    { text: 'at', start: 8.2, duration: 0.2 },
                    { text: 'det', start: 8.4, duration: 0.2 },
                    { text: 'skal', start: 8.6, duration: 0.2 },
                    { text: 'fungere', start: 8.8, duration: 0.4 },
                    { text: 'sammen', start: 9.2, duration: 0.3 },
                    { text: 'med', start: 9.5, duration: 0.2 },
                    { text: 'hele', start: 9.7, duration: 0.2 },
                    { text: 'teamet', start: 9.9, duration: 0.4 },
                    { text: 'og', start: 10.3, duration: 0.2 },
                    { text: 'alle', start: 10.5, duration: 0.2 },
                    { text: 'de', start: 10.7, duration: 0.2 },
                    { text: 'andre', start: 10.9, duration: 0.3 },
                    { text: 'som', start: 11.2, duration: 0.2 },
                    { text: 'jobber', start: 11.4, duration: 0.4 },
                    { text: 'med', start: 11.8, duration: 0.2 },
                    { text: 'oss', start: 12.0, duration: 0.2 },
                    { text: 'hver', start: 12.2, duration: 0.2 },
                    { text: 'eneste', start: 12.4, duration: 0.3 },
                    { text: 'dag', start: 12.7, duration: 0.2 },
                    { text: 'for', start: 12.9, duration: 0.2 },
                    { text: 'å', start: 13.1, duration: 0.2 },
                    { text: 'gjøre', start: 13.3, duration: 0.3 },
                    { text: 'en', start: 13.6, duration: 0.2 },
                    { text: 'forskjell', start: 13.8, duration: 0.4 },
                ]},
            ],
        };
        const n = window.SrtEditor.loadJSON(jsonData, 'sample');
        console.log('JSON subs:');
        window.SrtEditor.subs().forEach((s, i) => {
            const parts = window.SrtEditor.subText(s).split('\n');
            console.log(`  #${i}: "${parts[0]}" [${parts[0].length}] / "${parts[1] || ''}" [${(parts[1] || '').length}]`);
        });
        assert.ok(n >= 2, `JSON loaded subtitles (got ${n})`);
        assert.strictEqual(window.SrtEditor.source(), 'json', 'source is json');
        const chips = window.document.querySelectorAll('.me-word');
        assert.ok(chips.length > 0, 'word chips rendered');
        for (const c of chips) {
            assert.ok(!c.textContent.includes('Object'), `chip renders text, not [object Object] ("${c.textContent}")`);
        }
        const s0 = window.SrtEditor.subs()[0];
        const firstTok = [...s0.line1, ...s0.line2].find(t => typeof t === 'object');
        assert.ok(firstTok && typeof firstTok.t === 'string', 'word token carries text');
        assert.strictEqual(typeof firstTok.s, 'number', 'word token carries start timing');
        assert.strictEqual(typeof firstTok.e, 'number', 'word token carries end timing (derived from duration)');

        // Word move retimes from JSON timing (P/Å/Ø/Æ).
        const a0start = window.SrtEditor.subs()[0].startMs;
        const a1end = window.SrtEditor.subs()[1].endMs;
        window.SrtEditor.setActive(0);
        window.SrtEditor.moveWordFromNext(); // moves 'Neste' (3.0–3.4) from sub1 → sub0
        assert.strictEqual(window.SrtEditor.subs()[0].startMs, a0start, 'retimed start unchanged (first word still Hei)');
        // End of the moved word (3.4s) minus the 80ms frame-aligned gap: cues are
        // retimed from word timing, then put back on the frame grid without touching.
        assert.strictEqual(window.SrtEditor.subs()[0].endMs, 3320, 'sub0 end = moved word end (3.4s) less the gap');
        assert.strictEqual(window.SrtEditor.subs()[1].startMs, 3400, 'sub1 start = start of first remaining word (3.4s)');
        assert.strictEqual(window.SrtEditor.subs()[1].endMs, a1end, 'sub1 end unchanged');

        // Split retimes the two halves from word timing.
        window.SrtEditor.loadJSON(jsonData, 'sample2');
        window.SrtEditor.setActive(0);
        window.SrtEditor.setBreakAt(2); // break after 'der'
        window.SrtEditor.split();
        const l1 = window.SrtEditor.subs()[0];
        const l2 = window.SrtEditor.subs()[1];
        assert.strictEqual(l1.startMs, 1000, 'split left start from first word');
        assert.strictEqual(l1.endMs, 1920, 'split left end = last left word end (2.0s) less the gap');
        assert.strictEqual(l2.startMs, 2000, 'split right start from first right word');
        assert.strictEqual(l2.endMs, 3000, 'split right end from last word');

        // Manual edit keeps the span AND keeps word timing for unchanged words.
        window.SrtEditor.loadJSON(jsonData, 'sample3');
        window.SrtEditor.setActive(0);
        const startBefore = window.SrtEditor.subs()[0].startMs;
        const endBefore = window.SrtEditor.subs()[0].endMs;
        window.SrtEditor.setText('Hei der dette er ny tekst');
        assert.strictEqual(window.SrtEditor.subs()[0].startMs, startBefore, 'edit keeps start span');
        assert.strictEqual(window.SrtEditor.subs()[0].endMs, endBefore, 'edit keeps end span');
        const toks = [...window.SrtEditor.subs()[0].line1, ...window.SrtEditor.subs()[0].line2];
        const hei = toks.find(t => typeof t === 'object' && t.t === 'Hei');
        assert.ok(hei && hei.s === 1.0, 'unchanged word kept its timing after edit');
        const ny = toks.find(t => typeof t === 'object' && t.t === 'ny');
        assert.ok(!ny || ny.s == null, 'new word has no timing after edit');
    });
}

// Every exported timecode must land on the frame grid. Loading used to leave the
// source timings untouched, so a file showed off-grid codes like
// 00:01:09,032 --> 00:01:10,554 until the cue was hand-edited.
async function testFrameGrid() {
    console.log('→ frame-grid alignment of exported timecodes');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const E = window.SrtEngine;
        const Ed = window.SrtEditor;
        const offGrid = () => Ed.srtText().split('\n')
            .map(l => /^(\d\d:\d\d:\d\d,\d\d\d) --> (\d\d:\d\d:\d\d,\d\d\d)$/.exec(l.trim()))
            .filter(Boolean)
            .flatMap(m => [m[1], m[2]])
            .filter(tc => E.timeToMs(tc) % Ed.frameMs() !== 0);

        Ed.loadSRT(`1
00:01:09,032 --> 00:01:10,554
Alle barn i Norge har gjennom Barnekonvensjonen rett på beskyttelse mot vold

2
00:01:10,613 --> 00:01:13,127
og dette er noe vi alle sammen må ta på det aller største alvor her nå
`, 'grid');
        assert.deepStrictEqual(offGrid(), [], 'SRT load snaps every boundary to the frame grid');

        // JSON word timings are arbitrary milliseconds — they must snap too.
        const words = [];
        let t = 1.037;
        'Alle barn i Norge har gjennom Barnekonvensjonen rett på beskyttelse mot vold og overgrep og dette er svært viktig'
            .split(' ').forEach(word => { words.push({ text: word, start: +t.toFixed(3), duration: 0.313 }); t += 0.313; });
        Ed.loadJSON({ segments: [{ start: 1.037, end: t, words }] }, 'grid-json');
        assert.deepStrictEqual(offGrid(), [], 'JSON load snaps every boundary to the frame grid');

        // …and stay on it through the edits that derive timing from word data.
        Ed.setActive(0);
        Ed.setBreakAt(3);
        Ed.split();
        assert.deepStrictEqual(offGrid(), [], 'split keeps every boundary on the frame grid');
        Ed.setActive(1);
        Ed.moveWordToPrevious();
        assert.deepStrictEqual(offGrid(), [], 'word move keeps every boundary on the frame grid');

        // Changing the frame rate re-snaps existing subtitles onto the new grid.
        Ed.setFrameMs(1000 / 24);
        const f = Ed.frameMs();
        const bad = Ed.subs().filter(s =>
            Math.abs(s.startMs / f - Math.round(s.startMs / f)) > 1e-6 ||
            Math.abs(s.endMs / f - Math.round(s.endMs / f)) > 1e-6);
        assert.strictEqual(bad.length, 0, 'frame-rate change re-snaps subtitles onto the new grid');
    });
}

// Two lines of a subtitle must come out roughly the SAME length, and neither may
// exceed the one-line budget. Regression guard for the grammar-first line split,
// which put a comma/conjunction break ahead of balance and produced one long +
// one very short line (e.g. "Det er sant," / "og derfor må vi ...").
async function testLineBalance() {
    console.log('→ srt-engine two-line split balance');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const E = window.SrtEngine;
        const max = E.MAX_LINE_PX;
        const W = (s) => window.getTextWidth(s, E.SPLIT_FONT);

        // The shimmed measurer is 10px/char, so the budget is 90 characters.
        const SAMPLES = [
            'Det er sant, og derfor må vi gjøre noe helt annet med dette her nå enn det vi har gjort før',
            'Jeg tror at vi må se på hele situasjonen på nytt igjen fra begynnelsen av for alt henger sammen',
            'Vi har sett en kraftig økning i antall henvendelser, som betyr at flere trenger hjelp akkurat nå',
            'Dette er en veldig lang setning helt uten noen form for tegnsetting i det hele tatt som fortsetter',
        ];

        for (const text of SAMPLES) {
            const lines = E.splitTextIntoTwoLines(text).split('\n');
            assert.strictEqual(lines.length, 2, `split into two lines: ${text}`);
            const [w1, w2] = lines.map(W);
            assert.ok(Math.max(w1, w2) <= max,
                `neither line exceeds ${max}px (got ${w1}/${w2}): ${lines.join(' | ')}`);
            assert.ok(Math.abs(w1 - w2) <= 300,
                `lines are similar in length (got ${w1}/${w2}, diff ${Math.abs(w1 - w2)}): ${lines.join(' | ')}`);
        }

        // A caller-supplied line budget replaces MAX_LINE_PX, so a subtitle
        // wider than two standard lines is still split by the balance + grammar
        // ranking instead of falling into the "nothing fits" branch.
        const wide = 'Vold og seksuelle overgrep mot barn skjer oftere og nærmere enn vi tror ' +
            'og det er noe vi alle sammen må ta på det aller største alvor her og nå';
        assert.strictEqual(E.splitTextIntoTwoLines(wide, 20000), wide,
            'a budget wider than the text leaves it on one line');
        const wl = E.splitTextIntoTwoLines(wide, 800).split('\n');
        assert.strictEqual(wl.length, 2, 'a narrower budget still splits into two lines');
        assert.ok(Math.max(...wl.map(W)) <= 800, `both lines fit the supplied budget (${wl.map(W).join('/')})`);

        // Grammar still wins when it costs little balance: a comma near the
        // middle should be preferred over a marginally more even break.
        const g = E.splitTextIntoTwoLines(
            'Han sa at han skulle komme til møtet, men han kom aldri fram til huset vårt i går kveld likevel'
        ).split('\n');
        assert.ok(/,$/.test(g[0].trim()), `grammatical break still preferred, got: ${g.join(' | ')}`);
    });
}

// The subtitle-length slider (JSON import only): 5 stops, level 1 = many short
// subtitles, level 5 = fewest/longest. Level 3 is the default and reproduces the
// chunking the importer did before the option existed. Changing it while a JSON
// is loaded must warn first, because re-chunking discards every manual edit.
function densityJson() {
    const mk = (text, start, step) => {
        const words = [];
        let t = start;
        text.split(' ').forEach(w => { words.push({ text: w, start: +t.toFixed(3), duration: step }); t += step; });
        return { start, end: +t.toFixed(3), words };
    };
    // a + b: two short neighbours — together they still fit one subtitle, so
    // stops 4 and 5 both fuse them.
    const a = mk('Hei der dette er en liten test av lengden', 1.0, 0.3);
    const b = mk('Og her kommer en setning til rett etterpå', a.end + 0.2, 0.3);
    // c: far too long for one subtitle at any stop, and isolated by long pauses.
    const c = mk('Vi må huske at det er mange ting vi trenger å gjøre for at det skal ' +
        'fungere sammen med hele teamet og alle de andre som jobber med oss hver ' +
        'eneste dag for å gjøre en forskjell for dem som trenger det aller mest', b.end + 3.0, 0.3);
    // d/e/f: three close neighbours, each ~one line. No PAIR of them fits a
    // single subtitle, so stop 4 (which may only merge up to one subtitle's
    // worth) leaves all three alone; stop 5 packs the whole run and lets the
    // chunker repack it into fewer, fuller subtitles.
    const d = mk('Vi ser at antallet henvendelser har økt kraftig i løpet av det siste året her i landet vårt akkurat nå', c.end + 5.0, 0.3);
    const e = mk('Det betyr at flere mennesker trenger hjelp fra oss enn det vi faktisk hadde regnet med på forhånd i år', d.end + 0.5, 0.3);
    const f = mk('Derfor må vi finne ut hvordan vi best kan møte behovet uten å miste noen viktige detaljer på veien nå', e.end + 0.5, 0.3);
    return { segments: [a, b, c, d, e, f] };
}

async function testDensity() {
    console.log('→ srt-manual-editor JSON import density (subtitle length)');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const doc = window.document;
        const json = densityJson();

        assert.strictEqual(Ed.density(), 3, 'default stop is 3 (the pre-existing chunking)');
        assert.strictEqual(Ed.densityLevels().length, 5, 'five stops');

        // Counts must never grow as the slider moves toward "longer", and the
        // two ends must actually differ.
        const counts = [];
        const longest = [];
        for (let lvl = 1; lvl <= 5; lvl++) {
            Ed.setDensity(lvl);
            counts.push(Ed.loadJSON(json, 'density'));
            longest.push(Math.max(...Ed.subs().map(s => Ed.subText(s).replace(/\n/g, ' ').length)));
        }
        console.log(`  subtitle counts by stop: ${counts.join(' → ')} (longest: ${longest.join(' → ')})`);
        for (let i = 1; i < counts.length; i++) {
            assert.ok(counts[i] <= counts[i - 1],
                `stop ${i + 1} never makes more subtitles than stop ${i} (${counts.join(',')})`);
        }
        assert.ok(counts[0] > counts[2], `minimum gives more subtitles than the default (${counts[0]} vs ${counts[2]})`);
        assert.ok(counts[3] < counts[2], `stop 4 gives fewer subtitles than the default (${counts[3]} vs ${counts[2]})`);
        assert.ok(counts[4] < counts[3], `maximum gives fewer subtitles still (${counts[4]} vs ${counts[3]})`);
        assert.ok(longest[4] > longest[0], `maximum puts more text in a subtitle than the minimum (${longest[4]} vs ${longest[0]})`);

        // The top stop is sized from a sample line rather than a fixed number,
        // and never falls below the standard two-line budget. When that sample
        // is wider than two standard lines, the stop widens the LINE budget too
        // — otherwise the engine's two-line split would drop into its "nothing
        // fits" fallback and stop ranking breaks by balance + grammar.
        const top = Ed.densityConfig(5);
        const def = Ed.densityConfig(3);
        assert.ok(top.budgetPx >= def.budgetPx, `top stop is never narrower than the default (${top.budgetPx} vs ${def.budgetPx})`);
        assert.strictEqual(top.lineMaxPx, Math.max(window.SrtEngine.MAX_LINE_PX, Math.ceil(top.budgetPx / 2)),
            'top stop widens the line budget to half its subtitle budget');
        assert.strictEqual(def.lineMaxPx, window.SrtEngine.MAX_LINE_PX, 'the default keeps the engine line budget');
        assert.ok(top.mergeSpanPx > top.budgetPx, 'top stop may merge a run longer than one subtitle');

        // Stops 4 and 5 are the ones that pack across transcript segments.
        Ed.setDensity(3);
        Ed.loadJSON(json, 'density');
        assert.ok(!/Og her/.test(Ed.subText(Ed.subs()[0])),
            'the default never merges across a segment boundary');
        Ed.setDensity(4);
        Ed.loadJSON(json, 'density');
        assert.ok(/Hei der/.test(Ed.subText(Ed.subs()[0])) && /Og her/.test(Ed.subText(Ed.subs()[0])),
            'stop 4 merges two short adjacent segments into one subtitle');

        // Back to the default, then drive the UI. The length is a toolbar ACTION
        // opening a picker — choosing a row is the commit, so the destructive
        // warning has to be visible in the picker itself.
        Ed.setDensity(3);
        const n0 = Ed.loadJSON(json, 'density');
        const btn = doc.getElementById('densityBtn');
        const overlay = doc.getElementById('denOverlay');
        const optRow = doc.getElementById('densityOptRow');
        const rows = () => Array.from(doc.getElementById('denList').children);
        assert.ok(btn && overlay, 'subtitle-length button + picker present');
        assert.strictEqual(doc.getElementById('densityBtnVal').textContent, Ed.densityLabel(),
            'the options-panel button names the current stop');
        assert.ok(optRow && !optRow.classList.contains('hidden'),
            'the options-panel row shows once a JSON transcript is in memory to rebuild from');

        btn.click();
        assert.ok(!overlay.classList.contains('hidden'), 'the button opens the picker');
        assert.strictEqual(rows().length, Ed.densityLevels().length, 'one row per stop');
        assert.ok(rows()[2].classList.contains('me-active'), 'the current stop is marked');
        assert.ok(/lost/i.test(doc.getElementById('denMsg').textContent),
            'the picker warns that the manual changes are lost');
        assert.strictEqual(Ed.count(), n0, 'nothing rebuilt while the picker is open');
        assert.strictEqual(Ed.density(), 3, 'density unchanged while the picker is open');

        // Cancel touches nothing.
        doc.getElementById('denCancel').click();
        assert.ok(overlay.classList.contains('hidden'), 'cancel closes the picker');
        assert.strictEqual(Ed.density(), 3, 'cancel leaves the stop alone');
        assert.strictEqual(Ed.count(), n0, 'cancel leaves the subtitles alone');

        // Picking a row rebuilds at that stop and persists the choice.
        btn.click();
        rows()[0].click();
        assert.ok(overlay.classList.contains('hidden'), 'picking closes the picker');
        assert.strictEqual(Ed.density(), 1, 'the pick applies');
        assert.ok(Ed.count() > n0, `the pick rebuilt into more subtitles (${Ed.count()} vs ${n0})`);
        assert.strictEqual(window.localStorage.getItem('srt-manual-editor-density'), '1', 'stop persisted');
        assert.strictEqual(doc.getElementById('densityBtnVal').textContent, Ed.densityLabel(),
            'the button follows the new stop');

        // With an SRT loaded there is nothing to re-chunk: the pick is just saved
        // for the next import, and the picker says so instead of warning — and
        // the options-panel row hides itself, since there is nothing it can do.
        Ed.loadSRT('1\n00:00:01,000 --> 00:00:03,000\nHei der\n', 'srt');
        assert.ok(!Ed.canRebuildJSON(), 'an SRT load clears the re-chunkable JSON');
        assert.ok(optRow.classList.contains('hidden'), 'the options-panel row hides once there is no JSON to rebuild from');
        btn.click();
        assert.ok(!/lost/i.test(doc.getElementById('denMsg').textContent),
            'no destructive warning when there is nothing to rebuild');
        assert.ok(/next JSON import/i.test(doc.getElementById('denMsg').textContent),
            'the picker says the stop applies to the next import');
        rows()[1].click();
        assert.strictEqual(Ed.density(), 2, 'stop saved for the next import');
        assert.strictEqual(Ed.count(), 1, 'the SRT was left alone');
    });
}

// The continuation-dash checkbox gates every place a `–` is added — the SRT
// pipeline on load, splits, and word moves across a boundary — and re-derives
// the dashes already in the list when it is toggled.
async function testDashOption() {
    console.log('→ srt-manual-editor continuation-dash option');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const doc = window.document;
        // Cue 1 ends in a comma and cue 2 continues it: the pipeline's dash case.
        const srt = `1
00:00:01,000 --> 00:00:04,000
Alle barn i Norge har rett på beskyttelse,

2
00:00:04,500 --> 00:00:07,500
og det er noe vi alle sammen må ta på største alvor
`;
        const box = doc.getElementById('meDashes');
        assert.ok(box, 'dash checkbox present');
        assert.strictEqual(Ed.dashes(), true, 'dashes on by default');
        assert.strictEqual(box.checked, true, 'checkbox reflects the setting');

        Ed.loadSRT(srt, 'dash');
        const hasDash = () => /–/.test(Ed.srtText());
        assert.ok(hasDash(), 'dashes added on load when the option is on');

        // Unchecking strips the ones already in the list…
        box.checked = false;
        box.dispatchEvent(new window.Event('change', { bubbles: true }));
        assert.strictEqual(Ed.dashes(), false, 'checkbox turns the option off');
        assert.ok(!hasDash(), 'existing boundary dashes removed');
        assert.strictEqual(window.localStorage.getItem('srt-manual-editor-dashes'), '0', 'setting persisted');

        // …and it is undoable.
        Ed.undo();
        assert.ok(hasDash(), 'removing the dashes is undoable');
        Ed.redo();
        assert.ok(!hasDash(), 'and redoable');

        // With the option off nothing re-adds them: not a load, not a split.
        Ed.loadSRT(srt, 'dash2');
        assert.ok(!hasDash(), 'no dashes added on load when the option is off');
        Ed.setActive(0);
        Ed.setBreakAt(2);
        Ed.split();
        assert.ok(!hasDash(), 'no dashes added on split when the option is off');
        Ed.setActive(1);
        Ed.moveWordToPrevious();
        assert.ok(!hasDash(), 'no dashes added on a word move when the option is off');

        // Turning it back on re-derives them across the whole list.
        box.checked = true;
        box.dispatchEvent(new window.Event('change', { bubbles: true }));
        assert.strictEqual(Ed.dashes(), true, 'checkbox turns the option back on');
        assert.ok(hasDash(), 'dashes re-derived across the list');
        // No doubled or orphaned dashes came out of the round trip.
        assert.ok(!/–\s*–/.test(Ed.srtText().replace(/\n/g, ' ')), 'no doubled dashes');
    });
}

// Neighbour previews above/below the screen, and the bulk word pull they drive:
// clicking word k of the PREVIOUS subtitle brings k and everything after it into
// the current one; clicking word k of the NEXT brings everything up to k.
async function testNeighbourPull() {
    console.log('→ srt-manual-editor neighbour previews + word pull');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const doc = window.document;
        const flat = i => Ed.subText(Ed.subs()[i]).replace(/\n/g, ' ');
        const load = () => Ed.loadSRT(`1
00:00:01,000 --> 00:00:04,000
Alle barn i Norge

2
00:00:05,000 --> 00:00:08,000
har rett på beskyttelse

3
00:00:09,000 --> 00:00:12,000
mot vold og overgrep
`, 'pull');

        // Continuation dashes are real tokens and the previews show them, which
        // would shift every index here. Turn them off for the mechanics and
        // check the dash handling separately at the end.
        Ed.setDashes(false);
        load();
        Ed.setActive(1);
        const prev = doc.getElementById('prevSub');
        const next = doc.getElementById('nextSub');
        assert.ok(prev && next, 'neighbour preview elements present');
        assert.strictEqual(prev.querySelectorAll('.me-nb-word').length, 4, 'previous subtitle rendered as words');
        assert.strictEqual(next.querySelectorAll('.me-nb-word').length, 4, 'next subtitle rendered as words');

        // Hovering a word marks the whole run that would move, not just the word.
        const pw = prev.querySelectorAll('.me-nb-word');
        pw[2].dispatchEvent(new window.Event('mouseenter', { bubbles: false }));
        assert.deepStrictEqual([...pw].map(w => w.classList.contains('me-hot')),
            [false, false, true, true], 'hovering the previous marks that word and the rest');
        pw[2].dispatchEvent(new window.Event('mouseleave', { bubbles: false }));
        const nw = next.querySelectorAll('.me-nb-word');
        nw[1].dispatchEvent(new window.Event('mouseenter', { bubbles: false }));
        assert.deepStrictEqual([...nw].map(w => w.classList.contains('me-hot')),
            [true, true, false, false], 'hovering the next marks that word and everything before');
        nw[1].dispatchEvent(new window.Event('mouseleave', { bubbles: false }));

        // Click word 2 ("i") of the previous: "i Norge" moves into the current.
        prev.querySelectorAll('.me-nb-word')[2].click();
        assert.strictEqual(flat(0), 'Alle barn', 'previous keeps the words before the click');
        assert.strictEqual(flat(1), 'i Norge har rett på beskyttelse', 'clicked word and the rest moved in');

        // …and it is one undo step.
        Ed.undo();
        assert.strictEqual(flat(0), 'Alle barn i Norge', 'pull is undoable');
        assert.strictEqual(flat(1), 'har rett på beskyttelse', 'both subtitles restored');

        // Click word 1 ("vold") of the next: "mot vold" moves into the current.
        Ed.setActive(1);
        doc.getElementById('nextSub').querySelectorAll('.me-nb-word')[1].click();
        assert.strictEqual(flat(1), 'har rett på beskyttelse mot vold', 'clicked word and everything before moved in');
        assert.strictEqual(flat(2), 'og overgrep', 'next keeps the words after the click');

        // Emptying a neighbour is refused — that is a merge.
        load();
        Ed.setActive(1);
        const before = [flat(0), flat(1)];
        Ed.pullFromPrevious(0);
        assert.deepStrictEqual([flat(0), flat(1)], before, 'pulling every word from the previous is refused');
        Ed.pullFromNext(3);
        assert.strictEqual(flat(2), 'mot vold og overgrep', 'pulling every word from the next is refused');

        // The first subtitle has no previous and the last has no next.
        Ed.setActive(0);
        assert.ok(doc.getElementById('prevSub').classList.contains('me-nb-empty'), 'first subtitle shows no previous');
        Ed.setActive(Ed.count() - 1);
        assert.ok(doc.getElementById('nextSub').classList.contains('me-nb-empty'), 'last subtitle shows no next');

        // A two-line neighbour is previewed on its own two lines, and a word on
        // the second row still maps to its index in the whole subtitle.
        Ed.loadSRT(`1
00:00:01,000 --> 00:00:04,000
Alle barn

2
00:00:05,000 --> 00:00:08,000
har rett på beskyttelse mot vold og overgrep i hele Norge og det er noe vi alle må ta på alvor
`, 'two-line');
        Ed.setActive(0);
        const nb = doc.getElementById('nextSub');
        assert.strictEqual(nb.querySelectorAll('.me-nb-line').length, 2, 'a two-line neighbour previews on two lines');
        const rows = nb.querySelectorAll('.me-nb-line');
        assert.ok(rows[0].querySelectorAll('.me-nb-word').length > 0
            && rows[1].querySelectorAll('.me-nb-word').length > 0, 'both preview rows carry words');
        // Words are separated by real spaces, so the preview text reads normally.
        assert.ok(/har rett på/.test(rows[0].textContent), `first row reads as plain text ("${rows[0].textContent}")`);
        // Click the first word of the SECOND row: everything up to it moves in.
        const firstOfRow2 = rows[1].querySelectorAll('.me-nb-word')[0].textContent;
        rows[1].querySelectorAll('.me-nb-word')[0].click();
        assert.ok(flat(0).endsWith(firstOfRow2),
            `the run through the second row's first word moved in ("${flat(0)}")`);

        // With dashes on, the previews show them (they are part of the text) and
        // a pull re-derives the boundary rather than dragging a stray dash along.
        Ed.setDashes(true);
        load();
        Ed.setActive(1);
        assert.ok(/–/.test(doc.getElementById('prevSub').textContent), 'preview shows the continuation dash');
        Ed.pullFromPrevious(2);   // "i Norge" plus the trailing dash
        assert.ok(!/–\s*–/.test(Ed.srtText().replace(/\n/g, ' ')), 'no doubled dashes after a pull');
        assert.ok(/i Norge har rett/.test(flat(1).replace(/–\s*/g, '')), 'the run still moved across');
        assert.ok(!/^–/.test(flat(0).trim()), 'no orphaned dash left at the front of the previous');
    });
}

// `R` re-applies the engine's two-line split to the current subtitle, undoing
// whatever the break point has drifted to.
async function testRebalance() {
    console.log('→ srt-manual-editor R re-applies the line break');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const doc = window.document;
        const E = window.SrtEngine;
        Ed.setDashes(false);
        Ed.loadSRT(`1
00:00:01,000 --> 00:00:06,000
har rett på beskyttelse mot vold og overgrep i hele Norge og det er noe vi alle må ta på alvor
`, 'rebalance');
        Ed.setActive(0);
        const s = () => Ed.subs()[0];
        const balanced = Ed.subText(s());
        assert.strictEqual(balanced.split('\n').length, 2, 'loads as a two-line subtitle');

        // Drag the break far off, then put it back with the key.
        Ed.setBreakAt(1);
        assert.notStrictEqual(Ed.subText(s()), balanced, 'break point moved off the balanced split');
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'r', bubbles: true }));
        assert.strictEqual(Ed.subText(s()), balanced, 'R restores the engine two-line split');

        // Both lines are inside the budget and roughly even, i.e. it really ran
        // the shared split rather than just resetting to some remembered value.
        const [w1, w2] = Ed.subText(s()).split('\n').map(l => window.getTextWidth(l, E.SPLIT_FONT));
        assert.ok(Math.max(w1, w2) <= E.MAX_LINE_PX, `both lines fit the budget (${w1}/${w2})`);

        // Splitting runs the same logic on BOTH halves, so a half that is still
        // too wide for one line comes out wrapped rather than over-wide.
        Ed.loadSRT(`1
00:00:01,000 --> 00:00:12,000
har rett på beskyttelse mot vold og overgrep i hele Norge og det er noe vi alle må ta på alvor og
det er derfor vi nå gjør noe helt annet med dette her enn det vi gjorde tidligere i hele landet
`, 'split-wrap');
        Ed.setActive(0);
        Ed.setBreakAt(Math.floor(Ed.fullWords().length / 2) - 1);
        Ed.split();
        assert.strictEqual(Ed.count(), 2, 'split produced two subtitles');
        for (const sub of Ed.subs()) {
            const lines = Ed.subText(sub).split('\n');
            assert.strictEqual(lines.length, 2, `split half was wrapped onto two lines ("${lines[0]}")`);
            const widest = Math.max(...lines.map(l => window.getTextWidth(l, E.SPLIT_FONT)));
            assert.ok(widest <= E.MAX_LINE_PX, `each line of a split half fits the budget (${widest}px)`);
        }

        // Undoable, and a no-op when the break is already where the split wants it.
        Ed.loadSRT(`1
00:00:01,000 --> 00:00:06,000
har rett på beskyttelse mot vold og overgrep i hele Norge og det er noe vi alle må ta på alvor
`, 'rebalance2');
        Ed.setActive(0);
        Ed.setBreakAt(1);
        Ed.rebalanceLines();
        Ed.undo();
        assert.notStrictEqual(Ed.subText(s()), balanced, 'R is undoable');
        Ed.redo();
        const before = window.localStorage.getItem('srt-manual-editor-state');
        Ed.rebalanceLines();
        assert.strictEqual(Ed.subText(s()), balanced, 'a second R changes nothing');
        assert.strictEqual(window.localStorage.getItem('srt-manual-editor-state'), before,
            'the no-op is not pushed onto the history');
    });
}

// `1` and `2` override the width budget in both directions: keep a long cue on
// one line, or break a short one onto two. Everything automatic in the editor
// respects MAX_LINE_PX, so these are the only way out of it.
async function testForceLines() {
    console.log('→ srt-manual-editor 1 / 2 force one / two lines');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const doc = window.document;
        const E = window.SrtEngine;
        const key = k => doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true }));
        Ed.setDashes(false);

        // A cue the engine wraps on its own — `1` must keep it on one line even
        // though the line then busts the budget.
        Ed.loadSRT(`1
00:00:01,000 --> 00:00:06,000
har rett på beskyttelse mot vold og overgrep i hele Norge og det er noe vi alle må ta på alvor
`, 'force');
        Ed.setActive(0);
        const s = () => Ed.subs()[0];
        const wrapped = Ed.subText(s());
        assert.strictEqual(wrapped.split('\n').length, 2, 'loads wrapped onto two lines');

        key('1');
        const one = Ed.subText(s());
        assert.strictEqual(one.split('\n').length, 1, '1 forces the cue onto a single line');
        assert.strictEqual(one, wrapped.replace('\n', ' '), 'the words are unchanged, only the break is gone');
        assert.ok(window.getTextWidth(one, E.SPLIT_FONT) > E.MAX_LINE_PX,
            'the forced line really is over the budget — the override is doing something');
        assert.ok(!/\n/.test(Ed.srtText().split('\n\n')[0].split('\n').slice(2).join('\n').trim()),
            'the export carries the single line');

        // Undoable, and a second press is a no-op that stays out of the history.
        Ed.undo();
        assert.strictEqual(Ed.subText(s()), wrapped, '1 is undoable');
        Ed.redo();
        let before = window.localStorage.getItem('srt-manual-editor-state');
        key('1');
        assert.strictEqual(Ed.subText(s()), one, 'a second 1 changes nothing');
        assert.strictEqual(window.localStorage.getItem('srt-manual-editor-state'), before,
            'the no-op is not pushed onto the history');

        // `2` puts it back on two lines, at the balanced + grammatical break.
        key('2');
        assert.strictEqual(Ed.subText(s()), wrapped, '2 breaks it at the same place the engine would');

        // A cue that fits on one line is still forced onto two by `2`, and the
        // break lands where the balance ranking wants it.
        Ed.loadSRT(`1
00:00:01,000 --> 00:00:04,000
Alle barn i Norge har rett på beskyttelse
`, 'force-short');
        Ed.setActive(0);
        assert.strictEqual(Ed.subText(s()).split('\n').length, 1, 'the short cue loads on one line');
        key('2');
        const lines = Ed.subText(s()).split('\n');
        assert.strictEqual(lines.length, 2, '2 forces a short cue onto two lines');
        assert.strictEqual(lines.join(' '), 'Alle barn i Norge har rett på beskyttelse', 'no words lost');
        const [w1, w2] = lines.map(l => window.getTextWidth(l, E.SPLIT_FONT));
        assert.ok(Math.abs(w1 - w2) < window.getTextWidth(lines.join(' '), E.SPLIT_FONT) / 2,
            `the forced break is balanced, not an orphan (${w1}/${w2})`);

        // Already two lines: `2` leaves an existing break alone — moving it is R's job.
        Ed.setBreakAt(0);
        const moved = Ed.subText(s());
        before = window.localStorage.getItem('srt-manual-editor-state');
        key('2');
        assert.strictEqual(Ed.subText(s()), moved, '2 leaves an existing two-line break where it is');
        assert.strictEqual(window.localStorage.getItem('srt-manual-editor-state'), before,
            'that no-op stays out of the history too');

        // The shared engine is untouched for every other caller: a short line is
        // still returned unwrapped unless the force flag is passed.
        const short = 'Alle barn i Norge';
        assert.strictEqual(E.splitTextIntoTwoLines(short), short, 'the engine still leaves short text on one line');
        assert.strictEqual(E.splitTextIntoTwoLines(short, 0, true).split('\n').length, 2,
            'the force flag is what breaks it');
    });
}

// Clicking a word in the MAIN display pushes a run out of the current subtitle,
// in the direction of the line it sits on: line 1 takes the word and everything
// before it back to the previous subtitle, line 2 takes the word and everything
// after it on to the next. It no longer sets the line break.
async function testWordPush() {
    console.log('→ srt-manual-editor click-a-word pushes the run out');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const doc = window.document;
        const flat = i => Ed.subText(Ed.subs()[i]).replace(/\n/g, ' ');
        // Dashes off so the word indices are the words themselves.
        Ed.setDashes(false);
        const load = () => Ed.loadSRT(`1
00:00:01,000 --> 00:00:04,000
Alle barn

2
00:00:05,000 --> 00:00:08,000
har rett på beskyttelse mot vold og overgrep i hele Norge og det er noe vi alle må ta på alvor

3
00:00:09,000 --> 00:00:12,000
og det er viktig
`, 'push');

        load();
        Ed.setActive(1);
        const s = Ed.subs()[1];
        assert.ok(s.line2.length > 0, 'the middle subtitle really is two lines');

        // Line 2, word 1: that word and everything after it go to the next.
        const l2words = doc.getElementById('line2').querySelectorAll('.me-word');
        const tailFrom = Ed.subText(s).split('\n')[1].split(' ')[1];
        l2words[1].click();
        assert.ok(!flat(1).includes(tailFrom), `"${tailFrom}" left the current subtitle`);
        assert.ok(flat(2).startsWith(tailFrom), `"${tailFrom}" leads the next subtitle (${flat(2)})`);
        assert.ok(flat(2).endsWith('og det er viktig'), 'the next subtitle keeps its own words after them');

        // Line 1, word k: that word and everything before it go to the previous.
        load();
        Ed.setActive(1);
        const head = Ed.subText(Ed.subs()[1]).split('\n')[0].split(' ').slice(0, 2).join(' ');
        doc.getElementById('line1').querySelectorAll('.me-word')[1].click();
        assert.strictEqual(flat(0), `Alle barn ${head}`, 'the run landed at the end of the previous subtitle');
        assert.ok(!flat(1).startsWith(head), `the run left the current subtitle (${flat(1)})`);

        // Undoable in one step, and it never sets the line break any more.
        Ed.undo();
        assert.strictEqual(flat(0), 'Alle barn', 'push is undoable');

        // Hovering marks the run, not just the word: line 1 backwards, line 2 forwards.
        Ed.setActive(1);
        const c1 = doc.getElementById('line1').querySelectorAll('.me-word');
        c1[1].dispatchEvent(new window.Event('mouseenter'));
        assert.deepStrictEqual([...c1].slice(0, 3).map(w => w.classList.contains('me-hot')),
            [true, true, false], 'line 1 highlights the word and everything before');
        c1[1].dispatchEvent(new window.Event('mouseleave'));
        const c2 = doc.getElementById('line2').querySelectorAll('.me-word');
        c2[1].dispatchEvent(new window.Event('mouseenter'));
        assert.deepStrictEqual([...c2].slice(0, 3).map(w => w.classList.contains('me-hot')),
            [false, true, true], 'line 2 highlights the word and everything after');

        // Emptying the subtitle is refused in both directions.
        load();
        Ed.setActive(1);
        const before = flat(1);
        Ed.pushToNext(0);
        assert.strictEqual(flat(1), before, 'pushing every word to the next is refused');
        Ed.pushToPrevious(Ed.fullWords().length - 1);
        assert.strictEqual(flat(1), before, 'pushing every word to the previous is refused');

        // Nothing to push into at the ends of the list.
        Ed.setActive(0);
        const first = flat(0);
        Ed.pushToPrevious(0);
        assert.strictEqual(flat(0), first, 'the first subtitle has no previous to push into');
        Ed.setActive(Ed.count() - 1);
        const last = flat(Ed.count() - 1);
        Ed.pushToNext(0);
        assert.strictEqual(flat(Ed.count() - 1), last, 'the last subtitle has no next to push into');
    });
}

// `T` toggles whether the JSON word timings drive a split / word move. Off, a
// split divides the span in proportion to the text instead, and word moves leave
// the spans alone.
async function testRetimeToggle() {
    console.log('→ srt-manual-editor T toggles JSON retiming');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const doc = window.document;
        // Deliberately lopsided word timing: the last word runs 4s, so a split
        // by word timing and a split by text length land far apart.
        const json = { segments: [{ start: 1.0, end: 6.0, words: [
            { text: 'Hei',   start: 1.0, duration: 0.2 },
            { text: 'der',   start: 1.2, duration: 0.2 },
            { text: 'dette', start: 1.4, duration: 0.2 },
            { text: 'er',    start: 1.6, duration: 0.2 },
            { text: 'en',    start: 1.8, duration: 0.2 },
            { text: 'test',  start: 2.0, duration: 4.0 },
        ]}]};

        assert.strictEqual(Ed.retiming(), true, 'retiming on by default');
        const badge = doc.getElementById('retimeBadge');
        assert.ok(badge, 'retiming badge present');

        // On: the cut follows the word timing (2nd word ends at 1.4s).
        Ed.loadJSON(json, 'retime');
        assert.ok(!badge.classList.contains('hidden'), 'badge shown for a JSON import');
        assert.ok(/ON/.test(badge.textContent), `badge spells out the state ("${badge.textContent}")`);
        assert.ok(badge.classList.contains('me-retime-on'), 'badge styled as on');
        Ed.setActive(0);
        Ed.setBreakAt(1);
        Ed.split();
        const onCut = Ed.subs()[1].startMs;
        assert.strictEqual(onCut, 1400, 'with retiming, the split lands on the word boundary');

        // Off: the same split divides the span by text length instead.
        Ed.loadJSON(json, 'retime');
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 't', bubbles: true }));
        assert.strictEqual(Ed.retiming(), false, 'T turns retiming off');
        assert.ok(/OFF/.test(badge.textContent), `badge shows the off state ("${badge.textContent}")`);
        assert.ok(badge.classList.contains('me-retime-off'), 'badge styled as off');
        assert.strictEqual(window.localStorage.getItem('srt-manual-editor-retime'), '0', 'choice persisted');
        Ed.setActive(0);
        Ed.setBreakAt(1);
        Ed.split();
        const offCut = Ed.subs()[1].startMs;
        assert.ok(offCut > onCut + 500,
            `without retiming the cut is proportional to the text, not the timing (${offCut} vs ${onCut})`);
        assert.ok(offCut % Ed.frameMs() === 0, 'the proportional cut still lands on the frame grid');

        // Off: a word move leaves both spans untouched.
        Ed.loadJSON(json, 'retime');
        Ed.setActive(0);
        Ed.setBreakAt(2);
        Ed.split();
        Ed.setActive(1);
        const [a0, b0] = [Ed.subs()[0], Ed.subs()[1]].map(x => [x.startMs, x.endMs]);
        Ed.moveWordToPrevious();
        assert.deepStrictEqual([Ed.subs()[0].startMs, Ed.subs()[0].endMs], a0, 'word move keeps the previous span');
        assert.deepStrictEqual([Ed.subs()[1].startMs, Ed.subs()[1].endMs], b0, 'word move keeps the current span');

        // Clicking the badge toggles it back, and an SRT load hides it.
        badge.click();
        assert.strictEqual(Ed.retiming(), true, 'clicking the badge toggles it');
        Ed.loadSRT('1\n00:00:01,000 --> 00:00:03,000\nHei der\n', 'srt');
        assert.ok(badge.classList.contains('hidden'), 'badge hidden for an SRT load — no word timing to use');
    });
}

// Autosave must not ride on the history write succeeding. Browsers rate-limit
// pushState (Safari throws after ~100 calls in 30s); the save used to sit inside
// the same try, so once pushState started throwing every later edit went
// unsaved — silently — and "Load last session" restored a stale state.
async function testAutosave() {
    console.log('→ srt-manual-editor autosave survives a failing history write');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const KEY = 'srt-manual-editor-state';
        const savedText = () => {
            const d = JSON.parse(window.localStorage.getItem(KEY));
            return d.subs.map(s => [...s.a, ...s.b].map(t => (typeof t === 'string' ? t : t.t)).join(' '));
        };

        Ed.loadSRT(`1
00:00:01,000 --> 00:00:04,000
Alle barn i Norge

2
00:00:05,000 --> 00:00:08,000
har rett på beskyttelse
`, 'autosave');
        assert.ok(window.localStorage.getItem(KEY), 'loading a file saves the session');
        assert.ok(Ed.lastSavedAt() > 0, 'the save timestamp is exposed');

        // Every committed edit saves, not just some of them.
        Ed.setActive(0);
        Ed.remove();
        assert.strictEqual(savedText().length, 1, 'a delete is saved immediately');
        Ed.setActive(0);
        Ed.setText('helt ny tekst her');
        assert.ok(savedText()[0].startsWith('helt ny tekst'), 'a text edit is saved immediately');

        // Now make the history API fail the way a rate-limited browser does.
        const realPush = window.history.pushState;
        window.history.pushState = () => { throw new Error('SecurityError: too many pushState calls'); };
        try {
            Ed.setText('etter at history feilet');
            assert.ok(savedText()[0].startsWith('etter at history feilet'),
                'edits are still saved when the history write throws');
            // The surviving cue is the original #2, which started at 5000ms.
            Ed.nudge('start', 200);
            const d = JSON.parse(window.localStorage.getItem(KEY));
            assert.strictEqual(d.subs[0].s, 5200, 'and later edits keep saving, not just the first');
        } finally {
            window.history.pushState = realPush;
        }

        // A storage failure is reported rather than swallowed.
        const realSet = window.localStorage.setItem;
        window.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
        let warned = '';
        const realToast = window.SrtShell.toast;
        window.SrtShell.toast = m => { warned = m; };
        try {
            Ed.setText('dette kan ikke lagres');
        } finally {
            window.localStorage.setItem = realSet;
            window.SrtShell.toast = realToast;
        }
        assert.ok(/Autosave failed/i.test(warned), `a failed save warns the user (got "${warned}")`);
        assert.strictEqual(window.document.getElementById('savedAt').textContent, '⚠ not saved',
            'and the toolbar indicator shows it');
    });
}

// A hand-adjusted span must reach the JSON word data, or the next operation that
// retimes from the words would silently restore the transcript's timing. Editing
// the text must then leave that adjusted span alone.
async function testTimingWriteBack() {
    console.log('→ srt-manual-editor manual timing is written back onto the words');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const mk = (text, start) => {
            const words = [];
            let t = start;
            text.split(' ').forEach(w => { words.push({ text: w, start: +t.toFixed(3), duration: 0.4 }); t += 0.4; });
            return { start, end: +t.toFixed(3), words };
        };
        const json = { segments: [mk('Hei der dette er en', 1.0), mk('neste setning her', 4.0)] };
        const first = () => [...Ed.subs()[0].line1, ...Ed.subs()[0].line2][0];

        Ed.loadJSON(json, 'writeback');
        Ed.setActive(0);
        assert.strictEqual(Ed.subs()[0].startMs, 1000, 'starts on the transcript timing');
        assert.strictEqual(first().s, 1.0, 'first word carries the transcript timing');

        // Nudge the start: the first word's timing must follow it.
        Ed.nudge('start', 200);
        assert.strictEqual(Ed.subs()[0].startMs, 1200, 'start moved');
        assert.strictEqual(first().s, 1.2, 'the nudge was written onto the first word');

        // Edit the text — including the first word, which used to drop its
        // timing — and the span must not move.
        const span = [Ed.subs()[0].startMs, Ed.subs()[0].endMs];
        Ed.setText('Hallo der dette er en');
        assert.strictEqual(JSON.stringify([Ed.subs()[0].startMs, Ed.subs()[0].endMs]), JSON.stringify(span),
            'editing the text keeps the span');
        assert.strictEqual(first().t, 'Hallo', 'the edited word is in place');
        assert.strictEqual(first().s, 1.2, 'the new first word carries the hand-set start');

        // The payoff: an operation that retimes from the words keeps the
        // hand-set start instead of snapping back to the transcript's 1.0s.
        Ed.moveWordFromNext();
        assert.strictEqual(Ed.subs()[0].startMs, 1200,
            'a retiming operation keeps the hand-set start');

        // Undo must not be poisoned: snapshots share the token objects, so the
        // write-back has to replace tokens rather than mutate them.
        Ed.loadJSON(json, 'writeback2');
        Ed.setActive(0);
        Ed.nudge('start', 200);
        Ed.undo();
        assert.strictEqual(Ed.subs()[0].startMs, 1000, 'undo restores the span');
        assert.strictEqual(first().s, 1.0, 'undo restores the word timing too');

        // SRT mode has no word timing to write to, and must stay plain strings.
        Ed.loadSRT('1\n00:00:01,000 --> 00:00:03,000\nHei der\n\n2\n00:00:04,000 --> 00:00:06,000\nog så\n', 'srt');
        Ed.setActive(0);
        Ed.nudge('start', 200);
        assert.strictEqual(typeof first(), 'string', 'SRT word tokens stay plain strings');
    });
}

// "Export project" saves the whole editor state, and importing one restores it
// VERBATIM — no pipeline, no re-chunking, no dash pass, no frame snapping.
async function testProjectRoundTrip() {
    console.log('→ srt-manual-editor project export / import');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const doc = window.document;
        const json = { segments: [{ start: 1.0, end: 4.0, words:
            'Hei der dette er en liten test av lengden her'.split(' ')
                .map((w, i) => ({ text: w, start: 1.0 + i * 0.3, duration: 0.3 })) }] };

        // Build a state worth saving: an import, an edit, and a changed option.
        Ed.loadJSON(json, 'proj');
        Ed.setActive(0);
        Ed.setBreakAt(2);
        Ed.split();
        Ed.setDashes(false);
        const saved = Ed.subs().map(s => Ed.subText(s));
        const savedTimes = Ed.subs().map(s => [s.startMs, s.endMs]);

        const out = JSON.parse(Ed.projectJSON());
        assert.strictEqual(out.format, 'srt-manual-editor-project', 'export is marked as a project file');
        assert.strictEqual(out.subs.length, Ed.count(), 'every subtitle is exported');
        assert.strictEqual(out.dashes, false, 'option state travels with the project');
        assert.strictEqual(out.frameMs, Ed.frameMs(), 'frame rate travels with the project');
        assert.ok(out.transcript && out.transcript.segments, 'the source transcript is kept for re-chunking');
        // The per-word JSON timings are in the file, not just the cue spans.
        const tok = out.subs[0].line1.find(t => t && typeof t === 'object');
        assert.ok(tok && typeof tok.t === 'string' && typeof tok.s === 'number' && typeof tok.e === 'number',
            'word tokens keep their { t, s, e } timing');

        // A project is recognised as one; a raw transcript is not.
        assert.strictEqual(Ed.isProjectData(out), true, 'project data recognised');
        assert.strictEqual(Ed.isProjectData(json), false, 'a raw transcript is not a project');

        // Round trip: everything comes back identical.
        Ed.loadSRT('1\n00:00:01,000 --> 00:00:02,000\nnoe helt annet\n', 'wipe');
        assert.strictEqual(Ed.count(), 1, 'editor really was replaced before reloading the project');
        const n = Ed.loadProject(out, 'proj');
        assert.strictEqual(n, saved.length, 'all subtitles restored');
        // Compared as JSON: the restored arrays come from Node's JSON.parse and
        // the originals from jsdom, so their Array prototypes differ and
        // deepStrictEqual would fail on the realm, not the contents.
        assert.strictEqual(JSON.stringify(Ed.subs().map(s => Ed.subText(s))), JSON.stringify(saved),
            'text and line breaks restored');
        assert.strictEqual(JSON.stringify(Ed.subs().map(s => [s.startMs, s.endMs])), JSON.stringify(savedTimes),
            'spans restored');
        assert.strictEqual(Ed.dashes(), false, 'options restored');
        assert.strictEqual(Ed.source(), 'json', 'source restored, so JSON-only features stay available');
        assert.strictEqual(Ed.canRebuildJSON(), true, 'the density slider can still re-chunk after reopening');
        assert.strictEqual(doc.getElementById('meDashes').checked, false, 'the option controls were re-synced');

        // Verbatim, not "close enough": a project holding things the pipeline
        // would normally fix must come back untouched.
        const raw = {
            format: 'srt-manual-editor-project', version: 1,
            base: 'verbatim', source: 'srt', active: 0, frameMs: 40, dashes: true, retime: true,
            subs: [
                // 1037ms is off the 40ms frame grid; the break is lopsided; the
                // two cues touch exactly, breaking the minimum gap; and cue 2
                // starts lowercase after a non-sentence end, which the dash pass
                // would normally bridge with "–".
                { id: '1', startMs: 1037, endMs: 3000, line1: ['Alle'], line2: ['barn', 'i', 'Norge', 'har', 'rett'] },
                { id: '2', startMs: 3000, endMs: 5013, line1: ['på', 'beskyttelse', 'mot', 'vold'], line2: [] },
            ],
        };
        Ed.loadProject(raw, 'verbatim');
        const [v0, v1] = Ed.subs();
        assert.strictEqual(v0.startMs, 1037, 'an off-grid start is NOT snapped to the frame grid');
        assert.strictEqual(v1.startMs, v0.endMs, 'touching cues are NOT pushed apart');
        assert.strictEqual(v0.line1.join(' '), 'Alle', 'the saved line break is NOT re-wrapped');
        assert.ok(!/–/.test(Ed.srtText()), 'no continuation dash is added on load');
        assert.strictEqual(Ed.srtText().split('\n\n').length, 2, 'both cues exported again unchanged');
    });
}

// JSON mode: a pull must retime both subtitles from the moved words' timings,
// exactly like the single-word moves do.
async function testNeighbourPullJson() {
    console.log('→ neighbour pull retimes from JSON word timing');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const mk = (text, start) => {
            const words = [];
            let t = start;
            text.split(' ').forEach(w => { words.push({ text: w, start: +t.toFixed(3), duration: 0.4 }); t += 0.4; });
            return { start, end: +t.toFixed(3), words };
        };
        Ed.loadJSON({ segments: [mk('Alle barn i Norge', 1.0), mk('har rett på beskyttelse', 5.0)] }, 'pull-json');
        assert.strictEqual(Ed.count(), 2, 'two subtitles from two segments');

        Ed.setActive(1);
        Ed.pullFromPrevious(2);   // "i Norge" (starts at 1.8s) moves in
        const a = Ed.subs()[0], b = Ed.subs()[1];
        assert.strictEqual(b.startMs, 1800, 'current subtitle starts at the first moved word');
        assert.ok(a.endMs < b.startMs, `previous ends before it (${a.endMs} < ${b.startMs})`);
        assert.ok(a.startMs % Ed.frameMs() === 0 && b.startMs % Ed.frameMs() === 0,
            'both stay on the frame grid');
    });
}

// The floating video is a PREVIEW of the burned-in subtitle: the frame takes the
// file's own aspect ratio (so a vertical clip isn't letterboxed into a landscape
// box, and its caption sits higher), and the caption is drawn on the cue's own
// two lines so a bad line break is visible there.
async function testVideoPreview() {
    console.log('→ srt-manual-editor video preview (aspect + caption)');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const doc = window.document;
        const box = doc.getElementById('floatVideo');
        const cap = doc.getElementById('floatCaption');
        assert.ok(box && cap, 'preview frame + caption present');
        // No player chrome — the control bar would sit exactly where the
        // subtitle is, and playback is keyboard-driven.
        assert.ok(!doc.getElementById('video').controls, 'no native video controls');

        // Long enough that the engine wraps it — the preview has to show the
        // break where the cue actually has it.
        Ed.loadSRT('1\n00:00:01,000 --> 00:00:06,000\n' +
            'Alle barn i Norge har gjennom Barnekonvensjonen rett på beskyttelse ' +
            'mot vold og mot alle former for overgrep\n', 'preview');
        Ed.setActive(0);
        const s = Ed.active();
        assert.ok(s.line2.length, 'the sample cue really is two lines');
        const lines = Array.from(cap.querySelectorAll('.me-float-line')).map(d => d.textContent);
        assert.strictEqual(lines.length, 2, `caption drawn on the cue's own two lines (got ${lines.length})`);
        assert.strictEqual(lines.join('\n'), Ed.subText(s), 'the caption breaks exactly where the cue breaks');

        // Moving the break moves it in the preview too.
        Ed.moveBreak(-1);
        assert.strictEqual(
            Array.from(cap.querySelectorAll('.me-float-line')).map(d => d.textContent).join('\n'),
            Ed.subText(Ed.active()), 'the preview follows the break point');

        // Landscape: the frame follows 16:9 and the caption sits near the bottom.
        window.SrtShell.lockAspect('floatVideo', 16 / 9);
        assert.ok(!box.classList.contains('me-portrait'), 'a wide file is not marked portrait');
        const w = parseInt(box.style.width, 10), h = parseInt(box.style.height, 10);
        assert.ok(Math.abs(w / h - 16 / 9) < 0.02, `frame locked to 16:9 (${w}×${h})`);

        // Vertical: the frame goes tall and the caption is lifted clear of the
        // player chrome social apps stack over a 9:16 picture.
        window.SrtShell.lockAspect('floatVideo', 9 / 16);
        assert.ok(box.classList.contains('me-portrait'), 'a tall file is marked portrait');
        const w2 = parseInt(box.style.width, 10), h2 = parseInt(box.style.height, 10);
        assert.ok(h2 > w2, `portrait frame is taller than it is wide (${w2}×${h2})`);
        assert.ok(Math.abs(w2 / h2 - 9 / 16) < 0.05, `frame locked to 9:16 (${w2}×${h2})`);

        // 9:16-only line-count PREVIEW (keys 3 / 4): a display-only reflow of
        // the floating caption. It must never touch the real line1/line2
        // break, the export, or require a 9:16 clip to even try — but must be
        // a no-op without one.
        const video = doc.getElementById('video');
        const badge = doc.getElementById('vlineBadge');
        const key = k => doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true }));
        const before = Ed.subText(Ed.active());
        const beforeSrt = Ed.srtText();

        // Still landscape (from the 16:9 lockAspect above) — no real video
        // `loadedmetadata` has fired yet, so 3 is a no-op.
        key('3');
        assert.ok(badge.classList.contains('hidden'), '3 is a no-op before any 9:16 video has loaded');

        Object.defineProperty(video, 'videoWidth', { value: 1080, configurable: true });
        Object.defineProperty(video, 'videoHeight', { value: 1920, configurable: true });
        video.dispatchEvent(new window.Event('loadedmetadata'));

        key('3');
        const preview3 = Array.from(cap.querySelectorAll('.me-float-line')).map(d => d.textContent);
        assert.ok(preview3.length > 2, `3 reflows the preview onto more than 2 lines (got ${preview3.length})`);
        assert.ok(preview3.length <= 3, `3 reflows the preview onto at most 3 lines (got ${preview3.length})`);
        assert.strictEqual(preview3.join(' '), before.replace('\n', ' '), 'the reflowed preview carries the same words, only re-broken');
        assert.strictEqual(Ed.subText(Ed.active()), before, 'the real line1/line2 break is untouched by the preview');
        assert.strictEqual(Ed.srtText(), beforeSrt, 'the exported .srt is untouched by the preview');
        assert.ok(!badge.classList.contains('hidden'), 'the badge shows while a preview override is active');
        assert.ok(/3-line/.test(badge.textContent), `the badge names the active line count (got "${badge.textContent}")`);

        key('4');
        const preview4 = Array.from(cap.querySelectorAll('.me-float-line')).map(d => d.textContent);
        assert.ok(preview4.length > 2 && preview4.length <= 4, `4 replaces it with up to 4 lines (got ${preview4.length})`);
        assert.strictEqual(preview4.join(' '), before.replace('\n', ' '), '4 still carries the same words');

        // 2 — the real "force two lines" key — also clears the preview.
        key('2');
        assert.ok(badge.classList.contains('hidden'), '2 clears the preview override and re-hides the badge');
        assert.strictEqual(
            Array.from(cap.querySelectorAll('.me-float-line')).map(d => d.textContent).join('\n'),
            Ed.subText(Ed.active()), 'the caption is back to the real two-line break');

        // Clicking the badge is the other way to clear it.
        key('4');
        assert.ok(!badge.classList.contains('hidden'), '4 sets the override again');
        badge.click();
        assert.ok(badge.classList.contains('hidden'), 'clicking the badge clears the override');

        // Back to landscape: 3 / 4 are 9:16-only, so they no-op there too.
        Object.defineProperty(video, 'videoWidth', { value: 1920, configurable: true });
        Object.defineProperty(video, 'videoHeight', { value: 1080, configurable: true });
        video.dispatchEvent(new window.Event('loadedmetadata'));
        key('3');
        assert.ok(badge.classList.contains('hidden'), '3 is a no-op back on a 16:9 clip');

        // Deselecting clears the preview rather than leaving a stale cue on it.
        Ed.remove();
        assert.strictEqual(cap.children.length, 0, 'no subtitle selected leaves the preview empty');

        // Caption font size + alignment default per the loaded clip's own shape,
        // driven off the video element's real `loadedmetadata` event (not
        // `SrtShell.lockAspect` directly, which the aspect assertions above use).
        const capFsEl = doc.getElementById('meCapFontSize');
        const capAlignEl = doc.getElementById('meCapAlign');
        Object.defineProperty(video, 'videoWidth', { value: 1920, configurable: true });
        Object.defineProperty(video, 'videoHeight', { value: 1080, configurable: true });
        video.dispatchEvent(new window.Event('loadedmetadata'));
        assert.strictEqual(box.style.getPropertyValue('--me-cap-fs'), '4.444cqh', '16:9 caption font size defaults to 48px (48/1080 = 4.444%)');
        assert.strictEqual(box.style.getPropertyValue('--me-cap-align'), 'center', '16:9 caption defaults to centered');
        assert.strictEqual(capFsEl.value, '48', '16:9 caption font size field reflects the default (px)');
        assert.strictEqual(capAlignEl.value, 'center', '16:9 caption alignment field reflects the default');

        Object.defineProperty(video, 'videoWidth', { value: 1080, configurable: true });
        Object.defineProperty(video, 'videoHeight', { value: 1920, configurable: true });
        video.dispatchEvent(new window.Event('loadedmetadata'));
        assert.strictEqual(box.style.getPropertyValue('--me-cap-fs'), '7.407cqh', '9:16 caption font size defaults to 80px (80/1080 = 7.407%)');
        assert.strictEqual(box.style.getPropertyValue('--me-cap-align'), 'left', '9:16 caption defaults to left-aligned');
        assert.strictEqual(capFsEl.value, '80', '9:16 caption font size field reflects the default (px)');
        assert.strictEqual(capAlignEl.value, 'left', '9:16 caption alignment field reflects the default');

        // A manual tweak survives reloading the SAME orientation of clip — only
        // an actual orientation change resets the fields.
        capFsEl.value = '90';
        capFsEl.dispatchEvent(new window.Event('input', { bubbles: true }));
        video.dispatchEvent(new window.Event('loadedmetadata'));
        assert.strictEqual(capFsEl.value, '90', 'a manual tweak is not reset by reloading the same orientation');
    });
}

// A subtitle built from a transcript must never hang over the silence at the end
// of a segment: its end is capped 1.5 s after the last spoken word.
async function testTailCap() {
    console.log('→ JSON build caps a subtitle 1.5s after the last spoken word');
    await loadPage('srt-manual-editor/index.html', ({ window }) => {
        const Ed = window.SrtEditor;
        const TAIL_MS = 1500;
        const w = (text, start, duration) => ({ text, start, duration });
        // Slack for the editor's own frame-grid snap, which rounds an end UP by
        // at most one frame after the builder has capped it.
        const slack = () => Ed.frameMs();

        // A 4.1 s hole between two words makes the timings "unreliable", so the
        // builder falls back to spreading the SEGMENT's span over the words —
        // and this segment is declared to run to 12 s, long after anyone speaks.
        // Without the cap the cue would sit on screen for six seconds of silence.
        const lastWordEndMs = 5900;
        Ed.loadJSON({
            segments: [{
                start: 0, end: 12.0,
                words: [w('Hei', 0.0, 0.4), w('der', 0.5, 0.4), w('og', 5.0, 0.4), w('ha', 5.5, 0.4)],
            }],
        }, 'tail');
        assert.strictEqual(Ed.count(), 1, 'one subtitle built');
        const s = Ed.subs()[0];
        assert.ok(s.endMs <= lastWordEndMs + TAIL_MS + slack(),
            `cue ends within 1.5s of the last word (${s.endMs}ms vs ${lastWordEndMs + TAIL_MS}ms)`);
        assert.ok(s.endMs >= lastWordEndMs,
            `and not before the last word finishes (${s.endMs}ms vs ${lastWordEndMs}ms)`);
        assert.ok(s.endMs < 12000, 'the segment end no longer decides the cue end');

        // The cap only ever shortens: a cue timed straight off its own words is
        // untouched, because its end already IS the last word's end.
        Ed.loadJSON({
            segments: [{
                start: 1.0, end: 3.0,
                words: [w('Alle', 1.0, 0.4), w('barn', 1.4, 0.4), w('i', 1.8, 0.2), w('Norge', 2.0, 0.5)],
            }],
        }, 'tight');
        const t = Ed.subs()[0];
        assert.ok(Math.abs(t.endMs - 2500) <= slack(),
            `a well-timed cue still ends on its last word (${t.endMs}ms vs 2500ms)`);

        // And the cap is configurable rather than hard-coded into alignChunk.
        assert.strictEqual(window.SubtitleBuilder.DEFAULTS.tailMaxS, 1.5,
            'the tail is a named default, in seconds');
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
        ['srt-manual-editor JSON + retiming', testJsonLoad],
        ['srt-engine two-line split balance', testLineBalance],
        ['frame-grid alignment', testFrameGrid],
        ['JSON import density', testDensity],
        ['continuation-dash option', testDashOption],
        ['neighbour previews + word pull', testNeighbourPull],
        ['click-a-word pushes the run out', testWordPush],
        ['R re-applies the line break', testRebalance],
        ['1 / 2 force one / two lines', testForceLines],
        ['T toggles JSON retiming', testRetimeToggle],
        ['autosave survives a failing history write', testAutosave],
        ['manual timing written back onto words', testTimingWriteBack],
        ['project export / import', testProjectRoundTrip],
        ['neighbour pull retimes from JSON', testNeighbourPullJson],
        ['video preview aspect + caption', testVideoPreview],
        ['JSON build caps the subtitle tail', testTailCap],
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