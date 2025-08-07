window.onerror = function(message, source, lineno, colno, error) {
    document.getElementById('error').textContent = `Error: ${message} at line ${lineno}:${colno}`;
    console.error('Error details:', error);
    return true;
};

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('input').addEventListener('input', handleInput);
    document.getElementById('mergeSlider').addEventListener('input', handleSliderChange);
    document.getElementById('fileName').addEventListener('input', updateDownloadLink);
    document.getElementById('fileInput').addEventListener('change', handleFileInput);
    document.getElementById('breakOnPeriods').addEventListener('change', handleInput);
});

function handleFileInput(event) {
    const file = event.target.files[0];
    if (file && file.type === 'text/plain' || file.name.endsWith('.srt')) {
        const reader = new FileReader();
        reader.onload = function(e) {
            document.getElementById('input').value = e.target.result;
            handleInput();
            // Update filename based on uploaded file
            const baseName = file.name.replace(/\.[^/.]+$/, "");
            document.getElementById('fileName').value = `${baseName}_merged`;
        };
        reader.readAsText(file);
    }
}

function handleSliderChange() {
    const slider = document.getElementById('mergeSlider');
    const sliderValue = document.getElementById('sliderValue');
    sliderValue.textContent = slider.value;
    handleInput();
}

function handleInput() {
    mergeSRT();
    updateFileName();
}

function updateFileName() {
    const input = document.getElementById('input').value;
    const fileNameInput = document.getElementById('fileName');
    if (!fileNameInput.value || fileNameInput.value === 'merged') {
        const suggestedFileName = getSuggestedFileName(input);
        fileNameInput.value = suggestedFileName;
    }
    updateDownloadLink();
}

function getSuggestedFileName(input) {
    const firstEntry = input.split('\n\n')[0];
    if (firstEntry) {
        const lines = firstEntry.split('\n');
        const textLine = lines.length > 2 ? lines[2] : '';
        let fileName = textLine ? textLine.trim() : 'merged';
        
        fileName = fileName.substring(0, 30);  // Limit to 30 characters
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
        const mergeDuration = parseInt(document.getElementById('mergeSlider').value);
        
        if (!input.trim()) {
            document.getElementById('output').value = '';
            document.getElementById('summary').innerHTML = '';
            return;
        }

        const entries = parseSRT(input);
        const mergedEntries = mergeEntries(entries, mergeDuration);
        const outputText = formatSRT(mergedEntries);

        document.getElementById('output').value = outputText;
        document.getElementById('error').textContent = '';

        // Update download link
        const blob = new Blob([outputText], {type: 'text/plain'});
        const downloadLink = document.getElementById('download');
        downloadLink.href = URL.createObjectURL(blob);
        downloadLink.style.display = outputText ? 'inline-block' : 'none';

        // Update summary
        updateSummary(entries.length, mergedEntries.length, mergeDuration);

        updateDownloadLink();
    } catch (error) {
        console.error('Error in mergeSRT:', error);
        document.getElementById('error').textContent = `Error: ${error.message}`;
    }
}

function parseSRT(input) {
    const entries = [];
    const blocks = input.trim().split('\n\n');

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

function mergeEntries(entries, mergeDurationSeconds) {
    if (entries.length === 0) return [];

    const mergeDurationMs = mergeDurationSeconds * 1000;
    const merged = [];
    let currentGroup = [entries[0]];

    for (let i = 1; i < entries.length; i++) {
        const currentEntry = entries[i];
        const groupStartMs = currentGroup[0].startMs;
        const groupEndMs = Math.max(...currentGroup.map(e => e.endMs));
        
        // Calculate total duration if we add this entry
        const potentialEndMs = Math.max(groupEndMs, currentEntry.endMs);
        const potentialDuration = potentialEndMs - groupStartMs;

        if (potentialDuration <= mergeDurationMs) {
            // Add to current group
            currentGroup.push(currentEntry);
        } else {
            // Finalize current group and start new one
            merged.push(mergeGroup(currentGroup));
            currentGroup = [currentEntry];
        }
    }

    // Don't forget the last group
    if (currentGroup.length > 0) {
        merged.push(mergeGroup(currentGroup));
    }

    return merged;
}

function mergeGroup(group) {
    if (group.length === 1) {
        return group[0];
    }

    const startTime = group[0].startTime;
    const endTime = group[group.length - 1].endTime;
    let combinedText = group.map(entry => entry.text).join(' ');
    
    // Break on periods if checkbox is checked
    const breakOnPeriods = document.getElementById('breakOnPeriods').checked;
    if (breakOnPeriods) {
        combinedText = combinedText.replace(/\. /g, '.\n');
    }

    return {
        id: group[0].id,
        startTime: startTime,
        endTime: endTime,
        text: combinedText,
        startMs: group[0].startMs,
        endMs: group[group.length - 1].endMs
    };
}

function formatSRT(entries) {
    return entries.map((entry, index) => {
        return `${index + 1}\n${entry.startTime} --> ${entry.endTime}\n${entry.text}`;
    }).join('\n\n');
}

function timeToMs(timeString) {
    const [time, ms] = timeString.split(',');
    const [hours, minutes, seconds] = time.split(':').map(Number);
    return (hours * 3600 + minutes * 60 + seconds) * 1000 + Number(ms || 0);
}

function updateSummary(originalCount, mergedCount, mergeDuration) {
    const reductionPercent = originalCount > 0 ? Math.round(((originalCount - mergedCount) / originalCount) * 100) : 0;
    
    let summaryText = `
        <p><strong>Original entries:</strong> ${originalCount}<br>
        <strong>Merged entries:</strong> ${mergedCount}<br>
        <strong>Reduction:</strong> ${reductionPercent}% (${originalCount - mergedCount} entries merged)<br>
        <strong>Merge duration:</strong> ${mergeDuration} seconds</p>`;
    
    document.getElementById('summary').innerHTML = summaryText;
}
