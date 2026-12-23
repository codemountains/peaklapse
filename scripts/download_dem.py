"""Fetch only the DEM sources needed to fill NoData samples."""
from __future__ import annotations

import numpy as np
from PIL import Image

from gsi import LEVELS, Source, parse_args, plan


def decode(rgb):
    r, g, b = np.asarray(rgb, dtype=np.int32).transpose(2, 0, 1)
    raw = (r << 16) + (g << 8) + b
    signed = np.where(raw > 0x800000, raw - 0x1000000, raw)
    return np.where(raw == 0x800000, np.nan, signed * 0.01).astype(np.float32)


def elevation(source, tile):
    if tile.z > 15:
        raise ValueError("DEM5* の配信上限は z15 です")
    values = np.full((256, 256), np.nan, dtype=np.float32)
    for layer in LEVELS:
        if tile.z == 15 and layer == "dem_png":
            # Max zoom of DEM10B is 14. Select the matching quadrant.
            parent = elevation(source, tile.parent())
            left, top = tile.x % 2 * 128, tile.y % 2 * 128
            data = np.asarray(Image.fromarray(parent).resize(
                (256, 256), Image.Resampling.BILINEAR, (left, top, left + 128, top + 128)))
        else:
            rgb = source.get(layer, tile)
            if rgb is None:
                continue
            data = decode(rgb)
        np.copyto(values, data, where=np.isnan(values))
        if np.isfinite(values).all():
            break
    return values


def download(source, tiles):
    # Coarse to fine, so parent data are cached before the z15 fallback.
    for z in sorted({t.z for t in tiles if t.z <= 15}):
        source.run(lambda t: elevation(source, t), [t for t in tiles if t.z == z], f"標高 z{z}")


if __name__ == "__main__":
    options = parse_args()
    download(Source(options), plan(options))
