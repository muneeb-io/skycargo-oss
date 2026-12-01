#!/usr/bin/env python3
"""Patch socket badge out of tracking shot, optimize all shots, build repo-update package."""
import os, io, zipfile
import numpy as np
from PIL import Image

DL = '/home/z/my-project/download'
PKG = os.path.join(DL, 'repo-update')
SHOTS = ['01-login.png', '02-dashboard.png', '03-full-awb.png', '04-flights.png',
         '05-live-tracking.png', '06-reports.png', '07-awb-iata600a.png',
         '08-flight-movement.png']

# ---- 1. patch reconnecting badge on tracking shot ----
p = os.path.join(DL, '05-live-tracking.png')
img = Image.open(p).convert('RGB')
a = np.array(img)
# search right of the heading, same row band
reg = a[320:360, 500:720]
mask = reg.sum(axis=2) < 720  # non-white (badge bg + text + icon)
ys, xs = np.where(mask)
if len(xs):
    x0, x1 = 500 + xs.min() - 3, 500 + xs.max() + 4
    y0, y1 = 320 + ys.min() - 3, 320 + ys.max() + 4
    print(f'badge bbox: ({x0},{y0})-({x1},{y1}) pixels={len(xs)}')
    img.paste((255, 255, 255), (x0, y0, x1, y1))
else:
    print('no badge found (already clean)')

# ---- 2. optimize all shots: resize to 1440w + PNG optimize ----
os.makedirs(PKG, exist_ok=True)
os.makedirs(os.path.join(PKG, 'docs', 'screenshots'), exist_ok=True)
total = 0
for name in SHOTS:
    fp = os.path.join(DL, name)
    if name == '05-live-tracking.png':
        im = img
    else:
        im = Image.open(fp).convert('RGB')
    w, h = im.size
    if w > 1440:
        im = im.resize((1440, round(h * 1440 / w)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, 'PNG', optimize=True)
    data = buf.getvalue()
    # keep whichever is smaller: optimized vs original
    orig = open(fp, 'rb').read() if name != '05-live-tracking.png' else b''
    if orig and len(orig) <= len(data):
        out = orig
    else:
        out = data
        with open(fp, 'wb') as f:
            f.write(data)
    with open(os.path.join(PKG, 'docs', 'screenshots', name), 'wb') as f:
        f.write(out)
    total += len(out)
    print(f'{name}: {len(out)//1024} KB')

# ---- 3. README.md with Screenshots section (fetched from GitHub = exact published text) ----
import urllib.request
url = 'https://raw.githubusercontent.com/muneeb-io/skycargo-oss/main/README.md'
readme = urllib.request.urlopen(url, timeout=30).read().decode('utf-8')
marker = '## ✨ Modules (end-to-end workflow)'
assert marker in readme, 'marker not found!'

section = """## 📸 Screenshots

| Operations Dashboard | AWB · IATA Resolution 600a |
|---|---|
| ![Operations Dashboard](docs/screenshots/02-dashboard.png) | ![AWB 600a](docs/screenshots/07-awb-iata600a.png) |
| **Flights & Load Control** | **Live Tracking** |
| ![Flights & Load Control](docs/screenshots/04-flights.png) | ![Live Tracking](docs/screenshots/05-live-tracking.png) |

<details>
<summary><strong>More screenshots</strong> — sign-in, AWB register, reports</summary>

| Sign-in | AWB Register |
|---|---|
| ![Sign-in](docs/screenshots/01-login.png) | ![AWB Register](docs/screenshots/03-full-awb.png) |

**Reports** — 26 reports · PDF / XLSX / CSV / TXT export:

![Reports](docs/screenshots/06-reports.png)

</details>

---

"""
new_readme = readme.replace(marker, section + marker, 1)
with open(os.path.join(PKG, 'README.md'), 'w', encoding='utf-8') as f:
    f.write(new_readme)
print('README.md written with Screenshots section:', len(new_readme), 'bytes')

# ---- 4. zip the package ----
zp = os.path.join(DL, 'repo-update-screenshots.zip')
with zipfile.ZipFile(zp, 'w', zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk(PKG):
        for fn in files:
            fp = os.path.join(root, fn)
            arc = os.path.relpath(fp, PKG)
            z.write(fp, arc)
    z.writestr('docs/', '')  # ensure dir entry present (harmless)
print('zip:', zp, os.path.getsize(zp) // 1024, 'KB')
print('TOTAL images:', total // 1024, 'KB')
