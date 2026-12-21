// Site Source. A free parcel prospecting map. Plain script, no build step.
(function () {
'use strict';
const C = window.CFG;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
const fmt = (n, d = 0) => n == null || isNaN(n) ? '' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const money = n => n ? '$' + fmt(n) : '';
const NOW_YR = new Date().getFullYear();
const CLASS_OF = {};
for (const k of C.classes) for (const c of k.codes) CLASS_OF[c] = k;
const COUNTY_OF = Object.fromEntries(Object.entries(C.counties).map(([k, v]) => [v, k]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('ss.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ss.' + k, JSON.stringify(v)); } catch { /* storage off */ } }
};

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

/* ---------- toast and status ---------- */
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 3200); }
function status(m) { const s = $('status'); if (!m) { s.hidden = true; return; } s.textContent = m; s.hidden = false; }

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: true, preferCanvas: true }).setView(C.start.center, C.start.zoom);
map.zoomControl.setPosition('bottomright');
L.control.scale({ imperial: true, metric: false, position: 'bottomleft' }).addTo(map);
const attribution = 'Basemap Esri · Parcels FL DOR and county property appraisers · Overlays from public agencies';
let baseLayers = [];
function setBase(id) {
  baseLayers.forEach(l => map.removeLayer(l));
  const b = C.basemaps[id] || C.basemaps.streets;
  baseLayers = [L.tileLayer(b.url, { maxZoom: 21, maxNativeZoom: 19, attribution }).addTo(map)];
  if (b.roads) baseLayers.push(L.tileLayer(b.roads, { maxZoom: 21, maxNativeZoom: 19, pane: 'overlayPane', zIndex: 5 }).addTo(map));
  if (b.labels) baseLayers.push(L.tileLayer(b.labels, { maxZoom: 21, maxNativeZoom: 19, pane: 'overlayPane', zIndex: 6 }).addTo(map));
  store.set('base', id); renderLayers();
}

// Draws an ArcGIS map service as image tiles. Works with any public MapServer.
const ExportLayer = L.TileLayer.extend({
  initialize(o) { L.TileLayer.prototype.initialize.call(this, '', { tileSize: 512, opacity: o.opacity ?? 1, minZoom: o.minZoom || 0, maxZoom: 22, zIndex: 10 }); this.o = o; },
  getTileUrl(c) {
    const ts = this.getTileSize(), crs = L.CRS.EPSG3857;
    const a = crs.project(this._map.unproject([c.x * ts.x, c.y * ts.y], c.z));
    const b = crs.project(this._map.unproject([(c.x + 1) * ts.x, (c.y + 1) * ts.y], c.z));
    return `${this.o.url}/export?bbox=${a.x},${b.y},${b.x},${a.y}&bboxSR=3857&imageSR=3857&size=${ts.x},${ts.y}&format=png32&transparent=true&dpi=96&layers=${encodeURIComponent(this.o.layers)}${this.o.dynamic ? '&dynamicLayers=' + encodeURIComponent(JSON.stringify(this.o.dynamic)) : ''}&f=image`;
  }
});

/* ---------- overlays ---------- */
const active = new Set(store.get('layers', C.overlays.filter(o => o.on).map(o => o.id)));
const live = {};
function envelope() { const b = map.getBounds(); return { xmin: b.getWest(), ymin: b.getSouth(), xmax: b.getEast(), ymax: b.getNorth(), spatialReference: { wkid: 4326 } }; }
async function drawVec(o) {
  const lay = live[o.id]; if (!lay) return;
  if (map.getZoom() < o.minZoom) { lay.clearLayers(); return; }
  const seq = (lay.seq = (lay.seq || 0) + 1);
  try {
    const j = await query(o.url, { where: '1=1', geometry: envelope(), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: o.fields, outSR: 4326, resultRecordCount: 1000, f: 'geojson' }, 30000);
    if (seq !== lay.seq) return;
    lay.clearLayers(); lay.addData(j);
  } catch (e) { /* layer stays as it was */ }
}
function toggleOverlay(o, on) {
  if (on) {
    active.add(o.id);
    if (o.type === 'img') live[o.id] = new ExportLayer(o).addTo(map);
    else {
      live[o.id] = L.geoJSON(null, {
        style: { color: o.color, weight: 3, dashArray: o.dash, opacity: .9 },
        onEachFeature: (f, l) => { const t = o.label(f.properties); if (t) l.bindTooltip(esc(t), { sticky: true, className: o.id === 'aadt' ? 'aadt-label' : '' }); }
      }).addTo(map);
      drawVec(o);
    }
  } else {
    active.delete(o.id);
    if (live[o.id]) { map.removeLayer(live[o.id]); delete live[o.id]; }
  }
  store.set('layers', [...active]);
}
map.on('moveend', () => { for (const o of C.overlays) if (o.type === 'vec' && active.has(o.id)) drawVec(o); renderLayers(); });

function renderLayers() {
  const el = $('layers'); if (el.hidden) return;
  const base = store.get('base', 'streets'), z = map.getZoom();
  const groups = [...new Set(C.overlays.map(o => o.group))];
  el.innerHTML = `<h3>Basemap</h3><div class="seg">${Object.entries(C.basemaps).map(([k, b]) => `<button type="button" data-base="${k}" aria-pressed="${k === base}">${esc(b.name)}</button>`).join('')}</div>` +
    groups.map(g => `<h3>${esc(g)}</h3>` + C.overlays.filter(o => o.group === g).map(o =>
      `<label><input type="checkbox" data-ov="${o.id}" ${active.has(o.id) ? 'checked' : ''}><span>${esc(o.name)}${z < o.minZoom ? `<small>Zoom in to see</small>` : ''}</span></label>`).join('')).join('') +
    `<p class="hint" style="margin-top:10px">Click the map to see what any turned on layer says about that spot.</p>`;
}
$('layers').addEventListener('click', e => {
  const b = e.target.closest('[data-base]'); if (b) setBase(b.dataset.base);
});
$('layers').addEventListener('change', e => {
  const i = e.target.closest('[data-ov]'); if (!i) return;
  toggleOverlay(C.overlays.find(o => o.id === i.dataset.ov), i.checked);
});
$('layersBtn').onclick = () => { const el = $('layers'); el.hidden = !el.hidden; $('layersBtn').setAttribute('aria-expanded', String(!el.hidden)); if (!el.hidden) { $('detail').hidden = true; renderLayers(); } };

/* ---------- parcels ---------- */
const HC_F = 'FOLIO,FOLIO_NUMB,OWNER,ADDR_1,ADDR_2,CITY,STATE,ZIP,SITE_ADDR,SITE_CITY,SITE_ZIP,DOR_CODE,HEAT_AR,ACREAGE,ACT,JUST,LAND,BLDG,S_DATE,S_AMT,LEGAL1,LEGAL2,tBLDGS,tUNITS';
const FL_F = 'PARCEL_ID,CO_NO,OWN_NAME,OWN_ADDR1,OWN_ADDR2,OWN_CITY,OWN_STATE,OWN_ZIPCD,PHY_ADDR1,PHY_CITY,PHY_ZIPCD,DOR_UC,TOT_LVG_AR,LND_SQFOOT,ACT_YR_BLT,JV,LND_VAL,SALE_YR1,SALE_MO1,SALE_PRC1,SALE_YR2,SALE_PRC2,S_LEGAL,NO_BULDNG,NO_RES_UNT';
const SWF_F = 'PARNO,CNTYNAME,OWNNAME,MAILADD,MCITY,MSTATE,MZIP,SITEADD,SCITY,SZIP,DORUSECODE,PARUSEDESC,TOT_LVG_AREA,AREANO,YRBLT_ACT,PARVAL,LANDVAL,IMPROVVAL,SALE1_AMT,SALE1_DATE,SALE1_YEAR,LEGDECFULL,NO_BULDNG,NO_RES_UNITS,ZONING,PALINK';
const ENTITY = ['LLC', ' INC', 'CORP', 'LTD', 'TRUST', ' LP', 'L P', 'COMPANY', ' CO ', 'HOLDING', 'PROPERT', 'PARTNERS', 'INVEST', 'ASSOC', 'BANK', 'REALTY', 'GROUP', 'ENTERPRISE', 'FUND', 'CAPITAL'];
const isEntity = n => { const u = ' ' + String(n || '').toUpperCase() + ' '; return ENTITY.some(w => u.includes(w)); };
const inHC = ll => { const b = C.parcels.hc.bbox; return ll.lng >= b[0] && ll.lng <= b[2] && ll.lat >= b[1] && ll.lat <= b[3]; };

function normHC(f) {
  const p = f.properties || {};
  const code = String(p.DOR_CODE || '').slice(0, 2);
  return {
    src: 'hc', id: p.FOLIO, pid: p.FOLIO_NUMB || p.FOLIO, county: 'Hillsborough',
    owner: p.OWNER, mail: [p.ADDR_1, p.ADDR_2, [p.CITY, p.STATE, p.ZIP].filter(Boolean).join(' ')].filter(Boolean).join(', '), mailState: (p.STATE || '').trim(),
    site: p.SITE_ADDR && p.SITE_ADDR !== '0' ? p.SITE_ADDR : '', city: p.SITE_CITY, zip: p.SITE_ZIP,
    code, fullCode: p.DOR_CODE, bsf: num(p.HEAT_AR), ac: num(p.ACREAGE), yr: num(p.ACT) || null,
    jv: num(p.JUST), land: num(p.LAND), bldgVal: num(p.BLDG),
    saleYr: p.S_DATE ? new Date(p.S_DATE).getUTCFullYear() : null, saleDate: p.S_DATE ? new Date(p.S_DATE).toLocaleDateString('en-US', { timeZone: 'UTC' }) : '', salePrc: num(p.S_AMT),
    legal: [p.LEGAL1, p.LEGAL2].filter(Boolean).join(' '), bldgs: num(p.tBLDGS), units: num(p.tUNITS), geom: f.geometry
  };
}
function normFL(f) {
  const p = f.properties || {};
  const code = String(p.DOR_UC ?? '').padStart(3, '0').slice(1, 3);
  const st = (p.OWN_STATE || '').trim();
  return {
    src: 'fl', id: p.PARCEL_ID, pid: p.PARCEL_ID, county: COUNTY_OF[p.CO_NO] || '',
    owner: p.OWN_NAME, mail: [p.OWN_ADDR1, p.OWN_ADDR2, [p.OWN_CITY, st, p.OWN_ZIPCD].filter(Boolean).join(' ')].filter(Boolean).join(', '), mailState: st.length === 2 ? st : (/FLORIDA|^FL/i.test(st) ? 'FL' : st),
    site: p.PHY_ADDR1, city: p.PHY_CITY, zip: p.PHY_ZIPCD ? String(p.PHY_ZIPCD).padStart(5, '0') : '',
    code, fullCode: p.DOR_UC, bsf: num(p.TOT_LVG_AR), ac: p.LND_SQFOOT ? p.LND_SQFOOT / 43560 : null, yr: num(p.ACT_YR_BLT) || null,
    jv: num(p.JV), land: num(p.LND_VAL), bldgVal: p.JV && p.LND_VAL ? p.JV - p.LND_VAL : null,
    saleYr: num(p.SALE_YR1) || null, saleDate: p.SALE_YR1 ? (p.SALE_MO1 ? p.SALE_MO1 + '/' : '') + p.SALE_YR1 : '', salePrc: num(p.SALE_PRC1),
    legal: p.S_LEGAL, bldgs: num(p.NO_BULDNG), units: num(p.NO_RES_UNT), geom: f.geometry
  };
}
function normSWF(f) {
  const p = f.properties || {};
  const code = p.DORUSECODE == null ? '' : String(Math.round(p.DORUSECODE)).padStart(2, '0');
  const st = (p.MSTATE || '').trim();
  return {
    src: 'swf', id: (p.CNTYNAME || '') + ':' + p.PARNO, pid: p.PARNO, county: String(p.CNTYNAME || '').replace(/ County$/i, ''),
    owner: p.OWNNAME, mail: [p.MAILADD, [p.MCITY, st, p.MZIP].filter(Boolean).join(' ')].filter(Boolean).join(', '), mailState: st,
    site: p.SITEADD, city: p.SCITY, zip: p.SZIP,
    code, fullCode: code, useDesc: p.PARUSEDESC, bsf: num(p.TOT_LVG_AREA) || null, ac: num(p.AREANO), yr: num(p.YRBLT_ACT) || null,
    jv: num(p.PARVAL), land: num(p.LANDVAL), bldgVal: num(p.IMPROVVAL),
    saleYr: num(p.SALE1_YEAR) || null, saleDate: p.SALE1_DATE ? String(p.SALE1_DATE).replace('/ /', '/') : '', salePrc: num(p.SALE1_AMT),
    legal: p.LEGDECFULL, bldgs: num(p.NO_BULDNG), units: num(p.NO_RES_UNITS), zoning: p.ZONING, link: p.PALINK, geom: f.geometry
  };
}
// Which county a point sits in, from the geocoder. Cached on a rough grid.
const cCache = new Map();
async function countyAt(ll) {
  const key = ll.lat.toFixed(2) + ',' + ll.lng.toFixed(2);
  if (cCache.has(key)) return cCache.get(key);
  const r = await geo('reverseGeocode', { location: `${ll.lng},${ll.lat}`, outSR: 4326 });
  let name = String(r.address?.Subregion || '').replace(/ County$/i, '');
  if (name === 'Dade') name = 'Miami-Dade';
  const out = { name, fl: r.address?.RegionAbbr === 'FL' };
  cCache.set(key, out);
  return out;
}
const swfLayer = name => C.parcels.swf.layers[name];
async function parcelAt(ll) {
  const pt = { x: ll.lng, y: ll.lat, spatialReference: { wkid: 4326 } };
  const base = { geometry: pt, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', returnGeometry: true, outSR: 4326, f: 'geojson' };
  if (inHC(ll)) {
    try { const j = await query(C.parcels.hc.url, { ...base, outFields: HC_F }, 15000); if (j.features?.length) return normHC(j.features[0]); } catch { /* fall back to statewide */ }
  }
  try {
    const c = await countyAt(ll), lid = swfLayer(c.name);
    if (lid) { const j = await query(C.parcels.swf.url + '/' + lid, { ...base, outFields: SWF_F }, 15000); return j.features?.length ? normSWF(j.features[0]) : null; }
  } catch { /* fall back to statewide */ }
  const j = await query(C.parcels.fl.url, { ...base, outFields: FL_F }, 30000);
  return j.features?.length ? normFL(j.features[0]) : null;
}
const classOf = p => CLASS_OF[p.code];
const useName = p => C.use[p.code] || p.useDesc || (p.code ? 'Use code ' + p.fullCode : 'Use not listed');
const centroid = p => { try { const c = turf.pointOnFeature(p.geom).geometry.coordinates; return { lat: c[1], lng: c[0] }; } catch { return null; } };

/* ---------- pin ---------- */
let pin = null;
const pinIcon = L.divIcon({ className: '', html: '<svg width="28" height="38" viewBox="0 0 28 38"><path d="M14 37s12-14.6 12-23A12 12 0 0 0 2 14c0 8.4 12 23 12 23z" fill="#0b0b10" stroke="#fff" stroke-width="2"/><circle cx="14" cy="14" r="4.5" fill="#00a862"/></svg>', iconSize: [28, 38], iconAnchor: [14, 37] });
let ring = null;
function setPin(ll, label) {
  if (pin) pin.setLatLng(ll); else pin = L.marker(ll, { icon: pinIcon, draggable: true, zIndexOffset: 1000 }).addTo(map).on('dragend', () => { pinLabel = 'Dropped pin'; drawRing(); hint(); });
  pinLabel = label || 'Dropped pin'; drawRing(); hint();
}
let pinLabel = '';
function drawRing() {
  if (ring) { map.removeLayer(ring); ring = null; }
  const mi = num($('area').value);
  if (pin && mi) ring = L.circle(pin.getLatLng(), { radius: mi * 1609.34, color: '#0b0b10', weight: 1.5, dashArray: '6 5', fill: false, interactive: false }).addTo(map);
}
function hint() { $('pinHint').textContent = pin ? `Pin: ${pinLabel}. Drag it to move, or right click the map.` : 'Search an address or right click the map to drop the pin.'; }
map.on('contextmenu', e => { setPin(e.latlng, 'Dropped pin'); if ($('area').value === 'view') $('area').value = '3'; drawRing(); });
$('area').onchange = drawRing;

/* ---------- filters ---------- */
const F = { classes: new Set(store.get('classes', [])) };
function renderChips() {
  $('classChips').innerHTML = C.classes.map(k => `<button type="button" class="chip" data-c="${k.id}" aria-pressed="${F.classes.has(k.id)}"><i class="dot" style="background:${k.color}"></i>${esc(k.name)}</button>`).join('');
}
$('classChips').onclick = e => { const b = e.target.closest('[data-c]'); if (!b) return; const id = b.dataset.c; F.classes.has(id) ? F.classes.delete(id) : F.classes.add(id); store.set('classes', [...F.classes]); renderChips(); };
const FIELDS = ['bsfMin', 'bsfMax', 'acMin', 'acMax', 'yrMin', 'yrMax', 'owner', 'held', 'ownerQ', 'area'];
function readF() { const o = { classes: [...F.classes] }; for (const k of FIELDS) o[k] = $(k).value.trim(); return o; }
function writeF(o) { for (const k of FIELDS) if (o[k] != null) $(k).value = o[k]; if (o.classes) { F.classes = new Set(o.classes); renderChips(); } }
for (const k of FIELDS) $(k).addEventListener('change', () => store.set('filters', readF()));
$('clearBtn').onclick = () => { writeF({ classes: [], bsfMin: '', bsfMax: '', acMin: '', acMax: '', yrMin: '', yrMax: '', owner: '', held: '', ownerQ: '', area: 'view' }); store.set('classes', []); store.set('filters', readF()); drawRing(); };

const sq = s => String(s).replace(/'/g, "''").toUpperCase();
function where(f, src) {
  const w = [];
  const H = src === 'hc', S = src === 'swf';
  const fld = H ? { use: 'DOR_CODE', bsf: 'HEAT_AR', ac: 'ACREAGE', yr: 'ACT', own: 'OWNER', st: 'STATE' }
    : S ? { use: 'DORUSECODE', bsf: 'TOT_LVG_AREA', ac: 'AREANO', yr: 'YRBLT_ACT', own: 'OWNNAME', st: 'MSTATE' }
    : { use: 'DOR_UC', bsf: 'TOT_LVG_AR', ac: 'LND_SQFOOT', yr: 'ACT_YR_BLT', own: 'OWN_NAME', st: 'OWN_STATE' };
  const acre = v => H || S ? v : Math.round(v * 43560);
  if (f.classes.length) {
    const codes = C.classes.filter(k => f.classes.includes(k.id)).flatMap(k => k.codes);
    w.push(H ? '(' + codes.map(c => `DOR_CODE LIKE '${c}%'`).join(' OR ') + ')' : S ? `DORUSECODE IN (${codes.map(c => +c).join(',')})` : `DOR_UC IN (${codes.map(c => `'0${c}'`).join(',')})`);
  }
  if (num(f.bsfMin) != null) w.push(`${fld.bsf} >= ${+f.bsfMin}`);
  if (num(f.bsfMax) != null) w.push(`${fld.bsf} <= ${+f.bsfMax}`);
  if (num(f.acMin) != null) w.push(`${fld.ac} >= ${acre(+f.acMin)}`);
  if (num(f.acMax) != null) w.push(`${fld.ac} <= ${acre(+f.acMax)}`);
  if (num(f.yrMin) != null) w.push(`${fld.yr} >= ${+f.yrMin}`);
  if (num(f.yrMax) != null) w.push(`${fld.yr} <= ${+f.yrMax}`);
  if (num(f.held) != null) { const y = NOW_YR - +f.held; w.push(H ? `(S_DATE IS NULL OR S_DATE < DATE '${y}-01-01')` : S ? `SALE1_YEAR < ${y}` : `SALE_YR1 < ${y}`); }
  const ent = '(' + ['LLC', ' INC', 'CORP', 'LTD', 'TRUST', ' LP', 'COMPANY', 'HOLDING', 'PROPERT', 'PARTNERS', 'INVEST'].map(x => `UPPER(${fld.own}) LIKE '%${x}%'`).join(' OR ') + ')';
  if (f.owner === 'entity') w.push(ent);
  if (f.owner === 'person') w.push('NOT ' + ent);
  if (f.owner === 'oos') w.push(`${fld.st} IS NOT NULL AND ${fld.st} <> 'FL' AND ${fld.st} <> ''`);
  if (f.ownerQ) w.push(`UPPER(${fld.own}) LIKE '%${sq(f.ownerQ)}%'`);
  return w.length ? w.join(' AND ') : '1=1';
}

/* ---------- search ---------- */
let results = [], selId = null;
const resLayer = L.geoJSON(null, {
  style: f => { const k = CLASS_OF[f.properties._code]; return { color: k?.color || '#555', weight: f.properties._id === selId ? 4 : 1.5, fillOpacity: .32 }; },
  onEachFeature: (f, l) => l.on('click', e => { L.DomEvent.stop(e); openParcel(results.find(r => r.id === f.properties._id)); })
}).addTo(map);
let running = false;
async function run() {
  if (running) return;
  const f = readF();
  const mi = num(f.area);
  if (mi && !pin) { toast('Drop a pin first. Search an address or right click the map.'); return; }
  const center = mi ? pin.getLatLng() : map.getCenter();
  running = true; $('runBtn').disabled = true;
  try {
    let src = 'hc', co = 39, cname = 'Hillsborough', lid = null;
    if (!inHC(center)) {
      status('Finding the county…');
      const c = await countyAt(center);
      cname = c.name; co = C.counties[cname]; lid = swfLayer(cname);
      if (!co || !c.fl) throw new Error('That spot is outside Florida. Florida parcels come first. Other states are on the roadmap.');
      // The water district copy has no sale dates outside Pasco, so hold time searches use the statewide roll there.
      src = lid && !(f.held && !C.parcels.swf.withSales.includes(cname)) ? 'swf' : 'fl';
    }
    const w = where(f, src);
    let feats = [];
    if (src === 'hc' || src === 'swf') {
      const url = src === 'hc' ? C.parcels.hc.url : C.parcels.swf.url + '/' + lid;
      const norm = src === 'hc' ? normHC : normSWF;
      status(`Searching ${cname} parcels…`);
      const geomP = mi
        ? { geometry: { x: center.lng, y: center.lat, spatialReference: { wkid: 4326 } }, geometryType: 'esriGeometryPoint', distance: mi, units: 'esriSRUnit_StatuteMile' }
        : { geometry: envelope(), geometryType: 'esriGeometryEnvelope' };
      for (let off = 0; off < 3000; off += 1000) {
        const j = await query(url, { where: w, ...geomP, inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: src === 'hc' ? HC_F : SWF_F, returnGeometry: true, outSR: 4326, resultOffset: off, resultRecordCount: 1000, orderByFields: 'OBJECTID', f: 'geojson' });
        feats.push(...j.features.map(norm));
        status(`Searching ${cname} parcels… ${feats.length} so far`);
        if (j.features.length < 1000) break;
      }
    } else {
      status(`Searching the ${cname} County tax roll. Statewide searches take 10 to 40 seconds…`);
      const j = await query(C.parcels.fl.url, { where: `CO_NO = ${co} AND ` + w, outFields: FL_F, returnGeometry: true, outSR: 4326, resultRecordCount: 2000, f: 'geojson' }, 90000);
      feats = j.features.map(normFL);
      const box = map.getBounds();
      feats = feats.filter(p => { const c = centroid(p); if (!c) return false; return mi ? map.distance(c, center) <= mi * 1609.34 : box.contains(c); });
    }
    results = feats.filter(p => p.geom);
    drawResults();
    tab('results');
    status('');
    if (!results.length) toast('No properties matched. Try a wider area or fewer filters.');
    else if (mi) map.fitBounds(ring.getBounds(), { padding: [20, 20] });
  } catch (e) {
    status(''); toast(e.message || 'Search failed. Try again.');
  } finally { running = false; $('runBtn').disabled = false; }
}
$('runBtn').onclick = run;

function sorted() {
  const s = $('sort').value, k = {
    bsf: p => -(p.bsf || 0), ac: p => -(p.ac || 0), val: p => -(p.jv || 0), held: p => p.saleYr || 0, yr: p => -(p.yr || 0)
  }[s];
  return [...results].sort((a, b) => k(a) - k(b));
}
function line2(p) { return [useName(p), p.owner].filter(Boolean).join(' · '); }
function right(p) { return p.bsf ? fmt(p.bsf) + ' SF' : p.ac ? fmt(p.ac, 2) + ' ac' : ''; }
function drawResults() {
  resLayer.clearLayers();
  resLayer.addData({ type: 'FeatureCollection', features: results.map(p => ({ type: 'Feature', geometry: p.geom, properties: { _id: p.id, _code: p.code } })) });
  const list = sorted();
  const sf = results.reduce((t, p) => t + (p.bsf || 0), 0), ac = results.reduce((t, p) => t + (p.ac || 0), 0);
  $('resN').textContent = results.length ? results.length.toLocaleString() : '';
  $('resInfo').textContent = results.length ? `${results.length.toLocaleString()} properties · ${fmt(sf)} SF · ${fmt(ac, 1)} acres` : 'No properties yet.';
  $('results').innerHTML = list.length ? list.slice(0, 600).map(p => { const k = classOf(p); return `<li><button type="button" data-id="${esc(p.id)}" aria-current="${p.id === selId}"><i class="dot" style="background:${k?.color || '#999'}"></i><b>${esc(p.site || p.pid)}</b><em>${esc(right(p))}</em><small>${esc(line2(p))}</small></button></li>`; }).join('') + (list.length > 600 ? `<li class="empty">Showing the first 600. Export CSV for all ${list.length}.</li>` : '') : `<li class="empty">Pick filters and press Find properties.</li>`;
}
$('sort').onchange = drawResults;
$('results').onclick = e => { const b = e.target.closest('[data-id]'); if (!b) return; const p = results.find(r => r.id === b.dataset.id); if (p) { openParcel(p); fitParcel(p); } };

/* ---------- CSV ---------- */
const COLS = [['Address', p => p.site], ['City', p => p.city], ['ZIP', p => p.zip], ['County', p => p.county], ['Parcel ID', p => p.pid], ['Use', p => useName(p)], ['Building SF', p => p.bsf], ['Acres', p => p.ac?.toFixed(2)], ['Year built', p => p.yr], ['Just value', p => p.jv], ['Last sale', p => p.saleDate], ['Sale price', p => p.salePrc], ['Owner', p => p.owner], ['Mailing address', p => p.mail], ['Status', p => p.status], ['Notes', p => p.notes]];
function csv(rows) { const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }; return [COLS.map(c => c[0]).join(','), ...rows.map(p => COLS.map(c => q(c[1](p))).join(','))].join('\n'); }
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
$('csvBtn').onclick = () => results.length ? download(`site-source-${new Date().toLocaleDateString('en-CA')}.csv`, csv(sorted())) : toast('Run a search first.');

/* ---------- parcel detail ---------- */
let selLayer = null, cur = null;
function fitParcel(p) { try { map.fitBounds(L.geoJSON(p.geom).getBounds(), { maxZoom: 18, padding: [60, 60] }); } catch { /* no geometry */ } }
function highlight(p) {
  if (selLayer) map.removeLayer(selLayer);
  selLayer = p?.geom ? L.geoJSON(p.geom, { style: { color: '#00a862', weight: 4, fill: false }, interactive: false }).addTo(map) : null;
}
const gmaps = c => `https://www.google.com/maps/search/?api=1&query=${c.lat},${c.lng}`;
const street = c => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${c.lat},${c.lng}`;
const sunbiz = n => `https://search.sunbiz.org/Inquiry/CorporationSearch/SearchResults?inquiryType=EntityName&searchTerm=${encodeURIComponent(n)}`;

function openParcel(p, extra) {
  if (!p) return;
  cur = p; selId = p.id; highlight(p); resLayer.setStyle(resLayer.options.style);
  $('layers').hidden = true;
  const k = classOf(p), c = centroid(p) || map.getCenter();
  const held = p.saleYr ? NOW_YR - p.saleYr : null;
  const saved = savedList().find(s => s.id === p.id);
  const kv = [['Building', p.bsf ? fmt(p.bsf) + ' SF' : ''], ['Land', p.ac ? fmt(p.ac, 2) + ' ac' : ''], ['Built', p.yr || ''], ['Just value', money(p.jv)], ['Last sale', p.salePrc > 100 ? money(p.salePrc) : ''], ['Sold', p.saleDate || ''], ['Land value', money(p.land)], ['$/SF value', p.jv && p.bsf ? '$' + fmt(p.jv / p.bsf) : ''], ['Buildings', p.bldgs > 1 ? p.bldgs : '']].filter(x => x[1] !== '' && x[1] != null);
  const flags = [p.mailState && p.mailState !== 'FL' ? 'Out of state owner' : '', isEntity(p.owner) ? 'Entity owner' : 'Individual owner', held != null && held >= 10 ? `Held ${held} years` : ''].filter(Boolean);
  $('detail').innerHTML = `<button class="x" type="button" data-act="close" aria-label="Close">×</button>
  <h2>${esc(p.site || 'No site address')}</h2>
  <div class="sub"><i class="dot" style="background:${k?.color || '#999'}"></i>${esc(useName(p))} · ${esc([p.city, p.zip].filter(Boolean).join(' '))}${p.county ? ' · ' + esc(p.county) + ' County' : ''}</div>
  <div class="kv">${kv.map(([a, b]) => `<div><span>${a}</span><b>${esc(b)}</b></div>`).join('')}</div>
  <div class="links"><a href="${gmaps(c)}" target="_blank" rel="noopener">Google Maps</a><a href="${street(c)}" target="_blank" rel="noopener">Street View</a>${isEntity(p.owner) ? `<a href="${sunbiz(p.owner)}" target="_blank" rel="noopener">Sunbiz owner lookup</a>` : ''}${p.src === 'hc' ? `<a href="https://gis.hcpafl.org/propertysearch/" target="_blank" rel="noopener">HCPA record</a><a href="https://publicaccess.hillsclerk.com/oripublicaccess/" target="_blank" rel="noopener">Clerk records</a>` : ''}${safeUrl(p.link) ? `<a href="${esc(safeUrl(p.link))}" target="_blank" rel="noopener">Property appraiser record</a>` : ''}</div>
  <div class="sec"><h3>Owner</h3><div class="rows">
    <div><span>Name</span>${esc(p.owner || '')}</div>
    <div><span>Mailing</span>${esc(p.mail || '')}</div>
    <div><span>Signals</span><div>${flags.map(f => `<span class="flag">${esc(f)}</span>`).join(' ')}</div></div>
    <div><span>Parcel ID</span><div>${esc(p.pid)} <button class="btn sm" type="button" data-act="copy">Copy</button></div></div>
  </div></div>
  <div class="sec"><h3>Site checks</h3><div id="checks"><p class="hint">Checking wetlands, permits, contamination and zoning…</p></div></div>
  <div class="sec" id="hitsSec" ${extra?.length ? '' : 'hidden'}><h3>Layers at this spot</h3><div id="hits">${(extra || []).join('')}</div></div>
  <div class="sec"><h3>${saved ? 'Saved prospect' : 'Save as prospect'}</h3><div class="save">
    <select id="svStatus" aria-label="Status">${C.statuses.map(s => `<option ${saved?.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <textarea id="svNotes" rows="3" placeholder="Notes" aria-label="Notes">${esc(saved?.notes || '')}</textarea>
    <div class="actions" style="position:static;padding:0"><button class="btn pri" type="button" data-act="save">${saved ? 'Update' : 'Save'}</button>${saved ? '<button class="btn" type="button" data-act="unsave">Remove</button>' : ''}</div>
  </div></div>
  <p class="hint" style="margin-top:14px">Source: ${esc(C.parcels[p.src].name)}.${p.src === 'fl' ? ' The statewide roll updates once a year.' : ''}</p>`;
  $('detail').hidden = false; if (!extra?.keepScroll) $('detail').scrollTop = 0;
  drawResults();
  siteChecks(p);
  if (p.src === 'swf' && !p.saleYr && !p.saleTried) fillSale(p);
}
// The water district copy lacks sales for most counties. Borrow the last sale from the statewide roll.
async function fillSale(p) {
  p.saleTried = true;
  const c = centroid(p); if (!c) return;
  try {
    const j = await query(C.parcels.fl.url, { geometry: { x: c.lng, y: c.lat, spatialReference: { wkid: 4326 } }, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'SALE_YR1,SALE_MO1,SALE_PRC1,SALE_YR2,SALE_PRC2', returnGeometry: false }, 30000);
    const a = j.features?.[0]?.attributes;
    if (!a || !a.SALE_YR1) return;
    p.saleYr = a.SALE_YR1; p.salePrc = a.SALE_PRC1; p.saleDate = (String(a.SALE_MO1 || '').trim() ? String(a.SALE_MO1).trim() + '/' : '') + a.SALE_YR1;
    if (cur === p) { const sc = $('detail').scrollTop; const hits = $('hits')?.innerHTML; openParcel(p, hits ? [hits] : null); $('detail').scrollTop = sc; }
  } catch { /* no sale info */ }
}
$('detail').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b || !cur) return;
  const a = b.dataset.act;
  if (a === 'close') { $('detail').hidden = true; highlight(null); cur = null; }
  if (a === 'copy') { try { await navigator.clipboard.writeText(cur.pid); toast('Parcel ID copied'); } catch { toast(cur.pid); } }
  if (a === 'save') saveProspect(cur, $('svStatus').value, $('svNotes').value);
  if (a === 'unsave') { setSaved(savedList().filter(s => s.id !== cur.id)); openParcel(cur); toast('Removed from saved'); }
});

/* ---------- site checks ---------- */
function esriPoly(g) {
  let gg = g;
  try { const n = JSON.stringify(g).length; if (n > 3000) gg = turf.simplify({ type: 'Feature', geometry: g }, { tolerance: n > 12000 ? 0.00006 : 0.00002, highQuality: false }).geometry; } catch { /* keep */ }
  const rings = gg.type === 'Polygon' ? gg.coordinates : gg.type === 'MultiPolygon' ? gg.coordinates.flat() : [];
  return { rings: rings.map(r => r.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])), spatialReference: { wkid: 4326 } };
}
const fdate = v => typeof v === 'number' && v > 1e11 ? new Date(v).toLocaleDateString('en-US', { timeZone: 'UTC' }) : v;
const safeUrl = u => /^https:\/\//i.test(String(u || '')) ? String(u) : '';
function chk(kind, title, note) { return `<div class="check ${kind}"><i></i><div>${title}${note ? `<small>${note}</small>` : ''}</div></div>`; }
async function siteChecks(p) {
  const id = p.id, out = {};
  const put = (k, html) => { out[k] = html; if (cur?.id !== id) return; const order = ['wet', 'erp', 'zon', 'flu', 'comp', 'clean', 'brown', 'tank', 'flood']; $('checks').innerHTML = order.filter(x => out[x]).map(x => out[x]).join('') || '<p class="hint">Checking…</p>'; };
  if (!p.geom) { put('wet', chk('', 'No parcel outline to check')); return; }
  const poly = esriPoly(p.geom);
  const g = { geometry: poly, geometryType: 'esriGeometryPolygon', inSR: 4326, spatialRel: 'esriSpatialRelIntersects' };
  const near = mi => ({ ...g, distance: mi, units: 'esriSRUnit_StatuteMile' });
  const parcelF = { type: 'Feature', geometry: p.geom, properties: {} };
  const tasks = [];
  tasks.push(query(C.checks.wetlands, { ...g, outFields: 'WETLAND_TYPE,ATTRIBUTE', returnGeometry: true, outSR: 4326, f: 'geojson' }, 30000).then(j => {
    let wet = 0; const types = new Set();
    for (const f of j.features || []) { try { const x = turf.intersect(turf.featureCollection([parcelF, f])); if (x) { wet += turf.area(x); types.add(f.properties.WETLAND_TYPE); } } catch { /* skip bad ring */ } }
    const wac = wet / 4046.86, tot = p.ac || turf.area(parcelF) / 4046.86;
    if (wac < 0.01) put('wet', chk('good', `No mapped wetlands on the parcel`, `Buildable acres before setbacks: <b>${fmt(tot, 2)}</b>`));
    else put('wet', chk('bad', `${fmt(wac, 2)} acres of mapped wetlands (${fmt(100 * wac / tot)}%)`, `Estimated buildable: <b>${fmt(Math.max(0, tot - wac), 2)} acres</b> of ${fmt(tot, 2)}. ${esc([...types].join(', '))}. NWI is a guide, not a jurisdictional line.`));
  }).catch(() => put('wet', chk('', 'Wetlands check did not answer'))));
  tasks.push(Promise.all(C.checks.erp.map((u, i) => query(u, { ...g, outFields: 'ERP_PERMIT_NBR,PROJECT_NAME,PERMITTEE_NAME,ERP_PERMIT_TYPE_DESC,PERMIT_ISSUE_DT,ERP_EXT_URL', returnGeometry: false }, 30000).then(j => (j.features || []).map(f => ({ ...f.attributes, pending: i === 1 }))).catch(() => null))).then(rs => {
    if (rs.every(r => r === null)) { put('erp', chk('', 'Water district permit check did not answer', 'SWFWMD e-permitting runs 6 AM to 10 PM.')); return; }
    const all = rs.flat().filter(Boolean).sort((a, b) => (b.PERMIT_ISSUE_DT || 0) - (a.PERMIT_ISSUE_DT || 0));
    if (!all.length) { put('erp', chk('good', 'No SWFWMD wetland or stormwater permits on the parcel', p.county && !['Hillsborough', 'Pinellas', 'Pasco', 'Hernando', 'Citrus', 'Sumter', 'Polk', 'Manatee', 'Sarasota', 'Hardee', 'DeSoto', 'Charlotte', 'Highlands', 'Levy', 'Marion', 'Lake'].includes(p.county) ? 'This county sits mostly outside SWFWMD. Other water districts are on the roadmap.' : '')); return; }
    put('erp', chk('info', `${all.length} SWFWMD permit${all.length > 1 ? 's' : ''} touch this parcel`, all.slice(0, 5).map(a => { const u = safeUrl(a.ERP_EXT_URL); const t = `${a.pending ? 'Pending · ' : ''}${esc(a.PROJECT_NAME || a.ERP_PERMIT_NBR)}${a.PERMIT_ISSUE_DT ? ' · ' + esc(fdate(a.PERMIT_ISSUE_DT)) : ''}${a.PERMITTEE_NAME ? ' · ' + esc(a.PERMITTEE_NAME) : ''}`; return u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : t; }).join('<br>')));
  }));
  tasks.push(query(C.checks.cleanup, { ...near(0.25), outFields: 'BUSINESS_NAME,ADDRESS1,SOURCE_DATABASE_NAME', returnGeometry: false }, 30000).then(j => {
    const fs = j.features || [];
    put('clean', fs.length ? chk('bad', `${fs.length} DEP cleanup site${fs.length > 1 ? 's' : ''} within a quarter mile`, fs.slice(0, 4).map(f => esc([f.attributes.BUSINESS_NAME, f.attributes.ADDRESS1, f.attributes.SOURCE_DATABASE_NAME].filter(Boolean).join(' · '))).join('<br>')) : chk('good', 'No DEP cleanup sites within a quarter mile'));
  }).catch(() => put('clean', chk('', 'Contamination check did not answer'))));
  tasks.push(query(C.checks.brownfield, { ...g, outFields: '*', returnGeometry: false }, 30000).then(j => {
    const fs = j.features || [];
    put('brown', fs.length ? chk('info', 'Inside a designated brownfield area', 'Brownfield designation can unlock state tax credits and cleanup incentives.') : chk('good', 'Not in a brownfield area'));
  }).catch(() => { }));
  tasks.push(query(C.checks.tanks, { ...near(0.1), outFields: '*', returnGeometry: false }, 30000).then(j => {
    const fs = j.features || [];
    if (fs.length) put('tank', chk('info', `${fs.length} registered storage tank facilit${fs.length > 1 ? 'ies' : 'y'} within 500 feet`, fs.slice(0, 3).map(f => esc(pickName(f.attributes))).filter(Boolean).join('<br>')));
  }).catch(() => { }));
  if (p.src === 'hc' || p.county === 'Hillsborough') {
    tasks.push(query(C.checks.zoning, { ...g, outFields: 'NZONE,NZONE_DESC,CATEGORY', returnGeometry: false }, 20000).then(j => {
      const z = [...new Map((j.features || []).map(f => [f.attributes.NZONE, f.attributes])).values()];
      put('zon', z.length ? chk('info', 'Zoning: ' + esc(z.map(a => a.NZONE).join(', ')), esc(z.map(a => a.NZONE_DESC).filter(Boolean).join(' · '))) : chk('', 'Zoning: inside a city. Check the city zoning map.'));
    }).catch(() => { }));
    tasks.push(query(C.checks.flu, { ...g, outFields: 'FLUE,FLU_DESC', returnGeometry: false }, 20000).then(j => {
      const z = [...new Set((j.features || []).map(f => f.attributes.FLU_DESC || f.attributes.FLUE).filter(Boolean))];
      if (z.length) put('flu', chk('info', 'Future land use: ' + esc(z.join(', '))));
    }).catch(() => { }));
    tasks.push(query(C.checks.compsite, { ...g, outFields: 'SiteType,ACRES,UTL_WATER,UTL_SEWER,UTL_OSRAIL,FLD_ZONE,WETLANDS', returnGeometry: false }, 20000).then(j => {
      const a = j.features?.[0]?.attributes; if (!a) return;
      put('comp', chk('info', 'Hillsborough competitive site' + (a.SiteType ? ': ' + esc(a.SiteType) : ''), esc([a.ACRES ? fmt(a.ACRES, 1) + ' ac' : '', a.UTL_WATER ? 'Water ' + a.UTL_WATER : '', a.UTL_SEWER ? 'Sewer ' + a.UTL_SEWER : '', a.UTL_OSRAIL ? 'Rail ' + a.UTL_OSRAIL : ''].filter(Boolean).join(' · '))));
    }).catch(() => { }));
  }
  if (p.src === 'swf' && p.zoning) put('zon', chk('info', 'Zoning: ' + esc(p.zoning), 'From the county property appraiser. Confirm with the city or county zoning map.'));
  put('flood', chk('', 'Flood zone', 'Turn on FEMA flood zones in Layers to see it on the map.'));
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
  const jobs = C.overlays.filter(o => active.has(o.id) && o.identify != null && map.getZoom() >= o.minZoom).map(async o => {
    for (const lid of [].concat(o.identify)) {
      try {
        const j = await query(o.url + '/' + lid, { geometry: { x: ll.lng, y: ll.lat, spatialReference: { wkid: 4326 } }, geometryType: 'esriGeometryPoint', inSR: 4326, distance: tol, units: 'esriSRUnit_StatuteMile', spatialRel: 'esriSpatialRelIntersects', outFields: '*', returnGeometry: false, resultRecordCount: 3 }, 15000);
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
    if (p) openParcel(p, hits);
    else if (hits.length) { cur = null; highlight(null); $('detail').innerHTML = `<button class="x" type="button" data-act="close" aria-label="Close">×</button><h2>This spot</h2><div class="sec">${hits.join('')}</div>`; $('detail').hidden = false; }
    else toast('No parcel here. Florida parcels only for now.');
  } catch (err) { status(''); toast('Lookup failed. Try again.'); }
});

/* ---------- saved prospects ---------- */
const savedList = () => store.get('saved', []);
const savedLayer = L.layerGroup().addTo(map);
function setSaved(list) { store.set('saved', list); renderSaved(); }
function saveProspect(p, st, notes) {
  const c = centroid(p) || map.getCenter();
  const rec = { id: p.id, src: p.src, pid: p.pid, site: p.site, city: p.city, zip: p.zip, county: p.county, code: p.code, fullCode: p.fullCode, bsf: p.bsf, ac: p.ac, yr: p.yr, jv: p.jv, saleDate: p.saleDate, salePrc: p.salePrc, owner: p.owner, mail: p.mail, lat: c.lat, lng: c.lng, status: st, notes, saved: Date.now() };
  setSaved([rec, ...savedList().filter(s => s.id !== p.id)]);
  toast('Saved'); openParcel(p);
}
function renderSaved() {
  const list = savedList();
  $('savN').textContent = list.length || '';
  $('savInfo').textContent = list.length ? `${list.length} saved on this device` : '';
  $('saved').innerHTML = list.length ? list.map(s => `<li><button type="button" data-id="${esc(s.id)}"><i class="dot" style="background:#0b0b10"></i><b>${esc(s.site || s.pid)}</b><em>${esc(s.status)}</em><small>${esc([s.bsf ? fmt(s.bsf) + ' SF' : '', s.ac ? fmt(s.ac, 2) + ' ac' : '', s.owner, s.notes].filter(Boolean).join(' · '))}</small></button></li>`).join('') : `<li class="empty">Open any parcel and press Save to track it here. Saved prospects stay in this browser. Export CSV to back them up.</li>`;
  savedLayer.clearLayers();
  for (const s of list) L.circleMarker([s.lat, s.lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#0b0b10', fillOpacity: 1 }).bindTooltip(esc(s.site || s.pid)).on('click', ev => { L.DomEvent.stop(ev); openSaved(s); }).addTo(savedLayer);
}
async function openSaved(s) {
  map.setView([s.lat, s.lng], Math.max(map.getZoom(), 17));
  status('Loading parcel…');
  try { const p = await parcelAt(L.latLng(s.lat, s.lng)); status(''); if (p) openParcel(p); } catch { status(''); toast('Could not load that parcel.'); }
}
$('saved').onclick = e => { const b = e.target.closest('[data-id]'); if (b) openSaved(savedList().find(s => s.id === b.dataset.id)); };
$('savCsv').onclick = () => { const l = savedList(); l.length ? download('site-source-saved.csv', csv(l.map(s => ({ ...s, code: s.code })))) : toast('Nothing saved yet.'); };

/* ---------- tabs ---------- */
function tab(t) {
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === t));
  for (const id of ['filter', 'results', 'saved']) $('pane-' + id).hidden = id !== t;
}
document.querySelector('.tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) tab(b.dataset.tab); };

/* ---------- search bar ---------- */
const WORDS = [[/\b(industrial|warehouse|manufactur\w*|distribution|flex|logistics)\b/, 'ind'], [/\b(ios|outdoor storage|truck (yard|parking)|laydown|open storage)\b/, 'ios'], [/\b(office|medical)\b/, 'off'], [/\b(retail|restaurant|shopping|strip center|store)\b/, 'ret'], [/\b(multifamily|apartments?)\b/, 'mf'], [/\b(hotel|motel)\b/, 'hot'], [/\b(land|vacant|lots?|dirt)\b/, 'land'], [/\b(farm|agricultural|ag land)\b/, 'ag']];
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
  if (/out of state/.test(t)) { f.owner = 'oos'; hit = true; }
  if ((m = t.match(/(?:owned|held)\s*(?:for\s*)?(\d+)\+?\s*(?:years?|yrs?)/))) { f.held = String([5, 10, 15, 20].reduce((a, b) => +m[1] >= b ? b : a, 5)); hit = true; }
  if ((m = t.match(/within\s*(\d+(?:\.\d+)?)\s*(?:mi|miles?)/))) { f.radius = +m[1]; hit = true; }
  let loc = '';
  if (hit) { const parts = s.split(/\b(?:within\s*\d+(?:\.\d+)?\s*(?:mi|miles?)\s*of|of|near|around|in|at|by)\b/i); loc = parts.length > 1 ? parts[parts.length - 1].trim() : ''; }
  return { hit, f, loc };
}
async function locate(text) {
  const c = map.getCenter();
  const j = await geo('findAddressCandidates', { SingleLine: text, maxLocations: 1, location: `${c.lng},${c.lat}`, outFields: 'Addr_type' });
  return j.candidates?.[0] || null;
}
async function goTo(cand, label) {
  const ll = L.latLng(cand.location.y, cand.location.x);
  setPin(ll, label || cand.address);
  const t = cand.attributes?.Addr_type || '';
  if (/Postal|Locality|City|Subregion|Region|Zone/i.test(t) && cand.extent) { map.fitBounds([[cand.extent.ymin, cand.extent.xmin], [cand.extent.ymax, cand.extent.xmax]]); return; }
  map.setView(ll, 18);
  status('Looking up this parcel…');
  try { const p = await parcelAt(ll); status(''); if (p) openParcel(p); } catch { status(''); }
}
$('searchForm').addEventListener('submit', async e => {
  e.preventDefault(); hideSugg();
  const s = $('q').value.trim(); if (!s) return;
  const { hit, f, loc } = parse(s);
  try {
    if (!hit) { status('Finding that place…'); const c = await locate(s); status(''); if (!c) { toast('Could not find that place.'); return; } await goTo(c); return; }
    const prev = readF();
    writeF({ ...prev, bsfMin: f.bsfMin ?? '', bsfMax: f.bsfMax ?? '', acMin: f.acMin ?? '', acMax: f.acMax ?? '', owner: f.owner ?? prev.owner, held: f.held ?? prev.held, classes: f.classes ?? prev.classes });
    if (loc) {
      status('Finding ' + loc + '…'); const c = await locate(loc); status('');
      if (!c) { toast('Could not find ' + loc); return; }
      const ll = L.latLng(c.location.y, c.location.x); setPin(ll, c.address);
      const area = /Postal|Locality|City|Subregion/i.test(c.attributes?.Addr_type || '') && !f.radius ? 'view' : String(f.radius || 3);
      $('area').value = ['1', '3', '5', '10'].includes(area) || area === 'view' ? area : '5';
      if (area === 'view' && c.extent) map.fitBounds([[c.extent.ymin, c.extent.xmin], [c.extent.ymax, c.extent.xmax]]);
      else map.setView(ll, 13);
      drawRing();
    } else if (f.radius && pin) { $('area').value = ['1', '3', '5', '10'].includes(String(f.radius)) ? String(f.radius) : '5'; drawRing(); }
    store.set('filters', readF());
    await run();
  } catch { status(''); toast('Search failed. Try again.'); }
});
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
  }, 220);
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
setBase(store.get('base', 'streets'));
for (const o of C.overlays) if (active.has(o.id)) toggleOverlay(o, true);
renderChips();
writeF(store.get('filters', {}));
drawResults(); renderSaved(); hint();
$('srcHint').textContent = 'Fast search: Hillsborough, Pinellas, Pasco, Polk, Manatee, Sarasota and 10 more west central Florida counties. Other Florida counties use the statewide tax roll and take longer.';
window.SS = { parcelAt, countyAt, identifyOverlays,  map, parse, where, run, results: () => results };
})();
