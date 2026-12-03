#!/usr/bin/env python3
"""Contact sheet of idle/running animation frames from the pure PixelCat renderer (needs node + Pillow)."""
import json, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else '/workspace/previews/talkmeter/v0.4.1/cat-animation-frames.png')
FRAMES = [  # (stage, ms, label)
    (0, 0, 'sprint: stretched'), (0, 105, 'sprint: tucked + dust'), (0, 210, 'sprint: stretched'), (0, 315, 'sprint: tucked'),
    (1, 0, 'jog: stride A'), (1, 170, 'jog: stride B'), (2, 0, 'standing, tail sway'), (3, 2600, 'yawning'),
    (5, 0, 'waiting room'), (5, 4200, 'waiting room: achoo'), (8, 0, 'bed: thermometer wiggle'), (9, 150, 'bed: shivering'),
]
js = ('var P=require("/workspace/talkmeter/js/pixelcat.js");var f=%s;'
      'console.log(JSON.stringify(f.map(function(x){return Array.from(P.render(x[0],x[1],{}));})));') % json.dumps(FRAMES)
data = json.loads(subprocess.run(['node', '-e', js], capture_output=True, text=True, check=True).stdout)
S, cols, W, H, pad, cap = 3, 4, 96, 72, 8, 16
rows = (len(data) + cols - 1) // cols
im = Image.new('RGB', (cols * (W * S + pad) + pad, rows * (H * S + pad + cap) + pad), (22, 36, 34))
dr = ImageDraw.Draw(im)
for i, b in enumerate(data):
    t = Image.frombytes('RGBA', (W, H), bytes(b)).convert('RGB').resize((W * S, H * S), Image.NEAREST)
    x, y = pad + (i % cols) * (W * S + pad), pad + (i // cols) * (H * S + pad + cap)
    im.paste(t, (x, y))
    dr.text((x + 2, y + H * S + 2), 'stage %d · %s' % (FRAMES[i][0], FRAMES[i][2]), fill=(240, 230, 200))
OUT.parent.mkdir(parents=True, exist_ok=True)
im.save(OUT)
print('wrote', OUT)
