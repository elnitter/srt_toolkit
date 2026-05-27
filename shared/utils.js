// Shared utilities for SRT tools

window.onerror = function(message, source, lineno, colno, error) {
    const el = document.getElementById('error');
    if (el) el.textContent = `Error: ${message} at line ${lineno}:${colno}`;
    console.error('Error details:', error);
    return true;
};

// Convert SRT time string (HH:MM:SS,mmm or HH:MM:SS.mmm) to milliseconds
function timeToMs(timeString) {
    // Accept both ',' and '.' as the millisecond separator
    const sep = timeString.includes(',') ? ',' : '.';
    const [time, ms] = timeString.split(sep);
    const [hours, minutes, seconds] = time.split(':').map(Number);
    return (hours * 3600 + minutes * 60 + seconds) * 1000 + Number(ms || 0);
}

// Convert milliseconds to SRT time string (HH:MM:SS,mmm)
function msToTime(ms) {
    const hours = Math.floor(ms / 3600000);
    const minutes = Math.floor((ms % 3600000) / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    const milliseconds = ms % 1000;
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')},${milliseconds.toString().padStart(3, '0')}`;
}

// Shared canvas for text measurement — created once, reused on every call
const _measureCtx = document.createElement('canvas').getContext('2d');

function getTextWidth(text, font) {
    _measureCtx.font = font;
    return _measureCtx.measureText(text).width;
}

// Returns a per-tool blob URL setter. Revokes the previous URL before creating a
// new one so object URLs don't accumulate in memory across repeated updates.
function makeBlobUrlSetter() {
    let currentUrl = null;
    return function(link, content) {
        if (currentUrl) URL.revokeObjectURL(currentUrl);
        currentUrl = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
        link.href = currentUrl;
    };
}
