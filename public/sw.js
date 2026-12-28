// VERZE se při nasazení nahradí otiskem souborů (scripts/verze.mjs).
const VERZE = 'vyvoj';
const SOUBORY = [
  '/', '/style.css', '/manifest.webmanifest',
  '/js/app.js', '/js/api.js', '/js/cas.js', '/js/data.js', '/js/model.js', '/js/napoveda.js', '/js/push.js', '/js/dom.js',
  '/js/sekce.js', '/js/vstup.js', '/js/zive.js',
  '/fonts/atkinson-latin.woff2', '/fonts/atkinson-latin-ext.woff2', '/ikony/192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERZE);
    await c.addAll(SOUBORY.map((s) => new Request(s, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERZE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (VERZE === 'vyvoj') {
    e.respondWith(fetch(e.request).catch(async () => (await caches.match(url.pathname)) ?? Response.error()));
    return;
  }
  e.respondWith(caches.match(url.pathname).then((r) => r ?? fetch(e.request)));
});

self.addEventListener('push', (e) => {
  let z = {};
  try { z = e.data.json(); } catch { /* zobrazí se obecný text */ }
  e.waitUntil(self.registration.showNotification(z.titul ?? 'Seznamy', {
    body: z.text ?? '', tag: z.tag, renotify: Boolean(z.tag) && !z.tise,
    icon: '/ikony/192.png', badge: '/ikony/odznak.png', data: { url: z.url ?? '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { url } = e.notification.data;
  e.waitUntil((async () => {
    const [okno] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!okno) return self.clients.openWindow(url);
    okno.postMessage({ url });
    return okno.focus();
  })());
});
