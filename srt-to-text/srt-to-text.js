// Handle errors globally
window.onerror = function(message, source, lineno, colno, error) {
    document.getElementById('error').textContent = `Error: ${message} at line ${lineno}:${colno}`;
    console.error('Error details:', error);
    return true;
};

// Add event listeners
document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('input').addEventListener('input', handleInput);
    document.getElementById('format').addEventListener('input', handleInput);
    document.getElementById('lineBreakHandling').addEventListener('change', handleInput);
    document.getElementById('fileName').addEventListener('input', updateDownloadLink);
});

function handleInput() {
    convertFromSRT();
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
    // Get first line that's not a number or timestamp
    const lines = input.split('\n');
    let fileName = '';
    for (const line of lines) {
        if (!/^\d+$/.test(line.trim()) && !/^\d{2}:\d{2}:\d{2},\d{3}/.test(line.trim())) {
            fileName = line.trim();
            break;
        }
    }
    
    fileName = fileName.substring(0, 50);  // Limit to 50 characters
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
        const input = document.getElementById('input').value;
        let format = document.getElementById('format').value || 'HH:MM:SS <Text>';
        const lineBreakHandling = document.getElementById('lineBreakHandling').value;
        const lines = input.split('\n');
        let outputLines = [];
        let currentEntry = null;
        let collectingText = false;

        // Replace \n in the format with actual line breaks
        format = format.replace(/\\n/g, '\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            
            // Empty line marks end of current entry
            if (!line) {
                if (currentEntry && currentEntry.textLines && currentEntry.textLines.length > 0) {
                    const processedText = processTextLines(currentEntry.textLines, lineBreakHandling);
                    let formattedLine = format
                        .replace(/HH:MM:SS/, currentEntry.time)
                        .replace(/hh:mm:ss/, currentEntry.time)
                        .replace(/<Text>/, processedText);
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

        // Update download link
        const blob = new Blob([outputText], {type: 'text/plain'});
        const downloadLink = document.getElementById('download');
        downloadLink.href = URL.createObjectURL(blob);
        downloadLink.style.display = outputText ? 'inline-block' : 'none';

        // Update summary
        const summaryText = `
            <p><strong>Input subtitles:</strong> ${outputLines.length}<br>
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
        // Join all lines with a space
        return textLines.join(' ');
    } else if (handling === 'keep') {
        // Keep all line breaks
        return textLines.join('\n');
    } else if (handling === 'half') {
        // Keep every other line break (join pairs of lines)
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
    return textLines.join(' '); // Default fallback
}

function formatTime(srtTime) {
    // Convert SRT time format (00:00:00,000) to HH:MM:SS format
    const timeParts = srtTime.split(','); // Split time and milliseconds
    if (timeParts.length === 2) {
        return timeParts[0]; // Return only the HH:MM:SS part
    }
    return srtTime; // Fallback to the original if no milliseconds present
}
