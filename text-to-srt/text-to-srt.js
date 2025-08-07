window.onerror = function(message, source, lineno, colno, error) {
    document.getElementById('error').textContent = `Error: ${message} at line ${lineno}:${colno}`;
    console.error('Error details:', error);
    return true;
};

document.getElementById('input').addEventListener('input', handleInput);
document.getElementById('fileName').addEventListener('input', updateDownloadLink);

function handleInput() {
    convertToSRT();
    updateFileName();
}

function updateFileName() {
    const input = document.getElementById('input').value;
    const fileNameInput = document.getElementById('fileName');
    const suggestedFileName = getSuggestedFileName(input);
    fileNameInput.value = suggestedFileName;
    updateDownloadLink();
}

function getSuggestedFileName(input) {
    const firstTimeCodeMatch = input.match(/\d{1,2}:\d{2}(:\d{2})?([:.,]\d{2,3})?/);
    let fileName = firstTimeCodeMatch
        ? input.substring(0, firstTimeCodeMatch.index).trim()
        : input.trim();
    
    fileName = fileName.substring(0, 50);  // Limit to 50 characters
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
        const input = document.getElementById('input').value;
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
                    // Find the next time code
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
                    // Merge texts if start time is the same
                    merges.push({
                        time: startTime,
                        originalTexts: [currentEntry.text, text],
                        mergedText: `${currentEntry.text} ${text}`.trim()
                    });
                    currentEntry.text = `${currentEntry.text} ${text}`.trim();
                    currentEntry.endTime = endTime; // Use the last end time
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

        // Check for overlaps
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

        // Update summary
        const inputTimeCodes = srtOutput.length + mergedCount;
        let summaryText = `<p><strong>Input time codes:</strong> ${inputTimeCodes}<br>
                           <strong>Output time codes:</strong> ${srtOutput.length}<br>
                           <strong>Merged texts:</strong> ${mergedCount}</p>`;
        
        // Update download link and warning
        const downloadLink = document.getElementById('download');
        const downloadWarning = document.getElementById('downloadWarning');
        
        if (overlaps.length === 0) {
            const blob = new Blob([outputText], {type: 'text/plain'});
            downloadLink.href = URL.createObjectURL(blob);
            downloadLink.style.display = outputText ? 'inline-block' : 'none';
            downloadWarning.textContent = '';
        } else {
            downloadLink.style.display = 'none';
            downloadWarning.textContent = 'Download is disabled due to overlapping time codes. Please fix the overlaps and try again.';
        }

        // Display merged texts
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

        // Display overlaps
        if (overlaps.length > 0) {
            summaryText += `<p><strong style="color: var(--color-red);">Warning: ${overlaps.length} overlap(s) detected:</strong></p>`;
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

    // Handle cases where hours might be missing
    if (seconds === undefined) {
        [hours, minutes, seconds] = ['00', hours, minutes];
    } else if (minutes === undefined) {
        [hours, minutes, seconds] = ['00', '00', hours];
    }

    // Ensure all parts are strings
    hours = hours ? hours.toString() : '00';
    minutes = minutes ? minutes.toString() : '00';
    seconds = seconds ? seconds.toString() : '00';

    // Pad with zeros
    hours = hours.padStart(2, '0');
    minutes = minutes.padStart(2, '0');
    seconds = seconds.padStart(2, '0');

    if (frames !== undefined) {
        // Convert frames to milliseconds if present (assuming 25 fps)
        const milliseconds = frames.length === 2 ? Math.round(parseInt(frames) * 40) : parseInt(frames);
        return `${hours}:${minutes}:${seconds},${milliseconds.toString().padStart(3, '0')}`;
    } else {
        return `${hours}:${minutes}:${seconds},000`;
    }
}

function timeToMs(time) {
    const [hms, ms] = time.split(',');
    const [hours, minutes, seconds] = hms.split(':').map(Number);
    return (hours * 3600 + minutes * 60 + seconds) * 1000 + Number(ms);
}

function padZero(num) {
    return num.toString().padStart(2, '0');
}

function subtractMilliseconds(time, msToSubtract) {
    const [hours, minutes, rest] = time.split(':');
    const [seconds, milliseconds] = rest.split(',');
    let totalMillis = parseInt(hours) * 3600000 + parseInt(minutes) * 60000 + parseInt(seconds) * 1000 + parseInt(milliseconds) - msToSubtract;
    
    if (totalMillis < 0) totalMillis = 0;
    
    const h = Math.floor(totalMillis / 3600000);
    const m = Math.floor((totalMillis % 3600000) / 60000);
    const s = Math.floor((totalMillis % 60000) / 1000);
    const ms = totalMillis % 1000;
    
    return `${padZero(h)}:${padZero(m)}:${padZero(s)},${ms.toString().padStart(3, '0')}`;
}

function addSeconds(time, seconds) {
    const [hours, minutes, rest] = time.split(':');
    const [secs, millis] = rest.split(',');
    let totalSeconds = parseInt(hours) * 3600 + parseInt(minutes) * 60 + parseInt(secs) + seconds;
    
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    
    return `${padZero(h)}:${padZero(m)}:${padZero(s)},${millis || '000'}`;
}
