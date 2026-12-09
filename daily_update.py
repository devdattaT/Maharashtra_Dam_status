"""Download today's storage report PDF and convert it to Markdown.

Meant to be run once a day (see .github/workflows/daily.yml). Exits with
status 0 if the report isn't published yet, so the workflow doesn't fail on
days without a report.
"""
import os
import sys
import time
from datetime import datetime, timedelta, timezone

import requests
from fastpdf4llm import to_markdown

PDF_FOLDER = "storage_reports"
MD_FOLDER = "converted"
IST = timezone(timedelta(hours=5, minutes=30))
URL_TEMPLATE = "https://wrd.maharashtra.gov.in/Upload/PDF/Today's-Storage-ReportEng-{0}.pdf"


def download_pdf(url, output_file, retries=3):
    for attempt in range(1, retries + 1):
        try:
            response = requests.get(url, timeout=30)
            response.raise_for_status()
            if not response.content.startswith(b"%PDF-"):
                print("URL did not return a valid PDF.")
                return False
            with open(output_file, "wb") as f:
                f.write(response.content)
            print(f"Downloaded: {output_file}")
            return True
        except requests.exceptions.HTTPError as e:
            # 404 and friends: report not published, retrying won't help
            print(f"HTTP error: {e}")
            return False
        except requests.exceptions.RequestException as e:
            print(f"Download error (attempt {attempt}/{retries}): {e}")
            time.sleep(5)
    return False


def main():
    today = datetime.now(IST).date()
    os.makedirs(PDF_FOLDER, exist_ok=True)
    os.makedirs(MD_FOLDER, exist_ok=True)

    name = today.strftime("%Y%m%d")
    pdf_path = os.path.join(PDF_FOLDER, f"{name}.pdf")
    md_path = os.path.join(MD_FOLDER, f"{name}.md")

    if not os.path.exists(pdf_path):
        url = URL_TEMPLATE.format(today.strftime("%d-%m-%Y"))
        if not download_pdf(url, pdf_path):
            print(f"No report available for {today}. Nothing to do.")
            return 0

    if not os.path.exists(md_path):
        markdown_content = to_markdown(pdf_path, extract_images=False)
        with open(md_path, "w", encoding="utf-8") as f:
            f.write(markdown_content)
        print(f"Wrote {md_path}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
