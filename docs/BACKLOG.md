# Backlog

Candidate features. Not implemented unless the README's "What works" table says so.

## Next milestone (recommended)

Done: PC companion with pairing and WebSocket; Resolve link script (status, CDL, node bypass, clip
thumbnail); per-clip grade memory; Android shell. Removed as simulation-only: HDR, Curves, Qualifiers,
Windows, Temp/Tint/Contrast/Pivot/Color Boost/Shadows/Highlights, Before/After.

1. **Panel-emulation research spike**: can the PC bridge appear to Resolve as a supported colour panel
   (Tangent Hub / Blackmagic panel)? That is the only route found so far that could bring back Contrast,
   Pivot, Temp/Tint, HDR and curves.
2. **Check whether Resolve's clip thumbnail includes the grade** (not yet verified); if it does not, say so
   in the Image view.
3. **Start the link automatically**: Resolve's `Scripts/Utility` needs a menu click each session; check
   whether a startup-script location exists on the free edition.
4. **Calibrate Offset**: the Offset wheel's scale against Resolve's (it reaches Resolve as Lift/Gain).
5. **Touch feel on the real tablet**: wheel frame rate, drag sensitivity, status bar height.

## Candidate features

- Primary Bars
- HDR wheels: zone ranges, falloff, per-zone saturation
- Custom curves: soft clip, spline editing; Hue vs Hue, Hue vs Sat, Lum vs Sat
- Qualifiers (HSL/RGB/Luma/3D)
- Power Windows (circle/linear/polygon/curve) and tracking
- Scopes from a real frame (waveform, parade, vectorscope, histogram)
- Node navigation; clip navigation (prev/next, grab still)
- Before/After split comparison
- Customisable control layouts; saved workspaces
- Macro controls
- Haptic feedback tuning (detents at defaults)
- Custom gesture mapping (two-finger wheel = master, etc.)
- Numerical adjustment panels for every control
- Android WebView shell (reuse CodeDeck's)
- An original app icon (current one is Blackmagic's Color page glyph)
