from pathlib import Path
from PIL import Image
import math

ROOT = Path(r"d:\Desktop\game 3")
SRC = ROOT / "WhatsApp Image 2026-11-30 at 7.17.33 PM.jpeg"
OUT_WEB = ROOT / "web" / "public" / "assets" / "frenzo"
OUT_WEB.mkdir(parents=True, exist_ok=True)

img = Image.open(SRC).convert("RGBA")
w, h = img.size

# 1. High-resolution horizontal banner (PNG + WebP)
img.save(OUT_WEB / "frenzo-banner.png", format="PNG", optimize=True)
img.save(OUT_WEB / "frenzo-banner.webp", format="WEBP", quality=92)

# 2. Transparent-background PNG logo with clean black matte removal
pixels = list(img.get_flattened_data()) if hasattr(img, "get_flattened_data") else list(img.getdata())
trans_pixels = []
for r, g, b, _ in pixels:
    mx = max(r, g, b)
    mn = min(r, g, b)
    sat = (mx - mn) / mx if mx > 0 else 0.0
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    signal = max(lum, mx * (0.62 + 0.38 * sat))
    if signal <= 22:
        alpha = 0
    elif signal >= 78:
        alpha = 255
    else:
        t = (signal - 22) / (78 - 22)
        alpha = int((t * t * (3 - 2 * t)) * 255)
    trans_pixels.append((r, g, b, alpha))

trans_img = Image.new("RGBA", (w, h))
trans_img.putdata(trans_pixels)
trans_img.save(OUT_WEB / "frenzo-logo-transparent.png", format="PNG", optimize=True)

# 3. Standalone emblem (cleanly cropped above the 4 bottom symbols at y=632)
crop_box = (160, 8, 1440, 632)
cropped = trans_img.crop(crop_box)
cw, ch = cropped.size
# Gentle horizontal edge vignette fade so aura doesn't clip hard
cpix = list(cropped.get_flattened_data()) if hasattr(cropped, "get_flattened_data") else list(cropped.getdata())
faded = []
for idx, (r, g, b, a) in enumerate(cpix):
    x = idx % cw
    nx = abs((x - cw / 2) / (cw / 2))
    edge_fade = 1.0 if nx < 0.82 else max(0.0, 1.0 - (nx - 0.82) / 0.18)
    faded.append((r, g, b, int(a * edge_fade)))
cropped.putdata(faded)

side = max(cw, ch) + 64
emblem = Image.new("RGBA", (side, side), (0, 0, 0, 0))
emblem.paste(cropped, ((side - cw) // 2, (side - ch) // 2), cropped)
emblem_1024 = emblem.resize((1024, 1024), Image.Resampling.LANCZOS)
emblem_1024.save(OUT_WEB / "frenzo-emblem.png", format="PNG", optimize=True)

# 4. App Icon (square obsidian radial badge + clean emblem)
badge = Image.new("RGBA", (1024, 1024), (7, 9, 15, 255))
emblem_icon = emblem_1024.resize((940, 940), Image.Resampling.LANCZOS)
badge.paste(emblem_icon, (42, 56), emblem_icon)
badge.save(OUT_WEB / "frenzo-app-icon-1024.png", format="PNG", optimize=True)
badge.resize((512, 512), Image.Resampling.LANCZOS).save(OUT_WEB / "icon-512.png", format="PNG", optimize=True)
badge.resize((192, 192), Image.Resampling.LANCZOS).save(OUT_WEB / "icon-192.png", format="PNG", optimize=True)
badge.resize((64, 64), Image.Resampling.LANCZOS).save(OUT_WEB / "favicon-64.png", format="PNG", optimize=True)

badge.save(
    OUT_WEB / "frenzo.ico",
    format="ICO",
    sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)

# 5. Extract the 4 game/feature symbols from bottom bar cleanly
symbols = {
    "symbol-chess.png": (360, 640, 520, 775),
    "symbol-tictactoe.png": (555, 640, 735, 775),
    "symbol-truthordare.png": (875, 640, 1030, 775),
    "symbol-messages.png": (1085, 640, 1300, 775),
}
for fname, box in symbols.items():
    sym = trans_img.crop(box)
    sw, sh = sym.size
    s_side = max(sw, sh) + 20
    sq = Image.new("RGBA", (s_side, s_side), (0, 0, 0, 0))
    sq.paste(sym, ((s_side - sw) // 2, (s_side - sh) // 2), sym)
    sq.resize((256, 256), Image.Resampling.LANCZOS).save(OUT_WEB / fname, format="PNG", optimize=True)

print("Refined FRENZO assets successfully.")
