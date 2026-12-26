import { useEffect, useState } from 'react';

function readNavigatorOnline(): boolean {
  return typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
}

const listeners = new Set<(online: boolean) => void>();

let effectiveOnline = readNavigatorOnline();
let serverClockOffsetMs = 0;
let inFlightProbe: Promise<boolean> | null = null;
let lastProbeStartedAt = 0;
let lastSuccessAt = 0;
let pollTimerId: number | null = null;
let browserListenersAttached = false;

const ONLINE_PROBE_INTERVAL_MS = 30_000;
const OFFLINE_RETRY_INTERVAL_MS = 5_000;
const PROBE_TIMEOUT_MS = 2_500;
const FRESH_SUCCESS_SKIP_MS = 20_000;
const FOCUS_PROBE_COOLDOWN_MS = 10_000;

function notifyListeners(): void {
  for (const listener of listeners) {
    listener(effectiveOnline);
  }
}

function setEffectiveOnline(next: boolean): void {
  if (effectiveOnline === next) return;
  effectiveOnline = next;
  notifyListeners();
  reschedulePollTimer();
}

function scheduleNextPoll(): void {
  if (typeof window === 'undefined' || listeners.size === 0) return;
  if (pollTimerId !== null) {
    window.clearTimeout(pollTimerId);
  }
  const delay = effectiveOnline ? ONLINE_PROBE_INTERVAL_MS : OFFLINE_RETRY_INTERVAL_MS;
  pollTimerId = window.setTimeout(() => {
    pollTimerId = null;
    if (
      typeof document === 'undefined' ||
      document.visibilityState === 'visible' ||
      !effectiveOnline
    ) {
      if (effectiveOnline && Date.now() - lastSuccessAt < FRESH_SUCCESS_SKIP_MS) {
        scheduleNextPoll();
        return;
      }
      void probeConnectivityNow({ force: true });
    } else {
      scheduleNextPoll();
    }
  }, delay);
}

function reschedulePollTimer(): void {
  if (typeof window === 'undefined' || listeners.size === 0) return;
  scheduleNextPoll();
}

export function getEffectiveOnlineStatus(): boolean {
  if (!readNavigatorOnline()) {
    effectiveOnline = false;
    return false;
  }
  return effectiveOnline;
}

export function getServerClockOffsetMs(): number {
  return serverClockOffsetMs;
}

export function isRecentlyConfirmedOnline(maxAgeMs = 25_000): boolean {
  return getEffectiveOnlineStatus() && lastSuccessAt > 0 && Date.now() - lastSuccessAt < maxAgeMs;
}

export function reportConnectivitySuccess(serverTimeIso?: string): void {
  lastSuccessAt = Date.now();
  if (serverTimeIso) {
    const serverMs = Date.parse(serverTimeIso);
    if (Number.isFinite(serverMs)) {
      serverClockOffsetMs = serverMs - lastSuccessAt;
    }
  }
  if (readNavigatorOnline()) {
    setEffectiveOnline(true);
  }
}

export function reportConnectivityFailure(): void {
  if (!readNavigatorOnline()) {
    setEffectiveOnline(false);
    return;
  }
  void probeConnectivityNow({ force: true });
}

export async function probeConnectivityNow(options?: {
  force?: boolean;
}): Promise<boolean> {
  if (!readNavigatorOnline()) {
    setEffectiveOnline(false);
    return false;
  }
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return effectiveOnline;
  }

  const now = Date.now();
  if (!options?.force && inFlightProbe) {
    return inFlightProbe;
  }
  if (!options?.force && now - lastProbeStartedAt < 1_500) {
    return effectiveOnline;
  }
  if (inFlightProbe) {
    return inFlightProbe;
  }

  lastProbeStartedAt = now;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  inFlightProbe = (async () => {
    try {
      const res = await fetch('/api/health', {
        method: 'GET',
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache',
        },
        signal: controller.signal,
      });

      if (!readNavigatorOnline()) {
        setEffectiveOnline(false);
        return false;
      }

      if (res.ok) {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = (await res.json().catch(() => null)) as {
            timestamp?: string;
          } | null;
          reportConnectivitySuccess(data?.timestamp);
        } else {
          reportConnectivitySuccess();
        }
        return true;
      }

      // Gateway / proxy transport errors indicate connectivity loss
      if (res.status === 502 || res.status === 504 || res.status === 0) {
        setEffectiveOnline(false);
        return false;
      }

      setEffectiveOnline(true);
      return true;
    } catch {
      setEffectiveOnline(false);
      return false;
    } finally {
      globalThis.clearTimeout(timer);
      inFlightProbe = null;
      reschedulePollTimer();
    }
  })();

  return inFlightProbe;
}

function attachBrowserConnectivityListeners(): void {
  if (browserListenersAttached || typeof window === 'undefined') return;
  browserListenersAttached = true;

  const handleOnline = () => {
    void probeConnectivityNow({ force: true });
  };
  const handleOffline = () => {
    setEffectiveOnline(false);
  };
  const handleFocus = () => {
    if (!readNavigatorOnline()) {
      setEffectiveOnline(false);
      return;
    }
    if (effectiveOnline && Date.now() - lastSuccessAt < FOCUS_PROBE_COOLDOWN_MS) {
      return;
    }
    void probeConnectivityNow({ force: true });
  };
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      handleFocus();
    }
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  window.addEventListener('focus', handleFocus);
  document.addEventListener('visibilitychange', handleVisibility);
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(getEffectiveOnlineStatus);

  useEffect(() => {
    attachBrowserConnectivityListeners();

    const handleChange = (next: boolean) => {
      setIsOnline(next);
    };
    listeners.add(handleChange);
    setIsOnline(getEffectiveOnlineStatus());
    void probeConnectivityNow();
    scheduleNextPoll();

    return () => {
      listeners.delete(handleChange);
      if (listeners.size === 0 && pollTimerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(pollTimerId);
        pollTimerId = null;
      }
    };
  }, []);

  return isOnline;
}
