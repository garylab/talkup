// TalkUp service worker.
//
// The app is server-rendered behind auth now, so navigations are NEVER cached —
// a stale authed page after sign-out would be both wrong and a privacy leak.
// We only cache immutable build assets and icons, which makes the PWA shell
// load fast offline-ish without ever serving someone else's HTML.
//
// Bump CACHE_VERSION to invalidate the asset cache.
const CACHE_VERSION = 'v23';
const CACHE_NAME = `talkup-${CACHE_VERSION}`;

const PRECACHE_URLS = ['/icons/icon.svg'];

self.addEventListener('install', (event) => {
  console.log(`[SW] Installing ${CACHE_NAME}`);
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(PRECACHE_URLS).catch((err) => {
        console.log('[SW] Cache addAll error:', err);
      })
    )
  );
  // No skipWaiting() — the app shows an "update available" banner and the user
  // decides when to activate (see useServiceWorker).
});

self.addEventListener('activate', (event) => {
  console.log(`[SW] Activating ${CACHE_NAME}`);
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((n) => n.startsWith('talkup-') && n !== CACHE_NAME)
            .map((n) => caches.delete(n))
        )
      )
      .then(() => self.clients.matchAll())
      .then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: 'SW_UPDATED', version: CACHE_VERSION });
        }
      })
  );
  self.clients.claim();
});

// Only same-origin GETs for static assets are cached. Everything else —
// navigations, /api/*, auth — goes straight to the network.
function isCacheableAsset(request) {
  if (request.method !== 'GET') return false;
  if (!request.url.startsWith('http')) return false;
  if (request.mode === 'navigate') return false;
  if (request.headers.get('accept')?.includes('text/html')) return false;

  const url = new URL(request.url);
  if (url.origin !== location.origin) return false;
  if (url.pathname.startsWith('/api/')) return false;

  return url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/');
}

self.addEventListener('fetch', (event) => {
  if (!isCacheableAsset(event.request)) return;

  // Stale-while-revalidate for build assets.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fetching = fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => cached);

      return cached || fetching;
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
