// ── Waveform engine ─────────────────────────────────────────────────────────
// Decodes a video's audio track via the Web Audio API and draws a zoomed
// waveform strip for a small time window (used to check a subtitle starts in
// the right place).
//
//  Waveform.decode(file) → Promise<AudioBuffer>
//  Waveform.draw(canvas, buffer, opts)   // opts: view window + subtitle span
//
// Peaks are computed on demand for the visible window only, so no large
// per-video peak arrays are held in memory.

(function () {
    'use strict';

    const PRIMARY = '#5C67F2';
    const MUTED = '#64728A';

    let actx = null;
    function audioContext() {
        if (actx) return actx;
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return null;
        actx = new C();
        return actx;
    }

    // Decode a video/audio file's audio track into an AudioBuffer.
    // onProgress receives { phase: 'read'|'decode', fraction: 0..1|null }.
    // 'read' reports real file-read progress; 'decode' has no progress events,
    // so fraction is null (caller switches to an indeterminate indicator).
    //
    // Nothing here waits for the context to resume. A context created before
    // the page has been clicked in starts suspended, and `resume()` on a
    // suspended context returns a promise that stays pending until the browser
    // sees a user gesture — so a page opened programmatically (the transcriber
    // hands the editor a `?media=` URL) sat on "Reading video…" forever. The
    // context is only ever used to decode: `decodeAudioData` does not need it
    // running, so the resume is fired off for the browsers that like it and
    // the decode goes ahead regardless.
    function decode(file, onProgress) {
        return new Promise(function (resolve, reject) {
            const ac = audioContext();
            if (!ac) return reject(new Error('Web Audio is not supported in this browser'));
            const notify = (p) => { if (onProgress) onProgress(p); };
            if (ac.state === 'suspended' && typeof ac.resume === 'function') {
                try { const r = ac.resume(); if (r && r.catch) r.catch(() => {}); } catch (e) {}
            }
            Promise.resolve()
                .then(() => readFile(file, f => notify({ phase: 'read', fraction: f })))
                .then(function (arrBuf) {
                    notify({ phase: 'decode', fraction: null });
                    const p = ac.decodeAudioData(arrBuf);
                    if (p && typeof p.then === 'function') return p;
                    // Older WebKit/Edge callback form (decodeAudioData detaches
                    // the buffer, so decode from a fresh read).
                    return readFile(file, () => {})
                        .then(function (fresh) {
                            return new Promise(function (res, rej) { ac.decodeAudioData(fresh, res, rej); });
                        });
                })
                .then(resolve, reject);
        });
    }

    // Read a file's bytes with progress reporting, via FileReader.
    function readFile(file, onProgress) {
        return new Promise(function (resolve, reject) {
            const fr = new FileReader();
            fr.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
            fr.onload = () => resolve(fr.result);
            fr.onerror = () => reject(fr.error || new Error('Could not read file'));
            fr.readAsArrayBuffer(file);
        });
    }

    // Size the canvas backing store to its CSS box (DPR-aware) and return the
    // drawing context plus CSS pixel dimensions.
    function setupCanvas(canvas) {
        const dpr = (window.devicePixelRatio || 1);
        const w = canvas.clientWidth || 640;
        const h = canvas.clientHeight || 88;
        canvas.width = Math.max(1, Math.round(w * dpr));
        canvas.height = Math.max(1, Math.round(h * dpr));
        const ctx = canvas.getContext('2d');
        if (!ctx || typeof ctx.fillRect !== 'function') return null;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return { ctx, w: Math.round(w), h: Math.round(h) };
    }

    function msToX(viewStart, span, px, ms) {
        return Math.max(0, Math.min(px, (ms - viewStart) / span * px));
    }

    // opts: { viewStartMs, viewEndMs, subStartMs, subEndMs, target }
    function draw(canvas, buffer, o) {
        const sc = setupCanvas(canvas);
        if (!sc) return;
        const { ctx, w, h } = sc;

        const dur = buffer.duration * 1000;
        const viewStart = Math.max(0, o.viewStartMs);
        const viewEnd = Math.min(dur, o.viewEndMs);
        const span = viewEnd - viewStart;
        if (span <= 0) return;

        // Background
        ctx.fillStyle = '#F7F8FB';
        ctx.fillRect(0, 0, w, h);

        // Compute min/max per pixel column for the visible window.
        const rate = buffer.sampleRate;
        const channels = [];
        for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
        const n = channels[0].length;
        const px = w;
        const cols = new Array(px);
        let gmax = 0;
        for (let x = 0; x < px; x++) {
            const t0 = viewStart + span * x / px;
            const t1 = viewStart + span * (x + 1) / px;
            const s0 = Math.max(0, Math.min(n - 1, Math.floor(t0 * rate / 1000)));
            const s1 = Math.max(0, Math.min(n, Math.ceil(t1 * rate / 1000)));
            let mn = 1, mx = -1;
            for (let c = 0; c < channels.length; c++) {
                const d = channels[c];
                for (let i = s0; i < s1; i++) {
                    const v = d[i];
                    if (v < mn) mn = v;
                    if (v > mx) mx = v;
                }
            }
            const abs = Math.max(Math.abs(mn), Math.abs(mx));
            cols[x] = { mn, mx, abs };
            if (abs > gmax) gmax = abs;
        }
        if (gmax <= 0) gmax = 1;

        // Bars, normalised to the window's loudest peak so speech is visible.
        const mid = h / 2;
        ctx.fillStyle = 'rgba(92,103,242,0.5)';
        const maxH = h * 0.9 / 2;
        for (let x = 0; x < px; x++) {
            const hgt = Math.max(1, (cols[x].abs / gmax) * maxH);
            ctx.fillRect(x, mid - hgt, 1, hgt * 2);
        }

        // Subtitle span overlay
        const xSub = msToX(viewStart, span, px, o.subStartMs);
        const xEnd = msToX(viewStart, span, px, o.subEndMs);
        ctx.fillStyle = 'rgba(236,239,254,0.55)';
        ctx.fillRect(xSub, 0, Math.max(1, xEnd - xSub), h);

        // Boundary markers — the active target is drawn bold + labelled.
        drawMarker(ctx, w, h, xSub, o.target === 'start', 'start');
        drawMarker(ctx, w, h, xEnd, o.target === 'end', 'end');
    }

    function drawMarker(ctx, w, h, x, active, label) {
        ctx.fillStyle = active ? PRIMARY : MUTED;
        ctx.fillRect(Math.max(0, x - 1), 0, active ? 3 : 1, h);
        if (active) {
            ctx.font = '700 10px Lato, sans-serif';
            const labelW = ctx.measureText(label).width;
            const tx = Math.min(w - labelW - 3, Math.max(2, x - labelW / 2));
            ctx.fillStyle = PRIMARY;
            ctx.fillRect(tx, 1, labelW + 4, 12);
            ctx.fillStyle = '#fff';
            ctx.fillText(label, tx + 2, 10);
        }
    }

    window.Waveform = { decode, draw };
})();
