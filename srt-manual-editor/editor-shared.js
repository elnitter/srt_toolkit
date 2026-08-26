// ── Shared shell for all prototypes ──────────────────────────────────────────
// Centralises file / video / download / toast / keymap wiring so the 5 app.js
// files stay small and focus on their interaction model + renderer.

(function () {
    'use strict';
    const shell = {};

    shell.escapeHtml = (str) => String(str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    // ── Toast ────────────────────────────────────────────────────────────────
    let toastEl = null, toastTimer = null;
    shell.initToast = (id) => {
        toastEl = document.getElementById(id);
    };
    shell.toast = (msg) => {
        if (!toastEl) return;
        toastEl.textContent = msg;
        toastEl.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1600);
    };

    // ── File + video + download wiring ───────────────────────────────────────
    // opts: { srtInput, videoInput, dropZone, videoEl, download, fileName, toast }
    shell.setup = (opts) => {
        shell.initToast(opts.toastId);
        shell.toastEl = toastEl;

        // Wire "Load X…" buttons to their hidden file inputs.
        if (opts.srtBtn) {
            const btn = document.getElementById(opts.srtBtn);
            const input = document.getElementById(opts.srtInput);
            if (btn && input) btn.addEventListener('click', () => input.click());
        }
        if (opts.videoBtn) {
            const btn = document.getElementById(opts.videoBtn);
            const input = document.getElementById(opts.videoInput);
            if (btn && input) btn.addEventListener('click', () => input.click());
        }

        // SRT file input
        const srtInput = document.getElementById(opts.srtInput);
        if (srtInput) srtInput.addEventListener('change', e => {
            const f = e.target.files[0];
            e.target.value = '';
            if (f) readSrt(f);
        });

        // Video file input
        const vidInput = document.getElementById(opts.videoInput);
        const videoEl = document.getElementById(opts.videoEl);
        if (vidInput) vidInput.addEventListener('change', e => {
            const f = e.target.files[0];
            e.target.value = '';
            if (f) {
                const url = URL.createObjectURL(f);
                videoEl.src = url;
                videoEl.controls = true;
                SrtEditor.setVideo(videoEl);
                shell.onVideoLoaded && shell.onVideoLoaded(videoEl);
                decodeWaveform(f);
            }
        });

        // Drag & drop on the whole doc
        document.addEventListener('dragover', e => e.preventDefault());
        document.addEventListener('drop', e => {
            e.preventDefault();
            const f = e.dataTransfer.files && e.dataTransfer.files[0];
            if (f) {
                if (f.name.toLowerCase().endsWith('.srt') || f.type.startsWith('text/')) readSrt(f);
                else { videoEl.src = URL.createObjectURL(f); videoEl.controls = true; SrtEditor.setVideo(videoEl); shell.onVideoLoaded && shell.onVideoLoaded(videoEl); decodeWaveform(f); }
            }
        });

        // Decode the video's audio so the zoomed waveform can be rendered.
        // Local files are same-origin blob URLs, so decoding always succeeds.
        function decodeWaveform(file) {
            if (typeof window.Waveform !== 'object') return;
            showWaveLoading(true, 'Reading video…');
            Waveform.decode(file, progress => {
                if (progress.phase === 'read' && typeof progress.fraction === 'number') {
                    showWaveLoading(true, `Reading video… ${Math.round(progress.fraction * 100)}%`, progress.fraction);
                } else if (progress.phase === 'decode') {
                    showWaveLoading(true, 'Decoding audio track…', null);
                }
            })
                .then(buf => { showWaveLoading(false); SrtEditor.setAudioBuffer(buf); shell.toast('Waveform ready'); })
                .catch(err => { showWaveLoading(false); shell.toast('Waveform unavailable: ' + (err && err.message ? err.message : 'could not decode audio')); });
        }

        // Waveform loading indicator (in the editor pane next to the strip).
        // determinate: 0..1 for real progress, null for an indeterminate sweep.
        function showWaveLoading(show, msg, determinate) {
            const el = document.getElementById('waveLoading');
            const fill = document.getElementById('waveLoadFill');
            const label = document.getElementById('waveLoadMsg');
            if (!el) return;
            if (!show) { el.classList.add('hidden'); return; }
            if (label && msg) label.textContent = msg;
            el.classList.remove('hidden');
            if (!fill) return;
            if (typeof determinate === 'number') {
                fill.classList.remove('indeterminate');
                fill.style.width = Math.max(2, Math.min(100, determinate * 100)) + '%';
            } else {
                fill.classList.add('indeterminate');
                fill.style.width = '';
            }
        }

        // Download
        const dl = document.getElementById(opts.downloadId);
        if (dl) dl.addEventListener('click', () => {
            const text = SrtEditor.srtText();
            const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = `${SrtEditor.baseName()}.srt`;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
            shell.toast('Downloaded');
        });

        function readSrt(file) {
            const reader = new FileReader();
            reader.onload = e => {
                const name = file.name.replace(/\.[^/.]+$/, '');
                const count = SrtEditor.loadSRT(e.target.result, name);
                shell.toast(`Loaded ${count} subtitles (auto-processed)`);
            };
            reader.readAsText(file, 'UTF-8');
        }
    };

    // ── Keymap → action dispatcher ───────────────────────────────────────────
    // map: { 'ArrowDown': 'next', 'Enter': fn, ... }
    // Value may be: an editor method name, or a function(evt) returning true to consume.
    shell.bindKeys = (map) => {
        document.addEventListener('keydown', e => {
            // Ignore when typing in inputs/textareas
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
            // Let ⌘/Ctrl+key combos (⌘Z undo, ⌘K palette, ⌘C copy…) be handled
            // by higher-level handlers, not the plain-key map.
            if (e.metaKey || e.ctrlKey || e.altKey) return;

            const spec = map[e.key] || map[e.code];
            if (!spec) return;
            e.preventDefault();
            if (typeof spec === 'function') { spec(e); return; }
            if (typeof spec === 'string' && typeof SrtEditor[spec] === 'function') SrtEditor[spec]();
        });
    };

    // ── Key legend ───────────────────────────────────────────────────────────
    shell.renderLegend = (id, pairs) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.innerHTML = pairs.map(([k, d]) =>
            `<span class="kbd"><kbd>${shell.escapeHtml(k)}</kbd> ${shell.escapeHtml(d)}</span>`
        ).join('');
    };

    // ── Dummy data ───────────────────────────────────────────────────────────
    // Seeds the editor with a demo SRT so prototypes show content with no file
    // load. Includes long lines, two-line splits, comma continuations and short
    // entries to exercise every feature.
    shell.seedDummy = (showToast) => {
        if (SrtEditor.count() > 0) return;
        const dummy = `1
00:00:01,000 --> 00:00:04,000
As children, we grow up in a constantly changing world

2
00:00:04,500 --> 00:00:07,500
A world with many problems and a great deal of uncertainty about the future

3
00:00:08,000 --> 00:00:11,000
It is easy to feel lost and overwhelmed by everything happening around us

4
00:00:11,500 --> 00:00:14,500
We must not forget, the stories we tell ourselves shape how we live

5
00:00:15,000 --> 00:00:16,000
This one is far too short

6
00:00:16,500 --> 00:00:19,500
Let me think about what to say next for this longer caption text

7
00:00:20,000 --> 00:00:23,000
A world that changes every single day, and nobody knows exactly what comes after

8
00:00:23,500 --> 00:00:26,500
But that is exactly why we must hold on to the things we believe in

9
00:00:27,000 --> 00:00:30,000
And keep moving forward step by step no matter how difficult it seems

10
00:00:30,500 --> 00:00:33,500
In the end it is not the loud voices that matter most but the quiet ones that last
`;
        const count = SrtEditor.loadSRT(dummy, 'dummy_subtitles');
        if (showToast) shell.toast(`Demo data loaded — ${count} subtitles (auto-processed)`);
    };

    // ── Draggable + resizable floating element ─────────────────────────────────
    // el: the container (position: fixed). handle: the corner element to resize.
    // Dragging the handle resizes; dragging anywhere else on el moves it.
    // Size + position are persisted to localStorage and restored next session.
    shell.makeFloating = (elId, handleId, storageKey) => {
        const el = document.getElementById(elId);
        const handle = document.getElementById(handleId);
        if (!el || !handle) return;
        const KEY = storageKey || 'srt-manual-editor-float-rect';

        const minW = parseInt(getComputedStyle(el).minWidth, 10) || 140;
        const minH = parseInt(getComputedStyle(el).minHeight, 10) || 90;

        function save() {
            try {
                window.localStorage.setItem(KEY, JSON.stringify({
                    left: el.offsetLeft, top: el.offsetTop,
                    width: el.offsetWidth, height: el.offsetHeight,
                }));
            } catch (e) {}
        }
        function restore() {
            try {
                const d = JSON.parse(window.localStorage.getItem(KEY));
                if (!d || typeof d.width !== 'number' || typeof d.height !== 'number') return;
                el.style.width = Math.max(minW, Math.round(d.width)) + 'px';
                el.style.height = Math.max(minH, Math.round(d.height)) + 'px';
                if (typeof d.left === 'number') el.style.left = Math.round(d.left) + 'px';
                if (typeof d.top === 'number') el.style.top = Math.round(d.top) + 'px';
            } catch (e) {}
        }
        restore();

        function startMove(e) {
            e.preventDefault();
            const startX = e.clientX, startY = e.clientY;
            const startLeft = el.offsetLeft, startTop = el.offsetTop;
            el.classList.add('me-dragging');
            function move(ev) {
                el.style.left = (startLeft + (ev.clientX - startX)) + 'px';
                el.style.top = (startTop + (ev.clientY - startY)) + 'px';
            }
            function up() {
                el.classList.remove('me-dragging');
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                save();
            }
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
        }

        function startResize(e) {
            e.preventDefault();
            e.stopPropagation();
            const startX = e.clientX, startY = e.clientY;
            const startW = el.offsetWidth, startH = el.offsetHeight;
            el.classList.add('me-dragging');
            function move(ev) {
                const w = Math.max(minW, startW + (ev.clientX - startX));
                const h = Math.max(minH, startH + (ev.clientY - startY));
                el.style.width = w + 'px';
                el.style.height = h + 'px';
            }
            function up() {
                el.classList.remove('me-dragging');
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                save();
            }
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
        }

        el.addEventListener('pointerdown', startMove);
        handle.addEventListener('pointerdown', startResize);
        handle.addEventListener('click', e => e.stopPropagation());
    };

    window.SrtShell = shell;
})();