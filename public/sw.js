/* =========================================================
   HOTEL XPERIENCE — Progressive Web App Service Worker
   ========================================================= */

const CACHE_VERSION = '__HX_CACHE_VERSION__';
const APP_CACHE = `hx-app-${CACHE_VERSION}`;
const MEDIA_CACHE = 'hx-media-v1';
const FONTS_CACHE = 'hx-fonts-v1';

const PRECACHE_ASSETS = /* __HX_PRECACHE_ASSETS_START__ */ [] /* __HX_PRECACHE_ASSETS_END__ */;

const MUTABLE_SHELL_URLS = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.webmanifest',
];

const STATIC_ICON_URLS = [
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
  return Array.from(new Set([...MUTABLE_SHELL_URLS, ...STATIC_ICON_URLS, ...injected]));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE);
      const urls = getPrecacheList();
      await Promise.all(
        urls.map(async (url) => {
          try {
            const isMutable = MUTABLE_SHELL_URLS.includes(url);
            const req = isMutable ? new Request(url, { cache: 'reload' }) : new Request(url);
            const res = await fetch(req);
            if (res.ok) {
              await cache.put(url, res);
            }
          } catch {
            // Individual non-critical asset failure shouldn't fail SW install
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

async function fetchWithTimeout(request, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getOfflineFallbackResponse() {
  const cache = await caches.open(APP_CACHE);
  const exact = await cache.match('/offline.html', { ignoreSearch: true });
  if (exact) return exact;

  const anyMatch = await caches.match('/offline.html', { ignoreSearch: true });
  if (anyMatch) return anyMatch;

  return new Response(
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline — HOTEL XPERIENCE</title></head><body style="font-family:sans-serif;background:#F8F7F1;color:#292C26;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center"><div><h1>You are offline</h1><p>Live hotel availability, authentication, and bookings require an internet connection.</p><button onclick="window.location.reload()" style="margin-top:16px;padding:12px 24px;border-radius:999px;border:none;background:#244638;color:#fff;font-weight:600;cursor:pointer">Try Again</button></div></body></html>',
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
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

  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Preserve live Supabase & API integrity — never intercept or fake backend responses
  if (isSupabaseOrBackendRequest(url)) return;

  // Never intercept sw.js itself
  if (url.origin === self.location.origin && url.pathname === '/sw.js') return;

  if (isGoogleFontRequest(url)) {
    event.respondWith(staleWhileRevalidate(request, FONTS_CACHE));
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Navigation requests (including uncached routes): Network-first with timeout -> branded offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetchWithTimeout(request, 6000);
          if (networkResponse && networkResponse.ok) {
            return networkResponse;
          }
          if (networkResponse && networkResponse.status >= 500) {
            return await getOfflineFallbackResponse();
          }
          return networkResponse;
        } catch {
          return await getOfflineFallbackResponse();
        }
      })()
    );
    return;
  }

  // Immutable Vite hashed bundles (/assets/*): Cache-first
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request, APP_CACHE));
    return;
  }

  // PWA icons, splash screens, logo, and offline.html: Cache-first
  if (
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/splash/') ||
    url.pathname === '/logo.jpg' ||
    url.pathname === '/offline.html'
  ) {
    event.respondWith(cacheFirst(request, APP_CACHE));
    return;
  }

  // Static property & editorial images: Stale-While-Revalidate
  if (url.pathname.startsWith('/images/')) {
    event.respondWith(staleWhileRevalidate(request, MEDIA_CACHE));
    return;
  }

  if (url.pathname === '/manifest.webmanifest') {
    event.respondWith(staleWhileRevalidate(request, APP_CACHE));
  }
});
