import type { BranchInventory, Category, Product, SinglePaymentMethod } from '../types/pos';

export interface OfflineCartLine {
  productId: string;
  productName: string;
  sku: string;
  unitCode?: string;
  unitName?: string;
  conversionFactor?: number;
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

const QUEUE_KEY_PREFIX = 'skymaxpos_offline_sales_v1_';
const LEGACY_QUEUE_KEY_PREFIX = 'sellar_offline_sales_v1_';
const CATALOG_KEY_PREFIX = 'skymaxpos_offline_catalog_v1_';
const LEGACY_CATALOG_KEY_PREFIX = 'sellar_offline_catalog_v1_';
export const OFFLINE_QUEUE_UPDATED_EVENT = 'skymaxpos-offline-queue-updated';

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
    const newKey = `${QUEUE_KEY_PREFIX}${organizationId}`;
    const legacyKey = `${LEGACY_QUEUE_KEY_PREFIX}${organizationId}`;
    const raw = storage.getItem(newKey) || storage.getItem(legacyKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!storage.getItem(newKey) && Array.isArray(parsed)) {
      storage.setItem(newKey, JSON.stringify(parsed));
      storage.removeItem(legacyKey);
    }
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineSalesQueue(organizationId: string, queue: QueuedOfflineSale[]) {
  const storage = getStorage();
  if (!storage || !organizationId) return;
  storage.setItem(`${QUEUE_KEY_PREFIX}${organizationId}`, JSON.stringify(queue));
  storage.removeItem(`${LEGACY_QUEUE_KEY_PREFIX}${organizationId}`);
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
    const newKey = `${CATALOG_KEY_PREFIX}${organizationId}_${branchId}`;
    const legacyKey = `${LEGACY_CATALOG_KEY_PREFIX}${organizationId}_${branchId}`;
    const raw = storage.getItem(newKey) || storage.getItem(legacyKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedCatalogSnapshot;
    if (!storage.getItem(newKey)) {
      storage.setItem(newKey, raw);
      storage.removeItem(legacyKey);
    }
    return parsed;
  } catch {
    return null;
  }
}

export function shouldQueueOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;

  const rawMsg =
    err instanceof Error ? err.message : typeof err === 'string' ? err : String(err || '');
  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';

  let extractedMsg = rawMsg;
  let extractedCode = rawCode;
  if (rawMsg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMsg) as { error?: unknown; errorCode?: unknown };
      if (typeof parsed.error === 'string') {
        extractedMsg = `${parsed.error} ${rawMsg}`;
      }
      if (typeof parsed.errorCode === 'string' && !extractedCode) {
        extractedCode = parsed.errorCode;
      }
    } catch {
      // Non-JSON message
    }
  }

  const msg = extractedMsg.toLowerCase();
  const code = extractedCode.toLowerCase();

  if (
    msg.includes('permission-denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('insufficient stock') ||
    msg.includes('duplicate transaction') ||
    msg.includes('payment tendered') ||
    msg.includes('cash register session')
  ) {
    return false;
  }

  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'firestore/unavailable' ||
    code === 'firestore/deadline-exceeded'
  ) {
    return true;
  }

  return (
    msg.includes('offline') ||
    msg.includes('connection failed') ||
    msg.includes('could not reach cloud firestore') ||
    msg.includes('failed to get document') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('deadline-exceeded') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('transport errored')
  );
}
