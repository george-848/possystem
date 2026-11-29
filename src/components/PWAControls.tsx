import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  getOfflineSalesQueue,
  OFFLINE_QUEUE_UPDATED_EVENT,
} from '../lib/offlineQueue';
import { useAuth } from '../contexts/AuthContext';

export function PWAInstallButton() {
  const { canInstall, promptInstall } = usePWAInstall();
  const [installing, setInstalling] = useState(false);

  if (!canInstall) return null;

  const handleInstall = async () => {
    setInstalling(true);
    try {
      await promptInstall();
    } finally {
      setInstalling(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleInstall}
      disabled={installing}
      title="Install offline-ready desktop or mobile POS app"
      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-medium hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors cursor-pointer disabled:opacity-60"
    >
      <Download className="w-3.5 h-3.5" />
      <span>{installing ? 'Installing...' : 'Install App'}</span>
    </button>
  );
}

export function OfflineSyncBanner({
  onSyncNow,
  syncing = false,
}: {
  onSyncNow?: () => Promise<void>;
  syncing?: boolean;
}) {
  const { userProfile } = useAuth();
  const isOnline = useOnlineStatus();
  const orgId = userProfile?.organizationId || '';
  const [queuedCount, setQueuedCount] = useState(0);

  useEffect(() => {
    const refresh = () => {
      setQueuedCount(orgId ? getOfflineSalesQueue(orgId).length : 0);
    };
    refresh();
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [orgId]);

  if (isOnline && queuedCount === 0) return null;

  return (
    <div
      className={`border-b px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
        !isOnline
          ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200'
          : 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-200 dark:border-indigo-800/70 text-indigo-900 dark:text-indigo-200'
      }`}
    >
      <div className="flex items-center gap-2 font-medium">
        {!isOnline ? (
          <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : (
          <Wifi className="w-3.5 h-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
        )}
        {!isOnline ? (
          <span>
            Offline Mode Active — POS catalog cached locally. Checkouts queue
            safely and sync automatically on reconnect.
          </span>
        ) : (
          <span>
            {queuedCount} offline POS transaction{queuedCount === 1 ? '' : 's'}{' '}
            queued for server sync.
          </span>
        )}
      </div>

      <div className="flex items-center gap-3 tabular-nums">
        {queuedCount > 0 && (
          <span className="font-mono font-semibold">
            {queuedCount} queued
          </span>
        )}
        {isOnline && queuedCount > 0 && onSyncNow && (
          <button
            type="button"
            onClick={() => void onSyncNow()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white font-medium transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Sync Queue Now'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
