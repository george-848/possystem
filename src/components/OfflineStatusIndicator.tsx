import React from 'react';
import { CloudUpload, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { openOfflineQueueManager } from './OfflineQueueModal';

export interface OfflineConnectivityBadgeProps {
  isOnline: boolean;
  queuedCount: number;
  failedCount?: number;
  offlineTerminalCount?: number;
  syncing?: boolean;
  onSyncNow?: () => void;
  onManageQueue?: () => void;
  compact?: boolean;
  showWhenOnline?: boolean;
  className?: string;
}

export function OfflineConnectivityBadge({
  isOnline,
  queuedCount,
  failedCount = 0,
  syncing = false,
  onSyncNow,
  onManageQueue,
  compact = false,
  showWhenOnline = true,
  className = '',
}: OfflineConnectivityBadgeProps) {
  const handleManage = onManageQueue || openOfflineQueueManager;
  if (isOnline && queuedCount === 0 && !showWhenOnline) {
    return null;
  }

  const paddingClass = compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs';

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        title="Device is offline. Sales queue locally until connection returns."
        className={`inline-flex items-center gap-2 rounded-lg border border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/70 text-amber-950 dark:text-amber-100 font-semibold whitespace-nowrap shrink-0 shadow-2xs ${paddingClass} ${className}`}
      >
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-500 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-600 dark:bg-amber-400" />
        </span>
        <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
        <span>Offline</span>
        <span className="h-3 w-px bg-amber-300 dark:bg-amber-700/80" aria-hidden="true" />
        <span className="font-mono tabular-nums font-bold">Queue: {queuedCount}</span>
        {queuedCount > 0 && (
          <button
            type="button"
            onClick={handleManage}
            className="ml-0.5 px-2 py-0.5 rounded bg-white/90 dark:bg-slate-900/80 border border-current/20 text-[10.5px] font-semibold hover:bg-white dark:hover:bg-slate-900 transition-colors cursor-pointer"
          >
            Manage
          </button>
        )}
      </div>
    );
  }

  if (queuedCount > 0) {
    const hasFailure = failedCount > 0;
    return (
      <div
        role="status"
        aria-live="polite"
        title={
          hasFailure
            ? `${queuedCount} offline receipt(s) queued (${failedCount} need retry)`
            : `${queuedCount} offline receipt(s) waiting to sync`
        }
        className={`inline-flex items-center gap-2 rounded-lg border font-semibold whitespace-nowrap shrink-0 shadow-2xs ${
          hasFailure
            ? 'border-rose-300 dark:border-rose-700/80 bg-rose-50 dark:bg-rose-950/70 text-rose-900 dark:text-rose-100'
            : 'border-blue-300 dark:border-blue-700/80 bg-blue-50 dark:bg-blue-950/70 text-[#1D4ED8] dark:text-blue-100'
        } ${paddingClass} ${className}`}
      >
        {syncing ? (
          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0 text-[#2563EB] dark:text-blue-400" />
        ) : (
          <CloudUpload
            className={`w-3.5 h-3.5 shrink-0 ${
              hasFailure
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-[#2563EB] dark:text-blue-400'
            }`}
          />
        )}
        <span>{syncing ? 'Syncing' : hasFailure ? 'Sync Retry Needed' : 'Online'}</span>
        <span
          className={`h-3 w-px ${
            hasFailure ? 'bg-rose-300 dark:bg-rose-700' : 'bg-blue-300 dark:bg-blue-700'
          }`}
          aria-hidden="true"
        />
        <span className="font-mono tabular-nums font-bold">Pending: {queuedCount}</span>
        {onSyncNow && !syncing && (
          <button
            type="button"
            onClick={onSyncNow}
            className="ml-0.5 px-2 py-0.5 rounded bg-white/90 dark:bg-slate-900/80 border border-current/20 text-[10.5px] font-semibold hover:bg-white dark:hover:bg-slate-900 transition-colors cursor-pointer"
          >
            Sync
          </button>
        )}
        <button
          type="button"
          onClick={handleManage}
          className="px-2 py-0.5 rounded bg-white/90 dark:bg-slate-900/80 border border-current/20 text-[10.5px] font-semibold hover:bg-white dark:hover:bg-slate-900 transition-colors cursor-pointer"
        >
          Manage
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      title="Connected — online and synced."
      className={`inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/85 dark:bg-emerald-950/45 text-[#15803D] dark:text-emerald-300 font-semibold whitespace-nowrap shrink-0 ${paddingClass} ${className}`}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
      <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
      <span>Online</span>
      <span className="text-emerald-300 dark:text-emerald-700" aria-hidden="true">
        ·
      </span>
      <span className="font-mono tabular-nums">Queue: 0</span>
    </div>
  );
}
