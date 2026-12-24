"""Extract Frontier (F9) rows from BTS on-time zips. Usage: python -I extract.py OUTDIR ZIP..."""
import csv, io, os, sys, zipfile
from concurrent.futures import ProcessPoolExecutor

KEEP = ["FlightDate", "Flight_Number_Reporting_Airline", "Origin", "Dest", "CRSDepTime",
        "CRSArrTime", "CRSElapsedTime", "Distance", "Cancelled"]

def run(job):
    path, out = job
    n = 0
    with zipfile.ZipFile(path) as z:
        name = next(x for x in z.namelist() if x.lower().endswith(".csv"))
        with z.open(name) as raw, open(out, "w", newline="", encoding="utf-8") as fo:
            txt = io.TextIOWrapper(raw, encoding="latin-1", newline="")
            w = csv.writer(fo)
            w.writerow(KEEP)
            head = next(csv.reader([txt.readline()]))
            idx = [head.index(k) for k in KEEP]
            carrier = head.index("Reporting_Airline")
            for line in txt:
                if '"F9"' not in line and ",F9," not in line:
                    continue
                r = next(csv.reader([line]))
                if r[carrier] == "F9":
                    w.writerow([r[i] for i in idx])
                    n += 1
    return os.path.basename(path), n

if __name__ == "__main__":
    outdir, zips = sys.argv[1], sys.argv[2:]
    os.makedirs(outdir, exist_ok=True)
    jobs = [(z, os.path.join(outdir, os.path.splitext(os.path.basename(z))[0] + ".csv")) for z in zips]
    with ProcessPoolExecutor(max_workers=min(6, os.cpu_count() or 2)) as ex:
        for name, n in ex.map(run, jobs):
            print(name, n)
