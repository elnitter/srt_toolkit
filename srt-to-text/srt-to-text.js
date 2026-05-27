document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('input').addEventListener('input', handleInput);
    document.getElementById('format').addEventListener('input', handleInput);
    document.getElementById('lineBreakHandling').addEventListener('change', handleInput);
    document.getElementById('fileName').addEventListener('input', () => {
        _userEditedFileName = true;
        updateDownloadLink();
    });
});

const setBlobUrl = makeBlobUrlSetter();

// ── Filename edit tracking ────────────────────────────────────────────────────
let _userEditedFileName = false;

function handleInput() {
    convertFromSRT();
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
    // Get first line that's not a number or timestamp
    const lines = input.split('\n');
    let fileName = '';
    for (const line of lines) {
        if (!/^\d+$/.test(line.trim()) && !/^\d{2}:\d{2}:\d{2},\d{3}/.test(line.trim())) {
            fileName = line.trim();
            break;
        }
    }

    fileName = fileName.substring(0, 50);
    fileName = fileName.replace(/[<>:"/\\|?*]/g, '_');

    return fileName || 'output';
}

function updateDownloadLink() {
    const downloadLink = document.getElementById('download');
    const fileName = document.getElementById('fileName').value;
    const safeFileName = fileName.replace(/[<>:"/\\|?*]/g, '_');
    downloadLink.download = `${safeFileName}.txt`;
}

function convertFromSRT() {
    try {
        const rawInput = document.getElementById('input').value;
        // Strip BOM and normalise line endings
        const input = rawInput.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        let format = document.getElementById('format').value || 'HH:MM:SS <Text>';
        const lineBreakHandling = document.getElementById('lineBreakHandling').value;
        const lines = input.split('\n');
        let outputLines = [];
        let currentEntry = null;
        let collectingText = false;
        let inputEntryCount = 0;

        // Replace \n in the format with actual line breaks
        format = format.replace(/\\n/g, '\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();

            // Empty line marks end of current entry
            if (!line) {
                if (currentEntry && currentEntry.textLines && currentEntry.textLines.length > 0) {
                    const processedText = processTextLines(currentEntry.textLines, lineBreakHandling);
                    let formattedLine = format
                        .replace(/HH:MM:SS/g, currentEntry.time)
                        .replace(/hh:mm:ss/g, currentEntry.time)
                        .replace(/<Text>/g, processedText);
                    outputLines.push(formattedLine);
                }
                currentEntry = null;
                collectingText = false;
                continue;
            }

            // Skip subtitle numbers
            if (/^\d+$/.test(line)) {
                continue;
            }

            // Check for timestamp line
            if (line.includes(' --> ')) {
                const startTime = line.split(' --> ')[0];
                currentEntry = {
                    time: formatTime(startTime),
                    textLines: []
                };
                collectingText = true;
                inputEntryCount++;
            }
            // If we're collecting text and have a current entry, add to the text lines
            else if (collectingText && currentEntry) {
                currentEntry.textLines.push(line);
            }
        }

        // Handle last entry if file doesn't end with empty line
        if (currentEntry && currentEntry.textLines && currentEntry.textLines.length > 0) {
            const processedText = processTextLines(currentEntry.textLines, lineBreakHandling);
            let formattedLine = format
                .replace(/HH:MM:SS/, currentEntry.time)
                .replace(/hh:mm:ss/, currentEntry.time)
                .replace(/<Text>/, processedText);
            outputLines.push(formattedLine);
        }

        const outputText = outputLines.join('\n');
        document.getElementById('output').value = outputText;
        document.getElementById('error').textContent = '';

        const downloadLink = document.getElementById('download');
        setBlobUrl(downloadLink, outputText);
        downloadLink.style.display = outputText ? 'inline-block' : 'none';

        const summaryText = `<p><strong>Input subtitles:</strong> ${inputEntryCount}<br>
            <strong>Output lines:</strong> ${outputLines.length}</p>`;
        document.getElementById('summary').innerHTML = summaryText;

        updateDownloadLink();
    } catch (error) {
        console.error('Error in convertFromSRT:', error);
        document.getElementById('error').textContent = `Error: ${error.message}`;
    }
}

function processTextLines(textLines, handling) {
    if (handling === 'remove') {
        return textLines.join(' ');
    } else if (handling === 'keep') {
        return textLines.join('\n');
    } else if (handling === 'half') {
        const result = [];
        for (let i = 0; i < textLines.length; i += 2) {
            if (i + 1 < textLines.length) {
                result.push(textLines[i] + ' ' + textLines[i + 1]);
            } else {
                result.push(textLines[i]);
            }
        }
        return result.join('\n');
    }
    return textLines.join(' ');
}

// Strip the millisecond component from an SRT timestamp, accepting ',' or '.'
function formatTime(srtTime) {
    return srtTime.split(/[,.]/)[0];
}
