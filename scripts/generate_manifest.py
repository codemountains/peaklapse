"""Publish the small runtime index separately from the source audit trail."""
from __future__ import annotations

import json
from time import time

from generate_terrain import terrain
from generate_textures import textures
from gsi import GUTTER, HOST, SEGMENTS, Source, parse_args, plan, timestamp, write_asset


def write_json(path, obj):
    data = json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    write_asset(path, (data + "\n").encode("utf8"))


def generate(source, args, tiles):
    bounds, dem_fallback = terrain(source, args, tiles)
    sizes, image_fallback = textures(source, args, tiles)
    directory = args.assets / "terrain"
    rows = [{"z": t.z, "x": t.x, "y": t.y, "min": lo, "max": hi, "res": sizes[t]}
            for t, (lo, hi) in bounds.items()]
    write_json(directory / "sources.json", {
        "baseURL": f"https://{HOST}/xyz/",
        "attribution": "国土地理院の地理院タイル（標高・写真）を加工して作成",
        "satellite": "Landsat8画像（GSI,TSIC,GEO Grid/AIST）, Landsat8画像（courtesy of the U.S. Geological Survey）, 海底地形（GEBCO）",
        "catalog": "https://maps.gsi.go.jp/development/ichiran.html",
        "demFallback": dem_fallback, "imageryFallback": image_fallback,
        "tiles": dict(sorted(source.records.items())),
    })
    write_json(directory / "manifest.json", {
        "version": 1, "createdAt": timestamp(time()), "lat": args.lat, "lon": args.lon,
        "radiusKm": args.radius, "maxZoom": args.max_zoom, "segments": SEGMENTS, "border": 1, "gutter": GUTTER,
        "tiles": rows, "sources": "sources.json",
    })
    print(f"準備完了: {len(rows)} タイル、原点 ({args.lat}, {args.lon})、半径 {args.radius}km")


if __name__ == "__main__":
    options = parse_args()
    options.offline = True
    generate(Source(options), options, plan(options))
