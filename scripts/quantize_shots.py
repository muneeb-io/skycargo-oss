#!/usr/bin/env python3
"""Quantize UI screenshots to 256-color palettes (pngquant-style) to shrink sizes."""
import os
from PIL import Image

DL = '/home/z/my-project/download'
SHOTS = ['01-login.png', '02-dashboard.png', '03-full-awb.png', '04-flights.png',
         '05-live-tracking.png', '06-reports.png', '07-awb-iata600a.png']

total_before = total_after = 0
for name in SHOTS:
    fp = os.path.join(DL, name)
    im = Image.open(fp).convert('RGB')
    before = os.path.getsize(fp)
    q = im.quantize(colors=256, method=Image.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG)
    buf = fp + '.q.png'
    q.save(buf, 'PNG', optimize=True)
    after = os.path.getsize(buf)
    if after < before:
        os.replace(buf, fp)
        print(f'{name}: {before//1024} KB -> {after//1024} KB  (quantized)')
    else:
        os.remove(buf)
        print(f'{name}: {before//1024} KB (kept original)')
    total_before += before
    total_after += min(before, after)
print(f'TOTAL: {total_before//1024} KB -> {total_after//1024} KB')
