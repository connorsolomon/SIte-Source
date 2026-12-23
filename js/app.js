// Site Source map. Plain script, no build step.
(function () {
'use strict';
const C = window.CFG;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
const fmt = (n, d = 0) => n == null || isNaN(n) ? '' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const money = n => n ? '$' + fmt(n) : '';
const short = n => n == null ? '' : n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : fmt(n);
const NOW_YR = new Date().getFullYear();
const CLASS_OF = {};
for (const k of C.classes) for (const c of k.codes) CLASS_OF[c] = k;
const COUNTY_OF = Object.fromEntries(Object.entries(C.counties).map(([k, v]) => [v, k]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('ss.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ss.' + k, JSON.stringify(v)); } catch { /* storage off */ } }
};
const median = a => { const s = a.filter(x => x > 0).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };

/* ---------- network ---------- */
async function arc(url, params, ms = 45000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null) body.set(k, typeof v === 'object' ? JSON.stringify(v) : v);
  if (!body.has('f')) body.set('f', 'json');
  try {
    const qs = body.toString();
    // GET when short: some servers (wetlands) allow cross site GET but not POST.
    const r = qs.length < 6000 ? await fetch(url + '?' + qs, { signal: ctl.signal }) : await fetch(url, { method: 'POST', body, signal: ctl.signal });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'Server error');
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The server took too long to answer');
    throw e;
  } finally { clearTimeout(t); }
}
const query = (layer, p, ms) => arc(layer + '/query', p, ms);
async function geo(path, params) {
  const u = new URL(C.geocode + '/' + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('f', 'json');
  const r = await fetch(u); return r.json();
}
const ptGeom = ll => ({ geometry: { x: ll.lng, y: ll.lat, spatialReference: { wkid: 4326 } }, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects' });

/* ---------- toast and status ---------- */
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 3600); }
function status(m) { const s = $('status'); if (!m) { s.hidden = true; return; } s.textContent = m; s.hidden = false; }

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: true, preferCanvas: true, worldCopyJump: true }).setView(C.start.center, C.start.zoom);
map.zoomControl.setPosition('bottomright');
L.control.scale({ imperial: true, metric: false, position: 'bottomleft' }).addTo(map);
const attribution = 'Imagery Esri, Maxar · Parcels FL DOR and county appraisers · Overlays from FDOT, DEP, SWFWMD, USFWS, FEMA, HUD, HIFLD';
let baseLayers = [];
function setBase(id) {
  baseLayers.forEach(l => map.removeLayer(l));
  if (!C.basemaps[id]) id = 'satellite';
  const b = C.basemaps[id];
  baseLayers = [L.tileLayer(b.url, { maxZoom: 21, maxNativeZoom: 19, attribution }).addTo(map)];
  if (b.roads) baseLayers.push(L.tileLayer(b.roads, { maxZoom: 21, maxNativeZoom: 19, pane: 'overlayPane', zIndex: 5, opacity: .85 }).addTo(map));
  if (b.labels) baseLayers.push(L.tileLayer(b.labels, { maxZoom: 21, maxNativeZoom: 19, pane: 'overlayPane', zIndex: 6 }).addTo(map));
  store.set('base2', id); renderLayers();
}

// Draws an ArcGIS map service as image tiles. Works with any public MapServer.
const ExportLayer = L.TileLayer.extend({
  initialize(o) { L.TileLayer.prototype.initialize.call(this, '', { tileSize: 512, opacity: o.opacity ?? 1, minZoom: o.minZoom || 0, maxZoom: 22, zIndex: 10, bounds: o.b ? [[o.b[1], o.b[0]], [o.b[3], o.b[2]]] : undefined }); this.o = o; },
  getTileUrl(c) {
    const ts = this.getTileSize(), crs = L.CRS.EPSG3857;
    const a = crs.project(this._map.unproject([c.x * ts.x, c.y * ts.y], c.z));
    const b = crs.project(this._map.unproject([(c.x + 1) * ts.x, (c.y + 1) * ts.y], c.z));
    return `${this.o.url}/export?bbox=${a.x},${b.y},${b.x},${a.y}&bboxSR=3857&imageSR=3857&size=${ts.x},${ts.y}&format=png32&transparent=true&dpi=96&layers=${encodeURIComponent(this.o.layers)}${this.o.dynamic ? '&dynamicLayers=' + encodeURIComponent(JSON.stringify(this.o.dynamic)) : ''}&f=image`;
  }
});

/* ---------- overlays ---------- */
const active = new Set(store.get('layers3', C.overlays.filter(o => o.on).map(o => o.id)));
const live = {};
function envelope(b = map.getBounds()) { return { xmin: b.getWest(), ymin: b.getSouth(), xmax: b.getEast(), ymax: b.getNorth(), spatialReference: { wkid: 4326 } }; }
async function drawVec(o) {
  const lay = live[o.id]; if (!lay) return;
  if (map.getZoom() < o.minZoom) { lay.clearLayers(); return; }
  const seq = (lay.seq = (lay.seq || 0) + 1);
  try {
    const j = await query(o.url, { where: o.where || '1=1', geometry: envelope(), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: o.fields, outSR: 4326, resultRecordCount: 2000, maxAllowableOffset: o.geom === 'point' ? undefined : 156543 / 2 ** map.getZoom() / 111000 * 2, f: 'geojson' }, 30000);
    if (seq !== lay.seq) return;
    lay.clearLayers(); lay.addData(j);
  } catch (e) { /* layer stays as it was */ }
}
/** Hosted feature services cannot draw images. Draw their outlines in the browser for the current view. */
function fsLayer(o) {
  const hue = o.id === 'flu' ? '#f4a261' : '#c77dff';
  const lay = L.geoJSON(null, { style: { color: hue, weight: 1.5, fillColor: hue, fillOpacity: .12 }, onEachFeature: (f, l) => { const v = f.properties?.[o.field]; if (v) l.bindTooltip(esc(String(v)), { sticky: true }); } });
  const inView = () => { const b = map.getBounds(); return !o.b || !(b.getEast() < o.b[0] || b.getWest() > o.b[2] || b.getNorth() < o.b[1] || b.getSouth() > o.b[3]); };
  let seq = 0;
  const draw = async () => {
    if (!map.hasLayer(lay)) return;
    if (map.getZoom() < o.minZoom || !inView()) { lay.clearLayers(); return; }
    const my = ++seq;
    try {
      const j = await query(o.url + '/' + o.identify, { where: '1=1', geometry: envelope(), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: o.field, outSR: 4326, resultRecordCount: 2000, maxAllowableOffset: 156543 / 2 ** map.getZoom() / 111000 * 2, f: 'geojson' }, 30000);
      if (my === seq) { lay.clearLayers(); lay.addData(j); }
    } catch { /* keep what is drawn */ }
  };
  lay.on('add', () => { map.on('moveend', draw); draw(); });
  lay.on('remove', () => map.off('moveend', draw));
  return lay;
}
function toggleOverlay(o, on) {
  if (!o) return;
  if (on) {
    active.add(o.id);
    if (o.type === 'img') live[o.id] = new ExportLayer(o).addTo(map);
    else if (o.type === 'multi') live[o.id] = L.layerGroup(o.parts.map(x => x.fs ? fsLayer({ ...o, ...x }) : new ExportLayer({ ...o, ...x }))).addTo(map);
    else {
      live[o.id] = L.geoJSON(null, {
        style: { color: o.color, weight: o.weight || 3, dashArray: o.dash, opacity: o.opacity || .95, fillColor: o.color, fillOpacity: o.fill ?? (o.geom === 'poly' ? .16 : 0) }, interactive: o.interactive !== false,
        pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 6, color: '#0b0f14', weight: 2, fillColor: o.color, fillOpacity: 1 }),
        onEachFeature: (f, l) => { const t = o.label(f.properties); if (t) l.bindTooltip(esc(t), { sticky: true }); }
      }).addTo(map);
      drawVec(o);
    }
  } else {
    active.delete(o.id);
    if (live[o.id]) { map.removeLayer(live[o.id]); delete live[o.id]; }
  }
  store.set('layers3', [...active]);
}
map.on('moveend', () => { for (const o of C.overlays) if (o.type === 'vec' && active.has(o.id)) drawVec(o); renderLayers(); onMove(); });

function renderLayers() {
  const el = $('layers'); if (el.hidden) return;
  const base = store.get('base2', 'satellite'), z = map.getZoom();
  const groups = [...new Set(C.overlays.map(o => o.group))];
  el.innerHTML = `<h3>Basemap</h3><div class="seg">${Object.entries(C.basemaps).map(([k, b]) => `<button type="button" data-base="${k}" aria-pressed="${k === base}">${esc(b.name)}</button>`).join('')}</div>` +
    groups.map(g => `<h3>${esc(g)}</h3>` + C.overlays.filter(o => o.group === g).map(o =>
      `<label><input type="checkbox" data-ov="${o.id}" ${active.has(o.id) ? 'checked' : ''}>${o.color ? `<i class="sw" style="background:${o.color}"></i>` : ''}<span>${esc(o.name)}${z < o.minZoom ? `<small>Zoom in to see</small>` : ''}</span></label>`).join('')).join('') +
    `<p class="hint" style="margin-top:12px">Click the map to see what any turned on layer says about that spot.</p>`;
}
$('layers').addEventListener('click', e => { const b = e.target.closest('[data-base]'); if (b) setBase(b.dataset.base); });
$('layers').addEventListener('change', e => { const i = e.target.closest('[data-ov]'); if (i) toggleOverlay(C.overlays.find(o => o.id === i.dataset.ov), i.checked); });
$('layersBtn').onclick = () => { const el = $('layers'); el.hidden = !el.hidden; $('layersBtn').setAttribute('aria-expanded', String(!el.hidden)); if (!el.hidden) { $('detail').hidden = true; renderLayers(); } };

/* ---------- owners and scoring ---------- */
const ENTITY = ['LLC', ' INC', 'CORP', 'LTD', 'TRUST', ' LP', 'L P', 'LLP', 'COMPANY', ' CO ', 'HOLDING', 'PROPERT', 'PARTNERS', 'INVEST', 'ASSOC', 'BANK', 'REALTY', 'GROUP', 'ENTERPRISE', 'FUND', 'CAPITAL', 'VENTURE', 'DEVELOP', 'LIMITED', 'MANAGEMENT'];
const GOV = /\b(COUNTY|CITY OF|STATE OF|BOARD OF|SCHOOL BOARD|UNITED STATES|AUTHORITY|DISTRICT|TOWN OF|VILLAGE OF|DEPT|DEPARTMENT|TIITF|TRUSTEES OF THE INTERNAL)\b/;
const CORP = /\b(LLC|L L C|INC|CORP|CORPORATION|LP|LLLP|LLP|LTD|PLLC|PA)\b/;
const TRUST = /\b(TRUST|TRUSTS|TRUSTEE|TRUSTEES|TRS|TR|ESTATE|EST OF|HEIRS|LIVING|REVOCABLE|REV|LIFE ESTATE|DECEASED)\b/;
const isEntity = n => { const u = ' ' + String(n || '').toUpperCase() + ' '; return ENTITY.some(w => u.includes(w)); };
const ownerType = n => { const u = String(n || '').toUpperCase(); if (!u) return ''; if (GOV.test(u)) return 'gov'; if (CORP.test(u)) return 'entity'; if (TRUST.test(u.replace(/REAL ESTATE/g, ''))) return 'trust'; return isEntity(u) ? 'entity' : 'person'; };
const TROUBLE = new Set(['Lis pendens', 'Lien', 'Judgment', 'Probate']);
const ACTIVITY = new Set(['Deed', 'Mortgage', 'Mortgage modification', 'Mortgage assignment', 'Notice of commencement', 'UCC financing statement', 'Agreement', 'Easement']);
const recTag = t => TROUBLE.has(t) ? 'bad' : t === 'Notice of commencement' || t === 'Deed' || /^Mortgage$/.test(t) ? 'a' : '';
const fmtPhone = v => { const d = String(v).replace(/\D/g, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)} ${d.slice(6)}` : v; };
const OWNER_LABEL = { gov: 'Government owner', trust: 'Trust or estate', entity: 'Company owner', person: 'Individual owner' };
const normCity = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '');

// Prospect score: signals that a parcel may trade. Each reason is shown on the card.
function scoreOf(p) {
  if (p._score != null) return p._score;
  const r = [];
  const held = p.saleYr ? NOW_YR - p.saleYr : null;
  if (held == null) r.push(['No sale on record', 14]);
  else if (held >= 30) r.push([`Held ${held} years`, 28]);
  else if (held >= 20) r.push([`Held ${held} years`, 24]);
  else if (held >= 15) r.push([`Held ${held} years`, 18]);
  else if (held >= 10) r.push([`Held ${held} years`, 12]);
  else if (held >= 5) r.push([`Held ${held} years`, 5]);
  const ot = ownerType(p.owner);
  if (ot === 'gov') { p._score = 0; p._reasons = [['Government owner', 0]]; return 0; }
  if (p.mailState && p.mailState !== 'FL') r.push(['Out of state owner', 15]);
  else if (p.mailCity && p.city && normCity(p.mailCity) !== normCity(p.city)) r.push(['Absentee owner', 7]);
  if (ot === 'trust') r.push(['Trust or estate owner', 14]);
  else if (ot === 'person') r.push(['Individual owner', 9]);
  if (p.yr && p.yr < 1980) r.push([`Built ${p.yr}`, 10]);
  else if (p.yr && p.yr < 1995) r.push([`Built ${p.yr}`, 5]);
  const cov = coverage(p);
  if (cov != null && cov > 0 && cov < 0.2 && p.ac >= 0.75) r.push(['Excess land on the lot', 10]);
  if (p.salePrc > 1000 && p.jv && p.jv / p.salePrc >= 2.5) r.push([`Value up ${fmt(p.jv / p.salePrc, 1)}x since purchase`, 9]);
  if (p.port != null && p.port >= 10) r.push([`Owner holds ${p.port} parcels here`, -8]);
  const s = Math.max(0, Math.min(100, r.reduce((t, x) => t + x[1], 0)));
  p._score = s; p._reasons = r; return s;
}
const coverage = p => p.bsf && p.ac ? p.bsf / (p.ac * 43560) : (p.ac && !p.bsf ? 0 : null);
const scoreCls = s => s >= 70 ? 's3' : s >= 55 ? 's2' : s >= 40 ? 's1' : '';
const classOf = p => CLASS_OF[p.code];
const useName = p => C.use[p.code] || p.useDesc || (p.code ? 'Use code ' + p.fullCode : 'Use not listed');

/* ---------- Florida index ---------- */
let COUNTIES = null; // { co: { n, b:[w,s,e,n] } }
async function loadCountyList() {
  if (COUNTIES) return COUNTIES;
  try { const r = await fetch(C.index + 'counties.json'); COUNTIES = r.ok ? await r.json() : {}; } catch { COUNTIES = {}; }
  return COUNTIES;
}
const idxCache = new Map();
function loadIndex(co) {
  if (idxCache.has(co)) return idxCache.get(co);
  const pr = (async () => {
    const side = dir => fetch(C.index + dir + '/' + co + '.json').then(x => x.ok ? x.json() : {}).catch(() => ({}));
    const [r, occ, rec, perm] = await Promise.all([fetch(C.index + co + '.json'), side('occ'), (C.recCounties || []).includes(co) ? side('rec') : {}, side('perm')]);
    if (!r.ok) throw new Error('missing');
    const j = await r.json();
    const ix = Object.fromEntries(j.cols.map((c, i) => [c, i]));
    const county = COUNTY_OF[co] || '';
    const recs = j.rows.map(a => {
      const code = String(a[ix.use]).padStart(2, '0');
      const sm = String(a[ix.sm] || '').trim();
      return {
        src: 'idx', co, id: co + ':' + a[ix.pid], pid: a[ix.pid], county,
        owner: a[ix.own], mail: [a[ix.oa], [a[ix.oc], a[ix.os], a[ix.oz] ? String(a[ix.oz]).padStart(5, '0') : ''].filter(Boolean).join(' ')].filter(Boolean).join(', '), mailState: a[ix.os], mailCity: a[ix.oc],
        site: a[ix.site], city: a[ix.city], zip: a[ix.zip] ? String(a[ix.zip]).padStart(5, '0') : '',
        code, fullCode: '0' + code, bsf: a[ix.bsf] || null, ac: a[ix.ac] || null, yr: a[ix.yr] || null,
        jv: a[ix.jv] || null, land: a[ix.lv] || null, bldgVal: a[ix.jv] && a[ix.lv] ? a[ix.jv] - a[ix.lv] : null,
        saleYr: a[ix.sy] || null, saleDate: a[ix.sy] ? (sm ? sm + '/' : '') + a[ix.sy] : '', salePrc: a[ix.sp] || null, saleQ: a[ix.q],
        sale2Yr: a[ix.sy2] || null, sale2Prc: a[ix.sp2] || null, bldgs: a[ix.nb] || null, lat: a[ix.lat], lng: a[ix.lng], occ: occ[a[ix.pid]] || null, rec: rec[a[ix.pid]] || null, perm: perm[a[ix.pid]] || null, saleMo: +sm || 0, mp: ix.mp != null ? a[ix.mp] : 0, vi: ix.vi != null ? a[ix.vi] : '', bk: ix.bk != null ? a[ix.bk] : ''
      };
    });
    const counts = new Map();
    for (const p of recs) if (p.owner) counts.set(p.owner, (counts.get(p.owner) || 0) + 1);
    for (const p of recs) p.port = counts.get(p.owner) || 1;
    return recs;
  })();
  idxCache.set(co, pr);
  pr.catch(() => idxCache.delete(co));
  return pr;
}
const qualified = q => /^0\d$/.test(String(q || '').trim()) || /^Q$/i.test(String(q || '').trim());

/* ---------- live parcel sources (click lookups and fallback search) ---------- */
const HC_F = 'FOLIO,FOLIO_NUMB,OWNER,ADDR_1,ADDR_2,CITY,STATE,ZIP,SITE_ADDR,SITE_CITY,SITE_ZIP,DOR_CODE,HEAT_AR,ACREAGE,ACT,JUST,LAND,BLDG,S_DATE,S_AMT,LEGAL1,LEGAL2,tBLDGS,tUNITS';
const FL_F = 'PARCEL_ID,CO_NO,OWN_NAME,OWN_ADDR1,OWN_ADDR2,OWN_CITY,OWN_STATE,OWN_ZIPCD,PHY_ADDR1,PHY_CITY,PHY_ZIPCD,DOR_UC,TOT_LVG_AR,LND_SQFOOT,ACT_YR_BLT,JV,LND_VAL,SALE_YR1,SALE_MO1,SALE_PRC1,QUAL_CD1,SALE_YR2,SALE_PRC2,S_LEGAL,NO_BULDNG,NO_RES_UNT';
const SWF_F = 'PARNO,CNTYNAME,OWNNAME,MAILADD,MCITY,MSTATE,MZIP,SITEADD,SCITY,SZIP,DORUSECODE,PARUSEDESC,TOT_LVG_AREA,AREANO,YRBLT_ACT,PARVAL,LANDVAL,IMPROVVAL,SALE1_AMT,SALE1_DATE,SALE1_YEAR,LEGDECFULL,NO_BULDNG,NO_RES_UNITS,ZONING,PALINK';
const inHC = ll => { const b = C.parcels.hc.bbox; return ll.lng >= b[0] && ll.lng <= b[2] && ll.lat >= b[1] && ll.lat <= b[3]; };
const stAbbr = s => { s = String(s || '').trim().toUpperCase(); return s.length === 2 ? s : /^FLORIDA|^FL\b/.test(s) ? 'FL' : s; };
function withPoint(p) { if (p.geom && p.lat == null) { const c = centroid(p); if (c) { p.lat = c.lat; p.lng = c.lng; } } return p; }
function normHC(f) {
  const p = f.properties || {};
  const code = String(p.DOR_CODE || '').slice(0, 2);
  return withPoint({
    src: 'hc', co: 39, id: 'hc:' + p.FOLIO, pid: p.FOLIO_NUMB || p.FOLIO, county: 'Hillsborough',
    owner: p.OWNER, mail: [p.ADDR_1, p.ADDR_2, [p.CITY, p.STATE, p.ZIP].filter(Boolean).join(' ')].filter(Boolean).join(', '), mailState: stAbbr(p.STATE), mailCity: p.CITY,
    site: p.SITE_ADDR && p.SITE_ADDR !== '0' ? p.SITE_ADDR : '', city: p.SITE_CITY, zip: p.SITE_ZIP,
    code, fullCode: p.DOR_CODE, bsf: num(p.HEAT_AR), ac: num(p.ACREAGE), yr: num(p.ACT) || null,
    jv: num(p.JUST), land: num(p.LAND), bldgVal: num(p.BLDG),
    saleYr: p.S_DATE ? new Date(p.S_DATE).getUTCFullYear() : null, saleDate: p.S_DATE ? new Date(p.S_DATE).toLocaleDateString('en-US', { timeZone: 'UTC' }) : '', salePrc: num(p.S_AMT),
    legal: [p.LEGAL1, p.LEGAL2].filter(Boolean).join(' '), bldgs: num(p.tBLDGS), units: num(p.tUNITS), geom: f.geometry
  });
}
function normFL(f) {
  const p = f.properties || {};
  const code = String(p.DOR_UC ?? '').padStart(3, '0').slice(1, 3);
  return withPoint({
    src: 'fl', co: p.CO_NO, id: p.CO_NO + ':' + p.PARCEL_ID, pid: p.PARCEL_ID, county: COUNTY_OF[p.CO_NO] || '',
    owner: p.OWN_NAME, mail: [p.OWN_ADDR1, p.OWN_ADDR2, [p.OWN_CITY, p.OWN_STATE, p.OWN_ZIPCD].filter(Boolean).join(' ')].filter(Boolean).join(', '), mailState: stAbbr(p.OWN_STATE), mailCity: p.OWN_CITY,
    site: p.PHY_ADDR1, city: p.PHY_CITY, zip: p.PHY_ZIPCD ? String(p.PHY_ZIPCD).padStart(5, '0') : '',
    code, fullCode: p.DOR_UC, bsf: num(p.TOT_LVG_AR) || null, ac: p.LND_SQFOOT ? p.LND_SQFOOT / 43560 : null, yr: num(p.ACT_YR_BLT) || null,
    jv: num(p.JV), land: num(p.LND_VAL), bldgVal: p.JV && p.LND_VAL ? p.JV - p.LND_VAL : null,
    saleYr: num(p.SALE_YR1) || null, saleDate: p.SALE_YR1 ? (String(p.SALE_MO1 || '').trim() ? String(p.SALE_MO1).trim() + '/' : '') + p.SALE_YR1 : '', salePrc: num(p.SALE_PRC1), saleQ: p.QUAL_CD1,
    sale2Yr: num(p.SALE_YR2) || null, sale2Prc: num(p.SALE_PRC2), legal: p.S_LEGAL, bldgs: num(p.NO_BULDNG), units: num(p.NO_RES_UNT), geom: f.geometry
  });
}
function normSWF(f) {
  const p = f.properties || {};
  const code = p.DORUSECODE == null ? '' : String(Math.round(p.DORUSECODE)).padStart(2, '0');
  const county = String(p.CNTYNAME || '').replace(/ County$/i, '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()).replace('Desoto', 'DeSoto');
  return withPoint({
    src: 'swf', co: C.counties[county], id: 'swf:' + county + ':' + p.PARNO, pid: p.PARNO, county,
    owner: p.OWNNAME, mail: [p.MAILADD, [p.MCITY, p.MSTATE, p.MZIP].filter(Boolean).join(' ')].filter(Boolean).join(', '), mailState: stAbbr(p.MSTATE), mailCity: p.MCITY,
    site: p.SITEADD, city: p.SCITY, zip: p.SZIP,
    code, fullCode: code, useDesc: p.PARUSEDESC, bsf: num(p.TOT_LVG_AREA) || null, ac: num(p.AREANO), yr: num(p.YRBLT_ACT) || null,
    jv: num(p.PARVAL), land: num(p.LANDVAL), bldgVal: num(p.IMPROVVAL),
    saleYr: num(p.SALE1_YEAR) || null, saleDate: p.SALE1_DATE ? String(p.SALE1_DATE).replace('/ /', '/') : '', salePrc: num(p.SALE1_AMT),
    legal: p.LEGDECFULL, bldgs: num(p.NO_BULDNG), units: num(p.NO_RES_UNITS), zoning: p.ZONING, link: p.PALINK, geom: f.geometry
  });
}
const cCache = new Map();
async function countyAt(ll) {
  const key = ll.lat.toFixed(2) + ',' + ll.lng.toFixed(2);
  if (cCache.has(key)) return cCache.get(key);
  const r = await geo('reverseGeocode', { location: `${ll.lng},${ll.lat}`, outSR: 4326 });
  let name = String(r.address?.Subregion || '').replace(/ County$/i, '');
  if (name === 'Dade') name = 'Miami-Dade';
  if (name === 'Saint Johns' || name === 'St Johns') name = 'St. Johns';
  if (name === 'Saint Lucie' || name === 'St Lucie') name = 'St. Lucie';
  const out = { name, fl: r.address?.RegionAbbr === 'FL' };
  cCache.set(key, out);
  return out;
}
const swfLayer = name => C.parcels.swf.layers[name];
async function parcelAt(ll) {
  const base = { ...ptGeom(ll), returnGeometry: true, outSR: 4326, f: 'geojson' };
  if (inHC(ll)) {
    try { const j = await query(C.parcels.hc.url, { ...base, outFields: HC_F }, 15000); if (j.features?.length) return normHC(j.features[0]); } catch { /* fall through */ }
  }
  try {
    const c = await countyAt(ll), lid = swfLayer(c.name);
    if (lid) { const j = await query(C.parcels.swf.url + '/' + lid, { ...base, outFields: SWF_F }, 15000); return j.features?.length ? normSWF(j.features[0]) : null; }
  } catch { /* fall back to statewide */ }
  const j = await query(C.parcels.fl.url, { ...base, outFields: FL_F }, 30000);
  return j.features?.length ? normFL(j.features[0]) : null;
}
const centroid = p => { if (p.lat != null && !p.geom) return { lat: p.lat, lng: p.lng }; try { const c = turf.pointOnFeature(p.geom).geometry.coordinates; return { lat: c[1], lng: c[0] }; } catch { return p.lat != null ? { lat: p.lat, lng: p.lng } : null; } };

/* ---------- pin ---------- */
let pin = null, pinLabel = '', ring = null;
function setPin(ll, label) {
  if (pin) pin.setLatLng(ll); else pin = L.circleMarker(ll, { radius: 6, color: '#0b0f14', weight: 2, fillColor: '#19d38a', fillOpacity: 1, interactive: false }).addTo(map);
  pinLabel = label || 'This spot'; drawRing(); hint();
}
function drawRing() {
  if (ring) { map.removeLayer(ring); ring = null; }
  if (pin && F.area === 'radius') ring = L.circle(pin.getLatLng(), { radius: +$('radius').value * 1609.34, color: '#19d38a', weight: 2, dashArray: '6 6', fillOpacity: .04, interactive: false }).addTo(map);
}
function hint() {
  $('pinHint').innerHTML = `Around <b>${esc(pin ? pinLabel : 'the map center')}</b>. Search an address, or open any property and pick a distance. <button type="button" class="linkbtn" id="useCenter">Use map center</button>`;
  for (const b of document.querySelectorAll('[data-r]')) b.setAttribute('aria-pressed', String(b.dataset.r === $('radius').value));
}
function around(ll, label, r) {
  setPin(ll, label);
  if (r) $('radius').value = String(r);
  setArea('radius', true); store.set('filters', readF()); run();
}
map.on('contextmenu', e => around(e.latlng, 'the spot you picked'));
$('radiusRow').addEventListener('click', e => {
  if (e.target.closest('#useCenter')) { around(map.getCenter(), 'the map center'); return; }
  const b = e.target.closest('[data-r]'); if (!b) return;
  $('radius').value = b.dataset.r; hint(); drawRing(); store.set('filters', readF());
  if (!pin) setPin(map.getCenter(), 'the map center');
  run({ auto: !everRan ? false : true });
});

/* ---------- filters ---------- */
const F = { classes: new Set(store.get('classes', ['ind'])), area: 'view' };
const FIELDS = ['bsfMin', 'bsfMax', 'acMin', 'acMax', 'yrMin', 'yrMax', 'cover', 'jvMin', 'jvMax', 'soldFrom', 'soldTo', 'held', 'owner', 'port', 'ownerQ', 'zipQ', 'scoreMin', 'radius', 'county'];
const CHECKS = ['qualOnly', 'oos', 'absentee', 'hasTruck', 'hasEpa', 'hasTrouble', 'hasActivity', 'hasPermit', 'newPermit'];
function renderChips(counts) {
  $('classChips').innerHTML = C.classes.filter(k => k.id !== 'res').map(k => `<button type="button" class="chip" data-c="${k.id}" aria-pressed="${F.classes.has(k.id)}"><i class="dot" style="background:${k.color}"></i>${esc(k.name)}${counts && counts[k.id] ? ` <small>${short(counts[k.id])}</small>` : ''}</button>`).join('');
}
$('classChips').onclick = e => { const b = e.target.closest('[data-c]'); if (!b) return; const id = b.dataset.c; F.classes.has(id) ? F.classes.delete(id) : F.classes.add(id); store.set('classes', [...F.classes]); renderChips(lastCounts); schedule(); };
function readF() { const o = { classes: [...F.classes], area: F.area, mode: F.mode || 'props' }; for (const k of FIELDS) o[k] = $(k).value.trim(); for (const k of CHECKS) o[k] = $(k).checked; return o; }
function writeF(o) {
  for (const k of FIELDS) if (o[k] != null && $(k)) $(k).value = o[k];
  for (const k of CHECKS) if (o[k] != null) $(k).checked = !!o[k];
  if (o.classes) { F.classes = new Set(o.classes); renderChips(lastCounts); }
  if (o.area) setArea(o.area, true);
  if (o.mode) setMode(o.mode, true);
}
for (const k of [...FIELDS, ...CHECKS]) $(k).addEventListener($(k).tagName === 'INPUT' && $(k).type !== 'checkbox' ? 'input' : 'change', () => { store.set('filters', readF()); if (k === 'radius') drawRing(); schedule(); });
document.querySelectorAll('.presets').forEach(el => el.addEventListener('click', e => {
  const b = e.target.closest('[data-v]'); if (!b) return;
  const [a, z] = b.dataset.v.split(','); const k = el.dataset.for;
  $(k + 'Min').value = a === '0' ? '' : a; $(k + 'Max').value = z || '';
  store.set('filters', readF()); schedule();
}));
function setMode(m, quiet) {
  const was = F.mode; F.mode = m === 'comps' ? 'comps' : 'props';
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === F.mode));
  document.body.classList.toggle('comps', F.mode === 'comps');
  if (was !== F.mode) $('sort').value = F.mode === 'comps' ? 'sold' : 'score';
  if (!quiet) { store.set('filters', readF()); if (results.length || everRan) applyFilters(); }
}
function setArea(a, quiet) {
  F.area = a;
  for (const b of document.querySelectorAll('[data-area]')) b.setAttribute('aria-pressed', String(b.dataset.area === a));
  $('radiusRow').hidden = a !== 'radius'; $('countyRow').hidden = a !== 'county';
  drawRing();
  if (!quiet) { store.set('filters', readF()); schedule(); }
}
$('modeSeg').onclick = e => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); };
$('areaSeg').onclick = e => { const b = e.target.closest('[data-area]'); if (b) setArea(b.dataset.area); };
$('county').innerHTML = '<option value="">Pick a county</option>' + Object.keys(C.counties).sort().map(n => `<option>${esc(n)}</option>`).join('');
$('clearBtn').onclick = () => {
  writeF({ classes: ['ind'], bsfMin: '', bsfMax: '', acMin: '', acMax: '', yrMin: '', yrMax: '', cover: '', jvMin: '', jvMax: '', soldFrom: '', soldTo: '', held: '', owner: '', port: '', ownerQ: '', zipQ: '', scoreMin: '', qualOnly: false, oos: false, absentee: false, hasTruck: false, hasEpa: false, hasTrouble: false, hasActivity: false, hasPermit: false, newPermit: false });
  store.set('classes', ['ind']); store.set('filters', readF()); schedule();
};

function matches(p, f, codes) {
  if (codes && !codes.has(p.code)) return false;
  const bsf = p.bsf || 0, ac = p.ac || 0;
  if (f.bsfMin !== '' && bsf < +f.bsfMin) return false;
  if (f.bsfMax !== '' && bsf > +f.bsfMax) return false;
  if (f.acMin !== '' && ac < +f.acMin) return false;
  if (f.acMax !== '' && ac > +f.acMax) return false;
  if (f.yrMin !== '' && (!p.yr || p.yr < +f.yrMin)) return false;
  if (f.yrMax !== '' && (!p.yr || p.yr > +f.yrMax)) return false;
  if (f.jvMin !== '' && (p.jv || 0) < +f.jvMin) return false;
  if (f.jvMax !== '' && (p.jv || 0) > +f.jvMax) return false;
  if (f.soldFrom !== '' && (!p.saleYr || p.saleYr < +f.soldFrom)) return false;
  if (f.soldTo !== '' && (!p.saleYr || p.saleYr > +f.soldTo)) return false;
  if (f.qualOnly && (!(p.salePrc > 1000) || (p.saleQ != null && p.src !== 'hc' && p.src !== 'swf' && !qualified(p.saleQ)))) return false;
  if (f.held !== '' && p.saleYr && NOW_YR - p.saleYr < +f.held) return false;
  if (f.cover) {
    const c = coverage(p);
    if (f.cover === 'none' && bsf > 0) return false;
    if (f.cover === 'low' && !(c != null && bsf > 0 && c < 0.2)) return false;
    if (f.cover === 'mid' && !(c != null && c >= 0.2 && c <= 0.45)) return false;
    if (f.cover === 'high' && !(c != null && c > 0.45)) return false;
  }
  if (f.owner && ownerType(p.owner) !== f.owner) return false;
  if (f.oos && !(p.mailState && p.mailState !== 'FL')) return false;
  if (f.hasTruck && !p.occ?.some(o => o[0] === 'fmcsa')) return false;
  if (f.hasEpa && !p.occ?.some(o => o[0] === 'epa')) return false;
  if (f.hasTrouble && !p.rec?.some(r => TROUBLE.has(r[1]))) return false;
  if (f.hasActivity && !p.rec?.some(r => ACTIVITY.has(r[1]))) return false;
  if (f.hasPermit && !p.perm?.length) return false;
  if (f.newPermit && !p.perm?.some(r => +String(r[1]).slice(0, 4) >= NOW_YR - 3)) return false;
  if (f.absentee && !(p.mailState && p.mailState !== 'FL') && !(p.mailCity && p.city && normCity(p.mailCity) !== normCity(p.city))) return false;
  if (f.port && p.port != null) { if (f.port === '1' && p.port !== 1) return false; if (f.port === '2-5' && (p.port < 2 || p.port > 5)) return false; if (f.port === '6' && p.port < 6) return false; }
  if (f.ownerQ && !String(p.owner || '').toUpperCase().includes(f.ownerQ.toUpperCase())) return false;
  if (f._zips && !f._zips.has(String(p.zip || '').slice(0, 5))) return false;
  if (f.scoreMin !== '' && scoreOf(p) < +f.scoreMin) return false;
  return true;
}

/* ---------- search ---------- */
let results = [], selId = null, lastCounts = null, everRan = false, pool = [], poolKey = '', poolLive = false;
const resRenderer = L.canvas({ padding: 0.3 });
const resLayer = L.layerGroup().addTo(map);
const markerOf = new Map();
function radiusPx(p) { const s = p.bsf || 0; return s > 200000 ? 9 : s > 50000 ? 7.5 : s > 10000 ? 6 : s > 0 ? 5 : 4.5; }
function areaBounds(f) {
  if (f.area === 'radius' && pin) return L.latLng(pin.getLatLng()).toBounds(+f.radius * 1609.34 * 2);
  return map.getBounds();
}
async function areaCounties(f) {
  const list = await loadCountyList();
  if (f.area === 'county') return f.county && C.counties[f.county] ? [C.counties[f.county]] : [];
  const b = areaBounds(f);
  const hit = Object.entries(list).filter(([, v]) => v.b && b.intersects(L.latLngBounds([v.b[1], v.b[0]], [v.b[3], v.b[2]]))).map(([k]) => +k);
  if (hit.length) return hit;
  // No index yet for this spot. Ask the geocoder which county the center sits in.
  const c = await countyAt(f.area === 'radius' && pin ? pin.getLatLng() : map.getCenter());
  return c.fl && C.counties[c.name] ? [C.counties[c.name]] : [];
}
function inArea(p, f, b) {
  if (p.lat == null) return false;
  if (f.area === 'county') return true;
  if (f.area === 'radius' && pin) return map.distance([p.lat, p.lng], pin.getLatLng()) <= +f.radius * 1609.34;
  return b.contains([p.lat, p.lng]);
}
// Live search for a county that has no index file yet.
async function liveSearch(co, f) {
  const cname = COUNTY_OF[co];
  const codes = C.classes.filter(k => f.classes.includes(k.id)).flatMap(k => k.codes);
  const center = f.area === 'radius' && pin ? pin.getLatLng() : map.getCenter();
  const geomP = f.area === 'radius' && pin
    ? { ...ptGeom(center), distance: +f.radius, units: 'esriSRUnit_StatuteMile' }
    : f.area === 'view' ? { geometry: envelope(), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects' } : {};
  const lid = swfLayer(cname);
  if (co === 39 || lid) {
    try { return await liveCounty(co, lid, codes, geomP, f); } catch { /* county server down. Use the state roll. */ }
  }
  return liveState(co, cname, codes, f, center);
}
async function liveCounty(co, lid, codes, geomP, f) {
  {
    const H = co === 39;
    const w = [];
    if (codes.length) w.push(H ? '(' + codes.map(c => `DOR_CODE LIKE '${c}%'`).join(' OR ') + ')' : `DORUSECODE IN (${codes.map(c => +c).join(',')})`);
    if (f.bsfMin !== '') w.push(`${H ? 'HEAT_AR' : 'TOT_LVG_AREA'} >= ${+f.bsfMin}`);
    if (f.bsfMax !== '') w.push(`${H ? 'HEAT_AR' : 'TOT_LVG_AREA'} <= ${+f.bsfMax}`);
    if (f.acMin !== '') w.push(`${H ? 'ACREAGE' : 'AREANO'} >= ${+f.acMin}`);
    if (f.acMax !== '') w.push(`${H ? 'ACREAGE' : 'AREANO'} <= ${+f.acMax}`);
    const url = H ? C.parcels.hc.url : C.parcels.swf.url + '/' + lid;
    const out = [];
    for (let off = 0; off < 4000; off += 1000) {
      const j = await query(url, { where: w.join(' AND ') || '1=1', ...geomP, outFields: H ? HC_F : SWF_F, returnGeometry: true, outSR: 4326, resultOffset: off, resultRecordCount: 1000, orderByFields: 'OBJECTID', f: 'geojson' });
      out.push(...j.features.map(H ? normHC : normSWF));
      if (j.features.length < 1000) break;
    }
    return out;
  }
}
async function liveState(co, cname, codes, f, center) {
  status(`Searching the ${cname} County roll live. This county's fast index is still building…`);
  const w = [`CO_NO = ${co}`];
  if (codes.length) w.push(`DOR_UC IN (${codes.map(c => `'0${c}'`).join(',')})`);
  if (f.bsfMin !== '') w.push(`TOT_LVG_AR >= ${+f.bsfMin}`);
  if (f.bsfMax !== '') w.push(`TOT_LVG_AR <= ${+f.bsfMax}`);
  const j = await query(C.parcels.fl.url, { where: w.join(' AND '), outFields: FL_F, returnGeometry: false, returnCentroid: true, outSR: 4326, resultRecordCount: 2000 }, 90000);
  return (j.features || []).map(ft => { const p = normFL({ properties: ft.attributes, geometry: null }); p.lat = ft.centroid?.y; p.lng = ft.centroid?.x; return p; });
}

let running = false, again = false;
async function run(opts = {}) {
  if (running) { again = true; return; }
  const f = readF();
  if (f.area === 'radius' && !pin) setPin(map.getCenter(), 'the map center');
  if (f.area === 'county' && !f.county) { if (!opts.auto) toast('Pick a county.'); return; }
  if (f.area === 'view' && map.getZoom() < 9) { liveMsg('Zoom in closer', 'Map view search works at city scale. Or pick County or Radius above.'); if (!opts.auto) toast('Zoom in, or switch the area to County or Radius.'); return; }
  running = true; everRan = true; $('runBtn').disabled = true;
  try {
    const cos = await areaCounties(f);
    if (!cos.length) throw new Error('That spot is outside Florida. Florida comes first. Other states are on the roadmap.');
    if (cos.length > 8) throw new Error('That view covers too many counties. Zoom in or pick a county.');
    const b = areaBounds(f);
    const key = JSON.stringify([f.area, f.radius, f.county, f.area === 'view' ? map.getBounds().toBBoxString() : '', pin ? pin.getLatLng() : '']);
    const list = await loadCountyList();
    let all = [];
    let liveUsed = false;
    if (key === poolKey) { applyFilters(f); if (!opts.auto) tab('results'); return; }
    for (const co of cos) {
      if (list[co]) {
        status(idxCache.has(co) ? '' : `Loading ${COUNTY_OF[co]} County…`);
        try { all.push(...(await loadIndex(co))); continue; } catch { /* fall back to live */ }
      }
      liveUsed = true;
      status(`Searching ${COUNTY_OF[co]} County…`);
      all.push(...(await liveSearch(co, f)));
    }
    pool = all.filter(p => inArea(p, f, b)); poolKey = liveUsed ? '' : key; poolLive = liveUsed;
    applyFilters(f);
    status('');
    if (!opts.auto) { tab('results'); if (f.area === 'radius' && ring) map.fitBounds(ring.getBounds(), { padding: [20, 20] }); }
    if (f.area === 'county' && !opts.auto && pool.length) { const lb = L.latLngBounds(pool.map(p => [p.lat, p.lng])); map.fitBounds(lb, { padding: [20, 20] }); }
  } catch (e) {
    status(''); if (!opts.auto) toast(e.message || 'Search failed. Try again.'); liveMsg('Search did not finish', e.message || 'Try again in a moment.');
  } finally {
    running = false; $('runBtn').disabled = false;
    if (again) { again = false; run({ auto: true }); }
  }
}
let compSrc = null, compCache = [];
/** One record per sale. A sale that covered several parcels counts once, with their SF and acres added up. */
function compsOf(list) {
  if (compSrc === list) return compCache;
  const groups = new Map();
  for (const p of list) {
    if (!(p.salePrc > 1000) || !p.saleYr) continue;
    const k = p.mp && p.bk ? `${p.co}|${p.bk}|${p.salePrc}` : 'p|' + p.id;
    const g = groups.get(k); if (g) g.push(p); else groups.set(k, [p]);
  }
  compCache = [...groups.values()].map(g => {
    const top = g.reduce((a, b) => (b.bsf || 0) > (a.bsf || 0) ? b : a);
    return { ...top, id: 'c:' + top.id, comp: true, parcels: g.length, bsf: g.reduce((t, p) => t + (p.bsf || 0), 0) || null, ac: Math.round(g.reduce((t, p) => t + (p.ac || 0), 0) * 100) / 100 || null };
  });
  compSrc = list;
  return compCache;
}
const psfOf = p => p.salePrc > 1000 && p.bsf >= 500 && p.vi !== 'V' ? p.salePrc / p.bsf : 0;
const pacOf = p => p.salePrc > 1000 && p.ac > 0.05 ? p.salePrc / p.ac : 0;
const quart = (a, q) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
function applyFilters(f = readF()) {
  f._zips = f.zipQ ? new Set(f.zipQ.split(/[\s,]+/).filter(Boolean).map(z => z.slice(0, 5))) : null;
  const codes = f.classes.length ? new Set(C.classes.filter(k => f.classes.includes(k.id)).flatMap(k => k.codes)) : null;
  const comps = F.mode === 'comps';
  if (comps) f = { ...f, qualOnly: true, soldFrom: f.soldFrom !== '' ? f.soldFrom : String(NOW_YR - 3), scoreMin: '' };
  const src = comps ? compsOf(pool) : pool;
  // Counts per type for the chips, using every filter except type.
  const counts = {};
  for (const p of src) { const k = CLASS_OF[p.code]; if (k && matches(p, f, null)) counts[k.id] = (counts[k.id] || 0) + 1; }
  lastCounts = counts; renderChips(counts);
  results = src.filter(p => matches(p, f, codes));
  for (const p of results) scoreOf(p);
  drawResults();
}
let sTimer2 = null;
function schedule() { if (!everRan) return; clearTimeout(sTimer2); sTimer2 = setTimeout(() => run({ auto: true }), 350); }
let moveTimer = null;
function onMove() { if (F.area !== 'view' || map.getZoom() < 11) return; clearTimeout(moveTimer); moveTimer = setTimeout(() => run({ auto: true }), 400); }
$('runBtn').onclick = () => run();

function liveMsg(n, s) { $('resInfo').textContent = n; $('runBtn').textContent = /^\d/.test(n) ? 'Show ' + n : 'Show properties'; $('srcHint').textContent = s || ''; }

const SORTS = {
  score: p => -scoreOf(p), bsf: p => -(p.bsf || 0), ac: p => -(p.ac || 0), val: p => -(p.jv || 0),
  held: p => p.saleYr || 0, sold: p => -((p.saleYr || 0) * 12 + (p.saleMo || 0)), yr: p => -(p.yr || 0),
  psf: p => -psfOf(p), pac: p => -pacOf(p), price: p => -(p.salePrc || 0)
};
function sorted() { const k = SORTS[$('sort').value] || SORTS.score; return [...results].sort((a, b) => k(a) - k(b)); }
let shown = 300;
function drawResults() {
  resLayer.clearLayers(); markerOf.clear();
  for (const p of results) {
    if (p.lat == null) continue;
    const k = classOf(p);
    const m = L.circleMarker([p.lat, p.lng], { renderer: resRenderer, radius: radiusPx(p), color: p.id === selId ? '#ffffff' : '#0b0f14', weight: p.id === selId ? 3 : 1.2, fillColor: k?.color || '#999', fillOpacity: .92 });
    m.bindTooltip(`<b>${esc(p.site || p.pid)}</b><br>${esc(p.comp ? [money(p.salePrc), p.saleDate, psfOf(p) ? '$' + fmt(psfOf(p)) + '/SF' : ''].filter(Boolean).join(' · ') : [p.bsf ? fmt(p.bsf) + ' SF' : '', p.ac ? fmt(p.ac, 2) + ' ac' : '', useName(p)].filter(Boolean).join(' · '))}`, { direction: 'top', offset: [0, -6] });
    m.on('click', e => { L.DomEvent.stop(e); openRec(p); });
    m.addTo(resLayer); markerOf.set(p.id, m);
  }
  const n = results.length;
  const sf = results.reduce((t, p) => t + (p.bsf || 0), 0), ac = results.reduce((t, p) => t + (p.ac || 0), 0);
  if (everRan && F.mode === 'comps') {
    const ps = results.map(psfOf).filter(Boolean), pa = results.filter(p => !p.bsf || p.vi === 'V').map(pacOf).filter(Boolean);
    liveMsg(n ? `${fmt(n)} sale${n > 1 ? 's' : ''}` : 'No sales', n ? [ps.length ? `Median $${fmt(quart(ps, .5))}/SF, middle half $${fmt(quart(ps, .25))} to $${fmt(quart(ps, .75))}` : '', pa.length ? `land median $${short(quart(pa, .5))}/ac` : ''].filter(Boolean).join(' · ') + `. Arm's length sales since ${readF().soldFrom || NOW_YR - 3}.` : 'Widen the area, the years or the size range.');
  } else if (everRan) liveMsg(n ? `${fmt(n)} properties` : 'No matches', n ? `${short(sf)} SF · ${fmt(ac, 0)} acres${poolLive ? '' : ` · ${fmt(pool.length)} parcels in the area`}` : 'Widen the area or loosen a filter.');
  drawLegend();
  shown = 300; drawList();
}
function drawList() {
  const list = sorted();
  const sum = F.mode === 'comps' && list.length && $('srcHint').textContent ? `<li class="sumrow">${esc($('srcHint').textContent)}</li>` : '';
  $('results').innerHTML = list.length ? sum + list.slice(0, shown).map(cardHtml).join('') + (list.length > shown ? `<li class="more"><button class="btn sm ghost" type="button" data-more>Show ${fmt(Math.min(300, list.length - shown))} more of ${fmt(list.length - shown)}</button></li>` : '')
    : `<li class="empty">${everRan ? 'No properties match. Try a wider area or fewer filters.' : 'Pick an area and filters, then press Show properties.'}</li>`;
}
const MON = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function compHtml(p) {
  const k = classOf(p), psf = psfOf(p), pac = pacOf(p);
  return `<li><button type="button" class="card" data-id="${esc(p.id)}" aria-current="${p.id === selId}">
    <span class="t"><i class="dot" style="background:${k?.color || '#999'}"></i>${esc(p.site || p.pid)}</span><span class="price">${money(p.salePrc)}</span>
    <span class="u">${esc(useName(p))}${p.city ? ' · ' + esc(p.city) : ''}</span><span class="when">${p.saleMo ? MON[p.saleMo] + ' ' : ''}${p.saleYr}</span>
    <span class="m">${psf ? `<b>$${fmt(psf)}</b><span>/SF</span>` : ''}${pac && (!p.bsf || p.vi === 'V') ? `<b>$${short(pac)}</b><span>/ac</span>` : ''}${p.bsf ? `<b>${fmt(p.bsf)}</b><span>SF</span>` : ''}${p.ac ? `<b>${fmt(p.ac, 2)}</b><span>ac</span>` : ''}${p.yr ? `<span>Built</span><b>${p.yr}</b>` : ''}</span>
    <span class="o">Buyer ${esc(p.owner || '')}${p.parcels > 1 ? ` <span class="tag b">${p.parcels} parcels, one sale</span>` : ''}${p.vi === 'V' ? ' <span class="tag">Vacant at sale</span>' : ''}</span></button></li>`;
}
function cardHtml(p) {
  if (p.comp) return compHtml(p);
  const k = classOf(p), s = scoreOf(p), held = p.saleYr ? NOW_YR - p.saleYr : null;
  return `<li><button type="button" class="card" data-id="${esc(p.id)}" aria-current="${p.id === selId}">
    <span class="t"><i class="dot" style="background:${k?.color || '#999'}"></i>${esc(p.site || p.pid)}</span><span class="score ${scoreCls(s)}" title="Prospect score">${s}</span>
    <span class="u">${esc(useName(p))}${p.city ? ' · ' + esc(p.city) : ''}</span><span></span>
    <span class="m">${p.bsf ? `<b>${fmt(p.bsf)}</b><span>SF</span>` : ''}${p.ac ? `<b>${fmt(p.ac, 2)}</b><span>ac</span>` : ''}${p.yr ? `<span>Built</span><b>${p.yr}</b>` : ''}${held != null ? `<span>Held</span><b>${held}y</b>` : ''}</span>
    <span class="o">${esc(p.owner || '')}${p.occ?.length ? ` <span class="tag g">${p.occ.length} business${p.occ.length > 1 ? 'es' : ''} on file</span>` : ''}${(() => { const t = p.rec?.find(r => TROUBLE.has(r[1])) || p.rec?.find(r => ACTIVITY.has(r[1])); return t ? ` <span class="tag ${recTag(t[1])}">${esc(t[1])} ${esc(t[0].slice(0, 7))}</span>` : ''; })()}${p.perm?.length && +String(p.perm[0][1]).slice(0, 4) >= NOW_YR - 3 ? ` <span class="tag a">Permit ${esc(String(p.perm[0][1]).slice(0, 4))}</span>` : ''}</span></button></li>`;
}
$('results').onclick = e => {
  if (e.target.closest('[data-more]')) { shown += 300; drawList(); return; }
  const b = e.target.closest('[data-id]'); if (!b) return;
  const p = results.find(r => r.id === b.dataset.id); if (p) { openRec(p, true); }
};
$('sort').onchange = drawList;

function drawLegend() {
  const ids = new Set(results.map(p => classOf(p)?.id));
  const el = $('legend');
  el.hidden = !results.length;
  el.innerHTML = C.classes.filter(k => ids.has(k.id)).map(k => `<span><i class="dot" style="background:${k.color}"></i>${esc(k.name)}</span>`).join('');
}

/* ---------- CSV ---------- */
const COLS = [['Score', p => scoreOf(p)], ['Address', p => p.site], ['City', p => p.city], ['ZIP', p => p.zip], ['County', p => p.county], ['Parcel ID', p => p.pid], ['Use', p => useName(p)], ['Building SF', p => p.bsf], ['Acres', p => p.ac?.toFixed?.(2)], ['Year built', p => p.yr], ['Just value', p => p.jv], ['Land value', p => p.land], ['Last sale', p => p.saleDate], ['Sale price', p => p.salePrc], ['Sale $/SF', p => psfOf(p) ? Math.round(psfOf(p)) : ''], ['Sale $/acre', p => pacOf(p) ? Math.round(pacOf(p)) : ''], ['Parcels in sale', p => p.parcels || 1], ['Vacant at sale', p => p.vi === 'V' ? 'Yes' : p.vi === 'I' ? 'No' : ''], ['Deed book/page', p => p.bk || ''], ['Owner', p => p.owner], ['Owner type', p => OWNER_LABEL[ownerType(p.owner)] || ''], ['Mailing address', p => p.mail], ['Owner parcels in county', p => p.port], ['Latitude', p => p.lat?.toFixed?.(6)], ['Longitude', p => p.lng?.toFixed?.(6)], ['Status', p => p.status], ['Notes', p => p.notes]];
function csv(rows) { const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }; return [COLS.map(c => c[0]).join(','), ...rows.map(p => COLS.map(c => q(c[1](p))).join(','))].join('\n'); }
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
$('csvBtn').onclick = () => results.length ? download(`site-source-${new Date().toLocaleDateString('en-CA')}.csv`, csv(sorted())) : toast('Run a search first.');

/* ---------- parcel detail ---------- */
let selLayer = null, cur = null;
function fitParcel(p) { try { if (p.geom) map.fitBounds(L.geoJSON(p.geom).getBounds(), { maxZoom: 18, padding: [60, 60] }); else if (p.lat != null) map.setView([p.lat, p.lng], Math.max(map.getZoom(), 17)); } catch { /* no geometry */ } }
function highlight(p) {
  if (selLayer) map.removeLayer(selLayer);
  selLayer = p?.geom ? L.geoJSON(p.geom, { style: { color: '#19d38a', weight: 3, fillColor: '#19d38a', fillOpacity: .12 }, interactive: false }).addTo(map) : null;
}
function restyleSel() {
  for (const [id, m] of markerOf) m.setStyle({ color: id === selId ? '#ffffff' : '#0b0f14', weight: id === selId ? 3 : 1.2 });
  for (const b of $('results').querySelectorAll('[data-id]')) b.setAttribute('aria-current', String(b.dataset.id === selId));
}
const gmaps = c => `https://www.google.com/maps/search/?api=1&query=${c.lat},${c.lng}`;
const street = c => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${c.lat},${c.lng}`;
const sunbiz = n => `https://search.sunbiz.org/Inquiry/CorporationSearch/SearchResults?inquiryType=EntityName&searchTerm=${encodeURIComponent(n)}`;
const safeUrl = u => /^https:\/\//i.test(String(u || '')) ? String(u) : '';

// Open a search result: show it right away, then pull the parcel outline and the live county record.
async function openRec(p, fly) {
  openParcel(p);
  if (fly) fitParcel(p);
  if (p.geom || p._geomTried) return;
  p._geomTried = true;
  try {
    let full = null;
    const ll = L.latLng(p.lat, p.lng);
    if (p.src === 'idx') {
      const j = await query(C.parcels.fl.url, { where: `CO_NO = ${p.co} AND PARCEL_ID = '${String(p.pid).replace(/'/g, "''")}'`, outFields: 'PARCEL_ID', returnGeometry: true, outSR: 4326, f: 'geojson' }, 30000);
      if (j.features?.[0]) p.geom = j.features[0].geometry;
      const live = C.liveCounties.includes(p.county);
      if (live) { const at = p.geom ? centroid({ geom: p.geom }) : ll; full = await parcelAt(L.latLng(at.lat, at.lng)).catch(() => null); }
    } else full = await parcelAt(ll).catch(() => null);
    if (full) {
      // Keep the statewide sale if the county copy has none.
      if (!full.saleYr && p.saleYr) { full.saleYr = p.saleYr; full.saleDate = p.saleDate; full.salePrc = p.salePrc; full.saleQ = p.saleQ; }
      full.port = p.port; full.occ = full.occ || p.occ; full.rec = full.rec || p.rec; full.perm = full.perm || p.perm; full.sale2Yr = full.sale2Yr || p.sale2Yr; full.sale2Prc = full.sale2Prc || p.sale2Prc;
      Object.assign(p, { ...full, id: p.id, src: p.src === 'idx' ? 'idx' : full.src, liveSrc: full.src, _score: null });
    }
    if (cur === p) { const sc = $('detail').scrollTop; openParcel(p, { keep: true }); $('detail').scrollTop = sc; if (fly) fitParcel(p); }
  } catch { /* the card still shows the index data */ }
}

function openParcel(p, opt = {}) {
  if (!p) return;
  cur = p; selId = p.id; highlight(p); restyleSel();
  $('layers').hidden = true;
  const k = classOf(p), c = centroid(p) || map.getCenter();
  const saved = savedList().find(s => s.id === p.id);
  const s = scoreOf(p);
  const kv = [['Building', p.bsf ? fmt(p.bsf) + ' SF' : ''], ['Land', p.ac ? fmt(p.ac, 2) + ' ac' : ''], ['Built', p.yr || ''], ['Just value', money(p.jv)], ['Last sale', p.salePrc > 100 ? money(p.salePrc) : ''], ['Sold', p.saleDate || '']].filter(x => x[1] !== '' && x[1] != null);
  const more = [['Land value', money(p.land)], ['Value per SF', p.jv && p.bsf >= 1500 ? '$' + fmt(p.jv / p.bsf) : ''], ['Sale per SF', p.salePrc > 1000 && p.bsf ? '$' + fmt(p.salePrc / p.bsf) : ''], ['Coverage', coverage(p) ? fmt(100 * coverage(p)) + '%' : ''], ['Land per acre', p.land && p.ac ? '$' + short(p.land / p.ac) : ''], ['Buildings', p.bldgs > 1 ? p.bldgs : ''], ['Parcel ID', p.pid]].filter(x => x[1] !== '' && x[1] != null);
  const ot = ownerType(p.owner);
  const llc = ot === 'entity';
  const flags = [p.mailState && p.mailState !== 'FL' ? `<span class="tag a">Out of state</span>` : '', ot ? `<span class="tag ${ot === 'trust' ? 'b' : ''}">${OWNER_LABEL[ot]}</span>` : '', p.saleYr ? `<span class="tag">Held ${NOW_YR - p.saleYr} years</span>` : '', p.port > 1 ? `<span class="tag">Owns ${p.port} in county</span>` : ''].join(' ');
  const src = p.liveSrc || p.src;
  const srcName = src === 'idx' ? 'Florida DOR 2026 tax roll' : C.parcels[src]?.name || '';
  const sales = [[p.saleDate, p.salePrc, p.saleQ], [p.sale2Yr, p.sale2Prc]].filter(x => x[0] && x[1] > 100);
  const fold = (title, body, open) => `<details class="fold"${open ? ' open' : ''}><summary>${title}</summary><div class="fbody">${body}</div></details>`;
  const wasOpen = opt.keep ? [...$('detail').querySelectorAll('details[open] > summary')].map(x => x.textContent.trim()) : [];
  $('detail').innerHTML = `<div class="dhead"><button class="x" type="button" data-act="close" aria-label="Close">×</button>
    <div class="dial" style="background:conic-gradient(${s >= 55 ? 'var(--acc)' : s >= 40 ? 'var(--amber)' : 'var(--mut2)'} ${s * 3.6}deg,var(--line) 0)" title="Prospect score"><b>${s}</b></div>
    <h2>${esc(p.site || 'No site address')}</h2>
    <div class="sub"><i class="dot" style="background:${k?.color || '#999'}"></i>${esc(useName(p))} · ${esc([p.city, p.zip].filter(Boolean).join(' '))}${p.county ? ' · ' + esc(p.county) + ' County' : ''}</div></div>
  <div class="dbody">
  <div class="owner">
    <span class="olbl">Owner</span>
    <div class="oname">${esc(p.owner || 'Not listed')}</div>
    <div class="omail">${esc(p.mail || '')}</div>
    <div class="oflags">${flags}</div>
    ${llc ? `<div class="llc"><div><b>This owner is a company.</b><span>Sunbiz shows the officers, managers and registered agent behind it.</span></div><a class="btn sm pri" href="${sunbiz(p.owner)}" target="_blank" rel="noopener">Find the people</a></div>` : ''}
    <div id="portBox"></div>
  </div>
  ${p.occ?.length ? `<div class="occ"><span class="olbl">Who's inside</span>${p.occ.slice(0, 8).map(o => `<div class="orow"><div><small class="osrc">${o[0] === 'epa' ? 'EPA facility' : 'Trucking company'}</small><b>${esc(o[1])}</b><span>${esc(o[2])}</span>${o[4] ? `<span>Officer ${esc(o[4])}</span>` : ''}</div>${o[3] ? `<a class="btn sm ghost" href="tel:${esc(o[3])}">${esc(fmtPhone(o[3]))}</a>` : ''}</div>`).join('')}${p.occ.length > 8 ? `<p class="hint">Plus ${p.occ.length - 8} more at this address.</p>` : ''}<p class="hint">Businesses registered at this address with FMCSA and EPA. Older EPA records can name a past occupant.</p></div>` : ''}
  ${p.perm?.length ? `<div class="occ recs"><span class="olbl">Permits</span>${p.perm.slice(0, 8).map(r => `<div class="rrow"><span class="rdate">${esc(String(r[1]).slice(0, r[0] === 'fdot' ? 4 : 10))}</span><div><span class="tag ${+String(r[1]).slice(0, 4) >= NOW_YR - 3 ? 'a' : ''}">${esc(r[2])}</span>${r[6] ? ` <b>${money(r[6])}</b>` : ''}${r[7] ? ` <small>${fmt(r[7])} SF</small>` : ''}${r[4] ? `<span>${esc(r[4])}</span>` : ''}${r[5] ? `<small>Applicant: ${esc(r[5])}</small>` : ''}<small>${esc(r[3] || '')}${r[0] === 'fdot' && r[8] ? ` · <a href="${esc(r[8])}" target="_blank" rel="noopener">Open FDOT file</a>` : r[8] ? ` · Permit ${esc(r[8])}` : ''}</small></div></div>`).join('')}${p.perm.length > 8 ? `<p class="hint">Plus ${p.perm.length - 8} older permits.</p>` : ''}<p class="hint">State road driveway and drainage permits from FDOT, statewide. Hillsborough new commercial building permits through 2021. A new driveway permit usually means a site is being built or changing use.</p></div>` : ''}
  ${p.rec?.length ? `<div class="occ recs"><span class="olbl">Clerk recordings under this owner</span>${p.rec.slice(0, 10).map(r => `<div class="rrow"><span class="rdate">${esc(r[0])}</span><div><span class="tag ${recTag(r[1])}">${esc(r[1])}</span>${r[2] ? ` <b>${money(r[2])}</b>` : ''}${r[3] ? `<span>${esc(r[3])}</span>` : ''}${r[4] ? `<small>${esc(r[4])}</small>` : ''}<small>Instrument ${esc(r[5])}</small></div></div>`).join('')}${p.rec.length > 10 ? `<p class="hint">Plus ${p.rec.length - 10} older recordings.</p>` : ''}<p class="hint">Matched to the owner's name in the Hillsborough Clerk's daily index. A recording can cover the owner's other property. <a href="https://publicaccess.hillsclerk.com/oripublicaccess/" target="_blank" rel="noopener">Open clerk search</a></p></div>` : ''}
  <div class="kv">${kv.map(([a, b]) => `<div><span>${a}</span><b>${esc(b)}</b></div>`).join('')}</div>
  <div class="links"><a href="${gmaps(c)}" target="_blank" rel="noopener">Google Maps</a><a href="${street(c)}" target="_blank" rel="noopener">Street View</a>${src === 'hc' ? `<a href="https://gis.hcpafl.org/propertysearch/" target="_blank" rel="noopener">Appraiser</a>` : ''}${safeUrl(p.link) ? `<a href="${esc(safeUrl(p.link))}" target="_blank" rel="noopener">Appraiser</a>` : ''}<a href="#" data-act="near">Similar nearby</a><a href="#" data-act="comps">Sale comps</a></div>
  <div class="aroundrow"><span>Search around here</span>${[1, 3, 5, 10].map(r => `<button type="button" class="chip" data-act="around" data-ar="${r}">${r} mi</button>`).join('')}</div>
  ${fold(`Why it scores ${s}`, `<div class="reasons">${(p._reasons || []).map(([t, v]) => `<div><span>${esc(t)}</span><b>${v > 0 ? '+' : ''}${v}</b></div>`).join('') || '<span class="hint">No seller signals.</span>'}</div>`)}
  ${fold('Location', '<div id="loc"><div class="skel"></div></div>')}
  ${fold('Site checks', `<div id="checks">${p.geom ? '<div class="skel"></div>' : '<p class="hint">Loading the parcel outline…</p>'}</div>`)}
  ${fold('Property details', `<div class="rows">${more.map(([a, b]) => `<div><span>${a}</span><div>${esc(b)}${a === 'Parcel ID' ? ' <button class="btn sm ghost" type="button" data-act="copy">Copy</button>' : ''}</div></div>`).join('')}${sales.map(([d, pr, q]) => `<div><span>Sale ${esc(d)}</span><div>${money(pr)}${p.bsf ? ` · $${fmt(pr / p.bsf)}/SF` : ''}${q != null && String(q).trim() ? (qualified(q) ? ' <span class="tag g">Arm\'s length</span>' : '') : ''}</div></div>`).join('')}</div>`)}
  <div id="hitsSec" ${opt.hits?.length ? '' : 'hidden'}>${fold('Layers at this spot', `<div id="hits">${(opt.hits || []).join('')}</div>`, true)}</div>
  ${fold(saved ? 'Saved prospect' : 'Save as prospect', `<div class="save">
    <select id="svStatus" aria-label="Status">${C.statuses.map(x => `<option ${saved?.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
    <textarea id="svNotes" rows="3" placeholder="Notes" aria-label="Notes">${esc(saved?.notes || '')}</textarea>
    <div class="actions" style="position:static;padding:0;background:none"><button class="btn pri" type="button" data-act="save">${saved ? 'Update' : 'Save'}</button>${saved ? '<button class="btn ghost" type="button" data-act="unsave">Remove</button>' : ''}</div>
  </div>`, !!saved)}
  <p class="hint" style="margin-top:14px">Source: ${esc(srcName)}. Public records lag. Verify before you act.</p></div>`;
  for (const d of $('detail').querySelectorAll('details')) if (wasOpen.includes(d.querySelector('summary')?.textContent.trim())) d.open = true;
  $('detail').hidden = false; if (!opt.keep) $('detail').scrollTop = 0;
  locationIntel(p);
  if (p.geom) siteChecks(p);
  portfolio(p);
  if ((p.src === 'swf' || p.liveSrc === 'swf') && !p.saleYr && !p.saleTried) fillSale(p);
}
async function fillSale(p) {
  p.saleTried = true;
  const c = centroid(p); if (!c) return;
  try {
    const j = await query(C.parcels.fl.url, { ...ptGeom(c), outFields: 'SALE_YR1,SALE_MO1,SALE_PRC1,QUAL_CD1,SALE_YR2,SALE_PRC2', returnGeometry: false }, 30000);
    const a = j.features?.[0]?.attributes;
    if (!a || !a.SALE_YR1) return;
    Object.assign(p, { saleYr: a.SALE_YR1, salePrc: a.SALE_PRC1, saleQ: a.QUAL_CD1, sale2Yr: a.SALE_YR2, sale2Prc: a.SALE_PRC2, _score: null, saleDate: (String(a.SALE_MO1 || '').trim() ? String(a.SALE_MO1).trim() + '/' : '') + a.SALE_YR1 });
    if (cur === p) { const sc = $('detail').scrollTop; openParcel(p, { keep: true }); $('detail').scrollTop = sc; }
  } catch { /* no sale info */ }
}
$('detail').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'close') { $('detail').hidden = true; highlight(null); cur = null; selId = null; restyleSel(); return; }
  if (!cur) return;
  if (a === 'copy') { try { await navigator.clipboard.writeText(cur.pid); toast('Parcel ID copied'); } catch { toast(cur.pid); } }
  if (a === 'save') saveProspect(cur, $('svStatus').value, $('svNotes').value);
  if (a === 'unsave') { setSaved(savedList().filter(s => s.id !== cur.id)); openParcel(cur, { keep: true }); toast('Removed from saved'); }
  if (a === 'near') {
    e.preventDefault();
    const c = centroid(cur); if (!c) return;
    setPin(L.latLng(c.lat, c.lng), cur.site || 'This parcel');
    const k = classOf(cur);
    const w = { classes: k ? [k.id] : [], bsfMin: cur.bsf ? Math.round(cur.bsf * 0.6 / 500) * 500 : '', bsfMax: cur.bsf ? Math.round(cur.bsf * 1.6 / 500) * 500 : '', acMin: !cur.bsf && cur.ac ? Math.round(cur.ac * 0.5 * 10) / 10 : '', acMax: !cur.bsf && cur.ac ? Math.round(cur.ac * 2 * 10) / 10 : '', radius: '3' };
    writeF({ ...w, mode: 'props' }); setArea('radius', true); store.set('filters', readF()); run();
  }
  if (a === 'portmap') { showPortfolio(cur.owner); return; }
  if (a === 'portcsv') { portCsv(cur.owner); return; }
  if (a === 'around') {
    const c = centroid(cur); if (!c) return;
    around(L.latLng(c.lat, c.lng), cur.site || 'this property', b.dataset.ar);
    return;
  }
  if (a === 'comps') {
    e.preventDefault();
    const c = centroid(cur); if (!c) return;
    setPin(L.latLng(c.lat, c.lng), cur.site || 'This parcel');
    const k = classOf(cur);
    writeF({ ...readF(), mode: 'comps', classes: k ? [k.id] : [], bsfMin: cur.bsf ? Math.round(cur.bsf * 0.5 / 500) * 500 : '', bsfMax: cur.bsf ? Math.round(cur.bsf * 2 / 500) * 500 : '', acMin: !cur.bsf && cur.ac ? Math.round(cur.ac * 0.4 * 10) / 10 : '', acMax: !cur.bsf && cur.ac ? Math.round(cur.ac * 2.5 * 10) / 10 : '', yrMin: '', yrMax: '', jvMin: '', jvMax: '', soldFrom: String(NOW_YR - 3), soldTo: '', held: '', owner: '', port: '', ownerQ: '', zipQ: '', scoreMin: '', oos: false, absentee: false, hasTruck: false, hasEpa: false, radius: '5' });
    setArea('radius', true); store.set('filters', readF()); run();
  }
  const pb = e.target.closest('[data-port]');
  if (pb) { const r = portCache.get(cur.owner)?.[+pb.dataset.port]; if (r) { map.setView([r.lat, r.lng], 17); status('Loading parcel…'); const p2 = await parcelAt(L.latLng(r.lat, r.lng)).catch(() => null); status(''); if (p2) openParcel(p2); } }
});

/* ---------- owner portfolio, statewide ---------- */
const portCache = new Map();
async function portfolio(p) {
  const el = () => cur === p ? $("portBox") : null;
  if (!p.owner || ownerType(p.owner) === 'gov') return;
  let rows = portCache.get(p.owner);
  if (!rows) {
    try {
      const j = await query(C.parcels.fl.url, { where: `OWN_NAME = '${String(p.owner).replace(/'/g, "''").slice(0, 33)}'`, outFields: 'PARCEL_ID,CO_NO,PHY_ADDR1,PHY_CITY,DOR_UC,TOT_LVG_AR,LND_SQFOOT,JV', returnGeometry: false, returnCentroid: true, outSR: 4326, resultRecordCount: 200 }, 25000);
      rows = (j.features || []).map(f => ({ ...f.attributes, lat: f.centroid?.y, lng: f.centroid?.x }));
      portCache.set(p.owner, rows);
    } catch { return; }
  }
  const box = el(); if (!box) return;
  const others = rows.filter(r => r.PARCEL_ID !== p.pid);
  if (!others.length) { box.innerHTML = `<p class="hint">Only Florida parcel under this owner name.</p>`; return; }
  const jv = rows.reduce((t, r) => t + (r.JV || 0), 0), sf = rows.reduce((t, r) => t + (r.TOT_LVG_AR || 0), 0);
  box.innerHTML = `<details class="fold port"><summary>Owns ${rows.length}${rows.length >= 200 ? '+' : ''} Florida parcels · ${short(sf)} SF · ${money(jv)}</summary>
    <div class="plist">${others.slice(0, 12).map((r) => `<button type="button" data-port="${rows.indexOf(r)}"><b>${esc(r.PHY_ADDR1 || r.PARCEL_ID)}</b><span>${r.TOT_LVG_AR ? short(r.TOT_LVG_AR) + ' SF' : r.LND_SQFOOT ? fmt(r.LND_SQFOOT / 43560, 1) + ' ac' : ''}</span><small>${esc([C.use[String(r.DOR_UC || '').slice(1, 3)], r.PHY_CITY, COUNTY_OF[r.CO_NO] ? COUNTY_OF[r.CO_NO] + ' County' : ''].filter(Boolean).join(' · '))}</small></button>`).join('')}</div>
    ${others.length > 12 ? `<p class="hint">Plus ${others.length - 12} more.</p>` : ''}
    <div class="links" style="margin-top:8px"><a href="#" data-act="portmap">Show all on map</a><a href="#" data-act="portcsv">Download list</a></div></details>`;
}
const portLayer = L.layerGroup().addTo(map);
function showPortfolio(owner) {
  const rows = (portCache.get(owner) || []).filter(r => r.lat != null);
  portLayer.clearLayers(); if (!rows.length) return;
  for (const [i, r] of rows.entries()) L.circleMarker([r.lat, r.lng], { radius: 7, color: '#0b0f14', weight: 2, fillColor: '#ffd23f', fillOpacity: 1 })
    .bindTooltip(esc([r.PHY_ADDR1 || r.PARCEL_ID, r.PHY_CITY].filter(Boolean).join(', ')))
    .on('click', async ev => { L.DomEvent.stop(ev); status('Loading parcel…'); const p2 = await parcelAt(L.latLng(r.lat, r.lng)).catch(() => null); status(''); if (p2) openParcel(p2); else map.setView([r.lat, r.lng], 17); })
    .addTo(portLayer);
  map.fitBounds(L.latLngBounds(rows.map(r => [r.lat, r.lng])), { padding: [60, 60], maxZoom: 15 });
  toast(`${rows.length} properties for ${owner}. Yellow dots. Press Esc to clear.`);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') portLayer.clearLayers(); });
function portCsv(owner) {
  const rows = portCache.get(owner) || [];
  const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const head = ['Owner', 'Address', 'City', 'County', 'Use', 'Building SF', 'Acres', 'Just value', 'Parcel ID'];
  download(`portfolio-${owner.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}.csv`, [head.join(','), ...rows.map(r => [owner, r.PHY_ADDR1, r.PHY_CITY, COUNTY_OF[r.CO_NO], C.use[String(r.DOR_UC || '').slice(1, 3)], r.TOT_LVG_AR, r.LND_SQFOOT ? (r.LND_SQFOOT / 43560).toFixed(2) : '', r.JV, r.PARCEL_ID].map(q).join(','))].join('\n'));
}

/* ---------- location intel ---------- */
const miles = (a, b) => turf.distance([a.lng, a.lat], b, { units: 'miles' });
async function nearest(url, ll, mi, fields, where) {
  const j = await query(url, { ...ptGeom(ll), where: where || '1=1', distance: mi, units: 'esriSRUnit_StatuteMile', outFields: fields, returnGeometry: true, outSR: 4326, resultRecordCount: 200, f: 'geojson' }, 20000);
  let best = null;
  for (const f of j.features || []) {
    let d;
    try {
      const g = f.geometry;
      if (g.type === 'Point') d = miles(ll, g.coordinates);
      else if (/LineString/.test(g.type)) d = turf.pointToLineDistance([ll.lng, ll.lat], f, { units: 'miles' });
      else d = turf.booleanPointInPolygon([ll.lng, ll.lat], f) ? 0 : turf.pointToLineDistance([ll.lng, ll.lat], turf.polygonToLine(f).features?.[0] || turf.polygonToLine(f), { units: 'miles' });
    } catch { continue; }
    if (!best || d < best.d) best = { d, p: f.properties, all: j.features };
  }
  return best || { d: null, all: j.features || [] };
}
const dtxt = d => d < 0.1 ? 'under 500 feet' : fmt(d, 1) + ' mi';
async function locationIntel(p) {
  const c = centroid(p); if (!c) return;
  const ll = L.latLng(c.lat, c.lng), id = p.id, out = {};
  const put = (k, html) => { out[k] = html; if (cur?.id !== id) return; $('loc').innerHTML = ['ix', 'tr', 'rail', 'pow', 'fr', 'oz', 'wp'].filter(x => out[x]).map(x => out[x]).join('') || '<div class="skel"></div>'; };
  const X = C.checks;
  const jobs = [
    nearest(X.interchg, ll, 10, 'ROADWAY,EXIT_NO,INTERCHG_T').then(r => put('ix', r.d != null ? chk(r.d <= 2 ? 'good' : 'info', `Nearest highway interchange: ${dtxt(r.d)}`, r.p.EXIT_NO ? 'Exit ' + esc(r.p.EXIT_NO) : '') : chk('amber', 'No highway interchange within 10 miles'))),
    nearest(X.truck, ll, 0.5, 'TruckAADT,AADT,DESC_FRM,DESC_TO').then(r => { if (r.d != null && r.p.TruckAADT) put('tr', chk('info', `${fmt(r.p.TruckAADT)} trucks a day on the nearest counted road`, `${r.p.AADT ? fmt(r.p.AADT) + ' total vehicles · ' : ''}${esc([r.p.DESC_FRM, r.p.DESC_TO].filter(Boolean).join(' to '))}`)); }),
    nearest(X.rail, ll, 1, 'RROWNER1,TRKRGHTS1,YARDNAME').then(r => put('rail', r.d != null ? chk(r.d <= 0.15 ? 'good' : 'info', `Rail line ${dtxt(r.d)} away`, esc([r.p.RROWNER1, r.p.YARDNAME].filter(Boolean).join(' · ')) + (r.d <= 0.15 ? '. Close enough to look at a spur.' : '')) : chk('', 'No rail within a mile'))),
    nearest(X.power, ll, 1.5, 'OWNER,VOLTAGE,VOLT_CLASS').then(r => {
      if (r.d == null) { put('pow', chk('amber', 'No mapped transmission line within 1.5 miles')); return; }
      const top = r.all.reduce((m, f) => Math.max(m, f.properties.VOLTAGE || 0), 0);
      put('pow', chk('info', `Transmission line ${dtxt(r.d)} away${r.p.VOLTAGE > 0 ? ', ' + r.p.VOLTAGE + ' kV' : ''}`, esc([/NOT AVAILABLE/i.test(r.p.OWNER || '') ? '' : r.p.OWNER, top > (r.p.VOLTAGE || 0) ? `Up to ${top} kV within 1.5 mi` : ''].filter(Boolean).join(' · '))));
    }),
    query(X.freight, { ...ptGeom(ll), outFields: 'DESCRIPT,Employment', returnGeometry: false }, 20000).then(j => { const a = j.features?.[0]?.attributes; if (a) put('fr', chk('good', 'Inside an FDOT freight intensive area', esc([a.DESCRIPT, a.Employment ? fmt(a.Employment) + ' freight jobs' : ''].filter(Boolean).join(' · ')))); }),
    query(X.oz, { ...ptGeom(ll), outFields: 'GEOID10', returnGeometry: false }, 20000).then(j => put('oz', j.features?.length ? chk('good', 'Inside an Opportunity Zone', 'Tract ' + esc(j.features[0].attributes.GEOID10) + '. Capital gains tax benefits can apply.') : chk('', 'Not in an Opportunity Zone'))),
    query(X.wp, { ...ptGeom(ll), distance: 1, units: 'esriSRUnit_StatuteMile', outFields: 'DESCRIPTION,PROJECT_TYPE,FISCAL_YEAR,AMOUNT,WPITEM', returnGeometry: false, resultRecordCount: 100 }, 20000).then(j => {
      const m = new Map(); for (const f of j.features || []) { const a = f.attributes; const k = a.WPITEM || a.DESCRIPTION; const o = m.get(k) || { ...a, AMOUNT: 0, yrs: new Set() }; o.AMOUNT += a.AMOUNT || 0; if (a.FISCAL_YEAR) o.yrs.add(a.FISCAL_YEAR); m.set(k, o); }
      const list = [...m.values()].sort((a, b) => b.AMOUNT - a.AMOUNT);
      if (list.length) put('wp', chk('info', `${list.length} funded FDOT road project${list.length > 1 ? 's' : ''} within a mile`, list.slice(0, 4).map(a => esc([a.DESCRIPTION, a.PROJECT_TYPE, a.yrs.size ? 'FY ' + [...a.yrs].sort().join(', ') : '', a.AMOUNT ? '$' + short(a.AMOUNT) : ''].filter(Boolean).join(' · '))).join('<br>')));
    })
  ];
  await Promise.allSettled(jobs);
  if (cur?.id === id && !Object.keys(out).length) $('loc').innerHTML = '<p class="hint">Location layers did not answer. Try again in a minute.</p>';
}

/* ---------- site checks ---------- */
function esriPoly(g) {
  let gg = g;
  try { const n = JSON.stringify(g).length; if (n > 2500) gg = turf.simplify({ type: 'Feature', geometry: g }, { tolerance: n > 30000 ? 0.0002 : n > 10000 ? 0.0001 : 0.00003, highQuality: false }).geometry; } catch { /* keep */ }
  const rings = gg.type === 'Polygon' ? gg.coordinates : gg.type === 'MultiPolygon' ? gg.coordinates.flat() : [];
  return { rings: rings.map(r => r.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)])), spatialReference: { wkid: 4326 } };
}
const fdate = v => typeof v === 'number' && v > 1e11 ? new Date(v).toLocaleDateString('en-US', { timeZone: 'UTC' }) : v;
function chk(kind, title, note) { return `<div class="check ${kind}"><i></i><div>${title}${note ? `<small>${note}</small>` : ''}</div></div>`; }
const SWF_COUNTIES = ['Hillsborough', 'Pinellas', 'Pasco', 'Hernando', 'Citrus', 'Sumter', 'Polk', 'Manatee', 'Sarasota', 'Hardee', 'DeSoto', 'Charlotte', 'Highlands', 'Levy', 'Marion', 'Lake'];
const checkCache = new Map();
async function siteChecks(p) {
  const id = p.id;
  const order = ['sewer', 'wet', 'erp', 'zon', 'flu', 'comp', 'clean', 'brown', 'tank', 'flood'];
  const paint = o => { if (cur?.id === id && $('checks')) $('checks').innerHTML = order.filter(x => o[x]).map(x => o[x]).join('') || '<div class="skel"></div>'; };
  // The card redraws when more data arrives. Show what is done and keep the checks already running.
  if (checkCache.has(id)) { paint(checkCache.get(id)); return; }
  const out = {}; checkCache.set(id, out);
  if (checkCache.size > 60) checkCache.delete(checkCache.keys().next().value);
  const put = (k, html) => { if (k === 'zon' && out.zon && /^Zoning: /.test(html) && html.includes('property appraiser')) return; out[k] = html; paint(out); };
  const poly = esriPoly(p.geom);
  const g = { geometry: poly, geometryType: 'esriGeometryPolygon', inSR: 4326, spatialRel: 'esriSpatialRelIntersects' };
  const c = centroid(p);
  // Big outlines can be too long for a GET. Fall back to a point and radius.
  const big = JSON.stringify(poly).length > 5000;
  const near = mi => big && c ? { ...ptGeom(c), distance: mi + Math.sqrt((p.ac || 1) * 0.0015625) / 2, units: 'esriSRUnit_StatuteMile' } : { ...g, distance: mi, units: 'esriSRUnit_StatuteMile' };
  const parcelF = { type: 'Feature', geometry: p.geom, properties: {} };
  const tasks = [];
  // Query wetlands by the parcel's bounding box (a short GET the server allows), then cut them to the parcel here.
  const bb = turf.bbox(parcelF);
  const gBox = { geometry: { xmin: bb[0], ymin: bb[1], xmax: bb[2], ymax: bb[3], spatialReference: { wkid: 4326 } }, geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects' };
  tasks.push(query(C.checks.wetlands, { ...gBox, outFields: 'WETLAND_TYPE,ATTRIBUTE', returnGeometry: true, outSR: 4326, f: 'geojson' }, 30000).then(j => {
    let wet = 0; const types = new Set();
    for (const f of j.features || []) { try { const x = turf.intersect(turf.featureCollection([parcelF, f])); if (x) { wet += turf.area(x); types.add(f.properties.WETLAND_TYPE); } } catch { /* skip bad ring */ } }
    const wac = wet / 4046.86, tot = p.ac || turf.area(parcelF) / 4046.86;
    if (wac < 0.01) put('wet', chk('good', `No mapped wetlands on the parcel`, `Buildable acres before setbacks: <b>${fmt(tot, 2)}</b>`));
    else put('wet', chk('bad', `${fmt(wac, 2)} acres of mapped wetlands (${fmt(100 * wac / tot)}%)`, `Estimated buildable: <b>${fmt(Math.max(0, tot - wac), 2)} acres</b> of ${fmt(tot, 2)}. ${esc([...types].join(', '))}. NWI is a guide, not a jurisdictional line.`));
  }).catch(() => put('wet', chk('', 'Wetlands check did not answer', 'Turn on the wetlands layer to see them on the map.'))));
  if (SWF_COUNTIES.includes(p.county)) tasks.push(Promise.all(C.checks.erp.map((u, i) => query(u, { ...g, outFields: 'ERP_PERMIT_NBR,PROJECT_NAME,PERMITTEE_NAME,ERP_PERMIT_TYPE_DESC,PERMIT_ISSUE_DT,ERP_EXT_URL', returnGeometry: false }, 30000).then(j => (j.features || []).map(f => ({ ...f.attributes, pending: i === 1 }))).catch(() => null))).then(rs => {
    if (rs.every(r => r === null)) { put('erp', chk('', 'Water district permit check did not answer', 'SWFWMD e-permitting runs 6 AM to 10 PM.')); return; }
    const all = rs.flat().filter(Boolean).sort((a, b) => (b.PERMIT_ISSUE_DT || 0) - (a.PERMIT_ISSUE_DT || 0));
    if (!all.length) { put('erp', chk('good', 'No SWFWMD wetland or stormwater permits on the parcel')); return; }
    put('erp', chk('info', `${all.length} SWFWMD permit${all.length > 1 ? 's' : ''} touch this parcel`, all.slice(0, 5).map(a => { const u = safeUrl(a.ERP_EXT_URL); const t = `${a.pending ? 'Pending · ' : ''}${esc(a.PROJECT_NAME || a.ERP_PERMIT_NBR)}${a.PERMIT_ISSUE_DT ? ' · ' + esc(fdate(a.PERMIT_ISSUE_DT)) : ''}${a.PERMITTEE_NAME ? ' · ' + esc(a.PERMITTEE_NAME) : ''}`; return u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : t; }).join('<br>')));
  }));
  else put('erp', chk('', 'Water district permits', 'This county sits outside SWFWMD. Other water districts are on the roadmap.'));
  tasks.push(query(C.checks.cleanup, { ...near(0.25), outFields: 'BUSINESS_NAME,ADDRESS1,SOURCE_DATABASE_NAME', returnGeometry: false }, 30000).then(j => {
    const fs = j.features || [];
    put('clean', fs.length ? chk('bad', `${fs.length} DEP cleanup site${fs.length > 1 ? 's' : ''} within a quarter mile`, fs.slice(0, 4).map(f => esc([f.attributes.BUSINESS_NAME, f.attributes.ADDRESS1, f.attributes.SOURCE_DATABASE_NAME].filter(Boolean).join(' · '))).join('<br>')) : chk('good', 'No DEP cleanup sites within a quarter mile'));
  }).catch(() => put('clean', chk('', 'Contamination check did not answer'))));
  tasks.push(query(C.checks.brownfield, { ...(big && c ? ptGeom(c) : g), outFields: '*', returnGeometry: false }, 30000).then(j => {
    put('brown', (j.features || []).length ? chk('info', 'Inside a designated brownfield area', 'Brownfield designation can unlock state tax credits and cleanup incentives.') : chk('good', 'Not in a brownfield area'));
  }).catch(() => { }));
  tasks.push(query(C.checks.tanks, { ...near(0.1), outFields: '*', returnGeometry: false }, 30000).then(j => {
    const fs = j.features || [];
    if (fs.length) put('tank', chk('info', `${fs.length} registered storage tank facilit${fs.length > 1 ? 'ies' : 'y'} within 500 feet`, fs.slice(0, 3).map(f => esc(pickName(f.attributes))).filter(Boolean).join('<br>')));
  }).catch(() => { }));
  if (c) {
    const here = C.zoneSources.filter(z => c.lng >= z.b[0] && c.lng <= z.b[2] && c.lat >= z.b[1] && c.lat <= z.b[3]);
    const first = async (k, key, title) => {
      for (const z of here.filter(z => z[k])) {
        const [lid, code, desc] = z[k];
        try {
          const j = await query(z.url + '/' + lid, { ...g, outFields: [code, desc].filter(Boolean).join(','), returnGeometry: false }, 20000);
          const vals = [...new Map((j.features || []).map(f => [f.attributes[code], f.attributes])).values()].filter(a => a[code]);
          if (vals.length) { put(key, chk('info', `${title}: ${esc(vals.map(a => a[code]).join(', '))}`, esc([vals.map(a => desc && a[desc]).filter(Boolean).join(' · '), 'Source: ' + z.name].filter(Boolean).join('. ')))); return; }
        } catch { /* try the next source */ }
      }
      if (k === 'zon' && !p.zoning) put(key, chk('', here.length ? 'Zoning: not in a published district here' : 'Zoning: this county has not been added yet', here.length ? 'Likely inside a city that runs its own zoning. Check the city zoning map.' : 'Use the appraiser link or the county zoning map.'));
    };
    tasks.push(first('zon', 'zon', 'Zoning'), first('flu', 'flu', 'Future land use'));
  }
  if (p.county === 'Hillsborough') {
    tasks.push(query(C.checks.compsite, { ...g, outFields: 'SiteType,ACRES,UTL_WATER,UTL_SEWER,UTL_OSRAIL,FLD_ZONE,WETLANDS', returnGeometry: false }, 20000).then(j => {
      const a = j.features?.[0]?.attributes; if (!a) return;
      put('comp', chk('info', 'Hillsborough competitive site' + (a.SiteType ? ': ' + esc(a.SiteType) : ''), esc([a.ACRES ? fmt(a.ACRES, 1) + ' ac' : '', a.UTL_WATER ? 'Water ' + a.UTL_WATER : '', a.UTL_SEWER ? 'Sewer ' + a.UTL_SEWER : '', a.UTL_OSRAIL ? 'Rail ' + a.UTL_OSRAIL : ''].filter(Boolean).join(' · '))));
    }).catch(() => { }));
  }
  if (p.zoning && !out.zon) put('zon', chk('info', 'Zoning: ' + esc(p.zoning), 'From the county property appraiser. Confirm with the city or county zoning map.'));
  const coNo = p.co || C.counties[p.county];
  const dorPid = async () => p.src === 'idx' ? p.pid : (c ? (await indexAt(L.latLng(c.lat, c.lng), p.pid).catch(() => null))?.pid : null) || p.pid;
  if (coNo && p.pid) tasks.push(dorPid().then(pid => query(C.checks.sewer, { where: `CO_NO='${String(coNo).padStart(2, '0')}' AND PARCELNO='${String(pid).replace(/'/g, "''")}'`, outFields: 'WW,WW_SRC_TYP,WW_SRC_NAM,WW_UPD', returnGeometry: false }, 30000)).then(j => {
    const a = j.features?.[0]?.attributes; if (!a || !a.WW) return;
    const w = String(a.WW), sewer = /sewer/i.test(w), sure = /^known/i.test(w);
    const label = w.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^\w/, x => x.toUpperCase());
    put('sewer', chk(sewer ? 'good' : /septic/i.test(w) ? 'info' : '', (sewer ? 'Sewer: ' : /septic/i.test(w) ? 'Septic: ' : 'Wastewater: ') + esc(label), `${sure ? 'Confirmed' : 'Estimated'} by the Florida Water Management Inventory${a.WW_UPD ? ', updated ' + esc(a.WW_UPD) : ''}${a.WW_SRC_TYP ? ' · source ' + esc(a.WW_SRC_TYP) : ''}. Septic limits industrial users with heavy water needs.`));
  }).catch(() => { }));
  put('flood', chk('', 'Checking FEMA flood zones…', 'The FEMA server can take 10 to 20 seconds.'));
  const floodQ = geo => query(C.checks.flood, { ...geo, outFields: 'FLD_ZONE,ZONE_SUBTY,SFHA_TF,STATIC_BFE', returnGeometry: false }, 40000);
  tasks.push((big || !c ? floodQ(c ? ptGeom(c) : g) : floodQ(g).catch(() => floodQ(ptGeom(c)))).then(j => {
    const zs = [...new Map((j.features || []).map(f => [f.attributes.FLD_ZONE + '|' + (f.attributes.ZONE_SUBTY || ''), f.attributes])).values()];
    if (!zs.length) { put('flood', chk('', 'No FEMA flood map here', 'FEMA has no digital flood map for this spot yet.')); return; }
    const sfha = zs.some(a => a.SFHA_TF === 'T'), bfe = Math.max(...zs.map(a => a.STATIC_BFE > -9000 ? a.STATIC_BFE : -1));
    const names = zs.map(a => a.FLD_ZONE + (a.ZONE_SUBTY && !/AREA OF MINIMAL/i.test(a.ZONE_SUBTY) ? ' (' + a.ZONE_SUBTY.toLowerCase() + ')' : '')).join(', ');
    put('flood', chk(sfha ? 'bad' : 'good', sfha ? `In a FEMA flood zone: ${esc(names)}` : `Outside the 100 year flood zone: ${esc(names)}`,
      [sfha ? 'Lenders require flood insurance. Expect fill and elevation costs to build.' : 'Zone X means minimal or moderate flood risk.', bfe > 0 ? `Base flood elevation ${fmt(bfe)} ft.` : '', zs.length > 1 ? 'The parcel crosses more than one zone.' : ''].filter(Boolean).join(' ')));
  }).catch(() => put('flood', chk('', 'Flood check did not answer', 'Turn on FEMA flood zones in Layers to see it on the map.'))));
  await Promise.allSettled(tasks);
}
function pickName(a) {
  const keys = Object.keys(a || {});
  const k = keys.find(x => /NAME/i.test(x) && typeof a[x] === 'string' && a[x].trim()) || keys.find(x => /ADDR/i.test(x) && a[x]);
  return k ? a[k] : '';
}

/* ---------- click to identify ---------- */
const SKIP = /^(OBJECTID|FID|Shape|SHAPE|GlobalID|GLOBALID|created_|last_edited|.*_KEY$|.*_ID$|OID_?$|Shape__)/i;
function attrs(a) {
  return Object.entries(a || {}).filter(([k, v]) => !SKIP.test(k) && v !== null && v !== '' && v !== ' ' && v !== 0).slice(0, 8)
    .map(([k, v]) => `<div><span>${esc(k.replace(/_/g, ' ').toLowerCase())}</span>${(() => { const s = fdate(v); const u = safeUrl(s); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener">Open</a>` : esc(s); })()}</div>`).join('');
}
async function identifyOverlays(ll) {
  const tol = 8 * 156543.03 * Math.cos(ll.lat * Math.PI / 180) / 2 ** map.getZoom() / 1609.34;
  const out = [];
  const inB = b => !b || (ll.lng >= b[0] && ll.lng <= b[2] && ll.lat >= b[1] && ll.lat <= b[3]);
  const targets = C.overlays.filter(o => active.has(o.id) && map.getZoom() >= o.minZoom).flatMap(o => o.type === 'multi' ? o.parts.filter(x => inB(x.b)).map(x => ({ ...o, ...x, name: o.name.replace(/ \(.*\)$/, '') + ' · ' + x.name })) : [o]);
  const jobs = targets.filter(o => o.identify != null).map(async o => {
    for (const lid of [].concat(o.identify)) {
      try {
        const j = await query(o.url + '/' + lid, { ...ptGeom(ll), distance: tol, units: 'esriSRUnit_StatuteMile', outFields: '*', returnGeometry: false, resultRecordCount: 3 }, 15000);
        for (const f of j.features || []) out.push(`<div class="rows" style="margin-bottom:10px"><div><span><b>${esc(o.name)}</b></span></div>${attrs(f.attributes)}</div>`);
        if (j.features?.length) break;
      } catch { /* skip layer */ }
    }
  });
  await Promise.allSettled(jobs);
  return out;
}
map.on('click', async e => {
  if ($('layers').hidden === false) { $('layers').hidden = true; }
  status('Looking up this parcel…');
  try {
    const [p, hits] = await Promise.all([parcelAt(e.latlng).catch(() => null), identifyOverlays(e.latlng)]);
    status('');
    if (p) {
      const m = results.find(r => r.pid === p.pid); if (m) mergeIdx(p, m);
      openParcel(p, { hits });
      if (!m) indexAt(e.latlng, p.pid).then(r => { if (r && cur === p) { mergeIdx(p, r); openParcel(p, { hits, keep: true }); } });
      return;
    }
    const r = await indexAt(e.latlng);
    if (r) { openRec(r); return; }
    if (hits.length) { cur = null; highlight(null); $('detail').innerHTML = `<div class="dhead"><button class="x" type="button" data-act="close" aria-label="Close">×</button><h2>This spot</h2></div><div class="dbody"><div class="sec">${hits.join('')}</div></div>`; $('detail').hidden = false; }
    else toast('No parcel here. Florida parcels only for now.');
  } catch { status(''); toast('Lookup failed. Try again.'); }
});

const pkey = v => String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
function mergeIdx(p, r) {
  for (const k of ['port', 'occ', 'rec', 'perm', 'mp', 'vi', 'bk', 'saleMo']) if (p[k] == null && r[k] != null) p[k] = r[k];
  if (!p.salePrc && r.salePrc) { p.salePrc = r.salePrc; p.saleYr = r.saleYr; p.saleDate = r.saleDate; p.saleQ = r.saleQ; }
  if (!p.mail && r.mail) { p.mail = r.mail; p.mailState = r.mailState; p.mailCity = r.mailCity; }
}
/** The index record at a spot: same parcel ID if we know it, else the nearest center point within 60 meters. */
async function indexAt(ll, pid) {
  const list = await loadCountyList().catch(() => ({}));
  const cos = Object.entries(list).filter(([, v]) => v.b && ll.lng >= v.b[0] && ll.lng <= v.b[2] && ll.lat >= v.b[1] && ll.lat <= v.b[3]).map(([k]) => +k);
  let best = null, bd = Infinity; const want = pid && pkey(pid);
  for (const co of cos) {
    let recs; try { recs = await loadIndex(co); } catch { continue; }
    for (const r of recs) {
      if (want && pkey(r.pid) === want) return r;
      if (r.lat == null || Math.abs(r.lat - ll.lat) > .002 || Math.abs(r.lng - ll.lng) > .002) continue;
      const d = map.distance(ll, [r.lat, r.lng]); if (d < bd) { bd = d; best = r; }
    }
  }
  return bd < 60 ? best : null;
}

/* ---------- saved prospects ---------- */
const savedList = () => store.get('saved', []);
const savedLayer = L.layerGroup().addTo(map);
function setSaved(list) { store.set('saved', list); renderSaved(); }
function saveProspect(p, st, notes) {
  const c = centroid(p) || map.getCenter();
  const rec = { id: p.id, src: p.src, pid: p.pid, site: p.site, city: p.city, zip: p.zip, county: p.county, code: p.code, fullCode: p.fullCode, bsf: p.bsf, ac: p.ac, yr: p.yr, jv: p.jv, saleDate: p.saleDate, salePrc: p.salePrc, saleYr: p.saleYr, owner: p.owner, mail: p.mail, mailState: p.mailState, lat: c.lat, lng: c.lng, status: st, notes, saved: Date.now() };
  setSaved([rec, ...savedList().filter(s => s.id !== p.id)]);
  toast('Saved'); openParcel(p, { keep: true });
}
function renderSaved() {
  const list = savedList();
  $('savN').textContent = list.length || '';
  $('savInfo').textContent = list.length ? `${list.length} saved on this device` : '';
  $('saved').innerHTML = list.length ? list.map(s => `<li><button type="button" class="card" data-id="${esc(s.id)}"><span class="t"><i class="dot" style="background:#fff"></i>${esc(s.site || s.pid)}</span><span class="tag g">${esc(s.status)}</span><span class="o">${esc([s.bsf ? fmt(s.bsf) + ' SF' : '', s.ac ? fmt(s.ac, 2) + ' ac' : '', s.owner].filter(Boolean).join(' · '))}</span>${s.notes ? `<span class="o">${esc(s.notes)}</span>` : ''}</button></li>`).join('') : `<li class="empty">Open any parcel and press Save to track it here. Saved prospects stay in this browser. Export CSV to back them up.</li>`;
  savedLayer.clearLayers();
  for (const s of list) L.circleMarker([s.lat, s.lng], { radius: 8, color: '#19d38a', weight: 3, fillColor: '#0b0f14', fillOpacity: 1 }).bindTooltip(esc(s.site || s.pid)).on('click', ev => { L.DomEvent.stop(ev); openSaved(s); }).addTo(savedLayer);
}
async function openSaved(s) {
  map.setView([s.lat, s.lng], Math.max(map.getZoom(), 17));
  status('Loading parcel…');
  try { const p = await parcelAt(L.latLng(s.lat, s.lng)); status(''); if (p) { p.id = s.id; openParcel(p); } } catch { status(''); toast('Could not load that parcel.'); }
}
$('saved').onclick = e => { const b = e.target.closest('[data-id]'); if (b) openSaved(savedList().find(s => s.id === b.dataset.id)); };
$('savCsv').onclick = () => { const l = savedList(); l.length ? download('site-source-saved.csv', csv(l)) : toast('Nothing saved yet.'); };

/* ---------- panels ---------- */
function tab(t) {
  for (const id of ['filter', 'results', 'saved']) $('pane-' + id).hidden = id !== t;
  $('savedBtn').setAttribute('aria-pressed', String(t === 'saved'));
  $('side').classList.add('open');
}
$('side').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) tab(b.dataset.go); });
$('savedBtn').onclick = () => tab($('pane-saved').hidden ? 'saved' : (results.length ? 'results' : 'filter'));
$('sideToggle').onclick = () => $('side').classList.toggle('open');

/* ---------- search bar ---------- */
const WORDS = [[/\b(industrial|warehouse|manufactur\w*|distribution|flex|logistics)\b/, 'ind'], [/\b(ios|outdoor storage|truck (yard|parking)|laydown|open storage)\b/, 'ios'], [/\b(office|medical)\b/, 'off'], [/\b(retail|restaurant|shopping|strip center|store)\b/, 'ret'], [/\b(multifamily|apartments?)\b/, 'mf'], [/\b(hotel|motel)\b/, 'hot'], [/\b(land|vacant|lots?|dirt)\b/, 'land'], [/\b(farm|agricultural|ag land|ranch|grove)\b/, 'ag']];
function parse(s) {
  const t = ' ' + s.toLowerCase().replace(/,(?=\d{3})/g, '') + ' ';
  const f = {}; let hit = false;
  const k = (n, m) => +n * (m ? 1000 : 1);
  let m;
  if ((m = t.match(/(\d+(?:\.\d+)?)\s*(k)?\s*(?:to|-|–|and)\s*(\d+(?:\.\d+)?)\s*(k)?\s*(?:sf|sq\.? ?ft|square feet|feet)/))) { f.bsfMin = k(m[1], m[2] || m[4]); f.bsfMax = k(m[3], m[4]); hit = true; }
  else if ((m = t.match(/(?:over|above|at least|min(?:imum)?|>|more than)\s*(\d+(?:\.\d+)?)\s*(k)?\s*(?:sf|sq\.? ?ft|square feet)/))) { f.bsfMin = k(m[1], m[2]); hit = true; }
  else if ((m = t.match(/(?:under|below|less than|max(?:imum)?|<)\s*(\d+(?:\.\d+)?)\s*(k)?\s*(?:sf|sq\.? ?ft|square feet)/))) { f.bsfMax = k(m[1], m[2]); hit = true; }
  else if ((m = t.match(/(\d+(?:\.\d+)?)\s*(k)?\s*(?:sf|sq\.? ?ft|square feet)/))) { const v = k(m[1], m[2]); f.bsfMin = Math.round(v * .8); f.bsfMax = Math.round(v * 1.25); hit = true; }
  if ((m = t.match(/(\d+(?:\.\d+)?)\s*(?:to|-|–)\s*(\d+(?:\.\d+)?)\s*(?:acres?|ac)\b/))) { f.acMin = +m[1]; f.acMax = +m[2]; hit = true; }
  else if ((m = t.match(/(?:under|below|less than|max(?:imum)?)\s*(\d+(?:\.\d+)?)\s*(?:acres?|ac)\b/))) { f.acMax = +m[1]; hit = true; }
  else if ((m = t.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:acres?|ac)\b/))) { f.acMin = +m[1]; hit = true; }
  const cls = WORDS.filter(([r]) => r.test(t)).map(([, id]) => id);
  if (cls.length) { f.classes = [...new Set(cls)]; hit = true; }
  if (/\bllcs?\b|\bcompan(y|ies)\b|\bentit/.test(t)) { f.owner = 'entity'; hit = true; }
  if (/\btrusts?\b|\bestates?\b/.test(t)) { f.owner = 'trust'; hit = true; }
  if (/out of state/.test(t)) { f.oos = true; hit = true; }
  if ((m = t.match(/(?:owned|held)\s*(?:for\s*)?(\d+)\+?\s*(?:years?|yrs?)/))) { f.held = String([5, 10, 15, 20, 30].reduce((a, b) => +m[1] >= b ? b : a, 5)); hit = true; }
  if ((m = t.match(/sold (?:in the )?(?:last|past)\s*(\d+)\s*(?:years?|yrs?)/))) { f.soldFrom = String(NOW_YR - +m[1]); hit = true; }
  if (/\b(comps?|sale comps|recent sales|sold properties)\b/.test(t)) { f.mode = 'comps'; if (!f.soldFrom) f.soldFrom = String(NOW_YR - 3); hit = true; }
  if (/\b(motivated|likely sellers?|prospects?)\b/.test(t)) { f.scoreMin = '55'; hit = true; }
  if ((m = t.match(/within\s*(\d+(?:\.\d+)?)\s*(?:mi|miles?)/))) { f.radius = +m[1]; hit = true; }
  let loc = '';
  if (hit) { const parts = s.split(/\b(?:within\s*\d+(?:\.\d+)?\s*(?:mi|miles?)\s*of|of|near|around|in|at|by)\b/i); loc = parts.length > 1 ? parts[parts.length - 1].trim() : ''; }
  return { hit, f, loc };
}
async function locate(text) {
  const c = map.getCenter();
  const j = await geo('findAddressCandidates', { SingleLine: text, maxLocations: 1, location: `${c.lng},${c.lat}`, outFields: 'Addr_type', countryCode: 'USA' });
  return j.candidates?.[0] || null;
}
async function goTo(cand, label) {
  const ll = L.latLng(cand.location.y, cand.location.x);
  setPin(ll, label || cand.address);
  if (F.area === 'radius') run({ auto: true });
  const t = cand.attributes?.Addr_type || '';
  if (/Postal|Locality|City|Subregion|Region|Zone/i.test(t) && cand.extent) { map.fitBounds([[cand.extent.ymin, cand.extent.xmin], [cand.extent.ymax, cand.extent.xmax]]); return; }
  map.setView(ll, 18);
  status('Looking up this parcel…');
  try { const p = await parcelAt(ll); status(''); if (p) openParcel(p); } catch { status(''); }
}
const nearR = v => [0.5, 1, 3, 5, 10, 25].reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a, 3);
async function submitQuery(s) {
  hideSugg();
  const { hit, f, loc } = parse(s);
  try {
    if (!hit) { status('Finding that place…'); const c = await locate(s); status(''); if (!c) { toast('Could not find that place.'); return; } await goTo(c); return; }
    const prev = readF();
    writeF({ ...prev, bsfMin: f.bsfMin ?? '', bsfMax: f.bsfMax ?? '', acMin: f.acMin ?? '', acMax: f.acMax ?? '', owner: f.owner ?? prev.owner, held: f.held ?? prev.held, oos: f.oos ?? prev.oos, soldFrom: f.soldFrom ?? prev.soldFrom, qualOnly: f.qualOnly ?? prev.qualOnly, scoreMin: f.scoreMin ?? prev.scoreMin, classes: f.classes ?? prev.classes, mode: f.mode || 'props' });
    const cm = loc.match(/^(.+?)\s+county\b/i);
    const cname = cm && Object.keys(C.counties).find(n => n.toLowerCase().replace('.', '') === cm[1].toLowerCase().replace('.', '').replace(/^saint /, 'st '));
    if (cname && !f.radius) { $('county').value = cname; setArea('county', true); }
    else if (loc) {
      status('Finding ' + loc + '…'); const c = await locate(loc); status('');
      if (!c) { toast('Could not find ' + loc); return; }
      const ll = L.latLng(c.location.y, c.location.x); setPin(ll, c.address);
      const broad = /Postal|Locality|City|Subregion/i.test(c.attributes?.Addr_type || '') && !f.radius;
      if (broad && c.extent) { setArea('view', true); map.fitBounds([[c.extent.ymin, c.extent.xmin], [c.extent.ymax, c.extent.xmax]]); await new Promise(r => setTimeout(r, 350)); }
      else { $('radius').value = String(nearR(f.radius || 3)); setArea('radius', true); }
    } else if (f.radius && pin) { $('radius').value = String(nearR(f.radius)); setArea('radius', true); }
    store.set('filters', readF());
    await run();
  } catch { status(''); toast('Search failed. Try again.'); }
}
$('searchForm').addEventListener('submit', e => { e.preventDefault(); const s = $('q').value.trim(); if (s) submitQuery(s); });
let sTimer = null, sItems = [], sIdx = -1;
function hideSugg() { $('sugg').hidden = true; sItems = []; sIdx = -1; }
$('q').addEventListener('input', () => {
  clearTimeout(sTimer);
  const s = $('q').value.trim();
  if (s.length < 3 || parse(s).hit) { hideSugg(); return; }
  sTimer = setTimeout(async () => {
    try {
      const c = map.getCenter();
      const j = await geo('suggest', { text: s, location: `${c.lng},${c.lat}`, countryCode: 'USA', maxSuggestions: 6 });
      sItems = j.suggestions || []; sIdx = -1;
      $('sugg').innerHTML = sItems.map((x, i) => `<li role="option" data-i="${i}" aria-selected="false">${esc(x.text)}</li>`).join('');
      $('sugg').hidden = !sItems.length;
    } catch { hideSugg(); }
  }, 200);
});
$('q').addEventListener('keydown', e => {
  if ($('sugg').hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sIdx = (sIdx + (e.key === 'ArrowDown' ? 1 : -1) + sItems.length) % sItems.length; [...$('sugg').children].forEach((li, i) => li.setAttribute('aria-selected', String(i === sIdx))); }
  else if (e.key === 'Enter' && sIdx >= 0) { e.preventDefault(); pickSugg(sIdx); }
  else if (e.key === 'Escape') hideSugg();
});
$('sugg').addEventListener('mousedown', e => { const li = e.target.closest('[data-i]'); if (li) { e.preventDefault(); pickSugg(+li.dataset.i); } });
async function pickSugg(i) {
  const x = sItems[i]; hideSugg(); if (!x) return;
  $('q').value = x.text;
  status('Finding that place…');
  try {
    const j = await geo('findAddressCandidates', { SingleLine: x.text, magicKey: x.magicKey, maxLocations: 1, outFields: 'Addr_type' });
    status('');
    if (j.candidates?.[0]) await goTo(j.candidates[0], x.text); else toast('Could not find that place.');
  } catch { status(''); toast('Could not find that place.'); }
}
document.addEventListener('click', e => { if (!e.target.closest('.search')) hideSugg(); });

/* ---------- start ---------- */
setBase(store.get('base2', 'satellite'));
for (const o of C.overlays) if (active.has(o.id)) toggleOverlay(o, true);
renderChips();
writeF(store.get('filters', {}));
drawResults(); renderSaved(); hint();
loadCountyList().then(l => { const n = Object.keys(l).length; $('srcHint').textContent = n ? `Fast index covers ${n} of 67 Florida counties. Others search the state roll live.` : 'Searching the state roll live while the fast index builds.'; });
const qs = new URLSearchParams(location.search);
if (qs.get('q')) { $('q').value = qs.get('q'); submitQuery(qs.get('q')); }
else if (qs.get('county') && C.counties[qs.get('county')]) { $('county').value = qs.get('county'); setArea('county', true); run(); }
else if (F.area === 'view' && map.getZoom() >= 11) run({ auto: true });
window.SS = { map, parse, run, results: () => results, pool: () => pool, parcelAt, countyAt, loadIndex, scoreOf };
})();
