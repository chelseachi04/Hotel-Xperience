import { useState, useEffect, useCallback } from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';
import './OfflineBanner.css';

export default function OfflineBanner() {
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => setIsOffline(false);

    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  const handleRetry = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch(`/manifest.webmanifest?ping=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
      });
      if (res.ok) {
        setIsOffline(false);
        window.location.reload();
        return;
      }
    } catch {
      setIsOffline(true);
    } finally {
      setChecking(false);
    }
  }, []);

  if (!isOffline) return null;

  return (
    <div className="hx-offline-banner" role="status" aria-live="polite">
      <div className="hx-offline-banner__inner container">
        <div className="hx-offline-banner__msg">
          <WifiOff size={16} className="hx-offline-banner__icon" />
          <span>
            You are offline. Live hotel search, sign-in, and bookings require an internet connection.
          </span>
        </div>
        <button
          type="button"
          className="hx-offline-banner__retry"
          onClick={handleRetry}
          disabled={checking}
        >
          <RefreshCw size={13} className={checking ? 'hx-spin' : ''} />
          <span>{checking ? 'Checking...' : 'Retry'}</span>
        </button>
      </div>
    </div>
  );
}
