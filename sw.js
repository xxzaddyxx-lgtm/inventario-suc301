/* SERVICE WORKER · INVENTARIO SUC. 301 — funcionamiento sin conexión
 * · Interfaz y catálogo: se guardan al instalar y se actualizan en segundo plano.
 * · Librerías (Excel, PDF, OCR y sus modelos de idioma): se guardan la primera vez que se usan.
 * · La API de Apps Script nunca se guarda en caché: los datos van por la cola de sync.js. */
const VERSION = 'suc301-10.1.12';
const SHELL = ['./', './index.html', './styles.css?v=10.1.12', './config.js?v=10.1.12', './catalog.js?v=10.1.12', './sync.js?v=10.1.12', './app.js?v=10.1.12', './qrcode.js?v=10.1.12', './alpha.js?v=10.1.12',
  './manifest.json', './icons/icon-192.png', './icons/icon-512.png', './icons/logo-parisina.png', './icons/logo-parisina-blanco.png', './icons/fondo-la-paz.svg'];
const CDN = ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js', 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'];
const CDN_HOSTS = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com', 'tessdata.projectnaptha.com'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(SHELL);
    await Promise.all(CDN.map(u => fetch(u, { mode: 'no-cors' }).then(r => c.put(u, r)).catch(() => null)));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

// [ALPHA 1.4.1] tocar una notificación abre (o enfoca) la app
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (all.length) { all[0].focus(); all[0].postMessage({ alphaNoti: e.notification.data || null }); return; }
    await self.clients.openWindow('./');
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('script.google.com') || url.hostname.endsWith('googleusercontent.com')) return;
  if (url.pathname.includes('/tutoriales/')) return;   // [ALPHA 1.4.1] videos: directo de internet (no se guardan)
  if (CDN_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(VERSION).then(async c => (await c.match(req)) || fetch(req).then(r => { c.put(req, r.clone()); return r; })));
    return;
  }
  if (url.origin === self.location.origin) {
    e.respondWith(caches.open(VERSION).then(async c => {
      const cached = await c.match(req, { ignoreSearch: req.mode === 'navigate' });
      const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => null);
      return cached || (await net) || (req.mode === 'navigate' ? c.match('./index.html') : Response.error());
    }));
  }
});
