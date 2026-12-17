# Color Page Link: connects DaVinci Resolve to the Color Page companion on this PC.
#
# Run it from Resolve: Workspace > Scripts > Color Page Link (install it with `npm run resolve:install`).
# Why a script inside Resolve: on the free edition, Resolve's scripting API is only available to scripts
# that Resolve itself runs; an outside process gets nothing from scriptapp("Resolve").
#
# It polls the companion on 127.0.0.1 several times a second: it sends what Resolve reports (page,
# project, timeline, clip, nodes, and how many stills the gallery's current album holds, so the
# companion sees a Grab Still) and runs the commands it gets back: open the Color page, export the
# current frame at full resolution for the tablet, set a CDL on a node of a clip. Only Resolve's
# documented scripting API and Python's standard library are used. It stops when Resolve quits. When
# the companion is updated and wants a newer link, this loads the newer copy the companion installed
# in Resolve's Scripts folder and carries on, so an update does not need a click in Resolve. Resolve
# runs nothing at startup (the free edition has no startup-script hook), so it is started once per
# Resolve session from the menu.
import json
import os
import time
import urllib.error
import urllib.request

LINK_VERSION = 6
CFG = os.path.join(os.path.expanduser("~"), ".color-page", "link.json")
FRAMES = os.path.join(os.path.expanduser("~"), ".color-page", "frames")
FAST, SLOW = 0.1, 1.0  # seconds between polls while linked / while the companion is away
GONE_AFTER = 5.0  # seconds without an answer from Resolve before this script decides Resolve has quit
STILLS_EVERY = 0.3  # seconds between gallery checks
IDENTITY = {"Slope": "1 1 1", "Offset": "0 0 0", "Power": "1 1 1", "Saturation": "1"}


def installed_copy():
    """Where the companion installs this script (Workspace > Scripts > Color Page Link)."""
    return os.path.join(os.environ.get("APPDATA", ""), "Blackmagic Design", "DaVinci Resolve", "Support",
                        "Fusion", "Scripts", "Utility", "Color Page Link.py")


def load_cfg():
    with open(CFG, "r", encoding="utf-8") as f:
        c = json.load(f)
    return "http://127.0.0.1:%d/api/link" % int(c["port"]), c["key"]


def resolve_app():
    try:
        return resolve  # noqa: F821 (Resolve defines it for scripts it runs)
    except NameError:
        import DaVinciResolveScript as dvr  # when run from Resolve's console instead
        return dvr.scriptapp("Resolve")


def current(r):
    project = r.GetProjectManager().GetCurrentProject()
    tl = project.GetCurrentTimeline() if project else None
    item = tl.GetCurrentVideoItem() if tl else None
    return project, tl, item


def video_items(tl):
    for track in range(1, (tl.GetTrackCount("video") or 0) + 1):
        for it in tl.GetItemListInTrack("video", track) or []:
            yield it


def clip_info(tl, item):
    index, count = 0, 0
    for it in video_items(tl):
        count += 1
        if it.GetUniqueId() == item.GetUniqueId():
            index = count
    return {"id": "%s/%s" % (tl.GetUniqueId(), item.GetUniqueId()), "name": item.GetName(), "index": index, "count": count}


def find_item(r, clip_id):
    """The timeline item with this id, in the current timeline (any clip, not only the current one)."""
    _, tl, _ = current(r)
    if not tl:
        return None, "No timeline is open in Resolve"
    tl_id, _, item_id = clip_id.partition("/")
    if tl.GetUniqueId() != tl_id:
        return None, "The frame's timeline is not open in Resolve"
    for it in video_items(tl):
        if it.GetUniqueId() == item_id:
            return it, None
    return None, "The frame's clip is no longer on the timeline"


def cdl(node, values):
    d = dict(values)
    d["NodeIndex"] = str(node)
    return d


class Reader:
    """Reads Resolve's state; the heavy parts (clip index, nodes) only when the clip changes or every 2 s."""

    def __init__(self, r):
        self.r = r
        self.key = None
        self.cache = {}
        self.stills = None  # (album name, still count) at the last gallery check
        self.stills_at = 0
        self.grabs = 0  # how many Grab Stills were seen; the companion reacts when it goes up

    def invalidate(self):
        self.key = None

    def check_stills(self, project):
        if time.time() - self.stills_at < STILLS_EVERY:
            return
        self.stills_at = time.time()
        gallery = project.GetGallery()
        album = gallery.GetCurrentStillAlbum() if gallery else None
        if not album:
            return
        now = (gallery.GetAlbumName(album), len(album.GetStills() or []))
        if self.stills and now[0] == self.stills[0] and now[1] > self.stills[1]:
            self.grabs += 1
        self.stills = now

    def state(self):
        r = self.r
        s = {"product": "%s %s" % (r.GetProductName(), r.GetVersionString()), "page": r.GetCurrentPage()}
        project, tl, item = current(r)
        if not project:
            return s
        s["project"] = project.GetName()
        self.check_stills(project)
        s["grabs"] = self.grabs
        if not tl:
            return s
        s["timeline"] = tl.GetName()
        if not item:
            return s
        key = (tl.GetUniqueId(), item.GetUniqueId())
        if key != self.key or time.time() - self.cache.get("at", 0) > 2:
            self.key = key
            nodes = []
            graph = item.GetNodeGraph()
            if graph:
                for n in range(1, (graph.GetNumNodes() or 0) + 1):
                    nodes.append({"label": graph.GetNodeLabel(n) or "", "tools": list(graph.GetToolsInNode(n) or [])})
            self.cache = {"at": time.time(), "clip": clip_info(tl, item), "nodes": nodes}
        s["clip"] = dict(self.cache["clip"], timecode=tl.GetCurrentTimecode())
        s["nodes"] = self.cache["nodes"]
        return s


def capture(r, cmd):
    """Exports the current frame at full resolution (graded, as Resolve renders it) for the tablet.
    When Color Page already wrote a CDL to this clip, that node is set to neutral for the export and
    restored right after, so the tablet does not get Color Page's own grade twice."""
    project, tl, item = current(r)
    if r.GetCurrentPage() != "color":
        return {"ok": False, "error": "Open the Color page in Resolve to send a frame"}
    if not item:
        return {"ok": False, "error": "No clip is selected in Resolve"}
    info = clip_info(tl, item)
    info["timecode"] = tl.GetCurrentTimecode()
    os.makedirs(FRAMES, exist_ok=True)
    neutral = cmd.get("neutral")  # {"clip", "node", "restore": CDL} or None
    neutralised = False
    if neutral and neutral.get("clip") == info["id"]:
        graph = item.GetNodeGraph()
        if graph and int(neutral["node"]) <= (graph.GetNumNodes() or 0):
            neutralised = bool(item.SetCDL(cdl(neutral["node"], IDENTITY)))
            time.sleep(0.2)  # let Resolve re-render before the export
    # DPX first: Resolve 21 free writes it as 10-bit RGB; its PNG and TIFF exports are 8-bit. The
    # companion reads the bit depth that really arrives.
    ok, path, fmt = False, None, None
    try:
        for fmt in ("dpx", "png"):
            path = os.path.join(FRAMES, "%s.%s" % (cmd["id"], fmt))
            try:
                ok = bool(project.ExportCurrentFrameAsStill(path)) and os.path.exists(path)
            except Exception:
                ok = False
            if ok:
                break
    finally:
        if neutralised:
            item.SetCDL(cdl(neutral["node"], neutral["restore"]))
    if not ok:
        return {"ok": False, "error": "Resolve could not export the frame"}
    return {"ok": True, "path": path, "format": fmt, "clip": info, "neutralised": neutralised}


def apply(r, cmd, reader):
    op = cmd.get("op")
    if op == "openPage":
        return {"ok": bool(r.OpenPage(cmd.get("page", "color")))}
    if op == "capture":
        return capture(r, cmd)
    if op == "cdl":
        item, why = find_item(r, cmd["clip"])
        if not item:
            return {"ok": False, "error": why}
        graph = item.GetNodeGraph()
        count = (graph.GetNumNodes() or 0) if graph else 0
        if int(cmd["node"]) > count:
            return {"ok": False, "error": "%s has %d node%s; Color Page writes to node %s" % (item.GetName(), count, "" if count == 1 else "s", cmd["node"])}
        fmt = lambda v: " ".join("%.5f" % x for x in v)  # noqa: E731
        ok = item.SetCDL(cdl(cmd["node"], {
            "Slope": fmt(cmd["slope"]), "Offset": fmt(cmd["offset"]), "Power": fmt(cmd["power"]),
            "Saturation": "%.5f" % cmd["saturation"],
        }))
        reader.invalidate()  # the node's tools may have changed
        return {"ok": bool(ok), "error": None if ok else "Resolve refused the CDL for node %s" % cmd["node"]}
    return {"ok": False, "error": "unknown op %r" % op}


def resolve_alive(r):
    try:
        return bool(r.GetVersionString())
    except Exception:
        return False


def reload_newer(r, want):
    """The companion was updated and wants link version `want`: run the installed copy if it is that
    version (the companion keeps it up to date). Returns True once that copy has finished."""
    try:
        with open(installed_copy(), "r", encoding="utf-8") as f:
            source = f.read()
    except Exception:
        return False
    if ("LINK_VERSION = %d\n" % want) not in source or want == LINK_VERSION:
        return False
    print("[Color Page Link] the companion was updated; loading link v%d" % want)
    exec(compile(source, installed_copy(), "exec"), {"__name__": "__main__", "resolve": r})
    return True


def main():
    r = resolve_app()
    url, key = load_cfg()
    reader = Reader(r)
    results = []
    gone_since = None
    print("[Color Page Link] v%d started; polling %s" % (LINK_VERSION, url))
    while True:
        try:
            body = {"version": LINK_VERSION, "state": reader.state()}
        except Exception as e:  # Resolve is closing, or a project is loading
            body = {"version": LINK_VERSION, "state": {"product": "DaVinci Resolve", "hint": str(e)}}
        # The Resolve that started this script has quit: stop, or this copy would keep linking a dead
        # Resolve to the companion (fuscript outlives Resolve) and hide the copy the new Resolve runs.
        if resolve_alive(r):
            gone_since = None
        else:
            gone_since = gone_since or time.time()
            if time.time() - gone_since > GONE_AFTER:
                print("[Color Page Link] Resolve has quit; stopping")
                return
        body["results"] = results
        results = []
        req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST",
                                     headers={"Content-Type": "application/json", "X-Link-Key": key})
        try:
            with urllib.request.urlopen(req, timeout=3) as res:
                reply = json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 403:
                print("[Color Page Link] the companion refused the key; restart the companion, then this script")
                return
            time.sleep(SLOW)
            continue
        except Exception:
            time.sleep(SLOW)  # companion not running yet, or restarted on another port
            try:
                url, key = load_cfg()
            except Exception:
                pass
            continue
        if reply.get("stop"):
            if reply.get("want") and reload_newer(r, int(reply["want"])):
                return
            print("[Color Page Link] stopped: %s" % reply.get("reason", "asked by the companion"))
            return
        for cmd in reply.get("commands", []):
            try:
                out = apply(r, cmd, reader)
            except Exception as e:
                out = {"ok": False, "error": str(e)}
            out["op"] = cmd.get("op")
            out["id"] = cmd.get("id")
            results.append(out)
        time.sleep(FAST)


main()
