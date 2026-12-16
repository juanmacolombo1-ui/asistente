// Service worker simple: guarda la app para que abra rápido.
// Los datos siempre vienen frescos de Supabase (no se cachean).
const VERSION = "asistente-v3";
const ARCHIVOS = ["./", "index.html", "styles.css", "app.js", "config.js", "lib/parse.js", "lib/tiempo.js", "icon.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Primero la red (para tener siempre la última versión); si no hay señal, lo guardado
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      const copia = r.clone();
      caches.open(VERSION).then((c) => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request)),
  );
});

// ---------------------------------------------------------------------
// Notificaciones (Web Push)
// ---------------------------------------------------------------------
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { titulo: "Asistente", cuerpo: e.data?.text() ?? "" }; }
  e.waitUntil(self.registration.showNotification(d.titulo || "Asistente", {
    body: d.cuerpo || "",
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: d.tag,                       // los resúmenes se reemplazan en vez de apilarse
    renotify: !!d.tag,
    requireInteraction: (d.acciones || []).length > 0,
    actions: (d.acciones || []).map((a) => ({ action: a.action, title: a.title })),
    data: d,
  }));
});

self.addEventListener("notificationclick", (e) => {
  const d = e.notification.data || {};
  e.notification.close();
  const accion = (d.acciones || []).find((a) => a.action === e.action);

  if (accion) {
    // Botón tocado (en PC/Android): se resuelve sin abrir la app
    e.waitUntil(fetch(`${d.urlAccion}?f=${encodeURIComponent(accion.ficha)}`, { method: "POST" })
      .then((r) => r.json())
      .then((r) => r.toast && self.registration.showNotification(r.toast, { body: "", icon: "icon-192.png", tag: "ok" })
        .then(() => setTimeout(() => self.registration.getNotifications({ tag: "ok" }).then((ns) => ns.forEach((n) => n.close())), 3000)))
      .catch(() => {}));
    return;
  }

  // Toque en la notificación: abrir (o enfocar) la app en la sección correspondiente
  const url = new URL(`./#${d.seccion || "ahora"}`, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    for (const w of ws) {
      if (w.url.startsWith(self.registration.scope)) { w.navigate(url).catch(() => {}); return w.focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
