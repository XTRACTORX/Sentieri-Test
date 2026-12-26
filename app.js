"use strict";
const $ = s => document.querySelector(s);
const OVERPASS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
];
const ROUTERS = {
  car: ["routed-car", "driving", "In auto"],
  foot: ["routed-foot", "foot", "A piedi"],
  bike: ["routed-bike", "bike", "In bici"]
};

/* ================= archivio e utilità ================= */
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast("Memoria piena: non salvato", 5000); return false; } };

let toastT;
function toast(msg, ms = 3000) {
  const s = $("#pill"); s.textContent = msg; s.hidden = !msg;
  clearTimeout(toastT); if (ms) toastT = setTimeout(() => s.hidden = true, ms);
}
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k != null && k !== false)); return e;
}
function icon(id) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), u = document.createElementNS("http://www.w3.org/2000/svg", "use");
  s.setAttribute("class", "i"); u.setAttribute("href", "#s-" + id); s.append(u); return s;
}
const chip = (text, onclick, cls = "") => el("button", { className: "chip " + cls, textContent: text, onclick });
const stat = (value, label) => el("div", { className: "stat" }, el("b", { textContent: value }), el("small", { textContent: label }));

/* punti interni sempre [lat, lon] */
const RAD = Math.PI / 180;
const dist = (a, b) => {
  const h = Math.sin((b[0] - a[0]) * RAD / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin((b[1] - a[1]) * RAD / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
};
const ll = p => [p[1], p[0]];
const bearing = (a, b) => Math.atan2((b[1] - a[1]) * Math.cos(a[0] * RAD), b[0] - a[0]) / RAD;
const lineLen = segs => segs.reduce((t, s) => t + s.reduce((u, p, i) => u + (i ? dist(s[i - 1], p) : 0), 0), 0);
const km = m => m < 1000 ? Math.round(m / 10) * 10 + " m" : (m / 1000).toFixed(m < 10000 ? 1 : 0).replace(".", ",") + " km";
const duration = s => { const m = Math.round(s / 60); return m < 60 ? m + " min" : `${Math.floor(m / 60)} h ${m % 60} min`; };

/* punto più vicino su una linea: distanza, indice del tratto, frazione */
function nearest(p, line) {
  const kx = 111320 * Math.cos(p[0] * RAD), ky = 110540;
  let best = { d: Infinity, i: 0, t: 0 };
  for (let i = 0; i < line.length; i++) {
    const a = line[i], b = line[i + 1] || a;
    const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky;
    const l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best.d) best = { d, i, t };
  }
  return best;
}
const distToTrail = (p, segs) => Math.min(...segs.map(s => nearest(p, s).d));

/* ================= mappa ================= */
const view = load("view", { c: [39.2238, 9.1217], z: 11 });
const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: Array.isArray(view.c) ? ll(view.c) : [view.c.lng, view.c.lat],
  zoom: view.z, maxPitch: 70, attributionControl: false
});
map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");
map.addControl(new maplibregl.NavigationControl({ showZoom: false, visualizePitch: true }), "bottom-right");
map.addControl(new maplibregl.ScaleControl(), "bottom-left");
map.on("moveend", () => store("view", { c: map.getCenter(), z: map.getZoom() }));

const data = { trail: [], route: [], walk: [], rec: [] };
let ready = false, baseLayers = [], labelLayers = [];
const lines = segs => ({ type: "Feature", geometry: { type: "MultiLineString", coordinates: segs.filter(s => s.length > 1).map(s => s.map(ll)) } });
function setData(name, value) {
  data[name] = value;
  if (ready) map.getSource(name).setData(lines(value));
}

const settings = load("settings", { base: "map", trails: true, voice: true });
const DEM = { type: "raster-dem", tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], encoding: "terrarium", tileSize: 256, maxzoom: 14, attribution: "Rilievo: Mapzen / AWS" };
const raster = (tiles, maxzoom, attribution) => ({ type: "raster", tiles: [tiles], tileSize: 256, maxzoom, attribution });

map.on("load", () => {
  baseLayers = map.getStyle().layers.filter(l => l.type !== "symbol").map(l => l.id);
  labelLayers = map.getStyle().layers.filter(l => l.type === "symbol" && l.layout?.["text-field"]).map(l => l.id);
  const firstLayer = map.getStyle().layers[0]?.id;
  const firstSymbol = map.getStyle().layers.find(l => l.type === "symbol")?.id;
  map.addSource("dem", DEM);
  map.addSource("dem-shade", DEM);
  map.addSource("sat", raster("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", 18, "Satellite: Esri, Maxar, Earthstar"));
  map.addSource("topo", raster("https://a.tile.opentopomap.org/{z}/{x}/{y}.png", 17, "© OpenTopoMap (CC-BY-SA)"));
  map.addSource("marks", raster("https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png", 17, "Segnavia: waymarkedtrails.org"));
  map.addLayer({ id: "sat", type: "raster", source: "sat" }, firstLayer);
  map.addLayer({ id: "shade", type: "hillshade", source: "dem-shade", paint: { "hillshade-exaggeration": .35 } }, firstSymbol);
  const names = labelLayers.find(id => !/shield/.test(id));
  map.addLayer({ id: "topo", type: "raster", source: "topo" }, names);
  map.addLayer({ id: "marks", type: "raster", source: "marks", paint: { "raster-opacity": .85 } }, names);
  for (const n of ["trail", "route", "walk", "rec"]) map.addSource(n, { type: "geojson", data: lines(data[n]) });
  const line = (id, source, color, width) => map.addLayer({ id, type: "line", source, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": width } }, names);
  line("trail-bg", "trail", "#fff", 9); line("trail", "trail", "#e8471d", 5);
  line("route-bg", "route", "#0b4fb3", 10); line("route", "route", "#3b8cff", 6);
  line("walk-bg", "walk", "#fff", 8); line("walk", "walk", "#0b4fb3", 5);
  map.setPaintProperty("walk", "line-dasharray", [.2, 1.8]);
  line("rec", "rec", "#8e24aa", 5);
  map.on("click", "trail-bg", () => { if (current && !navRoute?.active) { size = "half"; showTrail(); } });
  ready = true; applyLayers();
});
map.on("error", e => console.warn(e.error?.message));

function applyLayers() {
  if (!ready) return;
  const show = (id, v) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", v ? "visible" : "none");
  baseLayers.forEach(id => show(id, settings.base !== "sat"));
  show("sat", settings.base === "sat"); show("topo", settings.base === "topo");
  show("shade", settings.base === "map"); show("marks", settings.trails);
  // sul satellite le etichette vanno chiare con bordo scuro
  for (const id of labelLayers) { applyLabel(id, settings.base === "sat" && !/shield/.test(id)); show(id, settings.base !== "topo"); }
}
const labelPaint = {};
function applyLabel(id, dark) {
  labelPaint[id] ??= ["text-color", "text-halo-color", "text-halo-width"].map(k => map.getPaintProperty(id, k));
  const [c, h, w] = labelPaint[id];
  map.setPaintProperty(id, "text-color", dark ? "#fff" : c);
  map.setPaintProperty(id, "text-halo-color", dark ? "rgba(0,0,0,.75)" : h);
  map.setPaintProperty(id, "text-halo-width", dark ? 1.5 : w);
}

function renderLayers() {
  const opt = (label, on, onclick) => { const b = el("button", { type: "button", onclick }, label, on ? "✓" : ""); b.setAttribute("aria-pressed", on); return b; };
  const base = (id, label) => opt(label, settings.base === id, () => { settings.base = id; changed(); });
  const changed = () => { store("settings", settings); applyLayers(); renderLayers(); };
  $("#layers").replaceChildren(base("map", "Mappa"), base("sat", "Satellite"), base("topo", "Curve di livello"), el("hr"),
    opt("Segnavia", settings.trails, () => { settings.trails = !settings.trails; changed(); }),
    el("small", { textContent: "Versione 2.4. Sentieri regionali: Sardegna Sentieri (Forestas), licenza CC BY-NC-SA" }));
}
$("#bLayers").onclick = () => { renderLayers(); $("#layers").hidden = !$("#layers").hidden; };
map.on("click", () => { $("#layers").hidden = true; hideResults(); });

let is3d = false;
$("#b3d").onclick = () => {
  if (!ready) return toast("Mappa ancora in caricamento");
  is3d = !is3d; $("#b3d").classList.toggle("on", is3d);
  map.setTerrain(is3d ? { source: "dem", exaggeration: 1.4 } : null);
  map.easeTo({ pitch: is3d ? 62 : 0, duration: 900 });
};

/* ================= pannello trascinabile ================= */
const sheet = $("#sheet"), tabsH = () => $("#tabs").offsetHeight;
const SIZES = { peek: () => 150, half: () => (innerHeight - tabsH()) * .46, full: () => innerHeight - tabsH() - 80 };
let size = "half";
function setSize(s) { size = s; sheet.style.height = SIZES[s]() + "px"; }
function panel(...kids) { $("#panel").replaceChildren(...kids.filter(Boolean)); $("#panel").scrollTop = 0; sheet.hidden = false; setSize(size === "peek" ? "half" : size); }
function closePanel() { if (navRoute && !navRoute.active) endNav(); listOpen = false; openId++; sheet.hidden = true; setTab(null); }
function setTab(id) { for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.id === id); }
const padding = () => ({ top: 90, left: 40, right: 70, bottom: sheet.hidden ? 40 : Math.min(SIZES[size](), innerHeight * .5) + 20 });
let drag = null;
$("#handle").onpointerdown = e => { drag = { y: e.clientY, h: sheet.offsetHeight, moved: false }; sheet.style.transition = "none"; e.target.setPointerCapture(e.pointerId); };
$("#handle").onpointermove = e => { if (!drag) return; if (Math.abs(e.clientY - drag.y) > 6) drag.moved = true; sheet.style.height = Math.max(60, drag.h + drag.y - e.clientY) + "px"; };
$("#handle").onpointerup = $("#handle").onpointercancel = () => {
  if (!drag) return; sheet.style.transition = "";
  const h = sheet.offsetHeight;
  if (!drag.moved) setSize(size === "peek" ? "half" : size === "half" ? "full" : "peek");
  else if (h < 90) { if (navRoute?.active || following) setSize("peek"); else closePanel(); }
  else setSize(Object.keys(SIZES).sort((a, b) => Math.abs(SIZES[a]() - h) - Math.abs(SIZES[b]() - h))[0]);
  drag = null;
};

/* ================= Overpass e sentieri ================= */
/* parte dal server che ha risposto l'ultima volta; se tarda, interroga anche il successivo e vince il primo */
function overpass(query) {
  const first = load("server", OVERPASS[0]), urls = [...OVERPASS].sort((a, b) => (b === first) - (a === first));
  return new Promise((resolve, reject) => {
    const ctls = []; let next = 0, failed = 0, done = false, hedge;
    const start = () => {
      clearTimeout(hedge);
      if (done || next >= urls.length) return;
      const url = urls[next++], ctl = new AbortController(), limit = setTimeout(() => ctl.abort(), 30000);
      ctls.push(ctl);
      fetch(url, { method: "POST", body: new URLSearchParams({ data: query }), signal: ctl.signal })
        .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(j => {
          if (j.remark && /error|timed out/i.test(j.remark)) throw new Error(j.remark);
          if (done) return;
          done = true; clearTimeout(hedge); store("server", url);
          ctls.forEach(c => c !== ctl && c.abort()); resolve(j.elements);
        })
        .catch(e => {
          if (done) return;
          console.warn(url, e);
          if (++failed === urls.length) { done = true; reject(new Error("Server dei sentieri occupati, riprova tra un minuto")); }
          else start();
        })
        .finally(() => clearTimeout(limit));
      hedge = setTimeout(start, 3500);
    };
    start();
  });
}
async function cached(key, days, get) {
  const url = "/_data/" + key; let old;
  try { old = await (await (await caches.open("data-v1")).match(url))?.json(); } catch {}
  if (old && Date.now() - old.at < days * 864e5) return old.value;
  try {
    const value = await get();
    if (value.length) try { await (await caches.open("data-v1")).put(url, new Response(JSON.stringify({ at: Date.now(), value }))); } catch {}
    return value;
  } catch (e) { if (old) return old.value; throw e; }
}
function stitch(ways) {
  const rest = ways.filter(w => w.length > 1).map(w => w.slice()), out = [];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  while (rest.length) {
    let c = rest.shift(), grown = true;
    while (grown) {
      grown = false;
      for (let i = 0; i < rest.length; i++) {
        const w = rest[i], h = c[0], t = c[c.length - 1], wh = w[0], wt = w[w.length - 1];
        if (same(t, wh)) c = c.concat(w.slice(1));
        else if (same(t, wt)) c = c.concat(w.slice().reverse().slice(1));
        else if (same(h, wt)) c = w.concat(c.slice(1));
        else if (same(h, wh)) c = w.slice().reverse().concat(c.slice(1));
        else continue;
        rest.splice(i, 1); grown = true; break;
      }
    }
    out.push(c);
  }
  return out.sort((a, b) => lineLen([b]) - lineLen([a]));
}

let found = [], filter = "all", listOpen = false, searchId = 0, openId = 0, dots = [], endMarkers = [];
const title = t => t.tags.name || (t.tags.ref ? "Sentiero " + t.tags.ref : "Sentiero senza nome");
const difficulty = g => g.cai_scale ? "CAI " + g.cai_scale : (g.sac_scale || "").replace(/_/g, " ");
function level(g) {
  const c = (g.cai_scale || "").toUpperCase(), s = g.sac_scale || "";
  if (c.startsWith("EE") || /demanding_mountain|alpine/.test(s)) return "hard";
  if (c === "E" || s === "mountain_hiking") return "mid";
  if (c === "T" || s === "hiking") return "easy";
  return "none";
}
const visible = () => found.filter(t => filter === "all" || level(t.tags) === filter);
function trailItem(t, onclick) {
  const g = t.tags, info = [g.distance && parseFloat(g.distance) + " km", difficulty(g), t.away != null && "a " + km(t.away)].filter(Boolean).join(" · ");
  return el("button", { className: "card " + level(g), onclick }, el("span", { className: "badge", textContent: (g.ref || "•").slice(0, 6) }),
    el("div", {}, el("div", { className: "name", textContent: title(t) }), el("small", { textContent: info })), el("span", { className: "mut", textContent: "›" }));
}
const loading = text => [el("div", { className: "loading" }, el("span", { className: "spin" }), text), el("div", { className: "skel" }), el("div", { className: "skel" }), el("div", { className: "skel" })];

function showDots(list) {
  dots.forEach(d => d.marker.remove());
  dots = list.filter(t => t.center).map(t => {
    const node = el("button", { className: "poi " + level(t.tags), onclick: e => { e.stopPropagation(); tapDot(t); } },
      el("span", { className: "dot", textContent: (t.tags.ref || "").slice(0, 4) }), el("span", { className: "tag", textContent: title(t) }));
    node.setAttribute("aria-label", title(t));
    return { t, node, marker: new maplibregl.Marker({ element: node, anchor: "left", offset: [-15, 0] }).setLngLat(ll(t.center)).addTo(map) };
  });
  declutter();
}
/* se più puntini si sovrappongono, chiede quale sentiero aprire */
function tapDot(t) {
  const p = map.project(ll(t.center)), near = dots.map(d => d.t).filter(o => { const q = map.project(ll(o.center)); return Math.hypot(p.x - q.x, p.y - q.y) < 24; });
  if (near.length < 2) return openTrail(t);
  listOpen = false; openId++; size = "half";
  panel(el("h2", { textContent: `${near.length} sentieri in questo punto` }), el("div", { className: "chips" }, chip("Tutti i sentieri", showList)), ...near.map(o => trailItem(o, () => openTrail(o))));
}
/* mostra un nome solo dove non copre altri puntini o nomi */
function declutter() {
  const used = dots.map(d => { const p = map.project(ll(d.t.center)); return { d, p, box: [p.x - 15, p.y - 15, p.x + 15, p.y + 15] }; });
  const taken = used.map(u => u.box);
  for (const { d, p, box } of used) {
    const tag = d.node.lastChild; tag.hidden = false;
    const r = [p.x + 17, p.y - 13, p.x + 17 + tag.offsetWidth, p.y + 13];
    if (taken.some(b => b !== box && r[0] < b[2] && r[2] > b[0] && r[1] < b[3] && r[3] > b[1])) tag.hidden = true;
    else taken.push(r);
  }
}
let decluttering = false;
map.on("move", () => { if (!decluttering && dots.length) { decluttering = true; requestAnimationFrame(() => { decluttering = false; declutter(); }); } });
map.on("dragend", () => { if (found.length && !current && !navRoute) $("#again").hidden = false; });
$("#again").onclick = () => $("#tTrails").click();

/* ---------- catasto regionale Sardegna Sentieri ---------- */
const RES = "https://catasto.forestas.maphub.it/api/";
let resPromise = null;
const json = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(45000) }); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); };
const text = v => typeof v === "string" ? v : v?.it || v?.en || "";
function thin(line) {
  const pts = line.map(c => [+c[1].toFixed(5), +c[0].toFixed(5)]), out = [pts[0]];
  for (const p of pts) if (dist(out.at(-1), p) > 12) out.push(p);
  if (out.at(-1) !== pts.at(-1)) out.push(pts.at(-1));
  return out;
}
async function downloadRes() {
  const ids = ((await json(RES + "v2/elasticsearch?app=forestas_1")).hits || []).map(h => h.id), out = [];
  for (let i = 0; i < ids.length; i += 40) {
    toast(`Scarico il catasto sardo (solo la prima volta): ${Math.round(i / ids.length * 100)}%`, 15000);
    const groups = [0, 10, 20, 30].map(k => ids.slice(i + k, i + k + 10)).filter(g => g.length);
    const pages = await Promise.all(groups.map(g => { const url = RES + "ec/track/multiple?ids=" + g.join(","); return json(url).catch(() => json(url)); }));
    for (const f of pages.flatMap(p => p.features || [])) {
      const g = f.geometry, p = f.properties || {};
      const segs = (g?.type === "LineString" ? [g.coordinates] : g?.type === "MultiLineString" ? g.coordinates : []).filter(l => l.length > 1).map(thin);
      if (segs.length) out.push({ id: "res" + p.id, segs, tags: { ref: text(p.ref), name: text(p.name), cai_scale: text(p.cai_scale), distance: p.distance } });
    }
  }
  if (!out.length) throw new Error("nessun percorso ricevuto");
  toast("Catasto sardo scaricato");
  return out;
}
const sameRef = r => (r || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
async function addRes(id, box) {
  const [s, w, n, e] = box.split(",").map(Number);
  if (n < 38.8 || s > 41.35 || e < 8 || w > 9.9) return;
  try {
    resPromise ||= cached("res", 30, downloadRes).catch(err => { resPromise = null; throw err; });
    const here = (await resPromise).filter(t => t.segs.some(l => l.some(p => p[0] >= s && p[0] <= n && p[1] >= w && p[1] <= e)));
    if (id !== searchId || !here.length) return;
    const from = me || [map.getCenter().lat, map.getCenter().lng], refs = new Set(here.map(t => sameRef(t.tags.ref)).filter(Boolean));
    const res = here.map(t => { const l = t.segs[0], center = l[l.length >> 1]; return { ...t, center, away: dist(from, center) }; });
    found = [...res, ...found.filter(t => !refs.has(sameRef(t.tags.ref)))].sort((a, b) => (a.away ?? 1e9) - (b.away ?? 1e9));
    if (listOpen) showList();
  } catch (err) { if (id === searchId) toast("Catasto Sardegna Sentieri non raggiungibile: " + err.message, 8000); }
}
function areaBox() {
  const b = map.getBounds(), step = b.getNorth() - b.getSouth() > .3 ? .1 : .05;
  return [Math.floor(b.getSouth() / step) * step, Math.floor(b.getWest() / step) * step, Math.ceil(b.getNorth() / step) * step, Math.ceil(b.getEast() / step) * step].map(n => n.toFixed(2)).join(",");
}
$("#tTrails").onclick = async () => {
  if (navRoute?.active) return toast("Prima termina la navigazione");
  if (map.getZoom() < 10) return toast("Ingrandisci di più la zona, poi riprova");
  endNav(); current && closeTrail(false);
  const id = ++searchId, box = areaBox(), query = out => `[out:json][timeout:25];(relation["route"="hiking"](${box});relation["route"="foot"](${box}););out ${out} 120;`;
  $("#again").hidden = true; setTab("tTrails"); found = []; showDots([]); listOpen = true; size = "half";
  panel(el("h2", { textContent: "Sentieri in zona" }), ...loading("Cerco i sentieri…"));
  try {
    /* prima l'elenco, che è rapido; le posizioni sulla mappa arrivano subito dopo */
    const els = await cached("list_" + box, 7, () => overpass(query("tags")));
    if (id !== searchId) return;
    found = els.map(e => ({ id: e.id, tags: e.tags || {}, center: null, away: null })).sort((a, b) => title(a).localeCompare(title(b), "it", { numeric: true }));
    filter = "all"; if (listOpen) showList();
    if (!found.length) return;
    const pos = await cached("pos_" + box, 7, () => overpass(query("ids center")));
    if (id !== searchId) return;
    const from = me || [map.getCenter().lat, map.getCenter().lng], where = new Map(pos.map(e => [e.id, e.center]));
    for (const t of found) { const c = where.get(t.id); if (c) { t.center = [c.lat, c.lon]; t.away = dist(from, t.center); } }
    found.sort((a, b) => (a.away ?? 1e9) - (b.away ?? 1e9));
    if (listOpen) { const y = $("#panel").scrollTop; showList(); $("#panel").scrollTop = y; }
  } catch (e) {
    if (id !== searchId) return;
    toast(e.message, 5000);
    if (!found.length && listOpen) panel(el("h2", { textContent: "Ricerca non riuscita" }), el("p", { className: "mut", textContent: e.message }), el("div", { className: "chips" }, chip("Riprova", () => $("#tTrails").click(), "pri")));
  } finally { addRes(id, box); }
};
function showList() {
  setTab("tTrails"); listOpen = true; showDots(visible());
  if (!found.length) return panel(el("h2", { textContent: "Nessun sentiero qui" }), el("p", { className: "mut", textContent: "Sposta la mappa o allarga la zona e riprova." }));
  const list = visible(), pick = (id, label) => chip(label, () => { filter = id; showList(); }, "f " + id + (filter === id ? " pri" : ""));
  panel(el("h2", { textContent: list.length === 1 ? "1 sentiero in zona" : `${list.length} sentieri in zona` }),
    found.some(t => level(t.tags) !== "none") && el("div", { className: "chips" }, pick("all", "Tutti"), pick("easy", "Turistici"), pick("mid", "Escursionistici"), pick("hard", "Esperti")),
    ...list.map(t => trailItem(t, () => openTrail(t))));
}
async function openTrail(t) {
  if (t.segs) return select(t);
  const id = ++openId; listOpen = false; size = "half";
  panel(el("h2", { textContent: title(t) }), ...loading("Carico il percorso…"));
  try {
    const segs = await cached("geo_" + t.id, 30, async () => {
      const els = await overpass(`[out:json][timeout:25];relation(${t.id});out geom;`);
      const skip = /alternative|excursion|connection|approach|platform/;
      let ways = (els[0]?.members || []).filter(m => m.type === "way" && m.geometry && !skip.test(m.role));
      if (!ways.length) ways = await overpass(`[out:json][timeout:25];relation(${t.id})->.a;(.a;rel(r.a);)->.b;way(r.b);out geom;`);
      return stitch(ways.map(w => w.geometry.filter(Boolean).map(p => [p.lat, p.lon])));
    });
    if (id !== openId) return;
    if (!segs.length) throw new Error("Percorso senza geometria");
    t.segs = segs; select(t);
  } catch (e) { if (id === openId) { toast(e.message, 5000); if (found.length) showList(); else closePanel(); } }
}

/* ---------- scheda del percorso ---------- */
let current = null, following = false, wasOff = false, profileMarker = null;
const saved = () => load("saved", []);
function fit(pts, pad = padding()) {
  const b = new maplibregl.LngLatBounds();
  pts.forEach(p => b.extend(ll(p)));
  map.fitBounds(b, { padding: pad, maxZoom: 16, duration: 800 });
}
function select(t) {
  endNav(); stopFollow(); current = t; size = "half";
  setData("trail", t.segs); showDots([]); listOpen = false; $("#again").hidden = true;
  showTrail(); fit(t.segs.flat());
}
function walkTime(len, up) { return (len / 4000 + up / 400) * 3600; }
function markEnds(t) {
  endMarkers.forEach(m => m.remove());
  const main = t.segs[0], mark = (p, text, cls) => new maplibregl.Marker({ element: el("div", { className: "end " + cls, textContent: text }) }).setLngLat(ll(p)).addTo(map);
  endMarkers = [mark(main.at(-1), "B", "b"), mark(main[0], "A", "a")];
}
function showTrail() {
  markEnds(current);
  const t = current, isSaved = saved().some(s => s.id === t.id), len = lineLen(t.segs);
  const stats = el("div", { className: "stats" }, stat(km(len), "lunghezza"), stat(difficulty(t.tags) || "n.d.", "difficoltà"), stat("≈" + duration(walkTime(len, 0)), "a piedi"));
  const prof = el("div"), weather = el("div");
  panel(
    el("h2", { textContent: title(t) }),
    el("div", { className: "mut", textContent: [t.tags.ref && "Segnavia " + t.tags.ref, t.tags.from && t.tags.to && t.tags.from + " → " + t.tags.to].filter(Boolean).join(" · ") }),
    el("div", { id: "live", className: "mut" }),
    el("div", { className: "chips" },
      chip(following ? "Stop guida" : "▶ Segui", toggleFollow, following ? "stop" : "pri"),
      chip("Raggiungi la partenza", () => planRoute({ trail: t, label: "partenza di " + title(t) })),
      load("car", null) && chip("Torna all'auto", toCar),
      chip(isSaved ? "★ Salvato" : "☆ Salva", toggleSave),
      chip("Inverti", () => { invert(t); showTrail(); }),
      chip("Esporta GPX", () => download(title(t), t.segs)),
      chip("Chiudi", () => closeTrail())),
    t.segs.length > 1 && el("div", { className: "mut", textContent: `Attenzione: tracciato in ${t.segs.length} tratti separati.` }),
    stats, prof, weather
  );
  elevation(t, prof, stats, len);
  forecast(t, weather);
}
function invert(t) {
  t.segs = t.segs.map(s => s.slice().reverse()).reverse().sort((a, b) => lineLen([b]) - lineLen([a]));
  t.ele = t.meteo = null;
  if (t === current) { setData("trail", t.segs); markEnds(t); }
}
function closeTrail(back = true) {
  stopFollow(); current = null; setData("trail", []); profileMarker?.remove(); endMarkers.forEach(m => m.remove());
  if (!back) return;
  found.length ? showList() : closePanel();
}
function toggleSave() {
  const list = saved(), i = list.findIndex(s => s.id === current.id);
  if (i >= 0) list.splice(i, 1); else list.push({ id: current.id, tags: current.tags, segs: current.segs });
  if (store("saved", list)) { toast(i >= 0 ? "Rimosso dai salvati" : "Salvato sul telefono"); showTrail(); }
}
function climb(hs, step) {
  let ref = hs[0], up = 0, down = 0;
  for (const h of hs) if (Math.abs(h - ref) >= step) { h > ref ? up += h - ref : down += ref - h; ref = h; }
  return [Math.round(up), Math.round(down)];
}
function sample(line, total, n) {
  const pts = []; let done = 0, i = 1;
  for (let k = 0; k < n; k++) {
    const target = total * k / (n - 1);
    while (i < line.length - 1 && done + dist(line[i - 1], line[i]) < target) { done += dist(line[i - 1], line[i]); i++; }
    const l = dist(line[i - 1], line[i]), f = l ? Math.min(1, (target - done) / l) : 0;
    pts.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * f, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * f]);
  }
  return pts;
}
async function elevation(t, box, stats, len) {
  const main = t.segs[0], total = lineLen([main]);
  if (total < 200 || total / len < .9) return;
  try {
    const pts = sample(main, total, 100);
    if (!t.ele) {
      const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${pts.map(p => p[0].toFixed(5))}&longitude=${pts.map(p => p[1].toFixed(5))}`);
      if (!r.ok) return;
      t.ele = (await r.json()).elevation;
    }
    if (t !== current) return;
    const e = t.ele, min = Math.min(...e), max = Math.max(...e), [up, down] = climb(e, 8);
    const poly = e.map((h, k) => `${(k / (e.length - 1) * 300).toFixed(1)},${(84 - (h - min) / Math.max(1, max - min) * 76).toFixed(1)}`).join(" ");
    box.innerHTML = `<svg class="prof" viewBox="0 0 300 86" preserveAspectRatio="none"><polygon points="0,86 ${poly} 300,86" fill="#14a06a33"/><polyline points="${poly}" fill="none" stroke="#14a06a" stroke-width="2" vector-effect="non-scaling-stroke"/><line y1="0" y2="86" x1="-9" x2="-9" stroke="#888" vector-effect="non-scaling-stroke"/></svg>`;
    const info = el("div", { className: "mut", textContent: `Quota ${Math.round(min)}–${Math.round(max)} m · scorri sul grafico per vedere il punto` });
    box.append(info);
    stats.lastChild.firstChild.textContent = "≈" + duration(walkTime(len, up));
    stats.append(stat(up + " m", "salita"), stat(down + " m", "discesa"), stat(Math.round(max) + " m", "quota max"));
    const svg = box.querySelector("svg");
    svg.onpointerdown = svg.onpointermove = ev => {
      const r = svg.getBoundingClientRect(), f = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), k = Math.round(f * 99);
      const l = svg.querySelector("line"); l.setAttribute("x1", f * 300); l.setAttribute("x2", f * 300);
      info.textContent = `Al km ${(total * f / 1000).toFixed(1).replace(".", ",")}: quota ${Math.round(e[k])} m`;
      profileMarker ??= new maplibregl.Marker({ element: el("div", { className: "pin" }) });
      profileMarker.setLngLat(ll(pts[k])).addTo(map);
    };
  } catch (e) { console.warn(e); }
}
async function forecast(t, box) {
  const p = t.segs[0][0];
  try {
    if (!t.meteo) {
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p[0].toFixed(3)}&longitude=${p[1].toFixed(3)}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,sunset&timezone=auto&forecast_days=3`);
      if (!r.ok) return;
      t.meteo = (await r.json()).daily;
    }
    const d = t.meteo;
    box.replaceChildren(el("h2", { textContent: "Meteo alla partenza" }), ...d.time.map((day, i) => el("div", { className: "item" }, el("div", {},
      el("div", { textContent: i === 0 ? "Oggi" : new Date(day + "T12:00").toLocaleDateString("it", { weekday: "long" }) }),
      el("small", { textContent: `${Math.round(d.temperature_2m_min[i])}° / ${Math.round(d.temperature_2m_max[i])}° · pioggia ${d.precipitation_probability_max[i] ?? "–"}% · vento ${Math.round(d.wind_speed_10m_max[i])} km/h · tramonto ${d.sunset[i].slice(11)}` })))));
  } catch (e) { console.warn(e); }
}

/* ================= GPS ================= */
let watch = null, me = null, myAcc = 0, mySpeed = 0, myHeading = null, meMarker = null, centerNext = false, freeCamera = false;
const gpsWaiters = [];
function startGps() {
  if (watch !== null) return;
  if (!navigator.geolocation) return toast("GPS non disponibile");
  watch = navigator.geolocation.watchPosition(onPos, err => {
    if (err.code === 1) { toast("Permesso di posizione negato: attivalo nelle impostazioni del browser", 6000); navigator.geolocation.clearWatch(watch); watch = null; gpsWaiters.splice(0).forEach(w => w(null)); }
    else if (!me) toast("Segnale GPS debole…");
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
function position() {
  if (me) return Promise.resolve(me);
  return new Promise(res => {
    gpsWaiters.push(res); startGps();
    setTimeout(() => { const i = gpsWaiters.indexOf(res); if (i >= 0) { gpsWaiters.splice(i, 1); res(null); } }, 25000);
  });
}
function onPos({ coords: c, timestamp }) {
  me = [c.latitude, c.longitude]; myAcc = c.accuracy; mySpeed = c.speed || 0;
  myHeading = Number.isFinite(c.heading) && mySpeed > 1 ? c.heading : null;
  meMarker ??= new maplibregl.Marker({ element: el("div", { className: "me" }) }).setLngLat(ll(me)).addTo(map);
  meMarker.setLngLat(ll(me));
  gpsWaiters.splice(0).forEach(w => w(me));
  if (centerNext) { centerNext = false; map.easeTo({ center: ll(me), zoom: Math.max(map.getZoom(), 15) }); }
  if (navRoute?.active) navigate();
  if (following && current) guide();
  if (recording) addPoint(c, timestamp);
}
$("#bGps").onclick = () => {
  freeCamera = false; startGps();
  if (navRoute?.active) return navigate();
  if (me) map.easeTo({ center: ll(me), zoom: Math.max(map.getZoom(), 15) }); else { centerNext = true; toast("Cerco la tua posizione…"); }
};
for (const ev of ["dragstart", "rotatestart", "pitchstart"]) map.on(ev, e => { if (e.originalEvent) freeCamera = true; });

function guide() {
  if (!freeCamera) map.easeTo({ center: ll(me), zoom: Math.max(map.getZoom(), 16), ...(myHeading != null && { bearing: myHeading }), padding: padding(), duration: 700 });
  const d = distToTrail(me, current.segs), off = d > 50 && d > myAcc;
  const live = $("#live");
  if (live) live.textContent = `Distanza dal sentiero: ${km(d)} · GPS ±${Math.round(myAcc)} m`;
  $("#alert").hidden = !off;
  if (off) $("#alert").textContent = `Fuori sentiero: sei a ${km(d)} dal tracciato`;
  if (off && !wasOff) { navigator.vibrate?.([400, 200, 400]); speak("Attenzione, sei fuori sentiero"); }
  wasOff = off;
}
function toggleFollow() {
  if (following) stopFollow();
  else { following = true; freeCamera = false; size = "peek"; startGps(); keepAwake(); if (!me) toast("Aspetto il segnale GPS…"); }
  showTrail();
  if (following) { setSize("peek"); if (me) guide(); }
}
function stopFollow() { following = false; wasOff = false; $("#alert").hidden = true; releaseAwake(); }

/* ================= navigatore interno ================= */
let navRoute = null, destMarker = null, parkMarker = null, carMarker = null, lastSpoken = "";
function speak(text) {
  if (!settings.voice || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = "it-IT";
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}
const TURNS = { "left": "gira a sinistra", "right": "gira a destra", "slight left": "tieni leggermente la sinistra", "slight right": "tieni leggermente la destra", "sharp left": "gira tutto a sinistra", "sharp right": "gira tutto a destra", "straight": "prosegui dritto", "uturn": "fai inversione" };
function instruction(step) {
  const m = step.maneuver, name = step.name || step.ref || "", on = name ? ` in ${name}` : "", side = /left/.test(m.modifier) ? "sinistra" : "destra";
  let text = (TURNS[m.modifier] || "prosegui") + on;
  if (m.type === "arrive") text = "arrivo a destinazione";
  else if (m.type === "depart") text = "parti" + on;
  else if (/roundabout|rotary/.test(m.type)) text = m.type.startsWith("exit") ? "esci dalla rotonda" + on : "alla rotonda" + (m.exit ? `, prendi la ${m.exit}ª uscita` : "") + on;
  else if (m.type === "merge") text = "immettiti" + on;
  else if (m.type === "on ramp") text = "prendi lo svincolo" + on;
  else if (m.type === "off ramp") text = "prendi l'uscita" + on;
  else if (m.type === "fork") text = (m.modifier === "straight" ? "al bivio prosegui dritto" : `al bivio tieni la ${side}`) + on;
  const arrow = m.type === "arrive" ? "flag" : /roundabout|rotary/.test(m.type) ? "round" : m.modifier === "uturn" ? "uturn" : /left/.test(m.modifier) ? "left" : /right/.test(m.modifier) ? "right" : "up";
  return { text: text[0].toUpperCase() + text.slice(1), arrow };
}

/* il server pubblico chiede al massimo una richiesta al secondo */
let osrmNext = 0;
async function osrm(mode, service, pts, params) {
  const [server, profile] = ROUTERS[mode], wait = Math.max(0, osrmNext - Date.now());
  osrmNext = Date.now() + wait + 1000;
  if (wait) await new Promise(r => setTimeout(r, wait));
  const r = await fetch(`https://routing.openstreetmap.de/${server}/${service}/v1/${profile}/${pts.map(p => p[1].toFixed(6) + "," + p[0].toFixed(6)).join(";")}?${params}`, { signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  if (j.code !== "Ok") throw new Error("Nessun percorso trovato");
  return j;
}
async function fetchLeg(from, to, mode) {
  const route = (await osrm(mode, "route", [from, to], "overview=full&geometries=geojson&steps=true")).routes[0];
  const coords = route.geometry.coordinates.map(c => [c[1], c[0]]);
  const cum = [0]; for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + dist(coords[i - 1], coords[i]));
  let at = 0; const scale = cum.at(-1) / (route.distance || 1);
  const steps = route.legs[0].steps.map(s => { const o = { start: at * scale, ...instruction(s) }; at += s.distance; return o; });
  return { mode, coords, cum, steps, distance: route.distance, duration: route.duration };
}

/* Cerca dove lasciare l'auto: prova vari punti lungo il sentiero a piedi che porta a ogni estremo,
   poi confronta per ciascuno il tempo in auto più quello a piedi. */
async function parkingOptions(from, ends) {
  const spots = [...ends];
  for (const end of ends) {
    try {
      const walk = (await osrm("foot", "route", [from, end], "overview=full&geometries=geojson")).routes[0].geometry.coordinates.map(c => [c[1], c[0]]).reverse();
      const marks = [300, 700, 1200, 2000, 3000, 4500, 6500]; let done = 0;
      for (let i = 1; i < walk.length && marks.length; i++) {
        done += dist(walk[i - 1], walk[i]);
        if (done >= marks[0]) { if (dist(walk[i], from) > 200) spots.push(walk[i]); while (marks.length && done >= marks[0]) marks.shift(); }
      }
    } catch (e) { console.warn(e); }
  }
  const car = await osrm("car", "table", [from, ...spots], "sources=0&annotations=duration");
  const parks = spots.map((_, i) => ({ drive: car.durations[0][i + 1], at: [car.destinations[i + 1].location[1], car.destinations[i + 1].location[0]] })).filter(p => p.drive != null);
  if (!parks.length) throw new Error("Nessuna strada raggiungibile in auto");
  const n = parks.length;
  const foot = await osrm("foot", "table", [...parks.map(p => p.at), ...ends], `sources=${parks.map((_, i) => i).join(";")}&destinations=${ends.map((_, i) => n + i).join(";")}&annotations=duration`);
  const all = [];
  parks.forEach((p, i) => ends.forEach((end, k) => { const walk = foot.durations[i][k]; if (walk != null) all.push({ park: p.at, end, drive: p.drive, walk }); }));
  if (!all.length) throw new Error("Nessun collegamento a piedi trovato");
  const best = score => all.reduce((a, b) => score(b) < score(a) ? b : a);
  const advised = best(o => o.drive + 1.5 * o.walk), least = best(o => o.walk * 1000 + o.drive);
  const options = [{ ...advised, name: "Consigliato" }];
  if (dist(least.park, advised.park) > 150) options.push({ ...least, name: "Meno a piedi" });
  return options;
}

/* target: { trail, label } oppure { to, label } */
async function planRoute(target, mode = "car", choice = 0, options = null) {
  stopFollow();
  const id = ++openId; listOpen = false; size = "half"; $("#again").hidden = true;
  panel(el("h2", { textContent: "Calcolo il percorso" }), ...loading(mode === "car" ? "Cerco la strada e dove lasciare l'auto…" : "Cerco la strada…"));
  const fail = msg => { if (id !== openId) return; toast(msg, 5000); target.trail ? select(target.trail) : closePanel(); };
  const from = await position();
  if (id !== openId) return;
  if (!from) return fail("Posizione non disponibile: attiva il GPS");
  const t = target.trail, main = t?.segs[0];
  const ends = !t ? [target.to] : dist(main[0], main.at(-1)) < 150 ? [main[0]] : [main[0], main.at(-1)];
  const nearestEnd = () => ends.reduce((a, b) => dist(from, b) < dist(from, a) ? b : a);
  try {
    let legs, end, park = null;
    if (mode === "car") {
      try { options ??= await parkingOptions(from, ends); }
      catch (e) { console.warn(e); options = null; }
      if (id !== openId) return;
      const o = options?.[choice];
      end = o?.end ?? nearestEnd();
      legs = [await fetchLeg(from, o?.park ?? end, "car")];
      park = legs[0].coords.at(-1);
      if (dist(park, end) > 60) legs.push(await fetchLeg(park, end, "foot"));
    } else {
      end = nearestEnd();
      legs = [await fetchLeg(from, end, mode)];
      options = null;
    }
    if (id !== openId) return;
    /* l'estremo scelto diventa la partenza (A) */
    if (t && dist(end, t.segs[0][0]) > 1 && dist(end, t.segs[0].at(-1)) < 1) invert(t);
    navRoute = { target, mode, choice, options, legs, leg: 0, to: end, active: false };
    drawRoute(); showRoute(); fit([from, end, ...legs.flatMap(l => l.coords)]);
  } catch (e) { console.warn(e); fail(/fetch|abort|time/i.test(e.message) ? "Navigatore non raggiungibile, riprova" : e.message); }
}
function drawRoute() {
  const r = navRoute, rest = r.legs.slice(r.leg);
  setData("route", rest.filter(l => l.mode !== "foot").map(l => l.coords));
  setData("walk", rest.filter(l => l.mode === "foot").map(l => l.coords));
  destMarker?.remove(); destMarker = null; parkMarker?.remove(); parkMarker = null;
  if (!r.target.trail) destMarker = new maplibregl.Marker({ color: "#c5221f" }).setLngLat(ll(r.to)).addTo(map);
  if (r.legs.length > 1 && r.leg === 0) parkMarker = new maplibregl.Marker({ element: el("div", { className: "end car", textContent: "P" }) }).setLngLat(ll(r.legs[0].coords.at(-1))).addTo(map);
}
const WAY = { car: "In auto", foot: "A piedi", bike: "In bici" };
function showRoute() {
  const r = navRoute, gap = dist(r.legs.at(-1).coords.at(-1), r.to);
  const total = k => r.legs.reduce((s, l) => s + l[k], 0);
  const steps = r.legs.flatMap(l => [
    r.legs.length > 1 && el("h3", { textContent: `${WAY[l.mode]} · ${duration(l.duration)} · ${km(l.distance)}` }),
    ...l.steps.map((s, i) => el("div", { className: "item" }, icon(s.arrow), el("div", {}, el("div", { textContent: s.text }), el("small", { textContent: i ? "dopo " + km(s.start - l.steps[i - 1].start) : "" }))))
  ]);
  const again = (mode, choice, options) => () => planRoute(r.target, mode, choice, options);
  panel(
    el("h2", { textContent: `${duration(total("duration"))} · ${km(total("distance"))}` }),
    el("div", { className: "mut", textContent: "Verso: " + r.target.label }),
    r.legs.length > 1 && el("div", { className: "split", textContent: `In auto ${duration(r.legs[0].duration)}, poi a piedi ${duration(r.legs[1].duration)} (${km(r.legs[1].distance)})` }),
    r.legs.length > 1 && el("div", { className: "mut", textContent: "Il punto P è calcolato dalla mappa: controlla sul posto che si possa parcheggiare." }),
    gap > 80 && el("div", { className: "mut", textContent: `Gli ultimi ${km(gap)} non sono mappati.` }),
    el("div", { className: "chips" },
      chip("▶ Avvia", startNav, "pri"),
      ...(r.mode === "car" && r.options?.length > 1 ? r.options.map((o, i) => chip(o.name, again("car", i, r.options), i === r.choice ? "pri" : "")) : [chip("In auto", again("car", 0, null), r.mode === "car" ? "pri" : "")]),
      chip("Solo a piedi", again("foot", 0, null), r.mode === "foot" ? "pri" : ""),
      chip("In bici", again("bike", 0, null), r.mode === "bike" ? "pri" : ""),
      chip("Annulla", cancelRoute)),
    ...steps
  );
}
function startNav() {
  navRoute.active = true; navRoute.offCount = 0; navRoute.last = Date.now(); freeCamera = false; lastSpoken = "";
  $("#search").hidden = true; hideResults(); $("#nav").hidden = false; $(".fabs").style.marginTop = "34px";
  startGps(); keepAwake();
  speak("Navigazione avviata. " + navRoute.legs[navRoute.leg].steps[0].text);
  navPanel();
  if (me) navigate();
}
function navPanel() {
  const r = navRoute, toCar = r.legs.length > 1 && r.leg === 0;
  panel(el("h2", { id: "eta" }), el("div", { className: "mut", textContent: toCar ? "Verso il parcheggio, poi a piedi" : "Verso: " + r.target.label }),
    el("div", { className: "chips" }, chip("Termina", cancelRoute, "stop"), toCar && chip("Ho parcheggiato", parked)));
  setSize("peek");
}
/* memorizza l'auto e passa al tratto a piedi da dove sei */
async function parked() {
  const r = navRoute; if (!r || r.leg !== 0 || r.busy) return;
  if (me) setCar(me);
  r.leg = 1; lastSpoken = ""; drawRoute(); navPanel(); speak("Posizione dell'auto salvata. Prosegui a piedi");
  if (me && dist(me, r.legs[1].coords[0]) > 60) await reroute();
  if (navRoute === r && me) navigate();
}
function navigate() {
  const r = navRoute, leg = r.legs[r.leg], line = leg.coords, n = nearest(me, line);
  const along = leg.cum[n.i] + n.t * ((leg.cum[n.i + 1] ?? leg.cum[n.i]) - leg.cum[n.i]), left = leg.cum.at(-1) - along;
  if (dist(me, line.at(-1)) < (leg.mode === "car" ? 50 : 30)) {
    if (r.leg < r.legs.length - 1) return parked();
    return arrived();
  }
  r.offCount = n.d > Math.max(60, myAcc * 1.5) ? r.offCount + 1 : 0;
  if (r.offCount >= 3 && Date.now() - r.last > 15000 && !r.busy) reroute();
  const step = leg.steps.find(s => s.start > along + 10) || leg.steps.at(-1), d = Math.max(0, step.start - along);
  $("#navDist").textContent = km(d); $("#navText").textContent = step.text;
  $("#navArrow use").setAttribute("href", "#s-" + step.arrow);
  const key = step.start + (d < 45 ? "now" : d < 250 ? "soon" : "");
  if (key !== lastSpoken && d < 250) { lastSpoken = key; speak(d < 45 ? step.text : `Tra ${Math.round(d / 10) * 10} metri, ${step.text}`); }
  const eta = $("#eta"); if (eta) eta.textContent = `${duration(leg.duration * left / (leg.cum.at(-1) || 1))} · ${km(left)}`;
  if (!freeCamera) map.easeTo({ center: ll(me), zoom: leg.mode === "car" ? 16.3 : 17.2, pitch: 55, bearing: myHeading ?? bearing(line[n.i], line[Math.min(n.i + 1, line.length - 1)]), padding: { top: 260, bottom: 160, left: 0, right: 0 }, duration: 900 });
}
async function reroute() {
  const r = navRoute, i = r.leg; r.busy = true; r.last = Date.now(); toast("Ricalcolo il percorso…");
  try {
    const old = r.legs[i], next = await fetchLeg(me, old.coords.at(-1), old.mode);
    if (navRoute === r) { r.legs[i] = next; r.offCount = 0; lastSpoken = ""; drawRoute(); }
  } catch (e) { console.warn(e); }
  r.busy = false;
}
function endNav() {
  if (!navRoute) return;
  const was = navRoute.active;
  navRoute = null; setData("route", []); setData("walk", []); destMarker?.remove(); parkMarker?.remove();
  $("#nav").hidden = true; $("#search").hidden = false; $(".fabs").style.marginTop = "";
  if (was) map.easeTo({ pitch: is3d ? 62 : 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
  releaseAwake();
}
function cancelRoute() {
  const t = navRoute?.target.trail || current; openId++; endNav(); window.speechSynthesis?.cancel();
  if (t) select(t); else closePanel();
}
function arrived() {
  const t = navRoute.target.trail; endNav(); speak("Sei arrivato a destinazione");
  if (t) { select(t); toast("Sei alla partenza: premi Segui", 6000); } else { closePanel(); toast("Sei arrivato", 5000); }
}

/* ---------- la tua auto ---------- */
function setCar(p) {
  if (p) store("car", p); else try { localStorage.removeItem("car"); } catch {}
  carMarker?.remove();
  carMarker = p && new maplibregl.Marker({ element: el("div", { className: "end car", textContent: "🚗" }) }).setLngLat(ll(p)).addTo(map);
}
const toCar = () => planRoute({ to: load("car", null), label: "la tua auto" }, "foot");
setCar(load("car", null));
function voiceIcon() { $("#navVoice").style.opacity = settings.voice ? 1 : .4; }
$("#navVoice").onclick = () => { settings.voice = !settings.voice; store("settings", settings); voiceIcon(); if (!settings.voice) window.speechSynthesis?.cancel(); toast(settings.voice ? "Voce attiva" : "Voce disattivata"); };
voiceIcon();

/* ================= ricerca luoghi ================= */
let searchT, searchCtl;
function hideResults() { $("#results").hidden = true; }
async function search() {
  const q = $("#q").value.trim();
  searchCtl?.abort(); $("#clear").hidden = !q;
  if (q.length < 3) return hideResults();
  searchCtl = new AbortController();
  const c = map.getCenter();
  try {
    const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lat=${c.lat.toFixed(3)}&lon=${c.lng.toFixed(3)}`, { signal: searchCtl.signal });
    const places = (await r.json()).features.map(f => {
      const p = f.properties;
      return { name: p.name || [p.street, p.housenumber].filter(Boolean).join(" ") || q, where: [p.city !== p.name && p.city, p.county, p.country].filter(Boolean).join(", "), at: [f.geometry.coordinates[1], f.geometry.coordinates[0]] };
    });
    $("#results").replaceChildren(...(places.length ? places.map(p => el("button", { type: "button", className: "item", onclick: () => showPlace(p) },
      el("div", {}, el("div", { textContent: p.name }), el("small", { textContent: p.where })))) : [el("div", { className: "item mut", textContent: "Nessun risultato" })]));
    $("#results").hidden = false;
  } catch (e) { if (e.name !== "AbortError") toast("Ricerca non riuscita: controlla la connessione"); }
}
function showPlace(p) {
  listOpen = false; openId++; $("#again").hidden = true; hideResults(); $("#q").value = p.name; $("#q").blur(); endNav(); current && closeTrail(false); setTab(null); size = "half";
  destMarker?.remove(); destMarker = new maplibregl.Marker({ color: "#c5221f" }).setLngLat(ll(p.at)).addTo(map);
  panel(el("h2", { textContent: p.name }), el("div", { className: "mut", textContent: p.where }),
    el("div", { className: "chips" },
      chip("Indicazioni", () => planRoute({ to: p.at, label: p.name }), "pri"),
      chip("Sentieri qui vicino", () => { destMarker?.remove(); map.jumpTo({ center: ll(p.at), zoom: 13 }); $("#tTrails").click(); }),
      chip("Chiudi", () => { destMarker?.remove(); $("#q").value = ""; $("#clear").hidden = true; closePanel(); })));
  setSize("peek");
  map.easeTo({ center: ll(p.at), zoom: 14, padding: padding() });
}
$("#q").oninput = () => { clearTimeout(searchT); searchT = setTimeout(search, 400); };
$("#search").onsubmit = e => { e.preventDefault(); clearTimeout(searchT); search(); };
$("#clear").onclick = () => { $("#q").value = ""; $("#clear").hidden = true; hideResults(); };

/* ================= schermo acceso ================= */
let lock = null;
const busy = () => following || recording || navRoute?.active;
async function keepAwake() { try { if (!lock) { lock = await navigator.wakeLock?.request("screen"); lock?.addEventListener("release", () => lock = null); } } catch {} }
function releaseAwake() { if (!busy()) lock?.release(); }
document.addEventListener("visibilitychange", () => { if (!document.hidden && busy()) keepAwake(); });

/* ================= registrazione ================= */
let rec = load("rec", null), recording = false;
function addPoint(c, ts) {
  if (c.accuracy > 30) return;
  const p = [c.latitude, c.longitude, c.altitude, ts];
  let seg = rec.segs[rec.segs.length - 1];
  const last = seg[seg.length - 1];
  if (last) {
    const d = dist(last, p);
    if (d < 5) return;
    if (ts - last[3] > 120000 && d > 100) rec.segs.push(seg = []);
  }
  seg.push(p); store("rec", rec); drawRec();
}
function recValues() {
  const alts = rec.segs.flat().map(p => p[2]).filter(a => a != null);
  return [km(lineLen(rec.segs)), duration((Date.now() - rec.start) / 1000), alts.length ? climb(alts, 10)[0] + " m" : "n.d."];
}
function drawRec() {
  setData("rec", rec ? rec.segs : []);
  const b = document.querySelectorAll("#recStats b");
  if (rec && b.length) recValues().forEach((v, i) => b[i].textContent = v);
}
function showRec() {
  listOpen = false; openId++;
  setTab("tRec"); size = "half";
  const [len, time, up] = recValues();
  panel(
    el("h2", { textContent: recording ? "Registrazione in corso" : "Traccia in pausa" }),
    el("div", { id: "recStats", className: "stats" }, stat(len, "distanza"), stat(time, "tempo"), stat(up, "salita")),
    el("div", { className: "chips" },
      chip(recording ? "⏸ Pausa" : "▶ Riprendi", () => recording ? pauseRec() : resumeRec(), "pri"),
      chip("Salva", saveRec),
      chip("Esporta GPX", () => download("Traccia " + new Date(rec.start).toLocaleDateString("it"), rec.segs)),
      chip("Elimina", () => { if (confirm("Eliminare la traccia registrata?")) endRec(); }),
      backChip()),
    el("div", { className: "mut", textContent: "Tieni l'app aperta e lo schermo acceso, altrimenti il telefono ferma il GPS." })
  );
}
const backChip = () => current && chip("‹ Torna al sentiero", () => { size = "half"; showTrail(); });
function recButton() { $("#tRec").classList.toggle("rec", recording); $("#recLabel").textContent = recording ? "In corso" : rec ? "In pausa" : "Registra"; }
function resumeRec() { recording = true; if (rec.segs.at(-1).length) rec.segs.push([]); startGps(); keepAwake(); recButton(); showRec(); }
function pauseRec() { recording = false; releaseAwake(); recButton(); showRec(); }
function endRec() { recording = false; rec = null; try { localStorage.removeItem("rec"); } catch {} releaseAwake(); drawRec(); recButton(); closePanel(); }
function saveRec() {
  const segs = rec.segs.filter(s => s.length > 1).map(s => s.map(p => [p[0], p[1]]));
  if (!segs.length) return toast("Traccia ancora troppo corta");
  const name = prompt("Nome della traccia", "Escursione del " + new Date(rec.start).toLocaleDateString("it"));
  if (name === null) return;
  const list = saved(); list.push({ id: "rec" + rec.start, tags: { name: name || "Traccia" }, segs });
  if (store("saved", list)) { endRec(); toast("Traccia salvata"); }
}
$("#tRec").onclick = () => {
  if (navRoute?.active) {
    if (!rec) rec = { start: Date.now(), segs: [[]] };
    recording = !recording;
    if (recording) { if (rec.segs.at(-1).length) rec.segs.push([]); startGps(); }
    store("rec", rec); recButton(); return toast(recording ? "Registrazione avviata" : "Registrazione in pausa");
  }
  endNav();
  if (!rec) { rec = { start: Date.now(), segs: [[]] }; store("rec", rec); resumeRec(); } else showRec();
};
setInterval(() => recording && drawRec(), 10000);
if (rec) drawRec();
recButton();

/* ================= salvati e GPX ================= */
$("#tMine").onclick = () => {
  if (navRoute?.active) return toast("Prima termina la navigazione");
  endNav(); setTab("tMine"); size = "half"; listOpen = false; openId++;
  const list = saved();
  panel(el("h2", { textContent: "I tuoi percorsi" }),
    el("div", { className: "chips" }, chip("Importa GPX", () => $("#file").click(), "pri"), backChip(),
      load("car", null) && chip("Torna all'auto", toCar), load("car", null) && chip("Dimentica auto", () => { setCar(null); $("#tMine").click(); })),
    !list.length && el("p", { className: "mut", textContent: "Nessun percorso salvato." }),
    ...list.map(t => trailItem(t, () => select(t))));
};
$("#file").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const x = new DOMParser().parseFromString(await f.text(), "application/xml");
  const read = (parent, tag) => [...parent.getElementsByTagName(tag)].map(p => [parseFloat(p.getAttribute("lat")), parseFloat(p.getAttribute("lon"))]).filter(p => p.every(Number.isFinite));
  let segs = [...x.getElementsByTagName("trkseg")].map(s => read(s, "trkpt"));
  if (!segs.some(s => s.length > 1)) segs = [...x.getElementsByTagName("rte")].map(r => read(r, "rtept"));
  segs = segs.filter(s => s.length > 1).sort((a, b) => lineLen([b]) - lineLen([a]));
  e.target.value = "";
  if (!segs.length) return toast("Nessun percorso trovato nel file");
  const t = { id: "gpx" + Date.now(), tags: { name: f.name.replace(/\.gpx$/i, "") }, segs };
  const list = saved(); list.push(t); store("saved", list);
  select(t);
};
function download(name, segs) {
  const esc = s => s.replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Sentieri" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(name)}</name>` +
    segs.filter(s => s.length).map(s => "<trkseg>" + s.map(p => `<trkpt lat="${p[0]}" lon="${p[1]}">${p[2] != null ? `<ele>${p[2]}</ele>` : ""}${p[3] ? `<time>${new Date(p[3]).toISOString()}</time>` : ""}</trkpt>`).join("") + "</trkseg>").join("") + "</trk></gpx>";
  const a = el("a", { href: URL.createObjectURL(new Blob([gpx], { type: "application/gpx+xml" })), download: name.replace(/[^\p{L}\p{N} _-]/gu, "") + ".gpx" });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
