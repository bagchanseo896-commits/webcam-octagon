#!/usr/bin/env python3
"""MakeHuman system assets (CC0) 의 피부·머리카락·눈썹·속눈썹 그림을 줄여서 fighter-tex.js 로 묶는다.

  python3 tools/make_textures.py <makehuman_system_assets 를 푼 폴더>

file:// 로 열어도 되도록 그림을 data URL 로 넣는다. Pillow 가 필요하다.
"""
import base64, io, os, sys, json
from PIL import Image

src = sys.argv[1]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'fighter-tex.js')
ITEMS = {
    'skin': ('skins/young_caucasian_male/young_lightskinned_male_diffuse.png', 2048, 'JPEG'),
    'hair': ('hair/short01/short01_diffuse.png', 1024, 'PNG'),
    'eyebrow': ('eyebrows/eyebrow009/eyebrow009.png', 512, 'PNG'),
    'eyelash': ('eyelashes/eyelashes01/eyelashes01.png', 512, 'PNG'),
}
res = {}
for key, (rel, size, fmt) in ITEMS.items():
    im = Image.open(os.path.join(src, rel))
    im = im.convert('RGB' if fmt == 'JPEG' else 'RGBA')
    if im.size[0] != size:
        im = im.resize((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    if fmt == 'JPEG':
        im.save(buf, 'JPEG', quality=86)
    else:
        im.save(buf, 'PNG')
    res[key] = 'data:image/%s;base64,%s' % ('jpeg' if fmt == 'JPEG' else 'png', base64.b64encode(buf.getvalue()).decode())
    print(key, rel, im.size, len(buf.getvalue()) // 1024, 'KB')
with open(out, 'w') as f:
    f.write('// tools/make_textures.py 가 만든 파일. MakeHuman system assets (CC0) 의 그림.\nwindow.FIGHTER_TEX = ' + json.dumps(res) + ';\n')
print('saved', out, os.path.getsize(out) // 1024, 'KB')
