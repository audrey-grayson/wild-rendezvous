"""Turn extracted F9 rows + T-100 + airport coordinates into compact JSON for the site.

Usage: build_data.py CSV_DIR AIRPORTS_CSV OUTDIR T100_ZIP...

m01..m12.json  for each calendar month (latest year available):
               route -> 7 weekday slots (Mon first) -> 0 or [percent of that weekday flown, flights]
               flights come from the most recent flown date: [dep, arr, minutes], local clock minutes
intl.json      route -> 12 monthly departure counts (BTS publishes no days or times for these)
airports.json  code -> [lat, lon, city, metro id]
meta.json      which month is newest, and which source month backs each calendar month
"""
import csv, datetime as dt, glob, io, json, os, sys, zipfile
from collections import defaultdict

METROS = {
    "NYC": ("New York", "JFK LGA EWR ISP"), "CHI": ("Chicago", "ORD MDW"),
    "WAS": ("Washington / Baltimore", "DCA IAD BWI"), "BAY": ("San Francisco Bay", "SFO OAK SJC"),
    "LAX": ("Los Angeles", "LAX ONT SNA BUR LGB"), "HOU": ("Houston", "IAH HOU"),
    "DFW": ("Dallas / Fort Worth", "DFW DAL"), "MIA": ("Miami / Fort Lauderdale", "MIA FLL"),
    "SEA": ("Seattle", "SEA PAE"),
}
AIRPORT_METRO = {a: (m, n) for m, (n, codes) in METROS.items() for a in codes.split()}
CITY = {"PUJ": "Punta Cana", "SJO": "San José, Costa Rica", "SXM": "St. Maarten", "STT": "St. Thomas",
        "STX": "St. Croix", "LIR": "Liberia, Costa Rica", "SJU": "San Juan", "MBJ": "Montego Bay",
        "TTN": "Trenton", "CVG": "Cincinnati", "RDU": "Raleigh / Durham", "MSP": "Minneapolis / St. Paul",
        "MDT": "Harrisburg", "SJD": "Los Cabos", "SDQ": "Santo Domingo", "SAL": "San Salvador",
        "SRQ": "Sarasota", "TYS": "Knoxville", "XNA": "Northwest Arkansas", "STL": "St. Louis", "AUA": "Aruba",
        "PLS": "Turks & Caicos", "STI": "Santiago, Dominican Republic"}

# West Palm Beach changed code in 2026, so a 12-month window contains both.
RENAMED = {"PBI": "DJT"}

def route_key(r):
    o, d = r.get("Origin") or r["ORIGIN"], r.get("Dest") or r["DEST"]
    return RENAMED.get(o, o) + "-" + RENAMED.get(d, d)

def mins(s):
    s = s.zfill(4)
    return (int(s[:2]) * 60 + int(s[2:])) % 1440

def month_days(y, m):
    d, n = dt.date(y, m, 1), defaultdict(int)
    while d.month == m:
        n[d.weekday()] += 1
        d += dt.timedelta(1)
    return n

def build_month(path, y, m):
    days = defaultdict(lambda: defaultdict(set))  # route -> date -> flights
    for r in csv.DictReader(open(path, encoding="utf-8")):
        if not r["CRSDepTime"] or not r["CRSElapsedTime"]:
            continue
        days[route_key(r)][r["FlightDate"]].add(
            (mins(r["CRSDepTime"]), mins(r["CRSArrTime"]), round(float(r["CRSElapsedTime"]))))
    total, out = month_days(y, m), {}
    for route in sorted(days):
        slots = [0] * 7
        for wd in range(7):
            flown = sorted(d for d in days[route] if dt.date.fromisoformat(d).weekday() == wd)
            if flown:
                slots[wd] = [round(100 * len(flown) / total[wd]), sorted(days[route][flown[-1]])]
        out[route] = slots
    return out

def main():
    csv_dir, airports_csv, outdir, *t100 = sys.argv[1:]
    os.makedirs(outdir, exist_ok=True)
    newest = {}
    for p in glob.glob(os.path.join(csv_dir, "*.csv")):
        y, m = map(int, os.path.splitext(os.path.basename(p))[0].split("_"))
        if m not in newest or y > newest[m][0]:
            newest[m] = (y, p)
    if len(newest) != 12:
        sys.exit(f"need all 12 calendar months, have {sorted(newest)}")
    dump = lambda n, o: json.dump(o, open(os.path.join(outdir, n), "w", encoding="utf-8"),
                                  separators=(",", ":"), ensure_ascii=False)
    codes, sources = set(), {}
    for m, (y, p) in sorted(newest.items()):
        routes = build_month(p, y, m)
        if len(routes) < 100:
            sys.exit(f"{y}-{m}: only {len(routes)} routes, refusing to publish")
        codes |= {c for r in routes for c in r.split("-")}
        dump(f"m{m:02}.json", routes)
        sources[m] = f"{y}-{m:02}"

    counts = defaultdict(float)
    for z in t100:
        with zipfile.ZipFile(z) as zf:
            name = next(n for n in zf.namelist() if n.endswith(".csv"))
            for r in csv.DictReader(io.TextIOWrapper(zf.open(name), encoding="latin-1")):
                if r["UNIQUE_CARRIER"] == "F9":
                    counts[route_key(r), int(r["YEAR"]), int(r["MONTH"])] += float(r["DEPARTURES_PERFORMED"])
    latest = {}
    for _, y, m in counts:
        latest[m] = max(y, latest.get(m, 0))
    intl = defaultdict(lambda: [0] * 12)
    for (route, y, m), n in counts.items():
        if y == latest[m] and n >= 4:  # fewer is a charter or diversion
            intl[route][m - 1] = round(n)
    dump("intl.json", dict(sorted(intl.items())))
    codes |= {c for r in intl for c in r.split("-")}

    airports = {}
    for r in csv.DictReader(open(airports_csv, encoding="utf-8")):
        c = r["iata_code"]
        if c in codes and r["type"] in ("large_airport", "medium_airport"):
            metro, city = AIRPORT_METRO.get(c, (c, CITY.get(c, r["municipality"].split(" (")[0])))
            airports[c] = [round(float(r["latitude_deg"]), 3), round(float(r["longitude_deg"]), 3), city, metro]
    if codes - set(airports):
        sys.exit(f"no coordinates for {codes - set(airports)}")
    dump("airports.json", dict(sorted(airports.items())))
    dump("meta.json", {"recent": max(sources.values()), "sources": sources,
                       "intl": {m: f"{y}-{m:02}" for m, y in sorted(latest.items())}})
    print(len(airports), "airports,", len(intl), "international routes, newest", max(sources.values()))

if __name__ == "__main__":
    main()
