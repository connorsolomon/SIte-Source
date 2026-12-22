"""Build the Florida commercial parcel index from the statewide DOR tax roll.

Pulls every non residential parcel (DOR use 10 to 99) per county with its
centroid and writes data/fl/<CO_NO>.json. Run: python3 tools/build_fl_index.py [co_no ...]
"""
import json, sys, time, urllib.parse, urllib.request, os, concurrent.futures as cf

URL = 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0/query'
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'fl')
F = 'PARCEL_ID,DOR_UC,OWN_NAME,OWN_ADDR1,OWN_CITY,OWN_STATE,OWN_ZIPCD,PHY_ADDR1,PHY_CITY,PHY_ZIPCD,JV,LND_VAL,LND_SQFOOT,TOT_LVG_AR,ACT_YR_BLT,SALE_PRC1,SALE_YR1,SALE_MO1,QUAL_CD1,NO_BULDNG,SALE_PRC2,SALE_YR2'
COLS = ['pid','use','own','oa','oc','os','oz','site','city','zip','jv','lv','ac','bsf','yr','sp','sy','sm','q','nb','sp2','sy2','lat','lng']
ST = {'ALABAMA':'AL','ALASKA':'AK','ARIZONA':'AZ','ARKANSAS':'AR','CALIFORNIA':'CA','COLORADO':'CO','CONNECTICUT':'CT','DELAWARE':'DE','DISTRICT OF COLUMBIA':'DC','FLORIDA':'FL','GEORGIA':'GA','HAWAII':'HI','IDAHO':'ID','ILLINOIS':'IL','INDIANA':'IN','IOWA':'IA','KANSAS':'KS','KENTUCKY':'KY','LOUISIANA':'LA','MAINE':'ME','MARYLAND':'MD','MASSACHUSETTS':'MA','MICHIGAN':'MI','MINNESOTA':'MN','MISSISSIPPI':'MS','MISSOURI':'MO','MONTANA':'MT','NEBRASKA':'NE','NEVADA':'NV','NEW HAMPSHIRE':'NH','NEW JERSEY':'NJ','NEW MEXICO':'NM','NEW YORK':'NY','NORTH CAROLINA':'NC','NORTH DAKOTA':'ND','OHIO':'OH','OKLAHOMA':'OK','OREGON':'OR','PENNSYLVANIA':'PA','RHODE ISLAND':'RI','SOUTH CAROLINA':'SC','SOUTH DAKOTA':'SD','TENNESSEE':'TN','TEXAS':'TX','UTAH':'UT','VERMONT':'VT','VIRGINIA':'VA','WASHINGTON':'WA','WEST VIRGINIA':'WV','WISCONSIN':'WI','WYOMING':'WY'}

def get(params, tries=6):
    q = urllib.parse.urlencode(params).encode()
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(URL, data=q), timeout=120) as r:
                j = json.load(r)
            if 'error' in j: raise RuntimeError(j['error'])
            return j
        except Exception as e:
            time.sleep(3 * (i + 1))
    raise RuntimeError('failed ' + str(params.get('where')) + ' ' + str(params.get('resultOffset')))

def s(v): return (v or '').strip() if isinstance(v, str) else (v or '')
def n(v): return v if isinstance(v, (int, float)) and v else 0

CACHE = os.path.join(os.path.dirname(__file__), '..', '.cache', 'fl')
STEP = 12000  # object ID span per request. Spans with more than 2,000 hits split in half.
F2 = F + ',CO_NO'

def row(ft):
    a, c = ft['attributes'], ft.get('centroid') or {}
    if not c.get('x'): return None
    st = s(a['OWN_STATE']).upper(); st = ST.get(st, st[:2] if len(st) == 2 else st)
    return [a['CO_NO'], s(a['PARCEL_ID']), int(s(a['DOR_UC']) or 0), s(a['OWN_NAME']), s(a['OWN_ADDR1']), s(a['OWN_CITY']), st, n(a['OWN_ZIPCD']),
            s(a['PHY_ADDR1']), s(a['PHY_CITY']), n(a['PHY_ZIPCD']), n(a['JV']), n(a['LND_VAL']), round(n(a['LND_SQFOOT']) / 43560, 2),
            n(a['TOT_LVG_AR']), n(a['ACT_YR_BLT']), n(a['SALE_PRC1']), n(a['SALE_YR1']), s(a['SALE_MO1']), s(a['QUAL_CD1']), n(a['NO_BULDNG']),
            n(a['SALE_PRC2']), n(a['SALE_YR2']), round(c['y'], 5), round(c['x'], 5)]

def span(a, b):
    """Rows with OBJECTID in [a, b)."""
    j = get({'where': f"OBJECTID>={a} AND OBJECTID<{b} AND DOR_UC>='010'", 'outFields': F2, 'returnGeometry': 'false', 'returnCentroid': 'true',
             'outSR': 4326, 'resultRecordCount': 2000, 'f': 'json'}, tries=10)
    if j.get('exceededTransferLimit') or len(j['features']) >= 2000:
        m = (a + b) // 2
        return span(a, m) + span(m, b)
    return [r for r in (row(ft) for ft in j['features']) if r]

def page(a):
    path = os.path.join(CACHE, f'o{a}.json')
    if os.path.exists(path): return a
    rows = span(a, a + STEP)
    with open(path + '.tmp', 'w') as f: json.dump(rows, f, separators=(',', ':'))
    os.replace(path + '.tmp', path)
    return a

def assemble(jobs):
    """Write each county whose spans are all present. A county touching a missing span waits for the next run."""
    by, seen_in, missing = {}, {}, set()
    for i, a in enumerate(jobs):
        p = os.path.join(CACHE, f'o{a}.json')
        if not os.path.exists(p): missing.add(i); continue
        for r in json.load(open(p)):
            by.setdefault(r[0], {})[r[1]] = r[1:]
            seen_in.setdefault(r[0], set()).add(i)
    for co, d in sorted(by.items()):
        lo, hi = min(seen_in[co]), max(seen_in[co])
        if any(i in missing for i in range(lo - 1, hi + 2)): print(co, 'incomplete', flush=True); continue
        path = os.path.join(OUT, f'{co}.json')
        with open(path + '.tmp', 'w') as f: json.dump({'co': co, 'cols': COLS, 'rows': list(d.values())}, f, separators=(',', ':'))
        os.replace(path + '.tmp', path)
        print(co, len(d), flush=True)
    print('missing spans', len(missing), flush=True)

def main():
    os.makedirs(CACHE, exist_ok=True)
    top = 10951117 + STEP
    jobs = list(range(1, top, STEP))
    if os.environ.get('ASSEMBLE_ONLY'): assemble(jobs); sys.exit()
    done = 0
    with cf.ThreadPoolExecutor(int(os.environ.get('THREADS', 4))) as ex:
        for fut in cf.as_completed([ex.submit(page, a) for a in jobs]):
            try: fut.result(); done += 1
            except Exception as e: print('ERR', e, flush=True)
            if done % 25 == 0: print('spans', done, 'of', len(jobs), flush=True)
    assemble(jobs)

if __name__ == '__main__':
    main()
