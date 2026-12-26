import { getEffectiveOnlineStatus } from '../hooks/useOnlineStatus';
import type {
  BranchInventory,
  Category,
  InventoryLocation,
  LocationInventory,
  Product,
  SinglePaymentMethod,
} from '../types/pos';

export interface OfflineCartLine {
  productId: string;
  productName: string;
  sku: string;
  locationId?: string;
  locationName?: string;
  unitCode?: string;
  unitName?: string;
  conversionFactor?: number;
  quantity: number;
  unitPriceMinor: number;
  costPriceMinor: number;
  discountMinor: number;
  taxRateBps: number;
  itemNote?: string;
  prepLocationId?: string;
}

export interface QueuedOfflineSale {
  queueId: string;
  idempotencyKey: string;
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  terminalId?: string;
  cashierId: string;
  cashierName: string;
  cashSessionId?: string;
  customerId?: string;
  customerName?: string;
  taxIncludedInPrice: boolean;
  orderType?: 'dine_in' | 'takeaway' | 'delivery';
  tableNumber?: string;
  orderNote?: string;
  lines: OfflineCartLine[];
  cartDiscountMinor: number;
  payments: Array<{ method: SinglePaymentMethod; amountMinor: number; reference?: string }>;
  totalMinor: number;
  createdAtIso: string;
  syncStatus: 'pending' | 'syncing' | 'failed';
  syncStartedAtIso?: string;
  lastError?: string;
}

export interface OfflineTerminalPresence {
  tabId: string;
  organizationId: string;
  organizationName?: string;
  branchId: string;
  branchCode?: string;
  branchName?: string;
  userId: string;
  userName: string;
  roleName?: string;
  cashSessionId?: string;
  terminalName?: string;
  route?: string;
  isOnline: boolean;
  queuedCount: number;
  lastSeenIso?: string;
  offlineSinceIso?: string;
  updatedAtIso: string;
  source?: 'local' | 'remote';
}

export interface CachedCatalogSnapshot {
  organizationId: string;
  branchId: string;
  cachedAtIso: string;
  products: Product[];
  categories: Category[];
  inventory: BranchInventory[];
  locations?: InventoryLocation[];
  locationInventory?: LocationInventory[];
}

const QUEUE_KEY_PREFIX = 'skymaxpos_offline_sales_v1_';
const CATALOG_KEY_PREFIX = 'skymaxpos_offline_catalog_v1_';
const TERMINALS_KEY_PREFIX = 'skymaxpos_offline_terminals_v1_';
const TAB_ID_STORAGE_KEY = 'skymaxpos_terminal_tab_id_v1';
const TERMINAL_PRESENCE_TTL_MS = 90_000;
const STALE_SYNCING_MS = 20_000;

export const OFFLINE_QUEUE_UPDATED_EVENT = 'skymaxpos-offline-queue-updated';
export const OFFLINE_BROADCAST_CHANNEL = 'skymaxpos_offline_sync_v1';

let memoryTabId = '';
let sharedBroadcastChannel: BroadcastChannel | null = null;
const memoryQueueCache = new Map<string, { raw: string | null; items: QueuedOfflineSale[] }>();
const catalogQuotaWarnings = new Map<string, string>();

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

export function getOfflineBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  try {
    if (!sharedBroadcastChannel) {
      sharedBroadcastChannel = new BroadcastChannel(OFFLINE_BROADCAST_CHANNEL);
    }
    return sharedBroadcastChannel;
  } catch {
    return null;
  }
}

export function closeOfflineBroadcastChannel(): void {
  if (!sharedBroadcastChannel) return;
  try {
    sharedBroadcastChannel.close();
  } catch {
    // Ignore close errors
  } finally {
    sharedBroadcastChannel = null;
  }
}

export function getOrCreateTabId(): string {
  if (memoryTabId) return memoryTabId;
  const fallback = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const existing = window.sessionStorage.getItem(TAB_ID_STORAGE_KEY);
      if (existing) {
        memoryTabId = existing;
        return existing;
      }
      window.sessionStorage.setItem(TAB_ID_STORAGE_KEY, fallback);
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
  memoryTabId = fallback;
  return fallback;
}

function emitQueueUpdated(organizationId?: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_UPDATED_EVENT, { detail: { organizationId } }));
  }
  const channel = getOfflineBroadcastChannel();
  if (channel) {
    try {
      channel.postMessage({ type: 'offline_sync_updated', organizationId, ts: Date.now() });
    } catch {
      // Ignore closed/blocked BroadcastChannel errors
    }
  }
}

export function isOfflineStorageKeyForOrg(
  key: string | null | undefined,
  organizationId: string
): boolean {
  if (!key || !organizationId) return false;
  return (
    key === `${QUEUE_KEY_PREFIX}${organizationId}` ||
    key === `${TERMINALS_KEY_PREFIX}${organizationId}`
  );
}

export function getOfflineSalesQueue(organizationId: string): QueuedOfflineSale[] {
  const storage = getStorage();
  const orgId = (organizationId || '').trim();
  if (!storage || !orgId) return [];
  try {
    const raw = storage.getItem(`${QUEUE_KEY_PREFIX}${orgId}`);
    const cached = memoryQueueCache.get(orgId);
    if (cached && cached.raw === raw) {
      return cached.items;
    }
    if (!raw) {
      memoryQueueCache.set(orgId, { raw: null, items: [] });
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      memoryQueueCache.set(orgId, { raw, items: [] });
      return [];
    }
    const items = parsed.filter(
      (item): item is QueuedOfflineSale =>
        Boolean(item) && typeof item === 'object' && item.organizationId === orgId
    );
    memoryQueueCache.set(orgId, { raw, items });
    return items;
  } catch {
    return [];
  }
}

export function getAllOfflineSalesQueues(): QueuedOfflineSale[] {
  const storage = getStorage();
  if (!storage) return [];
  const results: QueuedOfflineSale[] = [];
  const seenOrgIds = new Set<string>();
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !key.startsWith(QUEUE_KEY_PREFIX)) continue;
      const orgId = key.slice(QUEUE_KEY_PREFIX.length);
      if (orgId && !seenOrgIds.has(orgId)) {
        seenOrgIds.add(orgId);
        results.push(...getOfflineSalesQueue(orgId));
      }
    }
  } catch {
    return results;
  }
  return results;
}

function saveOfflineSalesQueue(organizationId: string, queue: QueuedOfflineSale[]) {
  const storage = getStorage();
  if (!storage || !organizationId) return;
  const serialized = JSON.stringify(queue);
  storage.setItem(`${QUEUE_KEY_PREFIX}${organizationId}`, serialized);
  memoryQueueCache.set(organizationId, { raw: serialized, items: queue });
  emitQueueUpdated(organizationId);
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
  const nowIso = syncStatus === 'syncing' ? new Date().toISOString() : undefined;
  const next = current.map((item) =>
    item.queueId === queueId
      ? {
          ...item,
          syncStatus,
          syncStartedAtIso: nowIso,
          lastError,
        }
      : item
  );
  saveOfflineSalesQueue(organizationId, next);
  return next;
}

export function recoverStaleSyncingSales(
  organizationId: string,
  maxAgeMs = STALE_SYNCING_MS
): number {
  const current = getOfflineSalesQueue(organizationId);
  if (current.length === 0) return 0;
  const now = Date.now();
  let recovered = 0;
  const next = current.map((item) => {
    if (item.syncStatus !== 'syncing') return item;
    const startedMs = item.syncStartedAtIso ? Date.parse(item.syncStartedAtIso) : NaN;
    const isStale = !Number.isFinite(startedMs) || now - startedMs >= maxAgeMs;
    if (!isStale) return item;
    recovered += 1;
    return {
      ...item,
      syncStatus: 'pending' as const,
      syncStartedAtIso: undefined,
      lastError: item.lastError || 'Recovered after interrupted sync.',
    };
  });
  if (recovered > 0) {
    saveOfflineSalesQueue(organizationId, next);
  }
  return recovered;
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

export function buildOfflineQueueBackupJson(params: {
  organizationId: string;
  organizationName?: string;
}): string {
  const items = getOfflineSalesQueue(params.organizationId);
  const totalMinor = items.reduce((sum, item) => sum + (item.totalMinor || 0), 0);
  const failedCount = items.filter((item) => item.syncStatus === 'failed').length;
  const payload = {
    schema: 'skymaxpos.offline_sales_queue.backup.v1',
    exportedAtIso: new Date().toISOString(),
    organizationId: params.organizationId,
    organizationName: params.organizationName || undefined,
    itemCount: items.length,
    failedCount,
    totalMinor,
    items,
  };
  return JSON.stringify(payload, null, 2);
}

function readPresenceMap(
  storage: Storage,
  key: string,
  expectedOrganizationId?: string
): Record<string, OfflineTerminalPresence> {
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, OfflineTerminalPresence>;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const cleaned: Record<string, OfflineTerminalPresence> = {};
    let changed = false;
    for (const [tabId, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object' || !entry.organizationId) {
        changed = true;
        continue;
      }
      if (expectedOrganizationId && entry.organizationId !== expectedOrganizationId) {
        changed = true;
        continue;
      }
      const updatedMs = Date.parse(entry.updatedAtIso || '');
      const isFresh = Number.isFinite(updatedMs) && now - updatedMs <= TERMINAL_PRESENCE_TTL_MS;
      if (!isFresh || (entry.isOnline && (entry.queuedCount || 0) === 0)) {
        changed = true;
        continue;
      }
      cleaned[tabId] = entry;
    }
    if (changed) {
      if (Object.keys(cleaned).length === 0) {
        storage.removeItem(key);
      } else {
        storage.setItem(key, JSON.stringify(cleaned));
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function getOfflineTerminalPresences(organizationId: string): OfflineTerminalPresence[] {
  const storage = getStorage();
  const orgId = (organizationId || '').trim();
  if (!storage || !orgId) return [];
  const map = readPresenceMap(storage, `${TERMINALS_KEY_PREFIX}${orgId}`, orgId);
  return Object.values(map).sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
}

export function getAllOfflineTerminalPresences(): OfflineTerminalPresence[] {
  const storage = getStorage();
  if (!storage) return [];
  const all: OfflineTerminalPresence[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(TERMINALS_KEY_PREFIX)) {
        const orgId = key.slice(TERMINALS_KEY_PREFIX.length);
        const map = readPresenceMap(storage, key, orgId || undefined);
        all.push(...Object.values(map));
      }
    }
  } catch {
    return all;
  }
  return all.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
}

export function upsertOfflineTerminalPresence(
  presence: Omit<OfflineTerminalPresence, 'tabId' | 'updatedAtIso'>
): void {
  const storage = getStorage();
  if (!storage || !presence.organizationId) return;
  const tabId = getOrCreateTabId();
  const key = `${TERMINALS_KEY_PREFIX}${presence.organizationId}`;
  const map = readPresenceMap(storage, key, presence.organizationId);

  if (presence.isOnline && presence.queuedCount === 0) {
    if (tabId in map) {
      delete map[tabId];
      if (Object.keys(map).length === 0) {
        storage.removeItem(key);
      } else {
        storage.setItem(key, JSON.stringify(map));
      }
      emitQueueUpdated(presence.organizationId);
    }
    return;
  }

  map[tabId] = {
    ...presence,
    tabId,
    updatedAtIso: new Date().toISOString(),
  };
  try {
    storage.setItem(key, JSON.stringify(map));
    emitQueueUpdated(presence.organizationId);
  } catch {
    // Ignore storage quota failures
  }
}

export function clearOfflineTerminalPresence(organizationId: string, tabId?: string): void {
  const storage = getStorage();
  if (!storage || !organizationId) return;
  const targetTabId = tabId || getOrCreateTabId();
  const key = `${TERMINALS_KEY_PREFIX}${organizationId}`;
  const map = readPresenceMap(storage, key, organizationId);
  if (!(targetTabId in map)) return;
  delete map[targetTabId];
  if (Object.keys(map).length === 0) {
    storage.removeItem(key);
  } else {
    storage.setItem(key, JSON.stringify(map));
  }
  emitQueueUpdated(organizationId);
}

export function getOfflineCatalogQuotaWarning(
  organizationId: string,
  branchId: string
): string | null {
  return catalogQuotaWarnings.get(`${organizationId}_${branchId}`) || null;
}

export function saveOfflineCatalog(snapshot: CachedCatalogSnapshot): {
  saved: boolean;
  compacted?: boolean;
  quotaExceeded?: boolean;
} {
  const storage = getStorage();
  if (!storage || !snapshot.organizationId || !snapshot.branchId) {
    return { saved: false };
  }
  const cacheKey = `${CATALOG_KEY_PREFIX}${snapshot.organizationId}_${snapshot.branchId}`;
  const warnKey = `${snapshot.organizationId}_${snapshot.branchId}`;
  try {
    storage.setItem(cacheKey, JSON.stringify(snapshot));
    catalogQuotaWarnings.delete(warnKey);
    return { saved: true };
  } catch {
    // Retry with compact products (drop heavy descriptive/image fields) before giving up
    try {
      const compactSnapshot: CachedCatalogSnapshot = {
        ...snapshot,
        products: snapshot.products.map((p) => {
          const { description: _d, imageUrl: _i, ...rest } = p;
          return rest as Product;
        }),
      };
      storage.setItem(cacheKey, JSON.stringify(compactSnapshot));
      catalogQuotaWarnings.delete(warnKey);
      return { saved: true, compacted: true };
    } catch {
      const msg =
        'Offline catalog cache reached browser storage limit. Some new product updates may not be available offline on this device.';
      catalogQuotaWarnings.set(warnKey, msg);
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn(`[OfflineCatalog] ${msg}`, {
          organizationId: snapshot.organizationId,
          branchId: snapshot.branchId,
          productCount: snapshot.products.length,
        });
      }
      return { saved: false, quotaExceeded: true };
    }
  }
}

export function loadOfflineCatalog(
  organizationId: string,
  branchId: string
): CachedCatalogSnapshot | null {
  const storage = getStorage();
  if (!storage || !organizationId || !branchId) return null;
  try {
    const raw = storage.getItem(`${CATALOG_KEY_PREFIX}${organizationId}_${branchId}`);
    if (!raw) return null;
    return JSON.parse(raw) as CachedCatalogSnapshot;
  } catch {
    return null;
  }
}

export function shouldQueueOfflineError(err: unknown): boolean {
  if (!getEffectiveOnlineStatus()) return true;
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
