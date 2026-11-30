from PIL import Image
img = Image.open('download/screenshots/05-live-tracking.png')
w, h = img.size
print('size', w, h)
# Badge sits right of "Live Operations Board" heading, roughly x 405-500, y 258-284 at 1920x1080
# Scan region for the yellow badge pixels and paint over with white card bg
box = (398, 252, 512, 292)
region = img.crop(box)
# find bounding box of non-white (badge) pixels
import numpy as np
a = np.array(region.convert('RGB'))
mask = (a.sum(axis=2) < 700)  # darker/yellow pixels on white bg
ys, xs = np.where(mask)
if len(xs):
    print('badge pixels found:', len(xs), 'local bbox', xs.min(), ys.min(), xs.max(), ys.max())
    x0, y0, x1, y1 = box[0]+xs.min()-2, box[1]+ys.min()-2, box[0]+xs.max()+3, box[1]+ys.max()+3
    print('global patch', x0, y0, x1, y1)
    # fill with white (card background)
    img.paste((255,255,255), (x0, y0, x1, y1))
    img.save('download/screenshots/05-live-tracking.png')
    print('PATCHED')
else:
    print('no badge pixels found in region')
