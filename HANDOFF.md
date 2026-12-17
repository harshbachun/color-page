# Color Page: handoff (17 Dec 2026)

Read this first, then `README.md` and `docs/`. Everything below was true at tag `v1.1.3`, the latest
release (17 Dec 2026). `main` = `origin/main`, nothing uncommitted (`Welcome.md` is Obsidian's
starter note, deliberately untracked).

## Right now (start here)

- **The real tablet does not have 1.1.3 yet** (the user said not to install while it was away). It has
  the "1.0-beta" shell (version code 5). The web app updates by itself; the 1.1.3 **shell** (Wi-Fi
  discovery, staying on screen while it looks for a route, keeping unpushed grades) needs
  `color-page-1.1.3.apk` installed: ask first.
- 1.1.3 was tested on a **virtual Tab A9+** (Android emulator, AVD `ColorPage_TabA9plus`, 1920×1200
  @ 240 dpi = the tablet's 1280×800 dp, landscape) against the real Resolve 21 free on this PC. To run it:
  `%LOCALAPPDATA%\Android\Sdk\emulator\emulator.exe -avd ColorPage_TabA9plus`, then the companion
  with `CP_ADB_SERIAL=emulator-5554` so the real tablet (often on wireless debugging) is not touched.
- Start the companion with `npm run companion` (port 47620; it now restarts itself after a crash).
  Resolve needs **Workspace › Scripts › Color Page Link** once per Resolve session; after a Color Page
  update a running link (1.1.3 on) loads the new copy by itself.
- After a pull: `npm install` and `npm run build`, or the tablet gets the old web app.

## What it is

A touch grading surface for **DaVinci Resolve's Color page** on a Samsung Galaxy Tab A9+ (landscape),
with a Windows 11 PC running Resolve 21 (free edition, 21.0.0.48) and a small Node companion.
Sister project of CodeDeck (`../VS Code Tablet Companion`, https://github.com/harshbachun/codedeck-vscode):
same tablet, same stack, its patterns were reused. **Never modify the CodeDeck project.**

- Repo: https://github.com/harshbachun/color-page (branch `main`)
- This folder is both the git repo and an Obsidian vault (`.obsidian/` is git-ignored).

## The workflow (what the user asked for, and what is built)

1. **Send a frame:** in Resolve's Color page, right-click the **viewer** › **Grab Still**. The link
   script sees the gallery album grow and exports the frame under the playhead at full resolution
   (`ExportCurrentFrameAsStill`, **DPX: 10-bit**). "Get frame" on the tablet does the same without a
   gallery still. Scripts cannot add menu items, and the clip-thumbnail menu has no Grab Still, so the
   viewer menu is the trigger.
2. **Grade on the tablet only:** Lift/Gamma/Gain/Offset wheels + Saturation change the frame live on
   the tablet's GPU (WebGL2, ASC CDL, half-float texture for 10-bit frames), with two live scopes.
   Pinch/double-tap zoom, Before, Reset, Precision, per-clip undo. Nothing reaches Resolve yet.
3. **Push to Resolve:** writes the grade as `SetCDL` on the chosen node of the frame's clip (found by
   unique id). If Color Page already pushed to that clip, the node is set to identity for the next
   export and restored after, so the tablet never applies its grade twice.

Measured, not assumed: the export includes the grade; CDL maps to Primaries as slope→Gain,
power p→Gamma −0.2·log2(p), offset o→Lift o/2 and Gain += o, saturation k→50·k. Details in
`docs/RESOLVE_INTEGRATION.md`.

## Frames: 10-bit (v1.1.3)

Measured on Resolve 21.0.0.48 free, 17 Dec 2026, `ExportCurrentFrameAsStill` by extension:
**DPX 10-bit RGB** (filled method A, big-endian, ~16 ms for HD), CIN 10-bit, **TIFF / PNG / PPM / BMP
8-bit**, JPG lossy, EXR refused. DPX values match the 8-bit export within rounding (mean 0.29, max 0.75
of an 8-bit step), same orientation and full range. So: the link exports DPX (PNG as fallback), the
companion (`companion/frame.ts`) reads DPX/TIFF/PNG by hand and serves a **16-bit PNG** when the source
had more than 8 bits; `FrameInfo.bitDepth` is what Resolve really wrote (the viewer shows "10-bit").
The tablet decodes 16-bit PNGs in a worker (`src/render/png16.ts`) into RGB16F half floats; the
scopes get a box-filtered 480 px copy. An HD 10-bit frame is ~6 MB on the wire (8-bit was ~2.4 MB).

## Connection (rebuilt in v1.1.3)

- Routes: `adb reverse` 127.0.0.1:47620 (USB, wireless debugging, or the emulator), a typed address,
  **Wi-Fi discovery** (UDP broadcast `color-page?` to port 47620, answered by `companion/discovery.ts`),
  remembered Wi-Fi addresses. The shell probes them **all at once** (~2 s per round, was ~1.2 s each).
- When the app loses the PC it **stays on screen** and keeps retrying (back-off 1-2-4 s, ping 2 s, dead
  after 7 s; server heartbeat 5 s). The shell searches behind it: same route back → nudges the app
  (`colorPageReconnect`); another route → moves there when `colorPageCanMove()` (no drag/push/download).
- **Unpushed grades survive any reload**: saved (debounced, plus on hide) through the shell
  (`getWork/setWork`, route-independent) or localStorage in a browser; restored with their clip's frame
  and a toast. (Before 1.1.3 every route drop reloaded the app and lost unpushed work.)
- Waking the tablet / `online` / `onResume` retries at once. Wi-Fi → USB move still runs every 4 s.
- The companion runs under `companion/run.ts` (restarts it after a crash; gives up after 5 in a
  minute or on exit 78 = could not start), logs to `~/.color-page/companion.log` including uncaught
  exceptions, and keeps the last 3 frames across restarts (`frames/index.json`), so Push still works.
- Route labels: **PC · USB / Wireless debugging / Emulator / Wi-Fi / This computer**.
- Verified on the virtual tablet: pairing, emulator route, companion killed → back in ~5 s with frame
  and grade kept, 1 min outage → reconnect without reload, adb route removed → moved to Wi-Fi with the
  unpushed grade restored, adb back → moved back. **Not verifiable in the emulator**: UDP discovery on a
  real Wi-Fi (its NAT does not carry LAN broadcast; the responder itself answered); check on the tablet.

## Resolve link

- The link script (`LINK_VERSION = 6`) polls `/api/link`. When the companion wants a newer version it
  replies `{stop, want}`; a 1.1.3+ link then `exec`s the installed copy, which the companion keeps
  current in `%APPDATA%\...\Fusion\Scripts\Utility` (only if it was installed once). Verified live:
  v5 → v6 with no click in Resolve.
- **Starting with Resolve is not possible on the free edition** (researched 17 Dec): Resolve only lists
  scripts at startup, there is no startup-script folder, external scripting is Studio-only, no CLI
  flag runs a menu script. So: one menu click per Resolve session.

## Panel emulation research (17 Dec, not built)

The way to Contrast, Pivot, Temp/Tint, curves: Resolve's `DaVinciPanelDaemon.exe` is a **Tangent Hub**
client (strings: `TangentHubUnmanagedEncoderChangeCommand`...). Tangent's Hub protocol (TIPC, TCP
127.0.0.1:64246) has `shamUnmanagedButtonDown/Up/EncoderChange` (0xAD-0xAF) that let one app send
Element-panel events to another; CommandPost ships exactly this for Resolve
(`plugins/resolve/tangent/emulation.lua`). The companion could do the same: connect to Hub, send
encoder deltas for Element panel ids (0x000e0001 knobs, 0x000c0001 trackerballs) to "DaVinci Resolve".
Needs **Tangent Hub installed** (ask the user) and a check that Resolve 21 *free* talks to Hub at all;
Tangent's own Android app element-Vs (free sample) is a zero-code way to check that. Details and
sources in `docs/RESOLVE_INTEGRATION.md`.

## Run and check

```powershell
npm install
npm run build            # tsc + vite build into dist/ (the companion serves it to the tablet)
npm test                 # vitest, 31 tests
npm run companion        # port 47620; prints the pairing code; restarts itself after a crash
npm run resolve:install  # copies the link script into Resolve's Scripts/Utility (once)
```

- PC preview: `npm run dev` (port 5180, `/preview/` shows the app **inside the Tab A9+ frame**: always
  show previews that way). App area 1280×776 CSS px.
- Env for testing: `CP_PORT` (another port; link.json follows it), `CP_ADB_SERIAL` (adb watcher only
  for that serial, e.g. `emulator-5554`).
- Driving Resolve's menu bar needs full-screen computer control. Resolve lists Scripts only at startup;
  a one-off script can be run from Workspace › Console (Py3) with `exec(open(path).read())`.
- Companion data: `%USERPROFILE%\.color-page` (devices.json, grades.json, settings.json, link.json,
  companion.log, frames/). adb: `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`. Tablet serial
  R9TWA0L8XAX (model SM_X216B); address wireless-debugging devices by `-t <transport_id>`.

## Releasing

1. Bump `package.json` `version`, and in `android/build.ps1` the `$Name` and `--version-code`
   (now **7**, next is 8) / `--version-name`. Then `npm install --package-lock-only`.
2. `npm test`, `npm run build`, `npm run android:build` → `android/build/color-page-<version>.apk`
   (debug-signed, no Gradle).
3. Commit, push, `git tag -a v<version>`, push the tag, `gh release create v<version> <apk> --latest`.

Keep plain semver unless told otherwise.

## Code map

| Path | What |
|---|---|
| `companion/run.ts` | `npm run companion`: runs server.ts, restarts it after a crash |
| `companion/server.ts` | HTTP + WebSocket server: pairing, auth, `/api/frame/<id>`, `/api/link`, capture/push flow, routes, keeps the link script current |
| `companion/frame.ts` | DPX / TIFF / PNG reader, 8/16-bit PNG writer (`prepareFrame`) |
| `companion/discovery.ts` | UDP responder for Wi-Fi discovery |
| `companion/adb.ts` | adb watcher: automatic `adb reverse`, `adbRoutes()` (usb / wireless / emulator) |
| `resolve/Color Page Link.py` | Runs inside Resolve: state, Grab Stills, `capture` (DPX) / `cdl` / `openPage`, self-reload |
| `src/shared/protocol.ts` | Wire types; `PROTOCOL_VERSION = 6` (a mismatch makes the app reload) |
| `src/shared/cdl.ts` | grade → CDL (measured mapping), shared by companion and shader |
| `src/bridge/` | `Bridge` and the WebSocket client (watchdog, reconnect, shell hand-off, frame download + 16-bit decode worker) |
| `src/state/store.ts`, `frames.ts` | Store: grade, undo per clip, saved unpushed work, `canMove()`; frame loading |
| `src/render/renderer.ts`, `png16.ts` | WebGL2 CDL renderer (RGBA8 or RGB16F) + scopes sample; 16-bit PNG decoder |
| `src/components/`, `src/workspaces/` | UI: top bar (route pill), viewer (shows bit depth), wheels, scopes, Push |
| `src/components/settings/` | Settings in Material 3 (`@material/web`), lazy chunk |
| `android/` | Java WebView shell: parallel route probes, UDP discovery, background search, token + work storage; `build.ps1` |
| `preview/`, `src/preview/` | The tablet-frame preview page |

## Standing rules from the user

- Don't modify CodeDeck. No fake Resolve integration, no simulated controls presented as connected,
  no invented API capabilities, no unnecessary dependencies.
- Make sensible engineering decisions without asking about every detail.
- **Build only; install on the tablet only when the user says so.** When the user is using the tablet,
  reach it in the background (wireless debugging / Wi-Fi) without taking over its screen.
- Commit and push only when asked. Test on the PC first (the emulator counts).
- Previews always inside the tablet frame.

## Open issues and loose ends

- Install 1.1.3 on the real tablet (ask), then check there: Wi-Fi discovery on the real network,
  Settings blur cost, 10-bit frame download time over Wi-Fi (~6 MB HD, ~25 MB UHD).
- v1.1.2 had lost the pairing-screen, code-field and toast styles (removed with the old Settings
  styles); restored in 1.1.3.
- The companion's exit code 4 (16 Dec): cause still unknown; now logged to companion.log and the
  companion restarts itself.
- Windows USB selective suspend is on; if the cable keeps dropping, offer to turn it off (ask first).
- A test still "1.3.1" is in the project's gallery; the user may delete it.
- Backlog (`docs/BACKLOG.md`): Tangent Hub panel emulation (next), nodes after Color Page's node,
  Offset calibration, touch feel on the real tablet.
