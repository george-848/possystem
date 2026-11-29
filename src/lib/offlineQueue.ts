import type { BranchInventory, Category, Product, SinglePaymentMethod } from '../types/pos';

export interface OfflineCartLine {
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  unitPriceMinor: number;
  costPriceMinor: number;
  discountMinor: number;
  taxRateBps: number;
}

export interface QueuedOfflineSale {
  queueId: string;
  idempotencyKey: string;
  organizationId: string;
  branchId: string;
  cashierId: string;
  cashierName: string;
  cashSessionId?: string;
  customerId?: string;
  customerName?: string;
  taxIncludedInPrice: boolean;
  lines: OfflineCartLine[];
  cartDiscountMinor: number;
  payments: Array<{ method: SinglePaymentMethod; amountMinor: number; reference?: string }>;
  totalMinor: number;
  createdAtIso: string;
  syncStatus: 'pending' | 'syncing' | 'failed';
  lastError?: string;
}

export interface CachedCatalogSnapshot {
  organizationId: string;
  branchId: string;
  cachedAtIso: string;
  products: Product[];
  categories: Category[];
  inventory: BranchInventory[];
}

const QUEUE_KEY_PREFIX = 'sellar_offline_sales_v1_';
const CATALOG_KEY_PREFIX = 'sellar_offline_catalog_v1_';
export const OFFLINE_QUEUE_UPDATED_EVENT = 'sellar-offline-queue-updated';

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function emitQueueUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_UPDATED_EVENT));
  }
}

export function getOfflineSalesQueue(organizationId: string): QueuedOfflineSale[] {
  const storage = getStorage();
  if (!storage || !organizationId) return [];
  try {
    const raw = storage.getItem(`${QUEUE_KEY_PREFIX}${organizationId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineSalesQueue(organizationId: string, queue: QueuedOfflineSale[]) {
  const storage = getStorage();
  if (!storage || !organizationId) return;
  storage.setItem(`${QUEUE_KEY_PREFIX}${organizationId}`, JSON.stringify(queue));
  emitQueueUpdated();
}

export function enqueueOfflineSale(sale: QueuedOfflineSale): QueuedOfflineSale[] {
  const current = getOfflineSalesQueue(sale.organizationId);
  if (current.some((s) => s.idempotencyKey === sale.idempotencyKey)) {
    return current;
  }
  const next = [...current, sale];
  saveOfflineSalesQueue(sale.organizationId, next);
  return next;
}

export function markOfflineSaleStatus(
  organizationId: string,
  queueId: string,
  syncStatus: 'pending' | 'syncing' | 'failed',
  lastError?: string
): QueuedOfflineSale[] {
  const current = getOfflineSalesQueue(organizationId);
  const next = current.map((item) =>
    item.queueId === queueId ? { ...item, syncStatus, lastError } : item
  );
  saveOfflineSalesQueue(organizationId, next);
  return next;
}

export function removeOfflineSale(
  organizationId: string,
  queueId: string
): QueuedOfflineSale[] {
  const current = getOfflineSalesQueue(organizationId);
  const next = current.filter((item) => item.queueId !== queueId);
  saveOfflineSalesQueue(organizationId, next);
  return next;
}

export function saveOfflineCatalog(snapshot: CachedCatalogSnapshot) {
  const storage = getStorage();
  if (!storage || !snapshot.organizationId || !snapshot.branchId) return;
  try {
    storage.setItem(
      `${CATALOG_KEY_PREFIX}${snapshot.organizationId}_${snapshot.branchId}`,
      JSON.stringify(snapshot)
    );
  } catch {
    // Ignore quota exhaustion in localStorage
  }
}

export function loadOfflineCatalog(
  organizationId: string,
  branchId: string
): CachedCatalogSnapshot | null {
  const storage = getStorage();
  if (!storage || !organizationId || !branchId) return null;
  try {
    const raw = storage.getItem(
      `${CATALOG_KEY_PREFIX}${organizationId}_${branchId}`
    );
    if (!raw) return null;
    return JSON.parse(raw) as CachedCatalogSnapshot;
  } catch {
    return null;
  }
}

export function shouldQueueOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const msg =
    err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('failed to get document because the client is offline')
  );
}
