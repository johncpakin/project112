"""Pack the forest preview. Move only Clench/Gape deltas into a lazy glTF buffer."""

import io
import json
import struct
from pathlib import Path

from PIL import Image

FOLDER = Path(__file__).resolve().parents[2] / "public/models/characters"


def views(accessor):
    if "bufferView" in accessor:
        yield accessor["bufferView"]
    if "sparse" in accessor:
        for key in ("indices", "values"):
            yield accessor["sparse"][key]["bufferView"]


def pack_runtime(folder, stem="hollow"):
    source = (folder / f"{stem}.glb").read_bytes()
    end = 20 + struct.unpack_from("<I", source, 12)[0]
    doc = json.loads(source[20:end])
    binary = memoryview(source)[end + 8 :]
    mesh = doc["meshes"][0]
    names = mesh["extras"].pop("targetNames")
    assert not any(mesh.pop("weights"))
    lazy = set()
    fixed = set()
    for part in mesh["primitives"]:
        shapes = dict(zip(names, part.pop("targets"), strict=True))
        part["extras"]["shapes"] = shapes
        for name, target in shapes.items():
            group = lazy if name in ("Clench", "Gape") else fixed
            for index in target.values():
                group.update(views(doc["accessors"][index]))
    assert bool(lazy) == (stem == "hollow") and not lazy.intersection(fixed)
    images = {image["bufferView"] for image in doc["images"]}
    buffers = [bytearray(), bytearray()]
    for index, view in enumerate(doc["bufferViews"]):
        start = view.get("byteOffset", 0)
        payload = binary[start : start + view["byteLength"]]
        if index in images:
            # The studio retains its full resolution. One half-size copy of
            # each atlas is sufficient at the forest camera's field of view.
            img = Image.open(io.BytesIO(payload))
            img = img.resize((img.width // 2, img.height // 2), Image.Resampling.LANCZOS)
            data = io.BytesIO()
            img.save(data, "WEBP", quality=88)
            payload = data.getvalue()
        slot = int(index in lazy)
        buf = buffers[slot]
        view.update(buffer=slot, byteOffset=len(buf), byteLength=len(payload))
        buf.extend(payload)
        buf.extend(bytes(-len(buf) % 4))

    body, jaw = buffers
    detail = folder / "hollow-jaw.bin"
    doc["buffers"] = [{"byteLength": len(body)}]
    if jaw:
        doc["buffers"].append({"byteLength": len(jaw), "uri": detail.name})
        detail.write_bytes(jaw)
    doc["asset"]["generator"] = "zombieForest hollow_runtime.py"
    header = json.dumps(doc, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    dest = folder / f"{stem}-runtime.glb"
    dest.write_bytes(
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(header) + len(body), len(header), b"JSON")
        + header
        + struct.pack("<I4s", len(body), b"BIN\0")
        + body
    )
    print(dest, dest.stat().st_size, detail.name, len(jaw))


if __name__ == "__main__":
    pack_runtime(FOLDER)
