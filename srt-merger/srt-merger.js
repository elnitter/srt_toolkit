document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('input').addEventListener('input', handleInput);
    document.getElementById('mergeSlider').addEventListener('input', handleSliderChange);
    document.getElementById('fileName').addEventListener('input', () => {
        _userEditedFileName = true;
        updateDownloadLink();
    });
    document.getElementById('fileInput').addEventListener('change', handleFileInput);
    document.getElementById('breakOnPeriods').addEventListener('change', handleInput);
    document.getElementById('showTimestamps').addEventListener('change', handleInput);
    document.getElementById('breakOnSentenceEnd').addEventListener('change', handleInput);

    handleSliderChange();
});

const setBlobUrl = makeBlobUrlSetter();

// ── Filename edit tracking ────────────────────────────────────────────────────
let _userEditedFileName = false;

function handleFileInput(event) {
    const file = event.target.files[0];
    event.target.value = ''; // allow re-selecting the same file
    if (file && (file.type === 'text/plain' || file.name.endsWith('.srt'))) {
        const reader = new FileReader();
        reader.onerror = () => {
            document.getElementById('error').textContent = 'Error: could not read file.';
        };
        reader.onload = function(e) {
            _userEditedFileName = false;
            document.getElementById('input').value = e.target.result;
            handleInput();
            // Override auto-suggestion with the actual file name
            const baseName = file.name.replace(/\.[^/.]+$/, '');
            document.getElementById('fileName').value = `${baseName}_merged`;
        };
        reader.readAsText(file, 'UTF-8');
    }
}

function handleSliderChange() {
    document.getElementById('sliderValue').textContent = getActualMergeDuration();
    handleInput();
}

function handleInput() {
    mergeSRT();
    updateFileName();
}

function updateFileName() {
    if (!_userEditedFileName) {
        const fileNameInput = document.getElementById('fileName');
        fileNameInput.value = getSuggestedFileName(document.getElementById('input').value);
    }
    updateDownloadLink();
}

function getSuggestedFileName(input) {
    const firstEntry = input.split('\n\n')[0];
    if (firstEntry) {
        const lines = firstEntry.split('\n');
        const textLine = lines.length > 2 ? lines[2] : '';
        let fileName = textLine ? textLine.trim() : 'merged';

        fileName = fileName.substring(0, 30);
        fileName = fileName.replace(/[<>:"/\\|?*]/g, '_');

        return fileName ? `${fileName}_merged` : 'merged';
    }
    return 'merged';
}

function updateDownloadLink() {
    const downloadLink = document.getElementById('download');
    const fileName = document.getElementById('fileName').value;
    const safeFileName = fileName.replace(/[<>:"/\\|?*]/g, '_');
    downloadLink.download = `${safeFileName}.srt`;
}

function mergeSRT() {
    try {
        const input = document.getElementById('input').value;
        const mergeDuration = getActualMergeDuration();

        if (!input.trim()) {
            document.getElementById('output').value = '';
            document.getElementById('summary').innerHTML = '';
            return;
        }

        const breakOnPeriods = document.getElementById('breakOnPeriods').checked;
        const breakOnSentenceEnd = document.getElementById('breakOnSentenceEnd').checked;
        const showTimestamps = document.getElementById('showTimestamps').checked;

        const entries = parseSRT(input);
        const mergedEntries = mergeEntries(entries, mergeDuration, { breakOnPeriods, breakOnSentenceEnd });
        const outputText = formatSRT(mergedEntries, showTimestamps);

        document.getElementById('output').value = outputText;
        document.getElementById('error').textContent = '';

        const downloadLink = document.getElementById('download');
        setBlobUrl(downloadLink, outputText);
        downloadLink.style.display = outputText ? 'inline-block' : 'none';

        updateSummary(entries.length, mergedEntries.length, mergeDuration);
        updateDownloadLink();
    } catch (error) {
        console.error('Error in mergeSRT:', error);
        document.getElementById('error').textContent = `Error: ${error.message}`;
    }
}

function parseSRT(input) {
    // Strip BOM and normalise line endings before splitting into blocks
    const text = input.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const entries = [];
    const blocks = text.trim().split('\n\n');

    blocks.forEach(block => {
        const lines = block.split('\n');
        if (lines.length >= 3) {
            const id = lines[0].trim();
            const timecode = lines[1].trim();
            const text = lines.slice(2).join('\n').trim();

            if (timecode.includes(' --> ')) {
                const [startTime, endTime] = timecode.split(' --> ');
                entries.push({
                    id: parseInt(id),
                    startTime: startTime.trim(),
                    endTime: endTime.trim(),
                    text: text,
                    startMs: timeToMs(startTime.trim()),
                    endMs: timeToMs(endTime.trim())
                });
            }
        }
    });

    return entries.sort((a, b) => a.startMs - b.startMs);
}

function mergeEntries(entries, mergeDurationSeconds, breakOptions) {
    if (entries.length === 0) return [];

    const mergeDurationMs = mergeDurationSeconds * 1000;
    const merged = [];
    let currentGroup = [entries[0]];

    for (let i = 1; i < entries.length; i++) {
        const currentEntry = entries[i];
        const groupStartMs = currentGroup[0].startMs;
        const groupEndMs = Math.max(...currentGroup.map(e => e.endMs));

        const potentialEndMs = Math.max(groupEndMs, currentEntry.endMs);
        const potentialDuration = potentialEndMs - groupStartMs;

        if (potentialDuration <= mergeDurationMs) {
            currentGroup.push(currentEntry);
        } else {
            merged.push(mergeGroup(currentGroup, breakOptions));
            currentGroup = [currentEntry];
        }
    }

    if (currentGroup.length > 0) {
        merged.push(mergeGroup(currentGroup, breakOptions));
    }

    return merged;
}

function mergeGroup(group, { breakOnPeriods, breakOnSentenceEnd }) {
    if (group.length === 1) {
        return group[0];
    }

    const startTime = group[0].startTime;
    // Use the actual maximum end time across the group — not necessarily the last entry
    const maxEndMs = Math.max(...group.map(e => e.endMs));
    const endTime = msToTime(maxEndMs);

    let combinedText = group.map(entry =>
        entry.text.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim()
    ).join(' ');

    if (breakOnSentenceEnd) {
        combinedText = combinedText.replace(/([.!?]) /g, '$1\n');
    } else if (breakOnPeriods) {
        combinedText = combinedText.replace(/\. /g, '.\n');
    }

    return {
        id: group[0].id,
        startTime: startTime,
        endTime: endTime,
        text: combinedText,
        startMs: group[0].startMs,
        endMs: maxEndMs,
    };
}

function formatSRT(entries, showTimestamps) {
    if (showTimestamps) {
        return entries.map((entry, index) =>
            `${index + 1}\n${entry.startTime} --> ${entry.endTime}\n${entry.text}`
        ).join('\n\n');
    } else {
        return entries.map(entry => entry.text).join('\n\n');
    }
}

function getActualMergeDuration() {
    const sliderVal = parseInt(document.getElementById('mergeSlider').value);

    if (sliderVal <= 70) {
        return Math.round(1 + (sliderVal / 70) * 29);
    } else {
        return Math.round(30 + ((sliderVal - 70) / 30) * 150);
    }
}

function updateSummary(originalCount, mergedCount, mergeDuration) {
    const reductionPercent = originalCount > 0
        ? Math.round(((originalCount - mergedCount) / originalCount) * 100)
        : 0;
    document.getElementById('summary').innerHTML = `
        <p><strong>Original entries:</strong> ${originalCount}<br>
        <strong>Merged entries:</strong> ${mergedCount}<br>
        <strong>Reduction:</strong> ${reductionPercent}% (${originalCount - mergedCount} entries merged)<br>
        <strong>Merge duration:</strong> ${mergeDuration} seconds</p>`;
}
