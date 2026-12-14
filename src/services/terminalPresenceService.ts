import { auth } from '../lib/firebase';
import {
  clearOfflineTerminalPresence,
  getOrCreateTabId,
  type OfflineTerminalPresence,
} from '../lib/offlineQueue';
import { apiRequest } from './auditService';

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

interface ScopePoller {
  scopeKey: string;
  organizationId?: string;
  includeAllOrgs: boolean;
  listeners: Set<(terminals: OfflineTerminalPresence[]) => void>;
  latestTerminals: OfflineTerminalPresence[];
  timerId: number | null;
  inFlight: boolean;
  onOnline: () => void;
  onVisible: () => void;
}

const POLL_INTERVAL_MS = 4_000;
const scopePollers = new Map<string, ScopePoller>();

let cachedIdToken: string | null = null;
let lastHeartbeatContext: Omit<TerminalHeartbeatPayload, 'status' | 'queuedCount'> | null = null;

async function refreshCachedToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) {
    cachedIdToken = null;
    return null;
  }
  try {
    const token = await user.getIdToken();
    cachedIdToken = token;
    return token;
  } catch {
    return cachedIdToken;
  }
}

export async function syncTerminalHeartbeat(
  payload: TerminalHeartbeatPayload
): Promise<void> {
  if (!auth.currentUser || !payload.organizationId) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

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

  try {
    await apiRequest('/api/pos/terminal-heartbeat', {
      method: 'POST',
      timeoutMs: 4500,
      body: JSON.stringify({
        tabId,
        ...payload,
      }),
    });
  } catch {
    // Heartbeat failures are expected during transient network cuts; server timeout detects disconnection.
  }
}

export function sendTerminalDisconnectKeepalive(): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!lastHeartbeatContext || !cachedIdToken) return;

  const tabId = getOrCreateTabId();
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
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    lastHeartbeatContext = null;
    cachedIdToken = null;
    return;
  }

  const tabId = getOrCreateTabId();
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
    await apiRequest('/api/pos/terminal-heartbeat', {
      method: 'POST',
      keepalive: true,
      timeoutMs: 1200,
      body,
    });
  } catch {
    // Never block sign-out flow
  } finally {
    lastHeartbeatContext = null;
    cachedIdToken = null;
  }
}

async function pollScope(poller: ScopePoller): Promise<void> {
  if (poller.inFlight) return;
  if (!auth.currentUser) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!poller.includeAllOrgs && !poller.organizationId) return;

  poller.inFlight = true;
  try {
    await refreshCachedToken();
    const params = new URLSearchParams();
    if (poller.includeAllOrgs) {
      params.set('includeAllOrgs', 'true');
    } else if (poller.organizationId) {
      params.set('organizationId', poller.organizationId);
    }

    const res = await apiRequest<TerminalStatusApiResponse>(
      `/api/pos/terminal-status?${params.toString()}`,
      {
        method: 'GET',
        timeoutMs: 4500,
      }
    );

    const list = Array.isArray(res?.terminals) ? res.terminals : [];
    poller.latestTerminals = list.map((t) => ({
      ...t,
      source: 'remote',
    }));
    for (const listener of poller.listeners) {
      listener(poller.latestTerminals);
    }
  } catch {
    // Keep last snapshot cleanly without breaking UI during transient disconnects
  } finally {
    poller.inFlight = false;
  }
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
  let poller = scopePollers.get(scopeKey);

  if (!poller) {
    const newPoller: ScopePoller = {
      scopeKey,
      organizationId: organizationId || undefined,
      includeAllOrgs,
      listeners: new Set(),
      latestTerminals: [],
      timerId: null,
      inFlight: false,
      onOnline: () => {
        void pollScope(newPoller);
      },
      onVisible: () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
          void pollScope(newPoller);
        }
      },
    };

    if (typeof window !== 'undefined') {
      newPoller.timerId = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return;
        }
        void pollScope(newPoller);
      }, POLL_INTERVAL_MS);
      window.addEventListener('online', newPoller.onOnline);
      document.addEventListener('visibilitychange', newPoller.onVisible);
    }

    scopePollers.set(scopeKey, newPoller);
    poller = newPoller;
    void pollScope(poller);
  }

  poller.listeners.add(listener);
  listener(poller.latestTerminals);

  return () => {
    const active = scopePollers.get(scopeKey);
    if (!active) return;
    active.listeners.delete(listener);
    if (active.listeners.size === 0) {
      if (active.timerId !== null && typeof window !== 'undefined') {
        window.clearInterval(active.timerId);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', active.onOnline);
        document.removeEventListener('visibilitychange', active.onVisible);
      }
      scopePollers.delete(scopeKey);
    }
  };
}
