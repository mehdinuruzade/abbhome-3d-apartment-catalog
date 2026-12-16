"""Save pictures as WebP next to themselves (or in --out), at their own size
unless --max is given.

    Blender --background --python blender/to_webp.py -- [--quality 85] [--max 1024] [--out DIR] [--lossless] file.jpg ...

Used for the textures the 3D scene loads (web/interior/, web/env/): WebP is
about a third smaller than JPEG at the same look, and every browser that can
draw the scene reads it. Grey pictures (roughness maps) are written as RGB,
since WebP has no one-channel form; the viewer reads their green channel.
Values pass through unchanged (no colour management).
"""
import os
import sys

import bpy

args = sys.argv[sys.argv.index("--") + 1:]
quality, biggest, out_dir, lossless, files = 85, 0, None, False, []
i = 0
while i < len(args):
    a = args[i]
    if a == "--quality":
        quality = int(args[i + 1]); i += 2
    elif a == "--max":
        biggest = int(args[i + 1]); i += 2
    elif a == "--out":
        out_dir = args[i + 1]; i += 2
    elif a == "--lossless":
        lossless = True; i += 1
    else:
        files.append(a); i += 1

scene = bpy.context.scene
settings = scene.render.image_settings
settings.file_format = "WEBP"
settings.quality = 100 if lossless else quality
for path in files:
    img = bpy.data.images.load(os.path.abspath(path))
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    alpha = img.depth in (32, 64)
    copy = bpy.data.images.new(os.path.basename(path), w, h, alpha=alpha)
    copy.colorspace_settings.name = "Non-Color"
    copy.pixels.foreach_set(list(img.pixels))
    if biggest and max(w, h) > biggest:
        copy.scale(max(1, w * biggest // max(w, h)), max(1, h * biggest // max(w, h)))
    target = os.path.join(out_dir or os.path.dirname(path), os.path.splitext(os.path.basename(path))[0] + ".webp")
    copy.filepath_raw = target
    copy.file_format = "WEBP"
    copy.save(quality=100 if lossless else quality)
    print(f"WEBP {path} {os.path.getsize(path)} -> {target} {os.path.getsize(target)} {copy.size[0]}x{copy.size[1]}")
