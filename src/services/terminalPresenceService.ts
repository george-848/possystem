import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, db, FIRESTORE_DATABASE_ID } from '../lib/firebase';
import {
  getEffectiveOnlineStatus,
  getServerClockOffsetMs,
  reportConnectivityFailure,
  reportConnectivitySuccess,
} from '../hooks/useOnlineStatus';
import {
  clearOfflineTerminalPresence,
  getOrCreateTabId,
  type OfflineTerminalPresence,
} from '../lib/offlineQueue';
import { ApiRequestError, apiRequest } from './auditService';
import {
  evaluateTrackedTerminals,
  makeHeartbeatDocId,
  mergeRemoteTerminalLists,
  reconcileTrackedHeartbeat,
  type RemoteTerminalDocInput,
  type TrackedHeartbeatState,
} from './terminalPresenceEvaluator';

export interface TerminalHeartbeatPayload {
  organizationId: string;
  organizationName?: string;
  branchId: string;
  branchCode?: string;
  branchName?: string;
  userName?: string;
  roleName?: string;
  cashSessionId?: string;
  terminalName?: string;
  route?: string;
  status: 'online' | 'offline' | 'disconnecting' | 'signed_out';
  queuedCount: number;
}

interface TerminalStatusApiResponse {
  terminals?: OfflineTerminalPresence[];
  serverTimeIso?: string;
}

interface ScopeSubscriber {
  scopeKey: string;
  organizationId?: string;
  includeAllOrgs: boolean;
  listeners: Set<(terminals: OfflineTerminalPresence[]) => void>;
  trackedDocs: Map<string, TrackedHeartbeatState>;
  expressTerminals: OfflineTerminalPresence[];
  latestMerged: OfflineTerminalPresence[];
  lastEmittedSignature: string;
  serverClockOffsetMs: number;
  firestoreUnsub: Unsubscribe | null;
  lastFirestoreSnapMs: number;
  evalTimerId: number | null;
  expressTimerId: number | null;
  expressInFlight: boolean;
  onOnline: () => void;
  onVisible: () => void;
}

const EVAL_TICK_MS = 5_000;
const EXPRESS_POLL_INTERVAL_MS = 25_000;
const FIRESTORE_FRESH_MS = 35_000;
const TOKEN_CACHE_TTL_MS = 50 * 60_000;
const COLLECTION_NAME = 'terminalHeartbeats';

const scopeSubscribers = new Map<string, ScopeSubscriber>();
const createdHeartbeatIds = new Set<string>();

let cachedIdToken: string | null = null;
let cachedIdTokenUid: string | null = null;
let cachedIdTokenAtMs = 0;
let lastHeartbeatContext: Omit<TerminalHeartbeatPayload, 'status' | 'queuedCount'> | null = null;

async function refreshCachedToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) {
    cachedIdToken = null;
    cachedIdTokenUid = null;
    cachedIdTokenAtMs = 0;
    return null;
  }
  if (
    cachedIdToken &&
    cachedIdTokenUid === user.uid &&
    Date.now() - cachedIdTokenAtMs < TOKEN_CACHE_TTL_MS
  ) {
    return cachedIdToken;
  }
  try {
    const token = await user.getIdToken();
    cachedIdToken = token;
    cachedIdTokenUid = user.uid;
    cachedIdTokenAtMs = Date.now();
    return token;
  } catch {
    return cachedIdToken;
  }
}

function timestampToMs(val: unknown): number | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'object' && val !== null && 'toMillis' in val && typeof (val as { toMillis: unknown }).toMillis === 'function') {
    try {
      return Number((val as { toMillis: () => number }).toMillis());
    } catch {
      return null;
    }
  }
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    const sec = Number((val as { seconds?: unknown }).seconds);
    if (Number.isFinite(sec)) return sec * 1000;
  }
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function isNotFoundFirestoreError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg =
    err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    code === 'not-found' ||
    code === 'firestore/not-found' ||
    msg.includes('no document to update') ||
    msg.includes('not-found')
  );
}

async function writeFirestoreHeartbeat(payload: TerminalHeartbeatPayload): Promise<void> {
  const user = auth.currentUser;
  if (!user || !payload.organizationId) return;
  if (!getEffectiveOnlineStatus()) return;

  const tabId = getOrCreateTabId();
  const docId = makeHeartbeatDocId(payload.organizationId, tabId);
  const docRef = doc(db, COLLECTION_NAME, docId);

  const safeUserName =
    (payload.userName || user.displayName || user.email || 'Cashier').trim().slice(0, 160) ||
    'Cashier';
  const safeStatus: 'online' | 'offline' | 'disconnecting' =
    payload.status === 'offline'
      ? 'offline'
      : payload.status === 'disconnecting'
        ? 'disconnecting'
        : 'online';

  const mutableFields = {
    organizationName: (payload.organizationName || '').trim().slice(0, 160),
    branchId: (payload.branchId || 'HQ').trim().slice(0, 128) || 'HQ',
    branchName: (payload.branchName || '').trim().slice(0, 160),
    userName: safeUserName,
    cashSessionId: (payload.cashSessionId || '').trim().slice(0, 128),
    status: safeStatus,
    queuedCount: Math.min(10_000, Math.max(0, Math.round(payload.queuedCount || 0))),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(docRef, mutableFields);
    createdHeartbeatIds.add(docId);
  } catch (err) {
    if (!createdHeartbeatIds.has(docId) || isNotFoundFirestoreError(err)) {
      try {
        await setDoc(docRef, {
          heartbeatId: docId,
          tabId: tabId.slice(0, 128),
          organizationId: payload.organizationId,
          userId: user.uid,
          ...mutableFields,
          createdAt: serverTimestamp(),
        });
        createdHeartbeatIds.add(docId);
      } catch {
        // Transient network / permission cut during sign-out or offline transition
      }
    }
  }
}

export async function syncTerminalHeartbeat(
  payload: TerminalHeartbeatPayload
): Promise<void> {
  if (!auth.currentUser || !payload.organizationId) return;
  if (!getEffectiveOnlineStatus()) return;

  const tabId = getOrCreateTabId();
  lastHeartbeatContext = {
    organizationId: payload.organizationId,
    organizationName: payload.organizationName,
    branchId: payload.branchId,
    branchCode: payload.branchCode,
    branchName: payload.branchName,
    userName: payload.userName,
    roleName: payload.roleName,
    cashSessionId: payload.cashSessionId,
    terminalName: payload.terminalName,
    route: payload.route,
  };

  await refreshCachedToken();

  const [, apiRes] = await Promise.allSettled([
    writeFirestoreHeartbeat(payload),
    apiRequest('/api/pos/terminal-heartbeat', {
      method: 'POST',
      timeoutMs: 4500,
      body: JSON.stringify({
        tabId,
        ...payload,
      }),
    }),
  ]);

  if (apiRes.status === 'fulfilled') {
    reportConnectivitySuccess();
  } else if (
    apiRes.reason instanceof TypeError ||
    (apiRes.reason instanceof ApiRequestError && apiRes.reason.status === 504)
  ) {
    reportConnectivityFailure();
  }
}

export function sendTerminalDisconnectKeepalive(): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  if (!getEffectiveOnlineStatus()) return;
  if (!lastHeartbeatContext || !cachedIdToken) return;

  const tabId = getOrCreateTabId();
  const docId = makeHeartbeatDocId(lastHeartbeatContext.organizationId, tabId);
  const firestoreRestUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/${COLLECTION_NAME}/${encodeURIComponent(
    docId
  )}`;

  try {
    void fetch(firestoreRestUrl, {
      method: 'DELETE',
      keepalive: true,
      headers: {
        Authorization: `Bearer ${cachedIdToken}`,
      },
    }).catch(() => {});
  } catch {
    // Ignore keepalive unload errors
  }

  try {
    void fetch('/api/pos/terminal-heartbeat', {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cachedIdToken}`,
      },
      body: JSON.stringify({
        tabId,
        ...lastHeartbeatContext,
        status: 'disconnecting',
        queuedCount: 0,
      }),
    }).catch(() => {});
  } catch {
    // Ignore keepalive unload errors
  }
}

export async function reportTerminalSignedOut(organizationId?: string): Promise<void> {
  const ctx = lastHeartbeatContext;
  const orgId = organizationId || ctx?.organizationId || '';
  if (orgId) {
    clearOfflineTerminalPresence(orgId);
  }
  if (!orgId || !auth.currentUser) {
    lastHeartbeatContext = null;
    cachedIdToken = null;
    return;
  }
  if (!getEffectiveOnlineStatus()) {
    lastHeartbeatContext = null;
    cachedIdToken = null;
    return;
  }

  const tabId = getOrCreateTabId();
  const docId = makeHeartbeatDocId(orgId, tabId);
  createdHeartbeatIds.delete(docId);

  const body = JSON.stringify({
    tabId,
    organizationId: orgId,
    organizationName: ctx?.organizationName,
    branchId: ctx?.branchId || 'HQ',
    branchCode: ctx?.branchCode,
    branchName: ctx?.branchName,
    userName: ctx?.userName,
    roleName: ctx?.roleName,
    cashSessionId: ctx?.cashSessionId,
    terminalName: ctx?.terminalName,
    route: ctx?.route,
    status: 'signed_out',
    queuedCount: 0,
  });

  try {
    await Promise.race([
      Promise.allSettled([
        deleteDoc(doc(db, COLLECTION_NAME, docId)).catch(() => {}),
        apiRequest('/api/pos/terminal-heartbeat', {
          method: 'POST',
          keepalive: true,
          timeoutMs: 1200,
          body,
        }).catch(() => {}),
      ]),
      new Promise<void>((resolve) => setTimeout(resolve, 1200)),
    ]);
  } catch {
    // Never block sign-out flow
  } finally {
    lastHeartbeatContext = null;
    cachedIdToken = null;
  }
}

export function retireTerminalPresenceForOrg(organizationId: string): void {
  const orgId = (organizationId || '').trim();
  if (!orgId) return;

  clearOfflineTerminalPresence(orgId);

  const tabId = getOrCreateTabId();
  const docId = makeHeartbeatDocId(orgId, tabId);
  createdHeartbeatIds.delete(docId);

  const prevCtx = lastHeartbeatContext;
  if (prevCtx && prevCtx.organizationId === orgId) {
    lastHeartbeatContext = null;
  }

  if (!auth.currentUser || !getEffectiveOnlineStatus()) return;

  void deleteDoc(doc(db, COLLECTION_NAME, docId)).catch(() => {});
  void apiRequest('/api/pos/terminal-heartbeat', {
    method: 'POST',
    keepalive: true,
    timeoutMs: 2000,
    body: JSON.stringify({
      tabId,
      organizationId: orgId,
      organizationName: prevCtx?.organizationId === orgId ? prevCtx.organizationName : undefined,
      branchId: (prevCtx?.organizationId === orgId ? prevCtx.branchId : undefined) || 'HQ',
      userName: prevCtx?.organizationId === orgId ? prevCtx.userName : undefined,
      status: 'signed_out',
      queuedCount: 0,
    }),
  }).catch(() => {});
}

function buildEmissionSignature(list: OfflineTerminalPresence[]): string {
  return list
    .map(
      (t) =>
        `${t.organizationId}:${t.tabId}:${t.isOnline ? '1' : '0'}:${t.queuedCount}:${t.branchId}:${t.cashSessionId || ''}:${t.lastSeenIso || ''}`
    )
    .join('|');
}

function evaluateAndEmit(sub: ScopeSubscriber, force = false): void {
  const localNowMs = Date.now();
  const effectiveOffsetMs = sub.serverClockOffsetMs || getServerClockOffsetMs();
  const firestoreEvaluated = evaluateTrackedTerminals(
    sub.trackedDocs.values(),
    localNowMs,
    effectiveOffsetMs
  );
  const rawMerged = mergeRemoteTerminalLists(firestoreEvaluated, sub.expressTerminals);
  const merged = sub.includeAllOrgs
    ? rawMerged
    : rawMerged.filter((t) => Boolean(sub.organizationId) && t.organizationId === sub.organizationId);
  const sig = buildEmissionSignature(merged);
  if (!force && sig === sub.lastEmittedSignature) {
    return;
  }
  sub.lastEmittedSignature = sig;
  sub.latestMerged = merged;
  for (const listener of sub.listeners) {
    listener(merged);
  }
}

async function pollExpressScope(sub: ScopeSubscriber): Promise<void> {
  if (sub.expressInFlight) return;
  if (!auth.currentUser) return;
  if (!getEffectiveOnlineStatus()) return;
  if (!sub.includeAllOrgs && !sub.organizationId) return;

  sub.expressInFlight = true;
  try {
    await refreshCachedToken();
    const params = new URLSearchParams();
    if (sub.includeAllOrgs) {
      params.set('includeAllOrgs', 'true');
    } else if (sub.organizationId) {
      params.set('organizationId', sub.organizationId);
    }

    const res = await apiRequest<TerminalStatusApiResponse>(
      `/api/pos/terminal-status?${params.toString()}`,
      {
        method: 'GET',
        timeoutMs: 4500,
      }
    );

    if (res?.serverTimeIso) {
      reportConnectivitySuccess(res.serverTimeIso);
      const serverMs = Date.parse(res.serverTimeIso);
      if (Number.isFinite(serverMs)) {
        sub.serverClockOffsetMs = serverMs - Date.now();
      }
    }

    const list = Array.isArray(res?.terminals) ? res.terminals : [];
    const scopedList = sub.includeAllOrgs
      ? list
      : list.filter((t) => t && t.organizationId === sub.organizationId);
    sub.expressTerminals = scopedList.map((t) => ({
      ...t,
      source: 'remote',
    }));
    evaluateAndEmit(sub);
  } catch {
    // Express poll is a secondary channel; Firestore onSnapshot handles multi-instance visibility
  } finally {
    sub.expressInFlight = false;
  }
}

function attachFirestoreListener(sub: ScopeSubscriber): void {
  if (sub.firestoreUnsub) {
    sub.firestoreUnsub();
    sub.firestoreUnsub = null;
  }
  if (!auth.currentUser) return;
  if (!sub.includeAllOrgs && !sub.organizationId) return;

  const targetQuery = sub.includeAllOrgs
    ? collection(db, COLLECTION_NAME)
    : query(
        collection(db, COLLECTION_NAME),
        where('organizationId', '==', sub.organizationId)
      );

  sub.firestoreUnsub = onSnapshot(
    targetQuery,
    (snap) => {
      const localNowMs = Date.now();
      sub.lastFirestoreSnapMs = localNowMs;
      const seenDocIds = new Set<string>();

      for (const docSnap of snap.docs) {
        const raw = docSnap.data() as Record<string, unknown>;
        const orgId = typeof raw.organizationId === 'string' ? raw.organizationId : '';
        const tabId = typeof raw.tabId === 'string' ? raw.tabId : '';
        const userId = typeof raw.userId === 'string' ? raw.userId : '';
        const branchId = typeof raw.branchId === 'string' ? raw.branchId : '';
        if (!orgId || !tabId || !userId || !branchId) continue;
        if (!sub.includeAllOrgs && orgId !== sub.organizationId) continue;

        const updatedAtMs =
          timestampToMs(raw.updatedAt) ??
          timestampToMs(raw.updatedAtMs) ??
          (docSnap.metadata.hasPendingWrites ? localNowMs : null);
        if (updatedAtMs === null) continue;

        seenDocIds.add(docSnap.id);

        const rawStatus = raw.status;
        const status: 'online' | 'offline' | 'disconnecting' =
          rawStatus === 'offline'
            ? 'offline'
            : rawStatus === 'disconnecting'
              ? 'disconnecting'
              : 'online';

        const parsedDoc: RemoteTerminalDocInput = {
          heartbeatId: typeof raw.heartbeatId === 'string' ? raw.heartbeatId : docSnap.id,
          tabId,
          organizationId: orgId,
          organizationName:
            typeof raw.organizationName === 'string' && raw.organizationName.trim()
              ? raw.organizationName.trim()
              : undefined,
          branchId,
          branchCode:
            typeof raw.branchCode === 'string' && raw.branchCode.trim()
              ? raw.branchCode.trim()
              : undefined,
          branchName:
            typeof raw.branchName === 'string' && raw.branchName.trim()
              ? raw.branchName.trim()
              : undefined,
          userId,
          userName:
            typeof raw.userName === 'string' && raw.userName.trim()
              ? raw.userName.trim()
              : 'Cashier',
          cashSessionId:
            typeof raw.cashSessionId === 'string' && raw.cashSessionId.trim()
              ? raw.cashSessionId.trim()
              : undefined,
          terminalName:
            typeof raw.terminalName === 'string' && raw.terminalName.trim()
              ? raw.terminalName.trim()
              : undefined,
          status,
          queuedCount: Number.isFinite(Number(raw.queuedCount))
            ? Math.max(0, Math.round(Number(raw.queuedCount)))
            : 0,
          updatedAtMs,
        };

        const prev = sub.trackedDocs.get(docSnap.id);
        sub.trackedDocs.set(
          docSnap.id,
          reconcileTrackedHeartbeat(prev, parsedDoc, localNowMs)
        );
      }

      for (const existingId of Array.from(sub.trackedDocs.keys())) {
        if (!seenDocIds.has(existingId)) {
          sub.trackedDocs.delete(existingId);
        }
      }

      evaluateAndEmit(sub);
    },
    () => {
      // Permission or offline snapshot errors fall back to Express / local state cleanly
    }
  );
}

export function subscribeRemoteTerminalStatuses(
  options: { organizationId?: string; includeAllOrgs?: boolean },
  listener: (terminals: OfflineTerminalPresence[]) => void
): () => void {
  const includeAllOrgs = Boolean(options.includeAllOrgs);
  const organizationId = options.organizationId?.trim() || '';

  if (!includeAllOrgs && !organizationId) {
    listener([]);
    return () => {};
  }

  const scopeKey = includeAllOrgs ? 'all_orgs' : `org:${organizationId}`;
  let sub = scopeSubscribers.get(scopeKey);

  if (!sub) {
    const newSub: ScopeSubscriber = {
      scopeKey,
      organizationId: organizationId || undefined,
      includeAllOrgs,
      listeners: new Set(),
      trackedDocs: new Map(),
      expressTerminals: [],
      latestMerged: [],
      lastEmittedSignature: '',
      serverClockOffsetMs: 0,
      firestoreUnsub: null,
      lastFirestoreSnapMs: 0,
      evalTimerId: null,
      expressTimerId: null,
      expressInFlight: false,
      onOnline: () => {
        evaluateAndEmit(newSub, true);
        void pollExpressScope(newSub);
      },
      onVisible: () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
          evaluateAndEmit(newSub, true);
          if (Date.now() - newSub.lastFirestoreSnapMs > FIRESTORE_FRESH_MS) {
            void pollExpressScope(newSub);
          }
        }
      },
    };

    attachFirestoreListener(newSub);

    if (typeof window !== 'undefined') {
      newSub.evalTimerId = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return;
        }
        evaluateAndEmit(newSub);
      }, EVAL_TICK_MS);

      newSub.expressTimerId = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return;
        }
        if (Date.now() - newSub.lastFirestoreSnapMs < FIRESTORE_FRESH_MS) {
          return;
        }
        void pollExpressScope(newSub);
      }, EXPRESS_POLL_INTERVAL_MS);

      window.addEventListener('online', newSub.onOnline);
      document.addEventListener('visibilitychange', newSub.onVisible);
    }

    scopeSubscribers.set(scopeKey, newSub);
    sub = newSub;
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        if (
          scopeSubscribers.get(scopeKey) === newSub &&
          newSub.lastFirestoreSnapMs === 0
        ) {
          void pollExpressScope(newSub);
        }
      }, 2500);
    }
  }

  sub.listeners.add(listener);
  listener(sub.latestMerged);

  return () => {
    const active = scopeSubscribers.get(scopeKey);
    if (!active) return;
    active.listeners.delete(listener);
    if (active.listeners.size === 0) {
      if (active.firestoreUnsub) {
        active.firestoreUnsub();
        active.firestoreUnsub = null;
      }
      if (active.evalTimerId !== null && typeof window !== 'undefined') {
        window.clearInterval(active.evalTimerId);
      }
      if (active.expressTimerId !== null && typeof window !== 'undefined') {
        window.clearInterval(active.expressTimerId);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', active.onOnline);
        document.removeEventListener('visibilitychange', active.onVisible);
      }
      scopeSubscribers.delete(scopeKey);
    }
  };
}
