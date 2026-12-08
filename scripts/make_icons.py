"""Generate every platform icon from the master icon in assets/brand.

Usage: python3 scripts/make_icons.py [path/to/master.png]
For the sharpest results on large displays provide a 1024 x 1024 master PNG.
"""
import os
import sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src_path = sys.argv[1] if len(sys.argv) > 1 else None
if not src_path:
    for name in ("codexus-pdf-icon-1024.png", "codexus-pdf-icon-512.png", "codexus-pdf-icon-256.png"):
        p = os.path.join(ROOT, "assets", "brand", name)
        if os.path.exists(p):
            src_path = p
            break
src = Image.open(src_path).convert("RGBA")
print("master:", src_path, src.size)


def sized(n):
    return src.resize((n, n), Image.LANCZOS)


def out(*parts):
    p = os.path.join(ROOT, *parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


# Web and PWA
for n in (32, 48, 72, 96, 128, 144, 192, 256, 384, 512):
    sized(n).save(out("public", "icons", f"icon-{n}.png"))
# Maskable icon: the artwork sits inside the safe zone on the brand color.
mask = Image.new("RGBA", (512, 512), (217, 58, 82, 255))
inner = sized(410)
mask.alpha_composite(inner, (51, 51))
mask.save(out("public", "icons", "maskable-512.png"))
sized(180).save(out("public", "icons", "apple-touch-icon.png"))
sized(256).save(out("public", "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

# Desktop (electron-builder)
sized(1024).save(out("desktop", "build", "icon.png"))
sized(256).save(out("desktop", "build", "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
sized(1024).save(out("desktop", "build", "icon.icns"))

# Capacitor asset sources (used by @capacitor/assets for Android and iOS)
sized(1024).save(out("resources", "icon.png"))
fg = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
fg.alpha_composite(sized(640), (192, 192))
fg.save(out("resources", "icon-foreground.png"))
Image.new("RGBA", (1024, 1024), (217, 58, 82, 255)).save(out("resources", "icon-background.png"))
splash = Image.new("RGBA", (2732, 2732), (246, 246, 249, 255))
splash.alpha_composite(sized(512), ((2732 - 512) // 2, (2732 - 512) // 2))
splash.save(out("resources", "splash.png"))
splash_dark = Image.new("RGBA", (2732, 2732), (15, 16, 23, 255))
splash_dark.alpha_composite(sized(512), ((2732 - 512) // 2, (2732 - 512) // 2))
splash_dark.save(out("resources", "splash-dark.png"))

# HarmonyOS
sized(216).save(out("harmonyos", "AppScope", "resources", "base", "media", "app_icon.png"))
sized(216).save(out("harmonyos", "entry", "src", "main", "resources", "base", "media", "icon.png"))
fgh = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
fgh.alpha_composite(sized(700), (162, 162))
fgh.save(out("harmonyos", "entry", "src", "main", "resources", "base", "media", "foreground.png"))
Image.new("RGBA", (1024, 1024), (217, 58, 82, 255)).save(out("harmonyos", "entry", "src", "main", "resources", "base", "media", "background.png"))
sized(512).save(out("harmonyos", "entry", "src", "main", "resources", "base", "media", "startIcon.png"))
print("icons generated")
