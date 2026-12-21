# Fabrique les icônes des 2 applis (lancé par GitHub Actions avant la compilation)
from PIL import Image, ImageDraw, ImageFilter
import json, os
N = 1024
def degrade():
    im = Image.new("RGB", (N, N)); px = im.load()
    for y in range(N):
        for x in range(N):
            t = (x + y) / (2 * N)
            px[x, y] = (int(0xE2 + (0xEE - 0xE2) * t), int(0xEC + (0x8C - 0xEC) * t), int(0x78 + (0xD6 - 0x78) * t))
    return im
def icone(sombre):
    im = Image.new("RGB", (N, N), (7, 6, 12) if sombre else (20, 14, 30))
    if sombre:
        h = Image.new("L", (N, N), 0); ImageDraw.Draw(h).ellipse((170, 170, 854, 854), fill=82)
        im.paste(Image.new("RGB", (N, N), (238, 140, 214)), (0, 0), h.filter(ImageFilter.GaussianBlur(90)))
    r = 330 if sombre else 360
    m = Image.new("L", (N, N), 0); ImageDraw.Draw(m).ellipse((512 - r, 512 - r, 512 + r, 512 + r), fill=255)
    im.paste(degrade(), (0, 0), m)
    ref = Image.new("L", (N, N), 0); ImageDraw.Draw(ref).ellipse((330, 290, 560, 430), fill=120)
    im.paste(Image.new("RGB", (N, N), (255, 255, 255)), (0, 0), ref.filter(ImageFilter.GaussianBlur(30)))
    if not sombre:
        d = ImageDraw.Draw(im)
        d.rounded_rectangle((560, 330, 620, 640), 30, fill=(42, 16, 48)); d.arc((400, 500, 620, 720), 0, 180, fill=(42, 16, 48), width=60)
    return im
info = {"info": {"version": 1, "author": "xcode"}}
for cible, sombre in (("JarvisOS", True), ("JarvisApp", False)):
    base = f"{cible}/Assets.xcassets"; os.makedirs(base + "/AppIcon.appiconset", exist_ok=True)
    json.dump(info, open(base + "/Contents.json", "w"))
    icone(sombre).save(base + "/AppIcon.appiconset/icone.png")
    json.dump(dict(images=[{"filename": "icone.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"}], **info),
              open(base + "/AppIcon.appiconset/Contents.json", "w"))
print("icônes prêtes")
