# Color Page

A touchscreen companion for **DaVinci Resolve's Color page**: a Galaxy Tab A9+ becomes a grading surface
for Resolve: frames from Resolve, graded on the tablet, pushed back, with an iPadOS-style dark interface designed for fingers first. The Windows PC runs
Resolve and a small companion server; the tablet app talks to it over USB/wireless debugging or Wi-Fi.

Sister project of [CodeDeck](https://github.com/harshbachun/codedeck-vscode) (same tablet, same stack).

## What it does

1. **Send a frame from Resolve.** On the Color page, right-click the viewer › **Grab Still** (Resolve's
   own menu item: scripts cannot add menu items). The frame under the playhead reaches the tablet at
   full resolution (a 1080p frame in about a second). "Get frame" on the tablet does the same without
   adding a still to the gallery.
2. **Grade it on the tablet.** Lift, Gamma, Gain, Offset and Saturation change the frame live, on the
   tablet's GPU, with live parade, waveform, vectorscope and histogram beside it. Pinch or double-tap to
   zoom; Before shows the frame without the tablet's grade. Nothing changes in Resolve yet.
3. **Push to Resolve.** The grade is written to the frame's clip (even if Resolve has moved to another
   clip since) as an ASC CDL on the node you picked. Resolve then shows the tablet's numbers in that
   node's Lift, Gamma, Gain and Saturation; Offset arrives folded into Lift and Gain.

| | |
|---|---|
| Target node | Same number on every clip. Resolve's API cannot add nodes, so keep one for Color Page, ideally the last: the tablet previews the grade on top of the frame |
| Per-clip memory | Each clip keeps its grade and undo history on the tablet. The companion remembers what was pushed to each clip (Resolve cannot read a grade back) and a new frame of that clip starts from it |
| No double grade | When a frame is sent from a clip Color Page already pushed to, its node is set to neutral for the export and restored right after, so the tablet does not apply its grade twice |
| Status | Project, the clip in Resolve, page, node; open the Color page from the tablet |

Not available, because Resolve's scripting API has no route for them: Contrast, Pivot, Temp/Tint and the
other Primaries parameters, HDR wheels, curves, qualifiers, windows, and Resolve's own viewer and scopes.
See [docs/RESOLVE_INTEGRATION.md](docs/RESOLVE_INTEGRATION.md).

## Set up (once)

Needs Node 24, DaVinci Resolve 21 with Python 3 installed, and the Android SDK platform-tools and build-tools
(as for CodeDeck).

```powershell
npm install
```

```powershell
npm run build
```

```powershell
npm run android:build
```

```powershell
npm run resolve:install
```

`npm run build` builds the tablet app into `dist/` (the companion serves it), `npm run android:build`
builds `android/build/color-page-<version>.apk`, and `npm run resolve:install` puts the link script into
Resolve's **Workspace › Scripts** menu.

## Install on the tablet

With the tablet on USB or wireless debugging:

```powershell
npm run tablet -- -Install
```

It installs the APK, runs `adb reverse tcp:47620 tcp:47620` and opens the app. You don't need to run
it again for USB: while the companion runs, it sets up `adb reverse` by itself whenever a tablet with
Color Page appears on adb (plugged in by USB, replugged, or on wireless debugging). That needs adb (the
Android SDK's platform-tools, or adb on the PATH) and USB debugging allowed on the tablet for this PC.

The app reaches the PC by whichever route answers, in this order: adb (USB or wireless debugging), an
address typed on the waiting page, then the PC's Wi-Fi addresses, which it learns the first time it
connects. So once it has connected once, it also works over plain Wi-Fi (same network as the PC, no
adb). If a route dies mid-grade, the app notices within about 15 s and switches to one that works. On
Wi-Fi it moves to USB as soon as USB answers, but only when nothing unpushed would be lost (the move
reloads the app). One pairing covers every route.

## Use

```powershell
npm run companion
```

1. Start the companion. It prints a 6-digit pairing code (a new one every 2 minutes).
2. In Resolve: **Workspace › Scripts › Color Page Link** (once per Resolve session).
3. On the tablet, type the code once. The tablet stays paired.
4. On Resolve's Color page, right-click the viewer › **Grab Still**. Grade on the tablet, then
   **Push to Resolve**.

Pick the node to write to beside the Push button (or in Settings). Keyboard in the PC preview: Ctrl+Z /
Ctrl+Y, B (Before), P (Precision), Ctrl+Enter (push).

The companion keeps its data in `%USERPROFILE%\.color-page` (paired tablets, the grades pushed per clip, the link key, the last frames sent).

## Develop

```powershell
npm run dev
```

The PC preview (`http://localhost:5180/`) shows the app inside a Galaxy Tab A9+ frame and talks to the
running companion through Vite's proxy; it pairs with a real code like the tablet. `?bare` opens the app
without the frame. `npm test`, `npm run typecheck`, `npm run icons` (re-renders the icon set; needs Python
with PyMuPDF).

## Docs

- [Handoff: current state, how to run and release, open issues](HANDOFF.md)
- [Architecture and decisions](docs/ARCHITECTURE.md)
- [Resolve integration research](docs/RESOLVE_INTEGRATION.md)
- [Backlog](docs/BACKLOG.md)

## Icon

`assets/icon/` and `public/icons/` hold a vector redraw of the Color page button from Resolve 21's page
bar (a grey centre dot in a ring of eight hue dots), measured from a screen capture. That glyph is
Blackmagic Design's artwork and DaVinci Resolve is their trademark: fine for a personal tool, but replace
it with an original mark before distributing the app. This project is not affiliated with Blackmagic Design.

## Licence

Not chosen yet.
