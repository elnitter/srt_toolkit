document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('input').addEventListener('input', handleInput);
    document.getElementById('fileName').addEventListener('input', () => {
        _userEditedFileName = true;
        updateDownloadLink();
    });
});

const setBlobUrl = makeBlobUrlSetter();

// ── Filename edit tracking ────────────────────────────────────────────────────
let _userEditedFileName = false;

function handleInput() {
    convertToSRT();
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
    const firstTimeCodeMatch = input.match(/\d{1,2}:\d{2}(:\d{2})?([:.,]\d{2,3})?/);
    let fileName = firstTimeCodeMatch
        ? input.substring(0, firstTimeCodeMatch.index).trim()
        : input.trim();

    fileName = fileName.substring(0, 50);
    fileName = fileName.replace(/[<>:"/\\|?*]/g, '_');

    return fileName || 'output';
}

function updateDownloadLink() {
    const downloadLink = document.getElementById('download');
    const fileName = document.getElementById('fileName').value;
    const safeFileName = fileName.replace(/[<>:"/\\|?*]/g, '_');
    downloadLink.download = `${safeFileName}.srt`;
}

function convertToSRT() {
    try {
        // Strip BOM and normalise line endings
        const input = document.getElementById('input').value
            .replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const lines = input.split('\n');
        let srtOutput = [];
        let currentEntry = null;
        let mergedCount = 0;
        let overlaps = [];
        let merges = [];

        const timeCodeRegex = /(\d{1,2}:\d{2}(:\d{2})?([:.,]\d{2,3})?)\s*([-–—])?\s*(\d{1,2}:\d{2}(:\d{2})?([:.,]\d{2,3})?)?/;

        lines.forEach((line, index) => {
            const match = line.match(timeCodeRegex);
            if (match) {
                const startTime = convertToSRTTime(match[1]);
                let endTime;
                if (match[5]) {
                    endTime = convertToSRTTime(match[5]);
                } else {
                    let nextTimeCode = null;
                    for (let i = index + 1; i < lines.length; i++) {
                        const nextMatch = lines[i].match(timeCodeRegex);
                        if (nextMatch) {
                            nextTimeCode = nextMatch[1];
                            break;
                        }
                    }
                    if (nextTimeCode) {
                        endTime = subtractMilliseconds(convertToSRTTime(nextTimeCode), 80);
                    } else {
                        endTime = addSeconds(startTime, 10);
                    }
                }

                const text = line.substring(match[0].length).trim();

                if (currentEntry && currentEntry.startTime === startTime) {
                    merges.push({
                        time: startTime,
                        originalTexts: [currentEntry.text, text],
                        mergedText: `${currentEntry.text} ${text}`.trim()
                    });
                    currentEntry.text = `${currentEntry.text} ${text}`.trim();
                    currentEntry.endTime = endTime;
                    mergedCount++;
                } else {
                    if (currentEntry) {
                        srtOutput.push(currentEntry);
                    }
                    currentEntry = { startTime, endTime, text };
                }
            } else if (currentEntry) {
                currentEntry.text = `${currentEntry.text} ${line.trim()}`.trim();
            }
        });

        if (currentEntry) {
            srtOutput.push(currentEntry);
        }

        for (let i = 0; i < srtOutput.length - 1; i++) {
            const currentEntry = srtOutput[i];
            const nextEntry = srtOutput[i + 1];
            if (timeToMs(currentEntry.endTime) > timeToMs(nextEntry.startTime)) {
                overlaps.push({
                    entry1: { index: i + 1, ...currentEntry },
                    entry2: { index: i + 2, ...nextEntry }
                });
            }
        }

        let outputText = '';
        srtOutput.forEach((entry, index) => {
            outputText += `${index + 1}\n${entry.startTime} --> ${entry.endTime}\n${entry.text}\n\n`;
        });

        document.getElementById('output').value = outputText.trim();
        document.getElementById('error').textContent = '';

        const inputTimeCodes = srtOutput.length + mergedCount;
        let summaryText = `<p><strong>Input time codes:</strong> ${inputTimeCodes}<br>
                           <strong>Output time codes:</strong> ${srtOutput.length}<br>
                           <strong>Merged texts:</strong> ${mergedCount}</p>`;

        const downloadLink = document.getElementById('download');
        const downloadWarning = document.getElementById('downloadWarning');

        if (overlaps.length === 0) {
            setBlobUrl(downloadLink, outputText);
            downloadLink.style.display = outputText ? 'inline-block' : 'none';
            downloadWarning.textContent = '';
        } else {
            downloadLink.style.display = 'none';
            downloadWarning.textContent = 'Download is disabled due to overlapping time codes. Please fix the overlaps and try again.';
        }

        if (merges.length > 0) {
            summaryText += `<p><strong>Merged Texts:</strong></p>`;
            merges.forEach((merge, index) => {
                summaryText += `
                    <p><strong>${index + 1}. Merge at ${merge.time}:</strong></p>
                    <p style="margin-left: 20px;">
                        <strong>Original texts:</strong><br>
                        <span style="margin-left: 20px;">1. "${merge.originalTexts[0]}"</span><br>
                        <span style="margin-left: 20px;">2. "${merge.originalTexts[1]}"</span>
                    </p>
                    <p style="margin-left: 20px;">
                        <strong>Merged text:</strong><br>
                        <span style="margin-left: 20px;">"${merge.mergedText}"</span>
                    </p>`;
            });
        }

        if (overlaps.length > 0) {
            summaryText += `<p><strong style="color: var(--error);">Warning: ${overlaps.length} overlap(s) detected:</strong></p>`;
            overlaps.forEach((overlap, index) => {
                summaryText += `
                    <p><strong>${index + 1}. Overlap between:</strong></p>
                    <p style="margin-left: 20px;">
                        <strong>Entry ${overlap.entry1.index}:</strong> <i>${overlap.entry1.startTime} --> ${overlap.entry1.endTime}</i><br>
                        <span style="margin-left: 20px;">"${overlap.entry1.text}"</span>
                    </p>
                    <p style="margin-left: 20px;">
                        <strong>Entry ${overlap.entry2.index}:</strong> <i>${overlap.entry2.startTime} --> ${overlap.entry2.endTime}</i><br>
                        <span style="margin-left: 20px;">"${overlap.entry2.text}"</span>
                    </p>`;
            });
        }

        document.getElementById('summary').innerHTML = summaryText;

        updateDownloadLink();
    } catch (error) {
        console.error('Error in convertToSRT:', error);
        document.getElementById('error').textContent = `Error: ${error.message}`;
    }
}

function convertToSRTTime(time) {
    let [hours, minutes, seconds, frames] = time.split(/[:.,]/);

    // Check from fewest components to most to assign correctly
    if (minutes === undefined) {
        // Single component — treat as seconds only
        [hours, minutes, seconds] = ['00', '00', hours];
    } else if (seconds === undefined) {
        // Two components — treat as MM:SS
        [hours, minutes, seconds] = ['00', hours, minutes];
    }

    hours = (hours || '00').toString().padStart(2, '0');
    minutes = (minutes || '00').toString().padStart(2, '0');
    seconds = (seconds || '00').toString().padStart(2, '0');

    if (frames !== undefined) {
        // Convert frames to milliseconds (assuming 25 fps)
        const milliseconds = frames.length === 2 ? Math.round(parseInt(frames) * 40) : parseInt(frames);
        return `${hours}:${minutes}:${seconds},${milliseconds.toString().padStart(3, '0')}`;
    } else {
        return `${hours}:${minutes}:${seconds},000`;
    }
}

function subtractMilliseconds(time, msToSubtract) {
    return msToTime(Math.max(0, timeToMs(time) - msToSubtract));
}

function addSeconds(time, seconds) {
    return msToTime(timeToMs(time) + seconds * 1000);
}
