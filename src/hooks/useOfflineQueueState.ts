import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getOfflineSalesQueue,
  OFFLINE_QUEUE_UPDATED_EVENT,
  type QueuedOfflineSale,
} from '../lib/offlineQueue';
import type { CashSession } from '../types/pos';
import { useOnlineStatus } from './useOnlineStatus';

export interface ShiftOfflineGroup {
  key: string;
  cashSessionId?: string;
  branchId: string;
  cashierId: string;
  cashierName: string;
  count: number;
  pendingCount: number;
  syncingCount: number;
  failedCount: number;
  totalMinor: number;
  oldestCreatedAtIso: string;
  latestCreatedAtIso: string;
  items: QueuedOfflineSale[];
}

export interface BranchOfflineGroup {
  branchId: string;
  count: number;
  pendingCount: number;
  syncingCount: number;
  failedCount: number;
  totalMinor: number;
  cashierNames: string[];
  shiftKeys: string[];
  latestCreatedAtIso: string;
}

export function useOfflineQueueState(organizationId?: string) {
  const isOnline = useOnlineStatus();
  const [queuedSales, setQueuedSales] = useState<QueuedOfflineSale[]>(() =>
    organizationId ? getOfflineSalesQueue(organizationId) : []
  );

  const refresh = useCallback(() => {
    setQueuedSales(organizationId ? getOfflineSalesQueue(organizationId) : []);
  }, [organizationId]);

  useEffect(() => {
    refresh();
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
    };
  }, [refresh]);

  const summary = useMemo(() => {
    let pendingCount = 0;
    let syncingCount = 0;
    let failedCount = 0;
    let queuedTotalMinor = 0;

    const shiftMap = new Map<string, ShiftOfflineGroup>();
    const branchMap = new Map<string, BranchOfflineGroup & { cashierSet: Set<string>; shiftSet: Set<string> }>();

    for (const item of queuedSales) {
      queuedTotalMinor += item.totalMinor || 0;
      if (item.syncStatus === 'syncing') syncingCount += 1;
      else if (item.syncStatus === 'failed') failedCount += 1;
      else pendingCount += 1;

      const shiftKey = item.cashSessionId || `${item.branchId}::${item.cashierId}`;
      const existingShift = shiftMap.get(shiftKey);
      if (existingShift) {
        existingShift.count += 1;
        if (item.syncStatus === 'syncing') existingShift.syncingCount += 1;
        else if (item.syncStatus === 'failed') existingShift.failedCount += 1;
        else existingShift.pendingCount += 1;
        existingShift.totalMinor += item.totalMinor || 0;
        if (item.createdAtIso && (!existingShift.oldestCreatedAtIso || item.createdAtIso < existingShift.oldestCreatedAtIso)) {
          existingShift.oldestCreatedAtIso = item.createdAtIso;
        }
        if (item.createdAtIso && item.createdAtIso > existingShift.latestCreatedAtIso) {
          existingShift.latestCreatedAtIso = item.createdAtIso;
        }
        existingShift.items.push(item);
      } else {
        shiftMap.set(shiftKey, {
          key: shiftKey,
          cashSessionId: item.cashSessionId,
          branchId: item.branchId,
          cashierId: item.cashierId,
          cashierName: item.cashierName || 'Cashier',
          count: 1,
          pendingCount: item.syncStatus === 'pending' ? 1 : 0,
          syncingCount: item.syncStatus === 'syncing' ? 1 : 0,
          failedCount: item.syncStatus === 'failed' ? 1 : 0,
          totalMinor: item.totalMinor || 0,
          oldestCreatedAtIso: item.createdAtIso || '',
          latestCreatedAtIso: item.createdAtIso || '',
          items: [item],
        });
      }

      const existingBranch = branchMap.get(item.branchId);
      if (existingBranch) {
        existingBranch.count += 1;
        if (item.syncStatus === 'syncing') existingBranch.syncingCount += 1;
        else if (item.syncStatus === 'failed') existingBranch.failedCount += 1;
        else existingBranch.pendingCount += 1;
        existingBranch.totalMinor += item.totalMinor || 0;
        if (item.cashierName) existingBranch.cashierSet.add(item.cashierName);
        existingBranch.shiftSet.add(shiftKey);
        if (item.createdAtIso && item.createdAtIso > existingBranch.latestCreatedAtIso) {
          existingBranch.latestCreatedAtIso = item.createdAtIso;
        }
      } else {
        const cashierSet = new Set<string>();
        if (item.cashierName) cashierSet.add(item.cashierName);
        const shiftSet = new Set<string>([shiftKey]);
        branchMap.set(item.branchId, {
          branchId: item.branchId,
          count: 1,
          pendingCount: item.syncStatus === 'pending' ? 1 : 0,
          syncingCount: item.syncStatus === 'syncing' ? 1 : 0,
          failedCount: item.syncStatus === 'failed' ? 1 : 0,
          totalMinor: item.totalMinor || 0,
          cashierNames: Array.from(cashierSet),
          shiftKeys: Array.from(shiftSet),
          latestCreatedAtIso: item.createdAtIso || '',
          cashierSet,
          shiftSet,
        });
      }
    }

    const shiftGroups = Array.from(shiftMap.values()).sort((a, b) =>
      b.latestCreatedAtIso.localeCompare(a.latestCreatedAtIso)
    );
    const branchGroups: BranchOfflineGroup[] = Array.from(branchMap.values())
      .map(({ cashierSet, shiftSet, ...rest }) => ({
        ...rest,
        cashierNames: Array.from(cashierSet),
        shiftKeys: Array.from(shiftSet),
      }))
      .sort((a, b) => b.count - a.count);

    return {
      queuedCount: queuedSales.length,
      pendingCount,
      syncingCount,
      failedCount,
      queuedTotalMinor,
      shiftGroups,
      branchGroups,
    };
  }, [queuedSales]);

  const getShiftPendingCount = useCallback(
    (session: CashSession): number => {
      const localCount = queuedSales.filter(
        (item) =>
          item.cashSessionId === session.sessionId ||
          (!item.cashSessionId &&
            item.branchId === session.branchId &&
            item.cashierId === session.cashierId)
      ).length;
      const remoteCount = Math.max(0, Number(session.offlinePendingCount || 0));
      return Math.max(localCount, remoteCount);
    },
    [queuedSales]
  );

  return {
    isOnline,
    queuedSales,
    ...summary,
    getShiftPendingCount,
    refresh,
  };
}
