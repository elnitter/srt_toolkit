window.onerror = function(message, source, lineno, colno, error) {
    document.getElementById('error').textContent = `Error: ${message} at line ${lineno}:${colno}`;
    console.error('Error details:', error);
    return true;
};

document.getElementById('input').addEventListener('input', handleInput);
document.getElementById('fileName').addEventListener('input', updateDownloadLink);
document.getElementById('splitLines').addEventListener('change', handleInput);
document.getElementById('ignoreLineBreaks').addEventListener('change', handleInput);
document.getElementById('ensureGaps').addEventListener('change', handleInput);

function handleInput() {
    processSRT();
    updateFileName();
}

// Add this function at the beginning of the script
function getTextWidth(text, font) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    context.font = font;
    return context.measureText(text).width;
}

function updateFileName() {
    const input = document.getElementById('input').value;
    const fileNameInput = document.getElementById('fileName');
    const suggestedFileName = getSuggestedFileName(input);
    fileNameInput.value = suggestedFileName;
    updateDownloadLink();
}

function getSuggestedFileName(input) {
    const firstEntry = input.split('\n\n')[0];
    const textLine = firstEntry.split('\n')[2];
    let fileName = textLine ? textLine.trim() : 'output';
    
    fileName = fileName.substring(0, 50);  // Limit to 50 characters
    fileName = fileName.replace(/[<>:"/\\|?*]/g, '_');
    
    return fileName || 'output';
}

function updateDownloadLink(content) {
    if (!content) {
        console.error('No content provided for download');
        return;
    }

    const downloadLink = document.getElementById('download');
    const fileNameInput = document.getElementById('fileName');
    let fileName = fileNameInput.value.trim() || 'output';
    
    // Ensure the fileName is not empty and remove any file extension if present
    fileName = fileName.replace(/\.[^/.]+$/, "");
    if (fileName === '') {
        fileName = 'output';
    }
    
    // Replace invalid filename characters
    const safeFileName = fileName.replace(/[<>:"/\\|?*]/g, '_');
    
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    
    downloadLink.href = url;
    downloadLink.download = `${safeFileName}.srt`;
    downloadLink.style.display = 'inline-block';

    console.log('File name set to:', `${safeFileName}.srt`); // Debug log
}

// Add this new function to update the download link when the file name changes
function updateFileNameAndLink() {
    const fileNameInput = document.getElementById('fileName');
    const content = document.getElementById('output').value;
    updateDownloadLink(content);
}

// Function to convert SRT time format to milliseconds
function timeToMs(timeString) {
    const [time, ms] = timeString.split(',');
    const [hours, minutes, seconds] = time.split(':').map(Number);
    return (hours * 3600 + minutes * 60 + seconds) * 1000 + Number(ms || 0);
}

// Function to convert milliseconds back to SRT time format
function msToTime(ms) {
    const hours = Math.floor(ms / 3600000);
    const minutes = Math.floor((ms % 3600000) / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    const milliseconds = ms % 1000;
    
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')},${milliseconds.toString().padStart(3, '0')}`;
}

// Function to parse timecode and extract start/end times
function parseTimecode(timecode) {
    const [startTime, endTime] = timecode.split(' --> ');
    return {
        start: startTime.trim(),
        end: endTime.trim(),
        startMs: timeToMs(startTime.trim()),
        endMs: timeToMs(endTime.trim())
    };
}

// Function to ensure gaps between subtitles
function ensureGaps(entries) {
    const gapMs = 80; // 80ms gap
    
    for (let i = 0; i < entries.length - 1; i++) {
        const currentEntry = entries[i];
        const nextEntry = entries[i + 1];
        
        const currentTiming = parseTimecode(currentEntry.timecode);
        const nextTiming = parseTimecode(nextEntry.timecode);
        
        // If current subtitle ends too close to or after the next one starts
        if (currentTiming.endMs >= nextTiming.startMs - gapMs) {
            // Adjust current subtitle's end time to be 80ms before next subtitle starts
            const newEndMs = nextTiming.startMs - gapMs;
            
            // Make sure we don't make the subtitle too short (minimum 200ms duration)
            const minEndMs = currentTiming.startMs + 200;
            const adjustedEndMs = Math.max(newEndMs, minEndMs);
            
            currentEntry.timecode = `${currentTiming.start} --> ${msToTime(adjustedEndMs)}`;
        }
    }
    
    return entries;
}

function processSRT() {
    try {
        const input = document.getElementById('input').value;
        const splitLines = document.getElementById('splitLines').checked;
        const ignoreLineBreaks = document.getElementById('ignoreLineBreaks').checked;
        const ensureGaps = document.getElementById('ensureGaps').checked;
        const entries = input.trim().split('\n\n');
        let processedEntries = [];

        entries.forEach((entry, index) => {
            const [id, timecode, ...textLines] = entry.split('\n');
            let text = textLines.join('\n').trim();

            if (splitLines) {
                if (ignoreLineBreaks || !text.includes('\n')) {
                    text = splitTextIntoTwoLines(text.replace(/\n/g, ' ').trim());
                }
            }

            processedEntries.push({ id, timecode, text });
        });

        // Ensure gaps between subtitles if option is checked
        if (ensureGaps) {
            processedEntries = ensureGaps(processedEntries);
        }

        // Add dashes to connect related subtitles
        for (let i = 0; i < processedEntries.length - 1; i++) {
            const currentEntry = processedEntries[i];
            const nextEntry = processedEntries[i + 1];
            
            const currentLines = currentEntry.text.split('\n');
            const nextLines = nextEntry.text.split('\n');
            
            const lastLine = currentLines[currentLines.length - 1];
            const firstNextLine = nextLines[0];
            
            // Check if the last line doesn't end with a period, colon, or any type of dash
            if (!lastLine.endsWith('.') && !lastLine.endsWith(':') && 
                !/[-–—]$/.test(lastLine) && 
                (firstNextLine[0] === firstNextLine[0].toLowerCase() || !isNaN(parseInt(firstNextLine[0])))) {
                
                // Add dash to the end of the current subtitle if it doesn't already have one
                if (!/-$/.test(lastLine.trim())) {
                    currentLines[currentLines.length - 1] += ' –';
                }
                
                // Add dash to the beginning of the next subtitle if it doesn't already have one
                if (!/^[-–—]/.test(firstNextLine.trim())) {
                    nextLines[0] = '– ' + nextLines[0].trim();
                }
                
                currentEntry.text = currentLines.join('\n');
                nextEntry.text = nextLines.join('\n');
            }
        }

        let outputText = processedEntries.map(entry => 
            `${entry.id}\n${entry.timecode}\n${entry.text}`
        ).join('\n\n');

        document.getElementById('output').value = outputText;
        document.getElementById('error').textContent = '';

        // Update summary
        updateSummary(processedEntries);

        // Update download link with processed content
        updateDownloadLink(outputText);

    } catch (error) {
        console.error('Error in processSRT:', error);
        document.getElementById('error').textContent = `Error: ${error.message}`;
    }
}

function splitTextIntoTwoLines(text) {
    const words = text.split(' ');
    const totalWidth = getTextWidth(text, '16px Arial');  // Adjust font size as needed

    // If the text is short (e.g., less than 400 pixels wide), keep it on one line
    if (totalWidth <= 400) {
        return text;
    }

    // Function to calculate width
    const widthCount = (text) => getTextWidth(text, '16px Arial');

    // Find the most balanced split point
    let bestSplitIndex = 0;
    let bestSplitDiff = Infinity;
    const targetFirstLineWidth = totalWidth / 2;

    for (let i = 0; i < words.length - 1; i++) {
        const firstLineWidth = widthCount(words.slice(0, i + 1).join(' '));
        const diff = Math.abs(firstLineWidth - targetFirstLineWidth);

        if (diff < bestSplitDiff) {
            bestSplitDiff = diff;
            bestSplitIndex = i;
        }
    }

    // Adjust for comma splits
    const commaIndex = words.findIndex((word, index) => 
        word.endsWith(',') && index > 0 && index < bestSplitIndex);
    if (commaIndex !== -1 && widthCount(words.slice(0, commaIndex + 1).join(' ')) / totalWidth >= 0.4) {
        bestSplitIndex = commaIndex;
    }

    let firstLine = words.slice(0, bestSplitIndex + 1).join(' ');
    let secondLine = words.slice(bestSplitIndex + 1).join(' ');

    // Balance lines if there's a significant difference in width
    const firstLineWidth = widthCount(firstLine);
    const secondLineWidth = widthCount(secondLine);
    const widthDifference = Math.abs(firstLineWidth - secondLineWidth);
    const significantDifferenceThreshold = Math.max(20, totalWidth * 0.01);
    const longWordThreshold = widthCount('W') * 10;  // Approximate width of 10 'W' characters

    if (widthDifference > significantDifferenceThreshold && firstLineWidth > secondLineWidth) {
        const words = firstLine.split(' ');
        const lastWord = words[words.length - 1];
        
        if (widthCount(lastWord) <= longWordThreshold) {
            const newFirstLineWidth = widthCount(words.slice(0, -1).join(' '));
            const newSecondLineWidth = widthCount(`${lastWord} ${secondLine}`);
            const newDifference = Math.abs(newFirstLineWidth - newSecondLineWidth);
            
            if (newDifference < widthDifference) {
                firstLine = words.slice(0, -1).join(' ');
                secondLine = `${lastWord} ${secondLine}`;
            }
        }
    }

    // Final check: Balance lines if comma break is too aggressive
    const commaBreakThreshold = Math.max(40, totalWidth * 0.2);
    if (firstLine.endsWith(',') && Math.abs(widthCount(firstLine) - widthCount(secondLine)) > commaBreakThreshold) {
        const words = text.split(' ');
        let newSplitIndex = words.length - 1;
        let newFirstLine = '';
        let newSecondLine = '';

        while (newSplitIndex > 0) {
            newFirstLine = words.slice(0, newSplitIndex).join(' ');
            newSecondLine = words.slice(newSplitIndex).join(' ');
            if (widthCount(newFirstLine) <= widthCount(newSecondLine)) {
                break;
            }
            newSplitIndex--;
        }

        if (Math.abs(widthCount(newFirstLine) - widthCount(newSecondLine)) < Math.abs(widthCount(firstLine) - widthCount(secondLine))) {
            firstLine = newFirstLine;
            secondLine = newSecondLine;
        }
    }

    return `${firstLine}\n${secondLine}`;
}

function updateSummary(processedEntries) {
    let summaryText = `<p><strong>Processed entries:</strong> ${processedEntries.length}</p>`;
    document.getElementById('summary').innerHTML = summaryText;
}

// Add these event listeners at the end of your script
document.getElementById('fileName').addEventListener('input', updateFileNameAndLink);
document.getElementById('input').addEventListener('input', handleInput);
