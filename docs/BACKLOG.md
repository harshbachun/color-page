# Backlog

Candidate features. Not implemented unless the README says so.

## Next milestone (recommended)

Done: PC companion with pairing and WebSocket; Resolve link script; full-resolution frames from Grab
Still or the tablet, graded live on the tablet's GPU with live scopes; push to Resolve; per-clip grades;
Android shell with USB / wireless debugging / Wi-Fi routes; USB route kept up by the companion
(`companion/adb.ts`), Wi-Fi to USB hand-over, route shown in the status pill (1.1.1). 1.1.3: 10-bit frames
(DPX), Wi-Fi discovery, parallel route probes, the app stays up while a route is found, unpushed grades
survive reloads, self-restarting companion, frames kept across restarts, link self-update. Researched
and closed: starting the link with Resolve (not possible on free; see docs/RESOLVE_INTEGRATION.md).
Removed as having no Resolve route: HDR, Curves, Qualifiers, Windows, Temp/Tint/Contrast/Pivot/Color
Boost/Shadows/Highlights.

1. **Tangent Hub panel emulation** (researched 17 Dec, see docs/RESOLVE_INTEGRATION.md): install Tangent
   Hub (ask), confirm Resolve 21 free connects, then a Node prototype sending Element encoder events
   (0xAF) to "DaVinci Resolve". The route to Contrast, Pivot, curves and more.
2. **Nodes after Color Page's node**: the tablet previews its grade on top of the exported frame, which
   is exact when Color Page's node is the last one. With nodes after it, the preview is approximate.
3. **Calibrate Offset**: the Offset wheel's scale against Resolve's (it reaches Resolve as Lift/Gain).
4. **On the real tablet**: touch feel, Wi-Fi discovery on the real network, 10-bit frame download time
   over Wi-Fi (~6 MB HD, ~25 MB UHD), Settings blur cost.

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
