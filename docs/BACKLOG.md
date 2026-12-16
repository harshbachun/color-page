# Backlog

Candidate features. Not implemented unless the README says so.

## Next milestone (recommended)

Done: PC companion with pairing and WebSocket; Resolve link script; full-resolution frames from Grab
Still or the tablet, graded live on the tablet's GPU with live scopes; push to Resolve; per-clip grades;
Android shell with USB / wireless debugging / Wi-Fi routes; USB route kept up by the companion
(`companion/adb.ts`), Wi-Fi to USB hand-over, route shown in the status pill (1.1.1). Removed as having no Resolve route: HDR,
Curves, Qualifiers, Windows, Temp/Tint/Contrast/Pivot/Color Boost/Shadows/Highlights.

1. **Panel-emulation research spike**: can the PC bridge appear to Resolve as a supported colour panel
   (Tangent Hub / Blackmagic panel)? That is the only route found so far that could bring back Contrast,
   Pivot, Temp/Tint, HDR and curves.
2. **Nodes after Color Page's node**: the tablet previews its grade on top of the exported frame, which
   is exact when Color Page's node is the last one. With nodes after it, the preview is approximate.
3. **Start the link automatically**: Resolve's `Scripts/Utility` needs a menu click each session; check
   whether a startup-script location exists on the free edition.
4. **Calibrate Offset**: the Offset wheel's scale against Resolve's (it reaches Resolve as Lift/Gain).
5. **Touch feel on the real tablet**: wheel size, pinch zoom, frame download time over Wi-Fi.
6. **Higher bit depth**: Resolve's PNG export is 8-bit; TIFF/DPX exports could feed a 16-bit texture.

## Candidate features

- Primary Bars
- HDR wheels: zone ranges, falloff, per-zone saturation
- Custom curves: soft clip, spline editing; Hue vs Hue, Hue vs Sat, Lum vs Sat
- Qualifiers (HSL/RGB/Luma/3D)
- Power Windows (circle/linear/polygon/curve) and tracking
- Node navigation; clip navigation (prev/next)
- Before/After split comparison (Before toggle exists; a split view does not)
- Customisable control layouts; saved workspaces
- Macro controls
- Haptic feedback tuning (detents at defaults)
- Custom gesture mapping (two-finger wheel = master, etc.)
- Numerical adjustment panels for every control
- An original app icon (current one is Blackmagic's Color page glyph)
