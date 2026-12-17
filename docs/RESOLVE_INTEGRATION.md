# DaVinci Resolve integration: what is actually possible

Research notes, 2026-12-16. Sources: the developer docs installed with **DaVinci Resolve 21** on this PC
(`%PROGRAMDATA%\Blackmagic Design\DaVinci Resolve\Support\Developer\Scripting\README.txt`, last updated
8 May 2026, and `...\Workflow Integrations\README.txt`), plus web searches, plus tests run against
DaVinci Resolve 21.0.0.48 (free) on this PC (section "Measured").

## The installed Resolve is the free edition

The window title is "DaVinci Resolve 21", not "DaVinci Resolve Studio 21". This matters:

- **Workflow Integration plugins** (Electron apps inside Resolve) are a **Studio** feature, per their README.
- **Scripting**: the README introduces it as the API "for DaVinci Resolve Studio". Measured on v21 free:
  - **External scripting does not work**: `DaVinciResolveScript.scriptapp("Resolve")` from a separate
    Python process returns `None` (Resolve running, project open).
  - **Scripts that Resolve runs itself work**, with the full API: a Python 3 or Lua script placed in
    `%APPDATA%\Blackmagic Design\DaVinci Resolve\Support\Fusion\Scripts\Utility` appears under
    Workspace > Scripts and gets a `resolve` global. Python there has the normal standard library,
    including sockets (`urllib` to `127.0.0.1` works). A long-running script does not block Resolve's UI.

## What the scripting API can do for a colour surface

From the v21 README (`Timeline`, `TimelineItem`, `Graph`, `ColorGroup`, `Resolve`):

| Need | API | Notes |
|---|---|---|
| Know Resolve is on the Color page | `Resolve.GetCurrentPage()` returns `"color"` | Polling only, no events |
| Switch page | `Resolve.OpenPage("color")` | |
| Current project / timeline | `ProjectManager.GetCurrentProject()`, `Project.GetCurrentTimeline()` | Polling |
| Current clip | `Timeline.GetCurrentVideoItem()` | Polling |
| Clip thumbnail | `Timeline.GetCurrentClipThumbnailImage()` | 8-bit RGB, base64; Color page only. Not a live viewer feed |
| Node count / enable a node | `TimelineItem.GetNodeGraph()`, `Graph.GetNumNodes()`, `Graph.SetNodeEnabled(i, on)` | |
| Apply a LUT to a node | `Graph.SetLUT(nodeIndex, path)` | LUT must already be known to Resolve (`RefreshLUTList()`) |
| **Set CDL on a node** | `TimelineItem.SetCDL({NodeIndex, Slope, Offset, Power, Saturation})` | **Write-only. There is no GetCDL.** 1-based node index since 16.2 |
| Apply a saved grade | `Graph.ApplyGradeFromDRX(path, gradeMode)` | Whole stills only |
| Reset grades | `Graph.ResetAllGrades()` | Resets the whole graph |
| Colour groups | `GetColorGroupsList`, `AddColorGroup`, `AssignToColorGroup`... | Pre/post-clip node graphs |
| Stills | `Timeline.GrabStill()` | |

## What it cannot do (the important part)

- **No read or write of the Primaries controls**: Lift/Gamma/Gain/Offset wheels, Temp, Tint, Contrast,
  Pivot, Mid/Detail, Color Boost, Shadows, Highlights, Saturation, Hue, Lum Mix. Not one of them appears in
  the README.
- **No HDR wheels, curves, qualifiers, power windows, tracking, or Primaries bars.**
- **No reading of the current grade.** SetCDL is write-only, so the tablet can never show what Resolve has.
- **No change events.** Everything is polling. A colourist editing in Resolve itself would not be seen.
- **No undo/redo calls**, and no way to group API changes into one Resolve undo step.
- **No viewer or scope data** beyond the single clip thumbnail.

So the scripting API is a **batch / pipeline** API. It cannot run a real-time control surface. A
CDL-only mode (Slope ≈ gain, Offset ≈ offset, Power ≈ gamma, plus Saturation) could be built on SetCDL,
but it would write CDL values on a node, not move Resolve's own wheels, would not be readable back, and its
latency per call is unknown until measured.

## Measured: SetCDL drives the Primaries readouts

`TimelineItem.SetCDL` works on the free edition, and Resolve shows the CDL in that node's Primaries.
Sent through the companion to node 2 of a clip, then read off Resolve's wheels:

| CDL sent | Resolve showed |
|---|---|
| Slope R 1.5 | Gain R 1.50 |
| Power 0.7071 / 1.4142 / 0.8706 | Gamma 0.10 / −0.10 / 0.04, i.e. Gamma = −0.2·log2(Power) |
| Offset B 0.1 (slope 1) | Lift B 0.05, Gain B 1.11: a CDL offset lands in Lift (÷2) and Gain (+offset) |
| Saturation 1.5 / 1.2 | Saturation 75 / 60, i.e. 50·sat |
| Lift R 0.05, Lift B −0.03, Gamma B 0.10, Gain G 1.20, Sat 60 (via `companion/cdl.ts`) | exactly those numbers |

So **Lift, Gamma, Gain (per channel) and Saturation** can be written so that Resolve shows the tablet's
numbers. The **Offset wheel** cannot be reached (a CDL offset becomes Lift/Gain); the tablet's Offset is
folded into the CDL offset with an unverified scale. Master (Y) values are applied to R, G and B, which is
close to but not the same as Resolve's luma-only Y. SetCDL **replaces** those values on the node, and
nothing can read them back. Latency: the link script polls every 120 ms, so a drag updates Resolve about
8 times a second.

## Measured: full-resolution frames (Resolve 21.0.0.48, free)

- `Project.ExportCurrentFrameAsStill(path)` writes the frame under the playhead at timeline resolution
  (1920×1080 PNG, 8-bit RGB, uncompressed, ~60 ms) and **includes the grade**: saturation 0 on a node
  came out grey. `Timeline.GrabStill()`, `GalleryStillAlbum.GetStills()`, `ExportStills()` and
  `DeleteStills()` work too; `GetLabel()` returns an empty string.
- `GetCurrentClipThumbnailImage()` also includes the grade (it changed with a CDL).
- Scripts cannot add items to Resolve's menus. The viewer's right-click menu has **Grab Still**; the clip
  thumbnails' right-click menu does not.

### Formats and bit depth (measured 17 Dec 2026, Resolve 21.0.0.48 free, 1920×1080 timeline)

`ExportCurrentFrameAsStill` picks the format from the file extension:

| Extension | Result | Bits per channel |
|---|---|---|
| `.dpx` | written, 8.3 MB, 16 ms | **10** (RGB, filled method A, big-endian, data at 8192) |
| `.cin` | written, 8.3 MB | 10 |
| `.tif` | written, 6.2 MB, uncompressed | 8 |
| `.png` / `.ppm` / `.bmp` | written | 8 |
| `.jpg` | written, lossy | 8 |
| `.exr`, `.tiff` | refused (returns False) | |

The DPX matches the 8-bit export within rounding (mean 0.29, max 0.75 of an 8-bit step over the frame;
1009 distinct 10-bit codes), same orientation and full range. Color Page therefore exports **DPX** (PNG
as fallback) and serves it to the tablet as a 16-bit PNG; the tablet grades it in half float.

### Starting the link with Resolve (researched 17 Dec 2026): not possible on the free edition

The scripting README (`%PROGRAMDATA%\Blackmagic Design\DaVinci Resolve\Support\Developer\Scripting\README.txt`)
says Resolve scans the Scripts subfolders (Utility, Comp, Tool, Edit, Color, Deliver) **at startup to list
them** in Workspace › Scripts; nothing is run. There is no startup folder, external scripting
(`scriptapp("Resolve")` from another process) is Studio-only, and the only documented flag is `-nogui`.
Fusion's comp events (OnOpen and so on) only fire on the Fusion page. So the link is started once per
Resolve session from the menu. What 1.1.3 does instead: after a Color Page update a running link loads
the newer copy by itself (`{stop, want}` → `exec` of the installed file), so updates need no click.

## How this repo reaches Resolve (implemented)

`resolve/Color Page Link.py` (installed with `npm run resolve:install`, started from Workspace > Scripts)
polls the companion on `127.0.0.1:47620/api/link` with a per-install key from `~/.color-page/link.json`. It
reports page, product, project, timeline, clip (unique id, name, index/count, timecode), each node's
label and `GetToolsInNode` list, and a count of Grab Stills (the gallery's current album growing, checked
every 0.3 s). It runs the companion's commands:

- **capture**: `ExportCurrentFrameAsStill` into `~/.color-page/frames`, when a Grab Still is seen or the
  tablet asks. If Color Page pushed a grade to that clip, the node gets an identity CDL for the export
  and the pushed CDL back right after (verified: the export is identical to one of the ungraded clip);
- **cdl**: `SetCDL` on the target node of the frame's clip, found by its unique id on the current
  timeline, when the tablet pushes;
- `OpenPage("color")`.

The companion turns the DPX into a 16-bit PNG (1080p: ~6 MB; an 8-bit PNG is repacked losslessly,
6.2 MB → 2.4 MB) and serves it to the paired tablet,
which grades it with the same CDL on its GPU. Because nothing can be read back, the companion stores what
it pushed per clip (`~/.color-page/grades.json`). A grade made in Resolve itself on the same node is not
seen, and is replaced by the next push. Which node is selected in Resolve is not in the API.

## Routes to real control, to evaluate next

1. **Control-panel emulation through Tangent Hub (researched 17 Dec 2026; the next thing to build).**
   - Verified in this PC's Resolve 21 free install: `DaVinciPanelDaemon.exe` is a Tangent Hub client
     (classes `TangentHubConnection`, `TangentHubInitiateCommand`, `TangentHubUnmanagedButtonDown/Up`,
     `TangentHubUnmanagedEncoderChangeCommand`, `TangentHubUnmanagedDisplayWrite`): Resolve takes raw
     panel knob/button events from Hub and maps them itself. (`TangentPanelDaemon.exe` is an older Wave
     translator; `DaVinciPanelDaemon -t PROX` is an undocumented remote/proxy panel type, port 20321.)
   - Tangent's Hub protocol (TIPC, TCP 127.0.0.1:64246, 4-byte big-endian length prefix) has
     `shamUnmanagedButtonDown` 0xAD, `shamUnmanagedButtonUp` 0xAE, `shamUnmanagedEncoderChange` 0xAF
     (`<appNameLen><appName><panelID><controlID>[float]`), which let one Hub app send panel events to
     another. CommandPost uses exactly these to emulate a Tangent **Element** panel for Resolve
     (https://github.com/CommandPost/CommandPost/blob/develop/src/plugins/resolve/tangent/emulation.lua,
     `src/extensions/hs/tangent.lua`): panel ids 0x000c0001 (trackerballs), 0x000d0001 (MF),
     0x000e0001 (knobs), 0x000f0001 (buttons), Resolve modes from 0x03000001.
   - Element's knob pages include Contrast and Pivot; Resolve's Tangent modes cover Curves and HSL.
     Temp/Tint and HDR on Element in Resolve 21 are unverified.
   - Needed before building: **Tangent Hub installed** on the PC (free, https://www.tangentwave.co.uk/developer-support/;
     ask the user), and a check that Resolve 21 *free* connects to it (Hub log, or `netstat` on 64246).
     Tangent's Android app element-Vs (free sample) drives Resolve through Hub with no code: a quick
     proof on the tablet. Not confirmed: that the Windows Hub honours the 0xAD-0xAF messages (CommandPost
     is macOS-only).
2. **Keyboard/mouse automation** of the Color page (shortcuts, scroll on fields). Works with the free edition,
   but it is fragile and needs Resolve focused. Last resort.
3. **Scripting API (CDL mode)**: implemented, as above. Real for Lift/Gamma/Gain/Saturation (+ Offset folded in), nothing else.
4. **Studio Workflow Integration plugin**: same API surface as scripting, so no gain for live controls.
   Only useful for UI inside Resolve.

## Consequence for the app

The tablet shows only the controls the link can carry (`ROUTED_WHEELS` / `ROUTED_PARAMS` in
`src/shared/protocol.ts`). Anything else would move on the tablet and do nothing in Resolve.
