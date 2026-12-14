"""Write public/models/characters/characters.json (the character index for the Codex / future engine work).

  python3 -I tools/char_index.py          (repo root; reads the GLBs' animation lists, nothing else)

Clip names / durations / loop flags come from the GLBs (+ zombie.anims.json for the regular skins); the rest
(role, licence, hitbox, notes) is written here by hand from docs/CHARACTERS.md.
"""
import json, os, struct, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(ROOT, "public")


def glb_clips(path):
    data = open(path, "rb").read()
    off, js = 12, None
    while off < len(data):
        ln, typ = struct.unpack_from("<II", data, off)
        if typ == 0x4E4F534A:
            js = json.loads(data[off + 8: off + 8 + ln])
        off += 8 + ln
    out = []
    for a in js.get("animations", []):
        dur = max(js["accessors"][s["input"]].get("max", [0])[0] for s in a["samplers"])
        out.append((a["name"], round(dur, 3)))
    return out


ANIMS = json.load(open(os.path.join(PUB, "models", "zombie.anims.json")))

CHARS = [
    {
        "id": "girl", "file": "models/zombie_girl.glb", "role": "skin",
        "name": "Zombie girl", "author": "Decentralized", "source": "Sketchfab",
        "licence": "CC-BY-4.0", "commercialOk": True,
        "loops": None,  # from the manifest
        "hitbox": {"headBone": "mixamorig:Head", "engineHeadRadius": 0.091, "meshHeadRadius": 0.102,
                   "torsoRadius": 0.13, "proxies": "standard table (src/enemies/hitboxes.js), verified in game"},
        "notes": "Regular random skin (manifest characters.girl, weight 0.35). 1.68 m. All 16 common clips. "
                 "Own clip (human walk in a circle) dropped. Eyes are a separate material 'girl_eyes' (no glow yet).",
    },
    {
        "id": "possessed", "file": "models/zombie_possessed.glb", "role": "skin",
        "name": "Possessed undead", "author": "giantSwing", "source": "Sketchfab",
        "licence": "CC-BY-4.0", "commercialOk": True,
        "loops": None,
        "hitbox": {"headBone": "mixamorig:Head", "engineHeadRadius": 0.144, "meshHeadRadius": 0.128,
                   "torsoRadius": 0.155, "proxies": "standard table (src/enemies/hitboxes.js), verified in game"},
        "notes": "Regular random skin (manifest characters.possessed, weight 0.35). 1.85 m, long torso. All 16 "
                 "common clips + 'original' (its own twitchy idle, used as a second idle automatically).",
    },
]
EXTRA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "char_index_specials.json")
if os.path.exists(EXTRA):
    CHARS += json.load(open(EXTRA))

out = []
for c in CHARS:
    path = os.path.join(PUB, c["file"])
    clips = glb_clips(path)
    sec = ANIMS.get("characters", {}).get(c["id"])
    loops = {m["name"]: m["loop"] for m in sec["clips"]} if sec else (c.get("loops") or {})
    height = sec["height"] if sec else c.get("height")
    e = {k: c[k] for k in ("id", "file", "role", "name", "author", "source", "licence", "commercialOk")}
    e["height"] = height
    e["sizeBytes"] = os.path.getsize(path)
    e["clips"] = [{"name": n, "duration": d, "loop": bool(loops.get(n, False))} for n, d in clips]
    e["hitbox"] = c["hitbox"]
    e["notes"] = c["notes"]
    out.append(e)
dst = os.path.join(PUB, "models", "characters", "characters.json")
with open(dst, "w") as f:
    json.dump(out, f, indent=2)
print("wrote", dst, [(e["id"], len(e["clips"])) for e in out])
