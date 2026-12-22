import { apiRequest } from '../services/auditService';

export interface CustomerDisplayLine {
  productId: string;
  productName: string;
  unitCode?: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  lineTotalMinor: number;
}

export interface CustomerDisplayPayload {
  organizationId: string;
  branchId: string;
  organizationName: string;
  branchName: string;
  currencySymbol: string;
  logoUrl?: string;
  status: 'idle' | 'active_cart' | 'completed';
  customerName?: string;
  transactionNumber?: string;
  items: CustomerDisplayLine[];
  subtotalMinor: number;
  discountMinor: number;
  promoCode?: string;
  promoDiscountMinor?: number;
  loyaltyDiscountMinor?: number;
  taxMinor: number;
  totalMinor: number;
  tenderedMinor?: number;
  changeMinor?: number;
  updatedAt: number;
}

type ChannelMessage =
  | { type: 'state'; payload: CustomerDisplayPayload }
  | { type: 'sync_request'; organizationId: string; branchId: string };

const publishChannels = new Map<string, BroadcastChannel>();
const pendingServerTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingServerPayloads = new Map<string, CustomerDisplayPayload>();

const SERVER_DEBOUNCE_MS = 100;
const POLL_INTERVAL_MS = 1000;

export function getCustomerDisplayStorageKey(organizationId: string, branchId: string): string {
  return `skymaxpos_customer_display_${organizationId}_${branchId}`;
}

function getOrCreatePublishChannel(key: string): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  const existing = publishChannels.get(key);
  if (existing) return existing;
  try {
    const channel = new BroadcastChannel(key);
    publishChannels.set(key, channel);
    return channel;
  } catch {
    return null;
  }
}

function isMatchingPayload(
  value: unknown,
  organizationId: string,
  branchId: string
): value is CustomerDisplayPayload {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<CustomerDisplayPayload>;
  return (
    candidate.organizationId === organizationId &&
    candidate.branchId === branchId &&
    typeof candidate.status === 'string' &&
    Array.isArray(candidate.items) &&
    typeof candidate.updatedAt === 'number'
  );
}

function extractPayloadFromMessage(
  data: unknown,
  organizationId: string,
  branchId: string
): CustomerDisplayPayload | null {
  if (!data || typeof data !== 'object') return null;
  const maybeEnvelope = data as { type?: unknown; payload?: unknown };
  if (maybeEnvelope.type === 'state' && maybeEnvelope.payload) {
    return isMatchingPayload(maybeEnvelope.payload, organizationId, branchId)
      ? maybeEnvelope.payload
      : null;
  }
  return isMatchingPayload(data, organizationId, branchId) ? data : null;
}

function flushServerPublish(key: string): void {
  const timer = pendingServerTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    pendingServerTimers.delete(key);
  }
  const payload = pendingServerPayloads.get(key);
  if (!payload) return;
  pendingServerPayloads.delete(key);

  const wirePayload =
    payload.logoUrl && payload.logoUrl.length > 2048
      ? { ...payload, logoUrl: undefined }
      : payload;

  void apiRequest<{ ok: boolean; updatedAt?: number }>('/api/pos/customer-display', {
    method: 'POST',
    body: JSON.stringify(wirePayload),
    timeoutMs: 5000,
  }).catch(() => {
    // Ignore offline/network failures; local BroadcastChannel + localStorage still work
  });
}

function scheduleServerPublish(key: string, payload: CustomerDisplayPayload, immediate = false): void {
  pendingServerPayloads.set(key, payload);
  if (immediate || payload.status === 'completed' || payload.status === 'idle') {
    flushServerPublish(key);
    return;
  }
  const existing = pendingServerTimers.get(key);
  if (existing) {
    clearTimeout(existing);
  }
  const timer = setTimeout(() => {
    flushServerPublish(key);
  }, SERVER_DEBOUNCE_MS);
  pendingServerTimers.set(key, timer);
}

export function readCustomerDisplayState(
  organizationId: string,
  branchId: string
): CustomerDisplayPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getCustomerDisplayStorageKey(organizationId, branchId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return isMatchingPayload(parsed, organizationId, branchId) ? parsed : null;
  } catch {
    return null;
  }
}

export function publishCustomerDisplayState(
  payload: CustomerDisplayPayload,
  options?: { immediateServerSync?: boolean }
): void {
  if (typeof window === 'undefined') return;
  const key = getCustomerDisplayStorageKey(payload.organizationId, payload.branchId);

  try {
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }

  const channel = getOrCreatePublishChannel(key);
  if (channel) {
    try {
      const msg: ChannelMessage = { type: 'state', payload };
      channel.postMessage(msg);
    } catch {
      publishChannels.delete(key);
    }
  }

  scheduleServerPublish(key, payload, options?.immediateServerSync);
}

export function requestCustomerDisplaySync(organizationId: string, branchId: string): void {
  if (typeof window === 'undefined') return;
  const key = getCustomerDisplayStorageKey(organizationId, branchId);
  const channel = getOrCreatePublishChannel(key);
  if (!channel) return;
  try {
    const msg: ChannelMessage = { type: 'sync_request', organizationId, branchId };
    channel.postMessage(msg);
  } catch {
    publishChannels.delete(key);
  }
}

export async function fetchCustomerDisplayStateFromServer(
  organizationId: string,
  branchId: string,
  since?: number
): Promise<CustomerDisplayPayload | null> {
  const params = new URLSearchParams({
    organizationId,
    branchId,
    ...(since && since > 0 ? { since: String(since) } : {}),
  });
  const res = await apiRequest<{
    ok: boolean;
    unchanged?: boolean;
    payload?: CustomerDisplayPayload | null;
  }>(`/api/pos/customer-display?${params.toString()}`, {
    method: 'GET',
    timeoutMs: 4000,
  });
  if (res.unchanged) return null;
  return isMatchingPayload(res.payload, organizationId, branchId) ? res.payload : null;
}

export function subscribeCustomerDisplaySyncRequests(
  organizationId: string,
  branchId: string,
  onRequest: () => void
): () => void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return () => {};
  }
  const key = getCustomerDisplayStorageKey(organizationId, branchId);
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(key);
    channel.onmessage = (event) => {
      const data = event.data as Partial<ChannelMessage> | null;
      if (
        data &&
        data.type === 'sync_request' &&
        data.organizationId === organizationId &&
        data.branchId === branchId
      ) {
        onRequest();
      }
    };
  } catch {
    return () => {};
  }

  return () => {
    channel?.close();
  };
}

export function subscribeCustomerDisplayState(
  organizationId: string,
  branchId: string,
  onUpdate: (payload: CustomerDisplayPayload) => void,
  options?: { onConnectionChange?: (connected: boolean) => void }
): () => void {
  if (typeof window === 'undefined') return () => {};
  const key = getCustomerDisplayStorageKey(organizationId, branchId);
  let disposed = false;
  let lastUpdatedAt = 0;
  let inFlightPoll = false;

  const emitIfNewer = (candidate: CustomerDisplayPayload | null) => {
    if (disposed || !candidate) return;
    if (candidate.updatedAt <= lastUpdatedAt) return;
    lastUpdatedAt = candidate.updatedAt;
    onUpdate(candidate);
    options?.onConnectionChange?.(true);
  };

  const initial = readCustomerDisplayState(organizationId, branchId);
  if (initial) {
    emitIfNewer(initial);
  }

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(key);
      channel.onmessage = (event) => {
        const next = extractPayloadFromMessage(event.data, organizationId, branchId);
        if (next) emitIfNewer(next);
      };
    } catch {
      channel = null;
    }
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key !== key || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as unknown;
      if (isMatchingPayload(parsed, organizationId, branchId)) {
        emitIfNewer(parsed);
      }
    } catch {
      // Ignore malformed JSON
    }
  };
  window.addEventListener('storage', onStorage);

  const pollServer = async (forceFull = false) => {
    if (disposed || inFlightPoll) return;
    inFlightPoll = true;
    try {
      const next = await fetchCustomerDisplayStateFromServer(
        organizationId,
        branchId,
        forceFull ? 0 : lastUpdatedAt
      );
      if (next) {
        emitIfNewer(next);
      } else if (!disposed) {
        options?.onConnectionChange?.(true);
      }
    } catch {
      // Keep listening via local channels if server relay is temporarily unreachable
    } finally {
      inFlightPoll = false;
    }
  };

  const onVisibilityOrFocus = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const local = readCustomerDisplayState(organizationId, branchId);
    if (local) emitIfNewer(local);
    requestCustomerDisplaySync(organizationId, branchId);
    void pollServer(false);
  };
  window.addEventListener('focus', onVisibilityOrFocus);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
  }

  // Immediately ask any open POS tab in the same storage partition + fetch server relay
  requestCustomerDisplaySync(organizationId, branchId);
  void pollServer(true);

  const pollTimer = globalThis.setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const local = readCustomerDisplayState(organizationId, branchId);
    if (local && local.updatedAt > lastUpdatedAt) {
      emitIfNewer(local);
    }
    void pollServer(false);
  }, POLL_INTERVAL_MS);

  return () => {
    disposed = true;
    globalThis.clearInterval(pollTimer);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', onVisibilityOrFocus);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    }
    if (channel) channel.close();
  };
}
