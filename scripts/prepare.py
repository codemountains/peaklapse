"""Build local quadtree assets in one command."""
from __future__ import annotations

import download_dem
import download_imagery
from generate_manifest import generate
from gsi import Source, parse_args, plan


def prepare(args):
    tiles = plan(args)
    source = Source(args)
    print(f"対象 {len(tiles)} タイル。キャッシュにない地理院タイルのみ取得します。", flush=True)
    download_dem.download(source, tiles)
    download_imagery.download(source, args, tiles)
    generate(source, args, tiles)


if __name__ == "__main__":
    prepare(parse_args())
