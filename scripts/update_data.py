"""Refresh public/data from BTS. Finds the newest published month and the 11 before it.

Usage: update_data.py [CACHE_DIR]   (a cache keeps the monthly downloads between runs)
"""
import contextlib, datetime as dt, os, subprocess, sys, tempfile, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
BTS = "https://transtats.bts.gov/PREZIP/On_Time_Reporting_Carrier_On_Time_Performance_1987_present_{}_{}.zip"
AIRPORTS = "https://davidmegginson.github.io/ourairports-data/airports.csv"

def back(y, m, n):
    k = y * 12 + m - 1 - n
    return k // 12, k % 12 + 1

def retry(fn, *args, tries=4):
    """BTS drops requests now and then."""
    for i in range(tries):
        try:
            return fn(*args)
        except (OSError, subprocess.CalledProcessError) as e:
            if i == tries - 1:
                raise
            print(f"retrying after: {e}", flush=True)
            time.sleep(4 * 2 ** i)

def exists(ym):
    try:
        return urllib.request.urlopen(urllib.request.Request(BTS.format(*ym), method="HEAD"), timeout=40).status == 200
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return False
        raise

def get(job):
    url, path = job
    if os.path.exists(path) and path.endswith(".zip"):
        return
    with urllib.request.urlopen(url, timeout=120) as r, open(path + ".part", "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
        if int(r.headers.get("Content-Length") or f.tell()) != f.tell():
            raise OSError(f"incomplete download: {url}")
    os.replace(path + ".part", path)

def main():
    now = dt.date.today()
    newest = next((ym for i in range(1, 8) if retry(exists, ym := back(now.year, now.month, i))), None)
    if not newest:
        sys.exit("no recent BTS month found")
    months = [back(*newest, i) for i in range(12)]
    run = lambda script, *a: subprocess.run([sys.executable, "-I", os.path.join(HERE, script), *a], check=True)
    cache = contextlib.nullcontext(sys.argv[1]) if len(sys.argv) > 1 else tempfile.TemporaryDirectory()
    with cache as downloads, tempfile.TemporaryDirectory() as tmp:
        p = lambda *a: os.path.join(tmp, *a)
        jobs = [(BTS.format(*ym), os.path.join(downloads, "{}_{}.zip".format(*ym))) for ym in months] + [(AIRPORTS, p("airports.csv"))]
        t100 = [(str(y), p(f"t100_{y}.zip")) for y in (now.year - 2, now.year - 1, now.year)]
        def intl(j):
            try:
                retry(run, "fetch_t100.py", *j)
                return j[1]
            except subprocess.CalledProcessError:
                if j[0] != str(now.year) or now.month > 5:  # early on, this year isn't published yet
                    raise
        with ThreadPoolExecutor(6) as ex:
            extra = ex.map(intl, t100)
            list(ex.map(lambda j: retry(get, j), jobs))
            extra = [x for x in extra if x]
        run("extract.py", p("f9"), *[j[1] for j in jobs[:-1]])
        run("build_data.py", p("f9"), p("airports.csv"), os.path.join(HERE, "..", "public", "data"), *extra)

if __name__ == "__main__":
    main()
