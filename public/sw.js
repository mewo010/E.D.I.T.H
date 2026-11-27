/*
 * E.D.I.T.H. service worker.
 *
 * Goals: an installable standalone shell that opens instantly and shows a
 * real "offline" state instead of a browser error. Navigations are network
 * first (the app is API-driven), static assets are cached, and API calls are
 * never cached. No push subscription is registered — there is no push service
 * in this build, so notifications are raised by the running app.
 */
const SHELL_CACHE = 'edith-shell-v2';
const ASSET_CACHE = 'edith-assets-v2';
const SHELL = ['/m', '/manifest.webmanifest', '/edith.svg', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SHELL_CACHE && key !== ASSET_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never serve API data or screenshots from a cache.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/healthz')) return;
  // Never cache the dev server's modules: HMR must always reach the network.
  if (url.pathname.startsWith('/src/') || url.pathname.startsWith('/@') || /\.(tsx?|jsx?)$/.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put('/m', copy)).catch(() => undefined);
          return response;
        })
        .catch(async () => {
          const cached = await caches.match('/m');
          return (
            cached ||
            new Response(
              '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#030914;color:#8fd6ea;font-family:system-ui;display:grid;place-items:center;height:100vh"><div style="text-align:center"><h1 style="font-weight:400;letter-spacing:.2em">E.D.I.T.H.</h1><p style="opacity:.7;font-size:13px">Offline — the desktop is unreachable.</p></div></body>',
              { headers: { 'Content-Type': 'text/html' } },
            )
          );
        }),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached || Response.error()),
    ),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/m';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => client.url.includes('/m'));
      if (existing) return existing.focus();
      return self.clients.openWindow(target);
    }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});
