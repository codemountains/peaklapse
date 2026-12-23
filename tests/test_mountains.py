"""Exercise the MountainSet JP importer without contacting the release server."""
from contextlib import redirect_stdout
import csv
from hashlib import sha256
from io import BytesIO, StringIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import mountains as m


COUNTS = {"points": 2, "summits": 1, "representatives": 1, "missing_elevations": 0}
METADATA = {"version": m.VERSION, "schema_version": 1, **COUNTS}
# Deliberately reorder columns, add a future field and include a quoted comma.
CSV = """\ufeffname_ja,latitude,longitude,extra,mountain_id,point_type,readings,romaji,aliases,prefectures,elevation_m,areas
山頂,36,137,_,mountain-000001,summit,さんちょう,Sancho,"山,峰",長野県,3100,山域
山頂,36.01,137,_,mountain-000002,representative,さんちょう,Sancho,,長野県,0,
"""


def cli(*args):
    with patch.object(sys, "argv", ["mountains.py", *args]), redirect_stdout(StringIO()):
        m.main()


@patch.dict(m.COUNTS, COUNTS)
class ImportTests(unittest.TestCase):
    def test_columns_by_name_and_zero_elevation(self):
        summit, other = m.convert(CSV.encode(), METADATA)
        self.assertEqual((summit["lat"], summit["lon"], summit["aliases"]), (36, 137, "山,峰"))
        self.assertFalse(summit["representative"])
        self.assertTrue(other["representative"])
        self.assertEqual(other["elevation"], 0)
        self.assertNotEqual(summit["id"], other["id"])

    def test_rejects_bad_columns_rows_and_points(self):
        for before, after in [
            ("extra", "latitude"), ("latitude", "other"), ("3100,山域", "3100"),
            ("3100,山域", "3100,山域,_"), ('"山,峰"', '"山,峰'), ("000002", "000001"),
            ("000002", "x2"), (",0,", ",,"), ("3100", "-1"), ("36.01", "nan"),
            ("137", "200"), ("さんちょう", " "), ("representative", "unknown"),
            ("representative", "summit"),
        ]:
            with self.subTest(before=before, after=after), self.assertRaises((ValueError, csv.Error)):
                m.convert(CSV.replace(before, after).encode(), METADATA)

    def test_rejects_different_release_schema_or_counts(self):
        for change in [{"version": "latest"}, {"schema_version": 2}, {"points": 3}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                m.convert(CSV.encode(), {**METADATA, **change})

    def test_invalid_regions_cannot_replace_another_area(self):
        records = m.convert(CSV.encode(), METADATA)
        area = {"id": "sample", "name": "山域", "radiusKm": 20, "searchRadiusKm": 5,
                "featured": ["mountain-000001"]}
        for change in [{"id": "../terrain"}, {"id": "imagery"}, {"featured": []},
                       {"featured": ["mountain-000002"]}, {"featured": ["mountain-999999"]},
                       {"searchRadiusKm": 21}]:
            with self.subTest(change=change), patch.object(Path, "read_text", return_value=json.dumps([
                    {**area, **change}])):
                with self.assertRaises(ValueError):
                    m.build_regions(records)

    def test_preview_is_separate_and_failed_update_preserves_reviewed_files(self):
        files = {"metadata.json": m.encode(METADATA), "mountains.csv": CSV.encode(), "LICENSE": b"test"}
        digests = {name: sha256(data).hexdigest() for name, data in files.items()}

        def fetch(url, timeout):
            self.assertTrue(url.startswith(m.URL))
            return BytesIO(files[url[len(m.URL):]])

        with TemporaryDirectory() as folder, patch.dict(m.DIGESTS, digests):
            root = Path(folder)
            paths = [m.MASTER, m.LICENSE, m.REGIONS]
            for path in paths:
                m.write(root / path, b"reviewed")
            m.write(root / "scripts/areas.json", m.encode([{
                "id": "test", "name": "山域", "radiusKm": 20, "searchRadiusKm": 5,
                "featured": ["mountain-000001"],
            }]))
            with patch.multiple(m, ROOT=root, PREVIEW=root / "preview", urlopen=fetch):
                cli("update")
                self.assertTrue(all((m.PREVIEW / path).is_file() for path in paths))
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    cli("update", "--write")  # Preview is not the pinned master.
                with patch.object(m, "urlopen", side_effect=TimeoutError), self.assertRaises(TimeoutError):
                    cli("update", "--write")
                with patch.dict(files, LICENSE=b"changed"), self.assertRaisesRegex(ValueError, "LICENSE.*SHA-256"):
                    cli("update", "--write")
                for path in paths:
                    self.assertEqual((root / path).read_bytes(), b"reviewed")
                digest = sha256((m.PREVIEW / m.MASTER).read_bytes()).hexdigest()
                with patch.object(m, "MASTER_SHA256", digest):
                    cli("update", "--write")
                    cli("validate")
                    (root / m.REGIONS).write_bytes(b"[]")
                    with self.assertRaises(ValueError):
                        cli("validate")


class OfflineTests(unittest.TestCase):
    def test_checked_in_release_and_regions_validate_without_downloads(self):
        with patch.object(m, "urlopen", side_effect=AssertionError("unexpected download")):
            cli("validate")
        master = json.loads((m.ROOT / m.MASTER).read_bytes())
        self.assertEqual(len(master), m.COUNTS["points"])
        self.assertEqual(len({p["id"] for p in master}), len(master))
        self.assertEqual(sum(p["representative"] for p in master), m.COUNTS["representatives"])
