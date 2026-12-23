"""Run with python -m unittest discover -s tests -p 'test_*.py'."""
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from download_dem import decode, elevation
from generate_terrain import heights
from generate_textures import photomosaic
from gsi import ASSETS, LEVELS, ORIGIN, PROJECT, Tile, plan, xyz


class SourceTests(unittest.TestCase):
    def test_png_no_data_negative_and_range(self):
        rgb = np.array([[[0, 0, 0], [0, 2, 0], [128, 0, 0], [255, 255, 255],
                         [127, 255, 255], [128, 0, 1]]], dtype=np.uint8)
        np.testing.assert_allclose(decode(rgb), [[0, 5.12, np.nan, -0.01, 83886.07, -83886.07]])

    def test_priority_preserves_valid_values_and_only_fills_holes(self):
        calls = []

        def get(layer, _):
            calls.append(layer)
            rgb = np.full((256, 256, 3), (128, 0, 0), dtype=np.uint8)
            if layer == LEVELS[1]:
                return None
            index = LEVELS.index(layer)
            rgb[:, :256 if index == 3 else index + 1] = (0, 0, index + 1)
            return rgb

        actual = elevation(SimpleNamespace(get=get), Tile(14, 0, 0))
        np.testing.assert_allclose(actual[0, :4], [0.01, 0.03, 0.03, 0.04])
        self.assertEqual(calls, list(LEVELS))

    def test_dem10b_uses_correct_parent_quadrant(self):
        def get(layer, tile):
            if layer != "dem_png":
                return None
            self.assertEqual(tile, Tile(14, 10, 10))
            rgb = np.zeros((256, 256, 3), dtype=np.uint8)
            rgb[128:, :128, 2] = 100
            return rgb

        actual = elevation(SimpleNamespace(get=get), Tile(15, 20, 21))
        self.assertAlmostEqual(actual[128, 128], 1)

    def test_shared_stencil_and_oversampled_corners(self):
        tile = Tile(15, 0, 0)
        east = tile.offset(1, 0)
        field = {tile: np.tile(np.arange(256) + 0.5, (256, 1)),
                 east: np.tile(np.arange(256) + 256.5, (256, 1))}
        west_grid, east_grid = heights(tile, field), heights(east, field)
        self.assertEqual(west_grid.shape, (131, 131))
        # The central-difference stencil never reads the four exterior corners.
        np.testing.assert_array_equal(west_grid[1:-1, -3:], east_grid[1:-1, :3])
        np.testing.assert_array_equal(west_grid[1, -3:], [254, 256, 258])
        fine = heights(tile, field, fine=True)
        self.assertEqual(fine.shape, (259, 259))
        np.testing.assert_array_equal(west_grid[1:-1, 1:-1], fine[1:-1:2, 1:-1:2])

    def test_missing_interior_fails_instead_of_inventing_a_mountain(self):
        tile = Tile(10, 1, 1)
        with self.assertRaises(ValueError):
            heights(tile, {tile: np.full((256, 256), np.nan)})

    def test_source_quadrants_for_imagery(self):
        def image(t):
            return Image.new("RGB", (256, 256), (t.x, t.y, 0))

        result = photomosaic(Tile(15, 5, 6), 17, image)
        self.assertEqual(result.size, (1024, 1024))
        self.assertEqual(result.getpixel((0, 0)), (20, 24, 0))
        self.assertEqual(result.getpixel((1023, 1023)), (23, 27, 0))

    def test_small_area_and_complete_quadtree(self):
        options = SimpleNamespace(lat=ORIGIN[0], lon=ORIGIN[1], radius=0.5, max_zoom=12)
        with patch("gsi.HTTPSConnection") as connection:
            small = plan(options)
            connection.assert_not_called()
        options.radius, options.max_zoom = 50, 16
        full = set(plan(options))
        self.assertTrue(set(small) < full)
        for tile in full:
            if tile.z > 10:
                self.assertIn(tile.parent(), full)
                self.assertTrue(set(tile.parent().children()) <= full)


@unittest.skipUnless((ASSETS / "terrain/manifest.json").is_file(), "prepare assets first")
class GeneratedTests(unittest.TestCase):
    def test_layout_shared_samples_and_summit(self):
        data = json.loads((ASSETS / "terrain/manifest.json").read_text("utf8"))
        field = {}
        for meta in data["tiles"]:
            tile = Tile(meta["z"], meta["x"], meta["y"])
            path = ASSETS / "terrain" / f"{tile.key()}.bin"
            grid = np.fromfile(path, dtype="<f4").reshape(131, 131)
            self.assertTrue(np.isfinite(grid).all(), tile)
            self.assertEqual(float(grid.min()), meta["min"])
            self.assertEqual(float(grid.max()), meta["max"])
            field[tile] = grid
            with Image.open(ASSETS / "imagery" / f"{tile.key()}.jpg") as image:
                self.assertEqual(image.size, (meta["res"] + 2 * data["gutter"],) * 2)
                image.verify()
        for tile, grid in field.items():
            east, south = field.get(tile.offset(1, 0)), field.get(tile.offset(0, 1))
            if east is not None:
                np.testing.assert_array_equal(grid[1:-1, -3:], east[1:-1, :3])
            if south is not None:
                np.testing.assert_array_equal(grid[-3:, 1:-1], south[:3, 1:-1])
        if (data["lat"], data["lon"]) == ORIGIN:
            z = max(t.z for t in field)
            x, y, _ = xyz(*ORIGIN, z)
            if z >= 15:
                self.assertAlmostEqual(field[Tile(z, int(x), int(y))].max(), 3180, delta=6)

    def test_twelve_summits_against_gsi_spot_heights(self):
        data = json.loads((ASSETS / "terrain/manifest.json").read_text("utf8"))
        if ((data["lat"], data["lon"]) != ORIGIN or data["radiusKm"] < 15
                or max(t["z"] for t in data["tiles"]) < 15):
            self.skipTest("Full Japanese Alps data required")
        available = {Tile(t["z"], t["x"], t["y"]) for t in data["tiles"]}
        peaks = json.loads((PROJECT / "src/utils/geo/peaks.json").read_text("utf8"))
        self.assertEqual(len(peaks), 12)
        offsets = np.arange(-1, 130) / 128
        for name, m, s, em, es, height in peaks:
            with self.subTest(summit=name):
                # Gazetteer coordinates are rounded to whole arcseconds.
                for z in (16, 15):
                    tx, ty, width = xyz(36 + m / 60 + s / 3600, 137 + em / 60 + es / 3600, z)
                    tile = Tile(z, int(tx), int(ty))
                    if tile in available:
                        break
                self.assertIn(tile, available)
                path = ASSETS / "terrain" / f"{tile.key()}.bin"
                grid = np.fromfile(path, dtype="<f4").reshape(131, 131)
                dist = np.hypot(offsets + tile.x - tx, (offsets + tile.y - ty)[:, None]) * width
                self.assertAlmostEqual(float(np.max(grid[dist < 70])), height, delta=6)


if __name__ == "__main__":
    unittest.main()
