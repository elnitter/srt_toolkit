# Batch SRT Processor

A command-line tool to batch process SRT subtitle files with automatic line breaks and dash insertion.

## Features

- Processes all SRT files in a folder
- Splits long subtitle lines into two balanced lines
- Adds dashes to connect related subtitles
- Ensures proper timing gaps between subtitles
- Supports filename prefix and suffix options
- Preserves original file structure

## Installation

No installation required. Just run the Python script directly:

```bash
python3 srt_processor.py --help
```

## Usage

Basic usage:
```bash
python3 srt_processor.py --input /path/to/input/folder --output /path/to/output/folder
```

With prefix and suffix:
```bash
python3 srt_processor.py --input ./srt_files --output ./processed --prefix "processed_" --suffix "_final"
```

### Options

- `--input`, `-i`: Input folder containing SRT files (required)
- `--output`, `-o`: Output folder for processed SRT files (required)
- `--prefix`, `-p`: Prefix to add to output filenames (optional)
- `--suffix`, `-s`: Suffix to add to output filenames before extension (optional)
- `--no-split-lines`: Disable splitting text into two lines
- `--ignore-line-breaks`: Ignore existing line breaks when splitting

### Examples

Process all SRT files in `./subtitles` and save to `./output`:
```bash
python3 srt_processor.py -i ./subtitles -o ./output
```

Add prefix "clean_" to all output files:
```bash
python3 srt_processor.py -i ./subtitles -o ./output --prefix "clean_"
```

Add suffix "_processed" to all output files:
```bash
python3 srt_processor.py -i ./subtitles -o ./output --suffix "_processed"
```

Disable line splitting:
```bash
python3 srt_processor.py -i ./subtitles -o ./output --no-split-lines
```

## What it does

1. **Line Breaking**: Automatically splits long subtitle lines into two balanced lines for better readability
2. **Dash Insertion**: Adds dashes (–) to connect related subtitles that continue across multiple entries
3. **Timing Adjustment**: Ensures 80ms gaps between subtitles to prevent overlap
4. **Batch Processing**: Processes all `.srt` files in the input folder

## Requirements

- Python 3.6 or higher
- No external dependencies required
