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
from gsi import AREAS, ASSETS, LEVELS, SEGMENTS, Tile, parse_args, plan, xyz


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
        for key in AREAS:
            with self.subTest(area=key), patch("gsi.HTTPSConnection") as connection:
                small = plan(parse_args(["--area", key, "--radius", "0.5", "--max-zoom", "12"]))
                full = set(plan(parse_args(["--area", key])))
                connection.assert_not_called()
                self.assertTrue(set(small) < full)
                for tile in full:
                    if tile.z > 10:
                        self.assertIn(tile.parent(), full)
                        self.assertTrue(set(tile.parent().children()) <= full)

    def test_custom_coordinates_cannot_overwrite_area_assets(self):
        paths = {parse_args(["--area", key]).assets for key in AREAS}
        self.assertEqual(len(paths), len(AREAS))
        self.assertNotIn(parse_args(["--area", "fuji", "--lat", "35"]).assets, paths)


class GeneratedTests(unittest.TestCase):
    def test_layout_and_shared_samples(self):
        for key, area in AREAS.items():
            with self.subTest(area=key):
                assets = ASSETS / area["assetPath"]
                data = json.loads((assets / "terrain/manifest.json").read_text("utf8"))
                origin = area["peaks"][0]
                self.assertEqual((data["lat"], data["lon"]), (origin["lat"], origin["lon"]))
                self.assertEqual(data["radiusKm"], area["radiusKm"])
                self.assertEqual(data["segments"], SEGMENTS)
                self.assertEqual(data["border"], 1)
                field = self.read_tiles(assets, data)
                self.assertEqual(len(field), len(data["tiles"]))
                self.assertEqual(set(field), set(plan(parse_args(["--area", key]))))
                for tile, grid in field.items():
                    east, south = field.get(tile.offset(1, 0)), field.get(tile.offset(0, 1))
                    if east is not None:
                        np.testing.assert_array_equal(grid[1:-1, -3:], east[1:-1, :3])
                    if south is not None:
                        np.testing.assert_array_equal(grid[-3:, 1:-1], south[:3, 1:-1])

    def read_tiles(self, assets, data):
        field = {}
        for meta in data["tiles"]:
            tile = Tile(meta["z"], meta["x"], meta["y"])
            path = assets / "terrain" / f"{tile.key()}.bin"
            grid = np.fromfile(path, dtype="<f4").reshape(SEGMENTS + 3, SEGMENTS + 3)
            self.assertTrue(np.isfinite(grid).all(), tile)
            self.assertEqual(float(grid.min()), meta["min"])
            self.assertEqual(float(grid.max()), meta["max"])
            field[tile] = grid
            with Image.open(assets / "imagery" / f"{tile.key()}.jpg") as image:
                self.assertEqual(image.size, (meta["res"] + 2 * data["gutter"],) * 2)
                self.assertEqual(image.format, "JPEG")
                image.load()
        return field

    def test_featured_summits_against_mountainset(self):
        featured = {peak_id for area in AREAS.values() for peak_id in area["featured"]}
        self.assertGreaterEqual(len(featured), 16)
        offsets = np.arange(SEGMENTS + 1) / SEGMENTS
        for key, area in AREAS.items():
            terrain = ASSETS / area["assetPath"] / "terrain"
            data = json.loads((terrain / "manifest.json").read_text("utf8"))
            available = {Tile(t["z"], t["x"], t["y"]) for t in data["tiles"]}
            peaks = {peak["id"]: peak for peak in area["peaks"]}
            self.assertIn(area["peaks"][0]["id"], area["featured"])
            for mountain_id in area["featured"]:
                with self.subTest(area=key, summit=mountain_id):
                    peak = peaks[mountain_id]
                    for z in (16, 15):
                        tx, ty, width = xyz(peak["lat"], peak["lon"], z)
                        tile = Tile(z, int(tx), int(ty))
                        if tile in available:
                            break
                    self.assertIn(tile, available)
                    grid = np.fromfile(terrain / f"{tile.key()}.bin", dtype="<f4")
                    surface = grid.reshape(SEGMENTS + 3, SEGMENTS + 3)[1:-1, 1:-1]
                    dist = np.hypot(offsets + tile.x - tx, (offsets + tile.y - ty)[:, None]) * width
                    highest = float(np.max(surface[dist < 70]))
                    # Tenshigatake's source DEM itself peaks at 1323.11 m within
                    # this radius, 6.89 m below the catalog's 1330 m spot height.
                    delta = 8 if mountain_id == "mountain-000399" else 6
                    self.assertAlmostEqual(highest, peak["elevation"], delta=delta)


if __name__ == "__main__":
    unittest.main()
