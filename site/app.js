/* Maharashtra dam storage viewer. Plain JS, no build step.
 * Reads data/dams_daily.csv, data/regions_daily.csv, data/dam_locations.csv and
 * data/regions.geojson (all produced in this repo) and renders a MapLibre map on
 * OpenFreeMap tiles plus a side panel focused on drought risk: dams that are
 * nearly empty, and dams far below their level on the same date last year. */

const REGIONS = ["Nagpur", "Amravati", "Chhatrapati Sambhajinagar", "Nashik", "Pune", "Kokan"];
const CRITICAL = 10;        // % full: "nearly empty"
const LOW = 25;             // % full: "low"
const BIG_DROP = 25;        // percentage points below last year that count as a big drop

// Change vs last year, in percentage points: red arm (below) | gray midpoint | blue arm (above).
const CHANGE_BREAKS = [-50, -25, -10, 10, 25, 50];
const CHANGE_COLORS = ["#9e1f20", "#dc3c3d", "#ee8a82", "#bdbdbd", "#84b9f3", "#2370cd", "#0e3d7e"];
const CHANGE_LABELS = ["50+ below", "25–50 below", "10–25 below", "within 10", "10–25 above", "25–50 above", "50+ above"];
// Storage level: two warning classes (status red/amber), then light-to-dark blue for how much water is left.
const LEVEL = [
  { max: CRITICAL, color: "#dc3c3d", label: "Critical", desc: `below ${CRITICAL}%` },
  { max: LOW, color: "#f2a600", label: "Low", desc: `${CRITICAL}–${LOW}%` },
  { max: 50, color: "#84b9f3", label: "", desc: `${LOW}–50%` },
  { max: 75, color: "#338ced", label: "", desc: "50–75%" },
  { max: Infinity, color: "#1757ac", label: "", desc: "75% or more" },
];

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmtDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const fmtPct = (v) => (v == null || isNaN(v) ? "–" : `${v.toFixed(1)}%`);
const fmtNum = (v) => v.toLocaleString("en-IN", { maximumFractionDigits: v < 10 ? 2 : 0 });
const fmtDelta = (d) => (Math.abs(d) < 0.05 ? "no change" : `${d < 0 ? "▼" : "▲"} ${Math.abs(d).toFixed(1)} pts`);
const changeColor = (d) => CHANGE_COLORS[CHANGE_BREAKS.filter((b) => d >= b).length];
const level = (p) => LEVEL.find((l) => p < l.max);

// ---------- data ----------

async function fetchData(name) {
  // On the deployed site data/ sits next to index.html; when serving the repo root it is ../data/.
  for (const base of ["data/", "../data/"]) {
    const r = await fetch(base + name);
    if (r.ok) return r;
  }
  throw new Error(`could not load ${name}`);
}

function parseCSV(text) {
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const state = { dates: [], idx: 0, cat: "all", mode: "change", list: "low", listAll: false, dam: null, sortKey: "delta", sortDir: 1 };
let byDate, byDam, regionsBy, locations, regionShapes, map, damIds;

async function load() {
  const [dams, regions, locs, shapes] = await Promise.all([
    fetchData("dams_daily.csv").then((r) => r.text()).then(parseCSV),
    fetchData("regions_daily.csv").then((r) => r.text()).then(parseCSV),
    fetchData("dam_locations.csv").then((r) => r.text()).then(parseCSV),
    fetchData("regions.geojson").then((r) => r.json()),
  ]);
  const num = ["dead_mcum", "live_design_mcum", "gross_design_mcum", "live_today_mcum", "gross_today_mcum", "pct_live", "pct_live_last_year"];
  for (const r of dams) { for (const k of num) r[k] = +r[k]; r.delta = r.pct_live - r.pct_live_last_year; }
  for (const r of regions) { for (const k of num) r[k] = +r[k]; r.dams = +r.dams; r.delta = r.pct_live - r.pct_live_last_year; }

  byDate = new Map(); byDam = new Map();
  for (const r of dams) {
    if (!byDate.has(r.date)) byDate.set(r.date, new Map());
    byDate.get(r.date).set(r.dam, r);
    if (!byDam.has(r.dam)) byDam.set(r.dam, []);
    byDam.get(r.dam).push(r);
  }
  regionsBy = new Map(regions.map((r) => [`${r.date}|${r.category}|${r.region}`, r]));
  locations = new Map(locs.filter((l) => l.lat && l.lon).map((l) => [l.dam, l]));
  damIds = new Map([...locations.keys()].map((d, i) => [d, i]));
  regionShapes = shapes;
  state.dates = [...byDate.keys()].sort();
  state.idx = state.dates.length - 1;

  const missing = locs.filter((l) => !l.lat).map((l) => l.dam);
  $("#missing-note").textContent = missing.length ? `Not yet on the map (no location found): ${missing.join(", ")}.` : "";
}

const curDate = () => state.dates[state.idx];
const today = () => [...byDate.get(curDate()).values()];
const regionRow = (region, date = curDate(), cat = state.cat) => regionsBy.get(`${date}|${cat}|${region}`);

function statewide(date = curDate(), cat = state.cat) {
  let live = 0, design = 0, ly = 0;
  for (const reg of REGIONS) {
    const r = regionRow(reg, date, cat);
    if (!r) return null;
    live += r.live_today_mcum; design += r.live_design_mcum; ly += r.pct_live_last_year * r.live_design_mcum / 100;
  }
  return { pct: 100 * live / design, ly: 100 * ly / design, live, design };
}

// ---------- map ----------

const RADIUS = ["interpolate", ["linear"], ["sqrt", ["get", "cap"]], 0, 3.5, 10, 6, 25, 11, 55, 22];

function colorExpr() {
  if (state.mode === "level") {
    return ["step", ["get", "pct"], LEVEL[0].color, ...LEVEL.slice(0, -1).flatMap((l, i) => [l.max, LEVEL[i + 1].color])];
  }
  return ["step", ["get", "delta"], CHANGE_COLORS[0], ...CHANGE_BREAKS.flatMap((b, i) => [b, CHANGE_COLORS[i + 1]])];
}

function damFeatures() {
  const t = byDate.get(curDate());
  const feats = [];
  for (const [dam, loc] of locations) {
    const r = t.get(dam);
    if (!r) continue;
    feats.push({
      type: "Feature", id: damIds.get(dam),
      geometry: { type: "Point", coordinates: [+loc.lon, +loc.lat] },
      properties: { dam, district: r.district, pct: r.pct_live, ly: r.pct_live_last_year, delta: r.delta,
                    cap: r.live_design_mcum, live: r.live_today_mcum, approx: loc.precision === "village" || loc.precision === "approx" },
    });
  }
  return { type: "FeatureCollection", features: feats };
}

function regionFeatures() {
  for (const f of regionShapes.features) {
    const r = regionRow(f.properties.region);
    f.properties.delta = r ? r.delta : 0;
  }
  return regionShapes;
}

function initMap() {
  map = new maplibregl.Map({
    container: "map",
    style: "https://tiles.openfreemap.org/styles/positron",
    bounds: [[72.6, 15.6], [80.9, 22.1]],
    fitBoundsOptions: { padding: { top: 20, bottom: 20, left: 20, right: 20 } },
    attributionControl: { compact: true, customAttribution: "Dam data: Maharashtra WRD · Locations: Wikidata, Overture Maps" },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");

  map.on("load", () => {
    const firstSymbol = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    map.addSource("regions", { type: "geojson", data: regionFeatures() });
    map.addSource("dams", { type: "geojson", data: damFeatures() });

    map.addLayer({
      id: "region-fill", type: "fill", source: "regions",
      paint: { "fill-color": ["step", ["get", "delta"], CHANGE_COLORS[0], ...CHANGE_BREAKS.flatMap((b, i) => [b, CHANGE_COLORS[i + 1]])], "fill-opacity": 0.13 },
    }, firstSymbol);
    map.addLayer({
      id: "region-line", type: "line", source: "regions",
      paint: { "line-color": "#7a7a7a", "line-width": 1, "line-opacity": 0.6 },
    }, firstSymbol);

    // Selection halo sits under the dots.
    map.addLayer({
      id: "dam-halo", type: "circle", source: "dams", filter: ["==", ["get", "dam"], ""],
      paint: { "circle-radius": ["+", RADIUS, 8], "circle-color": "#191919", "circle-opacity": 0.18 },
    });
    map.addLayer({
      id: "dams", type: "circle", source: "dams",
      layout: { "circle-sort-key": ["-", 0, ["get", "cap"]] },
      paint: {
        "circle-radius": RADIUS,
        "circle-color": colorExpr(),
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.5,
      },
    });
    // Dams below the critical level get a dark ring in every mode.
    map.addLayer({
      id: "dam-critical", type: "circle", source: "dams", filter: ["<", ["get", "pct"], CRITICAL],
      paint: { "circle-radius": ["+", RADIUS, 2], "circle-opacity": 0, "circle-stroke-color": "#191919", "circle-stroke-width": 2 },
    });

    const tip = $("#tooltip");
    map.on("mousemove", "dams", (e) => {
      map.getCanvas().style.cursor = "pointer";
      const p = e.features[0].properties;
      const lv = level(p.pct);
      tip.innerHTML = `<div class="t-name">${esc(p.dam)}</div>
        <div class="t-row">${lv.label ? `<span class="dot" style="background:${lv.color}"></span><b>${lv.label}</b> · ` : ""}${fmtPct(p.pct)} full</div>
        <div class="t-row"><span class="dot" style="background:${changeColor(p.delta)}"></span>${fmtDelta(p.delta)} vs last year (${fmtPct(p.ly)})</div>
        <div class="t-sub">${esc(p.district)} · ${fmtNum(p.live)} of ${fmtNum(p.cap)} Mcum</div>
        ${p.approx ? '<div class="t-sub">location approximate</div>' : ""}`;
      tip.hidden = false;
      tip.style.left = `${e.originalEvent.clientX + 12}px`;
      tip.style.top = `${e.originalEvent.clientY + 12}px`;
    });
    map.on("mouseleave", "dams", () => { map.getCanvas().style.cursor = ""; tip.hidden = true; });
    map.on("click", "dams", (e) => selectDam(e.features[0].properties.dam, false));
    applyMode();
    highlightOnMap();
  });
}

function refreshMap() {
  if (!map || !map.getSource("dams")) return;
  map.getSource("dams").setData(damFeatures());
  map.getSource("regions").setData(regionFeatures());
}

function applyMode() {
  renderLegend();
  if (!map || !map.getLayer("dams")) return;
  map.setPaintProperty("dams", "circle-color", colorExpr());
  map.setLayoutProperty("region-fill", "visibility", state.mode === "change" ? "visible" : "none");
}

function highlightOnMap() {
  if (map && map.getLayer("dam-halo")) map.setFilter("dam-halo", ["==", ["get", "dam"], state.dam || ""]);
}

function renderLegend() {
  const ring = `<div class="row"><span class="ring"></span>ringed: below ${CRITICAL}% full</div>`;
  const foot = `<div class="foot">Circles are major dams, sized by capacity.</div>`;
  if (state.mode === "level") {
    $("#legend").innerHTML = `<div class="title">Live storage, % of capacity</div>
      ${LEVEL.map((l) => `<div class="row"><span class="sw" style="background:${l.color}"></span>${l.label ? `<b>${l.label}</b>&nbsp;` : ""}${l.desc}</div>`).join("")}
      ${ring}${foot}`;
  } else {
    $("#legend").innerHTML = `<div class="title">Change from same date last year<br><span style="font-weight:400;color:var(--text-secondary)">percentage points of capacity</span></div>
      <div class="steps">${CHANGE_COLORS.map((c, i) => `<span style="background:${c}" title="${CHANGE_LABELS[i]}"></span>`).join("")}</div>
      <div class="ticks"><span>lower</span><span>same</span><span>higher</span></div>
      ${ring}<div class="foot">Regions shaded by their total change. Circles are major dams, sized by capacity.</div>`;
  }
}

// ---------- panel ----------

function renderHeader() {
  $("#date-label").textContent = fmtDate(curDate());
  const s = statewide();
  if (!s) return;
  $("#state-pct").textContent = `${s.pct.toFixed(1)}%`;
  const d = s.pct - s.ly;
  $("#state-delta").textContent = `${fmtDelta(d)} vs same date last year (${s.ly.toFixed(1)}%)`;
  const label = { all: "All", major: "Major", medium: "Medium", minor: "Minor" }[state.cat];
  $("#state-sub").textContent = `${label} dams · ${fmtNum(s.live)} of ${fmtNum(s.design)} Mcum live storage`;
}

function renderTiles() {
  const t = today();
  const low = t.filter((r) => r.pct_live < CRITICAL);
  const empty = low.filter((r) => r.pct_live === 0).length;
  const drop = t.filter((r) => r.delta <= -BIG_DROP);
  const worst = REGIONS.map((r) => regionRow(r, curDate(), "all")).filter(Boolean).sort((a, b) => a.delta - b.delta)[0];
  $("#tiles").innerHTML = `
    <button type="button" class="tile" data-list="low">
      <div class="n"><span class="dot" style="background:${LEVEL[0].color}"></span>${low.length}</div>
      <div class="l">major dams below ${CRITICAL}% full${empty ? `, ${empty} with no live storage` : ""}</div>
    </button>
    <button type="button" class="tile" data-list="drop">
      <div class="n"><span class="dot" style="background:${CHANGE_COLORS[1]}"></span>${drop.length}</div>
      <div class="l">major dams ${BIG_DROP}+ points below last year, of ${t.length}</div>
    </button>
    <div class="tile" style="cursor:default">
      <div class="n">${worst ? fmtPct(worst.pct_live) : "–"}</div>
      <div class="l">${worst ? `${esc(worst.region)} region, ${fmtDelta(worst.delta)} vs last year` : ""}</div>
    </div>`;
}

function renderRegions() {
  const el = $("#regions");
  el.innerHTML = "";
  for (const reg of REGIONS) {
    const r = regionRow(reg);
    if (!r) continue;
    el.insertAdjacentHTML("beforeend", `
      <div class="name" title="${esc(reg)}: ${r.dams} dams">${esc(reg)}</div>
      <div class="track" title="${esc(reg)}: ${fmtPct(r.pct_live)} today, ${fmtPct(r.pct_live_last_year)} same date last year">
        <div class="bar" style="width:${Math.min(r.pct_live, 100)}%"></div>
        <div class="tick" style="left:${Math.min(r.pct_live_last_year, 100)}%"></div>
      </div>
      <div class="val">${fmtPct(r.pct_live)}</div>
      <div class="dl">${fmtDelta(r.delta).replace(" pts", "")}</div>`);
  }
}

function renderWatch() {
  const t = today();
  let rows, note;
  if (state.list === "low") {
    rows = t.filter((r) => r.pct_live < CRITICAL).sort((a, b) => b.live_design_mcum - a.live_design_mcum);
    note = `Major dams under ${CRITICAL}% of capacity, largest first.`;
  } else {
    rows = t.filter((r) => r.delta <= -BIG_DROP).sort((a, b) => a.delta - b.delta || b.live_design_mcum - a.live_design_mcum);
    note = `Major dams ${BIG_DROP} or more percentage points below the same date last year.`;
  }
  $("#list-note").textContent = rows.length ? note : "None on this date.";
  for (const b of $("#list-tabs").querySelectorAll("button")) {
    b.setAttribute("aria-pressed", b.dataset.list === state.list);
    const n = b.dataset.list === "low" ? t.filter((r) => r.pct_live < CRITICAL).length : t.filter((r) => r.delta <= -BIG_DROP).length;
    b.textContent = `${b.dataset.list === "low" ? `Below ${CRITICAL}%` : "Far below last year"} (${n})`;
  }
  const shown = state.listAll ? rows : rows.slice(0, 10);
  $("#watch").innerHTML = shown.map((r) => {
    const lv = level(r.pct_live);
    return `<li data-dam="${esc(r.dam)}" class="${r.dam === state.dam ? "sel" : ""}">
      <span class="dot" style="background:${state.list === "low" ? lv.color : changeColor(r.delta)}"></span>
      <span class="nm">${esc(r.dam)}${locations.has(r.dam) ? "" : " *"}</span>
      <span class="ds">${esc(r.district)} · ${fmtNum(r.live_design_mcum)} Mcum capacity</span>
      <span class="fig"><b>${fmtPct(r.pct_live)}</b><span>${fmtDelta(r.delta)} (was ${fmtPct(r.pct_live_last_year)})</span></span>
    </li>`;
  }).join("");
  const more = $("#watch-more");
  more.hidden = rows.length <= 10;
  more.textContent = state.listAll ? "Show fewer" : `Show all ${rows.length}`;
}

function renderDam() {
  const title = $("#dam-title"), meta = $("#dam-meta"), chart = $("#dam-chart");
  if (!state.dam) {
    title.textContent = "Select a dam";
    meta.textContent = "Click a circle on the map or a dam in the lists below to see its year so far.";
    chart.innerHTML = "";
    return;
  }
  const r = byDate.get(curDate()).get(state.dam);
  title.textContent = state.dam;
  if (!r) { meta.textContent = "No reading on this date."; chart.innerHTML = ""; return; }
  const lv = level(r.pct_live);
  const stale = r.reading_date !== r.date ? ` · reading from ${fmtDate(r.reading_date)}` : "";
  meta.innerHTML = `<strong>${fmtPct(r.pct_live)}</strong> full
    ${lv.label ? `<span class="badge"><span class="dot" style="background:${lv.color}"></span>${lv.label}</span>` : ""}
    <br>${fmtDelta(r.delta)} vs same date last year (${fmtPct(r.pct_live_last_year)})
    <br>${esc(r.district)}, ${esc(r.region)} region · ${fmtNum(r.live_today_mcum)} of ${fmtNum(r.live_design_mcum)} Mcum${stale}
    ${locations.has(state.dam) ? "" : "<br>Not yet on the map."}`;
  lineChart(chart, byDam.get(state.dam));
}

function lineChart(el, rows) {
  const W = 380, H = 180, m = { t: 8, r: 66, b: 20, l: 32 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const t0 = Date.parse(rows[0].date), t1 = Date.parse(rows[rows.length - 1].date);
  const x = (d) => m.l + (t1 === t0 ? iw : (Date.parse(d) - t0) / (t1 - t0) * iw);
  const yMax = Math.max(100, ...rows.map((r) => Math.max(r.pct_live, r.pct_live_last_year)));
  const y = (v) => m.t + ih - v / yMax * ih;
  const path = (k) => rows.map((r, i) => `${i ? "L" : "M"}${x(r.date).toFixed(1)},${y(r[k]).toFixed(1)}`).join("");
  const grid = [0, 25, 50, 75, 100].map((v) =>
    `<g class="grid"><line x1="${m.l}" x2="${m.l + iw}" y1="${y(v)}" y2="${y(v)}"/></g>
     <g class="axis"><text x="${m.l - 4}" y="${y(v) + 3}" text-anchor="end">${v}%</text></g>`).join("");
  const months = [];
  const d = new Date(rows[0].date + "T00:00:00"); d.setDate(1); d.setMonth(d.getMonth() + 1);
  while (d.getTime() <= t1) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
    months.push(`<g class="axis"><text x="${x(iso)}" y="${H - 4}" text-anchor="middle">${d.toLocaleDateString("en-IN", { month: "short" })}</text></g>`);
    d.setMonth(d.getMonth() + 1);
  }
  const last = rows[rows.length - 1];
  let yA = y(last.pct_live) + 4, yB = y(last.pct_live_last_year) + 4;
  if (Math.abs(yA - yB) < 12) { const mid = (yA + yB) / 2, s = yA <= yB ? -6 : 6; yA = mid + s; yB = mid - s; }
  const cur = byDate.get(curDate()).get(state.dam);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Percent full over time for ${esc(state.dam)}, this year and last year">
    ${grid}${months.join("")}
    <line x1="${m.l}" x2="${m.l + iw}" y1="${y(CRITICAL)}" y2="${y(CRITICAL)}" stroke="var(--critical)" stroke-width="1" stroke-dasharray="4 3"/>
    <g class="axis"><text x="${m.l - 4}" y="${y(CRITICAL) + 3}" text-anchor="end">${CRITICAL}%</text></g>
    <path d="${path("pct_live_last_year")}" fill="none" stroke="var(--context)" stroke-width="2" stroke-linejoin="round"/>
    <path d="${path("pct_live")}" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round"/>
    <text class="lbl" x="${m.l + iw + 6}" y="${yA}" style="fill:var(--text-primary)">This year</text>
    <text class="lbl" x="${m.l + iw + 6}" y="${yB}">Last year</text>
    ${cur ? `<line x1="${x(cur.date)}" x2="${x(cur.date)}" y1="${m.t}" y2="${m.t + ih}" stroke="var(--text-secondary)" stroke-dasharray="2 3"/>` : ""}
    <line class="xh" y1="${m.t}" y2="${m.t + ih}" stroke="var(--text-primary)" stroke-width="1" visibility="hidden"/>
    <circle class="xh-a" r="4" fill="var(--series-1)" stroke="#fff" stroke-width="2" visibility="hidden"/>
    <circle class="xh-b" r="4" fill="var(--context)" stroke="#fff" stroke-width="2" visibility="hidden"/>
    <rect x="${m.l}" y="0" width="${iw}" height="${H}" fill="transparent"/>
  </svg>`;
  const svg = el.querySelector("svg"), tip = $("#tooltip");
  const show = (vis) => svg.querySelectorAll(".xh,.xh-a,.xh-b").forEach((n) => n.setAttribute("visibility", vis));
  svg.addEventListener("mousemove", (e) => {
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const sx = pt.matrixTransform(svg.getScreenCTM().inverse()).x;
    let best = rows[0];
    for (const r of rows) if (Math.abs(x(r.date) - sx) < Math.abs(x(best.date) - sx)) best = r;
    const bx = x(best.date);
    svg.querySelector(".xh").setAttribute("x1", bx); svg.querySelector(".xh").setAttribute("x2", bx);
    const a = svg.querySelector(".xh-a"), b = svg.querySelector(".xh-b");
    a.setAttribute("cx", bx); a.setAttribute("cy", y(best.pct_live));
    b.setAttribute("cx", bx); b.setAttribute("cy", y(best.pct_live_last_year));
    show("visible");
    tip.innerHTML = `<div class="t-name">${fmtDate(best.date)}</div>
      <div>This year ${fmtPct(best.pct_live)}</div><div class="t-sub">Last year ${fmtPct(best.pct_live_last_year)}</div>`;
    tip.hidden = false; tip.style.left = `${e.clientX + 12}px`; tip.style.top = `${e.clientY + 12}px`;
  });
  svg.addEventListener("mouseleave", () => { show("hidden"); tip.hidden = true; });
}

function renderTable() {
  const rows = today().map((r) => ({
    dam: r.dam, district: r.district, pct: r.pct_live, ly: r.pct_live_last_year, delta: r.delta, design: r.live_design_mcum,
  }));
  const k = state.sortKey, dir = state.sortDir;
  rows.sort((a, b) => (typeof a[k] === "string" ? a[k].localeCompare(b[k]) : a[k] - b[k]) * dir);
  $("#dam-table tbody").innerHTML = rows.map((r) => `
    <tr data-dam="${esc(r.dam)}" class="${r.dam === state.dam ? "sel" : ""}">
      <td>${esc(r.dam)}${locations.has(r.dam) ? "" : " *"}</td><td>${esc(r.district)}</td>
      <td class="num">${fmtPct(r.pct)}</td><td class="num">${fmtPct(r.ly)}</td>
      <td class="num">${r.delta > 0 ? "+" : ""}${r.delta.toFixed(1)}</td><td class="num">${fmtNum(r.design)}</td>
    </tr>`).join("");
}

function render() {
  renderHeader();
  renderTiles();
  renderRegions();
  renderDam();
  renderWatch();
  renderTable();
  refreshMap();
}

function selectDam(dam, fly = true) {
  state.dam = dam;
  renderDam();
  renderWatch();
  renderTable();
  highlightOnMap();
  const loc = locations.get(dam);
  if (fly && loc && map) map.easeTo({ center: [+loc.lon, +loc.lat], zoom: Math.max(map.getZoom(), 7) });
  if (fly) $("#dam-section").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ---------- controls ----------

function setPressed(group, attr, value) {
  for (const b of $(group).querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset[attr] === value);
}

function initControls() {
  const slider = $("#date");
  slider.max = state.dates.length - 1;
  slider.value = state.idx;
  slider.addEventListener("input", () => { state.idx = +slider.value; render(); });

  let timer = null;
  const stop = () => { clearInterval(timer); timer = null; $("#play").textContent = "▶"; };
  $("#play").addEventListener("click", () => {
    if (timer) return stop();
    if (state.idx >= state.dates.length - 1) state.idx = 0;
    $("#play").textContent = "❚❚";
    timer = setInterval(() => {
      state.idx++; slider.value = state.idx; render();
      if (state.idx >= state.dates.length - 1) stop();
    }, 120);
  });

  $("#mode").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    state.mode = b.dataset.mode;
    setPressed("#mode", "mode", state.mode);
    applyMode();
  });
  $("#category").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    state.cat = b.dataset.cat;
    setPressed("#category", "cat", state.cat);
    render();
  });
  const showList = (list) => { state.list = list; state.listAll = false; renderWatch(); };
  $("#list-tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) showList(b.dataset.list); });
  $("#tiles").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-list]");
    if (!b) return;
    showList(b.dataset.list);
    $("#list-tabs").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("#watch-more").addEventListener("click", () => { state.listAll = !state.listAll; renderWatch(); });
  $("#watch").addEventListener("click", (e) => { const li = e.target.closest("li"); if (li) selectDam(li.dataset.dam); });

  $("#dam-table thead").addEventListener("click", (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    state.sortDir = state.sortKey === k ? -state.sortDir : (k === "dam" || k === "district" || k === "delta" ? 1 : -1);
    state.sortKey = k;
    renderTable();
  });
  $("#dam-table tbody").addEventListener("click", (e) => { const tr = e.target.closest("tr"); if (tr) selectDam(tr.dataset.dam); });
}

load().then(() => {
  initControls();
  renderLegend();
  initMap();
  render();
}).catch((err) => {
  $("#panel").insertAdjacentHTML("afterbegin", `<p style="color:#dc3c3d">Failed to load data: ${esc(err.message)}</p>`);
  console.error(err);
});
