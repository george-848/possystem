import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudOff,
  Download,
  RefreshCw,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { formatDateTime, formatMoney } from '../lib/money';
import {
  buildOfflineQueueBackupJson,
  getOfflineBroadcastChannel,
  getOfflineSalesQueue,
  isOfflineStorageKeyForOrg,
  OFFLINE_QUEUE_UPDATED_EVENT,
  removeOfflineSale,
  type QueuedOfflineSale,
} from '../lib/offlineQueue';
import {
  replayOfflineSalesQueue,
  retrySingleQueuedSale,
} from '../services/offlineSyncService';
import type { Branch } from '../types/pos';
import { StatusBadge } from './ui/EnterprisePrimitives';

export const OFFLINE_QUEUE_MANAGER_OPEN_EVENT = 'skymaxpos-open-offline-queue-manager';

export function openOfflineQueueManager() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_MANAGER_OPEN_EVENT));
  }
}

interface OfflineQueueModalProps {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  organizationName?: string;
  settingId?: string;
  currencySymbol: string;
  isOnline: boolean;
  branches: Branch[];
  onNotify: (tone: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export function OfflineQueueModal({
  open,
  onClose,
  organizationId,
  organizationName,
  settingId,
  currencySymbol,
  isOnline,
  branches,
  onNotify,
}: OfflineQueueModalProps) {
  const [items, setItems] = useState<QueuedOfflineSale[]>([]);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [confirmDiscardId, setConfirmDiscardId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const branchById = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b])),
    [branches]
  );

  useEffect(() => {
    if (!open || !organizationId) {
      setItems([]);
      return;
    }
    const refresh = () => {
      const next = getOfflineSalesQueue(organizationId);
      setItems([...next].reverse());
    };
    const handleCustomEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ organizationId?: string }>).detail;
      if (detail?.organizationId && detail.organizationId !== organizationId) {
        return;
      }
      refresh();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key && !isOfflineStorageKeyForOrg(event.key, organizationId)) {
        return;
      }
      refresh();
    };
    const handleBroadcast = (event: MessageEvent<{ organizationId?: string }>) => {
      const msgOrgId = event.data?.organizationId;
      if (msgOrgId && msgOrgId !== organizationId) {
        return;
      }
      refresh();
    };
    refresh();
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handleCustomEvent);
    window.addEventListener('storage', handleStorage);
    const channel = getOfflineBroadcastChannel();
    if (channel) {
      channel.addEventListener('message', handleBroadcast);
    }
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handleCustomEvent);
      window.removeEventListener('storage', handleStorage);
      if (channel) {
        channel.removeEventListener('message', handleBroadcast);
      }
    };
  }, [open, organizationId]);

  useEffect(() => {
    if (!open) {
      setConfirmDiscardId(null);
      setExpandedId(null);
      return;
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  const summary = useMemo(() => {
    let failedCount = 0;
    let totalMinor = 0;
    for (const item of items) {
      if (item.syncStatus === 'failed') failedCount += 1;
      totalMinor += item.totalMinor || 0;
    }
    return { total: items.length, failedCount, totalMinor };
  }, [items]);

  if (!open) return null;

  const handleRetryOne = async (item: QueuedOfflineSale) => {
    if (!organizationId || retryingId || syncingAll) return;
    setRetryingId(item.queueId);
    try {
      const res = await retrySingleQueuedSale({
        organizationId,
        queueId: item.queueId,
        settingId,
      });
      if (res.ok) {
        onNotify('success', 'Receipt Synced', `Offline checkout for ${formatMoney(item.totalMinor, currencySymbol)} synced to the ledger.`);
      } else {
        onNotify(res.offline ? 'info' : 'error', res.offline ? 'Still Offline' : 'Retry Failed', res.error || 'Could not sync this receipt.');
      }
    } finally {
      setRetryingId(null);
    }
  };

  const handleSyncAll = async () => {
    if (!organizationId || syncingAll || retryingId || items.length === 0) return;
    setSyncingAll(true);
    try {
      const res = await replayOfflineSalesQueue({ organizationId, settingId });
      if (res.syncedCount > 0) {
        onNotify(
          'success',
          'Queue Sync Complete',
          `Synced ${res.syncedCount} receipt(s)${res.failedCount > 0 ? `, ${res.failedCount} still need attention` : ''}.`
        );
      } else if (res.failedCount > 0) {
        onNotify('error', 'Sync Needs Attention', `${res.failedCount} receipt(s) failed sync. Expand each row to view details.`);
      } else if (!isOnline) {
        onNotify('info', 'Device Offline', 'Reconnect to the internet to sync queued receipts.');
      } else {
        onNotify('info', 'No Receipts Synced', 'Pending receipts remain safely queued locally.');
      }
    } finally {
      setSyncingAll(false);
    }
  };

  const handleExportBackup = () => {
    if (!organizationId || items.length === 0) return;
    try {
      const json = buildOfflineQueueBackupJson({ organizationId, organizationName });
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const a = document.createElement('a');
      a.href = url;
      a.download = `offline-sales-backup-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onNotify('success', 'Backup Downloaded', `Saved ${items.length} queued receipt(s) as a JSON backup.`);
    } catch {
      onNotify('error', 'Backup Failed', 'Could not generate the offline queue backup file.');
    }
  };

  const handleConfirmDiscard = (item: QueuedOfflineSale) => {
    removeOfflineSale(organizationId, item.queueId);
    setConfirmDiscardId(null);
    onNotify('info', 'Receipt Discarded', `Removed queued receipt (${formatMoney(item.totalMinor, currencySymbol)}) from local storage.`);
  };

  return (
    <div
      className="no-print fixed inset-0 z-[70] flex items-center justify-center bg-[#0B1320]/70] p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="offline-queue-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl enterprise-modal-in w-full max-w-2xl overflow-hidden shadow-2xl my-auto flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                !isOnline
                  ? 'bg-amber-100 dark:bg-amber-900/50 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300'
                  : summary.failedCount > 0
                    ? 'bg-rose-100 dark:bg-rose-900/50 border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300'
                    : 'bg-blue-100 dark:bg-blue-900/50 border-blue-300 dark:border-blue-700 text-[#2563EB] dark:text-blue-300'
              }`}
            >
              {!isOnline ? <CloudOff className="w-4 h-4" /> : summary.failedCount > 0 ? <AlertTriangle className="w-4 h-4" /> : <Wifi className="w-4 h-4" />}
            </span>
            <div className="min-w-0">
              <h2 id="offline-queue-modal-title" className="text-sm font-bold text-[#0F172A] dark:text-white truncate">
                Offline Receipt Queue &amp; Sync Recovery
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                {summary.total} queued · {summary.failedCount} need attention ·{' '}
                <span className="tabular-nums font-semibold text-[#0F172A] dark:text-slate-200">
                  {formatMoney(summary.totalMinor, currencySymbol)}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close offline queue manager"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Action Toolbar */}
        <div className="px-4 sm:px-5 py-2.5 bg-[#F8FAFC] dark:bg-[#0B1320]/70 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-[#64748B] dark:text-slate-400 flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`} />
            {isOnline ? 'Connection online — ready to sync' : 'Offline — sales safely buffered on this device'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={items.length === 0}
              onClick={handleExportBackup}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold disabled:opacity-45 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
              Export Backup
            </button>
            <button
              type="button"
              disabled={items.length === 0 || !isOnline || syncingAll || Boolean(retryingId)}
              onClick={() => void handleSyncAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
              {syncingAll ? 'Syncing All...' : 'Sync All Pending'}
            </button>
          </div>
        </div>

        {/* Queue List */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5 bg-white dark:bg-[#111C2E]">
          {items.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-[#16A34A] dark:text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#0F172A] dark:text-white">All receipts are synced</p>
              <p className="text-xs text-[#64748B] dark:text-slate-400 max-w-sm mx-auto">
                No offline checkouts are waiting on this device. Any sale processed while offline will appear here automatically.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const branch = branchById.get(item.branchId);
              const isFailed = item.syncStatus === 'failed';
              const isSyncing = item.syncStatus === 'syncing' || retryingId === item.queueId;
              const isExpanded = expandedId === item.queueId;
              const isConfirmingDiscard = confirmDiscardId === item.queueId;
              const lineCount = item.lines.reduce((sum, l) => sum + l.quantity, 0);

              return (
                <div
                  key={item.queueId}
                  className={`rounded-xl border transition-colors overflow-hidden ${
                    isFailed
                      ? 'border-rose-300 dark:border-rose-800/80 bg-rose-50/40 dark:bg-rose-950/20'
                      : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC]/60 dark:bg-[#0B1320]/60'
                  }`}
                >
                  <div className="p-3 sm:p-3.5 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-sm tabular-nums text-[#0F172A] dark:text-white">
                          {formatMoney(item.totalMinor, currencySymbol)}
                        </span>
                        <StatusBadge tone={isFailed ? 'danger' : isSyncing ? 'blue' : 'warning'}>
                          {isSyncing ? 'Syncing' : isFailed ? 'Failed' : 'Pending'}
                        </StatusBadge>
                        {branch && (
                          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                            {branch.branchName}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#475569] dark:text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 shrink-0" />
                          {formatDateTime(item.createdAtIso)}
                        </span>
                        <span>· {item.cashierName || 'Cashier'}</span>
                        <span>· {lineCount} item{lineCount === 1 ? '' : 's'}</span>
                      </p>
                      {item.lastError && (
                        <p className={`text-[11px] font-medium leading-snug ${isFailed ? 'text-[#DC2626] dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'}`}>
                          {item.lastError}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : item.queueId)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                      >
                        {isExpanded ? 'Hide Items' : 'Details'}
                      </button>
                      <button
                        type="button"
                        disabled={!isOnline || isSyncing || syncingAll}
                        onClick={() => void handleRetryOne(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold disabled:opacity-45 cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
                        Retry
                      </button>
                      {isConfirmingDiscard ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleConfirmDiscard(item)}
                            className="px-2 py-1 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Confirm Discard
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDiscardId(null)}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2 py-1 text-[11px] font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isSyncing || syncingAll}
                          onClick={() => setConfirmDiscardId(item.queueId)}
                          title="Discard this queued receipt (only if already recorded or duplicate)"
                          aria-label="Discard queued receipt"
                          className="p-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 text-[#64748B] hover:text-[#DC2626] hover:border-red-300 dark:hover:text-rose-400 transition-colors disabled:opacity-45 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-3.5 pb-3.5 pt-2 border-t border-[#E2E8F0] dark:border-slate-800 space-y-2 text-[11px]">
                      <div className="space-y-1">
                        {item.lines.map((line, idx) => (
                          <div key={`${item.queueId}-line-${idx}`} className="flex items-center justify-between gap-2 text-[#0F172A] dark:text-slate-200">
                            <span className="truncate">
                              <span className="font-mono font-semibold">{line.quantity}×</span> {line.productName}
                              {line.unitName ? ` (${line.unitName})` : ''}
                            </span>
                            <span className="tabular-nums shrink-0 text-[#475569] dark:text-slate-300">
                              {formatMoney(line.unitPriceMinor * line.quantity - (line.discountMinor || 0), currencySymbol)}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="pt-1.5 border-t border-dashed border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[#64748B] dark:text-slate-400">
                        <span>
                          Payment:{' '}
                          <strong className="text-[#0F172A] dark:text-slate-200">
                            {item.payments
                              .map((p) => `${p.method.replace('_', ' ').toUpperCase()} (${formatMoney(p.amountMinor, currencySymbol)})`)
                              .join(' + ')}
                          </strong>
                        </span>
                        <span className="font-mono text-[10px]">Key: {item.idempotencyKey.slice(0, 14)}…</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]/70 flex items-center justify-between gap-2 shrink-0">
          <p className="text-[11px] text-[#64748B] dark:text-slate-400">
            Export a backup before discarding any receipt that still needs review.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-1.5 text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
