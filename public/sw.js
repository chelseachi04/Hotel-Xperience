/* =========================================================
   HOTEL XPERIENCE — Progressive Web App Service Worker
   ========================================================= */

const CACHE_VERSION = '__HX_CACHE_VERSION__';
const APP_CACHE = `hx-app-${CACHE_VERSION}`;
const MEDIA_CACHE = 'hx-media-v1';
const FONTS_CACHE = 'hx-fonts-v1';

const PRECACHE_ASSETS = /* __HX_PRECACHE_ASSETS_START__ */ [] /* __HX_PRECACHE_ASSETS_END__ */;

const ESSENTIAL_STATIC_URLS = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.webmanifest',
  '/logo.jpg',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/icons/icon-maskable-192x192.png',
  '/icons/icon-maskable-512x512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-32x32.png',
  '/icons/favicon-16x16.png',
];

function getPrecacheList() {
  const injected = Array.isArray(PRECACHE_ASSETS) ? PRECACHE_ASSETS : [];
  return Array.from(new Set([...ESSENTIAL_STATIC_URLS, ...injected]));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE);
      const urls = getPrecacheList();
      await Promise.all(
        urls.map(async (url) => {
          try {
            const req = new Request(url, { cache: 'reload' });
            const res = await fetch(req);
            if (res.ok) {
              await cache.put(url, res);
            }
          } catch {
            // Individual asset failure shouldn't brick SW installation in dev mode
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('hx-app-') && key !== APP_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isSupabaseOrBackendRequest(url) {
  return (
    url.hostname.endsWith('.supabase.co') ||
    url.hostname.endsWith('.supabase.in') ||
    url.pathname.startsWith('/api/')
  );
}

function isGoogleFontRequest(url) {
  return (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  );
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && response.ok && response.type === 'basic') {
    cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then((response) => {
      if (response && (response.ok || response.type === 'opaque')) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    return cached;
  }

  const networkResponse = await networkPromise;
  if (networkResponse) {
    return networkResponse;
  }

  return Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only handle GET requests
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Only handle http/https
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Never intercept or cache Supabase / API calls — preserve live backend integrity
  if (isSupabaseOrBackendRequest(url)) return;

  // Never cache the service worker script itself
  if (url.origin === self.location.origin && url.pathname === '/sw.js') return;

  // Google Fonts: Stale-While-Revalidate
  if (isGoogleFontRequest(url)) {
    event.respondWith(staleWhileRevalidate(request, FONTS_CACHE));
    return;
  }

  // Only handle same-origin requests from here on
  if (url.origin !== self.location.origin) return;

  // Navigation requests: Network-first with offline fallback page
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          return networkResponse;
        } catch {
          const cache = await caches.open(APP_CACHE);
          const offlineFallback = await cache.match('/offline.html');
          if (offlineFallback) {
            return offlineFallback;
          }
          return new Response(
            '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline — HOTEL XPERIENCE</title></head><body style="font-family:sans-serif;background:#F8F7F1;color:#292C26;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center"><div><h1>You are offline</h1><p>Please check your internet connection and try again.</p></div></body></html>',
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        }
      })()
    );
    return;
  }

  // Vite hashed build assets (/assets/*): Cache-first
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request, APP_CACHE));
    return;
  }

  // PWA icons & splash assets: Cache-first
  if (url.pathname.startsWith('/icons/') || url.pathname.startsWith('/splash/') || url.pathname === '/logo.jpg') {
    event.respondWith(cacheFirst(request, APP_CACHE));
    return;
  }

  // Static property & editorial images: Stale-While-Revalidate
  if (url.pathname.startsWith('/images/')) {
    event.respondWith(staleWhileRevalidate(request, MEDIA_CACHE));
    return;
  }

  // Manifest & remaining static assets: Stale-While-Revalidate
  if (url.pathname === '/manifest.webmanifest') {
    event.respondWith(staleWhileRevalidate(request, APP_CACHE));
  }
});
