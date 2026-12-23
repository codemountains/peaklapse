"""Prepare colour JPEGs with physically adjacent pixels in each mipmap gutter."""
from __future__ import annotations

from functools import lru_cache
from io import BytesIO

import numpy as np
from PIL import Image

from download_imagery import descendants, source_zoom
from gsi import ASSETS, GUTTER, PHOTO, Source, parse_args, plan, write_asset, xyz


def photomosaic(tile, zoom, photo):
    side = 2 ** (zoom - tile.z)
    result = Image.new("RGB", (256 * side, 256 * side))
    for child in descendants(tile, zoom):
        result.paste(photo(child), (256 * (child.x % side), 256 * (child.y % side)))
    return result


def textures(source, args, tiles):
    fallback = []
    available = set(tiles)
    sizes = {}

    @lru_cache(maxsize=48)
    def photo(tile):
        rgb = source.get(PHOTO, tile)
        if rgb is not None:
            return Image.fromarray(rgb)
        if tile.z <= 10:
            raise ValueError(f"最低 LOD の写真がありません: {tile.key()}")
        fallback.append(tile.key())
        parent = tile.parent()
        while parent not in available:
            parent = parent.parent()
        n = 2 ** (tile.z - parent.z)
        size = 256 // n
        x, y = tile.x % n * size, tile.y % n * size
        return photo(parent).resize((256, 256), Image.Resampling.LANCZOS, (x, y, x + size, y + size))

    @lru_cache(maxsize=40)
    def surface(tile):
        # Match colours when switching LOD. Downsample the same inner-ring
        # orthophotos into the coarse ancestors, transitioning to Landsat only
        # at the outer 12–15 km annulus of the full product.
        if tile.z < 13 and tile.children()[0] in available:
            return photomosaic(tile, tile.z + 1, surface).resize((256, 256), Image.Resampling.LANCZOS)
        zoom = source_zoom(args, tile)
        if zoom == tile.z:
            return photo(tile)
        data = photomosaic(tile, zoom, photo)
        if tile.z == 13:
            data = data.resize((256, 256), Image.Resampling.LANCZOS)
            x, y, width = xyz(args.lat, args.lon, tile.z)
            offsets = (np.arange(256) + 0.5) / 256
            radius = width * np.hypot(offsets + tile.x - x, offsets[:, None] + tile.y - y)
            t = np.clip((radius - 12000) / 3000, 0, 1)
            mask = Image.fromarray(np.rint(255 * t * t * (3 - 2 * t)).astype("uint8"))
            data = Image.composite(photo(tile), data, mask)
        return data

    @lru_cache(maxsize=20)
    def pixels(tile, size):
        image = surface(tile)
        if image.width != size:
            image = image.resize((size, size), Image.Resampling.LANCZOS)
        return np.asarray(image)

    g = GUTTER
    slices = ((-1, slice(0, g), slice(-g, None)),
              (0, slice(g, -g), slice(None)),
              (1, slice(-g, None), slice(0, g)))
    for tile in tiles:
        size = surface(tile).width
        data = np.pad(pixels(tile, size), ((g, g), (g, g), (0, 0)), mode="edge")
        for dx, dstx, srcx in slices:
            for dy, dsty, srcy in slices:
                other = tile.offset(dx, dy)
                if other != tile and other in available:
                    data[dsty, dstx] = pixels(other, size)[srcy, srcx]
        file = ASSETS / "imagery" / f"{tile.key()}.jpg"
        encoded = BytesIO()
        Image.fromarray(data).save(encoded, format="JPEG", quality=94, subsampling=0)
        write_asset(file, encoded.getvalue())
        sizes[tile] = size
    return sizes, sorted(set(fallback))


if __name__ == "__main__":
    options = parse_args()
    textures(Source(options), options, plan(options))
