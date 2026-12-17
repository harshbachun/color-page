# Color Page: handoff (17 Dec 2026)

Read this first, then `README.md` and `docs/`. Everything below was true at tag `v1.1.2`, the latest
release (17 Dec 2026). `main` = `origin/main`, nothing uncommitted (`Welcome.md` is Obsidian's
starter note, deliberately untracked).

## Right now (start here)

- **Nothing is running.** The companion is stopped; start it with `npm run companion` (port 47620).
  Then Resolve needs **Workspace › Scripts › Color Page Link** run again, and the tablet reconnects
  by itself (USB route is set up by the companion; otherwise Wi-Fi).
- `dist/` may be stale after a pull: run `npm install` (1.1.2 added `@material/web`) and `npm run build`
  before starting the companion, or the tablet gets the old web app.
- No open request. Things worth offering, none started: check the new Settings on the real tablet
  (blur smoothness), install the 1.1.2 APK (fixes the "1.0-beta" name), Offset calibration.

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
   (`ExportCurrentFrameAsStill`). "Get frame" on the tablet does the same without a gallery still.
   Scripts cannot add menu items, and the clip-thumbnail menu has no Grab Still, so the viewer menu is
   the trigger. (The user originally asked for "right-click a clip"; this is the closest real option.)
2. **Grade on the tablet only:** Lift/Gamma/Gain/Offset wheels + Saturation change the frame live on
   the tablet's GPU (WebGL2, ASC CDL), with two live scopes (parade/waveform/vector/histogram).
   Pinch/double-tap zoom, Before, Reset, Precision, per-clip undo. Nothing reaches Resolve yet.
3. **Push to Resolve:** writes the grade as `SetCDL` on the chosen node of the frame's clip (found by
   unique id, even if Resolve moved on). If Color Page already pushed to that clip, the node is set to
   identity for the next export and restored after, so the tablet never applies its grade twice.

Measured, not assumed: the export includes the grade; CDL maps to Primaries as slope→Gain,
power p→Gamma −0.2·log2(p), offset o→Lift o/2 and Gain += o, saturation k→50·k. Details in
`docs/RESOLVE_INTEGRATION.md`.

## Connection (since v1.1.1)

- Routes, in order: `adb reverse` 127.0.0.1:47620 (USB or wireless debugging), a typed address, the
  PC's remembered Wi-Fi addresses. One pairing (6-digit code, 2 min) covers all routes.
- `companion/adb.ts` watches `adb devices` every 2.5 s and sets up `adb reverse` by itself for any
  device with `local.dev.colorpage` installed, including after a replug. `npm run tablet` is only
  needed to install/open the app.
- On Wi-Fi the Android shell checks USB every 4 s and reloads onto it when `window.colorPageCanMove()`
  (store `canMove()`) says nothing unpushed would be lost.
- The status pill shows the route the companion reports in `auth.ok.route`: **PC · USB**,
  **PC · Wireless debugging**, **PC · Wi-Fi**, **PC · This computer** (the PC preview).
  Verified live: USB and This computer. Wi-Fi / wireless-debugging labels not yet seen live.

## Run and check

```powershell
npm install
npm run build            # tsc + vite build into dist/ (the companion serves it to the tablet)
npm test                 # vitest, 15 tests
npm run companion        # port 47620; prints the pairing code
npm run resolve:install  # copies the link script into Resolve's Scripts/Utility
```

- In Resolve, **Workspace › Scripts › Color Page Link** once per Resolve session (or after the
  companion changes `LINK_VERSION`). Driving Resolve's menu bar needs full-screen computer control;
  background clicks are refused. Viewer right-click › Grab Still works the same way.
- PC preview: `npm run dev` (port 5180, `/preview/` shows the app **inside the Tab A9+ frame**: always
  show previews that way). App area 1280×776 CSS px.
- Testing without disturbing the user's companion: `CP_PORT=47621 node companion/server.ts` plus the
  `color-page-test` launch config (Vite on 5181 proxying to 47621). The link script reads the port
  from `~/.color-page/link.json` when it starts and re-reads it on connection errors.
- Companion data: `%USERPROFILE%\.color-page` (devices.json, grades.json, settings.json, link.json,
  frames/). adb: `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`. Tablet serial R9TWA0L8XAX
  (model SM_X216B); address wireless-debugging devices by `-t <transport_id>`, their serials have spaces.

## Releasing

1. Bump `package.json` `version`, and in `android/build.ps1` the `$Name` and `--version-code`
   (now **6**, next is 7) / `--version-name`. Then `npm install --package-lock-only`.
2. `npm test`, `npm run build`, delete `android/build`, `npm run android:build`
   → `android/build/color-page-<version>.apk` (debug-signed, no Gradle).
3. Commit, push, `git tag -a v<version>`, push the tag, `gh release create v<version> <apk> --latest`
   with notes in the style of the earlier releases.

The user briefly asked for a new naming scheme ("v1.0-beta") and then released as **v1.1.1** instead:
keep plain semver unless told otherwise.

## Code map

| Path | What |
|---|---|
| `companion/server.ts` | HTTP + WebSocket server: pairing, auth, `/api/frame/<id>`, `/api/link` for the Resolve script, capture/push flow, PNG repack, routes |
| `companion/adb.ts` | adb watcher: automatic `adb reverse`, `adbRoutes()` for route labels |
| `resolve/Color Page Link.py` | Runs inside Resolve: reports state and Grab Stills, runs `capture` / `cdl` / `openPage` |
| `src/shared/protocol.ts` | Wire types; `PROTOCOL_VERSION = 5` (a mismatch makes the app reload) |
| `src/shared/cdl.ts` | grade → CDL (measured mapping) and `applyCdl`, shared by companion and shader |
| `src/bridge/` | `Bridge` interface and the WebSocket client (reconnect, route fallback, frame download) |
| `src/state/store.ts`, `frames.ts` | Store: grade, undo per clip, frame, push state, `canMove()`; frame loading |
| `src/render/renderer.ts` | WebGL2 CDL renderer + 480 px graded sample for scopes |
| `src/components/`, `src/workspaces/Grade.tsx`, `Scopes.tsx` | UI: top bar (route pill), viewer, wheels, scopes, Push |
| `src/components/settings/` | Settings, in real Material 3 components (`@material/web`) with an M3 dark theme from the app's accent; its own lazy chunk (~31 KB gzip, prefetched when idle). Its scrim is the app's only blur |
| `android/` | Java WebView shell, route candidates, token storage, USB move; `build.ps1` |
| `preview/`, `src/preview/` | The tablet-frame preview page |

## Standing rules from the user

- Don't modify CodeDeck. No fake Resolve integration, no simulated controls presented as connected,
  no invented API capabilities, no unnecessary dependencies.
- Make sensible engineering decisions without asking about every detail.
- **Build only; install on the tablet only when the user says so.** When the user is using the tablet,
  reach it in the background (wireless debugging / Wi-Fi) without taking over its screen.
- Commit and push only when asked. Test on the PC first.
- Previews always inside the tablet frame.

## v1.1.2: Material 3 Settings

- Settings rebuilt in Material 3 (`@material/web` 2.5.0, the user asked for real M3 components; only
  the used components are imported). Two-column M3 dialog that fits 1280×776 without scrolling;
  background dimmed to 62% with a 14 px blur. Checked in the tablet-frame preview. Not yet seen on the
  tablet (watch blur cost on its GPU when opening Settings). No Android shell change; the APK was
  rebuilt only to carry the version.

## Open issues and loose ends

- The tablet's installed APK says "1.0-beta" (version code 5, same shell as 1.1.1/1.1.2). Installing
  `color-page-1.1.2.apk` fixes the name; ask first. The web app (Settings) reaches it without a reinstall.
- The companion once exited by itself with code 4 and no message (16 Dec, after 21:29). Cause unknown;
  watch for it.
- Windows USB selective suspend is on; if the cable keeps dropping, offer to turn it off (system
  setting, ask first).
- A test still "1.3.1" is in the project's gallery; the user may delete it.
- Backlog (see `docs/BACKLOG.md`): panel-emulation research, nodes after Color Page's node, link
  autostart, Offset calibration, touch feel on the real tablet, 16-bit frames.

## No open request

v1.1.2 is released and everything is committed. Ask the user what to do next.
