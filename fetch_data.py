"""Download gluten-free-tagged food places near Tokyo Station from OpenStreetMap.

Source: the Overpass API, a read-only query service for OpenStreetMap (OSM).
OSM contributors mark places with the tag `diet:gluten_free`:
  only    -> the whole menu is gluten-free
  yes     -> gluten-free options are offered
  limited -> a few gluten-free items
Output: restaurants.json, read by index.html.
"""
import json
import urllib.parse
import urllib.request

TOKYO_STATION = (35.6812, 139.7671)  # lat, lon
RADIUS_M = 2000                      # search radius in metres
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
FOOD_AMENITIES = {"restaurant", "cafe", "fast_food", "bar", "pub", "food_court", "ice_cream"}

QUERY = f"""
[out:json][timeout:60];
nwr(around:{RADIUS_M},{TOKYO_STATION[0]},{TOKYO_STATION[1]})["diet:gluten_free"~"^(only|yes|limited)$"];
out center tags;
"""


def fetch():
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    req = urllib.request.Request(OVERPASS_URL, data=body,
                                 headers={"User-Agent": "gluten-free-map-tutorial/1.0"})
    with urllib.request.urlopen(req, timeout=90) as resp:
        return json.load(resp)


def simplify(raw):
    """Turn raw OSM elements into a small, flat list the map can use."""
    places, seen = [], set()
    for el in raw.get("elements", []):
        tags = el.get("tags", {})
        if tags.get("amenity") not in FOOD_AMENITIES and "shop" not in tags:
            continue
        # Nodes have lat/lon; ways/relations (buildings) have a computed "center".
        lat = el.get("lat") or el.get("center", {}).get("lat")
        lon = el.get("lon") or el.get("center", {}).get("lon")
        key = (el["type"], el["id"])
        if lat is None or key in seen:
            continue
        seen.add(key)
        places.append({
            "name": tags.get("name:en") or tags.get("name") or "(unnamed)",
            "name_local": tags.get("name", ""),
            "lat": lat, "lon": lon,
            "gluten_free": tags["diet:gluten_free"],
            "cuisine": tags.get("cuisine", "").replace(";", ", ").replace("_", " "),
            "hours": tags.get("opening_hours", ""),
            "website": tags.get("website") or tags.get("contact:website", ""),
            "osm_url": f"https://www.openstreetmap.org/{el['type']}/{el['id']}",
        })
    order = {"only": 0, "yes": 1, "limited": 2}
    places.sort(key=lambda p: (order[p["gluten_free"]], p["name"]))
    return places


if __name__ == "__main__":
    places = simplify(fetch())
    with open("restaurants.json", "w", encoding="utf-8") as f:
        json.dump({"center": TOKYO_STATION, "radius_m": RADIUS_M, "places": places},
                  f, ensure_ascii=False, indent=1)
    print(f"Saved {len(places)} places to restaurants.json")
