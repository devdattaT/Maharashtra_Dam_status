import os
import requests
from datetime import date, timedelta
import time

def download_pdf(url, output_file):
    try:
        response = requests.get(url, timeout=30)
        response.raise_for_status()

        # Check whether the response is a PDF
        if not response.content.startswith(b"%PDF-"):
            print("Error: URL did not return a valid PDF.")
            return False

        with open(output_file, "wb") as f:
            f.write(response.content)

        print(f"Downloaded: {output_file}")
        return True

    except requests.exceptions.HTTPError as e:
        print(f"HTTP error: {e}")
    except requests.exceptions.RequestException as e:
        print(f"Download error: {e}")

    return False

start_date = date(2026, 6, 1)
end_date = date.today()

current_date = start_date

while current_date <= end_date:
    date_part = current_date.strftime("%d-%m-%Y")
    URL = "https://wrd.maharashtra.gov.in/Upload/PDF/Today's-Storage-ReportEng-{0}.pdf".format(date_part)

    #save name in iso format 
    saveName  = current_date.strftime("%Y%m%d")
    savePath = os.path.join('storage_reports', "{0}.pdf".format(saveName))
    #check if this file has already been downloade; i.e. it exists
    if not os.path.exists(savePath):
        download_pdf(URL, savePath)
        time.sleep(0.6)
    current_date += timedelta(days=1)