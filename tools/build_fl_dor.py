"""Build the Florida commercial parcel index from the DOR bulk downloads.

Downloads each county's final tax roll (NAL) and parcel map (PIN) from the
Florida Department of Revenue data portal, keeps every non residential parcel
(DOR use 10 to 99), adds its center point and writes data/fl/<CO_NO>.json.

Run:  python3 tools/build_fl_dor.py            all 67 counties
      python3 tools/build_fl_dor.py 39 62      just these county numbers
Needs: pip install pyshp pyproj
"""
import csv, io, json, os, re, sys, zipfile, urllib.parse, urllib.request, concurrent.futures as cf
import shapefile
from pyproj import CRS, Transformer

YEAR = os.environ.get('DOR_YEAR', '2026')
HOST = 'https://floridarevenue.com'
LIB = '/property/dataportal/Documents/PTO Data Portal'
API = HOST + "/property/dataportal/_api/web/GetFolderByServerRelativeUrl('{}')/Files?$select=Name,ServerRelativeUrl"
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'data', 'fl')
CACHE = os.environ.get('DOR_CACHE', os.path.join(ROOT, '.cache', 'dor'))
COLS = ['pid','use','own','oa','oc','os','oz','site','city','zip','jv','lv','ac','bsf','yr','sp','sy','sm','q','nb','sp2','sy2','lat','lng','mp','vi','bk']
ST = {'ALABAMA':'AL','ARIZONA':'AZ','ARKANSAS':'AR','CALIFORNIA':'CA','COLORADO':'CO','CONNECTICUT':'CT','DELAWARE':'DE','FLORIDA':'FL','GEORGIA':'GA','ILLINOIS':'IL','INDIANA':'IN','IOWA':'IA','KENTUCKY':'KY','LOUISIANA':'LA','MARYLAND':'MD','MASSACHUSETTS':'MA','MICHIGAN':'MI','MINNESOTA':'MN','MISSISSIPPI':'MS','MISSOURI':'MO','NEW JERSEY':'NJ','NEW YORK':'NY','NORTH CAROLINA':'NC','OHIO':'OH','PENNSYLVANIA':'PA','SOUTH CAROLINA':'SC','TENNESSEE':'TN','TEXAS':'TX','VIRGINIA':'VA','WASHINGTON':'WA','WISCONSIN':'WI'}
PIN_NAME = {'dade': 'miamidade', 'saintjohns': 'stjohns', 'saintlucie': 'stlucie'}


def fetch(url, tries=5):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'Accept': 'application/json;odata=nometadata', 'User-Agent': 'Mozilla/5.0'}), timeout=600) as r:
                return r.read()
        except Exception as e:
            err = e
    raise RuntimeError(f'{url}: {err}')


def listing(folder):
    return json.loads(fetch(API.format(urllib.parse.quote(f'{LIB}/{folder}'))))['value']


def download(item, path):
    if os.path.exists(path): return path
    data = fetch(HOST + urllib.parse.quote(item['ServerRelativeUrl']))
    with open(path + '.tmp', 'wb') as f: f.write(data)
    os.replace(path + '.tmp', path)
    return path


def key(pid): return re.sub(r'[^0-9A-Z]', '', pid.upper())
def num(v):
    try: return float(v) if '.' in v else int(v)
    except (TypeError, ValueError): return 0


def centers(pin_zip):
    """PARCELNO key to (lat, lng) for every parcel shape in a county map file."""
    z = zipfile.ZipFile(pin_zip)
    base = next(n[:-4] for n in z.namelist() if n.lower().endswith('.shp') and 'condo' not in n.lower())
    part = lambda ext: io.BytesIO(z.read(next(n for n in z.namelist() if n.lower() == (base + ext).lower())))
    to = Transformer.from_crs(CRS.from_wkt(z.read(base + '.prj').decode()), 4326, always_xy=True)
    r = shapefile.Reader(shp=part('.shp'), shx=part('.shx'), dbf=part('.dbf'))
    fi = [f[0] for f in r.fields[1:]].index('PARCELNO')
    out, xs, ys, ks = {}, [], [], []
    recs = [str(x[0]) for x in r.iterRecords(fields=['PARCELNO'])]
    for i in range(len(recs)):
        try: shp = r.shape(i)
        except Exception: continue  # empty shape
        pts = shp.points
        if not pts: continue
        ring = pts[:shp.parts[1]] if len(shp.parts) > 1 else pts
        a = cx = cy = 0.0
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
            c = x1 * y2 - x2 * y1; a += c; cx += (x1 + x2) * c; cy += (y1 + y2) * c
        if abs(a) > 1e-9: x, y = cx / (3 * a), cy / (3 * a)
        else: b = shp.bbox; x, y = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        ks.append(key(recs[i])); xs.append(x); ys.append(y)
    lng, lat = to.transform(xs, ys)
    for k, la, lo in zip(ks, lat, lng): out.setdefault(k, (round(la, 5), round(lo, 5)))
    return out


def rows(nal_zip, pts):
    z = zipfile.ZipFile(nal_zip)
    name = next(n for n in z.namelist() if n.lower().endswith('.csv'))
    out, miss = [], 0
    with z.open(name) as f:
        for a in csv.DictReader(io.TextIOWrapper(f, encoding='latin-1')):
            use = num(a['DOR_UC'])
            if not 10 <= use <= 99: continue
            p = pts.get(key(a['PARCEL_ID']))
            if not p: miss += 1; continue
            st = (a['OWN_STATE'] or '').strip().upper(); st = ST.get(st, st[:2] if len(st) == 2 else st)
            g = lambda k: (a.get(k) or '').strip()
            out.append([g('PARCEL_ID'), use, g('OWN_NAME'), ' '.join(filter(None, [g('OWN_ADDR1'), g('OWN_ADDR2')])), g('OWN_CITY'), st, num(g('OWN_ZIPCD')[:5]),
                        g('PHY_ADDR1'), g('PHY_CITY'), num(g('PHY_ZIPCD')[:5]), num(g('JV')), num(g('LND_VAL')), round(num(g('LND_SQFOOT')) / 43560, 2),
                        num(g('TOT_LVG_AREA')), num(g('ACT_YR_BLT')), num(g('SALE_PRC1')), num(g('SALE_YR1')), g('SALE_MO1'), g('QUAL_CD1'), num(g('NO_BULDNG')),
                        num(g('SALE_PRC2')), num(g('SALE_YR2')), p[0], p[1],
                        1 if g('MULTI_PAR_SAL1') else 0, g('VI_CD1'), '/'.join(filter(None, [g('OR_BOOK1'), g('OR_PAGE1'), g('CLERK_NO1')]))])
    return out, miss


def county(co, nal, pin):
    os.makedirs(CACHE, exist_ok=True)
    nz = download(nal, os.path.join(CACHE, f'nal{co}.zip'))
    pz = download(pin, os.path.join(CACHE, f'pin{co}.zip'))
    rs, miss = rows(nz, centers(pz))
    path = os.path.join(OUT, f'{co}.json')
    with open(path + '.tmp', 'w') as f: json.dump({'co': co, 'yr': int(YEAR), 'cols': COLS, 'rows': rs}, f, separators=(',', ':'))
    os.replace(path + '.tmp', path)
    return co, len(rs), miss


def main():
    want = {int(x) for x in sys.argv[1:]}
    nals = listing(f'Tax Roll Data Files/NAL/{YEAR}F')
    pins = {re.sub(r'_.*', '', x['Name']): x for x in listing(f'Map Data/{YEAR}F/{YEAR}F PIN') if 'condo' not in x['Name'].lower()}
    jobs = []
    for x in nals:
        m = re.match(r'(.+?) (\d+) ', x['Name'])
        name, co = re.sub(r'\W', '', m.group(1).lower()), int(m.group(2))
        if want and co not in want: continue
        pin = pins.get(PIN_NAME.get(name, name))
        if not pin: print(co, name, 'no map file', flush=True); continue
        jobs.append((co, x, pin))
    with cf.ProcessPoolExecutor(int(os.environ.get('THREADS', 4))) as ex:
        for fut in cf.as_completed([ex.submit(county, *j) for j in jobs]):
            try: co, n, miss = fut.result(); print(co, n, 'parcels', miss, 'without a map point', flush=True)
            except Exception as e: print('failed', e, flush=True)


if __name__ == '__main__':
    main()
