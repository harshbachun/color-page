# Color Page Link: connects DaVinci Resolve to the Color Page companion on this PC.
#
# Run it from Resolve: Workspace > Scripts > Color Page Link (install it with `npm run resolve:install`).
# Why a script inside Resolve: on the free edition, Resolve's scripting API is only available to scripts
# that Resolve itself runs; an outside process gets nothing from scriptapp("Resolve").
#
# It polls the companion on 127.0.0.1 several times a second: it sends what Resolve reports (page,
# project, timeline, clip, nodes) and runs the commands it gets back: open the Color page, set a CDL on
# a node, enable/disable a node, send the current clip's thumbnail. Only Resolve's documented scripting
# API and Python's standard library are used. It stops when the companion asks (for example after an
# update, when a newer copy of this script must be started) or when Resolve quits.
import json
import os
import time
import urllib.error
import urllib.request

LINK_VERSION = 2
CFG = os.path.join(os.path.expanduser("~"), ".color-page", "link.json")
FAST, SLOW = 0.1, 1.0  # seconds between polls while linked / while the companion is away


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


class Reader:
    """Reads Resolve's state; the heavy parts (clip index, nodes) only when the clip changes or every 2 s."""

    def __init__(self, r):
        self.r = r
        self.key = None
        self.cache = {}

    def invalidate(self):
        self.key = None

    def state(self):
        r = self.r
        s = {"product": "%s %s" % (r.GetProductName(), r.GetVersionString()), "page": r.GetCurrentPage()}
        project, tl, item = current(r)
        if not project:
            return s
        s["project"] = project.GetName()
        if not tl:
            return s
        s["timeline"] = tl.GetName()
        if not item:
            return s
        key = (tl.GetUniqueId(), item.GetUniqueId())
        if key != self.key or time.time() - self.cache.get("at", 0) > 2:
            self.key = key
            index, count = 0, 0
            for track in range(1, (tl.GetTrackCount("video") or 0) + 1):
                items = tl.GetItemListInTrack("video", track) or []
                for i, it in enumerate(items):
                    if it.GetUniqueId() == item.GetUniqueId():
                        index = count + i + 1
                count += len(items)
            nodes = []
            graph = item.GetNodeGraph()
            if graph:
                for n in range(1, (graph.GetNumNodes() or 0) + 1):
                    nodes.append({"label": graph.GetNodeLabel(n) or "", "tools": list(graph.GetToolsInNode(n) or [])})
            self.cache = {"at": time.time(), "clip": {"id": "%s/%s" % key, "name": item.GetName(), "index": index, "count": count}, "nodes": nodes}
        s["clip"] = dict(self.cache["clip"], timecode=tl.GetCurrentTimecode())
        s["nodes"] = self.cache["nodes"]
        return s


def graph_for(r, clip_id):
    """The node graph of the current clip, only if it is still the clip the command was meant for."""
    _, tl, item = current(r)
    if not item or "%s/%s" % (tl.GetUniqueId(), item.GetUniqueId()) != clip_id:
        return None, None
    return item, item.GetNodeGraph()


def apply(r, cmd, reader):
    op = cmd.get("op")
    if op == "openPage":
        return {"ok": bool(r.OpenPage(cmd.get("page", "color")))}
    if op == "cdl":
        item, _ = graph_for(r, cmd["clip"])
        if not item:
            return {"ok": False, "error": "the clip changed before the CDL was written"}
        fmt = lambda v: " ".join("%.5f" % x for x in v)  # noqa: E731
        ok = item.SetCDL({
            "NodeIndex": str(cmd["node"]),
            "Slope": fmt(cmd["slope"]), "Offset": fmt(cmd["offset"]), "Power": fmt(cmd["power"]),
            "Saturation": "%.5f" % cmd["saturation"],
        })
        reader.invalidate()  # the node's tools may have changed
        return {"ok": bool(ok), "error": None if ok else "Resolve refused the CDL for node %s" % cmd["node"]}
    if op == "nodeEnabled":
        _, graph = graph_for(r, cmd["clip"])
        if not graph:
            return {"ok": False, "error": "the clip changed"}
        ok = graph.SetNodeEnabled(int(cmd["node"]), bool(cmd["enabled"]))
        return {"ok": bool(ok), "error": None if ok else "Resolve refused to switch node %s" % cmd["node"]}
    if op == "thumb":
        _, tl, _ = current(r)
        t = tl.GetCurrentClipThumbnailImage() if tl else None  # Color page only
        if not t or not t.get("data"):
            return {"ok": False, "error": "no thumbnail (Resolve gives one on the Color page only)"}
        return {"ok": True, "thumb": {"width": t["width"], "height": t["height"], "format": t.get("format"), "data": t["data"]}}
    return {"ok": False, "error": "unknown op %r" % op}


def main():
    r = resolve_app()
    url, key = load_cfg()
    reader = Reader(r)
    results = []
    print("[Color Page Link] v%d started; polling %s" % (LINK_VERSION, url))
    while True:
        try:
            body = {"version": LINK_VERSION, "state": reader.state()}
        except Exception as e:  # Resolve is closing, or a project is loading
            body = {"version": LINK_VERSION, "state": {"product": "DaVinci Resolve", "hint": str(e)}}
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
            time.sleep(SLOW)  # companion not running yet
            continue
        if reply.get("stop"):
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
