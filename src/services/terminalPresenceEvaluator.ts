import type { OfflineTerminalPresence } from '../lib/offlineQueue';

export const TERMINAL_CLIENT_OFFLINE_THRESHOLD_MS = 18_000;
export const TERMINAL_CLIENT_DISCONNECT_GRACE_MS = 6_000;
export const TERMINAL_CLIENT_RETENTION_MS = 8 * 60 * 60_000;
export const TERMINAL_CLIENT_QUEUE_RETENTION_MS = 24 * 60 * 60_000;

export interface RemoteTerminalDocInput {
  heartbeatId: string;
  tabId: string;
  organizationId: string;
  organizationName?: string;
  branchId: string;
  branchCode?: string;
  branchName?: string;
  userId: string;
  userName: string;
  cashSessionId?: string;
  terminalName?: string;
  status: 'online' | 'offline' | 'disconnecting';
  queuedCount: number;
  updatedAtMs: number;
}

export interface TrackedHeartbeatState {
  doc: RemoteTerminalDocInput;
  lastServerUpdatedMs: number;
  lastObservedAdvanceLocalMs: number;
  observedLiveAdvance: boolean;
  firstSeenLocalMs: number;
}

export function sanitizeIdSegment(raw: string, maxLen: number): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!cleaned) return 'x';
  return cleaned.slice(0, maxLen);
}

export function makeHeartbeatDocId(organizationId: string, tabId: string): string {
  const orgPart = sanitizeIdSegment(organizationId, 56);
  const tabPart = sanitizeIdSegment(tabId, 64);
  return `${orgPart}__${tabPart}`;
}

export function reconcileTrackedHeartbeat(
  prev: TrackedHeartbeatState | undefined,
  doc: RemoteTerminalDocInput,
  localNowMs: number
): TrackedHeartbeatState {
  if (!prev) {
    return {
      doc,
      lastServerUpdatedMs: doc.updatedAtMs,
      lastObservedAdvanceLocalMs: localNowMs,
      observedLiveAdvance: false,
      firstSeenLocalMs: localNowMs,
    };
  }

  if (doc.updatedAtMs > prev.lastServerUpdatedMs) {
    return {
      doc,
      lastServerUpdatedMs: doc.updatedAtMs,
      lastObservedAdvanceLocalMs: localNowMs,
      observedLiveAdvance: true,
      firstSeenLocalMs: prev.firstSeenLocalMs,
    };
  }

  return {
    doc,
    lastServerUpdatedMs: prev.lastServerUpdatedMs,
    lastObservedAdvanceLocalMs: prev.lastObservedAdvanceLocalMs,
    observedLiveAdvance: prev.observedLiveAdvance,
    firstSeenLocalMs: prev.firstSeenLocalMs,
  };
}

export function evaluateTrackedTerminals(
  entries: Iterable<TrackedHeartbeatState>,
  localNowMs: number,
  serverClockOffsetMs = 0,
  thresholdMs = TERMINAL_CLIENT_OFFLINE_THRESHOLD_MS
): OfflineTerminalPresence[] {
  const results: OfflineTerminalPresence[] = [];
  const estimatedServerNowMs = localNowMs + serverClockOffsetMs;

  for (const entry of entries) {
    const { doc } = entry;
    if (doc.status === 'disconnecting') {
      continue;
    }

    const queuedCount = Math.max(0, Math.round(doc.queuedCount || 0));
    const maxRetention =
      queuedCount > 0
        ? TERMINAL_CLIENT_QUEUE_RETENTION_MS
        : TERMINAL_CLIENT_RETENTION_MS;

    const serverAgeMs = Math.max(0, estimatedServerNowMs - entry.lastServerUpdatedMs);
    const observedAgeMs = entry.observedLiveAdvance
      ? Math.max(0, localNowMs - entry.lastObservedAdvanceLocalMs)
      : Math.max(serverAgeMs, localNowMs - entry.firstSeenLocalMs);

    if (serverAgeMs > maxRetention && observedAgeMs > maxRetention) {
      continue;
    }

    const isOnline = doc.status === 'online' && observedAgeMs <= thresholdMs;
    const lastSeenIso = new Date(entry.lastServerUpdatedMs).toISOString();
    const offlineSinceIso = !isOnline
      ? new Date(
          doc.status === 'offline'
            ? entry.lastServerUpdatedMs
            : entry.lastServerUpdatedMs + thresholdMs
        ).toISOString()
      : undefined;

    results.push({
      tabId: doc.tabId,
      organizationId: doc.organizationId,
      organizationName: doc.organizationName || undefined,
      branchId: doc.branchId,
      branchCode: doc.branchCode || undefined,
      branchName: doc.branchName || undefined,
      userId: doc.userId,
      userName: doc.userName,
      cashSessionId: doc.cashSessionId || undefined,
      terminalName: doc.terminalName || 'POS Terminal',
      isOnline,
      queuedCount,
      lastSeenIso,
      offlineSinceIso,
      updatedAtIso: lastSeenIso,
      source: 'remote',
    });
  }

  return results.sort((a, b) => {
    if (a.isOnline !== b.isOnline) return a.isOnline ? 1 : -1;
    if (a.queuedCount !== b.queuedCount) return b.queuedCount - a.queuedCount;
    return b.updatedAtIso.localeCompare(a.updatedAtIso);
  });
}

export function mergeRemoteTerminalLists(
  firestoreList: OfflineTerminalPresence[],
  expressList: OfflineTerminalPresence[]
): OfflineTerminalPresence[] {
  const byKey = new Map<string, OfflineTerminalPresence>();

  for (const item of firestoreList) {
    byKey.set(`${item.organizationId}__${item.tabId}`, {
      ...item,
      source: 'remote',
    });
  }

  for (const exp of expressList) {
    const key = `${exp.organizationId}__${exp.tabId}`;
    const fsItem = byKey.get(key);
    if (!fsItem) {
      byKey.set(key, { ...exp, source: 'remote' });
      continue;
    }

    const fsMs = Date.parse(fsItem.lastSeenIso || fsItem.updatedAtIso || '');
    const expMs = Date.parse(exp.lastSeenIso || exp.updatedAtIso || '');

    // If Express already flagged offline with no newer Firestore heartbeat, propagate offline faster
    if (!exp.isOnline && fsItem.isOnline && (!Number.isFinite(fsMs) || !Number.isFinite(expMs) || expMs >= fsMs - 3_000)) {
      byKey.set(key, {
        ...fsItem,
        ...exp,
        organizationName: fsItem.organizationName || exp.organizationName,
        branchName: fsItem.branchName || exp.branchName,
        isOnline: false,
        queuedCount: Math.max(fsItem.queuedCount || 0, exp.queuedCount || 0),
        offlineSinceIso: exp.offlineSinceIso || fsItem.offlineSinceIso,
        source: 'remote',
      });
      continue;
    }

    byKey.set(key, {
      ...exp,
      ...fsItem,
      queuedCount: Math.max(fsItem.queuedCount || 0, exp.queuedCount || 0),
      branchCode: fsItem.branchCode || exp.branchCode,
      roleName: fsItem.roleName || exp.roleName,
      terminalName: fsItem.terminalName || exp.terminalName,
      route: fsItem.route || exp.route,
      source: 'remote',
    });
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.isOnline !== b.isOnline) return a.isOnline ? 1 : -1;
    if (a.queuedCount !== b.queuedCount) return b.queuedCount - a.queuedCount;
    return b.updatedAtIso.localeCompare(a.updatedAtIso);
  });
}
