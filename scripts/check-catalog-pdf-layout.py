"""Check text geometry in generated QA PDFs; visual inspection remains mandatory."""
from pathlib import Path
import json
import subprocess
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
directory = root / "outputs/pdf-qa"
names = [
    "catalogo-com-fotos.pdf",
    "catalogo-textos-longos.pdf",
    "catalogo-comercial-440-pecas.pdf",
    "catalogo-quantidades-parciais.pdf",
    "catalogo-grids-0-a-4-fotos.pdf",
    "catalogo-variacoes-extensas.pdf",
    "catalogo-10000-variacoes-200-fotos.pdf",
]
reports = []
for name in names:
    file = directory / name
    result = subprocess.run(["pdftotext", "-bbox", str(file), "-"], check=True, capture_output=True)
    document = ET.fromstring(result.stdout)
    pages = [node for node in document.iter() if node.tag.endswith("}page") or node.tag == "page"]
    violations = []
    words = 0
    for index, page in enumerate(pages):
        width, height = float(page.attrib["width"]), float(page.attrib["height"])
        for word in page.iter():
            if not (word.tag.endswith("}word") or word.tag == "word"):
                continue
            words += 1
            x0, y0, x1, y1 = (float(word.attrib[key]) for key in ("xMin", "yMin", "xMax", "yMax"))
            if x0 < 39.4 or x1 > width - 39.4 or y0 < 29 or y1 > height - 22:
                violations.append({"page": index + 1, "reason": "outside margins", "text": word.text, "bounds": [x0, y0, x1, y1]})
            if y0 < height - 53 and y1 > height - 59:
                violations.append({"page": index + 1, "reason": "body enters footer clearance", "text": word.text, "bounds": [x0, y0, x1, y1]})
    report = {"file": name, "pages": len(pages), "words": words, "violations": violations[:20], "violationCount": len(violations)}
    reports.append(report)
    print(f"{'FAIL' if violations else 'PASS'} {name}: {len(pages)} pages, {words} words, {len(violations)} geometry violations")

(directory / "layout-metrics.json").write_text(json.dumps(reports, ensure_ascii=False, indent=2) + "\n")
if any(report["violationCount"] for report in reports):
    raise SystemExit(1)
