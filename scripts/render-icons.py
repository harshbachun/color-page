"""Builds the Color Page icon set from one definition.

The glyph is a vector redraw of the Color page button in DaVinci Resolve 21's page bar, measured from
a screen capture (2026-12-16): a grey centre dot ringed by eight evenly spaced dots running round the
hue circle, the first one 12.5 degrees clockwise of straight up. Colours are the sampled screen colours.

Writes assets/icon/*.svg and public/icons/*.{svg,png}. PNGs are rendered with PyMuPDF.
Run: npm run icons
"""
import math, pathlib
import pymupdf

ROOT = pathlib.Path(__file__).resolve().parent.parent
RING = ["#a35fa8", "#6669c6", "#3b7ab6", "#10b444", "#c9c92e", "#e6a845", "#e85d5a", "#c84b8b"]
CENTRE = "#8f9190"
START_DEG = -77.5  # screen angle of the first (purple) dot; 0 = right, clockwise positive


def glyph(cx, cy, ring_r, dot_r, centre_r):
    out = [f'<circle cx="{cx:.2f}" cy="{cy:.2f}" r="{centre_r:.2f}" fill="{CENTRE}"/>']
    for i, col in enumerate(RING):
        a = math.radians(START_DEG + 45 * i)
        x, y = cx + ring_r * math.cos(a), cy + ring_r * math.sin(a)
        out.append(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{dot_r:.2f}" fill="{col}"/>')
    return "\n  ".join(out)


def svg(size, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">\n'
            f'  {body}\n</svg>\n')


# 1) the bare glyph, transparent background (64 unit grid)
glyph_svg = svg(64, glyph(32, 32, 21, 5.2, 6))
# 2) app icon: the glyph on a dark rounded tile (1024 grid, iOS-like corner radius)
tile = ('<rect width="1024" height="1024" rx="230" fill="#121214"/>\n'
        '  <rect x="6" y="6" width="1012" height="1012" rx="224" fill="none" stroke="#2c2c2e" stroke-width="4"/>\n  ')
app_svg = svg(1024, tile + glyph(512, 512, 250, 64, 72))
# 3) Android adaptive-icon foreground: glyph inside the 66% safe zone of a 108dp canvas
adaptive_svg = svg(1024, glyph(512, 512, 205, 52, 59))

for path, text in [("assets/icon/color-page-glyph.svg", glyph_svg), ("assets/icon/app-icon.svg", app_svg),
                   ("assets/icon/adaptive-foreground.svg", adaptive_svg), ("public/icons/app-icon.svg", app_svg),
                   ("public/icons/glyph.svg", glyph_svg)]:
    (ROOT / path).write_text(text, encoding="utf-8")

def render(svg_text, px, dest):
    doc = pymupdf.open(stream=svg_text.encode(), filetype="svg")
    page = doc[0]
    zoom = px / page.rect.width
    page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=True).save(str(ROOT / dest))

for px in (1024, 512, 192):
    render(app_svg, px, f"public/icons/app-icon-{px}.png")
render(app_svg, 180, "public/icons/apple-touch-icon.png")
render(glyph_svg, 512, "assets/icon/color-page-glyph-512.png")
render(glyph_svg, 32, "public/icons/favicon-32.png")
print("icons written")
