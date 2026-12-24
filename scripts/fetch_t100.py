"""Download BTS T-100 International Segment (US carriers). Usage: fetch_t100.py YEAR OUT.zip"""
import html, re, sys, urllib.parse, urllib.request, http.cookiejar
URL = "https://www.transtats.bts.gov/DL_SelectFields.aspx?gnoyr_VQ=FJE&QO_fu146_anzr=Nv4%20Pn44vr45"
year, out = sys.argv[1:3]
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
page = op.open(URL, timeout=50).read().decode("utf-8", "replace")
form = {}
for tag in re.findall(r'<input[^>]*type="hidden"[^>]*>', page):
    n = re.search(r'name="([^"]*)"', tag); v = re.search(r'value="([^"]*)"', tag)
    if n: form[n[1]] = html.unescape(v[1]) if v else ""
form.update({"cboGeography": "All", "cboYear": year, "cboPeriod": "All", "btnDownload": "Download"})
for f in ["DEPARTURES_PERFORMED", "UNIQUE_CARRIER", "ORIGIN", "DEST", "YEAR", "MONTH", "DISTANCE", "RAMP_TO_RAMP"]:
    form[f] = "on"
r = op.open(URL, urllib.parse.urlencode(form).encode(), timeout=55)
data = r.read()
print(r.headers.get("Content-Type"), len(data), data[:2])
if data[:2] != b"PK": sys.exit("BTS did not return a zip")
open(out, "wb").write(data)
