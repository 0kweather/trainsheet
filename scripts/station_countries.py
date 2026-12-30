"""Which country a station is in, where that isn't its railroad's own: SNCF
runs to Barcelona, Milan and Frankfurt, ÖBB to Venice. A station's page names
its country when the railroad publishes no city (js/app.js), so
build_stations.py ends each row with the country's code:

    "ES"  in that country, not the railroad's
    ""    too near a border to say, so its page names none
    none  (no such field) in the railroad's own country

    python3 scripts/station_countries.py   # mark the files as they are

Borders are Natural Earth's 1:10m (public domain), drawn to a kilometer or
so, and a few off in places. So a station the map puts just over the border
isn't trusted to be: within NEAR km there's no telling, and up to FAR km it
takes a station of that country's own railroads at the same spot to agree.
"""
import json, math, pathlib
from collections import defaultdict

from build_overview import railroads
from feeds import get_raw, read_split, write_split

BORDERS = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_0_countries.geojson"
NEAR, FAR = 2, 5   # km from the railroad's own country
SAME = 0.5         # km: two railroads' stations at one spot
FIELD = 11         # the country's place in a row, after the time zone
KM = 111.2         # a degree of latitude


class Borders:
    """Every country's outline, its edges kept by the tenth of a degree of
    latitude they cross, so a look-up reads only those near it."""

    def __init__(self, geojson):
        self.bands = defaultdict(list)  # latitude band -> [(country, lon, lat, lon, lat)]
        for f in geojson["features"]:
            p, g = f["properties"], f["geometry"]
            code = p["ISO_A2_EH"] if p["ISO_A2_EH"] != "-99" else p["ISO_A2"]
            for polygon in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
                for ring in polygon:
                    for a, b in zip(ring, ring[1:]):
                        lo, hi = sorted((a[1], b[1]))
                        for band in range(math.floor(lo * 10), math.floor(hi * 10) + 1):
                            self.bands[band].append((code, a[0], a[1], b[0], b[1]))

    def at(self, lat, lon):
        """The country at a point, or None (at sea, or off a coarse coast)."""
        inside = set()
        for code, ax, ay, bx, by in self.bands[math.floor(lat * 10)]:
            if (ay > lat) != (by > lat) and lon < (bx - ax) * (lat - ay) / (by - ay) + ax:
                inside ^= {code}
        return next(iter(inside), None)

    def km_to(self, lat, lon, country):
        """Kilometers to a country's border, or infinity past some ten."""
        k, best, middle = math.cos(math.radians(lat)), math.inf, math.floor(lat * 10)
        for band in (middle - 1, middle, middle + 1):
            for code, ax, ay, bx, by in self.bands[band]:
                if code != country:
                    continue
                ax, ay, bx, by = (ax - lon) * k, ay - lat, (bx - lon) * k, by - lat
                dx, dy = bx - ax, by - ay
                t = max(0, min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) or 1)))
                best = min(best, math.hypot(ax + t * dx, ay + t * dy) * KM)
        return best


def mark(stations, borders):
    """Ends the rows of build_stations.py's {railroad: rows} with their
    country where it isn't the railroad's; returns how many it marked."""
    home, _ = railroads()
    spots = defaultdict(list)  # hundredths of a degree -> [(country, lat, lon)]
    for agency, rows in stations.items():
        for row in rows:
            spots[(round(row[2] * 100), round(row[3] * 100))].append((home.get(agency), row[2], row[3]))

    def agreed(lat, lon, country):
        y, x = round(lat * 100), round(lon * 100)
        return any(c == country and math.hypot(a - lat, (o - lon) * math.cos(math.radians(lat))) * KM <= SAME
                   for dy in (-1, 0, 1) for dx in (-1, 0, 1) for c, a, o in spots.get((y + dy, x + dx), ()))

    marked = 0
    for agency, rows in stations.items():
        own = home.get(agency)
        for row in rows:
            del row[FIELD:]
            if not own or row[5]:  # it has its city
                continue
            country = borders.at(row[2], row[3])
            if country in (own, None):
                continue
            km = borders.km_to(row[2], row[3], own)
            row.append(country if km > FAR or (km > NEAR and agreed(row[2], row[3], country)) else "")
            marked += 1
    return marked


def load_borders():
    return Borders(json.loads(get_raw(BORDERS, attempts=3)))


if __name__ == "__main__":
    data = read_split("stations.json")
    print(f"{mark(data, load_borders())} stations outside their railroad's country, or too near a border to say")
    write_split("stations.json", data)
