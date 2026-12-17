# Architecture

## Shape

```text
ANDROID TABLET (Galaxy Tab A9+, landscape)
  android/: thin Java WebView shell (no Gradle), full screen; probes every route at once (adb, typed,
    UDP discovery on the Wi-Fi, remembered), looks for another route behind the app when it loses the PC,
    keeps the pairing token and unpushed grades (route-independent)
  Color Page web app (React, src/)
    pairing screen (OneTimeCode)  ->  UI  ->  store (grade + undo, per clip)  ->  companion bridge (src/bridge/companion.ts)
    viewer: WebGL2 renderer (src/render/renderer.ts) applies the CDL to the full-resolution frame (RGBA8,
    or RGB16F half floats for 10-bit frames decoded in a worker by src/render/png16.ts); a 480 px graded
    copy is read back for the scopes
        | adb reverse tcp:47620 (USB / wireless debugging / emulator; companion/adb.ts keeps it set up) or the PC's Wi-Fi address
        | HTTP: /api/health, /api/pair, /api/frame/<id> (Bearer)    WebSocket /ws: auth first, then JSON
        | UDP 47620: "color-page?" broadcast -> health JSON (companion/discovery.ts)
WINDOWS PC
  companion/run.ts: supervisor, restarts server.ts after a crash (log: ~/.color-page/companion.log)
  companion/server.ts (Node 24, runs the .ts directly)
    serves dist/, pairing (6-digit code, 2 min, 5 tries) -> token (sha256 stored in ~/.color-page)
    Host/Origin checks, WebSocket auth, rate limit
    /api/link (loopback + key)  <-- polled by the link script inside Resolve
    src/shared/cdl.ts: grade -> ASC CDL (measured mapping), shared with the tablet's shader
    ~/.color-page/frames: frames for the tablet (companion/frame.ts: Resolve's 10-bit DPX -> 16-bit PNG,
    8-bit PNG repacked smaller; the last 3 kept, listed in index.json so a restart keeps them)
    ~/.color-page/grades.json: what Color Page pushed to each clip (Resolve cannot read it back)
DAVINCI RESOLVE 21 (free)
  resolve/Color Page Link.py, started from Workspace > Scripts: reports state, node tools and Grab Stills;
  runs ExportCurrentFrameAsStill (capture, .dpx) and SetCDL (push) and OpenPage; loads a newer copy of
  itself when the companion is updated
```

Grading is local to the tablet: the controls only change the store, the viewer and scopes follow. The
tablet sends Resolve one thing, a **push** (frame id + grade), and receives **Resolve state** and the
**session** (the frame to download, what was pushed to its clip, the target node).

## What was reused from CodeDeck, and what changed

Inspected: `C:\Users\harsh\Documents\Obsidian\VS Code Tablet Companion` (CodeDeck v0.1.2). Not modified.

| CodeDeck | Color Page | Why |
|---|---|---|
| TypeScript, React 19, Vite 8, `lucide-react`, Vitest | Same | Proven on this tablet; one toolchain across both projects |
| `companionServer.ts`: one HTTP server serves the app, `ws` in noServer mode, Host/Origin checks, 6-digit one-time pairing code, token (sha256 stored), rate limits | `companion/server.ts`, same design | Copies the pattern, not the code (different messages; no VS Code) |
| `dashboard/src/OneTimeCode.tsx` (Bencho, MIT) and the pairing card: digits rise in, a right code fuses into a green "Connected" capsule, a wrong one shivers and drains | `src/components/OneTimeCode.tsx` copied unchanged, same card and CSS | Same look and animation, as asked |
| `shared/protocol.ts`: typed messages, `reqId` → one `result` | `src/shared/protocol.ts`, same conventions | Plus fire-and-forget `control` messages, coalesced, for 60 Hz drags |
| Studio tablet preview: 1280×800 CSS px screen (1920×1200 at density 1.5), 24 px status bar, app area 1280×776, scaled to fit | `preview/` + `src/preview/frame.ts`, same numbers | Same tablet; same assumption that One UI swipe gestures hide the navigation bar |
| Thin Java WebView Android shell (no Gradle), `build.ps1`, `connect-tablet.ps1` with `adb reverse` | `android/` + `scripts/connect-tablet.ps1`, smaller (no QR scanner) | Same tablet, same install path; port 47620 so both apps can run at once |
| iPadOS dark theme tokens (`#000`, `#1c1c1e`, `#0a84ff`, 10–16 px radii) | Same tokens, plus Resolve greys for grading surfaces | Visual consistency across the two apps |
| No backdrop blur (measured as expensive on the A9+'s Adreno 619) | Kept: "glass" is faked with translucent fills over a fixed background | Nothing scrolls behind the floating panels, so real blur would buy nothing |
| `spring.ts` (springs as CSS `linear()`) | Not needed yet | Transitions are plain CSS for now |
| Design Studio, theme variants | Not carried over | Out of scope for a first prototype |

## Tablet app (src/)

| Path | Role |
|---|---|
| `shared/grade.ts` | Grade model with Resolve's ranges/defaults, wheel ↔ puck maths (Rec.709 vectorscope layout, luma-preserving balance) |
| `shared/protocol.ts` | Wire protocol (tablet ↔ PC), and which controls reach Resolve (`ROUTED_*`) |
| `bridge/bridge.ts`, `bridge/companion.ts` | `Bridge` interface; WebSocket client with pairing, watchdog (2 s ping, dead at 7 s), 1-2-4 s back-off, retry on wake, hand-off to the shell; frame download with progress, 16-bit decode in a worker |
| `state/store.ts`, `state/frames.ts` | External store via `useSyncExternalStore`: the grade, undo/redo per clip (one step per gesture, safe with several fingers), unpushed work saved outside the page, the frame, push state, settings, haptics; frames.ts downloads a new frame and hands it to the renderer |
| `render/renderer.ts`, `render/png16.ts` | WebGL2: the CDL on the full-resolution frame (8-bit or half float), plus a small graded copy for the scopes; 16-bit PNG decoder |
| `components/Viewer.tsx` | The frame: fit, pinch / double-tap zoom, pan, Before, Get frame |
| `components/gesture.ts` | Pointer Events: relative drag, double-tap, long-press; per-control pointer capture, so two wheels can be dragged at once |
| `components/ColorWheel.tsx` | Wheel: relative puck drag, master jog strip, master arc, YRGB readouts, double-tap / reset / long-press entry |
| `components/ParamControl.tsx` | Scrub tile (Saturation) |
| `components/NumericPad.tsx` | Keypad sheet for exact values |
| `components/Chrome.tsx` | Top bar (route pill), target-node picker, toast; route icon/hint helpers |
| `components/settings/` | Settings dialog in Material 3 components (`@material/web`), M3 dark theme, dimmed + blurred scrim; its own lazy chunk, prefetched when idle |
| `components/OneTimeCode.tsx` | CodeDeck's pairing code field (Bencho, MIT) |
| `workspaces/Grade.tsx`, `Scopes.tsx` | The grading screen: viewer and two live scopes; wheels, Saturation, target node, Push |
| `preview/frame.ts` | PC-only tablet frame (served at `/preview/`, never built into `dist/`) |

## Decisions

1. **Web app first, no native code.** Same as CodeDeck; the tablet runs it in Chrome or a WebView.
2. **Relative wheel drags.** The puck moves with the finger's movement, not to the finger, at ~0.75 of
   finger speed (Precision: 20 %). A finger on a 224 px wheel hides the puck, and absolute positioning
   would jump on touch-down.
3. **One undo step per gesture**, counted across simultaneous gestures. Resets and typed values are one step each.
4. **Long-press = exact entry, double-tap = reset.** Matches the brief; mirrors Resolve's double-click reset.
5. **Only controls with a route to Resolve are shown.** HDR, Curves, Qualifiers, Windows and the other
   Primaries parameters were removed from the app (they were simulated); see the backlog.
6. **The companion is the source of truth for each clip's grade**, because Resolve's API cannot read it back.
7. **Preview frame is a separate page.** The tablet loads `/`; the frame loads `/?frame` in an iframe.
   Removing the frame is just opening `/` on the device.
8. **No state library, no CSS framework.** Runtime dependencies: react, react-dom, lucide-react, and
   `@material/web` (1.1.2, Settings only: the user asked for real Material 3 components; only the
   components used are imported, and they load with Settings, not with the app). The companion adds `ws`.
