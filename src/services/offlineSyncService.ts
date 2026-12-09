import {
  getOfflineSalesQueue,
  markOfflineSaleStatus,
  removeOfflineSale,
  shouldQueueOfflineError,
  type QueuedOfflineSale,
} from '../lib/offlineQueue';
import { processPosSale } from './posService';

const activeSyncOrgs = new Set<string>();

async function isServerReachable(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (typeof fetch !== 'function') {
    return true;
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 4000);
  try {
    await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function replayOfflineSalesQueue(params: {
  organizationId: string;
  settingId?: string;
}): Promise<{ syncedCount: number; failedCount: number; remainingCount: number }> {
  const queue = getOfflineSalesQueue(params.organizationId);
  if (queue.length === 0) {
    return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
  }

  if (activeSyncOrgs.has(params.organizationId)) {
    return { syncedCount: 0, failedCount: 0, remainingCount: queue.length };
  }

  const reachable = await isServerReachable();
  if (!reachable) {
    return { syncedCount: 0, failedCount: 0, remainingCount: queue.length };
  }

  activeSyncOrgs.add(params.organizationId);
  let syncedCount = 0;
  let failedCount = 0;

  try {
    for (const item of queue) {
      markOfflineSaleStatus(params.organizationId, item.queueId, 'syncing');
      let timeoutId: ReturnType<typeof globalThis.setTimeout> | undefined;
      try {
        await Promise.race([
          syncSingleQueuedSale(item, params.settingId),
          new Promise<never>((_, reject) => {
            timeoutId = globalThis.setTimeout(() => {
              reject(new Error('Connection timed out while reaching server.'));
            }, 15000);
          }),
        ]);
        removeOfflineSale(params.organizationId, item.queueId);
        syncedCount += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sync failed';
        // If idempotency already recorded it on server, remove from local queue cleanly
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
          break;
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

  const remainingCount = getOfflineSalesQueue(params.organizationId).length;
  return { syncedCount, failedCount, remainingCount };
}

async function syncSingleQueuedSale(item: QueuedOfflineSale, settingId?: string) {
  await processPosSale({
    organizationId: item.organizationId,
    branchId: item.branchId,
    settingId,
    cashierName: item.cashierName,
    cashSessionId: item.cashSessionId,
    customerId: item.customerId,
    customerName: item.customerName,
    orderDiscountMinor: item.cartDiscountMinor,
    items: item.lines.map((l) => ({
      productId: l.productId,
      productName: l.productName,
      sku: l.sku,
      unitCode: l.unitCode,
      unitName: l.unitName,
      conversionFactor: l.conversionFactor,
      quantity: l.quantity,
      discountMinor: l.discountMinor,
      taxCategory: l.taxRateBps > 0 ? 'standard' : 'exempt',
    })),
    payments: item.payments,
    idempotencyKey: item.idempotencyKey,
  });
}
