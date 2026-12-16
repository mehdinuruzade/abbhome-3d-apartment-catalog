"""Re-encode the JPEG/PNG textures inside a GLB as WebP, leaving everything
else (meshes, Draco data, UVs, names, extras) byte for byte as it was.

    Blender --background --python blender/glb_webp_textures.py -- in.glb out.glb [quality]

The textures are referenced through EXT_texture_webp (three's GLTFLoader reads
it). Used on web/building.glb, whose baked ambient-occlusion map is most of
the file: same pixels and size, about a third of the bytes. Blender only
encodes the pictures here; web/ao.jpg itself is not touched.
"""
import json
import os
import struct
import sys
import tempfile

import bpy

args = sys.argv[sys.argv.index("--") + 1:]
src, out = args[0], args[1]
quality = int(args[2]) if len(args) > 2 else 90


def read_glb(path):
    data = open(path, "rb").read()
    magic, version, _ = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF" and version == 2, "not a glTF 2 binary"
    pos, doc, binary = 12, None, b""
    while pos < len(data):
        length, kind = struct.unpack_from("<I4s", data, pos)
        chunk = data[pos + 8:pos + 8 + length]
        if kind == b"JSON":
            doc = json.loads(chunk)
        elif kind == b"BIN\x00":
            binary = chunk
        pos += 8 + length
    return doc, binary


def write_glb(path, doc, binary):
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    binary += b"\x00" * (-len(binary) % 4)
    total = 12 + 8 + len(text) + 8 + len(binary)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<4sII", b"glTF", 2, total))
        fh.write(struct.pack("<I4s", len(text), b"JSON") + text)
        fh.write(struct.pack("<I4s", len(binary), b"BIN\x00") + binary)


def to_webp(blob, name):
    """WebP bytes of an encoded picture, at its own size. Grey pictures go
    through an RGB copy (WebP has no one-channel form)."""
    with tempfile.TemporaryDirectory() as tmp:
        src_path = os.path.join(tmp, "in")
        open(src_path, "wb").write(blob)
        img = bpy.data.images.load(src_path)
        img.colorspace_settings.name = "Non-Color"      # pass the stored values through unchanged
        w, h = img.size
        has_alpha = img.depth in (32, 64)
        copy = bpy.data.images.new(name, w, h, alpha=has_alpha)
        copy.colorspace_settings.name = "Non-Color"
        copy.pixels.foreach_set(list(img.pixels))
        out_path = os.path.join(tmp, "out.webp")
        copy.filepath_raw = out_path
        copy.file_format = "WEBP"
        copy.save(quality=quality)
        return open(out_path, "rb").read()


doc, binary = read_glb(src)
views = doc["bufferViews"]
replace = {}
for i, image in enumerate(doc.get("images", [])):
    if image.get("mimeType") in ("image/jpeg", "image/png") and "bufferView" in image:
        v = views[image["bufferView"]]
        old = binary[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]]
        new = to_webp(old, image.get("name", f"image{i}"))
        replace[image["bufferView"]] = new
        image["mimeType"] = "image/webp"
        print(f"WEBP {image.get('name', i)}: {len(old)} -> {len(new)} bytes")

# Repack the binary chunk view by view (8-byte aligned), with the new pictures.
packed = bytearray()
for n, v in enumerate(views):
    off = v.get("byteOffset", 0)
    part = replace.get(n, binary[off:off + v["byteLength"]])
    packed += b"\x00" * (-len(packed) % 8)
    v["byteOffset"] = len(packed)
    v["byteLength"] = len(part)
    packed += part
doc["buffers"][0]["byteLength"] = len(packed)

webp_sources = {i for i, im in enumerate(doc.get("images", [])) if im.get("mimeType") == "image/webp"}
for tex in doc.get("textures", []):
    if tex.get("source") in webp_sources:
        tex.setdefault("extensions", {})["EXT_texture_webp"] = {"source": tex.pop("source")}
if webp_sources:
    for key in ("extensionsUsed", "extensionsRequired"):
        doc[key] = sorted(set(doc.get(key, [])) | {"EXT_texture_webp"})
write_glb(out, doc, bytes(packed))
print("WROTE", out, os.path.getsize(src), "->", os.path.getsize(out))
