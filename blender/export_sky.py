"""The day sky and ground textures for the catalog viewer, from Poly Haven (CC0).

    Blender --background --python blender/export_sky.py

- web/env/sky.webp: the upper half of the kloofendal_48d_partly_cloudy_puresky
  HDRI (4k), tone mapped to display colours, turned so its sun stands in the
  middle column. The viewer (src/viewer/Atmosphere.tsx) paints it on the sky
  dome, turned so that column faces the scene's sun, and renders the
  reflections on glass and paint from the same dome. Top row = zenith, bottom
  row = horizon.
- web/env/sky.json: the HDRI sun's elevation, for reference.
- web/env/<name>.jpg: ground textures (asphalt, paving, grass) at 512 px.
"""
import json
import os

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, "assets", "polyhaven")
OUT = os.path.join(ROOT, "web", "env")
HDRI = os.path.join(SRC, "kloofendal_48d_partly_cloudy_puresky", "kloofendal_48d_partly_cloudy_puresky_4k.hdr")
EXPOSURE = 0.55        # brings the HDRI's sky to a bright, calm pale blue
GROUND = {               # output name: (source file, size)
    "asphalt": ("aerial_asphalt_01/aerial_asphalt_01_diff_1k.jpg", 512),
    "paving": ("concrete_pavement/concrete_pavement_diff_1k.jpg", 512),
    "grass": ("leafy_grass/leafy_grass_diff_1k.jpg", 512),
}


def save(pixels, w, h, path, quality=86):
    """JPEG or WebP, by the file's extension. The smooth sky is far smaller as
    WebP (about 85 kB against 200); the grainy ground scans are not, so they stay JPEG."""
    kind = "WEBP" if path.endswith(".webp") else "JPEG"
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=False)
    img.pixels = pixels.astype(np.float32).ravel()
    img.filepath_raw = path
    img.file_format = kind
    scene = bpy.context.scene
    scene.render.image_settings.file_format = kind
    scene.render.image_settings.quality = quality
    scene.render.image_settings.color_mode = "RGB"
    img.save_render(path, scene=scene)


def sky():
    img = bpy.data.images.load(HDRI)
    w, h = img.size
    px = np.array(img.pixels[:], np.float32).reshape(h, w, 4)[..., :3]     # bottom-up rows, linear
    lum = px @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    y, x = np.unravel_index(np.argmax(lum), lum.shape)
    sun_elevation = (y + 0.5) / h * 180 - 90
    px = np.roll(px, w // 2 - x, axis=1)                  # the sun to the middle column
    upper = px[h // 2:]                                   # horizon .. zenith
    # Filmic-like curve, then display (sRGB) values; the sun's core stays white.
    c = 1.0 - np.exp(-upper * EXPOSURE * 2.2)
    c = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.clip(c, 0, 1), 1 / 2.4) - 0.055)
    # A byte image's pixels are its stored (display) values.
    rgba = np.concatenate([c, np.ones(c.shape[:2] + (1,), np.float32)], axis=2)
    save(rgba, w, h // 2, os.path.join(OUT, "sky.webp"), 85)
    json.dump({"source": "kloofendal_48d_partly_cloudy_puresky", "sun_elevation": round(float(sun_elevation), 1)},
              open(os.path.join(OUT, "sky.json"), "w"))
    print("sky", w, h // 2, "sun elevation", sun_elevation)


def ground():
    for name, (src, size) in GROUND.items():
        img = bpy.data.images.load(os.path.join(SRC, src))
        img.scale(size, size)
        px = np.array(img.pixels[:], np.float32).reshape(size, size, 4)
        px[..., 3] = 1
        save(px, size, size, os.path.join(OUT, f"{name}.jpg"), 82)
        print("ground", name)


os.makedirs(OUT, exist_ok=True)
sky()
ground()
