// Majors Mint website (by RevTech Dynamics LLC). Plain JavaScript, no trackers.
// Signed in with an HttpOnly cookie set by /api/login.
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const TROY_OZ_GRAMS = 31.1034768;
const HISTORY_KEY = "mm_history";
const HISTORY_MAX = 60;
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* full or blocked */ } },
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v; else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}
const SVG_NS = "http://www.w3.org/2000/svg";
function icon(name, extra = "") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", ("i " + extra).trim());
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), 2600);
}

// ---------- currency ----------
// Everything is worked out in US dollars. Settings can show money in another currency, converted at the
// European Central Bank rate from Frankfurter (one shared copy on the server, refreshed every 6 hours).
// Price charts stay in US dollars unless "Charts in my currency" is switched on.
const CURRENCIES = { USD: "US dollar", GBP: "British pound", JPY: "Japanese yen", PHP: "Philippine peso", MXN: "Mexican peso", CAD: "Canadian dollar" };
let fx = null; // { rates: { USD: 1, GBP: 0.77, ... }, rate_date, source }
let currency = CURRENCIES[store.get("mm_currency")] ? store.get("mm_currency") : "USD";
let chartsLocal = store.get("mm_charts_local") === "1";

function rateFor(code) { return code === "USD" ? 1 : fx?.rates?.[code] ?? null; }
// The currency money is actually shown in: the chosen one, or US dollars until rates have loaded.
function shownCurrency() { return rateFor(currency) ? currency : "USD"; }

function fmt(amount, code, opts = {}) {
  if (amount == null || !Number.isFinite(amount)) return "—";
  const small = Math.abs(amount) < 100 || opts.cents;
  return new Intl.NumberFormat(undefined, {
    style: "currency", currency: code,
    minimumFractionDigits: code === "JPY" ? 0 : small ? 2 : opts.whole ? 0 : 2,
    maximumFractionDigits: code === "JPY" ? 0 : opts.whole && !small ? 0 : 2,
  }).format(amount);
}
// US dollars, always.
function money(n) { return fmt(n, "USD"); }
// A US dollar amount shown in the chosen currency.
function moneyCur(usd) { const c = shownCurrency(); return fmt(usd == null ? null : usd * rateFor(c), c); }
// Chart money: US dollars unless the charts setting is on.
function chartCurrency() { return chartsLocal ? shownCurrency() : "USD"; }
function moneyChart(usd, opts) { const c = chartCurrency(); return fmt(usd == null ? null : usd * rateFor(c), c, opts); }
function convertedNote() {
  const c = shownCurrency();
  return c === "USD" ? "" : `Converted from US dollars at the ${fx.rate_date || "latest"} rate (1 US dollar = ${fmt(fx.rates[c], c, { cents: true })}).`;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    method: options.method || "GET",
    headers: options.body ? { "content-type": "application/json" } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: "same-origin",
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  return { ok: res.ok, status: res.status, data };
}

// ================= Signed in / out =================

let me = null;
let currentEntry = null; // the result shown on the Results screen
let plan = null; // { tier, limit, used, left, next_scan_at }

async function boot() {
  const { ok, data } = await api("/api/me");
  if (ok) { plan = data.plan; showApp(data.user); } else showAuth();
}

async function refreshPlan() {
  const { ok, data } = await api("/api/me");
  if (ok) { plan = data.plan; renderPlan(); }
}

// Free: 3 scans per 24 hours. Premium: 50. Shown on the Scan screen and in Settings.
function renderPlan() {
  if (!plan) return;
  const name = plan.tier === "premium" ? "Premium" : "Free";
  const line = $("#planLine");
  line.hidden = false;
  line.innerHTML = "";
  const nextAt = plan.next_scan_at ? new Date(plan.next_scan_at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }) : null;
  line.classList.toggle("out", plan.left === 0);
  line.append(el("span", { class: "chip blue" }, `${name} plan`));
  if (plan.left > 0) {
    line.append(el("span", {}, `${plan.left} of ${plan.limit} scans left in the last 24 hours.`));
  } else {
    line.append(el("span", {}, `You've used all ${plan.limit} scans for the last 24 hours.${nextAt ? ` Your next scan opens ${nextAt}.` : ""}` +
      (plan.tier === "premium" ? "" : " Premium accounts get 50 scans per 24 hours; ask the site owner.")));
  }
  $("#setPlanChip").textContent = name;
  $("#setPlan").textContent = `${plan.limit} scans per 24 hours. ${plan.used} used right now.` +
    (plan.tier === "premium" ? "" : " Premium gets 50 per 24 hours; the site owner switches it on.");
  updateGo();
}

function showAuth(message, kind) {
  me = null;
  document.body.classList.remove("shell");
  $("#appView").classList.add("hidden");
  $("#authView").classList.remove("hidden");
  setAuthMessage(message || "", kind);
}

function showApp(user) {
  me = user;
  document.body.classList.add("shell");
  $("#authView").classList.add("hidden");
  $("#appView").classList.remove("hidden");
  $("#whoEmail").textContent = user.email;
  $("#setEmail").textContent = user.email;
  $("#adminNav").classList.toggle("hidden", !user.is_admin);
  $("#adminRow").classList.toggle("hidden", !user.is_admin);
  route();
  loadSpot();
  loadFx();
  if (plan) renderPlan(); else refreshPlan();
  showDeleteButton();
}

function setAuthMessage(text, kind) {
  const m = $("#authMsg");
  m.textContent = text;
  m.className = "msg" + (kind ? " " + kind : "");
}

function selectTab(which) {
  const login = which === "login";
  $("#tabLogin").setAttribute("aria-selected", String(login));
  $("#tabRegister").setAttribute("aria-selected", String(!login));
  $("#loginForm").classList.toggle("hidden", !login);
  $("#registerForm").classList.toggle("hidden", login);
  setAuthMessage("");
}
$("#tabLogin").addEventListener("click", () => selectTab("login"));
$("#tabRegister").addEventListener("click", () => selectTab("register"));

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  setAuthMessage("Signing in…");
  const { ok, data } = await api("/api/login", {
    method: "POST",
    body: { email: $("#loginEmail").value, password: $("#loginPassword").value },
  });
  if (!ok) return setAuthMessage(data.message || "Could not sign in.", "error");
  $("#loginPassword").value = "";
  if (data.user.is_admin && new URLSearchParams(location.search).get("next") === "admin") {
    location.href = "/admin";
    return;
  }
  plan = null;
  showApp(data.user);
});

$("#registerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("#regPassword").value !== $("#regPassword2").value) {
    $("#regPassword2").value = "";
    $("#regPassword2").focus();
    return setAuthMessage("The two passwords don't match. Type the password again.", "error");
  }
  setAuthMessage("Creating account…");
  const { ok, data } = await api("/api/register", {
    method: "POST",
    body: { email: $("#regEmail").value, password: $("#regPassword").value },
  });
  if (!ok) return setAuthMessage(data.message || "Could not create the account.", "error");
  $("#regPassword").value = "";
  $("#regPassword2").value = "";
  selectTab("login");
  $("#loginEmail").value = $("#regEmail").value;
  setAuthMessage(data.message, "ok");
});

async function logout() {
  await api("/api/logout", { method: "POST" });
  clearPhotos();
  showAuth("You are signed out.", "ok");
}
$("#logoutSide").addEventListener("click", logout);
$("#logoutSet").addEventListener("click", logout);

// Signed out after 30 minutes with no activity. Check once a minute and when the tab comes back into view;
// the check is passive, so it does not count as activity.
async function checkSession() {
  if (!me || document.hidden) return;
  const { status } = await api("/api/me?passive=1");
  if (status === 401) timedOut();
}
function timedOut() {
  showAuth("You were signed out after 30 minutes without activity. Please sign in again.", "error");
}
document.addEventListener("visibilitychange", checkSession);
setInterval(checkSession, 60_000);

// ================= Screens =================

const navFor = { scan: "scan", analyzing: "scan", results: "scan", history: "history", prices: "prices", settings: "settings", about: "about" };
const routes = ["scan", "history", "prices", "settings", "about"];

function show(name) {
  for (const s of $$(".screen")) s.classList.toggle("active", s.id === "s-" + name);
  for (const n of $$(".nav[data-nav]")) {
    if (n.dataset.nav === navFor[name]) n.setAttribute("aria-current", "page"); else n.removeAttribute("aria-current");
  }
  $("#main").scrollTop = 0;
  if (name === "history") renderHistory();
  if (name === "prices") loadMarket();
}

function route() {
  const name = location.hash.slice(1);
  if (name === "results" && currentEntry) return show("results");
  show(routes.includes(name) ? name : "scan");
}
window.addEventListener("hashchange", () => { if (me) route(); });
for (const b of $$("[data-nav]")) b.addEventListener("click", () => { location.hash = b.dataset.nav; });

// ================= Large text =================

function setLarge(on) {
  document.documentElement.classList.toggle("large", on);
  $("#largeSw").setAttribute("aria-checked", on ? "true" : "false");
  store.set("mm_large", on ? "1" : "0");
}
$("#largeSw").addEventListener("click", () => setLarge($("#largeSw").getAttribute("aria-checked") !== "true"));
if (store.get("mm_large") === "1") setLarge(true);

// ================= Live prices =================

const spot = { silver: Number(store.get("mm_spot_silver")) || null, gold: Number(store.get("mm_spot_gold")) || null };
let spotInfo = null;

function setSpot(metal, value, fromInput) {
  spot[metal] = value > 0 ? value : null;
  if (spot[metal]) store.set("mm_spot_" + metal, String(spot[metal]));
  const input = $("#spot" + (metal === "gold" ? "Gold" : "Silver"));
  if (!fromInput) input.value = spot[metal] ? spot[metal].toFixed(2) : "";
  $("#topSpot").textContent = spot.silver ? `Silver ${moneyCur(spot.silver)}/oz` : "Silver price";
  if (currentEntry && $("#s-results").classList.contains("active")) renderResult(currentEntry, { keepScroll: true });
}
$("#currency").value = currency;
$("#currency").addEventListener("change", () => {
  currency = $("#currency").value;
  store.set("mm_currency", currency);
  if (currency !== "USD" && !fx) loadFx(); else refreshMoney();
});
function setChartsLocal(on, redraw = true) {
  chartsLocal = on;
  $("#chartsSw").setAttribute("aria-checked", on ? "true" : "false");
  store.set("mm_charts_local", on ? "1" : "0");
  if (redraw) renderMarket();
}
$("#chartsSw").addEventListener("click", () => setChartsLocal(!chartsLocal));
setChartsLocal(chartsLocal, false);

for (const metal of ["silver", "gold"]) {
  const input = $("#spot" + (metal === "gold" ? "Gold" : "Silver"));
  input.addEventListener("input", () => setSpot(metal, Number(input.value), true));
}
setSpot("silver", spot.silver);
setSpot("gold", spot.gold);

function renderQuotes() {
  if (!spotInfo) return;
  $("#qGold").textContent = moneyCur(spotInfo.gold_usd_oz);
  $("#qSilver").textContent = moneyCur(spotInfo.silver_usd_oz);
  $("#qNote").textContent = convertedNote();
}

async function loadFx() {
  const { ok, data } = await api("/api/fx");
  if (!ok) { fx = null; return; }
  fx = data;
  refreshMoney();
}

// Re-draw everything that shows money after the currency or rates change.
function refreshMoney() {
  setSpot("silver", spot.silver);
  renderQuotes();
  if (currentEntry && $("#s-results").classList.contains("active")) renderResult(currentEntry, { keepScroll: true });
  if ($("#s-history").classList.contains("active")) renderHistory();
  renderMarket();
}

async function loadSpot() {
  const { ok, data } = await api("/api/spot");
  if (!ok) {
    $("#spotNote").textContent = "Live prices are unavailable right now. You can type prices in Settings.";
    return;
  }
  spotInfo = data;
  setSpot("silver", data.silver_usd_oz);
  setSpot("gold", data.gold_usd_oz);
  $("#spotNote").textContent = `Live spot prices from ${data.source}, updated ${new Date(data.updated_at).toLocaleString()}.`;
  renderQuotes();
}

// ================= Scan =================

const photos = { front: null, back: null }; // { dataUrl, base64 }

for (const slot of $$(".slot")) {
  const side = slot.dataset.side;
  const zone = $("[data-zone]", slot);
  const file = $("[data-file]", slot);
  const cam = $("[data-cam]", slot);
  for (const b of $$("[data-choose]", slot)) b.addEventListener("click", () => file.click());
  for (const b of $$("[data-camera]", slot)) b.addEventListener("click", () => cam.click());
  for (const input of [file, cam]) {
    input.addEventListener("change", () => { if (input.files[0]) usePhoto(side, input.files[0]); input.value = ""; });
  }
  $("[data-remove]", slot).addEventListener("click", () => setPhoto(side, null));
  $("[data-adjust]", slot).addEventListener("click", async () => {
    const p = photos[side];
    if (!p) return;
    const cropped = await cropPhoto(p.source, p.crop);
    if (cropped) setPhoto(side, { ...cropped, source: p.source });
  });
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    const f = e.dataTransfer.files[0];
    if (f) usePhoto(side, f);
  });
}

// Load the photo at full resolution (up to 4096 px on the long edge, to keep phones from running out of memory),
// let the person frame and straighten the coin, then send the crop at up to 1500 px.
const MAX_SOURCE_EDGE = 4096;
const MAX_OUTPUT_EDGE = 1500;

async function loadPhoto(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const longEdge = Math.max(bitmap.width, bitmap.height);
    if (longEdge > MAX_SOURCE_EDGE) {
      const k = MAX_SOURCE_EDGE / longEdge;
      const smaller = await createImageBitmap(bitmap, { resizeWidth: Math.round(bitmap.width * k), resizeHeight: Math.round(bitmap.height * k), resizeQuality: "high" });
      bitmap.close?.();
      bitmap = smaller;
    }
  } catch {
    throw new Error("This browser can't open that photo. If it is a HEIC photo from an iPhone, try Safari, or save it as JPEG.");
  }
  // A smaller copy for showing in the crop window (the export always uses the full-resolution bitmap).
  const k = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const preview = document.createElement("canvas");
  preview.width = Math.round(bitmap.width * k);
  preview.height = Math.round(bitmap.height * k);
  preview.getContext("2d").drawImage(bitmap, 0, 0, preview.width, preview.height);
  return { bitmap, width: bitmap.width, height: bitmap.height, previewUrl: preview.toDataURL("image/jpeg", 0.85) };
}

// view = { V, tx, ty, s, rot }: how the photo sits under the square crop window (rot in degrees).
// The same transform drawn onto a canvas gives exactly what the window shows.
function applyTransform(ctx, src, view) {
  ctx.translate(view.tx, view.ty);
  ctx.scale(view.s, view.s);
  ctx.translate(src.width / 2, src.height / 2);
  ctx.rotate((view.rot * Math.PI) / 180);
  ctx.translate(-src.width / 2, -src.height / 2);
}

function exportCrop(src, view) {
  const out = Math.max(200, Math.min(MAX_OUTPUT_EDGE, Math.round(view.V / view.s)));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = out;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, out, out);
  ctx.imageSmoothingQuality = "high";
  ctx.scale(out / view.V, out / view.V);
  applyTransform(ctx, src, view);
  ctx.drawImage(src.bitmap, 0, 0);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
  // Remember the framing relative to the window size, so "Adjust crop" reopens it the same way.
  const crop = { tx: view.tx / view.V, ty: view.ty / view.V, s: view.s / view.V, rot: view.rot };
  return { dataUrl, base64: dataUrl.split(",")[1], crop };
}

async function usePhoto(side, file) {
  hideScanError();
  $("#goNote").textContent = "Preparing photo…";
  let source;
  try {
    source = await loadPhoto(file);
  } catch (err) {
    showScanError(err.message);
    updateGo();
    return;
  }
  const cropped = await cropPhoto(source);
  if (cropped) setPhoto(side, { ...cropped, source });
  else updateGo();
}

// Find the coin's rim in a small grayscale copy of the photo (a circle Hough transform on edge directions).
// gray: Float32Array of w*h brightness values. Returns { x, y, r } as fractions of the image width/height
// (r as a fraction of the width), or null when no clear circle is found.
function findCoinCircle(gray, w, h) {
  // Light 3x3 blur, then Sobel edges.
  const b = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let t = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) t += gray[(y + j) * w + x + i];
    b[y * w + x] = t / 9;
  }
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const p = y * w + x;
    const sx = b[p - w + 1] + 2 * b[p + 1] + b[p + w + 1] - b[p - w - 1] - 2 * b[p - 1] - b[p + w - 1];
    const sy = b[p + w - 1] + 2 * b[p + w] + b[p + w + 1] - b[p - w - 1] - 2 * b[p - w] - b[p - w + 1];
    gx[p] = sx; gy[p] = sy; mag[p] = Math.hypot(sx, sy);
  }
  // Keep the strongest 10% of edges.
  const sorted = Float32Array.from(mag).sort();
  const thresh = Math.max(sorted[Math.floor(sorted.length * 0.9)], 1e-3);
  const edges = [];
  for (let p = 0; p < w * h; p++) if (mag[p] >= thresh) edges.push(p);
  if (edges.length < 20) return null;

  // Each edge point votes for centres along its gradient line, both directions.
  const minSide = Math.min(w, h);
  const rMin = Math.max(4, Math.round(minSide * 0.1)), rMax = Math.round(minSide * 0.55);
  const acc = new Float32Array(w * h);
  for (const p of edges) {
    const x = p % w, y = (p - x) / w, nx = gx[p] / mag[p], ny = gy[p] / mag[p];
    for (let r = rMin; r <= rMax; r++) for (const sgn of [1, -1]) {
      const cx = Math.round(x + sgn * nx * r), cy = Math.round(y + sgn * ny * r);
      if (cx >= 0 && cy >= 0 && cx < w && cy < h) acc[cy * w + cx] += 1;
    }
  }
  let best = -1, bx = 0, by = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let t = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) t += acc[(y + j) * w + x + i];
    if (t > best) { best = t; bx = x; by = y; }
  }

  // Radius: the share of each circle's circumference that has an edge pointing at the centre.
  const hist = new Float32Array(rMax + 2);
  for (const p of edges) {
    const x = p % w, y = (p - x) / w, dx = x - bx, dy = y - by, d = Math.hypot(dx, dy);
    if (d < rMin - 1 || d > rMax + 1) continue;
    if (Math.abs((gx[p] * dx + gy[p] * dy) / (mag[p] * d)) < 0.8) continue;
    hist[Math.min(rMax + 1, Math.round(d))] += 1;
  }
  const support = (r) => (hist[r - 1] + hist[r] + hist[r + 1]) / (2 * Math.PI * r);
  let top = 0;
  for (let r = rMin; r <= rMax; r++) top = Math.max(top, support(r));
  if (top < 0.35) return null;
  // The rim is the outermost strong circle (designs inside the coin can make smaller ones).
  let radius = rMin;
  for (let r = rMin; r <= rMax; r++) if (support(r) >= top * 0.8) radius = r;
  return { x: (bx + 0.5) / w, y: (by + 0.5) / h, r: radius / w };
}

// Find the coin once per photo, on a small grayscale copy. Cached on the photo so "Adjust crop" reuses it.
function coinCircle(src) {
  if (src.coin !== undefined) return src.coin;
  src.coin = null;
  try {
    const k = 240 / Math.max(src.width, src.height);
    const w = Math.max(16, Math.round(src.width * k)), h = Math.max(16, Math.round(src.height * k));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(src.bitmap, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    src.coin = findCoinCircle(gray, w, h);
  } catch { /* leave it unknown: the guide just stays blue */ }
  return src.coin;
}

// True when the found coin is centred in the dotted circle and fills it without spilling over the line.
// The guide circle is inset 6% from each side of the window (see .cropguide in style.css).
function coinLinedUp(coin, src, view) {
  if (!coin) return false;
  const W = src.width, H = src.height, a = (view.rot * Math.PI) / 180;
  const px = coin.x * W - W / 2, py = coin.y * H - H / 2;
  const sx = view.tx + view.s * (W / 2 + px * Math.cos(a) - py * Math.sin(a));
  const sy = view.ty + view.s * (H / 2 + px * Math.sin(a) + py * Math.cos(a));
  const guide = view.V * 0.44, r = coin.r * W * view.s;
  return Math.hypot(sx - view.V / 2, sy - view.V / 2) <= guide * 0.06 && r >= guide * 0.85 && r <= guide * 1.04;
}

// ---------- crop dialog ----------
// The photo moves under a fixed square: drag to move; zoom with the slider, mouse wheel or two fingers;
// turn it with the 90-degree buttons and the straighten slider.
function cropPhoto(src, start) {
  return new Promise((resolve) => {
    const view = $("#cropView"), img = $("#cropImg"), zoom = $("#cropZoom"), straighten = $("#cropStraighten");
    const guide = $("#cropView .cropguide");
    let coin, open = true;
    $("#cropper").classList.remove("hidden");
    img.src = src.previewUrl;
    img.style.width = src.width + "px";
    img.style.height = src.height + "px";
    const W = src.width, H = src.height;
    let V = view.clientWidth;
    let s, tx, ty, rot = 0;
    // Smallest scale at which the turned photo still covers the square: the square, turned into the photo's
    // frame, needs a box V * (|cos| + |sin|) wide and high.
    const turn = () => { const r = (rot * Math.PI) / 180; return { c: Math.abs(Math.cos(r)), sn: Math.abs(Math.sin(r)) }; };
    const cover = () => { const { c, sn } = turn(); return (V * (c + sn)) / Math.min(W, H); };
    const center = () => { tx = V / 2 - (W / 2) * s; ty = V / 2 - (H / 2) * s; };
    const draw = () => {
      s = Math.max(cover(), Math.min(cover() * 8, s));
      // Keep the turned photo's bounding box over the whole window (no dragging it off-screen).
      const { c, sn } = turn();
      const bw = ((W * c + H * sn) / 2) * s, bh = ((W * sn + H * c) / 2) * s;
      const cx = tx + (W / 2) * s, cy = ty + (H / 2) * s;
      const ncx = Math.min(bw, Math.max(V - bw, cx)), ncy = Math.min(bh, Math.max(V - bh, cy));
      tx += ncx - cx; ty += ncy - cy;
      img.style.transform = `translate(${tx}px, ${ty}px) scale(${s}) translate(${W / 2}px, ${H / 2}px) rotate(${rot}deg) translate(${-W / 2}px, ${-H / 2}px)`;
      zoom.value = String(s / cover());
      straighten.value = String(rot - Math.round(rot / 90) * 90);
      guide.classList.toggle("ok", coinLinedUp(coin, src, { V, tx, ty, s, rot }));
    };
    const zoomAt = (newS, px, py) => { // keep the point (px, py) of the window fixed while zooming
      const qx = (px - tx) / s, qy = (py - ty) / s;
      s = newS; tx = px - qx * s; ty = py - qy * s;
      draw();
    };
    const setRot = (deg) => { // turn around the middle of the window
      const midX = (V / 2 - tx) / s, midY = (V / 2 - ty) / s;
      rot = deg;
      s = Math.max(s, cover());
      tx = V / 2 - midX * s; ty = V / 2 - midY * s;
      draw();
    };

    if (start) { s = start.s * V; tx = start.tx * V; ty = start.ty * V; rot = start.rot || 0; }
    else { s = cover(); center(); }
    draw();
    // Look for the coin after the dialog has painted, then recheck the guide.
    setTimeout(() => { if (open) { coin = coinCircle(src); draw(); } }, 30);

    const pointers = new Map();
    let pinch = null;
    const onDown = (e) => {
      view.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      view.classList.add("dragging");
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s }; }
    };
    const onMove = (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, cur);
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()];
        const rect = view.getBoundingClientRect();
        zoomAt(pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d), (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top);
      } else if (pointers.size === 1) {
        tx += cur.x - prev.x; ty += cur.y - prev.y; draw();
      }
    };
    const onUp = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; if (!pointers.size) view.classList.remove("dragging"); };
    const onWheel = (e) => { e.preventDefault(); const r = view.getBoundingClientRect(); zoomAt(s * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); };
    const onSlider = () => zoomAt(cover() * Number(zoom.value), V / 2, V / 2);
    const onStraighten = () => { const quarter = Math.round(rot / 90) * 90; setRot(quarter + Number(straighten.value)); };
    const onLeft = () => setRot(rot - 90);
    const onRight = () => setRot(rot + 90);
    const onResize = () => { const k = view.clientWidth / V; V = view.clientWidth; s *= k; tx *= k; ty *= k; draw(); };
    const onKey = (e) => { if (e.key === "Escape") finish(null); };

    const finish = (result) => {
      view.removeEventListener("pointerdown", onDown);
      view.removeEventListener("pointermove", onMove);
      view.removeEventListener("pointerup", onUp);
      view.removeEventListener("pointercancel", onUp);
      view.removeEventListener("wheel", onWheel);
      zoom.removeEventListener("input", onSlider);
      straighten.removeEventListener("input", onStraighten);
      $("#cropLeft").removeEventListener("click", onLeft);
      $("#cropRight").removeEventListener("click", onRight);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("keydown", onKey);
      $("#cropOk").onclick = $("#cropCancel").onclick = null;
      $("#cropper").classList.add("hidden");
      open = false;
      guide.classList.remove("ok");
      img.removeAttribute("src");
      resolve(result);
    };
    view.addEventListener("pointerdown", onDown);
    view.addEventListener("pointermove", onMove);
    view.addEventListener("pointerup", onUp);
    view.addEventListener("pointercancel", onUp);
    view.addEventListener("wheel", onWheel, { passive: false });
    zoom.addEventListener("input", onSlider);
    straighten.addEventListener("input", onStraighten);
    $("#cropLeft").addEventListener("click", onLeft);
    $("#cropRight").addEventListener("click", onRight);
    window.addEventListener("resize", onResize);
    document.addEventListener("keydown", onKey);
    $("#cropOk").onclick = () => finish(exportCrop(src, { V, tx, ty, s, rot }));
    $("#cropCancel").onclick = () => finish(null);
    $("#cropOk").focus();
  });
}

function setPhoto(side, photo) {
  photos[side] = photo;
  const slot = $(`.slot[data-side="${side}"]`);
  const stage = $("[data-stage]", slot);
  stage.innerHTML = "";
  if (photo) stage.append(el("img", { src: photo.dataUrl, alt: (side === "front" ? "Front" : "Back") + " of the coin" }));
  slot.classList.toggle("filled", !!photo);
  updateGo();
}

function clearPhotos() { setPhoto("front", null); setPhoto("back", null); hideScanError(); }

function updateGo() {
  const ready = photos.front && photos.back;
  const outOfScans = plan && plan.left === 0;
  $("#identify").disabled = !ready || outOfScans;
  $("#goNote").textContent = outOfScans ? "No scans left right now." : ready ? "Ready. About 15 seconds." : "Add both photos to continue.";
}

function showScanError(text) { $("#scanErrorText").textContent = text; $("#scanError").classList.remove("hidden"); }
function hideScanError() { $("#scanError").classList.add("hidden"); }

$("#identify").addEventListener("click", async () => {
  if (!photos.front || !photos.back) return;
  hideScanError();
  const thumbs = $("#anThumbs");
  thumbs.innerHTML = "";
  for (const side of ["front", "back"]) thumbs.append(el("div", { class: "thumb" }, el("img", { src: photos[side].dataUrl, alt: "" })));
  show("analyzing");

  const { ok, status, data } = await api("/api/analyze", {
    method: "POST",
    body: {
      front: { media_type: "image/jpeg", data: photos.front.base64 },
      back: { media_type: "image/jpeg", data: photos.back.base64 },
    },
  });
  if (status === 401) return timedOut();
  if (data.plan) { plan = data.plan; renderPlan(); }
  if (!ok || !data.analysis) {
    show("scan");
    if (!data.plan) refreshPlan();
    return showScanError(errorText(data));
  }
  const [thumbFront, thumbBack] = await Promise.all([thumbnail(photos.front.dataUrl), thumbnail(photos.back.dataUrl)]);
  const entry = {
    id: Date.now().toString(36),
    at: new Date().toISOString(),
    analysis: data.analysis,
    thumbFront,
    thumbBack,
    scansToday: data.scans_today,
    limit: data.daily_scan_limit,
  };
  saveHistory(entry);
  clearPhotos();
  renderResult(entry, { justScanned: true });
  location.hash = "results";
  show("results");
  if (entry.analysis.identified && (entry.analysis.year == null || entry.analysis.mint_mark == null)) openRefiner(entry);
});

function errorText(data) {
  switch (data.error) {
    case "plan_limit_reached": return `You've used all ${data.plan?.limit ?? ""} scans for the last 24 hours.` +
      (data.plan?.next_scan_at ? ` Your next scan opens ${new Date(data.plan.next_scan_at).toLocaleString()}.` : "");
    case "daily_limit_reached": return `Today's limit of ${data.daily_scan_limit} scans is used up. It resets at 7 pm Eastern (8 pm in summer).`;
    case "photo_too_large":
    case "photos_too_large": return "Those photos are too large. Try smaller ones.";
    case "busy_try_again": return "The coin reader is busy. Please try again in a minute.";
    case "declined": return "The coin reader declined to analyze these photos. Try different photos.";
    case "incomplete_result": return "The answer came back incomplete. Please try again.";
    default: return "Something went wrong reading the coin. Please try again.";
  }
}

// ================= Results =================


function coinTitle(a) {
  if (!a.identified) return "Couldn't identify this coin";
  const date = [a.year, a.mint_mark && a.mint_mark !== "none" ? a.mint_mark : null].filter(Boolean).join("-");
  return [date, a.series || a.denomination].filter(Boolean).join(" ") || "Unidentified coin";
}

function preciousMetal(comp) {
  const metal = (comp?.metal || "").toLowerCase();
  return metal.includes("gold") ? "gold" : metal.includes("silver") ? "silver" : null;
}

function melt(comp) {
  const metal = preciousMetal(comp);
  if (!metal || comp.weight_g == null || comp.fineness == null) return { metal, ounces: null, value: null };
  const ounces = (comp.weight_g * comp.fineness) / TROY_OZ_GRAMS;
  return { metal, ounces, value: spot[metal] ? ounces * spot[metal] : null };
}

function confidenceWord(c) { return c >= 0.85 ? "High" : c >= 0.6 ? "Medium" : "Low"; }

function renderResult(entry, opts = {}) {
  currentEntry = entry;
  const a = entry.analysis;
  const box = $("#resultBody");
  const scroll = $("#main").scrollTop;
  box.innerHTML = "";

  const m = melt(a.composition);
  const conf = Math.round((a.confidence || 0) * 100);
  const mint = a.mint_mark == null ? "Can't tell" : a.mint_mark === "none" ? "None" : a.mint_mark;

  const needsDetails = a.identified && (a.year == null || a.mint_mark == null);
  const enterBtn = el("button", { class: "btn" + (needsDetails ? " primary" : "") }, icon("search"), "Enter date or mint mark");
  enterBtn.addEventListener("click", () => openRefiner(entry));
  const share = el("button", { class: "btn" }, icon("share"), "Share or copy");
  share.addEventListener("click", () => shareResult(entry));
  const another = el("button", { class: "btn" + (opts.justScanned ? " primary" : "") }, icon("scan"), "Scan another");
  another.addEventListener("click", () => { location.hash = "scan"; });

  box.append(el("div", { class: "panel res-top" },
    el("div", { class: "thumbs" },
      el("div", { class: "thumb" }, entry.thumbFront ? el("img", { src: entry.thumbFront, alt: "Front" }) : null, el("span", { class: "cap" }, "Front")),
      el("div", { class: "thumb" }, entry.thumbBack ? el("img", { src: entry.thumbBack, alt: "Back" }) : null, el("span", { class: "cap" }, "Back")),
    ),
    el("div", {},
      el("h1", { id: "h-res" }, coinTitle(a)),
      el("p", { class: "sub" }, [a.country, a.denomination, a.mint_mark === "none" ? "no mint mark" : a.mint_mark ? `mint mark ${a.mint_mark}` : null].filter(Boolean).join(" · ")),
      el("div", { class: "conf" },
        el("span", { class: "label" }, "Confidence"),
        el("div", { class: "meter", role: "meter", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(conf), "aria-label": `Confidence ${conf} percent` },
          el("i", { style: `width:${conf}%` })),
        el("b", {}, `${confidenceWord(a.confidence || 0)}, ${conf}%`),
      ),
    ),
    el("div", { class: "actions" },
      el("span", { class: "saved" }, icon("check"), opts.justScanned ? "Saved to history" : "In history"),
      needsDetails || entry.entered ? enterBtn : null, another, share,
    ),
  ));

  // Key facts
  const mine = (key) => (entry.entered?.[key] ? "entered by you" : null);
  const facts = el("div", { class: "facts" },
    fact("Year", a.year ?? "Can't read it", mine("year")),
    fact("Mint mark", mint, mine("mint_mark")),
    fact("Composition", a.composition?.metal || "Not sure", a.composition?.fineness != null ? `${(a.composition.fineness * 100).toFixed(1).replace(/\.0$/, "")}% fine` : null),
  );
  if (m.ounces != null) facts.append(fact(`${m.metal === "gold" ? "Gold" : "Silver"} weight`, `${m.ounces.toFixed(4)} oz`, `troy, from ${a.composition.weight_g} g coin`));
  else if (a.composition?.weight_g != null) facts.append(fact("Weight", `${a.composition.weight_g} g`));
  facts.append(fact("Estimated grade", a.estimated_grade || "Can't judge", "from photos only", m.ounces != null || a.composition?.weight_g != null ? "wide" : "full"));
  const meltFact = el("div", { class: "fact full" }, el("div", { class: "label" }, "Melt value"));
  if (m.metal) {
    meltFact.append(el("div", { class: "v" }, m.value != null ? moneyCur(m.value) : "—"));
    meltFact.append(el("div", { class: "s" }, m.value != null
      ? `at ${moneyCur(spot[m.metal])} per ounce of ${m.metal} (change it in Settings)`
      : `Enter the ${m.metal} price in Settings to see melt value.`));
  } else {
    meltFact.append(el("div", { class: "v" }, "Face value"), el("div", { class: "s" }, "Not a silver or gold coin, so melt value isn't worth working out."));
  }
  facts.append(meltFact);
  const left = el("div", { class: "col" }, el("div", { class: "panel" }, el("h2", {}, "Key facts"), facts));
  if (a.composition?.notes) left.lastChild.append(el("p", { class: "note" }, a.composition.notes));
  if (a.grade_notes) left.lastChild.append(el("p", { class: "note" }, a.grade_notes));

  // Photo quality
  const quality = el("ul", { class: "list" });
  if (!a.photo_quality_issues?.length) quality.append(el("li", { class: "ok" }, icon("check"), el("div", {}, el("b", {}, "Photos are good enough"), "No problems found.")));
  for (const p of a.photo_quality_issues || []) quality.append(el("li", { class: "warn" }, icon("alert"), el("div", {}, p)));
  const qPanel = el("div", { class: "panel" }, el("h2", {}, "Photo quality"), quality);
  if (a.retake_advice) qPanel.append(el("div", { class: "caveat", style: "margin:12px 0 0" }, icon("retake"), el("div", {}, el("b", {}, "Retake tip: "), a.retake_advice)));
  left.append(qPanel);

  // Value range
  const r = a.value_range_usd || {};
  const range = el("div", { class: "panel range" }, el("h2", {}, "Estimated value range"));
  if (r.low != null && r.high != null) {
    range.append(el("div", { class: "big" }, r.low === r.high ? moneyCur(r.low) : `${moneyCur(r.low)} – ${moneyCur(r.high)}`));
    const top = Math.max(r.high, m.value || 0) * 1.25 || 1;
    const bar = el("div", { class: "rng", "aria-hidden": "true" }, el("i", { style: `left:${(r.low / top) * 100}%;right:${100 - (r.high / top) * 100}%` }));
    if (m.value != null) bar.prepend(el("u", { style: `left:${Math.min(98, (m.value / top) * 100)}%` }));
    range.append(bar, el("div", { class: "rng-l" }, el("span", {}, m.value != null ? `Melt floor ${moneyCur(m.value)}` : ""), el("span", {}, "Higher with better grade")));
  } else {
    range.append(el("div", { class: "big" }, "Not sure"));
  }
  if (shownCurrency() !== "USD") range.append(el("p", { class: "note" }, `${convertedNote()} The estimate was made in US dollars: ${r.low != null && r.high != null ? `${money(r.low)} – ${money(r.high)}` : "not sure"}.`));
  if (a.value_notes) range.append(el("p", { class: "note", style: "color:var(--lead)" }, a.value_notes));
  range.append(el("p", { class: "note" }, "Estimate, not an appraisal and not an offer to buy. Have anything that looks valuable checked by a coin dealer before selling."));

  // Varieties
  const vPanel = el("div", { class: "panel" }, el("h2", {}, "Varieties to check"));
  if (!a.varieties_to_check?.length) {
    vPanel.append(el("ul", { class: "list" }, el("li", { class: "ok" }, icon("check"), el("div", {}, el("b", {}, "No known varieties"), "None are listed for this coin."))));
  } else {
    vPanel.append(el("div", { class: "caveat" }, icon("alert"), el("div", {}, "A phone photo cannot confirm a doubled die or other die variety. These are things to look for with the coin in hand, ideally with a loupe.")));
    const list = el("ul", { class: "list" });
    const label = { yes: "Seen in photo", no: "Not seen", unclear: "Can't tell" };
    for (const v of a.varieties_to_check) {
      list.append(el("li", { class: "warn" }, icon("search"), el("div", {},
        el("b", {}, v.name, el("span", { class: "pill " + v.visible_in_photo }, label[v.visible_in_photo] || v.visible_in_photo)),
        v.what_to_look_for)));
    }
    vPanel.append(list);
  }
  const right = el("div", { class: "col" }, range, vPanel);

  if (a.errors_spotted?.length) {
    const list = el("ul", { class: "list" });
    for (const e of a.errors_spotted) list.append(el("li", { class: "warn" }, icon("alert"), el("div", {}, e)));
    right.append(el("div", { class: "panel" }, el("h2", {}, "Errors spotted"), list));
  }

  box.append(el("div", { class: "res-grid" }, left, right));
  const meta = [`Scanned ${new Date(entry.at).toLocaleString()}`];
  if (opts.justScanned && plan) meta.push(`${plan.left} of ${plan.limit} scans left in the last 24 hours`);
  box.append(el("p", { class: "note" }, meta.join(" · ")));
  if (opts.keepScroll) $("#main").scrollTop = scroll;
}

function fact(label, value, sub, size) {
  return el("div", { class: "fact" + (size ? " " + size : "") },
    el("div", { class: "label" }, label), el("div", { class: "v" }, value), sub ? el("div", { class: "s" }, sub) : null);
}

async function shareResult(entry) {
  const a = entry.analysis;
  const r = a.value_range_usd || {};
  const lines = [
    coinTitle(a),
    [a.country, a.denomination].filter(Boolean).join(" · "),
    `Grade (estimate): ${a.estimated_grade || "not sure"}`,
    `Value (estimate): ${r.low != null && r.high != null ? `${moneyCur(r.low)} – ${moneyCur(r.high)}` : "not sure"}`,
    a.varieties_to_check?.length ? `Varieties to check: ${a.varieties_to_check.map((v) => v.name).join("; ")}` : null,
    "From Majors Mint. Estimate, not an appraisal.",
  ].filter(Boolean).join("\n");
  try {
    if (navigator.share) await navigator.share({ title: coinTitle(a), text: lines });
    else { await navigator.clipboard.writeText(lines); toast("Copied to the clipboard"); }
  } catch { /* cancelled */ }
}

// ================= History (this browser only) =================

async function thumbnail(dataUrl) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  // Fit the whole photo inside the square (no cropping), on the app's dark background.
  const size = 200;
  const scale = size / Math.max(img.width, img.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#070b14";
  ctx.fillRect(0, 0, size, size);
  const w = img.width * scale, h = img.height * scale;
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  return canvas.toDataURL("image/jpeg", 0.7);
}

function loadHistory() {
  try {
    const list = JSON.parse(store.get(HISTORY_KEY)) || [];
    if (list.length) return list;
    // Carry over scans saved by the earlier version of the site.
    const old = JSON.parse(store.get("vc_history")) || [];
    return old.map((e, i) => ({ id: "old" + i, at: e.at, analysis: e.analysis, thumbFront: e.thumb, thumbBack: null }));
  } catch { return []; }
}

function saveHistory(entry) {
  const list = [entry, ...loadHistory()].slice(0, HISTORY_MAX);
  store.set(HISTORY_KEY, JSON.stringify(list));
}

function updateHistoryEntry(updated) {
  const list = loadHistory().map((e) => (e.id === updated.id ? updated : e));
  store.set(HISTORY_KEY, JSON.stringify(list));
}

// ---------- "Enter date or mint mark" ----------
function openRefiner(entry) {
  const a = entry.analysis;
  const missing = [a.year == null ? "the date" : null, a.mint_mark == null ? "the mint mark" : null].filter(Boolean);
  $("#refineText").textContent = missing.length
    ? `The photos didn't show ${missing.join(" or ")} clearly. If you can read it on the coin, enter it here and the result will be updated for that exact coin.`
    : "Change the date or mint mark if they are wrong, and the result will be updated for that exact coin.";
  $("#refineYear").value = a.year ?? "";
  const known = ["none", "P", "D", "S", "W", "O", "CC"];
  $("#refineMint").value = a.mint_mark == null ? "" : known.includes(a.mint_mark) ? a.mint_mark : "other";
  $("#refineOther").value = a.mint_mark && !known.includes(a.mint_mark) ? a.mint_mark : "";
  $("#refineOtherWrap").classList.toggle("hidden", $("#refineMint").value !== "other");
  $("#refineMsg").textContent = "";
  $("#refiner").classList.remove("hidden");
  $("#refineYear").focus();

  $("#refineMint").onchange = () => $("#refineOtherWrap").classList.toggle("hidden", $("#refineMint").value !== "other");
  $("#refineCancel").onclick = () => $("#refiner").classList.add("hidden");
  $("#refineOk").onclick = async () => {
    const yearText = $("#refineYear").value.trim();
    const year = yearText ? Number(yearText) : null;
    const pick = $("#refineMint").value;
    const mint = pick === "" ? null : pick === "other" ? $("#refineOther").value.trim().toUpperCase() || null : pick;
    const msg = $("#refineMsg");
    if (year == null && mint == null) { msg.className = "msg error"; msg.textContent = "Enter a year or pick a mint mark."; return; }
    if (year != null && (!Number.isInteger(year) || year < 1700 || year > new Date().getFullYear() + 1)) {
      msg.className = "msg error"; msg.textContent = "Enter a 4-digit year, like 1964."; return;
    }
    $("#refineOk").disabled = true;
    msg.className = "msg"; msg.textContent = "Updating the result… a few seconds.";
    const { ok, status, data } = await api("/api/refine", { method: "POST", body: { analysis: entry.analysis, year, mint_mark: mint } });
    $("#refineOk").disabled = false;
    if (status === 401) { $("#refiner").classList.add("hidden"); return timedOut(); }
    if (!ok || !data.analysis) { msg.className = "msg error"; msg.textContent = data.message || errorText(data); return; }
    const updated = {
      ...entry,
      analysis: data.analysis,
      entered: { year: !!(data.entered?.year || entry.entered?.year), mint_mark: !!(data.entered?.mint_mark || entry.entered?.mint_mark) },
    };
    updateHistoryEntry(updated);
    $("#refiner").classList.add("hidden");
    renderResult(updated);
    toast("Result updated");
  };
}

for (const id of ["#hSearch", "#hSort"]) $(id).addEventListener("input", renderHistory);

function renderHistory() {
  const q = $("#hSearch").value.trim().toLowerCase();
  const sort = $("#hSort").value;
  let list = loadHistory();
  const total = list.length;
  if (q) list = list.filter((e) => JSON.stringify([coinTitle(e.analysis), e.analysis.country, e.analysis.mint_mark, e.analysis.denomination]).toLowerCase().includes(q));
  const high = (e) => e.analysis.value_range_usd?.high ?? -1;
  if (sort === "old") list.sort((a, b) => a.at.localeCompare(b.at));
  else if (sort === "val") list.sort((a, b) => high(b) - high(a));
  else if (sort === "name") list.sort((a, b) => coinTitle(a.analysis).localeCompare(coinTitle(b.analysis)));
  else list.sort((a, b) => b.at.localeCompare(a.at));

  $("#hCount").textContent = `${list.length}${q ? ` of ${total}` : ""} scan${total === 1 ? "" : "s"}`;
  const grid = $("#hGrid");
  grid.innerHTML = "";
  if (!list.length) {
    grid.append(el("div", { class: "empty" }, total ? "No scans match that search." : "No scans yet. Scan a coin and it will show up here."));
    return;
  }
  for (const e of list) {
    const a = e.analysis;
    const r = a.value_range_usd || {};
    const chips = el("div", { class: "chips" });
    if (a.composition?.metal) chips.append(el("span", { class: "chip" }, a.composition.metal.length > 22 ? a.composition.metal.slice(0, 20) + "…" : a.composition.metal));
    if (a.varieties_to_check?.length) chips.append(el("span", { class: "chip warn" }, "Check variety"));
    const card = el("button", { class: "hcard" },
      el("div", { class: "thumb" }, e.thumbFront ? el("img", { src: e.thumbFront, alt: "" }) : null),
      el("div", {},
        el("div", { class: "t" }, coinTitle(a)),
        el("div", { class: "m" }, [a.country, new Date(e.at).toLocaleDateString()].filter(Boolean).join(" · ")),
        el("div", { class: "v" }, r.low != null && r.high != null ? `Est. ${moneyCur(r.low)} – ${moneyCur(r.high)}` : "Value not sure"),
        chips),
    );
    card.addEventListener("click", () => { renderResult(e); location.hash = "results"; show("results"); });
    grid.append(card);
  }
}

// Clear history, with an inline "are you sure" step instead of a pop-up.
function showClearButton() {
  const wrap = $("#clrWrap");
  wrap.innerHTML = "";
  const b = el("button", { class: "btn danger" }, "Clear history");
  b.addEventListener("click", () => {
    wrap.innerHTML = "";
    const yes = el("button", { class: "btn danger" }, "Yes, clear it");
    const no = el("button", { class: "btn" }, "Cancel");
    yes.addEventListener("click", () => {
      store.set(HISTORY_KEY, "[]");
      store.set("vc_history", "[]");
      toast("History cleared");
      showClearButton();
    });
    no.addEventListener("click", showClearButton);
    wrap.append(yes, no);
  });
  wrap.append(b);
}
showClearButton();

// Delete account: asks for the password, then removes the account on the server and clears this browser.
function showDeleteButton() {
  const wrap = $("#delWrap");
  wrap.innerHTML = "";
  if (me?.is_admin) {
    wrap.append(el("span", { class: "label" }, "Not available for the admin account."));
    return;
  }
  const b = el("button", { class: "btn danger" }, "Delete account");
  b.addEventListener("click", () => {
    wrap.innerHTML = "";
    const pw = el("input", { type: "password", class: "num lg", style: "width:220px", placeholder: "Your password", autocomplete: "current-password", "aria-label": "Your password" });
    const yes = el("button", { class: "btn danger" }, "Delete for good");
    const no = el("button", { class: "btn" }, "Cancel");
    const msg = el("span", { class: "msg error", style: "margin:0;width:100%" });
    yes.addEventListener("click", async () => {
      yes.disabled = true;
      const { ok, status, data } = await api("/api/account/delete", { method: "POST", body: { password: pw.value } });
      yes.disabled = false;
      if (status === 401 && data.error === "unauthorized") return timedOut();
      if (!ok) { msg.textContent = data.message || "Could not delete the account."; return; }
      store.set(HISTORY_KEY, "[]");
      store.set("vc_history", "[]");
      clearPhotos();
      showAuth("Your account was deleted.", "ok");
    });
    no.addEventListener("click", showDeleteButton);
    wrap.append(pw, yes, no, msg);
    pw.focus();
  });
  wrap.append(b);
}

// ================= Prices: history charts =================

let market = null;
let marketLoading = false;
let rangeDays = 365;

async function loadMarket() {
  if (market || marketLoading) { renderMarket(); return; }
  marketLoading = true;
  const { ok, data } = await api("/api/market");
  marketLoading = false;
  if (!ok) {
    $("#marketNote").textContent = data.error === "history_not_set_up"
      ? "Price history is not switched on yet."
      : "Price history is unavailable right now.";
    return;
  }
  market = data;
  renderMarket();
}

for (const b of $$("#range button")) {
  b.addEventListener("click", () => {
    rangeDays = Number(b.dataset.days);
    for (const x of $$("#range button")) x.setAttribute("aria-pressed", String(x === b));
    renderMarket();
  });
}
let resizeTimer;
window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderMarket, 150); });

function renderMarket() {
  if (!market || !$("#s-prices").classList.contains("active")) return;
  const c = chartCurrency();
  $("#marketNote").textContent = `Daily average spot price in ${c === "USD" ? "US dollars" : CURRENCIES[c].toLowerCase() + "s, converted from US dollars at today's rate (older days are approximate)"} per troy ounce, from ${market.source}, refreshed ${new Date(market.fetched_at).toLocaleString()}. Change this in Settings.`;
  renderMetal($("#chartGold"), "Gold", market.gold, "#qGoldD");
  renderMetal($("#chartSilver"), "Silver", market.silver, "#qSilverD");
}

function renderMetal(box, name, metal, quoteDetail) {
  box.innerHTML = "";
  const cutoff = Date.now() - rangeDays * 86_400_000;
  const points = metal.daily
    .map((d) => {
      const day = String(d.day).slice(0, 10);
      return { t: Date.parse(day + "T00:00:00Z"), v: Number(d.price), day };
    })
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v) && p.t >= cutoff)
    .sort((a, b) => a.t - b.t);

  if (points.length < 2) {
    box.append(el("h2", {}, name), el("p", { class: "note" }, "Not enough data for this range."));
    return;
  }
  const first = points[0], last = points[points.length - 1];
  const change = ((last.v - first.v) / first.v) * 100;
  const rangeLabel = { 30: "1 month", 182: "6 months", 365: "1 year" }[rangeDays];
  const changeText = `${change >= 0 ? "▲" : "▼"} ${Math.abs(change).toFixed(1)}% over ${rangeLabel}`;
  $(quoteDetail).innerHTML = "";
  $(quoteDetail).append(el("span", { class: change >= 0 ? "up" : "down" }, changeText));

  box.append(el("div", { class: "chart-head" }, el("h2", { style: "margin:0" }, name), el("span", { class: "label" }, `${moneyChart(last.v)} on ${last.day} · `, el("span", { class: change >= 0 ? "up" : "down" }, changeText))));
  const chart = el("div", { class: "chart" });
  box.append(chart);
  drawLine(chart, points, name);

  const o = metal.ohlc_30d;
  if (o) {
    box.append(el("h3", { class: "label", style: "margin:16px 0 0;font-size:0.85rem" }, "Last 30 days"));
    box.append(el("div", { class: "ohlc" },
      fact("Open", moneyChart(o.open)), fact("High", moneyChart(o.high)), fact("Low", moneyChart(o.low)), fact("Close", moneyChart(o.close)),
      el("div", { class: "fact" }, el("div", { class: "label" }, "Change"), el("div", { class: "v " + (o.change_percent >= 0 ? "up" : "down") }, `${o.change_percent >= 0 ? "+" : ""}${o.change_percent.toFixed(2)}%`)),
    ));
  }
  const table = el("table", {}, el("tr", {}, el("th", {}, "Day"), el("th", {}, "Average price")));
  for (const p of points.slice(-30).reverse()) table.append(el("tr", {}, el("td", {}, p.day), el("td", {}, moneyChart(p.v))));
  box.append(el("details", { class: "tbl" }, el("summary", {}, "Last 30 days as a table"), table));
}

function drawLine(container, points, name) {
  const width = Math.max(280, container.clientWidth || 600);
  const height = 240, left = 70, right = 14, top = 12, bottom = 28;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${name} price, daily average`);
  const s = (tag, attrs) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.append(n);
    return n;
  };
  const vs = points.map((p) => p.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  const pad = (hi - lo) * 0.08 || hi * 0.01;
  lo -= pad; hi += pad;
  const t0 = points[0].t, t1 = points[points.length - 1].t;
  const x = (t) => left + ((t - t0) / (t1 - t0)) * (width - left - right);
  const y = (v) => top + (1 - (v - lo) / (hi - lo)) * (height - top - bottom);

  // Soft area under the line, then a recessive grid.
  const grad = s("defs", {});
  grad.innerHTML = `<linearGradient id="fill-${name}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#338ced" stop-opacity=".28"/><stop offset="1" stop-color="#338ced" stop-opacity="0"/></linearGradient>`;
  for (let i = 0; i <= 3; i++) {
    const v = lo + ((hi - lo) * i) / 3;
    s("line", { x1: left, x2: width - right, y1: y(v), y2: y(v), stroke: "#1e2b3f", "stroke-width": 1 });
    const label = s("text", { x: left - 10, y: y(v) + 4, "text-anchor": "end", class: "axis" });
    label.textContent = moneyChart(v, { whole: true });
  }
  for (const [p, anchor] of [[points[0], "start"], [points[points.length - 1], "end"]]) {
    const label = s("text", { x: x(p.t), y: height - 6, "text-anchor": anchor, class: "axis" });
    label.textContent = new Date(p.t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit", timeZone: "UTC" });
  }
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  s("path", { d: `${line}L${x(t1).toFixed(1)},${height - bottom}L${x(t0).toFixed(1)},${height - bottom}Z`, fill: `url(#fill-${name})` });
  s("path", { d: line, fill: "none", stroke: "#338ced", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" });

  // Crosshair and readout, snapping to the nearest day.
  const hair = s("line", { y1: top, y2: height - bottom, stroke: "#9aa8bd", "stroke-width": 1, visibility: "hidden" });
  const dot = s("circle", { r: 5, fill: "#338ced", stroke: "#0f1828", "stroke-width": 2, visibility: "hidden" });
  const tip = el("div", { class: "tip hidden" });
  container.append(svg, tip);
  const hide = () => { hair.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip.classList.add("hidden"); };
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("pointermove", (e) => {
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const t = t0 + ((px - left) / (width - left - right)) * (t1 - t0);
    let best = points[0];
    for (const p of points) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    const bx = x(best.t), by = y(best.v);
    hair.setAttribute("x1", bx); hair.setAttribute("x2", bx); hair.setAttribute("visibility", "visible");
    dot.setAttribute("cx", bx); dot.setAttribute("cy", by); dot.setAttribute("visibility", "visible");
    tip.innerHTML = "";
    tip.append(el("strong", {}, moneyChart(best.v)), best.day);
    tip.classList.remove("hidden");
    const sx = (bx / width) * rect.width;
    tip.style.left = Math.min(Math.max(0, sx - tip.offsetWidth / 2), rect.width - tip.offsetWidth) + "px";
  });
}

boot();
