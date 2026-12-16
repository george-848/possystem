import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  arrayUnion,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  reportConnectivityFailure,
  reportConnectivitySuccess,
} from '../hooks/useOnlineStatus';
import type { AppNotification } from '../types/pos';

export function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

import { cleanOptional } from '../lib/objectUtils';
export { cleanOptional };

export class ApiRequestError extends Error {
  status?: number;
  code?: string;
  isFallbackEligible: boolean;

  constructor(
    message: string,
    options?: { status?: number; code?: string; isFallbackEligible?: boolean }
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = options?.status;
    this.code = options?.code;
    this.isFallbackEligible = Boolean(options?.isFallbackEligible);
  }
}

let backendIamUnavailableUntil = 0;

export function markBackendIamUnavailable(ttlMs = 5 * 60_000): void {
  backendIamUnavailableUntil = Date.now() + ttlMs;
}

export function isBackendIamUnavailable(): boolean {
  return Date.now() < backendIamUnavailableUntil;
}

export function isBackendFallbackError(err: unknown): boolean {
  if (err instanceof ApiRequestError) {
    if (err.isFallbackEligible) return true;
    if (err.code === 'admin_sdk_iam_required') return true;
    if (err.status === 503 || err.status === 502 || err.status === 504 || err.status === 405) {
      return true;
    }
  }
  if (err instanceof TypeError) {
    // Network / fetch unavailable
    return true;
  }
  const msg = err instanceof Error ? err.message : '';
  return (
    msg.includes('IAM') ||
    msg.includes('admin_sdk_iam_required') ||
    msg.includes('Unexpected response content type') ||
    msg.includes('Failed to fetch') ||
    msg.includes('timed out')
  );
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const { timeoutMs = 7000, signal: callerSignal, ...fetchOptions } = options;
  const token = await auth.currentUser?.getIdToken();
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let res: Response;
  try {
    res = await fetch(path, {
      ...fetchOptions,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(fetchOptions.headers || {}),
      },
    });
  } catch (err) {
    if (timedOut) {
      reportConnectivityFailure();
      throw new ApiRequestError(`Request timed out after ${timeoutMs}ms (${path})`, {
        status: 504,
        isFallbackEligible: true,
      });
    }
    if (!callerSignal?.aborted) {
      reportConnectivityFailure();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    const errBody = contentType.includes('application/json')
      ? ((await res.json().catch(() => ({ error: res.statusText }))) as {
          error?: string;
          code?: string;
        })
      : { error: res.statusText || `HTTP ${res.status}` };
    const code = errBody.code;
    const isFallbackEligible =
      res.status === 503 ||
      res.status === 502 ||
      res.status === 504 ||
      res.status === 405 ||
      code === 'admin_sdk_iam_required' ||
      (!contentType.includes('application/json') && res.status >= 400 && res.status !== 401 && res.status !== 403);
    if (res.status === 503 || code === 'admin_sdk_iam_required') {
      markBackendIamUnavailable();
    }
    throw new ApiRequestError(errBody.error || `API request failed (${res.status})`, {
      status: res.status,
      code,
      isFallbackEligible,
    });
  }
  if (contentType.includes('application/json')) {
    reportConnectivitySuccess();
    return (await res.json()) as T;
  }
  if (contentType.includes('text/csv') || contentType.includes('text/plain')) {
    reportConnectivitySuccess();
    return (await res.text()) as unknown as T;
  }
  markBackendIamUnavailable();
  throw new ApiRequestError(
    `Unexpected response content type (${contentType || 'unknown'}) from ${path}`,
    {
      status: res.status,
      isFallbackEligible: true,
    }
  );
}

export async function recordAuditLog(params: {
  organizationId: string;
  branchId?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details?: string;
  requestId?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const logId = makeId('log');
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(
      doc(db, 'auditLogs', logId),
      cleanOptional({
        logId,
        userId: user.uid,
        userEmail: user.email || undefined,
        organizationId: params.organizationId,
        branchId: params.branchId,
        action: params.action.slice(0, 80),
        resourceType: params.resourceType.slice(0, 80),
        resourceId: params.resourceId.slice(0, 128),
        requestId: params.requestId,
        details: params.details?.slice(0, 1000),
        createdAt: serverTimestamp(),
      })
    );
  } catch (err) {
    console.warn('Audit log write skipped or denied:', err);
  }
}

export async function createNotification(params: {
  organizationId: string;
  branchId?: string;
  type: AppNotification['type'];
  title: string;
  message: string;
}): Promise<void> {
  const notificationId = makeId('ntf');
  try {
    await setDoc(
      doc(db, 'notifications', notificationId),
      cleanOptional({
        notificationId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        type: params.type,
        title: params.title.slice(0, 140),
        message: params.message.slice(0, 400),
        readBy: [],
        createdAt: serverTimestamp(),
      })
    );
  } catch (err) {
    console.warn('Notification write skipped:', err);
  }
}

export async function markNotificationRead(
  notificationId: string,
  uid: string
): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      readBy: arrayUnion(uid),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
