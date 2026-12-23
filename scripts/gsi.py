"""国土地理院 XYZ ソースの範囲決定・再試行・キャッシュ。"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import lru_cache
from http.client import HTTPSConnection, HTTPException
from io import BytesIO
import json
import math
from pathlib import Path
from threading import Lock, local
from time import monotonic, sleep, time

import numpy as np
from PIL import Image

PROJECT = Path(__file__).resolve().parents[1]
ASSETS = PROJECT / "public" / "assets"
CACHE = PROJECT / ".cache" / "gsi"
HOST = "cyberjapandata.gsi.go.jp"
CATALOG = PROJECT / "src" / "utils" / "geo" / "areas.json"
AREAS = {area["id"]: area for area in json.loads(CATALOG.read_text(encoding="utf8"))}
DEFAULT_AREA = next(iter(AREAS))
SEGMENTS = 128
GUTTER = 8
RADIUS_KM = {10: 50, 11: 42, 12: 30, 13: 15, 14: 6, 15: 3.4, 16: 0.4}
LEVELS = ("dem5a_png", "dem5b_png", "dem5c_png", "dem_png")
PHOTO = "seamlessphoto"


@dataclass(frozen=True, order=True)
class Tile:
    z: int
    x: int
    y: int

    def key(self):
        return f"{self.z}/{self.x}/{self.y}"

    def parent(self):
        return Tile(self.z - 1, self.x // 2, self.y // 2)

    def children(self):
        return [Tile(self.z + 1, 2 * self.x + dx, 2 * self.y + dy)
                for dy in range(2) for dx in range(2)]

    def offset(self, dx, dy):
        return Tile(self.z, self.x + dx, self.y + dy)


def xyz(lat, lon, z):
    n = 2 ** z
    angle = math.radians(lat)
    return ((lon + 180) * n / 360,
            (1 - math.asinh(math.tan(angle)) / math.pi) * n / 2,
            math.tau * 6378137 * math.cos(angle) / n)


def plan(args):
    """Split all four children when the parent AABB intersects the LOD radius."""
    x, y, width = xyz(args.lat, args.lon, 10)
    r = args.radius * 1000 / width
    result = []

    def visit(tile):
        u, v, meters = xyz(args.lat, args.lon, tile.z)
        d = math.hypot(max(abs(u - tile.x - 0.5) - 0.5, 0),
                       max(abs(v - tile.y - 0.5) - 0.5, 0)) * meters / 1000
        if tile.z == 10 and d > args.radius:
            return
        result.append(tile)
        if tile.z < args.max_zoom and d <= min(args.radius, RADIUS_KM[tile.z + 1]):
            for child in tile.children():
                visit(child)

    for row in range(math.floor(y - r), math.floor(y + r) + 1):
        for col in range(math.floor(x - r), math.floor(x + r) + 1):
            visit(Tile(10, col, row))
    # Resolve the featured summits inside the requested radius to the z15 mesh
    # when possible. Preserve complete sibling sets for the streaming renderer.
    if args.max_zoom >= 14:
        area = AREAS[args.area]
        z = min(args.max_zoom, 15)
        cx, cy, width = xyz(args.lat, args.lon, z)
        result = set(result)
        for peak in area["peaks"]:
            if peak["id"] not in area["featured"]:
                continue
            px, py, _ = xyz(peak["lat"], peak["lon"], z)
            if math.hypot(px - cx, py - cy) * width > args.radius * 1000:
                continue
            tile = Tile(z, int(px), int(py))
            while tile.z > 10 and tile not in result:
                tile = tile.parent()
                result.update(tile.children())
    return sorted(result)


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="地理院タイルによる山岳景観データの準備")
    parser.add_argument("--area", choices=AREAS, default=DEFAULT_AREA, help="山域ID")
    parser.add_argument("--lat", type=float)
    parser.add_argument("--lon", type=float)
    parser.add_argument("--radius", type=float, help="描画半径 (km)")
    parser.add_argument("--max-zoom", type=int, choices=range(10, 17), default=16)
    parser.add_argument("--offline", action="store_true", help="キャッシュだけを使用")
    parser.add_argument("--interval", type=float, default=0.15, help="取得間隔 (秒、最小0.15)")
    args = parser.parse_args(argv)
    area = AREAS[args.area]
    summit = area["peaks"][0]
    args.assets = ASSETS / area["assetPath"]
    if args.lat is None:
        args.lat = summit["lat"]
    if args.lon is None:
        args.lon = summit["lon"]
    if args.radius is None:
        args.radius = area["radiusKm"]
    if (args.lat, args.lon) != (summit["lat"], summit["lon"]):
        # A custom projection must never replace a published area's tiles.
        args.assets = ASSETS / "custom"
    if not (abs(args.lat) < 85 and abs(args.lon) < 180 and 0 < args.radius <= 200):
        parser.error("緯度 ±85° 未満、経度 ±180° 未満、半径 0km 超～200km で指定してください")
    return args


def path(layer, tile):
    suffix = "jpg" if layer == PHOTO else "png"
    return CACHE / layer / f"{tile.key()}.{suffix}"


def timestamp(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="seconds")


def write_asset(file, data):
    """Publish files atomically, avoiding needless reloads of identical tiles."""
    if file.is_file() and file.read_bytes() == data:
        return
    file.parent.mkdir(parents=True, exist_ok=True)
    tmp = file.with_suffix(file.suffix + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(file)


def read_image(data, suffix):
    with Image.open(BytesIO(data)) as image:
        if image.size != (256, 256) or image.format != {".jpg": "JPEG", ".png": "PNG"}[suffix]:
            raise ValueError(f"不正なタイル: {image.size} {image.format}")
        return np.asarray(image.convert("RGB"))


class Source:
    """Keep two TLS connections at most. Throttle starts globally, including retries."""

    def __init__(self, args):
        self.offline = args.offline
        self.interval = max(0.15, args.interval)
        self.pool = local()
        self.lock = Lock()
        self.next_time = 0
        self.records = {}

    def _request(self, dest):
        rel = dest.relative_to(CACHE).as_posix()
        for attempt in range(4):
            with self.lock:
                sleep(max(0, self.next_time - monotonic()))
                self.next_time = monotonic() + self.interval
            if not hasattr(self.pool, "connection"):
                self.pool.connection = HTTPSConnection(HOST, timeout=15)
            conn = self.pool.connection
            try:
                conn.request("GET", "/xyz/" + rel, headers={"User-Agent": "Peaklapse/1.0 (local terrain preparation)"})
                response = conn.getresponse()
                body = response.read()
                dest.parent.mkdir(parents=True, exist_ok=True)
                if response.status in (404, 410):
                    dest.with_suffix(".missing").touch()
                    return None
                if response.status == 200:
                    image = read_image(body, dest.suffix)
                    temp = dest.with_suffix(dest.suffix + ".tmp")
                    temp.write_bytes(body)
                    temp.replace(dest)
                    return image
                if response.status in (429, 503):
                    delay = response.getheader("Retry-After", "")
                    with self.lock:
                        self.next_time = monotonic() + (int(delay) if delay.isdecimal() else 10)
                raise OSError(f"HTTP {response.status} {rel}")
            except (HTTPException, OSError, ValueError) as error:
                conn.close()
                if attempt == 3:
                    raise
                print(f"再試行 {attempt + 1}: {rel} {error}", flush=True)
                sleep(2 ** attempt)

    @lru_cache(maxsize=100)
    def get(self, layer, tile):
        dest = path(layer, tile)
        missing = dest.with_suffix(".missing")
        image = None
        if dest.exists():
            try:
                image = read_image(dest.read_bytes(), dest.suffix)
            except (ValueError, OSError):
                if self.offline:
                    raise
        if image is None and not (missing.exists() and (self.offline or time() - missing.stat().st_mtime < 86400)):
            if self.offline:
                raise FileNotFoundError(dest)
            image = self._request(dest)
        entry = dest if image is not None else missing
        self.records[dest.relative_to(CACHE).as_posix()] = {
            "fetchedAt": timestamp(entry.stat().st_mtime), "missing": image is None,
        }
        return image

    def run(self, fn, tiles, label):
        with ThreadPoolExecutor(max_workers=2) as executor:
            try:
                for count, _ in enumerate(executor.map(fn, tiles), start=1):
                    if count == len(tiles) or count % 50 == 0:
                        print(f"{label} {count}/{len(tiles)}", flush=True)
            except BaseException:
                executor.shutdown(cancel_futures=True)
                raise
