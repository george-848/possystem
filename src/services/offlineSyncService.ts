import {
  getOfflineSalesQueue,
  markOfflineSaleStatus,
  removeOfflineSale,
  shouldQueueOfflineError,
  type QueuedOfflineSale,
} from '../lib/offlineQueue';
import { processPosSale } from './posService';

export async function replayOfflineSalesQueue(params: {
  organizationId: string;
  settingId?: string;
}): Promise<{ syncedCount: number; failedCount: number; remainingCount: number }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const queue = getOfflineSalesQueue(params.organizationId);
    return { syncedCount: 0, failedCount: 0, remainingCount: queue.length };
  }

  const queue = getOfflineSalesQueue(params.organizationId);
  if (queue.length === 0) {
    return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
  }

  let syncedCount = 0;
  let failedCount = 0;

  for (const item of queue) {
    if (item.syncStatus === 'syncing') continue;
    markOfflineSaleStatus(params.organizationId, item.queueId, 'syncing');
    try {
      await syncSingleQueuedSale(item, params.settingId);
      removeOfflineSale(params.organizationId, item.queueId);
      syncedCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      // If idempotency already recorded it on server, remove from local queue cleanly
      if (msg.toLowerCase().includes('idempotency') || msg.toLowerCase().includes('duplicate transaction')) {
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
    }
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
      quantity: l.quantity,
      discountMinor: l.discountMinor,
      taxCategory: l.taxRateBps > 0 ? 'standard' : 'exempt',
    })),
    payments: item.payments,
    idempotencyKey: item.idempotencyKey,
  });
}
