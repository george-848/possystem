import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type { ScopedApiKey, StorefrontEnhancements } from '../types/extensions';
import type { StorefrontOrder } from '../types/pos';

export type ExtensionNamespace =
  | 'variants'
  | 'modifiers'
  | 'serial_units'
  | 'warranty_claims'
  | 'customer_payments'
  | 'payment_verifications'
  | 'storefront_enhancements'
  | 'messaging_config'
  | 'alert_schedule'
  | 'alert_logs'
  | 'backup_history'
  | 'dining_tables'
  | 'staff_tips'
  | 'held_orders';

const LOCAL_PREFIX = 'skymaxpos_ext_v1_';
const MAX_EXTENSION_JSON_BYTES = 390_000;

interface SharedExtEntry {
  rawJson: string | null;
  parsed: unknown;
  hasSnapshot: boolean;
  listeners: Set<(value: unknown) => void>;
  unsub: Unsubscribe | null;
  inFlightLoad: Promise<unknown> | null;
}

const sharedExtEntries = new Map<string, SharedExtEntry>();
let activeAuthUidForExtCache: string | null = null;

function clearAllExtCache(): void {
  for (const entry of sharedExtEntries.values()) {
    entry.unsub?.();
  }
  sharedExtEntries.clear();
}

onAuthStateChanged(auth, (user) => {
  const nextUid = user?.uid || null;
  if (activeAuthUidForExtCache && activeAuthUidForExtCache !== nextUid) {
    clearAllExtCache();
  }
  activeAuthUidForExtCache = nextUid;
});

function getOrCreateEntry(docId: string): SharedExtEntry {
  let entry = sharedExtEntries.get(docId);
  if (!entry) {
    entry = {
      rawJson: null,
      parsed: undefined,
      hasSnapshot: false,
      listeners: new Set(),
      unsub: null,
      inFlightLoad: null,
    };
    sharedExtEntries.set(docId, entry);
  }
  return entry;
}

function writeLocalMirror<T>(orgId: string, namespace: ExtensionNamespace, value: T): void {
  try {
    window.localStorage.setItem(`${LOCAL_PREFIX}${orgId}_${namespace}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function getExtensionDocId(orgId: string, namespace: ExtensionNamespace): string {
  return `${orgId}_${namespace}`;
}

export async function loadExtensionDocCloud<T>(
  orgId: string,
  namespace: ExtensionNamespace,
  fallback: T
): Promise<T> {
  const cleanOrg = orgId.trim();
  if (!cleanOrg) return fallback;
  const docId = getExtensionDocId(cleanOrg, namespace);
  const entry = getOrCreateEntry(docId);

  if (entry.hasSnapshot && entry.parsed !== undefined) {
    return (entry.parsed as T) ?? fallback;
  }

  if (entry.inFlightLoad) {
    const result = await entry.inFlightLoad;
    return result !== undefined ? (result as T) : fallback;
  }

  const req = (async (): Promise<unknown> => {
    try {
      const snap = await getDoc(doc(db, 'tenantExtensionDocs', docId));
      if (!snap.exists()) return undefined;
      const raw = String(snap.data()?.payloadJson || '');
      if (!raw) return undefined;
      if (raw === entry.rawJson && entry.parsed !== undefined) {
        entry.hasSnapshot = true;
        return entry.parsed;
      }
      const parsed = JSON.parse(raw) as T;
      entry.rawJson = raw;
      entry.parsed = parsed;
      entry.hasSnapshot = true;
      writeLocalMirror(cleanOrg, namespace, parsed);
      return parsed;
    } catch {
      return undefined;
    } finally {
      entry.inFlightLoad = null;
    }
  })();

  entry.inFlightLoad = req;
  const resolved = await req;
  return resolved !== undefined ? (resolved as T) : fallback;
}

export async function saveExtensionDocCloud<T>(
  orgId: string,
  namespace: ExtensionNamespace,
  value: T
): Promise<void> {
  const cleanOrg = orgId.trim();
  const uid = auth.currentUser?.uid;
  if (!cleanOrg) return;

  const payloadJson = JSON.stringify(value);
  const docId = getExtensionDocId(cleanOrg, namespace);
  const entry = getOrCreateEntry(docId);

  // Always mirror locally and update shared cache immediately for 0ms cross-component sync
  writeLocalMirror(cleanOrg, namespace, value);
  if (entry.rawJson !== payloadJson) {
    entry.rawJson = payloadJson;
    entry.parsed = value;
    entry.hasSnapshot = true;
    for (const listener of entry.listeners) {
      listener(value);
    }
  }

  if (!uid) return;

  if (payloadJson.length > MAX_EXTENSION_JSON_BYTES) {
    throw new Error(
      `Extension dataset "${namespace}" exceeds cloud sync size limit (${MAX_EXTENSION_JSON_BYTES} bytes).`
    );
  }

  try {
    await setDoc(doc(db, 'tenantExtensionDocs', docId), {
      docId,
      organizationId: cleanOrg,
      namespace,
      payloadJson,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tenantExtensionDocs/${docId}`);
  }
}

export function subscribeExtensionDocCloud<T>(
  orgId: string,
  namespace: ExtensionNamespace,
  onData: (value: T) => void
): Unsubscribe {
  const cleanOrg = orgId.trim();
  if (!cleanOrg) return () => {};
  const docId = getExtensionDocId(cleanOrg, namespace);
  const entry = getOrCreateEntry(docId);
  const typedListener = onData as (value: unknown) => void;
  entry.listeners.add(typedListener);

  if (entry.hasSnapshot && entry.parsed !== undefined) {
    onData(entry.parsed as T);
  }

  if (!entry.unsub) {
    entry.unsub = onSnapshot(
      doc(db, 'tenantExtensionDocs', docId),
      (snap) => {
        if (!snap.exists()) return;
        const raw = String(snap.data()?.payloadJson || '');
        if (!raw || raw === entry.rawJson) return;
        try {
          const parsed = JSON.parse(raw) as T;
          entry.rawJson = raw;
          entry.parsed = parsed;
          entry.hasSnapshot = true;
          writeLocalMirror(cleanOrg, namespace, parsed);
          for (const listener of entry.listeners) {
            listener(parsed);
          }
        } catch {
          // Ignore malformed JSON
        }
      },
      () => {
        // Quiet fallback to cached data when offline or denied
      }
    );
  }

  return () => {
    entry.listeners.delete(typedListener);
    if (entry.listeners.size === 0 && entry.unsub) {
      entry.unsub();
      entry.unsub = null;
    }
  };
}

export interface PublicStorefrontSettingsPayload {
  deliveryZones: StorefrontEnhancements['deliveryZones'];
  allowPromoCodes: boolean;
  allowGiftCards: boolean;
  requireOnlinePaymentForDelivery: boolean;
  orderTracking: Record<
    string,
    {
      orderNumber: string;
      status: string;
      zoneName?: string;
      riderName?: string;
      updatedAtIso: string;
    }
  >;
}

export async function savePublicStorefrontSettingsCloud(
  orgId: string,
  enhancements: StorefrontEnhancements,
  orders: StorefrontOrder[] = []
): Promise<void> {
  const cleanOrg = orgId.trim();
  const uid = auth.currentUser?.uid;
  if (!cleanOrg || !uid) return;

  const orderById = new Map(orders.map((o) => [o.orderId, o]));
  const trackingMap: PublicStorefrontSettingsPayload['orderTracking'] = {};

  for (const [orderId, info] of Object.entries(enhancements.orderDispatchByOrderId || {})) {
    const code = info.trackingCode?.trim().toUpperCase();
    if (!code) continue;
    const order = orderById.get(orderId);
    // Intentionally omit customer phone/email/address and rider phone from public doc
    trackingMap[code] = {
      orderNumber: order?.orderNumber || orderId.slice(0, 8),
      status: order?.status || 'dispatched',
      ...(info.zoneName ? { zoneName: info.zoneName.slice(0, 80) } : {}),
      ...(info.riderName ? { riderName: info.riderName.slice(0, 80) } : {}),
      updatedAtIso: info.updatedAtIso || new Date().toISOString(),
    };
  }

  const deliveryZonesJson = JSON.stringify((enhancements.deliveryZones || []).slice(0, 100));
  const orderTrackingJson = JSON.stringify(trackingMap);

  try {
    await setDoc(doc(db, 'publicStorefrontSettings', cleanOrg), {
      organizationId: cleanOrg,
      deliveryZonesJson: deliveryZonesJson.slice(0, 49000),
      allowPromoCodes: Boolean(enhancements.allowPromoCodes),
      allowGiftCards: Boolean(enhancements.allowGiftCards),
      requireOnlinePaymentForDelivery: Boolean(enhancements.requireOnlinePaymentForDelivery),
      orderTrackingJson: orderTrackingJson.slice(0, 99000),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `publicStorefrontSettings/${cleanOrg}`);
  }
}

export async function loadPublicStorefrontSettingsCloud(
  orgId: string
): Promise<PublicStorefrontSettingsPayload | null> {
  const cleanOrg = orgId.trim();
  if (!cleanOrg) return null;
  try {
    const snap = await getDoc(doc(db, 'publicStorefrontSettings', cleanOrg));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      deliveryZones: JSON.parse(String(data.deliveryZonesJson || '[]')) as StorefrontEnhancements['deliveryZones'],
      allowPromoCodes: Boolean(data.allowPromoCodes ?? true),
      allowGiftCards: Boolean(data.allowGiftCards ?? true),
      requireOnlinePaymentForDelivery: Boolean(data.requireOnlinePaymentForDelivery ?? false),
      orderTracking: JSON.parse(String(data.orderTrackingJson || '{}')) as PublicStorefrontSettingsPayload['orderTracking'],
    };
  } catch {
    return null;
  }
}

export async function listApiKeysCloud(orgId: string): Promise<ScopedApiKey[]> {
  const cleanOrg = orgId.trim();
  if (!cleanOrg) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'apiKeys'),
        where('organizationId', '==', cleanOrg),
        limit(100)
      )
    );
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        keyId: String(data.keyId || d.id),
        organizationId: String(data.organizationId || cleanOrg),
        name: String(data.name || ''),
        keyPrefix: String(data.keyPrefix || ''),
        keyHash: String(data.keyHash || ''),
        scopes: Array.isArray(data.scopes) ? data.scopes.map(String) : [],
        status: data.status === 'revoked' ? 'revoked' : 'active',
        lastUsedAtIso: data.lastUsedAtIso ? String(data.lastUsedAtIso) : undefined,
        createdAtIso:
          data.createdAt &&
          typeof data.createdAt === 'object' &&
          'toDate' in data.createdAt &&
          typeof (data.createdAt as { toDate?: unknown }).toDate === 'function'
            ? ((data.createdAt as { toDate: () => Date }).toDate()).toISOString()
            : new Date().toISOString(),
      };
    });
  } catch {
    return [];
  }
}

export async function saveApiKeyRecordCloud(record: ScopedApiKey): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  try {
    await setDoc(doc(db, 'apiKeys', record.keyId), {
      keyId: record.keyId,
      organizationId: record.organizationId,
      name: record.name.trim().slice(0, 80),
      keyPrefix: record.keyPrefix.slice(0, 40),
      keyHash: record.keyHash,
      scopes: record.scopes.slice(0, 20),
      status: 'active',
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `apiKeys/${record.keyId}`);
  }
}

export async function updateApiKeyStatusCloud(
  keyId: string,
  status: 'active' | 'revoked'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'apiKeys', keyId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `apiKeys/${keyId}`);
  }
}

export async function deleteApiKeyCloud(keyId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'apiKeys', keyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `apiKeys/${keyId}`);
  }
}

const RESTORABLE_COLLECTION_ID_KEYS: Record<string, string> = {
  products: 'productId',
  categories: 'categoryId',
  branchInventory: 'inventoryId',
  sales: 'saleId',
  customers: 'customerId',
  suppliers: 'supplierId',
  purchases: 'purchaseId',
  expenses: 'expenseId',
  stocktakes: 'stocktakeId',
  accountingAccounts: 'accountId',
  journalEntries: 'entryId',
  employees: 'employeeId',
};

export async function restoreTenantBackupToFirestore(
  orgId: string,
  collections: Record<string, unknown[]>,
  onProgress?: (label: string, restored: number) => void
): Promise<{ restoredCount: number; skippedCount: number }> {
  const cleanOrg = orgId.trim();
  const uid = auth.currentUser?.uid;
  if (!cleanOrg || !uid) throw new Error('Authentication required to restore backup.');

  let restoredCount = 0;
  let skippedCount = 0;

  for (const [colName, rows] of Object.entries(collections)) {
    const idKey = RESTORABLE_COLLECTION_ID_KEYS[colName];
    if (!idKey || !Array.isArray(rows) || rows.length === 0) {
      skippedCount += Array.isArray(rows) ? rows.length : 0;
      continue;
    }

    const validRows = rows.filter((row): row is Record<string, unknown> => {
      if (!row || typeof row !== 'object') return false;
      const r = row as Record<string, unknown>;
      const docId = String(r[idKey] || '').trim();
      const rowOrg = String(r.organizationId || cleanOrg).trim();
      return Boolean(docId) && rowOrg === cleanOrg;
    });
    skippedCount += rows.length - validRows.length;

    const chunkSize = 250;
    for (let i = 0; i < validRows.length; i += chunkSize) {
      const chunk = validRows.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const row of chunk) {
        const docId = String(row[idKey]);
        const cleanDoc: Record<string, unknown> = {
          ...row,
          organizationId: cleanOrg,
          updatedAt: serverTimestamp(),
        };
        delete cleanDoc.createdAt;
        batch.set(doc(db, colName, docId), cleanDoc, { merge: true });
      }
      await batch.commit();
      restoredCount += chunk.length;
      onProgress?.(colName, restoredCount);
    }
  }

  return { restoredCount, skippedCount };
}
