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
      className="api-pill-btn px-3 py-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-300 cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
    >
      <Download className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
      <span>{installing ? 'Installing...' : 'Install App'}</span>
    </button>
  );
}

export function OfflineSyncBanner({
  syncing = false,
}: {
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
      className={`mx-3 lg:mx-5 mt-3 rounded-xl border px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 shadow-xs ${
        !isOnline
          ? 'bg-amber-100/85 dark:bg-amber-950/65 border-amber-300 dark:border-amber-700/70 text-amber-950 dark:text-amber-100'
          : 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#93C5FD] dark:border-blue-700/60 text-[#1D4ED8] dark:text-blue-100'
      }`}
    >
      <div className="flex items-center gap-2 font-medium">
        {!isOnline ? (
          <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : syncing ? (
          <RefreshCw className="w-3.5 h-3.5 shrink-0 text-indigo-600 dark:text-indigo-400 animate-spin" />
        ) : (
          <Wifi className="w-3.5 h-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
        )}
        {!isOnline ? (
          <span>
            Offline Mode Active — POS catalog cached locally. Checkouts queue
            safely and auto-sync automatically once internet returns.
          </span>
        ) : syncing ? (
          <span>
            Connection restored — automatically syncing {queuedCount} queued POS
            transaction{queuedCount === 1 ? '' : 's'}...
          </span>
        ) : (
          <span>
            {queuedCount} offline POS transaction{queuedCount === 1 ? '' : 's'}{' '}
            queued — auto-syncing automatically when server connection is ready.
          </span>
        )}
      </div>

      {queuedCount > 0 && (
        <div className="flex items-center gap-2 tabular-nums">
          <span className="font-mono font-semibold">
            {queuedCount} queued
          </span>
        </div>
      )}
    </div>
  );
}
