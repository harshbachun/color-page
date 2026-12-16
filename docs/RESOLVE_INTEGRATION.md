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

The companion repacks the PNG (lossless, 6.2 MB → 2.4 MB for 1080p) and serves it to the paired tablet,
which grades it with the same CDL on its GPU. Because nothing can be read back, the companion stores what
it pushed per clip (`~/.color-page/grades.json`). A grade made in Resolve itself on the same node is not
seen, and is replaced by the next push. Which node is selected in Resolve is not in the API.

## Routes to real control, to evaluate next

1. **Control-panel protocol emulation.** Resolve drives hardware colour panels in real time: its own
   Micro/Mini/Advanced panels and Tangent panels (Element, Wave, Ripple) through Tangent Hub.
   `TangentPanelDaemon.exe` ships in the Resolve folder. If the tablet's PC bridge can present itself as a
   supported panel, it gets exactly what a Micro Panel has: relative wheel/ring/knob deltas and buttons,
   with Resolve's own mappings, undo and on-screen feedback. Open questions: whether Tangent publishes a
   developer SDK for the panel side or only for the application side, licensing, and whether the free
   edition supports the chosen panel family (to check on Blackmagic's current panel compatibility list). **Not yet researched in
   depth: the most promising route and the next research task.**
2. **Keyboard/mouse automation** of the Color page (shortcuts, scroll on fields). Works with the free edition,
   but it is fragile and needs Resolve focused. Last resort.
3. **Scripting API (CDL mode)**: implemented, as above. Real for Lift/Gamma/Gain/Saturation (+ Offset folded in), nothing else.
4. **Studio Workflow Integration plugin**: same API surface as scripting, so no gain for live controls.
   Only useful for UI inside Resolve.

## Consequence for the app

The tablet shows only the controls the link can carry (`ROUTED_WHEELS` / `ROUTED_PARAMS` in
`src/shared/protocol.ts`). Anything else would move on the tablet and do nothing in Resolve.
