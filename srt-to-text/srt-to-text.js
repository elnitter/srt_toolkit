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
        const lines = input.split('\n');
        let outputLines = [];
        let currentEntry = null;

        // Replace \n in the format with actual line breaks
        format = format.replace(/\\n/g, '\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            
            // Skip empty lines
            if (!line) continue;
            
            // Skip subtitle numbers
            if (/^\d+$/.test(line)) continue;
            
            // Check for timestamp line
            if (line.includes(' --> ')) {
                const startTime = line.split(' --> ')[0];
                currentEntry = {
                    time: formatTime(startTime),
                    text: ''
                };
            }
            // If not a timestamp and we have a current entry, it's the subtitle text
            else if (currentEntry && !currentEntry.text) {
                currentEntry.text = line;
                let formattedLine = format
                    .replace(/HH:MM:SS/, currentEntry.time)
                    .replace(/hh:mm:ss/, currentEntry.time)
                    .replace(/<Text>/, currentEntry.text);
                outputLines.push(formattedLine);
                currentEntry = null;
            }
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


function formatTime(srtTime) {
    // Convert SRT time format (00:00:00,000) to HH:MM:SS format
    const timeParts = srtTime.split(','); // Split time and milliseconds
    if (timeParts.length === 2) {
        return timeParts[0]; // Return only the HH:MM:SS part
    }
    return srtTime; // Fallback to the original if no milliseconds present
}
