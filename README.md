# MahDams

Scripts to download the daily dam storage reports published by the Maharashtra Water Resources Department (WRD) and convert them to Markdown.

## Layout

| Path | Purpose |
| --- | --- |
| `downloadData.py` | Downloads the daily "Today's Storage Report" PDFs from `wrd.maharashtra.gov.in`, starting 2026-06-01 up to today. |
| `convert.py` | Converts downloaded PDFs to Markdown using [fastpdf4llm](https://pypi.org/project/fastpdf4llm/). |
| `storage_reports/` | Downloaded PDFs, named `YYYYMMDD.pdf`. |
| `converted/` | Converted Markdown files, named `YYYYMMDD.md`. |

## Setup

```
pip install requests fastpdf4llm
```

## Usage

1. Download the reports:
   ```
   python downloadData.py
   ```
2. Convert them to Markdown:
   ```
   python convert.py
   ```

Both scripts are incremental. They skip dates that were already downloaded or converted, so you can re-run them daily.

## Notes

- Change `start_date` in `downloadData.py` to fetch a different date range.
- Days with no published report are skipped, because the response isn't a valid PDF.
- Both scripts expect the `storage_reports/` and `converted/` folders to exist.
