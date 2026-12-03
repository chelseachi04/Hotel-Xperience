/**
 * Registers the PWA Service Worker in production builds and tracks
 * installability events without altering the existing UI.
 */
export function registerServiceWorker() {
  if (typeof window === 'undefined') return;

  // Capture browser install prompt cleanly for supported Android & Desktop browsers
  window.addEventListener('beforeinstallprompt', (event) => {
    window.__hxDeferredInstallPrompt = event;
  });

  window.addEventListener('appinstalled', () => {
    window.__hxDeferredInstallPrompt = null;
  });

  if (!('serviceWorker' in navigator)) return;

  if (import.meta.env.DEV) {
    // Avoid stale preview service workers interfering with Vite HMR in dev mode
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const reg of registrations) {
        reg.unregister();
      }
    }).catch(() => {});
    return;
  }

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        // Check for SW updates periodically when user returns to the app
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            registration.update().catch(() => {});
          }
        });
      })
      .catch((err) => {
        console.warn('Service worker registration failed:', err);
      });
  });
}
