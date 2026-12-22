"""Attach permits to Florida parcels.

Sources:
  FDOT One Stop Permitting, statewide (gis.fdot.gov FDOT_OSP_Permits layer 1). Driveway (access) and
    drainage connection permits on state roads. A new driveway onto a state road usually means a site
    is being developed or a use is changing. Matched to the parcel the permit point sits on or touches.
  Hillsborough County PermitsPlus, new commercial construction permits, about 2000 to 2021
    (maps.hillsboroughcounty.org). Matched by street address and ZIP.

Writes data/fl/perm/<CO_NO>.json as {pid: [[source, date, type, status, description, who, value, sf, link], ...]}.
Run after tools/build_fl_dor.py:  python3 tools/build_permits.py
"""
import collections, datetime, glob, json, math, os, re, sys, time, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_occupants import keys  # noqa: E402

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
IDX, OUT = os.path.join(ROOT, 'data', 'fl'), os.path.join(ROOT, 'data', 'fl', 'perm')
FDOT = 'https://gis.fdot.gov/arcgis/rest/services/FDOT_OSP_Permits/FeatureServer/1/query'
FDOT_NEW = 'https://gis.fdot.gov/arcgis/rest/services/FDOT_OSP_Permits/FeatureServer/5/query'  # current system, lines, with received dates
HC = 'https://maps.hillsboroughcounty.org/arcgis/rest/services/PermitsPlus/ResidentialCommericalIssuedPermitsCertOccMapService/FeatureServer/0/query'
SKIP_STATUS = {'Void', 'Withdrawn', 'Saved', ''}
THIS_YEAR = datetime.date.today().year


def get(url, params, tries=4):
    body = urllib.parse.urlencode(params).encode()
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=body, headers={'User-Agent': 'site-source-builder', 'Content-Type': 'application/x-www-form-urlencoded'})
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.load(r)
            if 'error' in d: raise RuntimeError(d['error'])
            return d
        except Exception as e:  # noqa: BLE001
            if i == tries - 1: raise
            print('retry', e, file=sys.stderr); time.sleep(3 * (i + 1))


def pages(url, where, fields, geom=False, size=1000):
    ids = get(url, {'where': where, 'returnIdsOnly': 'true', 'f': 'json'}).get('objectIds') or []
    ids.sort()
    for i in range(0, len(ids), size):
        chunk = ids[i:i + size]
        d = get(url, {'objectIds': ','.join(map(str, chunk)), 'outFields': fields, 'returnGeometry': str(geom).lower(), 'outSR': 4326, 'f': 'json'})
        yield from d.get('features', [])


def load_index():
    recs = []
    for f in glob.glob(os.path.join(IDX, '[0-9]*.json')):
        d = json.load(open(f)); ci = {c: i for i, c in enumerate(d['cols'])}
        for r in d['rows']:
            recs.append((d['co'], r[ci['pid']], r[ci['lat']], r[ci['lng']], r[ci['ac']] or 0, r[ci['site']], str(r[ci['zip']] or '')[:5]))
    return recs


def fdot(recs):
    grid = collections.defaultdict(list)
    for r in recs:
        if r[2] is not None: grid[(int(r[2] * 200), int(r[3] * 200))].append(r)
    def feed():
        seen = set()
        for f in pages(FDOT_NEW, "PermitType IN ('Access','Drainage')", 'PermitNumber,PermitType,Status,Description,StateRoad,PermitteeName,EngineerOfRecord,DocumentLink,ReceivedDate', geom=True):
            a, g = f['attributes'], f.get('geometry') or {}
            pts = [pt for path in g.get('paths') or [] for pt in path if all(isinstance(c, (int, float)) for c in pt[:2])]
            if not pts: continue
            mid = pts[len(pts) // 2]
            m = re.match(r'(\d+)/(\d+)/(\d{4})', a.get('ReceivedDate') or '')
            a['date'] = f'{m.group(3)}-{int(m.group(1)):02d}-{int(m.group(2)):02d}' if m else ''
            a['LocationDescription'], a['StateRoadId'] = a.get('Description'), a.get('StateRoad')
            seen.add(a.get('PermitNumber'))
            yield a, mid[1], mid[0]
        for f in pages(FDOT, "PermitType IN ('Access','Drainage')", 'PermitNumber,PermitType,Status,LocationDescription,StateRoadId,PermitteeName,EngineerOfRecord,DocumentLink', geom=True):
            a, g = f['attributes'], f.get('geometry') or {}
            if a.get('PermitNumber') in seen or not isinstance(g.get('x'), (int, float)) or not isinstance(g.get('y'), (int, float)): continue
            yield a, g['y'], g['x']

    out = []
    for a, lat, lng in feed():
        if a.get('Status') in SKIP_STATUS: continue
        best, bd = None, 1e9
        gy, gx = int(lat * 200), int(lng * 200)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for r in grid.get((gy + dy, gx + dx), ()):
                    d = math.hypot((r[2] - lat) * 111320, (r[3] - lng) * 111320 * math.cos(math.radians(lat)))
                    # Distance to the parcel's edge, roughly: subtract the radius of a circle with the parcel's area.
                    edge = d - math.sqrt(max(r[4], .05) * 4046.86 / math.pi)
                    if edge < bd: bd, best = edge, r
        if not best or bd > 45: continue
        m = re.match(r'^(\d{4})', a.get('PermitNumber') or '')
        road = (a.get('StateRoadId') or '').strip()
        desc = ' '.join(x for x in [(a.get('LocationDescription') or '').strip(), road and f'({road})'] if x)
        who = (a.get('PermitteeName') or a.get('EngineerOfRecord') or '').strip()
        out.append((best[0], best[1], ['fdot', a.get('date') or (m.group(1) if m else ''), 'State road ' + ('driveway' if a['PermitType'] == 'Access' else 'drainage') + ' permit',
                                       a['Status'], desc, who, 0, 0, a.get('DocumentLink') or '']))
    return out


def money(v):
    try: return int(float(str(v).replace(',', '')))
    except (TypeError, ValueError): return 0


def hc(recs):
    look, bare = {}, collections.defaultdict(set)
    for r in recs:
        if r[0] == 39:
            for k in keys(r[5], r[6]): look.setdefault(k, r)
            for k in keys(r[5], 'X'): bare[k].add(r)
    # Newer permits leave the ZIP off. Match on street address alone when only one parcel in the county has it.
    for k, v in bare.items():
        if len(v) == 1: look.setdefault(k, next(iter(v)))
    out = []
    for f in pages(HC, "PERMIT_TYPE='Commercial'", 'PERMIT__,Issued,ADDRESS,CITY_1,VAL_TOTAL,JOB_TITLE,OCC_TYPE_DESC,SF_TOTAL,STATUS_1'):
        a = f['attributes']
        if not a.get('Issued'): continue
        dt = datetime.datetime.fromtimestamp(a['Issued'] / 1000, datetime.timezone.utc).date()
        if dt.year > THIS_YEAR or dt.year < 1990: continue
        z = (re.search(r'\d{5}', a.get('CITY_1') or '') or [None])[0]
        hit = next((look[k] for k in keys(a.get('ADDRESS'), z or 'X') if k in look), None)
        if not hit: continue
        kind = (a.get('OCC_TYPE_DESC') or '').strip().capitalize()
        if kind in ('', 'Occ_type_desc', 'Other'): kind = 'Commercial building'
        out.append((39, hit[1], ['hc', dt.isoformat(), kind.replace('New structures', 'New commercial building') + ' permit', (a.get('STATUS_1') or '').capitalize(),
                                 (a.get('JOB_TITLE') or '').strip(), '', money(a.get('VAL_TOTAL')), money(a.get('SF_TOTAL')), a.get('PERMIT__') or '']))
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    recs = load_index()
    print(len(recs), 'parcels loaded')
    by = collections.defaultdict(lambda: collections.defaultdict(list))
    for name, fn in (('FDOT', fdot), ('Hillsborough', hc)):
        rows = fn(recs)
        print(name, len(rows), 'permits matched')
        for co, pid, row in rows: by[co][pid].append(row)
    for f in glob.glob(os.path.join(OUT, '*.json')): os.remove(f)
    for co, d in by.items():
        for v in d.values(): v.sort(key=lambda r: r[1], reverse=True)
        with open(os.path.join(OUT, f'{co}.json'), 'w') as f: json.dump(d, f, separators=(',', ':'))
    print(sum(len(d) for d in by.values()), 'parcels with permits in', len(by), 'counties')


if __name__ == '__main__':
    main()
