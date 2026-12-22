"""Match Hillsborough County Clerk official records to commercial parcels.

The clerk posts a daily index of every recorded document (D files) and its
parties (P files) for about the last two months. This pulls every day still
online, keeps the document types that matter for prospecting, matches each
party to owner names in data/fl/39.json, and merges the result into
data/fl/rec/39.json so history keeps growing when it runs again.

Run:  python3 tools/build_hc_clerk.py
"""
import json, os, re, urllib.request, collections, datetime

BASE = 'https://publicrec.hillsclerk.com/OfficialRecords/DailyIndexes/'
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CACHE = os.path.join(ROOT, '.cache', 'clerk')
IDX = os.path.join(ROOT, 'data', 'fl', '39.json')
OUT = os.path.join(ROOT, 'data', 'fl', 'rec', '39.json')
KEEP_DAYS = int(os.environ.get('KEEP_DAYS', 730))
# Clerk code to (label, which side the owner is on: FRM, TO or any)
TYPES = {
    'D': ('Deed', 'any'), 'MTG': ('Mortgage', 'FRM'), 'MTGNIT': ('Mortgage', 'FRM'), 'MTGNT': ('Mortgage', 'FRM'), 'MTGREV': ('Reverse mortgage', 'FRM'),
    'MOD': ('Mortgage modification', 'any'), 'ASG': ('Mortgage assignment', 'any'), 'SAT': ('Mortgage satisfied', 'TO'),
    'LP': ('Lis pendens', 'TO'), 'LN': ('Lien', 'TO'), 'JUD': ('Judgment', 'TO'), 'CCJ': ('Judgment', 'TO'), 'REL': ('Lien release', 'TO'),
    'NOC': ('Notice of commencement', 'FRM'), 'FIN': ('UCC financing statement', 'FRM'), 'EAS': ('Easement', 'FRM'),
    'AGR': ('Agreement', 'any'), 'PRO': ('Probate', 'any'), 'POA': ('Power of attorney', 'FRM'),
}
DROP = re.compile(r'\b(ET AL|ETAL|ET UX|ETUX|ET VIR|AS TRUSTEE|TRUSTEE|TRS|TR|JR|SR|II|III|THE)\b')
ENTITY = re.compile(r'\b(LLC|INC|CORP|CORPORATION|LP|LLP|LTD|COMPANY|CO|TRUST|PARTNERS|PARTNERSHIP|HOLDINGS|PROPERTIES|ENTERPRISES|GROUP|ASSOCIATES|FUND|BANK)\b')


def norm(name):
    s = re.sub(r'[^A-Z0-9 ]', ' ', (name or '').upper().replace('&', ' '))
    s = DROP.sub(' ', s)
    s = re.sub(r'\bL L C\b', 'LLC', s)
    return ' '.join(s.split())


SKIP = re.compile(r'\b(COUNTY|CITY OF|STATE OF|TOWN OF|UNITED STATES|DEPARTMENT|AUTHORITY|DISTRICT|SCHOOL BOARD|BOARD OF|BANK|CREDIT UNION|MORTGAGE|LENDING|SAVINGS|FINANCIAL|FEDERAL|ELECTRIC|UTILIT|HOMES|HOSPITAL|HEALTH)\b')
MAX_DOCS, MAX_PARCELS = 30, 10


def matchable(n):
    """Company names match on their own. A person's name needs three or more words to avoid false hits.
    Governments, lenders, utilities and homebuilders file too often to say anything about one property."""
    return bool(n) and not SKIP.search(n) and (ENTITY.search(n) or len(n.split()) >= 3)


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=120) as r:
        return r.read().decode('latin-1')


def files():
    html = get(BASE)
    return sorted(set(re.findall(r'/DailyIndexes/([DP]\d{10}id\.29)', html)))


def cached(name):
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        with open(path + '.tmp', 'w', encoding='latin-1') as f: f.write(get(BASE + name))
        os.replace(path + '.tmp', path)
    return open(path, encoding='latin-1').read()


def main():
    idx = json.load(open(IDX)); ci = {c: i for i, c in enumerate(idx['cols'])}
    owners = collections.defaultdict(list)
    for r in idx['rows']:
        n = norm(r[ci['own']])
        if matchable(n): owners[n].append(r[ci['pid']])
    owners = {n: v for n, v in owners.items() if len(v) <= MAX_PARCELS}
    docs, parties = {}, collections.defaultdict(list)
    names = files()
    for name in names:
        for line in cached(name).splitlines():
            f = line.split('|')
            if f[0] == 'DDA' and len(f) > 13 and f[3] in TYPES:
                amt = re.sub(r'[^0-9.]', '', f[13]) if len(f) > 13 else ''
                docs[f[2]] = {'t': f[3], 'legal': f[5].strip(), 'date': f[11], 'amt': float(amt) if amt else 0}
            elif f[0] == 'DPA' and len(f) > 5:
                parties[f[2]].append((f[4], f[5].strip()))
    volume = collections.Counter(norm(n) for inst in docs for _, n in parties.get(inst, []))
    hits = collections.defaultdict(dict)
    for inst, d in docs.items():
        ps = parties.get(inst, [])
        label, side = TYPES[d['t']]
        for role, pname in ps:
            if side != 'any' and role != side: continue
            if volume[norm(pname)] > MAX_DOCS: continue
            for pid in owners.get(norm(pname), []):
                other = [n for r, n in ps if r != role][:2]
                m, dd, y = d['date'].split('/')
                hits[pid][inst] = [f'{y}-{m}-{dd}', label, round(d['amt']), '; '.join(other), d['legal'][:90], inst]
    old = json.load(open(OUT)) if os.path.exists(OUT) else {}
    cutoff = (datetime.date.today() - datetime.timedelta(days=KEEP_DAYS)).isoformat()
    for pid, recs in old.items():
        for r in recs:
            if r[0] >= cutoff: hits[pid].setdefault(r[5], r)
    out = {pid: sorted(v.values(), reverse=True) for pid, v in hits.items() if v}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f: json.dump(out, f, separators=(',', ':'))
    kinds = collections.Counter(r[1] for v in out.values() for r in v)
    print(f'{len(names)} daily files, {len(docs)} documents kept, {sum(kinds.values())} matched to {len(out)} parcels')
    print(kinds.most_common())


if __name__ == '__main__':
    main()
