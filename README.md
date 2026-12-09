# MahDams

Scripts to download the daily dam storage reports published by the Maharashtra Water Resources Department (WRD) and convert them to Markdown.

## Layout

| Path | Purpose |
| --- | --- |
| `downloadData.py` | Downloads the daily "Today's Storage Report" PDFs from `wrd.maharashtra.gov.in`, starting 2026-06-01 up to today. |
| `convert.py` | Converts downloaded PDFs to Markdown using [fastpdf4llm](https://pypi.org/project/fastpdf4llm/). |
| `daily_update.py` | Downloads and converts only today's report. Used by the GitHub Actions workflow. |
| `.github/workflows/daily.yml` | GitHub Actions workflow that runs `daily_update.py` every day and commits the result. |
| `storage_reports/` | Downloaded PDFs, named `YYYYMMDD.pdf`. |
| `converted/` | Converted Markdown files, named `YYYYMMDD.md`. |

## Automatic daily updates

This repo is updated automatically every day by GitHub Actions (`.github/workflows/daily.yml`):

- Runs daily at 12:00 noon IST (06:30 UTC). GitHub may start scheduled runs a little late.
- Downloads today's PDF, converts it to Markdown, and commits the new files to `main`.
- If the report hasn't been published yet, the run does nothing and no commit is made.
- You can also run it manually from the **Actions** tab (**Run workflow**).

## Setup

```
pip install requests fastpdf4llm
```

## Manual usage

To fetch a range of past dates, run the scripts locally:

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
