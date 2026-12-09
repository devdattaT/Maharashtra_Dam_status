import os
from fastpdf4llm import to_markdown, ProgressInfo

def getFilenames(path, withoutExtension=False):
    output_list = []
    #Get list of input files
    items = os.listdir(path)
    for filename in items:
        if withoutExtension:
            output_list.append(filename.split('.')[0])
        else:
             output_list.append(filename)
    return output_list

def progress_callback(progress: ProgressInfo):
    print(f"Progress: {progress.percentage:.1f}%")



PDF_FOLDER = 'storage_reports'
MD_FOLDER = 'converted'

pdfNames = getFilenames(PDF_FOLDER, withoutExtension=True)
mdNames = getFilenames(MD_FOLDER, withoutExtension=True)


for pdf in pdfNames:
    #Get only the pdf files which are not in the markdown folder
    if pdf not in mdNames:
        input_path = os.path.join(PDF_FOLDER, '{0}.pdf'.format(pdf))
        output_path = os.path.join(MD_FOLDER, '{0}.md'.format(pdf))
        print("============={0}============".format(pdf))

        # Convert PDF to Markdown
        markdown_content = to_markdown(input_path, extract_images=False, progress_callback=progress_callback)
        # Save to file
        with open(output_path, "w", encoding="utf-8") as f:
            f.write(markdown_content)
        print("Wrote {0}".format(output_path))











