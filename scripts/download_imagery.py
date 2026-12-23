"""Download seamlessphoto, with higher detail in the central summit area."""
from __future__ import annotations

import math
from gsi import PHOTO, Source, parse_args, plan, xyz


def source_zoom(args, tile):
    # The 13/14 transition in seamlessphoto changes from the Landsat mosaic
    # to orthophotography. Use the aerial layer throughout the inner ring.
    if tile.z == 13 and args.max_zoom >= 14:
        return 14
    if tile.z in (15, 16):
        x, y, width = xyz(args.lat, args.lon, tile.z)
        dist = math.hypot(x - tile.x - 0.5, y - tile.y - 0.5) * width
        if tile.z == 16:
            return 18 if dist <= 500 else 17
        if args.max_zoom == 15 and dist <= 2200:
            return 17
        return 16
    return tile.z


def descendants(tile, zoom):
    if tile.z == zoom:
        yield tile
        return
    for child in tile.children():
        yield from descendants(child, zoom)


def download(source, args, tiles):
    requested = set(tiles)
    for tile in tiles:
        requested.update(descendants(tile, source_zoom(args, tile)))
    source.run(lambda t: source.get(PHOTO, t), sorted(requested, reverse=True), "写真")


if __name__ == "__main__":
    options = parse_args()
    download(Source(options), options, plan(options))
