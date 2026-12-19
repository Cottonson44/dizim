/* Dizim web — Google Drive'daki diziyi tarayıcıda izlet; ilerleme telefonla aynı hesapta eşitlenir. */
(() => {
"use strict";

const CFG = window.DIZIM;
// Tam Drive: videoları okumak + "birlikte izleme" ortak dosyasına yazmak için (iki kişi arası).
const SCOPES = "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/drive.appdata";
const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const SYNC_NAME = "dizim-ilerleme.json";
const DONE = 0.92;                 // bu orandan sonrası "izlendi"
const UPNEXT_MS = 5000;            // "Sonraki bölüm" çubuğu süresi (telefondaki gibi)

const $ = (s, r = document) => r.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></svg>',
  again: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.34-5.66M4 4v5h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
const LOGO_SVG = '<svg viewBox="0 0 108 108" aria-hidden="true"><circle cx="54" cy="54" r="22" class="ring-bg"/><path d="M54,32A22,22 0 1 1 33.08,60.8" class="ring-arc"/><path d="M48.6,46.6c0,-1.4 1.5,-2.2 2.7,-1.5l11.6,7.4c1.1,0.7 1.1,2.3 0,3l-11.6,7.4c-1.2,0.7 -2.7,-0.1 -2.7,-1.5z" fill="#F5F5F7"/></svg>';

// ---------- Biçim ----------
function clock(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function minutes(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} sa ${m % 60} dk` : `${m} dk`;
}
const NUM_RE = /(\d+)\s*\.?\s*B[öo]l[üu]m/i;
function epNumber(name) {
  const m = name.match(NUM_RE) || name.match(/^\s*(\d+)\b/);
  return m ? parseInt(m[1], 10) : null;
}
function stripExt(n) { const i = n.lastIndexOf("."); return (i > 0 ? n.slice(0, i) : n).replace(/_/g, " "); }

// ---------- Durum ----------
const S = {
  token: null, exp: 0, hint: localStorage.getItem("dz_hint") || "",
  lib: JSON.parse(localStorage.getItem("dz_lib") || "null"),
  prog: JSON.parse(localStorage.getItem("dz_prog") || "{}"),
  last: JSON.parse(localStorage.getItem("dz_last") || "null"),
  syncId: localStorage.getItem("dz_sync_id") || null,
  dirty: false, season: 0, user: null, logoUrl: null,
};
function saveLocal() {
  localStorage.setItem("dz_prog", JSON.stringify(S.prog));
  localStorage.setItem("dz_last", JSON.stringify(S.last));
}
function item(id) { return S.prog[id] || { p: 0, d: 0, w: false, r: 0, u: 0 }; }
function touch(id, patch) {
  const it = Object.assign({}, item(id), patch, { u: Date.now() });
  S.prog[id] = it; S.dirty = true; saveLocal(); schedulePush();
}
function watched(e) { return !!item(e.id).w; }
function position(e) { return item(e.id).p || 0; }
function durationMs(e) { return item(e.id).d || e.dur || 0; }
function allEps() { return S.lib ? S.lib.shelves.flatMap(s => s.eps) : []; }
function title(e) {
  const multi = S.lib && S.lib.shelves.length > 1;
  const n = epNumber(e.name);
  if (n != null) return (multi ? `S${e.season + 1} · ` : "") + `${n}. Bölüm`;
  return e.name;
}
function nextUp() {
  const eps = allEps(); if (!eps.length) return null;
  const last = S.last && eps.find(e => e.id === S.last.id);
  if (last && !watched(last)) return last;
  if (last) { const i = eps.indexOf(last); const n = eps.slice(i + 1).find(e => !watched(e)); if (n) return n; }
  return eps.find(e => !watched(e)) || eps[0];
}
function inProgress() {
  return allEps().filter(e => !watched(e) && position(e) > 5000)
    .sort((a, b) => (item(b.id).r || 0) - (item(a.id).r || 0)).slice(0, 12);
}

// ---------- Giriş (Google OAuth, yönlendirmeli: telefonda da açılır pencere gerekmez) ----------
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
function redirectUri() { return location.origin + location.pathname; }
/** Google dönüşünü (#access_token=...) okur. true: oturum hazır. */
function readAuthReturn() {
  const h = location.hash.slice(1);
  if (!/(^|&)(access_token|error)=/.test(h)) return null;
  const q = new URLSearchParams(h);
  const back = sessionStorage.getItem("dz_back") || "#/";
  sessionStorage.removeItem("dz_back");
  history.replaceState(null, "", location.pathname + back);
  if (q.get("state") !== sessionStorage.getItem("dz_state")) return { error: "Güvenlik denetimi tutmadı" };
  if (q.get("error")) return { error: q.get("error") };
  const granted = (q.get("scope") || "").split(" ");
  if (!SCOPES.split(" ").every(sc => granted.includes(sc))) return { error: "Gerekli izinlerin hepsi verilmedi" };
  S.token = q.get("access_token");
  S.exp = Date.now() + (parseInt(q.get("expires_in") || "3600", 10) - 60) * 1000;
  localStorage.setItem("dz_tok", JSON.stringify({ t: S.token, exp: S.exp }));
  return { ok: true };
}
function initAuth() {
  const ret = readAuthReturn();
  if (ret && ret.ok) { scheduleExpiryNotice(); return { ok: true }; }
  if (ret && ret.error) {
    // Sessiz deneme başarısızsa (ör. hesap seçimi gerekiyorsa) giriş ekranına düş
    return { error: ret.error === "interaction_required" || ret.error === "login_required" || ret.error === "consent_required" ? null : ret.error };
  }
  const saved = JSON.parse(localStorage.getItem("dz_tok") || "null");
  if (saved && saved.exp > Date.now() + 120000) { S.token = saved.t; S.exp = saved.exp; scheduleExpiryNotice(); return { ok: true }; }
  if (S.hint && !sessionStorage.getItem("dz_silent")) { sessionStorage.setItem("dz_silent", "1"); signIn(false); return { redirecting: true }; }
  return {};
}
/** Google'a gider ve geri döner. interactive=false: hesap ve izin hazırsa ekran göstermeden döner. */
function signIn(interactive) {
  if (player.open) savePos(true);
  saveLocal();
  const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
  sessionStorage.setItem("dz_state", state);
  sessionStorage.setItem("dz_back", location.hash && !/access_token|error=/.test(location.hash) ? location.hash : "#/");
  const p = new URLSearchParams({
    client_id: CFG.CLIENT_ID, redirect_uri: redirectUri(), response_type: "token", scope: SCOPES,
    include_granted_scopes: "true", state,
  });
  if (S.hint) p.set("login_hint", S.hint);
  p.set("prompt", interactive ? (S.hint ? "select_account" : "consent select_account") : "none");
  location.assign(AUTH + "?" + p);
  return new Promise(() => {});
}
let expiryTimer = 0;
function scheduleExpiryNotice() {
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(() => {
    if (player.open && !V.paused) { scheduleExpiryNotice2(); return; }
    toast("Google oturumunun süresi doldu.", "Yenile", () => signIn(false));
  }, Math.max(0, S.exp - Date.now()));
}
function scheduleExpiryNotice2() {
  // Video oynarken kesme: duraklatılınca ya da bölüm bitince yenile
  const once = () => { V.removeEventListener("pause", once); toast("Google oturumunun süresi doldu.", "Yenile", () => signIn(false)); };
  V.addEventListener("pause", once);
}
function signOut() {
  if (S.token) fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(S.token), { method: "POST" }).catch(() => {});
  ["dz_tok", "dz_hint", "dz_lib", "dz_prog", "dz_last", "dz_sync_id"].forEach(k => localStorage.removeItem(k));
  setTimeout(() => { location.hash = "#/"; location.reload(); }, 300);
}

async function api(url, opt = {}, retry = true) {
  if (!S.token || S.exp < Date.now()) await needToken();
  const headers = Object.assign({ Authorization: "Bearer " + S.token }, opt.headers || {});
  const r = await fetch(url, Object.assign({}, opt, { headers }));
  if (r.status === 401 && retry) { S.exp = 0; await needToken(); return api(url, opt, false); }
  if (!r.ok) {
    let msg = r.status + "";
    try { msg = (await r.json()).error.message; } catch (_) {}
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return r;
}
function needToken() {
  return new Promise(() => { toast("Devam etmek için Google oturumunu yenile.", "Yenile", () => signIn(false)); });
}

// ---------- Drive ----------
async function listFolder(id) {
  const out = []; let page = null;
  do {
    const q = encodeURIComponent(`'${id}' in parents and trashed = false`);
    const f = encodeURIComponent("nextPageToken,files(id,name,mimeType,size,thumbnailLink,videoMediaMetadata(durationMillis))");
    const r = await (await api(`${API}?q=${q}&fields=${f}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${page ? "&pageToken=" + encodeURIComponent(page) : ""}`)).json();
    out.push(...(r.files || [])); page = r.nextPageToken;
  } while (page);
  return out;
}
async function fetchLibrary() {
  const root = CFG.FOLDER_ID;
  const meta = await (await api(`${API}/${root}?fields=name&supportsAllDrives=true`)).json();
  const lib = { title: (meta.name || "Dizim").trim(), logo: null, shelves: [] };
  async function walk(id, path, depth) {
    const files = await listFolder(id);
    const images = {}, vids = [], folders = [];
    for (const f of files) {
      if (f.mimeType === "application/vnd.google-apps.folder") folders.push(f);
      else if (f.mimeType.startsWith("image/")) {
        const base = stripExt(f.name).toLowerCase().trim();
        if (base === "logo") { if (depth === 0) lib.logo = f.id; } else if (f.thumbnailLink) images[base] = f.thumbnailLink;
      } else if (f.mimeType.startsWith("video/") || /\.(mp4|mkv|webm|mov|m4v)$/i.test(f.name)) vids.push(f);
    }
    const eps = vids.map(f => {
      const name = stripExt(f.name), cover = images[name.toLowerCase().trim()];
      return { id: f.id, name, thumb: cover || f.thumbnailLink || null, cover: !!cover,
        dur: +(f.videoMediaMetadata && f.videoMediaMetadata.durationMillis || 0), size: +(f.size || 0) };
    }).sort((a, b) => (epNumber(a.name) ?? 1e9) - (epNumber(b.name) ?? 1e9) || a.name.localeCompare(b.name, "tr", { numeric: true }));
    if (eps.length) lib.shelves.push({ title: path || "Bölümler", eps });
    if (depth < 2) {
      folders.sort((a, b) => a.name.localeCompare(b.name, "tr", { numeric: true }));
      for (const f of folders) await walk(f.id, f.name, depth + 1);
    }
  }
  await walk(root, "", 0);
  lib.shelves.forEach((s, i) => s.eps.forEach(e => { e.season = i; }));
  return lib;
}
function sized(link, px) { return link ? link.replace(/=s\d+(-[a-z0-9-]+)?$/i, `=s${px}`) : link; }
const imgCache = new Map();
function setImg(img, link, px, done) {
  if (!link) return;
  const url = sized(link, px);
  img.onload = () => { img.classList.add("ok"); if (done) done(img.src); };
  img.onerror = async () => {               // korumalı bağlantıysa oturumla indir
    img.onerror = null;
    try {
      if (!imgCache.has(url)) imgCache.set(url, api(url).then(r => r.blob()).then(b => URL.createObjectURL(b)));
      img.src = await imgCache.get(url);
    } catch (_) {}
  };
  img.referrerPolicy = "no-referrer";
  img.src = url;
}
async function logoUrl() {
  if (!S.lib || !S.lib.logo) return null;
  if (S.logoUrl) return S.logoUrl;
  const cached = localStorage.getItem("dz_logo_" + S.lib.logo);
  if (cached) return (S.logoUrl = cached);
  const blob = await (await api(`${API}/${S.lib.logo}?alt=media&supportsAllDrives=true`)).blob();
  const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  try { localStorage.setItem("dz_logo_" + S.lib.logo, data); } catch (_) {}
  return (S.logoUrl = data);
}

// ---------- Senkron (Drive appDataFolder, telefonla aynı dosya) ----------
let pushTimer = 0, syncing = null;
function setSync(state, text) {
  const s = $("#sync"); s.className = "sync " + state; s.innerHTML = `<span>${text}</span>`;
}
async function findSyncFile() {
  if (S.syncId) return S.syncId;
  const q = encodeURIComponent(`name = '${SYNC_NAME}' and trashed = false`);
  const r = await (await api(`${API}?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime%20desc`)).json();
  S.syncId = r.files && r.files[0] ? r.files[0].id : null;
  if (S.syncId) localStorage.setItem("dz_sync_id", S.syncId);
  return S.syncId;
}
async function readRemote() {
  const id = await findSyncFile();
  if (!id) return {};
  try { return await (await api(`${API}/${id}?alt=media`)).json(); }
  catch (e) { if (e.status === 404) { S.syncId = null; localStorage.removeItem("dz_sync_id"); return {}; } throw e; }
}
async function writeRemote(obj) {
  const body = JSON.stringify(obj);
  if (S.syncId) { await api(`${UPLOAD}/${S.syncId}?uploadType=media`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body }); return; }
  const b = "dizimsinir" + Date.now();
  const meta = JSON.stringify({ name: SYNC_NAME, parents: ["appDataFolder"] });
  const multipart = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`;
  const r = await (await api(`${UPLOAD}?uploadType=multipart&fields=id`, { method: "POST", headers: { "Content-Type": "multipart/related; boundary=" + b }, body: multipart })).json();
  S.syncId = r.id; localStorage.setItem("dz_sync_id", r.id);
}
/** Telefondaki Sync.java ile aynı kural: her bölümde en son değişen kayıt kazanır. */
function sync() {
  if (syncing) return syncing;
  syncing = (async () => {
    setSync("busy", "Eşitleniyor");
    const remote = await readRemote();
    const ritems = remote.items || {};
    const ids = new Set([...Object.keys(ritems), ...Object.keys(S.prog)]);
    let localChanged = false, remoteChanged = false;
    const merged = {};
    for (const id of ids) {
      const l = S.prog[id], r = ritems[id];
      const lu = l ? (l.u || 0) : -1, ru = r ? (r.u || 0) : -1;
      if (r && ru > lu) { merged[id] = r; S.prog[id] = r; localChanged = true; }
      else { merged[id] = l; if (!r || lu > ru) remoteChanged = true; }
    }
    let last = S.last;
    const rl = remote.last;
    if (rl && (!last || (rl.t || 0) > (last.t || 0))) { last = S.last = rl; localChanged = true; }
    else if (last && (!rl || (last.t || 0) > (rl.t || 0))) remoteChanged = true;
    if (localChanged) saveLocal();
    if (remoteChanged || !S.syncId) {
      const out = { v: 1, items: merged, guncel: Date.now() };
      if (last) out.last = last;
      await writeRemote(out);
    }
    S.dirty = false;
    setSync("ok", "Eşitlendi");
    return localChanged;
  })().catch(e => { setSync("err", "Eşitlenemedi"); console.warn("senkron", e); return false; })
    .finally(() => { syncing = null; });
  return syncing;
}
function schedulePush() { clearTimeout(pushTimer); pushTimer = setTimeout(sync, 4000); }
async function pullAndRender() { if (await sync()) render(); }

// ---------- Birlikte izleme (ortak dosya, iki hesap arası) ----------
const DURUM_NAME = "dizim-durum.json";
function others() {
  if (!S.others) { try { S.others = JSON.parse(localStorage.getItem("dz_others") || "{}"); } catch (e) { S.others = {}; } }
  return S.others;
}
async function findDurum() {
  if (S.durumId) return S.durumId;
  for (const q of [`name = '${DURUM_NAME}' and trashed = false`,
                   `sharedWithMe = true and name = '${DURUM_NAME}' and trashed = false`]) {
    const r = await (await api(`${API}?q=${encodeURIComponent(q)}&fields=files(id,modifiedTime)&orderBy=modifiedTime%20desc`)).json();
    if (r.files && r.files[0]) { S.durumId = r.files[0].id; return S.durumId; }
  }
  return null;
}
async function durumRead() {
  const id = await findDurum(); if (!id) return { kisiler: {} };
  try { return await (await api(`${API}/${id}?alt=media&supportsAllDrives=true`)).json(); }
  catch (e) { if (e.status === 404) { S.durumId = null; return { kisiler: {} }; } throw e; }
}
async function durumWrite(force) {
  try {
    if (!player.open || !player.ep) return;
    const me = S.user && S.user.emailAddress; if (!me) return;
    const now = Date.now();
    if (!force && now - (S.durumAt || 0) < 25000) return;
    S.durumAt = now;
    const id = await findDurum(); if (!id) return;   // ortak dosyayı sahibin uygulaması oluşturur
    const doc = await durumRead(); doc.kisiler = doc.kisiler || {};
    const e = player.ep, nm = title(e);
    doc.kisiler[me] = { ad: (S.user.displayName || ""), bolum: nm, no: epNumber(nm) || 0,
      p: Math.round((V.currentTime || 0) * 1000), d: Math.round((V.duration || 0) * 1000), at: now };
    doc.v = 1;
    await api(`${UPLOAD}/${id}?uploadType=media&supportsAllDrives=true`,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(doc) });
  } catch (e) { console.warn("durum yaz", e); }
}
async function durumPull() {
  try {
    const doc = await durumRead(), k = doc.kisiler || {}, me = S.user && S.user.emailAddress, out = {};
    for (const key of Object.keys(k)) if (!me || key.toLowerCase() !== me.toLowerCase()) out[key] = k[key];
    const changed = JSON.stringify(out) !== JSON.stringify(others());
    S.others = out; localStorage.setItem("dz_others", JSON.stringify(out));
    return changed;
  } catch (e) { console.warn("durum oku", e); return false; }
}
function gecenWeb(at) {
  const d = Date.now() - at;
  if (d < 90000) return "az önce";
  const dk = Math.floor(d / 60000); if (dk < 60) return dk + " dk önce";
  const sa = Math.floor(dk / 60); if (sa < 24) return sa + " sa önce";
  return Math.floor(sa / 24) + " gün önce";
}

// ---------- Görünümler ----------
const view = $("#view");
let revealObs = null;
function reveal(root) {
  revealObs && revealObs.disconnect();
  revealObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); revealObs.unobserve(e.target); } }), { rootMargin: "0px 0px -6% 0px" });
  root.querySelectorAll(".reveal").forEach((n, i) => { n.style.transitionDelay = Math.min(i, 6) * 60 + "ms"; revealObs.observe(n); });
}
function route() { return (location.hash || "#/").slice(1); }
function render() {
  const r = route();
  document.querySelectorAll("#tabs a").forEach(a => a.classList.toggle("on", (a.dataset.tab === "eps") === r.startsWith("/bolumler")));
  if (r.startsWith("/izle/")) { const id = r.split("/")[2]; if (!player.open || player.ep.id !== id) openPlayer(id); return; }
  if (player.open) closePlayer(true);
  if (!S.lib) { view.innerHTML = ""; return; }
  if (r.startsWith("/bolumler")) renderEpisodes(); else renderHome();
  window.scrollTo({ top: 0 });
}

function card(e, opts = {}) {
  const c = el("div", "card reveal" + (opts.cont ? " cont" : ""));
  c.tabIndex = 0; c.setAttribute("role", "button");
  const d = durationMs(e), p = position(e), w = watched(e);
  const sub = w ? "İzlendi" : p > 5000 && d ? `${minutes(d - p)} kaldı` : d ? minutes(d) : "";
  c.innerHTML = `<div class="thumb"><img alt=""><span class="play">${ICON.play}</span>
    ${p > 5000 && d && !w ? `<span class="prog"><i style="width:${Math.min(100, p / d * 100)}%"></i></span>` : ""}
    ${w ? `<span class="check">${ICON.check}</span>` : ""}</div><b>${esc(title(e))}</b><small>${sub}</small>`;
  setImg($("img", c), e.thumb, e.cover ? 640 : 480);
  const go = () => play(e.id);
  c.onclick = go; c.onkeydown = ev => { if (ev.key === "Enter") go(); };
  return c;
}

function birlikteSection() {
  const o = others(), keys = Object.keys(o); if (!keys.length) return null;
  const s = el("section", "shelf");
  s.innerHTML = `<h2><span>Birlikte izleme</span></h2>`;
  const wrap = el("div");
  for (const key of keys) {
    const p = o[key] || {};
    const ad = (p.ad && p.ad.trim()) || (key.includes("@") ? key.split("@")[0] : key);
    const bolum = (p.bolum && String(p.bolum).trim()) || "bir bölüm";
    const at = p.at || 0, canli = at && Date.now() - at < 180000;
    const durum = !at ? "henüz izlemedi" : canli ? `şu an ${bolum} izliyor` : `en son ${bolum}  ·  ${gecenWeb(at)}`;
    const row = el("div");
    row.style.cssText = "display:flex;align-items:center;gap:12px;padding:10px 4px";
    row.innerHTML = `<div style="width:46px;height:46px;border-radius:50%;flex:none;background:${canli ? "#0071E3" : "#2C2C2E"};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:18px">${esc(ad[0].toUpperCase())}</div>
      <div><div style="font-weight:600;color:#F5F5F7;display:flex;align-items:center;gap:8px">${esc(ad)}${canli ? '<i style="width:8px;height:8px;border-radius:50%;background:#30D158;display:inline-block"></i>' : ""}</div>
      <div style="color:${canli ? "#30D158" : "#98989D"};font-size:13px;margin-top:3px">${esc(durum)}</div></div>`;
    wrap.append(row);
  }
  s.append(wrap); return s;
}
function renderHome() {
  const lib = S.lib, eps = allEps();
  const page = el("div", "page");
  if (!eps.length) {
    page.innerHTML = `<div class="empty"><b>Henüz bölüm yok</b>Drive klasörüne bölüm eklenince burada görünecek.</div>`;
    view.replaceChildren(page); return;
  }
  const nu = nextUp(), d = durationMs(nu), p = position(nu), started = p > 5000 && !watched(nu);
  const hero = el("section", "hero");
  hero.innerHTML = `<div class="hero-art"></div><div class="hero-body">
    <div class="tag">DİZİ</div>
    <div class="hero-mark"><h1 class="hero-title">${esc(lib.title)}</h1></div>
    <div class="hero-meta">${eps.length} Bölüm${eps.filter(watched).length ? " · " + eps.filter(watched).length + " izlendi" : ""}</div>
    <div class="hero-line">${esc(title(nu))}${started && d ? " · " + minutes(d - p) + " kaldı" : d ? " · " + minutes(d) : ""}</div>
    ${started && d ? `<div class="track"><i></i></div>` : ""}
    <div class="hero-actions">
      <button class="btn primary" id="hPlay">${ICON.play}${started ? "Devam et" : watched(nu) ? "Tekrar izle" : "İzle"}</button>
      <a class="btn" href="#/bolumler">${ICON.list}Bölümler</a>
    </div></div>`;
  const art = $(".hero-art", hero);
  if (nu.thumb) setImg(new Image(), nu.thumb, 1600, src => { art.style.backgroundImage = `url("${src}")`; });
  if (started && d) requestAnimationFrame(() => requestAnimationFrame(() => { const t = $(".track i", hero); if (t) t.style.width = Math.min(100, p / d * 100) + "%"; }));
  $("#hPlay", hero).onclick = () => play(nu.id);
  logoUrl().then(u => { if (!u) return; const img = new Image(); img.className = "hero-logo"; img.alt = lib.title; img.onload = () => $(".hero-mark", hero).replaceChildren(img); img.src = u; }).catch(() => {});
  page.append(hero);

  const bl = birlikteSection();
  if (bl) page.append(bl);

  const cont = inProgress();
  if (cont.length) page.append(shelf("İzlemeye devam et", cont, { cont: true }));
  const upcoming = (() => { const i = eps.indexOf(nu); return eps.slice(i + 1).filter(e => !watched(e)).slice(0, 14); })();
  if (upcoming.length) page.append(shelf("Sıradaki bölümler", upcoming));
  lib.shelves.forEach(s => page.append(shelf(lib.shelves.length > 1 ? s.title : "Tüm bölümler", s.eps, { all: true })));
  view.replaceChildren(page); reveal(page);
}
function shelf(name, eps, opts = {}) {
  const s = el("section", "shelf");
  s.innerHTML = `<h2><span>${esc(name)}</span>${opts.all ? '<a href="#/bolumler">Tümü ›</a>' : ""}</h2>`;
  const row = el("div", "row");
  eps.forEach(e => row.append(card(e, opts)));
  s.append(row);
  return s;
}

function renderEpisodes() {
  const lib = S.lib, page = el("div", "page");
  const nu = nextUp();
  if (S.season >= lib.shelves.length) S.season = 0;
  const head = el("section", "eps-head");
  head.innerHTML = `<div class="bg"></div><div class="mark"><h1>${esc(lib.title)}</h1></div>
    <div class="hero-meta">${allEps().length} Bölüm · ${allEps().filter(watched).length} izlendi</div>
    <div class="hero-actions" style="margin-top:16px"><button class="btn primary" id="ePlay">${ICON.play}${position(nu) > 5000 && !watched(nu) ? "Devam et · " : "İzle · "}${esc(title(nu))}</button></div>`;
  if (nu.thumb) setImg(new Image(), nu.thumb, 800, src => { $(".bg", head).style.backgroundImage = `url("${src}")`; });
  $("#ePlay", head).onclick = () => play(nu.id);
  logoUrl().then(u => { if (!u) return; const img = new Image(); img.className = "logo"; img.alt = lib.title; img.onload = () => $(".mark", head).replaceChildren(img); img.src = u; }).catch(() => {});
  page.append(head);
  if (lib.shelves.length > 1) {
    const ss = el("div", "seasons");
    lib.shelves.forEach((s, i) => { const b = el("button", i === S.season ? "on" : "", esc(s.title)); b.onclick = () => { S.season = i; renderEpisodes(); }; ss.append(b); });
    page.append(ss);
  }
  const list = el("div", "ep-list");
  lib.shelves[S.season].eps.forEach(e => list.append(epRow(e)));
  page.append(list);
  view.replaceChildren(page); reveal(page);
}
function epRow(e, opts = {}) {
  const r = el("div", "ep reveal" + (opts.now ? " now" : ""));
  const d = durationMs(e), p = position(e), w = watched(e);
  const sub = [d ? minutes(d) : "", w ? '<span class="w">İzlendi</span>' : p > 5000 && d ? `${minutes(d - p)} kaldı` : ""].filter(Boolean).join(" · ");
  r.innerHTML = `<div class="thumb"><img alt=""><span class="play">${ICON.play}</span>
    ${p > 5000 && d && !w ? `<span class="prog"><i style="width:${Math.min(100, p / d * 100)}%"></i></span>` : ""}
    ${w ? `<span class="check">${ICON.check}</span>` : ""}</div>
    <div><b>${esc(title(e))}</b><div class="sub">${sub}</div></div>
    ${opts.panel ? "" : `<button class="icon-btn more" title="Seçenekler">${ICON.more}</button>`}`;
  setImg($("img", r), e.thumb, e.cover ? 480 : 320);
  r.onclick = ev => { if (ev.target.closest(".more")) return; opts.onPick ? opts.onPick(e) : play(e.id); };
  const more = $(".more", r);
  if (more) more.onclick = ev => { ev.stopPropagation(); menu(more, [
    [w ? "İzlenmedi olarak işaretle" : "İzlendi olarak işaretle", () => { touch(e.id, { w: !w, p: 0 }); render(); }],
    ["Baştan oynat", () => { touch(e.id, { p: 0, w: false }); play(e.id); }],
  ]); };
  return r;
}
function menu(anchor, items) {
  document.querySelectorAll(".menu").forEach(m => m.remove());
  const m = el("div", "menu");
  items.forEach(([t, fn]) => { const b = el("button", "", esc(t)); b.onclick = () => { m.remove(); fn(); }; m.append(b); });
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  m.style.top = Math.min(innerHeight - m.offsetHeight - 10, r.bottom + 6) + "px";
  m.style.left = Math.max(10, r.right - m.offsetWidth) + "px";
  setTimeout(() => document.addEventListener("click", () => m.remove(), { once: true }));
}
let toastTimer = 0;
function toast(text, action, fn) {
  const t = $("#toast"); t.hidden = false; t.innerHTML = `<span>${esc(text)}</span>`;
  if (action) { const b = el("button", "", esc(action)); b.onclick = () => { t.hidden = true; fn(); }; t.append(b); }
  clearTimeout(toastTimer); if (!action) toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}

// ---------- Oynatıcı ----------
const P = $("#player"), V = $("#video");
const player = { open: false, ep: null, lastSave: 0, upTimer: 0, upStart: 0, raf: 0, idleT: 0, seeking: false };
let swReady = null;
function ensureSW() {
  if (swReady) return swReady;
  swReady = navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(() => navigator.serviceWorker.ready).then(() => {
    if (navigator.serviceWorker.controller) return;
    return new Promise(r => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));
  });
  return swReady;
}
function streamUrl(e) {
  // Video isteklerine Google oturumunu servis çalışanı (sw.js) ekler; anahtar sayfadan dışarı çıkmaz.
  return `stream/${e.id}?t=${encodeURIComponent(S.token)}&s=${e.size || 0}`;
}
function play(id) { location.hash = "#/izle/" + id; }
async function openPlayer(id) {
  const eps = allEps(), e = eps.find(x => x.id === id);
  if (!e) { location.hash = "#/"; return; }
  if (S.exp < Date.now() + 60000) { signIn(false); return; }
  await ensureSW();
  player.open = true; player.ep = e;
  hideUpNext(); $("#toast").hidden = true;
  P.hidden = false; document.body.style.overflow = "hidden";
  $("#pSeries").textContent = S.lib.title; $("#pEp").textContent = title(e);
  const i = eps.indexOf(e); $("#pNext").hidden = i >= eps.length - 1;
  S.last = { id: e.id, t: Date.now() }; touchRecent(e.id);
  const start = !watched(e) && position(e) > 5000 ? position(e) / 1000 : 0;
  spinner(true);
  V.src = streamUrl(e);
  V.currentTime = start;
  V.play().catch(() => {});
  S.durumAt = 0; durumWrite(true);
  wake();
  try { if (!document.fullscreenElement && matchMedia("(pointer:coarse)").matches) await P.requestFullscreen(); } catch (_) {}
  renderPanel();
}
function touchRecent(id) { S.prog[id] = Object.assign({}, item(id), { r: Date.now() }); saveLocal(); schedulePush(); }
function closePlayer(fromRoute) {
  if (!player.open) return;
  savePos(true); durumWrite(true);
  V.pause(); V.removeAttribute("src"); V.load();
  hideUpNext(); $("#pPanel").hidden = true;
  player.open = false; P.hidden = true; document.body.style.overflow = "";
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  sync();
  if (!fromRoute) history.length > 1 ? history.back() : (location.hash = "#/");
  else render();
}
function savePos(force) {
  const e = player.ep; if (!e || !V.duration || !isFinite(V.duration)) return;
  const pos = Math.round(V.currentTime * 1000), dur = Math.round(V.duration * 1000);
  const cur = item(e.id);
  if (dur > 0 && pos > dur * DONE) { if (!cur.w) touch(e.id, { w: true, p: 0, d: dur }); return; }
  // Konum değişmediyse kaydın saatine dokunma: başka cihazdaki daha yeni ilerlemeyi ezmesin
  if (Math.abs((cur.p || 0) - pos) < 1500) return;
  touch(e.id, { p: pos, d: dur });
}
function spinner(on) { $("#pSpin").classList.toggle("on", on); }
function wake() {
  P.classList.remove("idle"); clearTimeout(player.idleT);
  player.idleT = setTimeout(() => { if (!V.paused && !$("#pBar").classList.contains("drag") && $("#pPanel").hidden) P.classList.add("idle"); }, 2600);
}
function paintBar() {
  const d = V.duration || 0, t = V.currentTime || 0;
  if (!player.seeking) { $("#pFill").style.width = d ? t / d * 100 + "%" : 0; $("#pKnob").style.left = d ? t / d * 100 + "%" : 0; }
  $("#pTime").textContent = clock(t); $("#pDur").textContent = d ? "-" + clock(d - t) : "0:00";
  let b = 0; for (let i = 0; i < V.buffered.length; i++) if (V.buffered.start(i) <= t + 1) b = Math.max(b, V.buffered.end(i));
  $("#pBuf").style.width = d ? b / d * 100 + "%" : 0;
}
V.addEventListener("timeupdate", () => {
  paintBar();
  if (Date.now() - player.lastSave > 5000) { player.lastSave = Date.now(); savePos(false); durumWrite(false); }
});
V.addEventListener("loadedmetadata", paintBar);
V.addEventListener("progress", paintBar);
V.addEventListener("waiting", () => spinner(true));
V.addEventListener("playing", () => { spinner(false); P.classList.add("playing"); wake(); });
V.addEventListener("canplay", () => spinner(false));
V.addEventListener("pause", () => { P.classList.remove("playing"); P.classList.remove("idle"); savePos(true); sync(); });
V.addEventListener("ended", () => { savePos(true); showUpNext(); });
V.addEventListener("error", () => {
  if (!player.open || !V.getAttribute("src")) return;
  spinner(false);
  toast("Video açılamadı. İnternet bağlantını ya da Google oturumunu kontrol et.", "Tekrar dene", async () => {
    const t = V.currentTime; if (S.exp < Date.now() + 60000) { signIn(false); return; }
    V.src = streamUrl(player.ep); V.currentTime = t; V.play().catch(() => {});
  });
});
V.addEventListener("volumechange", () => P.classList.toggle("muted", V.muted || V.volume === 0));

function togglePlay() { if (V.paused) V.play().catch(() => {}); else V.pause(); }
function seekBy(s) { V.currentTime = Math.max(0, Math.min((V.duration || 0) - 1, V.currentTime + s)); wake(); }
$("#pPlay").onclick = togglePlay;
$("#pBack10").onclick = () => seekBy(-10);
$("#pFwd10").onclick = () => seekBy(10);
$("#pBack").onclick = () => closePlayer(false);
$("#pMute").onclick = () => { V.muted = !V.muted; };
$("#pFull").onclick = () => document.fullscreenElement ? document.exitFullscreen() : P.requestFullscreen().catch(() => {});
$("#pNext").onclick = () => goNext();
$("#pList").onclick = () => { const p = $("#pPanel"); p.hidden = !p.hidden; if (!p.hidden) { renderPanel(); const n = $(".ep.now", p); n && n.scrollIntoView({ block: "center" }); } wake(); };
$("#pPanelClose").onclick = () => { $("#pPanel").hidden = true; };
V.addEventListener("click", () => { if (!$("#pPanel").hidden) { $("#pPanel").hidden = true; return; } togglePlay(); wake(); });
V.addEventListener("dblclick", () => $("#pFull").click());
P.addEventListener("mousemove", wake);
P.addEventListener("touchstart", wake, { passive: true });

(function seekBar() {
  const bar = $("#pBar"), bub = $("#pBubble");
  const frac = ev => { const r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); };
  const show = f => { bub.style.left = f * 100 + "%"; bub.textContent = clock(f * (V.duration || 0)); };
  bar.addEventListener("pointermove", ev => { show(frac(ev)); if (player.seeking) { const f = frac(ev); $("#pFill").style.width = $("#pKnob").style.left = f * 100 + "%"; } });
  bar.addEventListener("pointerdown", ev => { player.seeking = true; bar.classList.add("drag"); bar.setPointerCapture(ev.pointerId); const f = frac(ev); show(f); $("#pFill").style.width = $("#pKnob").style.left = f * 100 + "%"; wake(); });
  const end = ev => {
    if (!player.seeking) return; player.seeking = false; bar.classList.remove("drag");
    const d = V.duration || 0; if (d) V.currentTime = Math.min(frac(ev) * d, d - 1);
    hideUpNext(); wake();
  };
  bar.addEventListener("pointerup", end); bar.addEventListener("pointercancel", end);
})();

function nextEp() { const eps = allEps(), i = eps.indexOf(player.ep); return i >= 0 ? eps[i + 1] : null; }
function goNext() { const n = nextEp(); if (n) { hideUpNext(); location.replace("#/izle/" + n.id); } }
function showUpNext() {
  const n = nextEp(); if (!n) { P.classList.remove("idle"); return; }
  const u = $("#upNext"); u.hidden = false; P.classList.remove("idle");
  $("#unTitle").textContent = title(n);
  const th = $("#unThumb"); th.style.backgroundImage = "";
  if (n.thumb) setImg(new Image(), n.thumb, 480, src => { th.style.backgroundImage = `url("${src}")`; });
  player.upStart = performance.now();
  const fill = $("#unFill");
  const step = now => {
    const f = Math.min(1, (now - player.upStart) / UPNEXT_MS);
    fill.style.width = f * 100 + "%";
    if (f >= 1) { goNext(); return; }
    player.raf = requestAnimationFrame(step);
  };
  cancelAnimationFrame(player.raf); player.raf = requestAnimationFrame(step);
}
function hideUpNext() { cancelAnimationFrame(player.raf); $("#upNext").hidden = true; $("#unFill").style.width = 0; }
$("#unPlay").onclick = goNext;
$("#unCancel").onclick = () => { hideUpNext(); };
function renderPanel() {
  const list = $("#pPanelList"); list.replaceChildren();
  allEps().forEach(e => { const r = epRow(e, { panel: true, now: player.ep && e.id === player.ep.id, onPick: x => { $("#pPanel").hidden = true; location.replace("#/izle/" + x.id); } }); r.classList.add("in"); list.append(r); });
}
document.addEventListener("keydown", ev => {
  if (!player.open || ev.target.closest("input,textarea")) return;
  const k = ev.key;
  if (k === " " || k === "k") { ev.preventDefault(); togglePlay(); }
  else if (k === "ArrowLeft" || k === "j") seekBy(-10);
  else if (k === "ArrowRight" || k === "l") seekBy(10);
  else if (k === "f") $("#pFull").click();
  else if (k === "m") V.muted = !V.muted;
  else if (k === "n") goNext();
  else if (k === "Escape" && !document.fullscreenElement) { if (!$("#pPanel").hidden) $("#pPanel").hidden = true; else closePlayer(false); }
  wake();
});

// ---------- Başlangıç ----------
function loginScreen(msg) {
  $("#tabs").hidden = true; $("#refresh").hidden = true; $("#account").hidden = true; $("#sync").hidden = true;
  const page = el("div", "login page");
  page.innerHTML = `<div class="login-box">${LOGO_SVG}<h1>DİZİM</h1>
    <p>${msg ? esc(msg) : "Dizini kaldığın yerden izlemek için Google hesabınla giriş yap."}</p>
    <button class="btn primary" id="lBtn">Google ile giriş yap</button>
    <small>İzleme ilerlemen telefondaki Dizim uygulamasıyla aynı hesapta eşitlenir.</small></div>`;
  view.replaceChildren(page);
  $("#lBtn").onclick = () => signIn(true);
  hideSplash();
}
async function loadUser() {
  try {
    const u = (await (await api("https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)")).json()).user;
    S.user = u; if (u.emailAddress) { S.hint = u.emailAddress; localStorage.setItem("dz_hint", u.emailAddress); }
    const a = $("#account"); a.hidden = false; a.title = `${u.displayName} (${u.emailAddress})`;
    a.innerHTML = u.photoLink ? `<img src="${esc(u.photoLink)}" alt="" referrerpolicy="no-referrer">` : esc((u.displayName || "?")[0]);
    a.onclick = () => menu(a, [[u.emailAddress, () => {}], ["Çıkış yap", signOut]]);
  } catch (_) {}
}
async function refreshLib(spin) {
  const b = $("#refresh"); if (spin) b.classList.add("spin");
  try {
    const lib = await fetchLibrary();
    S.lib = lib; localStorage.setItem("dz_lib", JSON.stringify(lib));
  } catch (e) { if (!S.lib) throw e; toast("Liste yenilenemedi: " + e.message); }
  finally { b.classList.remove("spin"); }
}
async function afterLogin() {
  $("#tabs").hidden = false; $("#refresh").hidden = false; $("#sync").hidden = false;
  if (S.lib) render();
  loadUser().then(() => durumPull()).then(ch => { if (ch && route() === "/" && !player.open) render(); }).catch(() => {});
  try { await Promise.all([refreshLib(false), sync()]); }
  catch (e) { view.innerHTML = `<div class="empty page"><b>Bağlanılamadı</b>${esc(e.message)}<button class="btn primary" onclick="location.reload()">Tekrar dene</button></div>`; hideSplash(); return; }
  render(); hideSplash();
  ensureSW().catch(() => {});
}
function hideSplash() { const s = $("#splash"); s.classList.add("out"); setTimeout(() => s.remove(), 600); }

$("#refresh").onclick = async () => { await refreshLib(true); await sync(); render(); };
window.addEventListener("hashchange", render);
window.addEventListener("scroll", () => $("#top").classList.toggle("solid", scrollY > 40), { passive: true });
document.addEventListener("visibilitychange", () => {
  if (!S.token) return;
  if (document.hidden) { if (player.open) savePos(true); if (S.dirty) sync(); }
  else if (!player.open) { pullAndRender(); durumPull().then(ch => { if (ch && route() === "/" && !player.open) render(); }); }
});
window.addEventListener("pagehide", () => { if (player.open) savePos(true); });
setInterval(() => { if (S.token && !document.hidden && !player.open) pullAndRender(); }, 60000);
// "Birlikte izleme": diğer kişinin o anki bölümünü sık sık yokla (ana ekrandaysa tazele)
setInterval(() => {
  if (!S.token || document.hidden) return;
  durumPull().then(ch => { if (ch && route() === "/" && !player.open) render(); });
}, 30000);

(async () => {
  if (!("serviceWorker" in navigator)) { loginScreen("Bu tarayıcı video oynatmayı desteklemiyor. Chrome, Edge ya da Safari'nin güncel sürümünü kullan."); return; }
  try {
    const a = initAuth();
    if (a.redirecting) return;
    sessionStorage.removeItem("dz_silent");
    if (a.ok) await afterLogin(); else loginScreen(a.error ? "Giriş tamamlanmadı: " + a.error : null);
  } catch (e) { loginScreen(e.message); }
})();
})();
