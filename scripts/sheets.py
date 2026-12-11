# Junta as capturas de screenshots/pecas em folhas por categoria (screenshots/pecas-<cat>.png).
import glob, os, sys
from PIL import Image
os.chdir(os.path.join(os.path.dirname(__file__), '..', 'screenshots', 'pecas'))
crops = {'head': (300, 330), 'armL': (330, 420), 'armR': (330, 420), 'legs': (330, 300), 'body': (300, 700), 'accessory': (300, 700), 'melee': (420, 360), 'sidearm': (420, 360), 'longgun': (420, 360)}
for cat, (cw, ch) in crops.items():
    fs = sorted(glob.glob(f'{cat}-*.png'))
    if not fs: continue
    ims = [Image.open(f).convert('RGB') for f in fs]
    w, h = ims[0].size
    oy = -110 if cat in ('melee', 'sidearm', 'longgun') else 200 if cat == 'legs' else 0
    ims = [im.crop(((w - cw) // 2, (h - ch) // 2 + oy, (w + cw) // 2, (h + ch) // 2 + oy)) for im in ims]
    cols = 5
    rows = (len(ims) + cols - 1) // cols
    sheet = Image.new('RGB', (cw * cols, ch * rows))
    for i, im in enumerate(ims): sheet.paste(im, ((i % cols) * cw, (i // cols) * ch))
    sheet.save(f'../pecas-{cat}.png')
    print(cat, ' '.join(f.split('-', 1)[1][:-4] for f in fs))
