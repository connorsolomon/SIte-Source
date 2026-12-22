"""Match businesses at an address to Florida parcels: who is actually inside each building.

Sources (downloaded to .cache/occ first):
  fmcsa_*.json   FMCSA company census, active Florida carriers (data.transportation.gov az4n-8mr2)

Writes data/fl/occ/<CO_NO>.json as {pid: [[source, name, detail, phone, officer, id], ...]}.
Run after tools/build_fl_dor.py:  python3 tools/build_occupants.py
"""
import glob, json, os, re, collections

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
IDX, OUT, CACHE = os.path.join(ROOT, 'data', 'fl'), os.path.join(ROOT, 'data', 'fl', 'occ'), os.path.join(ROOT, '.cache', 'occ')
SUF = {'STREET': 'ST', 'AVENUE': 'AVE', 'AV': 'AVE', 'ROAD': 'RD', 'DRIVE': 'DR', 'BOULEVARD': 'BLVD', 'BLV': 'BLVD', 'HIGHWAY': 'HWY', 'PARKWAY': 'PKWY',
       'LANE': 'LN', 'COURT': 'CT', 'CIRCLE': 'CIR', 'PLACE': 'PL', 'TERRACE': 'TER', 'TRAIL': 'TRL', 'WAY': 'WAY', 'NORTH': 'N', 'SOUTH': 'S',
       'EAST': 'E', 'WEST': 'W', 'NORTHEAST': 'NE', 'NORTHWEST': 'NW', 'SOUTHEAST': 'SE', 'SOUTHWEST': 'SW', 'STATE ROAD': 'SR', 'COUNTY ROAD': 'CR',
       'US HIGHWAY': 'US', 'US HWY': 'US', 'U S': 'US', 'FIRST': '1ST', 'SECOND': '2ND', 'THIRD': '3RD'}
UNIT = re.compile(r'\b(STE|SUITE|UNIT|APT|BLDG|BUILDING|LOT|BAY|RM|ROOM|FL|FLOOR|DOCK)\b.*$|#.*$')


def norm(street):
    """'1234 N. Main Street, Suite 5' to ('1234', 'N MAIN ST')."""
    s = re.sub(r'[^A-Z0-9# ]', ' ', (street or '').upper())
    s = UNIT.sub('', s)
    for a in ('STATE ROAD', 'COUNTY ROAD', 'US HIGHWAY', 'US HWY', 'U S'): s = s.replace(a, SUF[a])
    w = [SUF.get(x, x) for x in s.split()]
    if len(w) < 2 or not re.match(r'^\d+[A-Z]?$', w[0]): return None
    return w[0].rstrip('ABCDEFGHIJKLMNOPQRSTUVWXYZ'), ' '.join(w[1:])


def keys(street, z):
    n = norm(street)
    if not n or not z: return []
    num, st = n
    core = ' '.join(x for x in st.split() if x not in ('N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW'))
    return [f'{num}|{st}|{z}', f'{num}|{core}|{z}']


def fmcsa():
    for f in glob.glob(os.path.join(CACHE, 'fmcsa_*.json')):
        for c in json.load(open(f)):
            pu, dr = int(c.get('power_units') or 0), int(c.get('total_drivers') or 0)
            kind = (c.get('classdef') or '').split(';')[0].title()
            detail = ' · '.join(filter(None, [f'{pu} trucks' if pu else '', f'{dr} drivers' if dr else '', kind, 'Hazmat' if c.get('hm_ind') == 'Y' else '',
                                              f"since {c['add_date'][:4]}" if c.get('add_date') else '']))
            name = c.get('legal_name', '').strip()
            if c.get('dba_name') and c['dba_name'].strip() != name: name += f" (DBA {c['dba_name'].strip()})"
            yield c.get('phy_street'), (c.get('phy_zip') or '')[:5], ['fmcsa', name, detail, c.get('phone', ''), (c.get('company_officer_1') or '').title(), c.get('dot_number', ''), pu]


def main():
    os.makedirs(OUT, exist_ok=True)
    look = {}
    for f in glob.glob(os.path.join(IDX, '[0-9]*.json')):
        d = json.load(open(f)); ci = {c: i for i, c in enumerate(d['cols'])}
        for r in d['rows']:
            for k in keys(r[ci['site']], str(r[ci['zip']] or '')[:5]): look.setdefault(k, (d['co'], r[ci['pid']]))
    by = collections.defaultdict(lambda: collections.defaultdict(list))
    seen = matched = 0
    for street, z, rec in fmcsa():
        seen += 1
        hit = next((look[k] for k in keys(street, z) if k in look), None)
        if hit: by[hit[0]][hit[1]].append(rec); matched += 1
    for co, d in by.items():
        for v in d.values(): v.sort(key=lambda r: -r[6])
        with open(os.path.join(OUT, f'{co}.json'), 'w') as f: json.dump({k: [r[:6] for r in v] for k, v in d.items()}, f, separators=(',', ':'))
    print(f'{seen} records, {matched} matched to {sum(len(d) for d in by.values())} parcels in {len(by)} counties')


if __name__ == '__main__':
    main()
