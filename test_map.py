"""Tests: (1) the data file is sane, (2) the map actually renders pins in a real browser.

Run: python3 test_map.py
"""
import functools
import http.server
import json
import math
import threading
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
        urls = [p["osm_url"] for p in self.data["places"]]
        self.assertEqual(len(urls), len(set(urls)))
        for p in self.data["places"]:
            self.assertIn(p["gluten_free"], {"only", "yes", "limited"})


class TestMapRenders(unittest.TestCase):
    """Open index.html in headless Chromium and count the pins Leaflet drew."""

    def test_pins_render(self):
        from playwright.sync_api import sync_playwright
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=".")
        handler.log_message = lambda *a: None
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                page = browser.new_page(viewport={"width": 1000, "height": 750})
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.goto(f"http://127.0.0.1:{server.server_port}/index.html")
                page.wait_for_selector("#count:has-text('places')", timeout=15000)
                page.wait_for_timeout(2500)  # let map tiles finish loading
                # Each circleMarker is one SVG <path>; +2 for the station dot and radius ring.
                paths = page.locator(".leaflet-overlay-pane path").count()
                self.assertEqual(paths, len(json.load(open("restaurants.json"))["places"]) + 2)
                self.assertEqual(errors, [])
                page.screenshot(path="screenshot.png")
                # Click the first restaurant pin and check its popup opens.
                page.locator(".leaflet-overlay-pane path").nth(2).click(force=True)
                page.wait_for_selector(".leaflet-popup-content", timeout=5000)
                browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    unittest.main(verbosity=2)
