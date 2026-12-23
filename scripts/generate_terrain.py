"""Resample true pixel centres onto shared corners, including the normal stencil."""
from __future__ import annotations

from collections import Counter
from functools import lru_cache

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from download_dem import elevation
from gsi import Source, Tile, parse_args, plan, write_asset, xyz

# Only verified coastline masks on outer tiles. The seed is a pixel in open
# water, and the tolerance accounts for piers on Toyama Bay's shoreline.
SEA = {
    Tile(10, 902, 399): ("toyamaBayPixels", (0, 0), 7),
    Tile(10, 907, 404): ("sagamiBayPixels", (255, 255), 1),
}


def heights(tile, field, fine=False):
    # Samples at x = -2, 0, 2, ..., 256, 258 use the adjacent two pixel centres.
    # Never clamp at an internal edge. Use the available side at external edges.
    padded = np.full((262, 262), np.nan, dtype=np.float32)
    slices = ((-1, slice(0, 3), slice(-3, None)),
              (0, slice(3, -3), slice(None)),
              (1, slice(-3, None), slice(0, 3)))
    for dx, dstx, srcx in slices:
        for dy, dsty, srcy in slices:
            data = field.get(tile.offset(dx, dy))
            if data is not None:
                padded[dsty, dstx] = data[srcy, srcx]
    # The finest local mesh uses every z15 source pixel, not every other
    # pixel. It is a local subdivision, not a request for a nonexistent DEM.
    blocks = np.lib.stride_tricks.sliding_window_view(padded, (2, 2))
    blocks = blocks[1:-1, 1:-1] if fine else blocks[::2, ::2]
    counts = np.isfinite(blocks).sum(axis=(-2, -1))
    grid = np.nansum(blocks, axis=(-2, -1)) / np.maximum(counts, 1)
    external = counts == 0
    if external[1:-1, 1:-1].any():
        raise ValueError(f"{tile.key()} 内部に未解決の標高欠損があります")
    grid[external] = np.pad(grid[1:-1, 1:-1], 1, mode="edge")[external]
    return grid.astype("<f4")


def terrain(source, args, tiles):
    fallback = Counter()

    @lru_cache(maxsize=100)
    def resolve(tile):
        data = elevation(source, tile)
        holes = np.isnan(data)
        if holes.all() and tile.z <= 10:
            raise ValueError(f"対象地域に標高データがありません: {tile.key()}")
        if holes.any():
            if tile.z > 10:
                parent = Image.fromarray(resolve(tile.parent()))
                x, y = tile.x % 2 * 128, tile.y % 2 * 128
                proxy = parent.resize((256, 256), Image.Resampling.BILINEAR, (x, y, x + 128, y + 128))
                data[holes] = np.asarray(proxy)[holes]
                fallback["parentPixels"] += int(holes.sum())
            elif tile in SEA:
                key, seed, size = SEA[tile]
                mask = Image.fromarray(holes.astype("uint8")).copy()
                ImageDraw.floodfill(mask, seed, 2)
                sea = np.asarray(mask.filter(ImageFilter.MaxFilter(size))) == 2
                cx, cy, width = xyz(args.lat, args.lon, tile.z)
                row, col = np.where(holes)
                dist = np.hypot(tile.x + (col + .5) / 256 - cx, tile.y + (row + .5) / 256 - cy)
                if (not holes[seed[1], seed[0]] or (holes & ~sea).any()
                        or dist.min() * width <= args.radius * 1000):
                    raise ValueError(f"{tile.key()} に海域以外の欠損があります")
                data[holes] = 0
                fallback[key] += int(holes.sum())
            else:
                raise ValueError(f"{tile.key()} の最低 LOD に NoData が残ります。範囲を調整してください")
        return data

    bounds = {}

    def save(tile, grid):
        file = args.assets / "terrain" / f"{tile.key()}.bin"
        write_asset(file, grid.tobytes())
        bounds[tile] = (float(grid.min()), float(grid.max()))

    refined = {t.parent() for t in tiles if t.z == 16}
    for z in sorted({tile.z for tile in tiles if tile.z <= 15}):
        level = {tile: resolve(tile) for tile in tiles if tile.z == z}
        for tile in level:
            save(tile, heights(tile, level))
            if tile in refined:
                fine = heights(tile, level, fine=True)
                for child in tile.children():
                    i, j = 128 * (child.x % 2), 128 * (child.y % 2)
                    save(child, fine[j:j + 131, i:i + 131])
    return bounds, fallback


if __name__ == "__main__":
    options = parse_args()
    terrain(Source(options), options, plan(options))
