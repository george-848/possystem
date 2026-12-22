import { Timestamp } from 'firebase-admin/firestore';
import {
  adminDb,
  isAdminFirestoreUnavailable,
  withAdminTimeout,
} from '../lib/firebaseAdmin.ts';

export type TerminalHeartbeatStatus =
  | 'online'
  | 'offline'
  | 'disconnecting'
  | 'signed_out';

export interface ServerTerminalHeartbeatInput {
  tabId: string;
  organizationId: string;
  organizationName?: string;
  branchId: string;
  branchCode?: string;
  branchName?: string;
  userId: string;
  userName?: string;
  roleName?: string;
  cashSessionId?: string;
  terminalName?: string;
  route?: string;
  status: TerminalHeartbeatStatus;
  queuedCount: number;
}

export interface ServerTerminalPresenceRecord {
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
  status: 'online' | 'offline' | 'disconnecting';
  queuedCount: number;
  lastSeenMs: number;
  disconnectingAtMs?: number;
  offlineSinceMs?: number;
  updatedAtMs: number;
}

export interface PublicTerminalPresenceDto {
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
  lastSeenIso: string;
  offlineSinceIso?: string;
  updatedAtIso: string;
  source: 'remote';
}

export const TERMINAL_OFFLINE_THRESHOLD_MS = 14_000;
export const TERMINAL_DISCONNECT_GRACE_MS = 6_000;
export const TERMINAL_OFFLINE_RETENTION_MS = 4 * 60 * 60_000;
export const TERMINAL_QUEUE_RETENTION_MS = 24 * 60 * 60_000;

const COLLECTION_NAME = 'terminalHeartbeats';
const memoryRegistry = new Map<string, ServerTerminalPresenceRecord>();

function makeDocId(organizationId: string, tabId: string): string {
  return `${organizationId}__${tabId}`;
}

function pruneAndEvaluateRecord(
  key: string,
  record: ServerTerminalPresenceRecord,
  nowMs: number
): 'keep' | 'delete' {
  if (record.status === 'disconnecting') {
    const discAge = nowMs - (record.disconnectingAtMs || record.updatedAtMs);
    if (discAge > TERMINAL_DISCONNECT_GRACE_MS) {
      memoryRegistry.delete(key);
      return 'delete';
    }
    return 'keep';
  }

  const age = nowMs - record.lastSeenMs;
  const maxRetention =
    record.queuedCount > 0
      ? TERMINAL_QUEUE_RETENTION_MS
      : TERMINAL_OFFLINE_RETENTION_MS;

  if (age > maxRetention) {
    memoryRegistry.delete(key);
    return 'delete';
  }

  const isHeartbeatExpired = age > TERMINAL_OFFLINE_THRESHOLD_MS;
  if ((record.status === 'offline' || isHeartbeatExpired) && !record.offlineSinceMs) {
    record.offlineSinceMs =
      record.status === 'offline'
        ? record.lastSeenMs
        : record.lastSeenMs + TERMINAL_OFFLINE_THRESHOLD_MS;
  }

  return 'keep';
}

function toPublicDto(
  record: ServerTerminalPresenceRecord,
  nowMs: number
): PublicTerminalPresenceDto {
  const heartbeatExpired = nowMs - record.lastSeenMs > TERMINAL_OFFLINE_THRESHOLD_MS;
  const isOnline =
    record.status === 'online' && !record.disconnectingAtMs && !heartbeatExpired;
  const offlineSinceMs = !isOnline
    ? record.offlineSinceMs ||
      (record.status === 'offline'
        ? record.lastSeenMs
        : record.lastSeenMs + TERMINAL_OFFLINE_THRESHOLD_MS)
    : undefined;

  return {
    tabId: record.tabId,
    organizationId: record.organizationId,
    organizationName: record.organizationName,
    branchId: record.branchId,
    branchCode: record.branchCode,
    branchName: record.branchName,
    userId: record.userId,
    userName: record.userName,
    roleName: record.roleName,
    cashSessionId: record.cashSessionId,
    terminalName: record.terminalName,
    route: record.route,
    isOnline,
    queuedCount: record.queuedCount,
    lastSeenIso: new Date(record.lastSeenMs).toISOString(),
    offlineSinceIso: offlineSinceMs ? new Date(offlineSinceMs).toISOString() : undefined,
    updatedAtIso: new Date(record.updatedAtMs).toISOString(),
    source: 'remote',
  };
}

function persistRecordBestEffort(
  docId: string,
  record: ServerTerminalPresenceRecord | null
): void {
  if (!adminDb || isAdminFirestoreUnavailable()) return;
  try {
    const ref = adminDb.collection(COLLECTION_NAME).doc(docId);
    if (record === null) {
      void withAdminTimeout(ref.delete(), 2000).catch(() => {});
      return;
    }
    const cleanPayload: Record<string, unknown> = {
      heartbeatId: docId,
      updatedAt: Timestamp.fromMillis(record.updatedAtMs),
    };
    for (const [k, v] of Object.entries(record)) {
      if (v !== undefined) {
        cleanPayload[k] = v;
      }
    }
    void withAdminTimeout(ref.set(cleanPayload, { merge: true }), 2000).catch(() => {});
  } catch {
    // Best-effort Firestore mirror; in-memory registry stays authoritative when Admin SDK IAM is unavailable.
  }
}

export async function recordTerminalHeartbeatServer(
  input: ServerTerminalHeartbeatInput,
  nowMs = Date.now()
): Promise<PublicTerminalPresenceDto | null> {
  const organizationId = (input.organizationId || '').trim();
  const tabId = (input.tabId || '').trim();
  if (!organizationId || !tabId) {
    return null;
  }
  const docId = makeDocId(organizationId, tabId);

  if (input.status === 'signed_out') {
    memoryRegistry.delete(docId);
    persistRecordBestEffort(docId, null);
    return null;
  }

  const existing = memoryRegistry.get(docId);

  if (input.status === 'disconnecting') {
    if (!existing) {
      return null;
    }
    const updated: ServerTerminalPresenceRecord = {
      ...existing,
      status: 'disconnecting',
      disconnectingAtMs: nowMs,
      updatedAtMs: nowMs,
      queuedCount: Math.max(0, Math.round(input.queuedCount || 0)),
    };
    memoryRegistry.set(docId, updated);
    persistRecordBestEffort(docId, updated);
    return toPublicDto(updated, nowMs);
  }

  const isExplicitOffline = input.status === 'offline';
  const nextRecord: ServerTerminalPresenceRecord = {
    tabId: input.tabId,
    organizationId: input.organizationId,
    organizationName: input.organizationName?.trim() || existing?.organizationName,
    branchId: input.branchId,
    branchCode: input.branchCode?.trim() || existing?.branchCode,
    branchName: input.branchName?.trim() || existing?.branchName,
    userId: input.userId,
    userName: input.userName?.trim() || existing?.userName || 'Cashier',
    roleName: input.roleName?.trim() || existing?.roleName,
    cashSessionId: input.cashSessionId?.trim() || existing?.cashSessionId,
    terminalName: input.terminalName?.trim() || existing?.terminalName || 'POS Terminal',
    route: input.route?.trim() || existing?.route,
    status: isExplicitOffline ? 'offline' : 'online',
    queuedCount: Math.max(0, Math.round(input.queuedCount || 0)),
    lastSeenMs: isExplicitOffline ? existing?.lastSeenMs || nowMs : nowMs,
    disconnectingAtMs: undefined,
    offlineSinceMs: isExplicitOffline ? existing?.offlineSinceMs || nowMs : undefined,
    updatedAtMs: nowMs,
  };

  memoryRegistry.set(docId, nextRecord);
  persistRecordBestEffort(docId, nextRecord);
  return toPublicDto(nextRecord, nowMs);
}

export async function listTerminalStatusesServer(
  options: {
    organizationId?: string;
    includeAllOrgs?: boolean;
  },
  nowMs = Date.now()
): Promise<PublicTerminalPresenceDto[]> {
  const includeAllOrgs = Boolean(options.includeAllOrgs);
  const targetOrgId = (options.organizationId || '').trim();

  // Fail closed: never scan all tenants when a specific organizationId is required
  if (!includeAllOrgs && !targetOrgId) {
    return [];
  }

  if (adminDb && !isAdminFirestoreUnavailable()) {
    try {
      const q = includeAllOrgs
        ? adminDb.collection(COLLECTION_NAME)
        : adminDb.collection(COLLECTION_NAME).where('organizationId', '==', targetOrgId);
      const snap = await withAdminTimeout(q.get(), 1800);
      for (const docSnap of snap.docs) {
        const remote = docSnap.data() as ServerTerminalPresenceRecord;
        if (!remote || !remote.organizationId || !remote.tabId) continue;
        if (!includeAllOrgs && remote.organizationId !== targetOrgId) continue;
        const local = memoryRegistry.get(docSnap.id);
        if (!local || (remote.updatedAtMs || 0) > (local.updatedAtMs || 0)) {
          memoryRegistry.set(docSnap.id, remote);
        }
      }
    } catch {
      // Fall back transparently to in-memory registry
    }
  }

  const results: PublicTerminalPresenceDto[] = [];

  for (const [key, record] of memoryRegistry.entries()) {
    const verdict = pruneAndEvaluateRecord(key, record, nowMs);
    if (verdict === 'delete') {
      persistRecordBestEffort(key, null);
      continue;
    }

    if (!includeAllOrgs && record.organizationId !== targetOrgId) {
      continue;
    }

    // Do not expose brief clean-tab reload transitions as offline alerts
    if (record.status === 'disconnecting') {
      continue;
    }

    results.push(toPublicDto(record, nowMs));
  }

  return results.sort((a, b) => {
    if (a.isOnline !== b.isOnline) return a.isOnline ? 1 : -1;
    if (a.queuedCount !== b.queuedCount) return b.queuedCount - a.queuedCount;
    return b.updatedAtIso.localeCompare(a.updatedAtIso);
  });
}

export function resetTerminalPresenceMemoryForTests(): void {
  memoryRegistry.clear();
}
