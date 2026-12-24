import React, { lazy } from 'react';

const RELOAD_GUARD_KEY = 'skymax_lazy_reload_at';
const RELOAD_COOLDOWN_MS = 15_000;

export function isDynamicImportError(error: unknown): boolean {
  if (!error) return false;
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('loading chunk') ||
    msg.includes('chunkloaderror')
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function trySingleAutoReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const lastReload = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
    if (Date.now() - lastReload < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

export function clearLazyReloadGuard(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(RELOAD_GUARD_KEY);
  } catch {
    // Ignore storage error
  }
}

/**
 * Wraps React.lazy with automatic short-backoff retries for transient network /
 * dev-server restart blips, plus a single loop-guarded reload on stale module errors.
 */
export function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  retries = 2
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        return await factory();
      } catch (err) {
        lastError = err;
        if (!isDynamicImportError(err)) {
          throw err;
        }
        if (attempt < retries) {
          await wait(attempt === 0 ? 250 : 650);
          continue;
        }
      }
    }

    if (isDynamicImportError(lastError) && trySingleAutoReload()) {
      // Hold suspense briefly while the browser reloads fresh module URLs.
      return new Promise<{ default: T }>(() => {});
    }
    throw lastError;
  });
}
