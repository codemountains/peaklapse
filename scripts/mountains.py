"""Import the pinned MountainSet JP release and join Peaklapse's terrain settings."""
from __future__ import annotations

import argparse
import csv
from hashlib import sha256
from io import StringIO
import json
import math
from pathlib import Path
import re
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
RELEASE = json.loads((ROOT / "src/utils/geo/release.json").read_text("utf8"))
VERSION = RELEASE["version"]
URL = f"https://github.com/codemountains/mountainset-jp/releases/download/{VERSION}/"
DIGESTS = {
    "mountains.csv": "2d455d826b5e272b5840fd128e08f3c189921b46e6afcc8534542a617e705f2e",
    "metadata.json": "92b14911fc01b1b33b28fcf9e40b49a2aea44925e75e4266c82e785fe70c3e71",
    "LICENSE": "9d82de1c24a4d470fca67175a9b3a8d3c65df4f2a0489803f52b30fbb15b8c56",
}
MASTER_SHA256 = "67d0b8a730297900230f135abdac0a79b9fa6e316f0e8539641ef65a2d1b3021"
COUNTS = RELEASE["counts"]
MASTER = Path(f"public/mountainset-jp/{VERSION}.json")
LICENSE = MASTER.with_name("LICENSE.txt")
REGIONS = Path("src/utils/geo/areas.json")
PREVIEW = ROOT / ".cache" / "mountainset-jp" / "preview"
FIELDS = {"id": "mountain_id", "name": "name_ja", "reading": "readings", "aliases": "aliases",
          "romaji": "romaji", "prefectures": "prefectures", "region": "areas"}


def check_digest(data, expected, name):
    if sha256(data).hexdigest() != expected:
        raise ValueError(f"{name}: SHA-256 が一致しません")


def download(name):
    with urlopen(URL + name, timeout=60) as response:
        data = response.read()
    check_digest(data, DIGESTS[name], name)
    return data


def convert(data, metadata):
    if (metadata.get("version") != VERSION or metadata.get("schema_version") != RELEASE["schema_version"]
            or any(metadata.get(key) != value for key, value in COUNTS.items())):
        raise ValueError("MountainSet JP のバージョン・スキーマ・集計を確認してください")
    rows = csv.DictReader(StringIO(data.decode("utf-8-sig")), strict=True)
    columns = rows.fieldnames or []
    required = set(FIELDS.values()) | {"longitude", "latitude", "elevation_m", "point_type"}
    if len(columns) != len(set(columns)) or not required.issubset(columns):
        raise ValueError("CSV の列が重複または不足しています")
    records, ids = [], set()
    for row in rows:
        if None in row or None in row.values() or row["point_type"] not in ("summit", "representative"):
            raise ValueError(f"不正な行: {rows.line_num}")
        point = {key: row[column] for key, column in FIELDS.items()}
        point.update(lat=float(row["latitude"]), lon=float(row["longitude"]),
                     elevation=int(row["elevation_m"]), representative=row["point_type"] == "representative")
        if (not re.fullmatch(r"mountain-\d{6}", point["id"]) or point["id"] in ids
                or not all(point[k].strip() for k in ("name", "reading", "romaji", "prefectures"))
                or not (20 <= point["lat"] <= 46 and 122 <= point["lon"] <= 154)
                or not (0 <= point["elevation"] <= 4000)):
            raise ValueError(f"不正な地点: {rows.line_num}")
        ids.add(point["id"])
        records.append(point)
    if len(records) != COUNTS["points"] or sum(p["representative"] for p in records) != COUNTS["representatives"]:
        raise ValueError("地点数が一致しません")
    return records


def distance(point, centre):
    # Same local ground scale as geoToWorld and the GSI tile planner.
    lat = math.radians(centre["lat"])
    z = math.asinh(math.tan(lat)) - math.asinh(math.tan(math.radians(point["lat"])))
    return math.hypot(z, math.radians(point["lon"] - centre["lon"])) * 6378.137 * math.cos(lat)


def build_regions(records):
    settings = json.loads((ROOT / "scripts/areas.json").read_text("utf8"))
    points = {p["id"]: p for p in records}
    assigned = set()
    reserved = {"custom", "imagery", "noise", "terrain"}
    if not settings:
        raise ValueError("山域を指定してください")
    for area in settings:
        key = area["id"]
        if key in reserved or not re.fullmatch("[a-z][a-z0-9-]*", key):
            raise ValueError(f"不正または重複した山域ID: {key}")
        reserved.add(key)
        # Preserve the existing URL of the original Yari assets.
        area["assetPath"] = "" if key == "yari" else key + "/"
        if not area["featured"] or not set(area["featured"]).issubset(points):
            raise ValueError(f"主要峰の地点IDを確認してください: {key}")
        featured = [points[key] for key in area["featured"]]
        if (not 0 < area["searchRadiusKm"] <= area["radiusKm"] <= 200
                or len(set(area["featured"])) != len(featured)
                or any(p["representative"] or distance(p, featured[0]) > area["searchRadiusKm"]
                       or p["id"] in assigned for p in featured)):
            raise ValueError(f"山域の範囲と主要峰を確認してください: {area['id']}")
        area["peaks"] = featured
        assigned.update(area["featured"])
    for p in records:
        if p["id"] in assigned:
            continue
        candidates = [area for area in settings if distance(p, area["peaks"][0]) <= area["searchRadiusKm"]]
        if candidates:
            nearest = min(candidates, key=lambda area: distance(p, area["peaks"][0]))
            nearest["peaks"].append(p)
    return settings


def encode(obj):
    return (json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.read_bytes() == data:
        return
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_bytes(data)
    temp.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["update", "validate", "regions"])
    parser.add_argument("--write", action="store_true", help="確認済みの更新を反映")
    args = parser.parse_args()
    if args.command == "update":
        metadata = json.loads(download("metadata.json"))
        records = convert(download("mountains.csv"), metadata)
        # One point per line makes release changes reviewable in a diff.
        master = b"[\n" + b",\n".join(encode(p).rstrip() for p in records) + b"\n]\n"
        license_text = download("LICENSE")
        base = ROOT if args.write else PREVIEW
    else:
        master = (ROOT / MASTER).read_bytes()
        license_text = (ROOT / LICENSE).read_bytes()
        check_digest(license_text, DIGESTS["LICENSE"], LICENSE)
        records = json.loads(master)
        base = ROOT
    print(f"{VERSION}  {len(records)} 地点  SHA-256 {sha256(master).hexdigest()}")
    if args.command != "update" or args.write:
        check_digest(master, MASTER_SHA256, MASTER)
    areas = build_regions(records)
    regional = (json.dumps(areas, ensure_ascii=False, allow_nan=False, indent=2) + "\n").encode()
    for area in areas:
        print(area["name"], len(area["peaks"]), "地点")
    if args.command == "validate":
        if regional != (ROOT / REGIONS).read_bytes():
            raise ValueError("地域データを pnpm mountains regions で再生成してください")
        return
    if args.command == "update":
        write(base / MASTER, master)
        write(base / LICENSE, license_text)
    write(base / REGIONS, regional)
    print(f"出力先 {base}")


if __name__ == "__main__":
    main()
