import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Building2,
  CloudOff,
  CloudUpload,
  RefreshCw,
  UserCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  OfflineTerminalPresence,
  QueuedOfflineSale,
} from '../lib/offlineQueue';
import { formatDateTime, formatMoney, timestampToDate } from '../lib/money';
import type { Branch, CashSession } from '../types/pos';
import { openOfflineQueueManager } from './OfflineQueueModal';
import { StatusBadge } from './ui/EnterprisePrimitives';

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
  offlineTerminalCount = 0,
  syncing = false,
  onSyncNow,
  onManageQueue,
  compact = false,
  showWhenOnline = true,
  className = '',
}: OfflineConnectivityBadgeProps) {
  const handleManage = onManageQueue || openOfflineQueueManager;
  if (isOnline && queuedCount === 0 && offlineTerminalCount === 0 && !showWhenOnline) {
    return null;
  }

  const paddingClass = compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs';

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        title="Device is offline. Sales queue locally and live shift sync is paused until connection returns."
        className={`inline-flex items-center gap-2 rounded-lg border border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/70 text-amber-950 dark:text-amber-100 font-semibold whitespace-nowrap shrink-0 shadow-2xs ${paddingClass} ${className}`}
      >
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-500 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-600 dark:bg-amber-400" />
        </span>
        <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
        <span>Offline</span>
        <span className="h-3 w-px bg-amber-300 dark:bg-amber-700/80" aria-hidden="true" />
        <span className="font-mono tabular-nums font-bold">
          Queue: {queuedCount}
        </span>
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
        <span className="font-mono tabular-nums font-bold">
          Pending: {queuedCount}
        </span>
        {offlineTerminalCount > 0 && (
          <>
            <span
              className={`h-3 w-px ${
                hasFailure ? 'bg-rose-300 dark:bg-rose-700' : 'bg-blue-300 dark:bg-blue-700'
              }`}
              aria-hidden="true"
            />
            <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
              {offlineTerminalCount} Offline
            </span>
          </>
        )}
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

  if (offlineTerminalCount > 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        title={`${offlineTerminalCount} cashier terminal/shift(s) are currently offline. Live shift visibility is paused until they reconnect.`}
        className={`inline-flex items-center gap-2 rounded-lg border border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/70 text-amber-950 dark:text-amber-100 font-semibold whitespace-nowrap shrink-0 shadow-2xs ${paddingClass} ${className}`}
      >
        <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
        <span className="font-mono tabular-nums">
          {offlineTerminalCount} Shift{offlineTerminalCount === 1 ? '' : 's'} Offline
        </span>
        <span className="h-3 w-px bg-amber-300 dark:bg-amber-700/80" aria-hidden="true" />
        <span className="font-mono tabular-nums font-bold">Queue: 0</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      title="Connected — live POS transactions and shift telemetry are up to date."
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

interface ShiftSyncRow {
  key: string;
  sessionId?: string;
  organizationId?: string;
  organizationName?: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  cashierId: string;
  cashierName: string;
  sessionStatus: CashSession['status'] | 'local';
  pendingCount: number;
  failedCount: number;
  queuedTotalMinor: number;
  isTerminalOffline: boolean;
  lastActivityIso?: string;
  reasonLabel: string;
}

interface BranchSyncSummary {
  branchKey: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  affectedShiftsCount: number;
  pendingCount: number;
  queuedTotalMinor: number;
  hasOfflineTerminal: boolean;
}

export interface ShiftSyncVisibilityPanelProps {
  mode: 'admin' | 'cashier';
  organizationId?: string;
  allowCrossTenant?: boolean;
  isOnline: boolean;
  queuedSales: QueuedOfflineSale[];
  offlineTerminals?: OfflineTerminalPresence[];
  cashSessions: CashSession[];
  branches: Branch[];
  activeBranchId?: string;
  currencySymbol: string;
  currentUserId?: string;
  syncing?: boolean;
  onSyncNow?: () => void;
  className?: string;
}

export function ShiftSyncVisibilityPanel({
  mode,
  organizationId,
  allowCrossTenant = false,
  isOnline,
  queuedSales,
  offlineTerminals = [],
  cashSessions,
  branches,
  activeBranchId,
  currencySymbol,
  currentUserId,
  syncing = false,
  onSyncNow,
  className = '',
}: ShiftSyncVisibilityPanelProps) {
  const targetOrgId = (organizationId || '').trim();
  const branchById = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b])),
    [branches]
  );

  const relevantData = useMemo(() => {
    const orgMatches = (itemOrgId?: string) => {
      if (allowCrossTenant) return true;
      if (!targetOrgId) return false;
      return itemOrgId === targetOrgId;
    };

    const orgQueuedSales = queuedSales.filter((q) => orgMatches(q.organizationId));
    const orgSessions = cashSessions.filter((cs) => orgMatches(cs.organizationId));
    const orgTerminals = offlineTerminals.filter((t) => orgMatches(t.organizationId));

    const scopedQueue =
      mode === 'cashier' && currentUserId
        ? orgQueuedSales.filter(
            (q) =>
              q.cashierId === currentUserId ||
              (activeBranchId ? q.branchId === activeBranchId && !q.cashierId : false)
          )
        : orgQueuedSales;

    const scopedSessions =
      mode === 'cashier' && currentUserId
        ? orgSessions.filter(
            (cs) =>
              cs.cashierId === currentUserId &&
              (!activeBranchId || cs.branchId === activeBranchId)
          )
        : orgSessions;

    const scopedAffectedTerminals =
      mode === 'cashier' && currentUserId
        ? orgTerminals.filter(
            (t) =>
              (!t.isOnline || (t.queuedCount || 0) > 0) &&
              (t.userId === currentUserId || !t.userId)
          )
        : orgTerminals.filter((t) => !t.isOnline || (t.queuedCount || 0) > 0);
    const scopedOfflineTerminalsCount = scopedAffectedTerminals.filter(
      (t) => !t.isOnline
    ).length;

    const rowMap = new Map<string, ShiftSyncRow>();

    // Index open shifts when device is offline OR shifts with remote offline markers
    for (const cs of scopedSessions) {
      const remotePending = Math.max(0, Number(cs.offlinePendingCount || 0));
      const isOpenWhileOffline = cs.status === 'open' && !isOnline;
      if (remotePending === 0 && !isOpenWhileOffline) continue;

      const br = branchById.get(cs.branchId);
      const rowKey = `${cs.organizationId}::${cs.sessionId}`;
      rowMap.set(rowKey, {
        key: rowKey,
        sessionId: cs.sessionId,
        organizationId: cs.organizationId,
        branchId: cs.branchId,
        branchCode: br?.branchCode || 'BR',
        branchName: br?.branchName || cs.branchId,
        cashierId: cs.cashierId,
        cashierName: cs.cashierName || cs.cashierId,
        sessionStatus: cs.status,
        pendingCount: remotePending,
        failedCount: 0,
        queuedTotalMinor: 0,
        isTerminalOffline: !isOnline,
        lastActivityIso: cs.updatedAt ? timestampToDate(cs.updatedAt).toISOString() : undefined,
        reasonLabel:
          remotePending > 0
            ? 'Has offline receipts waiting to sync'
            : 'Live feed paused while device is offline',
      });
    }

    // Merge cross-tab & cross-device offline or syncing cashier / branch terminal presences
    for (const term of scopedAffectedTerminals) {
      const br = branchById.get(term.branchId);
      const termIsOffline = !term.isOnline;
      const activityIso = term.lastSeenIso || term.updatedAtIso;
      let existingRow: ShiftSyncRow | undefined = term.cashSessionId
        ? rowMap.get(`${term.organizationId}::${term.cashSessionId}`)
        : undefined;

      if (!existingRow) {
        for (const row of rowMap.values()) {
          if (
            row.organizationId === term.organizationId &&
            row.branchId === term.branchId &&
            row.cashierId === term.userId
          ) {
            existingRow = row;
            break;
          }
        }
      }

      if (existingRow) {
        if (termIsOffline) existingRow.isTerminalOffline = true;
        if (allowCrossTenant && !existingRow.organizationName && term.organizationName) {
          existingRow.organizationName = term.organizationName;
        }
        existingRow.pendingCount = Math.max(existingRow.pendingCount, term.queuedCount || 0);
        if (
          activityIso &&
          (!existingRow.lastActivityIso || activityIso > existingRow.lastActivityIso)
        ) {
          existingRow.lastActivityIso = activityIso;
        }
        if (termIsOffline && existingRow.pendingCount === 0) {
          existingRow.reasonLabel = `${term.terminalName || 'Terminal'} is offline — live visibility paused`;
        } else if (!termIsOffline && (term.queuedCount || 0) > 0) {
          existingRow.reasonLabel = `${term.terminalName || 'Terminal'} reconnected — syncing ${term.queuedCount} queued receipt(s)`;
        }
        continue;
      }

      const matchedSession = scopedSessions.find(
        (cs) =>
          cs.organizationId === term.organizationId &&
          ((term.cashSessionId && cs.sessionId === term.cashSessionId) ||
            (cs.status === 'open' &&
              cs.branchId === term.branchId &&
              cs.cashierId === term.userId))
      );

      const rowKey = matchedSession?.sessionId
        ? `${term.organizationId}::${matchedSession.sessionId}`
        : term.cashSessionId
          ? `${term.organizationId}::${term.cashSessionId}`
          : `${term.organizationId}::${term.branchId}::${term.userId || term.tabId}`;

      rowMap.set(rowKey, {
        key: rowKey,
        sessionId: matchedSession?.sessionId || term.cashSessionId,
        organizationId: term.organizationId,
        organizationName: allowCrossTenant ? term.organizationName : undefined,
        branchId: term.branchId || 'HQ',
        branchCode: term.branchCode || br?.branchCode || 'BR',
        branchName: term.branchName || br?.branchName || term.branchId || 'Active Branch',
        cashierId: term.userId || term.tabId,
        cashierName: term.userName || 'Cashier Terminal',
        sessionStatus: matchedSession?.status || 'local',
        pendingCount: Math.max(0, term.queuedCount || 0),
        failedCount: 0,
        queuedTotalMinor: 0,
        isTerminalOffline: termIsOffline,
        lastActivityIso: activityIso,
        reasonLabel: termIsOffline
          ? `${term.terminalName || 'Terminal'} is offline — live visibility paused`
          : `${term.terminalName || 'Terminal'} reconnected — syncing ${term.queuedCount} queued receipt(s)`,
      });
    }

    // Merge local queued sales per shift
    const localCountByKey = new Map<
      string,
      {
        count: number;
        failed: number;
        totalMinor: number;
        latestIso: string;
        sample: QueuedOfflineSale;
      }
    >();

    for (const item of scopedQueue) {
      const key = item.cashSessionId
        ? `${item.organizationId}::${item.cashSessionId}`
        : `${item.organizationId}::${item.branchId}::${item.cashierId}`;
      const existing = localCountByKey.get(key);
      if (existing) {
        existing.count += 1;
        if (item.syncStatus === 'failed') existing.failed += 1;
        existing.totalMinor += item.totalMinor || 0;
        if (item.createdAtIso && item.createdAtIso > existing.latestIso) {
          existing.latestIso = item.createdAtIso;
        }
      } else {
        localCountByKey.set(key, {
          count: 1,
          failed: item.syncStatus === 'failed' ? 1 : 0,
          totalMinor: item.totalMinor || 0,
          latestIso: item.createdAtIso || '',
          sample: item,
        });
      }
    }

    for (const [key, local] of localCountByKey.entries()) {
      const existingRow = rowMap.get(key);
      if (existingRow) {
        existingRow.pendingCount = Math.max(existingRow.pendingCount, local.count);
        existingRow.failedCount = local.failed;
        existingRow.queuedTotalMinor = local.totalMinor;
        if (
          local.latestIso &&
          (!existingRow.lastActivityIso || local.latestIso > existingRow.lastActivityIso)
        ) {
          existingRow.lastActivityIso = local.latestIso;
        }
        existingRow.reasonLabel =
          local.failed > 0
            ? 'Queued receipts failed auto-sync — attention needed'
            : 'Local checkout queue waiting for online sync';
      } else {
        const matchedSession = scopedSessions.find(
          (cs) =>
            cs.organizationId === local.sample.organizationId &&
            (cs.sessionId === local.sample.cashSessionId ||
              (cs.status === 'open' &&
                cs.branchId === local.sample.branchId &&
                cs.cashierId === local.sample.cashierId))
        );
        const br = branchById.get(local.sample.branchId);
        rowMap.set(key, {
          key,
          sessionId: matchedSession?.sessionId || local.sample.cashSessionId,
          organizationId: local.sample.organizationId,
          branchId: local.sample.branchId,
          branchCode: br?.branchCode || 'BR',
          branchName: br?.branchName || local.sample.branchId,
          cashierId: local.sample.cashierId,
          cashierName: local.sample.cashierName || 'Cashier',
          sessionStatus: matchedSession?.status || 'local',
          pendingCount: local.count,
          failedCount: local.failed,
          queuedTotalMinor: local.totalMinor,
          isTerminalOffline: !isOnline,
          lastActivityIso: local.latestIso || undefined,
          reasonLabel:
            local.failed > 0
              ? 'Queued receipts failed auto-sync — attention needed'
              : 'Local checkout queue waiting for online sync',
        });
      }
    }

    const shiftRows = Array.from(rowMap.values()).sort(
      (a, b) =>
        b.pendingCount - a.pendingCount ||
        Number(b.isTerminalOffline) - Number(a.isTerminalOffline) ||
        a.branchName.localeCompare(b.branchName)
    );

    const branchSummaryMap = new Map<string, BranchSyncSummary>();
    for (const row of shiftRows) {
      const branchKey = `${row.organizationId || ''}::${row.branchId}`;
      const curr = branchSummaryMap.get(branchKey);
      if (curr) {
        curr.affectedShiftsCount += 1;
        curr.pendingCount += row.pendingCount;
        curr.queuedTotalMinor += row.queuedTotalMinor;
        curr.hasOfflineTerminal = curr.hasOfflineTerminal || row.isTerminalOffline;
      } else {
        branchSummaryMap.set(branchKey, {
          branchKey,
          branchId: row.branchId,
          branchCode: row.branchCode,
          branchName: row.branchName,
          affectedShiftsCount: 1,
          pendingCount: row.pendingCount,
          queuedTotalMinor: row.queuedTotalMinor,
          hasOfflineTerminal: row.isTerminalOffline,
        });
      }
    }

    const branchSummaries = Array.from(branchSummaryMap.values()).sort(
      (a, b) => b.pendingCount - a.pendingCount || b.affectedShiftsCount - a.affectedShiftsCount
    );

    const totalPendingCount = shiftRows.reduce((s, r) => s + r.pendingCount, 0);
    const totalLocalQueueCount = scopedQueue.length;
    const totalQueuedMinor = scopedQueue.reduce((s, q) => s + (q.totalMinor || 0), 0);

    return {
      shiftRows,
      branchSummaries,
      offlineTerminalsCount: scopedOfflineTerminalsCount,
      totalPendingCount: Math.max(totalPendingCount, totalLocalQueueCount),
      totalLocalQueueCount,
      totalQueuedMinor,
    };
  }, [
    mode,
    allowCrossTenant,
    targetOrgId,
    isOnline,
    queuedSales,
    offlineTerminals,
    cashSessions,
    branchById,
    activeBranchId,
    currentUserId,
  ]);

  const hasOfflineIncident = !isOnline || relevantData.offlineTerminalsCount > 0;
  const shouldShow =
    hasOfflineIncident ||
    relevantData.totalPendingCount > 0 ||
    relevantData.shiftRows.length > 0;

  if (!shouldShow) {
    return null;
  }

  const headline = !isOnline
    ? mode === 'admin'
      ? 'Offline Connectivity Active — Live Shift Visibility Paused'
      : 'Offline Connectivity Active — Receipts Queued Locally'
    : relevantData.offlineTerminalsCount > 0 && mode === 'admin'
      ? `Cashier Terminal Offline — Live Shift Visibility Paused (${relevantData.offlineTerminalsCount} Terminal${relevantData.offlineTerminalsCount === 1 ? '' : 's'})`
      : mode === 'admin'
        ? 'Unsynced Shift Transactions Waiting to Sync'
        : 'Pending Shift Receipts Waiting for Sync';

  const description = !isOnline
    ? mode === 'admin'
      ? 'Live transaction visibility for active cashier shifts and branch shifts is not active or up to date while offline. Any checkouts processed on terminals are buffered in the local queue and waiting to be synced when online.'
      : 'This terminal is offline. Completed POS sales stay in your pending queue and live admin visibility for your shift is paused until connection returns.'
    : relevantData.offlineTerminalsCount > 0 && mode === 'admin'
      ? 'One or more cashier shifts or branch terminals are currently offline. Live transaction visibility for those shifts is paused and waiting to sync once the offline terminal reconnects.'
      : mode === 'admin'
        ? 'One or more cashier shifts or branch shifts have unsynced offline checkouts. Live transaction totals for those shifts are not up to date until the pending queue finishes syncing.'
        : 'Some shift transactions are still in the offline queue and waiting to sync to the live cloud ledger.';

  return (
    <section
      aria-label="Offline Connectivity and Shift Sync Status"
      className={`rounded-xl border overflow-hidden shadow-xs ${
        hasOfflineIncident
          ? 'border-amber-300 dark:border-amber-700/80 bg-amber-50/90 dark:bg-amber-950/35'
          : 'border-blue-300 dark:border-blue-800/80 bg-blue-50/85 dark:bg-blue-950/35'
      } ${className}`}
    >
      <div className="px-4 py-3.5 flex flex-wrap items-start justify-between gap-3 border-b border-black/10 dark:border-white/10">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
              hasOfflineIncident
                ? 'bg-amber-100 dark:bg-amber-900/60 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300'
                : 'bg-blue-100 dark:bg-blue-900/60 border-blue-300 dark:border-blue-700 text-[#2563EB] dark:text-blue-300'
            }`}
          >
            {hasOfflineIncident ? <CloudOff className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                {headline}
              </h3>
              <StatusBadge tone={hasOfflineIncident ? 'warning' : 'blue'}>
                <span className="font-mono tabular-nums">
                  {relevantData.totalPendingCount} Pending Queue
                </span>
              </StatusBadge>
              {relevantData.totalQueuedMinor > 0 && (
                <span className="text-xs font-mono font-bold tabular-nums text-[#172033] dark:text-slate-100">
                  ({formatMoney(relevantData.totalQueuedMinor, currencySymbol)})
                </span>
              )}
            </div>
            <p className="text-xs text-[#475569] dark:text-slate-300 mt-1 leading-relaxed">
              {description}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {relevantData.totalLocalQueueCount > 0 && (
            <button
              type="button"
              onClick={openOfflineQueueManager}
              className="api-pill-btn px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Manage Queue ({relevantData.totalLocalQueueCount})
            </button>
          )}
          {isOnline && relevantData.totalLocalQueueCount > 0 && onSyncNow && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing Queue...' : 'Sync Queue Now'}
            </button>
          )}
        </div>
      </div>

      {/* Affected Branches & Cashier Shifts Breakdown */}
      {relevantData.shiftRows.length > 0 && (
        <div className="p-3.5 space-y-3 bg-white/75 dark:bg-[#0B1320]/65">
          {mode === 'admin' && relevantData.branchSummaries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                Branch Shift Sync Status:
              </span>
              {relevantData.branchSummaries.map((bs) => (
                <div
                  key={bs.branchKey}
                  className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs"
                >
                  <Building2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="font-semibold text-[#172033] dark:text-white">
                    {bs.branchCode} · {bs.branchName}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-300 font-semibold">
                    {bs.pendingCount > 0
                      ? `${bs.pendingCount} unsynced`
                      : bs.hasOfflineTerminal
                        ? `${bs.affectedShiftsCount} offline`
                        : `${bs.affectedShiftsCount} open offline`}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 rounded-lg border border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-[#111C2E] overflow-hidden">
            {relevantData.shiftRows.map((row) => (
              <div
                key={row.key}
                className="flex items-start justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
                    <UserCheck className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-xs font-bold text-[#172033] dark:text-white truncate">
                        {row.cashierName}
                      </p>
                      {allowCrossTenant && mode === 'admin' && row.organizationName && (
                        <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[#475569] dark:text-slate-300">
                          {row.organizationName}
                        </span>
                      )}
                      <span className="text-[10.5px] font-mono font-semibold text-[#64748B] dark:text-slate-400">
                        {row.branchCode} · {row.branchName}
                      </span>
                      <StatusBadge
                        tone={
                          row.failedCount > 0
                            ? 'danger'
                            : row.pendingCount > 0 || row.isTerminalOffline
                              ? 'warning'
                              : 'neutral'
                        }
                      >
                        {row.sessionStatus === 'open'
                          ? row.isTerminalOffline
                            ? 'Open Shift (Offline)'
                            : 'Open Shift'
                          : row.sessionStatus === 'local'
                            ? row.isTerminalOffline
                              ? 'Terminal Offline'
                              : 'Syncing Shift'
                            : 'Closed Shift'}
                      </StatusBadge>
                    </div>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300 font-medium mt-0.5">
                      Live visibility not active/up to date — {row.reasonLabel}
                    </p>
                    {row.lastActivityIso && (
                      <p className="text-[10.5px] font-mono text-[#64748B] dark:text-slate-400 mt-0.5">
                        Last seen online: {formatDateTime(row.lastActivityIso)}
                      </p>
                    )}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="block font-mono tabular-nums text-xs font-bold text-amber-700 dark:text-amber-300">
                    {row.pendingCount} pending
                  </span>
                  {row.queuedTotalMinor > 0 && (
                    <span className="block font-mono tabular-nums text-[11px] font-semibold text-[#172033] dark:text-slate-200">
                      {formatMoney(row.queuedTotalMinor, currencySymbol)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
