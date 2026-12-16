# MahDams

Scripts to download the daily dam storage reports published by the Maharashtra Water Resources Department (WRD) and convert them to Markdown.

**Live site:** https://devdattat.github.io/Maharashtra_Dam_status/

## Layout

| Path | Purpose |
| --- | --- |
| `downloadData.py` | Downloads the daily "Today's Storage Report" PDFs from `wrd.maharashtra.gov.in`, starting 2026-06-01 up to today. |
| `convert.py` | Converts downloaded PDFs to Markdown using [fastpdf4llm](https://pypi.org/project/fastpdf4llm/). |
| `daily_update.py` | Downloads and converts only today's report. Used by the GitHub Actions workflow. |
| `.github/workflows/daily.yml` | GitHub Actions workflow that runs `daily_update.py` every day and commits the result. |
| `storage_reports/` | Downloaded PDFs, named `YYYYMMDD.pdf`. |
| `converted/` | Converted Markdown files, named `YYYYMMDD.md`. |
| `parse_reports.py` | Parses the reports into tidy CSV tables in `data/` (see below). |
| `data/` | Parsed tables, dam locations and district boundaries. |
| `site/` | Static map and charts, published to GitHub Pages by `.github/workflows/pages.yml`. |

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

## Parsed data

`parse_reports.py` turns each English report into rows of two CSV tables:

| File | One row per | Columns |
| --- | --- | --- |
| `data/dams_daily.csv` | major dam per report date (138 dams) | date, region, district, dam, reading date/time, designed dead/live/gross storage, today's live/gross storage (Mcum), % live storage today and on the same date last year |
| `data/regions_daily.csv` | category (major/medium/minor/all) and revenue region per report date | number of dams, the same storage columns |

It reads the Markdown in `converted/`, so run the conversion first. Each report is checked against its own "Total for <region>" rows (dam count and live storage), and the Markdown is also checked for percentages that agree with the storage figures and for unknown dam names. If the Markdown fails a check, the script falls back to the PDF, which needs `pdftotext` from Poppler (`apt install poppler-utils`, `brew install poppler` or `winget install oschwartz10612.Poppler`; the Xpdf `pdftotext` bundled with Git for Windows won't work). A report that can't be parsed from either is skipped with a warning, never half-written. Some days the Marathi report is published at the English URL; those days are skipped.

The script is incremental: dates already in `data/dams_daily.csv` are not parsed again. Run `python parse_reports.py --all` to rebuild from scratch. The daily workflow runs it after downloading the report.

### Dam locations

`data/dam_locations.csv` gives a point for each dam. It was built once by matching names, within each dam's district, against Wikidata dam items, Overture Maps water and dam features (OpenStreetMap data), and, for small barrages named after a village, the village's location. The `precision` column says which: `dam`, `reservoir` (reservoir centroid), `village` (approximate) or `approx`. Rows with no coordinates have not been located yet; corrections are welcome. `data/districts.geojson` holds district boundaries from Overture Maps divisions, tagged with their revenue region, and `data/regions.geojson` the six revenue regions dissolved from them.

## Map

`site/` is a static page (MapLibre on [OpenFreeMap](https://openfreemap.org/) tiles, no build step) showing each located dam coloured by % full, districts shaded by their region's storage, a date slider, region bars against last year, and a chart for each dam. To preview it locally, serve the repository root and open `/site/`:

```
python -m http.server 8000
# open http://localhost:8000/site/
```

To publish from a fork, set **Settings → Pages → Source** to **GitHub Actions** and enable workflows in the **Actions** tab (scheduled workflows are off in new forks).
