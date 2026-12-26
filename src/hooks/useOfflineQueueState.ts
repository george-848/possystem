import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getAllOfflineSalesQueues,
  getAllOfflineTerminalPresences,
  getOfflineBroadcastChannel,
  getOfflineSalesQueue,
  getOfflineTerminalPresences,
  getOrCreateTabId,
  isOfflineStorageKeyForOrg,
  OFFLINE_QUEUE_UPDATED_EVENT,
  recoverStaleSyncingSales,
  type OfflineTerminalPresence,
  type QueuedOfflineSale,
} from '../lib/offlineQueue';
import { subscribeRemoteTerminalStatuses } from '../services/terminalPresenceService';
import type { CashSession } from '../types/pos';
import { useOnlineStatus } from './useOnlineStatus';

export interface ShiftOfflineGroup {
  key: string;
  organizationId?: string;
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
  organizationId?: string;
  count: number;
  pendingCount: number;
  syncingCount: number;
  failedCount: number;
  totalMinor: number;
  cashierNames: string[];
  shiftKeys: string[];
  latestCreatedAtIso: string;
}

export function useOfflineQueueState(
  organizationId?: string,
  options?: { includeAllOrgs?: boolean; includeRemoteTerminals?: boolean }
) {
  const isOnline = useOnlineStatus();
  const includeAllOrgs = Boolean(options?.includeAllOrgs);
  const includeRemoteTerminals = options?.includeRemoteTerminals !== false;
  const scopedOrgId = (organizationId || '').trim();
  const scopeKey = includeAllOrgs
    ? '__all_orgs__'
    : scopedOrgId
      ? `org:${scopedOrgId}`
      : '__none__';

  const readQueuedSales = useCallback((): QueuedOfflineSale[] => {
    if (includeAllOrgs) return getAllOfflineSalesQueues();
    return scopedOrgId ? getOfflineSalesQueue(scopedOrgId) : [];
  }, [includeAllOrgs, scopedOrgId]);

  const readLocalTerminals = useCallback((): OfflineTerminalPresence[] => {
    const list = includeAllOrgs
      ? getAllOfflineTerminalPresences()
      : scopedOrgId
        ? getOfflineTerminalPresences(scopedOrgId)
        : [];
    return list.map((item) => ({ ...item, source: 'local' as const }));
  }, [includeAllOrgs, scopedOrgId]);

  const [queuedState, setQueuedState] = useState<{
    scopeKey: string;
    items: QueuedOfflineSale[];
  }>(() => ({ scopeKey, items: readQueuedSales() }));

  const [localState, setLocalState] = useState<{
    scopeKey: string;
    items: OfflineTerminalPresence[];
  }>(() => ({ scopeKey, items: readLocalTerminals() }));

  const [remoteState, setRemoteState] = useState<{
    scopeKey: string;
    items: OfflineTerminalPresence[];
  }>({ scopeKey, items: [] });

  const refresh = useCallback(() => {
    setQueuedState({ scopeKey, items: readQueuedSales() });
    setLocalState({ scopeKey, items: readLocalTerminals() });
  }, [scopeKey, readQueuedSales, readLocalTerminals]);

  useEffect(() => {
    if (scopedOrgId) {
      recoverStaleSyncingSales(scopedOrgId);
    }
    refresh();

    const handleCustomEvent = (event: Event) => {
      if (!includeAllOrgs) {
        if (!scopedOrgId) return;
        const detail = (event as CustomEvent<{ organizationId?: string }>).detail;
        if (detail?.organizationId && detail.organizationId !== scopedOrgId) {
          return;
        }
      }
      refresh();
    };

    const handleStorage = (event: StorageEvent) => {
      if (!includeAllOrgs) {
        if (!scopedOrgId) return;
        if (event.key && !isOfflineStorageKeyForOrg(event.key, scopedOrgId)) {
          return;
        }
      }
      refresh();
    };

    const handleBroadcast = (event: MessageEvent<{ organizationId?: string }>) => {
      if (!includeAllOrgs) {
        if (!scopedOrgId) return;
        const msgOrgId = event.data?.organizationId;
        if (msgOrgId && msgOrgId !== scopedOrgId) {
          return;
        }
      }
      refresh();
    };

    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handleCustomEvent);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);

    const channel = getOfflineBroadcastChannel();
    if (channel) {
      channel.addEventListener('message', handleBroadcast);
    }

    return () => {
      window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handleCustomEvent);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
      if (channel) {
        channel.removeEventListener('message', handleBroadcast);
      }
    };
  }, [refresh, includeAllOrgs, scopedOrgId]);

  useEffect(() => {
    if (!includeRemoteTerminals || (!includeAllOrgs && !scopedOrgId)) {
      setRemoteState({ scopeKey, items: [] });
      return;
    }
    return subscribeRemoteTerminalStatuses(
      { organizationId: scopedOrgId || undefined, includeAllOrgs },
      (list) => {
        setRemoteState({ scopeKey, items: list });
      }
    );
  }, [scopedOrgId, includeAllOrgs, includeRemoteTerminals, scopeKey]);

  const queuedSales = useMemo(() => {
    if (queuedState.scopeKey !== scopeKey) return [];
    if (includeAllOrgs) return queuedState.items;
    if (!scopedOrgId) return [];
    return queuedState.items.filter((item) => item.organizationId === scopedOrgId);
  }, [queuedState, scopeKey, includeAllOrgs, scopedOrgId]);

  const localTerminals = useMemo(() => {
    if (localState.scopeKey !== scopeKey) return [];
    if (includeAllOrgs) return localState.items;
    if (!scopedOrgId) return [];
    return localState.items.filter((item) => item.organizationId === scopedOrgId);
  }, [localState, scopeKey, includeAllOrgs, scopedOrgId]);

  const remoteTerminals = useMemo(() => {
    if (remoteState.scopeKey !== scopeKey) return [];
    if (includeAllOrgs) return remoteState.items;
    if (!scopedOrgId) return [];
    return remoteState.items.filter((item) => item.organizationId === scopedOrgId);
  }, [remoteState, scopeKey, includeAllOrgs, scopedOrgId]);

  useEffect(() => {
    if (localTerminals.length === 0) return;
    const timer = window.setInterval(refresh, 10_000);
    return () => window.clearInterval(timer);
  }, [localTerminals.length, refresh]);

  const myTabId = useMemo(() => getOrCreateTabId(), []);

  const mergedTerminals = useMemo(() => {
    const byOrgTab = new Map<string, OfflineTerminalPresence>();

    for (const remote of remoteTerminals) {
      if (!includeAllOrgs && (!scopedOrgId || remote.organizationId !== scopedOrgId)) {
        continue;
      }
      const key = `${remote.organizationId}::${remote.tabId}`;
      const isMyOwnTab =
        remote.tabId === myTabId &&
        (!scopedOrgId || remote.organizationId === scopedOrgId);
      // Never mark the current browser tab as offline if its own network monitor is online
      const effectiveIsOnline = isMyOwnTab && isOnline ? true : remote.isOnline;
      byOrgTab.set(key, {
        ...remote,
        isOnline: effectiveIsOnline,
        source: 'remote',
      });
    }

    for (const local of localTerminals) {
      if (!includeAllOrgs && (!scopedOrgId || local.organizationId !== scopedOrgId)) {
        continue;
      }
      const key = `${local.organizationId}::${local.tabId}`;
      const existing = byOrgTab.get(key);
      if (existing) {
        const effectiveIsOnline =
          local.tabId === myTabId
            ? isOnline
            : local.isOnline && existing.isOnline;
        byOrgTab.set(key, {
          ...existing,
          ...local,
          isOnline: effectiveIsOnline,
          queuedCount: Math.max(local.queuedCount || 0, existing.queuedCount || 0),
          organizationName: local.organizationName || existing.organizationName,
          lastSeenIso: existing.lastSeenIso || local.lastSeenIso,
          offlineSinceIso: existing.offlineSinceIso || local.offlineSinceIso,
          source: 'local',
        });
      } else {
        byOrgTab.set(key, { ...local, source: 'local' });
      }
    }

    return Array.from(byOrgTab.values()).sort((a, b) =>
      b.updatedAtIso.localeCompare(a.updatedAtIso)
    );
  }, [remoteTerminals, localTerminals, myTabId, isOnline, includeAllOrgs, scopedOrgId]);

  // Terminals that are offline OR remote terminals that reconnected and still hold queued receipts
  const affectedTerminals = useMemo(
    () =>
      mergedTerminals.filter(
        (t) => !t.isOnline || (t.source === 'remote' && (t.queuedCount || 0) > 0)
      ),
    [mergedTerminals]
  );

  const offlineTerminalCount = useMemo(
    () => affectedTerminals.filter((t) => !t.isOnline).length,
    [affectedTerminals]
  );

  const localOrgTabKeys = useMemo(() => {
    const keys = new Set<string>(localTerminals.map((t) => `${t.organizationId}::${t.tabId}`));
    if (scopedOrgId) {
      keys.add(`${scopedOrgId}::${myTabId}`);
    }
    return keys;
  }, [myTabId, localTerminals, scopedOrgId]);

  const remoteQueuedCount = useMemo(() => {
    let total = 0;
    for (const t of affectedTerminals) {
      const key = `${t.organizationId}::${t.tabId}`;
      if (t.source === 'remote' && !localOrgTabKeys.has(key)) {
        total += Math.max(0, t.queuedCount || 0);
      }
    }
    return total;
  }, [affectedTerminals, localOrgTabKeys]);

  const summary = useMemo(() => {
    let pendingCount = 0;
    let syncingCount = 0;
    let failedCount = 0;
    let queuedTotalMinor = 0;

    const shiftMap = new Map<string, ShiftOfflineGroup>();
    const branchMap = new Map<
      string,
      BranchOfflineGroup & { cashierSet: Set<string>; shiftSet: Set<string> }
    >();

    for (const item of queuedSales) {
      queuedTotalMinor += item.totalMinor || 0;
      if (item.syncStatus === 'syncing') syncingCount += 1;
      else if (item.syncStatus === 'failed') failedCount += 1;
      else pendingCount += 1;

      const shiftKey = item.cashSessionId
        ? `${item.organizationId}::${item.cashSessionId}`
        : `${item.organizationId}::${item.branchId}::${item.cashierId}`;
      const existingShift = shiftMap.get(shiftKey);
      if (existingShift) {
        existingShift.count += 1;
        if (item.syncStatus === 'syncing') existingShift.syncingCount += 1;
        else if (item.syncStatus === 'failed') existingShift.failedCount += 1;
        else existingShift.pendingCount += 1;
        existingShift.totalMinor += item.totalMinor || 0;
        if (
          item.createdAtIso &&
          (!existingShift.oldestCreatedAtIso || item.createdAtIso < existingShift.oldestCreatedAtIso)
        ) {
          existingShift.oldestCreatedAtIso = item.createdAtIso;
        }
        if (item.createdAtIso && item.createdAtIso > existingShift.latestCreatedAtIso) {
          existingShift.latestCreatedAtIso = item.createdAtIso;
        }
        existingShift.items.push(item);
      } else {
        shiftMap.set(shiftKey, {
          key: shiftKey,
          organizationId: item.organizationId,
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

      const branchKey = `${item.organizationId}::${item.branchId}`;
      const existingBranch = branchMap.get(branchKey);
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
        branchMap.set(branchKey, {
          branchId: item.branchId,
          organizationId: item.organizationId,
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
      localQueuedCount: queuedSales.length,
      queuedCount: queuedSales.length + remoteQueuedCount,
      pendingCount: pendingCount + remoteQueuedCount,
      syncingCount,
      failedCount,
      queuedTotalMinor,
      shiftGroups,
      branchGroups,
    };
  }, [queuedSales, remoteQueuedCount]);

  const getShiftPendingCount = useCallback(
    (session: CashSession): number => {
      const localCount = queuedSales.filter(
        (item) =>
          item.organizationId === session.organizationId &&
          (item.cashSessionId === session.sessionId ||
            (!item.cashSessionId &&
              item.branchId === session.branchId &&
              item.cashierId === session.cashierId))
      ).length;
      const remoteTermCount = affectedTerminals
        .filter(
          (t) =>
            t.organizationId === session.organizationId &&
            (t.cashSessionId === session.sessionId ||
              (!t.cashSessionId &&
                t.branchId === session.branchId &&
                t.userId === session.cashierId))
        )
        .reduce((max, t) => Math.max(max, t.queuedCount || 0), 0);
      const remoteSessionCount = Math.max(0, Number(session.offlinePendingCount || 0));
      return Math.max(localCount, remoteSessionCount, remoteTermCount);
    },
    [queuedSales, affectedTerminals]
  );

  return {
    isOnline,
    queuedSales,
    offlineTerminals: affectedTerminals,
    offlineTerminalCount,
    hasOfflineActivity:
      !isOnline || summary.queuedCount > 0 || affectedTerminals.length > 0,
    ...summary,
    getShiftPendingCount,
    refresh,
  };
}
