# Color Page

A touchscreen companion for **DaVinci Resolve's Color page**: a Galaxy Tab A9+ becomes a set of colour
wheels for Resolve, with an iPadOS-style dark interface designed for fingers first. The Windows PC runs
Resolve and a small companion server; the tablet app talks to it over USB/wireless debugging or Wi-Fi.

Sister project of [CodeDeck](https://github.com/harshbachun/codedeck-vscode) (same tablet, same stack).

## What it does

| | |
|---|---|
| **Lift, Gamma, Gain, Offset** wheels + **Saturation** | Written to Resolve as an ASC CDL on one node of the current clip. Lift, Gamma, Gain and Saturation show in Resolve with the tablet's numbers; Offset arrives folded into Lift and Gain |
| Target node | Pick the node Color Page writes to (same number on every clip). Resolve's API cannot add nodes, so keep one for Color Page; the tablet shows whether the node is empty |
| Per-clip memory | Resolve's API cannot read a grade back, so the companion remembers what Color Page wrote to each clip and loads it when the clip comes up in Resolve |
| Bypass | Switches the target node off and on in Resolve |
| Image & Scopes | Resolve's thumbnail of the current clip (Color page only), with parade, waveform, vectorscope and histogram drawn from it |
| Status | Project, clip (index/count, name), page, node; open the Color page from the tablet |
| Undo / Redo / Reset | On the tablet, per clip; each step is written to Resolve |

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

It installs the APK, runs `adb reverse tcp:47620 tcp:47620` and opens the app. Later, `npm run tablet`
(without `-Install`) only links and opens it. Without adb, type `http://<pc-ip>:47620/` on the app's
waiting page.

## Use

```powershell
npm run companion
```

1. Start the companion. It prints a 6-digit pairing code (a new one every 2 minutes).
2. In Resolve: **Workspace › Scripts › Color Page Link** (once per Resolve session).
3. On the tablet, type the code once. The tablet stays paired.
4. Pick the node to write to (bottom right of Primaries, or Settings), and grade.

The companion keeps its data in `%USERPROFILE%\.color-page` (paired tablets, per-clip grades, the link key).

## Develop

```powershell
npm run dev
```

The PC preview (`http://localhost:5180/`) shows the app inside a Galaxy Tab A9+ frame and talks to the
running companion through Vite's proxy; it pairs with a real code like the tablet. `?bare` opens the app
without the frame. `npm test`, `npm run typecheck`, `npm run icons` (re-renders the icon set; needs Python
with PyMuPDF).

## Docs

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
