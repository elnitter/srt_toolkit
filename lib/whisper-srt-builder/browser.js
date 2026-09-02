// ── Whisper SRT builder — browser adapter ────────────────────────────────────
// Lets the editor (srt-manual-editor) load the CommonJS `builder-core.js`
// directly via <script>. builder-core.js does `const SrtEngine = global.SrtEngine`
// and `module.exports = {...}`. In the browser `global` is `window` and there is
// no `module`, so we shim both before including it.
//
// Usage (in index.html, AFTER shared/utils.js + shared/srt-engine.js):
//   <script src="../lib/whisper-srt-builder/browser.js"></script>
//   <script src="../lib/whisper-srt-builder/builder-core.js"></script>
//   ... then call window.SubtitleBuilder.buildSubtitleSRT(jsonData, srtText, opts).
'use strict';
window.global = window;
window.module = { exports: {} };

// Capture the builder's exports. builder-core.js reassigns module.exports at the
// end; expose that as window.SubtitleBuilder.
(function expose() {
    if (window.module && window.module.exports && window.module.exports.buildSubtitleSRT) {
        window.SubtitleBuilder = window.module.exports;
        return;
    }
    setTimeout(expose, 0);
})();