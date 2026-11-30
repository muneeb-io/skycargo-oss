#!/usr/bin/env python3
"""ICHM ingestion pipeline - parse IATA Cargo Handling Manual OCR parts into structured data.

Usage: python3 scripts/ichm_ingest.py
Input : data/ichm/text/part-*.txt (pdftotext -layout output of ichm-*.pdf)
Output: data/ichm/ichm_structured.json   (full parsed tree, gitignored)
        data/ichm/ichm_sections_index.json (titles only, safe to commit)
        data/ichm/ingest_report.json       (coverage stats)
"""
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEXT_DIR = ROOT / "data" / "ichm" / "text"
OUT_DIR = ROOT / "data" / "ichm"

CHAPTER_RE = re.compile(r"^\s*Chapter\s*(\d+)\s*[-\u2013\u2014~]\s*(.+?)\s*$")
APPENDIX_RE = re.compile(r"^\s*[□\u25a1]?\s*Appendix\s*([A-L0-9])\s*[-\u2013\u2014~]\s*(.+?)\s*$")
SECTION_RE = re.compile(r"^\s{0,8}(\d+(?:\.\d+){1,3})\s{2,}(.+?)\s*$")
DOTS_RE = re.compile(r"\.{4,}|\.\s\.\s\.")
# OCR letter misreads for appendix codes, corrected by title keywords
APP_BY_TITLE = [
    ("Glossary", "A"), ("Abbreviations", "B"), ("SGHA", "C"), ("Cargo SLA", "D"),
    ("Segregation Chart", "E"), ("Damage Limits", "F"), ("Mail Handling Pre-Conditions", "G"),
    ("Annexes to Mail", "H"), ("Irregularity", "I"), ("Task List", "J"),
    ("Build-Up Competency Training", "K"), ("Aircraft Engine", "L"),
]
APP_TITLES = {"A": "Glossary", "B": "Abbreviations", "C": "Cargo SGHA", "D": "Cargo SLA",
              "E": "Segregation Chart", "F": "Operational Damage Limits Notice (ODLN)",
              "G": "Mail Handling Pre-Conditions (PC)", "H": "Annexes to Mail Handling",
              "I": "Irregularity Handling", "J": "Cargo Handling Task List",
              "K": "Cargo Build-Up Competency Training", "L": "Carriage of Aircraft Engine by Air"}

def clean(s: str) -> str:
    s = DOTS_RE.sub("", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip()

def resolve_appendix(letter: str, title: str):
    t = clean(title)
    if "New content" in t or "Deletion" in t or "modification" in t:
        return None  # bullet from Significant Changes, not a heading
    for kw, l in APP_BY_TITLE:
        if kw.lower() in t.lower():
            return l
    if letter.isalpha():
        return letter
    return None  # digits without keyword match are unreliable

def load_parts():
    parts = sorted(TEXT_DIR.glob("part-*.txt"), key=lambda p: int(re.search(r"(\d+)", p.name).group(1)))
    return parts

def parse():
    chapters = {}    # num -> {num,title,sections:{path:{title,text}},raw:[]}
    appendices = {}  # letter -> {letter,title,sections:{path:{title,text}},raw:[]}
    current_ch = None
    current_sec = None

    for part in load_parts():
        for ln in part.read_text(errors="ignore").splitlines():
            if DOTS_RE.search(ln):
                continue
            m = CHAPTER_RE.match(ln)
            if m and len(m.group(2)) > 3 and not m.group(2)[0].isdigit():
                num = int(m.group(1))
                title = clean(m.group(2)).rstrip(" .")
                ch = chapters.setdefault(num, {"num": num, "title": title, "sections": {}, "raw": []})
                if len(title) > len(ch["title"]):
                    ch["title"] = title
                current_ch = ("c", num)
                current_sec = None
                continue
            m = APPENDIX_RE.match(ln)
            if m:
                letter = resolve_appendix(m.group(1), m.group(2))
                if letter:
                    ap = appendices.setdefault(letter, {"letter": letter, "title": APP_TITLES[letter],
                                                        "sections": {}, "raw": []})
                    current_ch = ("a", letter)
                    current_sec = None
                    continue
            m = SECTION_RE.match(ln)
            if m and current_ch:
                path, title = m.group(1), clean(m.group(2)).rstrip(" .")
                if len(title) < 3 or len(title) > 120:
                    continue
                bucket = chapters[current_ch[1]]["sections"] if current_ch[0] == "c" else appendices[current_ch[1]]["sections"]
                sec = bucket.setdefault(path, {"path": path, "title": title, "text": []})
                sec["title"] = title
                current_sec = sec
                continue
            if ln.strip() and current_ch:
                if current_sec is not None:
                    current_sec["text"].append(ln.rstrip())
                if current_ch[0] == "a":
                    appendices[current_ch[1]]["raw"].append(ln.rstrip())
    return chapters, appendices

def main():
    chapters, appendices = parse()
    # OCR-mangled chapter headings: reassign sections to correct chapter by leading number
    KNOWN_TITLES = {7: "Receive Shipments into the Carrier Domain",
                    11: "Distribute Information",
                    16: "Arrive Shipment at Forwarder Hub",
                    17: "Transfer Shipment to Forwarder Branch Facility"}
    for num, title in KNOWN_TITLES.items():
        if num not in chapters:
            chapters[num] = {"num": num, "title": title, "sections": {}, "raw": []}
    for num in sorted(chapters):
        ch = chapters[num]
        for path in list(ch["sections"]):
            top = int(path.split(".")[0])
            if top != num:
                tgt = chapters.setdefault(top, {"num": top, "title": KNOWN_TITLES.get(top, f"Chapter {top}"),
                                                "sections": {}, "raw": []})
                tgt["sections"][path] = ch["sections"].pop(path)
                if tgt["title"].startswith("Chapter ") or not tgt["title"]:
                    tgt["title"] = KNOWN_TITLES.get(top, tgt["title"])

    out = {"manual": {"code": "ICHM", "title": "IATA Cargo Handling Manual", "edition": 8,
                      "effective": "2024-01-01/2024-12-31", "source": "user-upload OCR parts 1-7"},
           "chapters": [], "appendices": []}
    for num in sorted(chapters):
        ch = chapters[num]
        secs = []
        for path in sorted(ch["sections"], key=lambda p: [int(x) for x in p.split(".")]):
            s = ch["sections"][path]
            secs.append({"path": path, "title": s["title"], "text": "\n".join(s["text"]).strip()})
        out["chapters"].append({"num": num, "title": ch["title"], "sections": secs})
    for letter in sorted(appendices):
        ap = appendices[letter]
        secs = []
        for path in sorted(ap["sections"], key=lambda p: [int(x) for x in re.findall(r"\d+", p) or [0]]):
            s = ap["sections"][path]
            secs.append({"path": path, "title": s["title"], "text": "\n".join(s["text"]).strip()})
        out["appendices"].append({"letter": letter, "title": APP_TITLES.get(letter, ap["title"]),
                                  "sections": secs, "text": "\n".join(ap["raw"]).strip()})

    (OUT_DIR / "ichm_structured.json").write_text(json.dumps(out, indent=1))
    idx = {"manual": out["manual"],
           "chapters": [{"num": c["num"], "title": c["title"],
                         "sections": [{"path": s["path"], "title": s["title"]} for s in c["sections"]]}
                        for c in out["chapters"]],
           "appendices": [{"letter": a["letter"], "title": a["title"],
                           "sections": [{"path": s["path"], "title": s["title"]} for s in a["sections"]]}
                          for a in out["appendices"]]}
    (OUT_DIR / "ichm_sections_index.json").write_text(json.dumps(idx, indent=1))
    nsecs = sum(len(c["sections"]) for c in out["chapters"])
    asecs = sum(len(a["sections"]) for a in out["appendices"])
    chars = sum(len(s["text"]) for c in out["chapters"] for s in c["sections"])
    achars = sum(len(a["text"]) for a in out["appendices"])
    report = {"chapters_found": [c["num"] for c in out["chapters"]],
              "chapters_missing": [i for i in range(1, 20) if i not in [c["num"] for c in out["chapters"]]],
              "appendices_found": [a["letter"] for a in out["appendices"]],
              "appendices_missing": [l for l in "ABCDEFGHIJKL" if l not in [a["letter"] for a in out["appendices"]]],
              "total_chapter_sections": nsecs, "total_appendix_sections": asecs,
              "total_body_chars": chars, "total_appendix_chars": achars,
              "per_chapter_sections": {str(c["num"]): len(c["sections"]) for c in out["chapters"]}}
    (OUT_DIR / "ingest_report.json").write_text(json.dumps(report, indent=1))
    print(json.dumps(report, indent=1))

if __name__ == "__main__":
    main()
