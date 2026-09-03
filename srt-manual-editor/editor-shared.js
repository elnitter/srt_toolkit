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
    // opts: { srtInput, srtBtn, videoInput, videoBtn, videoEl, downloadId, toastId }
    // `srtInput` takes BOTH .srt and .json — one picker, routed by extension.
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
        // Subtitle file input — one picker for both formats. A WhisperX /
        // Premiere `.json` transcript is loaded word-timed; anything else is
        // read as SRT text.
        const srtInput = document.getElementById(opts.srtInput);
        if (srtInput) srtInput.addEventListener('change', e => {
            const f = e.target.files[0];
            e.target.value = '';
            if (f) readSubtitleFile(f);
        });

        // Video file input
        const vidInput = document.getElementById(opts.videoInput);
        const videoEl = document.getElementById(opts.videoEl);
        if (vidInput) vidInput.addEventListener('change', e => {
            const f = e.target.files[0];
            e.target.value = '';
            if (f) loadMedia(f, f.name);
        });

        // Everything that plays goes through here — picked, dropped or fetched.
        // The source is always a Blob, never a remote URL: an object URL seeks
        // instantly and the same Blob is what the waveform is decoded from, so
        // one read serves both. Audio-only (the transcriber hands over the
        // interview's mp3) works exactly the same — the frame stays black, the
        // waveform and the timing do not care.
        function loadMedia(blob, name) {
            videoEl.src = URL.createObjectURL(blob);
            // No native controls: the bar would sit over the bottom of the
            // frame — exactly where the subtitle is — and playback is
            // keyboard-driven anyway (Space / Ctrl+Space / Ctrl+Shift+Space).
            videoEl.controls = false;
            SrtEditor.setVideo(videoEl);
            SrtEditor.setVideoName(name);
            shell.onVideoLoaded && shell.onVideoLoaded(videoEl);
            shell.onVideoNameChanged && shell.onVideoNameChanged();
            decodeWaveform(blob);
        }
        shell.loadMedia = loadMedia;

        // Drag & drop on the whole doc
        document.addEventListener('dragover', e => e.preventDefault());
        document.addEventListener('drop', e => {
            e.preventDefault();
            const f = e.dataTransfer.files && e.dataTransfer.files[0];
            if (f) {
                const name = (f.name || '').toLowerCase();
                if (name.endsWith('.json') || name.endsWith('.srt') || f.type.startsWith('text/')) readSubtitleFile(f);
                else loadMedia(f, f.name);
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
        function saveFile(text, name, type) {
            const url = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = name;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
        }

        const dl = document.getElementById(opts.downloadId);
        if (dl) dl.addEventListener('click', () => {
            saveFile(SrtEditor.srtText(), `${SrtEditor.baseName()}.srt`);
            shell.toast('Downloaded');
        });

        // Export the whole project (state + word timings), reloadable verbatim.
        const dlp = document.getElementById(opts.projectId);
        if (dlp) dlp.addEventListener('click', () => {
            if (!SrtEditor.count()) { shell.toast('Nothing to export yet'); return; }
            saveFile(SrtEditor.projectJSON(), `${SrtEditor.baseName()}.project.json`, 'application/json');
            shell.toast(`Exported ${SrtEditor.count()} subtitles as a project`);
        });

        // Route a dropped/picked subtitle file to the right loader. The
        // extension decides; a `.txt` holding JSON is still detected by its
        // first non-space character, since the two formats never look alike.
        function readSubtitleFile(file) {
            const base = baseNameOf(file);
            const reader = new FileReader();
            reader.onload = e => loadSubtitleText(String(e.target.result || ''), base,
                                                  (file.name || '').toLowerCase().endsWith('.json'));
            reader.readAsText(file, 'UTF-8');
        }

        function baseNameOf(file) { return file.name.replace(/\.[^/.]+$/, ''); }

        // One entry point for text from anywhere — a picked file, a drop, or a
        // URL. `isJson` is what the extension said; a `.txt` holding JSON is
        // still detected by its first non-space character, since the two
        // formats never look alike.
        function loadSubtitleText(text, base, isJson) {
            if (isJson || /^\s*[{[]/.test(text)) loadJsonText(text, base);
            else {
                const count = SrtEditor.loadSRT(text, base);
                shell.toast(`Loaded ${count} subtitles (auto-processed)`);
            }
        }
        shell.loadSubtitleText = loadSubtitleText;

        function loadJsonText(text, base) {
            let data = null;
            try { data = JSON.parse(text); }
            catch (err) { shell.toast('Invalid JSON: ' + (err && err.message ? err.message : 'parse error')); return; }
            // A project export is restored as-is; only a raw transcript is built.
            if (SrtEditor.isProjectData && SrtEditor.isProjectData(data)) {
                const n = SrtEditor.loadProject(data, base);
                if (n > 0) shell.toast(`Restored project — ${n} subtitles, exactly as saved`);
                return;
            }
            const count = SrtEditor.loadJSON(data, base);
            if (count > 0) shell.toast(`Loaded ${count} subtitles (word-timed from JSON)`);
        }
    };

    // ── Opening a file the page was pointed at ───────────────────────────────
    // `?json=<url>&name=<base>` (or `?srt=<url>`) loads that file straight into
    // the editor, so another program can hand a transcript over instead of the
    // user finding it in a picker. It needs the page to be served over http —
    // on a file:// URL the browser refuses to fetch anything, and the promise
    // rejects with the reason on screen.
    shell.openFromQuery = () => {
        let params;
        try { params = new URLSearchParams(window.location.search); } catch (e) { return null; }
        const url = params.get('json') || params.get('srt');
        const media = params.get('media');
        if (!url && !media) return null;
        const isJson = !!params.get('json');
        const base = params.get('name') || decodeURIComponent(url || media).replace(/^.*\//, '').replace(/\.[^/.]+$/, '') || 'transcript';

        // The media is fetched whole, as a Blob, so playback can seek and the
        // waveform can be decoded from the same read. It comes second: the
        // subtitles are the point, and a slow or missing audio file must not
        // hold them up or take the page down with it.
        const withMedia = (r) => {
            if (!media || !shell.loadMedia) return r;
            return fetch(media)
                .then(res => { if (!res.ok) throw new Error(`${res.status} ${res.statusText}`); return res.blob(); })
                .then(blob => { shell.loadMedia(blob, params.get('mediaName') || 'audio'); return r; })
                .catch(err => {
                    shell.toast('Subtitles loaded, but the audio did not: ' +
                                (err && err.message ? err.message : 'load failed'));
                    return r;
                });
        };

        if (!url) return Promise.resolve().then(() => withMedia(base));
        return fetch(url)
            .then(r => { if (!r.ok) throw new Error(`${r.status} ${r.statusText}`); return r.text(); })
            .then(text => { shell.loadSubtitleText(text, base, isJson); return base; })
            .then(withMedia)
            .catch(err => {
                shell.toast('Could not open the file it was pointed at: ' +
                            (err && err.message ? err.message : 'load failed'));
                throw err;
            });
    };

    // ── Keymap → action dispatcher ───────────────────────────────────────────
    // map: { 'ArrowDown': 'next', 'Enter': fn, ... }
    // Value may be: an editor method name, or a function(evt) returning true to consume.
    shell.bindKeys = (map) => {
        document.addEventListener('keydown', e => {
            // Ignore when typing in inputs/textareas
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
            // Ctrl+Space also toggles play/pause (in addition to plain Space);
            // Ctrl+Shift+Space plays/pauses without seeking to the subtitle start.
            if (e.ctrlKey && !e.metaKey && (e.key === ' ' || e.code === 'Space')) {
                e.preventDefault();
                if (e.shiftKey && typeof SrtEditor.playHere === 'function') SrtEditor.playHere();
                else if (typeof SrtEditor.playPause === 'function') SrtEditor.playPause();
                return;
            }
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

    // ── Key legend (quicksheet) ───────────────────────────────────────────────
    // Accepts an array of either [key, desc] pairs or { title, keys: [[k,d]…] }
    // groups, rendered as labelled clusters for easier scanning. The legend
    // lives in a collapsible right-hand sidebar (see #legend / #legendBody).
    shell.renderLegend = (id, groups) => {
        const body = document.getElementById(id);
        if (!body) return;
        body.innerHTML = groups.map(g => {
            const pairs = Array.isArray(g) ? g : g.keys;
            const html = pairs.map(([k, d]) =>
                `<span class="kbd"><kbd>${shell.escapeHtml(k)}</kbd> ${shell.escapeHtml(d)}</span>`
            ).join('');
            return Array.isArray(g)
                ? html
                : `<div class="legend-group"><span class="legend-title">${shell.escapeHtml(g.title)}</span>${html}</div>`;
        }).join('');
    };
    // Collapse / expand the quicksheet sidebar. Open by default when the screen
    // is wide enough (CSS controls base visibility); the toggle adds/removes a
    // "collapsed" class and persists the choice.
    shell.bindLegendToggle = (toggleId, closeId, legendId, storageKey) => {
        const aside = document.getElementById(legendId);
        const toggle = document.getElementById(toggleId);
        const close = document.getElementById(closeId);
        if (!aside) return;
        const KEY = storageKey || 'srt-manual-editor-legend-collapsed';
        let collapsed = false;
        try { collapsed = window.localStorage.getItem(KEY) === '1'; } catch (e) {}
        const apply = () => {
            aside.classList.toggle('me-collapsed', collapsed);
            toggle && toggle.classList.toggle('me-legend-open', collapsed);
        };
        apply();
        if (toggle) toggle.addEventListener('click', () => { collapsed = !collapsed; apply(); save(); });
        if (close) close.addEventListener('click', () => { collapsed = true; apply(); save(); });
        function save() { try { window.localStorage.setItem(KEY, collapsed ? '1' : '0'); } catch (e) {} }
    };

    // ── Draggable + resizable floating element ─────────────────────────────────
    // el: the container (position: fixed). handle: the corner element to resize.
    // Dragging the handle resizes; dragging anywhere else on el moves it.
    // Size + position are persisted to localStorage and restored next session.
    //
    // An element may also be ASPECT-LOCKED (see `shell.lockAspect`): once the
    // video's real dimensions are known, the frame follows them, so a 9:16 file
    // gets a tall window and nothing is ever letterboxed. When locked, a resize
    // drives the WIDTH only and the height is derived.
    const floaters = {};
    shell.makeFloating = (elId, handleId, storageKey) => {
        const el = document.getElementById(elId);
        const handle = document.getElementById(handleId);
        if (!el || !handle) return;
        const KEY = storageKey || 'srt-manual-editor-float-rect';

        const minW = parseInt(getComputedStyle(el).minWidth, 10) || 140;
        const minH = parseInt(getComputedStyle(el).minHeight, 10) || 90;
        // Aspect ratio (width / height) once a video has reported its size.
        let aspect = 0;
        // Height that goes with the current width under the lock, clamped so a
        // very wide file can't produce a sliver and a tall one can't run off the
        // screen. The width is what the user drags, so it is authoritative.
        function heightFor(w) { return Math.max(minH, Math.round(w / aspect)); }
        // The width the frame is currently at. `offsetWidth` is the truth once
        // laid out, but it is 0 before first layout (and in jsdom, which does no
        // layout at all), so fall back to the inline width a resize/restore set
        // and finally to the stylesheet's own width.
        function currentWidth() {
            const inline = parseFloat(el.style.width);
            if (inline > 0) return inline;
            if (el.offsetWidth > 0) return el.offsetWidth;
            return parseFloat(getComputedStyle(el).width) || minW;
        }
        function applyAspect() {
            if (!aspect) return;
            const w = Math.max(minW, currentWidth());
            // Keep the frame inside the viewport when a portrait video suddenly
            // makes it much taller than the landscape one it replaced.
            const maxH = Math.max(minH, window.innerHeight - 40);
            let h = heightFor(w);
            let width = w;
            if (h > maxH) { h = maxH; width = Math.max(minW, Math.round(h * aspect)); }
            el.style.width = width + 'px';
            el.style.height = h + 'px';
            save();
        }
        floaters[elId] = {
            setAspect(ratio) {
                if (!(ratio > 0)) return;
                aspect = ratio;
                el.classList.toggle('me-portrait', ratio < 1);
                applyAspect();
            },
        };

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
                if (aspect) {
                    // Locked: the drag sets the width, the height follows. Take
                    // whichever axis the pointer moved further on so the corner
                    // still tracks the cursor diagonally.
                    const fromH = Math.max(minH, startH + (ev.clientY - startY)) * aspect;
                    const width = Math.max(minW, Math.round(Math.max(w, fromH)));
                    el.style.width = width + 'px';
                    el.style.height = heightFor(width) + 'px';
                    return;
                }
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

    // Lock a floating element to a width/height ratio — called once the video
    // reports its real dimensions, so the preview frame matches the file rather
    // than letterboxing it inside a fixed box.
    shell.lockAspect = (elId, ratio) => {
        const f = floaters[elId];
        if (f) f.setAspect(ratio);
    };

    window.SrtShell = shell;
})();