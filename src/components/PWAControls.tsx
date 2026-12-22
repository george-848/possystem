import React, { useState } from 'react';
import { Download, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useEntitlements } from '../contexts/EntitlementContext';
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
  const { userProfile, organization, isSuperAdmin, hasPermission } = useAuth();
  const { isPlatformAdmin } = useEntitlements();
  const orgId = organization?.organizationId || userProfile?.organizationId || '';
  const canViewOrgOfflineTerminals =
    Boolean(orgId) &&
    (isSuperAdmin ||
      isPlatformAdmin ||
      hasPermission('cashSessions.approve') ||
      hasPermission('sales.approve') ||
      hasPermission('reports.view'));
  const {
    isOnline,
    queuedCount,
    offlineTerminals,
    offlineTerminalCount,
    shiftGroups,
    branchGroups,
  } = useOfflineQueueState(orgId || undefined, {
    includeAllOrgs: false,
    includeRemoteTerminals: canViewOrgOfflineTerminals,
  });

  if (isOnline && queuedCount === 0 && offlineTerminalCount === 0) return null;

  const offlineOnlyTerminals = offlineTerminals.filter((t) => !t.isOnline);
  const offlineBranchSummary =
    offlineOnlyTerminals.length > 0
      ? ` (${Array.from(
          new Set(
            offlineOnlyTerminals.map(
              (t) => `${t.branchName || t.branchCode || t.branchId} · ${t.userName || 'Cashier'}`
            )
          )
        )
          .slice(0, 3)
          .join(', ')}${offlineOnlyTerminals.length > 3 ? ` +${offlineOnlyTerminals.length - 3} more` : ''})`
      : '';

  const shiftContextNote =
    shiftGroups.length > 0
      ? ` (${shiftGroups.length} cashier shift${shiftGroups.length === 1 ? '' : 's'} across ${Math.max(1, branchGroups.length)} branch${branchGroups.length === 1 ? '' : 'es'} waiting to sync)`
      : offlineBranchSummary;

  const showOfflineVisual = !isOnline || offlineTerminalCount > 0;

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
            Offline Mode Active — Live shift visibility is paused{shiftContextNote}. Checkouts queue safely and sync once internet returns.
          </span>
        ) : offlineTerminalCount > 0 ? (
          <span>
            {offlineTerminalCount} Cashier Terminal{offlineTerminalCount === 1 ? '' : 's'} Offline — Live shift visibility is paused{shiftContextNote} and waiting for sync.
          </span>
        ) : syncing ? (
          <span>
            Connection restored — automatically syncing {queuedCount} queued POS
            transaction{queuedCount === 1 ? '' : 's'}...
          </span>
        ) : (
          <span>
            {queuedCount} offline POS transaction{queuedCount === 1 ? '' : 's'}{' '}
            queued{shiftContextNote} — live shift totals update once sync completes.
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 tabular-nums">
        <span className="font-mono font-semibold">
          {!isOnline
            ? `Offline · ${queuedCount} queued`
            : offlineTerminalCount > 0
              ? `${offlineTerminalCount} offline · ${queuedCount} queued`
              : `${queuedCount} queued`}
        </span>
      </div>
    </div>
  );
}
