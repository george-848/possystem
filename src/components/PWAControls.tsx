import React, { useState } from 'react';
import { Download, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOfflineQueueState } from '../hooks/useOfflineQueueState';
import { usePWAInstall } from '../hooks/usePWAInstall';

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
      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-300 cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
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
  const { userProfile, organization } = useAuth();
  const orgId = organization?.organizationId || userProfile?.organizationId || '';
  const {
    isOnline,
    queuedCount,
  } = useOfflineQueueState(orgId || undefined, {
    includeAllOrgs: false,
    includeRemoteTerminals: false,
  });

  if (isOnline && queuedCount === 0) return null;

  const showOfflineVisual = !isOnline;

  return (
    <div
      className={`no-print mx-3 lg:mx-5 mt-3 rounded-xl border px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 shadow-xs ${
        showOfflineVisual
          ? 'bg-amber-100/85 dark:bg-amber-950/65 border-amber-300 dark:border-amber-700/70 text-amber-950 dark:text-amber-100'
          : 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#93C5FD] dark:border-blue-700/60 text-[#1D4ED8] dark:text-blue-100'
      }`}
    >
      <div className="flex items-center gap-2 font-medium">
        {showOfflineVisual ? (
          <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : syncing ? (
          <RefreshCw className="w-3.5 h-3.5 shrink-0 text-indigo-600 dark:text-indigo-400 animate-spin" />
        ) : (
          <Wifi className="w-3.5 h-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
        )}
        {!isOnline ? (
          <span>
            Offline Mode Active — Checkouts queue safely and sync once internet returns.
          </span>
        ) : syncing ? (
          <span>
            Connection restored — automatically syncing {queuedCount} queued POS
            transaction{queuedCount === 1 ? '' : 's'}...
          </span>
        ) : (
          <span>
            {queuedCount} offline POS transaction{queuedCount === 1 ? '' : 's'} queued and waiting to sync.
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 tabular-nums">
        <span className="font-mono font-semibold">
          {!isOnline ? `Offline · ${queuedCount} queued` : `${queuedCount} queued`}
        </span>
      </div>
    </div>
  );
}
