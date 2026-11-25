"""Data tests. The in-browser render test is test_render.js (run: node test_render.js).

Run: python3 test_map.py
"""
import json
import math
import unittest

from fetch_data import simplify


def distance_m(a, b):
    """Great-circle (haversine) distance in metres between two (lat, lon) points."""
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 2 * 6371000 * math.asin(math.sqrt(h))


class TestSimplify(unittest.TestCase):
    """Unit test of the OSM -> map conversion, using fake input (no network)."""

    def test_filters_and_shapes(self):
        raw = {"elements": [
            {"type": "node", "id": 1, "lat": 35.68, "lon": 139.76,
             "tags": {"amenity": "restaurant", "name": "A", "diet:gluten_free": "yes"}},
            {"type": "way", "id": 2, "center": {"lat": 35.681, "lon": 139.767},
             "tags": {"amenity": "cafe", "name": "B", "diet:gluten_free": "only"}},
            {"type": "node", "id": 3, "lat": 35.68, "lon": 139.76,  # a pharmacy: not food
             "tags": {"amenity": "pharmacy", "name": "C", "diet:gluten_free": "yes"}},
            {"type": "node", "id": 1, "lat": 35.68, "lon": 139.76,  # duplicate of A
             "tags": {"amenity": "restaurant", "name": "A", "diet:gluten_free": "yes"}},
        ]}
        places = simplify(raw)
        self.assertEqual([p["name"] for p in places], ["B", "A"])  # "only" sorts first
        self.assertEqual(places[0]["lat"], 35.681)                   # way centre used


class TestDataFile(unittest.TestCase):
    """Checks on the real downloaded restaurants.json."""

    @classmethod
    def setUpClass(cls):
        with open("restaurants.json", encoding="utf-8") as f:
            cls.data = json.load(f)

    def test_has_places(self):
        self.assertGreater(len(self.data["places"]), 0)

    def test_all_within_radius(self):
        for p in self.data["places"]:
            d = distance_m(self.data["center"], (p["lat"], p["lon"]))
            self.assertLessEqual(d, self.data["radius_m"] + 50, p["name"])

    def test_valid_levels_and_no_duplicates(self):
        names = [p["name"] for p in self.data["places"]]
        self.assertEqual(len(names), len(set(names)))
        for p in self.data["places"]:
            self.assertIn(p["gluten_free"], {"only", "yes", "limited"})

    def test_every_place_is_sourced(self):
        """Hand-researched entries must cite where the claim came from."""
        for p in self.data["places"]:
            if "osm_url" not in p:
                self.assertTrue(p.get("sources"), f"{p['name']} has no source")

    def test_pins_do_not_overlap(self):
        """Two pins within 15 m would hide each other; likely a copy-paste error."""
        ps = self.data["places"]
        for i, a in enumerate(ps):
            for b in ps[i + 1:]:
                self.assertGreater(distance_m((a["lat"], a["lon"]), (b["lat"], b["lon"])), 15,
                                   f"{a['name']} / {b['name']}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
