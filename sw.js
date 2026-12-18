/* Dizim servis çalışanı: "stream/<dosyaKimliği>?t=<jeton>&s=<boyut>" isteklerini Google Drive'a
   Authorization başlığıyla iletir (video etiketi başlık ekleyemez).
   Drive, Content-Range başlığını tarayıcı koduna göstermediği için yanıtı aralık bilgisiyle yeniden kurar. */
const VERSION = 3;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

const BASE = new URL(self.registration.scope).pathname;

self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || !u.pathname.startsWith(BASE + "stream/")) return;
  e.respondWith(stream(u, e.request));
});

async function stream(u, req) {
  const id = u.pathname.slice((BASE + "stream/").length);
  const token = u.searchParams.get("t");
  const size = parseInt(u.searchParams.get("s") || "0", 10);
  const headers = new Headers({ Authorization: "Bearer " + token });
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get("range") || "");
  let start = 0, end = size ? size - 1 : 0;
  if (m) {
    start = parseInt(m[1], 10);
    if (m[2]) end = parseInt(m[2], 10);
    headers.set("Range", `bytes=${start}-${m[2] || ""}`);
  }
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`,
    { headers, mode: "cors", credentials: "omit", cache: "no-store" });
  if (!r.ok) return new Response(null, { status: r.status, statusText: r.statusText });
  const len = parseInt(r.headers.get("content-length") || "0", 10);
  const out = new Headers({
    "Content-Type": r.headers.get("content-type") || "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  });
  if (len) out.set("Content-Length", String(len));
  if (m && r.status === 206) {
    const last = len ? start + len - 1 : end;
    out.set("Content-Range", `bytes ${start}-${last}/${size || "*"}`);
    return new Response(r.body, { status: 206, headers: out });
  }
  return new Response(r.body, { status: 200, headers: out });
}
