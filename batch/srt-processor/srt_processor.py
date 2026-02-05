#!/usr/bin/env python3
"""
Batch SRT Processor - CLI tool to process SRT files with line breaks and dashes
"""

import argparse
import os
import sys
from pathlib import Path
import re


def get_text_width_estimate(text):
    """
    Estimate text width based on character count and character types.
    This is a simplified version of the canvas text measurement.
    """
    # Rough approximation: average character width in pixels
    # Wide characters (W, M, etc.) are wider, narrow ones (i, l, etc.) are narrower
    wide_chars = 'WMQGOD@'
    narrow_chars = 'iltj'
    
    width = 0
    for char in text:
        if char in wide_chars:
            width += 12
        elif char in narrow_chars:
            width += 6
        elif char.isupper():
            width += 10
        else:
            width += 8
    
    return width


def time_to_ms(time_string):
    """Convert SRT time format to milliseconds"""
    time_part, ms_part = time_string.split(',')
    hours, minutes, seconds = map(int, time_part.split(':'))
    return (hours * 3600 + minutes * 60 + seconds) * 1000 + int(ms_part)


def ms_to_time(ms):
    """Convert milliseconds back to SRT time format"""
    hours = ms // 3600000
    minutes = (ms % 3600000) // 60000
    seconds = (ms % 60000) // 1000
    milliseconds = ms % 1000
    
    return f"{hours:02d}:{minutes:02d}:{seconds:02d},{milliseconds:03d}"


def parse_timecode(timecode):
    """Parse timecode and extract start/end times"""
    start_time, end_time = timecode.split(' --> ')
    return {
        'start': start_time.strip(),
        'end': end_time.strip(),
        'start_ms': time_to_ms(start_time.strip()),
        'end_ms': time_to_ms(end_time.strip())
    }


def ensure_gaps_between_subtitles(entries):
    """Ensure 80ms gaps between subtitles"""
    gap_ms = 80
    
    for i in range(len(entries) - 1):
        current_entry = entries[i]
        next_entry = entries[i + 1]
        
        current_timing = parse_timecode(current_entry['timecode'])
        next_timing = parse_timecode(next_entry['timecode'])
        
        # If current subtitle ends too close to or after the next one starts
        if current_timing['end_ms'] >= next_timing['start_ms'] - gap_ms:
            # Adjust current subtitle's end time to be 80ms before next subtitle starts
            new_end_ms = next_timing['start_ms'] - gap_ms
            
            # Make sure we don't make the subtitle too short (minimum 200ms duration)
            min_end_ms = current_timing['start_ms'] + 200
            adjusted_end_ms = max(new_end_ms, min_end_ms)
            
            current_entry['timecode'] = f"{current_timing['start']} --> {ms_to_time(adjusted_end_ms)}"
    
    return entries


def split_text_into_two_lines(text):
    """Split text into two balanced lines"""
    words = text.split(' ')
    total_width = get_text_width_estimate(text)
    
    # If the text is short, keep it on one line
    if total_width <= 400:
        return text
    
    # Find the most balanced split point
    best_split_index = 0
    best_split_diff = float('inf')
    target_first_line_width = total_width / 2
    
    for i in range(len(words) - 1):
        first_line_width = get_text_width_estimate(' '.join(words[:i + 1]))
        diff = abs(first_line_width - target_first_line_width)
        
        if diff < best_split_diff:
            best_split_diff = diff
            best_split_index = i
    
    # Adjust for comma splits
    for i, word in enumerate(words):
        if (word.endswith(',') and i > 0 and i < best_split_index and
            get_text_width_estimate(' '.join(words[:i + 1])) / total_width >= 0.4):
            best_split_index = i
            break
    
    first_line = ' '.join(words[:best_split_index + 1])
    second_line = ' '.join(words[best_split_index + 1:])
    
    # Balance lines if there's a significant difference in width
    first_line_width = get_text_width_estimate(first_line)
    second_line_width = get_text_width_estimate(second_line)
    width_difference = abs(first_line_width - second_line_width)
    significant_difference_threshold = max(20, total_width * 0.01)
    long_word_threshold = get_text_width_estimate('W') * 10
    
    if (width_difference > significant_difference_threshold and 
        first_line_width > second_line_width):
        words_first = first_line.split(' ')
        last_word = words_first[-1]
        
        if get_text_width_estimate(last_word) <= long_word_threshold:
            new_first_line_width = get_text_width_estimate(' '.join(words_first[:-1]))
            new_second_line_width = get_text_width_estimate(f"{last_word} {second_line}")
            new_difference = abs(new_first_line_width - new_second_line_width)
            
            if new_difference < width_difference:
                first_line = ' '.join(words_first[:-1])
                second_line = f"{last_word} {second_line}"
    
    return f"{first_line}\n{second_line}"


def process_srt_content(content, split_lines=True, ignore_line_breaks=False):
    """Process SRT content with line breaks and dashes"""
    entries = content.strip().split('\n\n')
    processed_entries = []
    
    for entry in entries:
        if not entry.strip():
            continue
            
        lines = entry.split('\n')
        if len(lines) < 3:
            continue
            
        entry_id = lines[0]
        timecode = lines[1]
        text = '\n'.join(lines[2:]).strip()
        
        if split_lines:
            if ignore_line_breaks or '\n' not in text:
                text = split_text_into_two_lines(text.replace('\n', ' ').strip())
        
        processed_entries.append({
            'id': entry_id,
            'timecode': timecode,
            'text': text
        })
    
    # Ensure gaps between subtitles
    processed_entries = ensure_gaps_between_subtitles(processed_entries)
    
    # Add dashes to connect related subtitles
    for i in range(len(processed_entries) - 1):
        current_entry = processed_entries[i]
        next_entry = processed_entries[i + 1]
        
        current_lines = current_entry['text'].split('\n')
        next_lines = next_entry['text'].split('\n')
        
        last_line = current_lines[-1]
        first_next_line = next_lines[0]
        
        # Check if the last line doesn't end with a period, colon, question mark, guillemets, or any type of dash
        if (not last_line.endswith('.') and not last_line.endswith(':') and 
            not last_line.endswith('?') and not last_line.endswith('«') and 
            not last_line.endswith('»') and not re.search(r'[-–—]$', last_line) and 
            (first_next_line[0].islower() or first_next_line[0].isdigit())):
            
            # Add dash to the end of the current subtitle if it doesn't already have one
            if not re.search(r'-$', last_line.strip()):
                current_lines[-1] += ' –'
            
            # Add dash to the beginning of the next subtitle if it doesn't already have one
            if not re.search(r'^[-–—]', first_next_line.strip()):
                next_lines[0] = '– ' + next_lines[0].strip()
            
            current_entry['text'] = '\n'.join(current_lines)
            next_entry['text'] = '\n'.join(next_lines)
    
    # Format output
    output_lines = []
    for entry in processed_entries:
        output_lines.append(f"{entry['id']}\n{entry['timecode']}\n{entry['text']}")
    
    return '\n\n'.join(output_lines)


def process_file(input_path, output_path, split_lines=True, ignore_line_breaks=False):
    """Process a single SRT file"""
    try:
        with open(input_path, 'r', encoding='utf-8') as f:
            content = f.read()
        
        processed_content = process_srt_content(content, split_lines, ignore_line_breaks)
        
        # Ensure output directory exists
        output_path.parent.mkdir(parents=True, exist_ok=True)
        
        with open(output_path, 'w', encoding='utf-8') as f:
            f.write(processed_content)
        
        return True
    except Exception as e:
        print(f"Error processing {input_path}: {e}")
        return False


def main():
    parser = argparse.ArgumentParser(description='Batch process SRT files with line breaks and dashes')
    parser.add_argument('--input', '-i', required=True, help='Input folder containing SRT files')
    parser.add_argument('--output', '-o', required=True, help='Output folder for processed SRT files')
    parser.add_argument('--prefix', '-p', default='', help='Prefix to add to output filenames')
    parser.add_argument('--suffix', '-s', default='', help='Suffix to add to output filenames (before extension)')
    parser.add_argument('--no-split-lines', action='store_true', help='Disable splitting text into two lines')
    parser.add_argument('--ignore-line-breaks', action='store_true', help='Ignore existing line breaks when splitting')
    
    args = parser.parse_args()
    
    input_folder = Path(args.input)
    output_folder = Path(args.output)
    
    if not input_folder.exists():
        print(f"Error: Input folder '{input_folder}' does not exist")
        sys.exit(1)
    
    if not input_folder.is_dir():
        print(f"Error: '{input_folder}' is not a directory")
        sys.exit(1)
    
    # Find all SRT files
    srt_files = list(input_folder.glob('*.srt'))
    
    if not srt_files:
        print(f"No SRT files found in '{input_folder}'")
        sys.exit(1)
    
    print(f"Found {len(srt_files)} SRT files to process")
    
    processed_count = 0
    failed_count = 0
    
    for srt_file in srt_files:
        # Generate output filename
        base_name = srt_file.stem
        output_name = f"{args.prefix}{base_name}{args.suffix}.srt"
        output_path = output_folder / output_name
        
        print(f"Processing: {srt_file.name} -> {output_name}")
        
        if process_file(srt_file, output_path, 
                       split_lines=not args.no_split_lines,
                       ignore_line_breaks=args.ignore_line_breaks):
            processed_count += 1
        else:
            failed_count += 1
    
    print(f"\nProcessing complete:")
    print(f"  Successfully processed: {processed_count}")
    print(f"  Failed: {failed_count}")
    
    if failed_count > 0:
        sys.exit(1)


if __name__ == '__main__':
    main()
