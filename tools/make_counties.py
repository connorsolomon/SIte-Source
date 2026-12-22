"""Write data/fl/counties.json: record count and bounding box for each built county file."""
import json, os, glob
D = os.path.join(os.path.dirname(__file__), '..', 'data', 'fl')
out = {}
for p in sorted(glob.glob(os.path.join(D, '[0-9]*.json'))):
    j = json.load(open(p)); c = j['cols']; la, lo = c.index('lat'), c.index('lng')
    pts = [(r[lo], r[la]) for r in j['rows'] if r[la] and 24 < r[la] < 31.5 and -88 < r[lo] < -79.5]
    if not pts: continue
    xs = sorted(x for x, _ in pts); ys = sorted(y for _, y in pts)
    k = max(0, len(pts) // 2000)  # trim stray points
    out[str(j['co'])] = {'n': len(j['rows']), 'b': [round(xs[k], 4), round(ys[k], 4), round(xs[-1 - k], 4), round(ys[-1 - k], 4)]}
json.dump(out, open(os.path.join(D, 'counties.json'), 'w'), separators=(',', ':'))
print(len(out), 'counties', sum(v['n'] for v in out.values()), 'parcels')
