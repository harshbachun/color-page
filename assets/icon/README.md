# Icon

- `color-page-glyph.svg`: vector redraw of the Color page button in DaVinci Resolve 21's page bar,
  measured from a screen capture on 2026-12-16: a grey centre dot ringed by eight evenly spaced hue dots,
  the first 12.5° clockwise of vertical. Colours are sampled screen colours.
- `app-icon.svg`: the glyph on a dark rounded tile (1024 grid); PNGs in `public/icons/`.
- `adaptive-foreground.svg`: the glyph inside Android's adaptive-icon safe zone.

Regenerate everything with `npm run icons` (`scripts/render-icons.py`, PyMuPDF).

The glyph is Blackmagic Design's artwork, and DaVinci Resolve is their trademark. Use it for personal
builds only, and replace it with an original mark before any public release.
