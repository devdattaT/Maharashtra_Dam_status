"""Parse the daily WRD storage report PDFs into tidy CSV tables.

Reads storage_reports/YYYYMMDD.pdf and writes:

  data/dams_daily.csv     one row per major dam per report date
  data/regions_daily.csv  one row per (category, revenue region) per report date,
                          category being major / medium / minor / all

Text is extracted with `pdftotext -layout` (poppler-utils), whose column layout
is much more regular than the Markdown conversion. Every report is checked
against its own totals: the dams parsed for each revenue region must match the
"Total for <region>" row in count and in live storage. A report that fails the
check (for example a day where the Marathi report was published at the English
URL) is skipped with a warning, never written half-parsed.

Incremental: report dates already in data/dams_daily.csv are not re-parsed.
Pass --all to rebuild everything.
"""
import argparse
import csv
import os
import re
import subprocess
import sys
from datetime import datetime

PDF_FOLDER = "storage_reports"
DATA_FOLDER = "data"
DAMS_CSV = os.path.join(DATA_FOLDER, "dams_daily.csv")
REGIONS_CSV = os.path.join(DATA_FOLDER, "regions_daily.csv")

REGIONS = ["Nagpur", "Amravati", "Chhatrapati Sambhajinagar", "Nashik", "Pune", "Kokan"]

# Dams renamed in the reports over time: old name -> current name.
DAM_ALIASES = {
    "Vaitarna H. E. P.": "Upper Vaitarna",
}

DAM_FIELDS = [
    "date", "region", "district", "dam", "reading_date", "reading_time",
    "dead_mcum", "live_design_mcum", "gross_design_mcum",
    "live_today_mcum", "gross_today_mcum", "pct_live", "pct_live_last_year",
]
REGION_FIELDS = [
    "date", "category", "region", "dams",
    "dead_mcum", "live_design_mcum", "gross_design_mcum",
    "live_today_mcum", "gross_today_mcum", "pct_live", "pct_live_last_year",
]

NUM = r"(-?\d+(?:\.\d+)?)"
DAM_ROW = re.compile(
    rf"^\s*\d+\s+(.+?)\s+(\d{{2}}/\d{{2}}/\d{{4}})\s+(\d{{1,2}}:\d{{2}}\s*[AaPp][Mm])\s+"
    rf"{NUM}\s+{NUM}\s+{NUM}\s+{NUM}\s+{NUM}\s+{NUM}\s*%\s+{NUM}\s*%\s*$"
)
REGION_ROW = re.compile(
    rf"^\s*\d+\s+([A-Za-z ]+?)\s+(\d+)\s+"
    rf"{NUM}\s+{NUM}\s+{NUM}\s+{NUM}\s+{NUM}\s+{NUM}\s*%\s+{NUM}\s*%\s*$"
)
REGION_TOTAL = re.compile(rf"^Total for .+?\s+Count:\s+(\d+)\s+{NUM}\s+{NUM}\s+{NUM}\s+{NUM}\s+{NUM}")
SUMMARY_SECTIONS = [
    ("Major Project", "major"),
    ("Medium Project", "medium"),
    ("Minor Project", "minor"),
    ("Maharashtra State (All dams)", "all"),
]
# Repeated page headers and footers inside the dam table.
NOISE = re.compile(
    r"SR\.NO|NAME OF DAM|PERCENTAGE|UPDATION|WATER STORAGE|DATE\s+TIME|LAST YEAR|LIVE STORAGE|"
    r"FOR\s+SAME|STORAGE \(Mcum\)|Major Projects|All Reservoir|Abbreviation|HLB|LTB|Grand Total|"
    r"^Projects$|^[\d.%\s:]+$"
)


class ReportError(Exception):
    pass


def canonical_region(text):
    """Map a region label ('Amravti', 'Chhatrapati', ...) to its canonical name."""
    return next((r for r in REGIONS if r[:4].lower() == text.strip()[:4].lower()), None)


def iso(d):
    return datetime.strptime(d, "%d/%m/%Y").date().isoformat()


def time24(t):
    return datetime.strptime(t.replace(" ", "").upper(), "%I:%M%p").strftime("%H:%M")


def pdf_text(path):
    result = subprocess.run(["pdftotext", "-layout", "-enc", "UTF-8", path, "-"],
                            capture_output=True, encoding="utf-8", check=True)
    return result.stdout


def parse_summary(lines, date):
    """Region-level tables at the top of the report (major / medium / minor / all)."""
    rows, category = [], None
    for line in lines:
        s = line.strip()
        section = next((cat for label, cat in SUMMARY_SECTIONS if s.startswith(label)), None)
        if section:
            category = section
            continue
        m = REGION_ROW.match(line)
        if m and category:
            region = canonical_region(m.group(1))
            if region is None:
                raise ReportError(f"unknown region in summary: {m.group(1)!r}")
            v = m.groups()
            rows.append(dict(
                date=date, category=category, region=region, dams=int(v[1]),
                dead_mcum=v[2], live_design_mcum=v[3], gross_design_mcum=v[4],
                live_today_mcum=v[5], gross_today_mcum=v[6], pct_live=v[7], pct_live_last_year=v[8],
            ))
    if len(rows) != 4 * len(REGIONS):
        raise ReportError(f"expected {4 * len(REGIONS)} summary rows, got {len(rows)}")
    return rows


def parse_dams(lines, date):
    """The per-dam table of major projects, grouped by region and district."""
    region = district = last = None
    rows, totals = [], {}
    for line in lines:
        s = line.strip()
        if not s:
            continue
        m = DAM_ROW.match(line)
        if m:
            if region is None or district is None:
                raise ReportError(f"dam row outside a region/district: {s!r}")
            v = m.groups()
            last = dict(
                date=date, region=region, district=district, dam=v[0].strip(),
                reading_date=iso(v[1]), reading_time=time24(v[2]),
                dead_mcum=v[3], live_design_mcum=v[4], gross_design_mcum=v[5],
                live_today_mcum=v[6], gross_today_mcum=v[7], pct_live=v[8], pct_live_last_year=v[9],
            )
            rows.append(last)
            continue
        m = REGION_TOTAL.match(s)
        if m:
            totals[region] = (int(m.group(1)), float(m.group(5)))
            region = last = None
            continue
        if NOISE.search(s):
            last = None
            continue
        if s.endswith(" Region"):
            # A region heading, or the wrapped tail of a "Total for ..." line.
            if region is None and canonical_region(s):
                region, district, last = canonical_region(s), None, None
            continue
        if last is not None and line.startswith("   "):
            last["dam"] += " " + s  # dam name wrapped onto the next line
        elif not line.startswith("   "):
            district, last = s, None

    for row in rows:
        row["dam"] = DAM_ALIASES.get(row["dam"], row["dam"])

    if sorted(totals) != sorted(REGIONS):
        raise ReportError(f"region totals found for {sorted(totals)}")
    for region, (count, live) in totals.items():
        mine = [r for r in rows if r["region"] == region]
        live_sum = sum(float(r["live_today_mcum"]) for r in mine)
        if len(mine) != count or abs(live_sum - live) > 0.1:
            raise ReportError(f"{region}: parsed {len(mine)} dams / {live_sum:.2f} Mcum, "
                              f"report says {count} / {live}")
    return rows


def parse_report(path):
    text = pdf_text(path)
    m = re.search(r"Status as on Date\s*:\s*(\d{2}/\d{2}/\d{4})", text)
    if not m:
        raise ReportError("no 'Status as on Date' header (not the English report?)")
    date = iso(m.group(1))
    lines = text.splitlines()
    try:
        split = next(i for i, line in enumerate(lines) if "All Reservoir" in line)
    except StopIteration:
        raise ReportError("no 'All Reservoir' section")
    return parse_summary(lines[:split], date), parse_dams(lines[split:], date)


def read_csv(path):
    if not os.path.exists(path):
        return []
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def write_csv(path, fields, rows, sort_key):
    rows = sorted(rows, key=sort_key)
    tmp = path + ".tmp"
    with open(tmp, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--all", action="store_true", help="re-parse every PDF instead of only new dates")
    args = ap.parse_args()

    os.makedirs(DATA_FOLDER, exist_ok=True)
    dams = [] if args.all else read_csv(DAMS_CSV)
    regions = [] if args.all else read_csv(REGIONS_CSV)
    done = {r["date"] for r in dams}

    pdfs = sorted(f for f in os.listdir(PDF_FOLDER) if re.fullmatch(r"\d{8}\.pdf", f))
    added = skipped = 0
    for name in pdfs:
        stamp = name[:8]
        if f"{stamp[:4]}-{stamp[4:6]}-{stamp[6:]}" in done:
            continue
        try:
            summary, dam_rows = parse_report(os.path.join(PDF_FOLDER, name))
        except (ReportError, subprocess.CalledProcessError) as e:
            print(f"WARNING: skipping {name}: {e}", file=sys.stderr)
            skipped += 1
            continue
        if dam_rows[0]["date"].replace("-", "") != stamp:
            print(f"WARNING: {name} reports date {dam_rows[0]['date']}", file=sys.stderr)
        regions.extend(summary)
        dams.extend(dam_rows)
        added += 1

    write_csv(DAMS_CSV, DAM_FIELDS, dams, lambda r: (r["date"], REGIONS.index(r["region"]), r["district"], r["dam"]))
    cats = [c for _, c in SUMMARY_SECTIONS]
    write_csv(REGIONS_CSV, REGION_FIELDS, regions,
              lambda r: (r["date"], cats.index(r["category"]), REGIONS.index(r["region"])))
    print(f"Parsed {added} new report(s), skipped {skipped}. "
          f"{len({r['date'] for r in dams})} dates, {len({r['dam'] for r in dams})} dams in {DAMS_CSV}.")


if __name__ == "__main__":
    sys.exit(main())
