"""Pack embedded texture variants while keeping the artist animation tracks intact."""

import io
import json
import struct
from pathlib import Path

from PIL import Image

root = Path(__file__).resolve().parents[2]
src = root / "assets/raw/weapons/imports"
out = root / "public/models/blackwood"


def load(name):
    b = (src / (name + ".glb")).read_bytes()
    n = struct.unpack_from("<I", b, 12)[0]
    return json.loads(b[20 : 20 + n]), b[n + 28 :]


def pack(name, target):
    g, data = load(name)
    metadata = load("gloves" if name == "fitted" else name)[0]["asset"]["extras"]
    g["asset"]["extras"] = {
        **metadata,
        "modified": "zombieForest · texture conversion and hand skinning"
        if name == "fitted"
        else "zombieForest · texture conversion and scene alignment",
    }
    replacements = {}
    for image in g["images"]:
        i = image["bufferView"]
        v = g["bufferViews"][i]
        start = v.get("byteOffset", 0)
        img = Image.open(io.BytesIO(data[start : start + v["byteLength"]]))
        img.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
        stream = io.BytesIO()
        img.save(stream, format="WEBP", quality=91, method=4)
        replacements[i] = stream.getvalue()
        image["mimeType"] = "image/webp"
    for k in ("extensionsUsed", "extensionsRequired"):
        if "EXT_texture_webp" not in g.setdefault(k, []):
            g[k].append("EXT_texture_webp")
    for t in g["textures"]:
        t.setdefault("extensions", {})["EXT_texture_webp"] = {"source": t.pop("source")}
    buf = bytearray()
    for i, v in enumerate(g["bufferViews"]):
        start = v.get("byteOffset", 0)
        block = replacements.get(i, data[start : start + v["byteLength"]])
        v.update(byteOffset=len(buf), byteLength=len(block))
        buf.extend(block)
        buf.extend(bytes(-len(buf) % 4))
    g["buffers"][0]["byteLength"] = len(buf)
    if name == "ak47":
        roots = g["scenes"][g.get("scene", 0)]["nodes"]

        def addnode(**fields):
            g["nodes"].append(fields)
            return len(g["nodes"]) - 1

        art = addnode(name="ImportedArt", children=list(roots), scale=[0.001] * 3, translation=[0, 0, -0.153])
        roots[:] = [art]
        for key, pos in {
            "Grip_L": [-0.004, 0.047, -0.295],
            "Grip_R": [0, -0.011, 0.018],
            "Aim": [0, 0.121, -0.084],
            "Tip": [0, 0.069, -0.628],
        }.items():
            roots.append(addnode(name=key, translation=pos))
        for a, label in zip(
            g["animations"],
            ["idle", "draw", "inspect", "inspect_alt", "reload", "reload_alt", "run", "fire", "walk"],
            strict=True,
        ):
            a["name"] = label
    desc = json.dumps(g, separators=(",", ":")).encode()
    desc += b" " * (-len(desc) % 4)
    b = (
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(desc) + len(buf), len(desc), b"JSON")
        + desc
        + struct.pack("<I4s", len(buf), b"BIN\0")
        + buf
    )
    (out / (target + ".glb")).write_bytes(b)
    print(target, len(b))


if __name__ == "__main__":
    pack("fitted", "fingerless")
    pack("ak47", "ak47")
