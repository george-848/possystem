import {
  deleteField,
  doc,
  getDocFromCache,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  getEffectiveOnlineStatus,
  isRecentlyConfirmedOnline,
  probeConnectivityNow,
} from '../hooks/useOnlineStatus';
import {
  getOfflineSalesQueue,
  markOfflineSaleStatus,
  recoverStaleSyncingSales,
  removeOfflineSale,
  shouldQueueOfflineError,
  type QueuedOfflineSale,
} from '../lib/offlineQueue';
import {
  prefetchSaleContextsForBranches,
  processPosSale,
  type PrefetchedSaleBranchContext,
} from './posService';

const activeSyncOrgs = new Set<string>();
const RECEIPT_SYNC_TIMEOUT_MS = 12_000;

export async function syncCashSessionOfflineMarker(params: {
  sessionId?: string;
  pendingCount: number;
}): Promise<void> {
  if (!params.sessionId || !auth.currentUser) return;
  try {
    const ref = doc(db, 'cashSessions', params.sessionId);
    const cachedSnap = await getDocFromCache(ref).catch(() => null);
    if (cachedSnap?.exists() && cachedSnap.data()?.status !== 'open') {
      return;
    }

    const safeCount = Math.max(0, Math.round(params.pendingCount));
    await updateDoc(ref, {
      offlinePendingCount: safeCount > 0 ? safeCount : deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking telemetry marker; localStorage queue & BroadcastChannel remain source of truth while offline.
  }
}

async function isServerReachable(): Promise<boolean> {
  if (isRecentlyConfirmedOnline(25_000) || getEffectiveOnlineStatus()) {
    return true;
  }
  return probeConnectivityNow({ force: true });
}

export async function replayOfflineSalesQueue(params: {
  organizationId: string;
  settingId?: string;
  includeFailed?: boolean;
}): Promise<{ syncedCount: number; failedCount: number; remainingCount: number }> {
  const includeFailed = params.includeFailed ?? true;
  if (activeSyncOrgs.has(params.organizationId)) {
    return {
      syncedCount: 0,
      failedCount: 0,
      remainingCount: getOfflineSalesQueue(params.organizationId).length,
    };
  }

  recoverStaleSyncingSales(params.organizationId);
  const queue = getOfflineSalesQueue(params.organizationId);
  const targetQueue = includeFailed
    ? queue
    : queue.filter((q) => q.syncStatus !== 'failed');
  if (targetQueue.length === 0) {
    return { syncedCount: 0, failedCount: 0, remainingCount: queue.length };
  }

  const reachable = await isServerReachable();
  if (!reachable) {
    return { syncedCount: 0, failedCount: 0, remainingCount: queue.length };
  }

  if (activeSyncOrgs.has(params.organizationId)) {
    return {
      syncedCount: 0,
      failedCount: 0,
      remainingCount: getOfflineSalesQueue(params.organizationId).length,
    };
  }

  activeSyncOrgs.add(params.organizationId);
  let syncedCount = 0;
  let failedCount = 0;
  const touchedSessionIds = new Set<string>();
  for (const q of targetQueue) {
    if (q.cashSessionId) touchedSessionIds.add(q.cashSessionId);
  }

  try {
    const branchContextMap = await prefetchSaleContextsForBranches({
      organizationId: params.organizationId,
      branchIds: targetQueue.map((q) => q.branchId),
    }).catch(() => new Map<string, PrefetchedSaleBranchContext>());

    for (const item of targetQueue) {
      markOfflineSaleStatus(params.organizationId, item.queueId, 'syncing');
      const prefetchedContext = branchContextMap.get(item.branchId);
      let timeoutId: ReturnType<typeof globalThis.setTimeout> | undefined;
      try {
        await Promise.race([
          syncSingleQueuedSale(item, params.settingId, prefetchedContext),
          new Promise<never>((_, reject) => {
            timeoutId = globalThis.setTimeout(() => {
              reject(new Error('Connection timed out while reaching server.'));
            }, RECEIPT_SYNC_TIMEOUT_MS);
          }),
        ]);
        removeOfflineSale(params.organizationId, item.queueId);
        syncedCount += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sync failed';
        if (
          msg.toLowerCase().includes('idempotency') ||
          msg.toLowerCase().includes('duplicate transaction')
        ) {
          removeOfflineSale(params.organizationId, item.queueId);
          syncedCount += 1;
        } else if (shouldQueueOfflineError(err)) {
          markOfflineSaleStatus(
            params.organizationId,
            item.queueId,
            'pending',
            'Waiting for internet connection to sync.'
          );
          // Only abort the remaining queue if connectivity itself is actually down
          const stillOnline = await probeConnectivityNow({ force: true });
          if (!stillOnline) {
            break;
          }
        } else {
          markOfflineSaleStatus(params.organizationId, item.queueId, 'failed', msg);
          failedCount += 1;
        }
      } finally {
        if (timeoutId !== undefined) {
          globalThis.clearTimeout(timeoutId);
        }
      }
    }
  } finally {
    activeSyncOrgs.delete(params.organizationId);
  }

  const remainingQueue = getOfflineSalesQueue(params.organizationId);
  for (const sessionId of touchedSessionIds) {
    const remainingForSession = remainingQueue.filter((item) => item.cashSessionId === sessionId);
    void syncCashSessionOfflineMarker({
      sessionId,
      pendingCount: remainingForSession.length,
    });
  }

  return { syncedCount, failedCount, remainingCount: remainingQueue.length };
}

export async function retrySingleQueuedSale(params: {
  organizationId: string;
  queueId: string;
  settingId?: string;
}): Promise<{ ok: boolean; error?: string; offline?: boolean }> {
  const queue = getOfflineSalesQueue(params.organizationId);
  const item = queue.find((entry) => entry.queueId === params.queueId);
  if (!item) {
    return { ok: true };
  }

  if (activeSyncOrgs.has(params.organizationId)) {
    return { ok: false, error: 'Queue sync is already running. Please wait a moment.' };
  }

  const reachable = await isServerReachable();
  if (!reachable) {
    return {
      ok: false,
      offline: true,
      error: 'Still offline — reconnect to the internet to retry syncing this receipt.',
    };
  }

  activeSyncOrgs.add(params.organizationId);
  markOfflineSaleStatus(params.organizationId, item.queueId, 'syncing');
  let timeoutId: ReturnType<typeof globalThis.setTimeout> | undefined;
  try {
    await Promise.race([
      syncSingleQueuedSale(item, params.settingId),
      new Promise<never>((_, reject) => {
          timeoutId = globalThis.setTimeout(() => {
            reject(new Error('Connection timed out while reaching server.'));
          }, RECEIPT_SYNC_TIMEOUT_MS);
      }),
    ]);
    removeOfflineSale(params.organizationId, item.queueId);
    if (item.cashSessionId) {
      const remainingForSession = getOfflineSalesQueue(params.organizationId).filter(
        (entry) => entry.cashSessionId === item.cashSessionId
      );
      void syncCashSessionOfflineMarker({
        sessionId: item.cashSessionId,
        pendingCount: remainingForSession.length,
      });
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sync failed';
    if (
      msg.toLowerCase().includes('idempotency') ||
      msg.toLowerCase().includes('duplicate transaction')
    ) {
      removeOfflineSale(params.organizationId, item.queueId);
      if (item.cashSessionId) {
        const remainingForSession = getOfflineSalesQueue(params.organizationId).filter(
          (entry) => entry.cashSessionId === item.cashSessionId
        );
        void syncCashSessionOfflineMarker({
          sessionId: item.cashSessionId,
          pendingCount: remainingForSession.length,
        });
      }
      return { ok: true };
    }
    if (shouldQueueOfflineError(err)) {
      markOfflineSaleStatus(
        params.organizationId,
        item.queueId,
        'pending',
        'Waiting for internet connection to sync.'
      );
      return {
        ok: false,
        offline: true,
        error: 'Network interrupted — receipt returned to pending queue.',
      };
    }
    markOfflineSaleStatus(params.organizationId, item.queueId, 'failed', msg);
    return { ok: false, error: msg };
  } finally {
    if (timeoutId !== undefined) {
      globalThis.clearTimeout(timeoutId);
    }
    activeSyncOrgs.delete(params.organizationId);
  }
}

async function syncSingleQueuedSale(
  item: QueuedOfflineSale,
  settingId?: string,
  prefetchedContext?: PrefetchedSaleBranchContext
) {
  await processPosSale({
    organizationId: item.organizationId,
    branchId: item.branchId,
    locationId: item.locationId,
    locationName: item.locationName,
    terminalId: item.terminalId,
    settingId,
    cashierName: item.cashierName,
    cashSessionId: item.cashSessionId,
    customerId: item.customerId,
    customerName: item.customerName,
    orderDiscountMinor: item.cartDiscountMinor,
    orderType: item.orderType,
    tableNumber: item.tableNumber,
    orderNote: item.orderNote,
    saleBoms: prefetchedContext?.saleBoms,
    prefetchedBatchIdsByProduct: prefetchedContext?.batchIdsByProduct,
    prefetchedBranchProductsWithLocRows: prefetchedContext?.branchProductsWithLocRows,
    items: item.lines.map((l) => ({
      productId: l.productId,
      productName: l.productName,
      sku: l.sku,
      locationId: l.locationId,
      locationName: l.locationName,
      unitCode: l.unitCode,
      unitName: l.unitName,
      conversionFactor: l.conversionFactor,
      quantity: l.quantity,
      discountMinor: l.discountMinor,
      taxCategory: l.taxRateBps > 0 ? 'standard' : 'exempt',
      itemNote: l.itemNote,
      prepLocationId: l.prepLocationId,
    })),
    payments: item.payments,
    idempotencyKey: item.idempotencyKey,
  });
}
