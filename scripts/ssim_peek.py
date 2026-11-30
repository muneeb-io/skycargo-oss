"""Quick raw peek at PIA SSIM file: line count, lengths, record types."""
from collections import Counter

PATH = "/home/z/my-project/upload/SSIM PIA WINTER SCHEDULE 2026 LOCAL FOR CARGO Eff 06NOV26 till 27mar27 02NOV26.txt"

raw = open(PATH, "rb").read()
print("bytes:", len(raw))
print("has CR:", b"\r" in raw, "| has TAB:", b"\t" in raw)
text = raw.decode("utf-8", errors="replace")
lines = text.split("\n")
print("lines:", len(lines))

# strip only CR, keep spaces
lines = [l.rstrip("\r") for l in lines]
# drop trailing empty
while lines and lines[-1].strip(" ") == "":
    lines.pop()

lengths = Counter(len(l) for l in lines)
print("length histogram:", sorted(lengths.items()))

types = Counter(l[0] if l else "<empty>" for l in lines)
print("record types:", dict(types))

# classify
zero_fill = sum(1 for l in lines if l and set(l.strip(" ")) <= {"0"} and l.strip(" ") != "")
print("all-zero filler lines:", zero_fill)
blank = sum(1 for l in lines if l.strip(" ") == "")
print("blank lines:", blank)

# first 12 non-zero-fill lines, with repr to see exact spacing (first 100 cols)
shown = 0
for i, l in enumerate(lines):
    if l.strip(" ") == "" or (l.strip(" ") and set(l.strip(" ")) <= {"0"}):
        continue
    print(f"L{i:04d} len={len(l):3d} {l[:100]!r}")
    shown += 1
    if shown >= 10:
        break

# last 8 non-zero-fill lines
tail = []
for i in range(len(lines) - 1, -1, -1):
    l = lines[i]
    if l.strip(" ") == "" or (l.strip(" ") and set(l.strip(" ")) <= {"0"}):
        continue
    tail.append((i, l))
    if len(tail) >= 8:
        break
print("--- tail ---")
for i, l in reversed(tail):
    print(f"L{i:04d} len={len(l):3d} {l[:120]!r}")
