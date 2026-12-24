const DEVICE_ID_STORAGE_KEY = 'pos_trusted_device_id';
const TRUST_PROOF_STORAGE_KEY = 'pos_google_trust_proofs';

interface StoredTrustEntry {
  trustProof: string;
  expiresAtMs: number;
}

export type LoginOtpAccountKind = 'google' | 'owner_admin' | 'signup' | 'staff';

export interface GoogleOtpStatusResponse {
  otpRequired: boolean;
  trusted: boolean;
  trustedUntil: number | null;
  provider: string;
  accountKind?: LoginOtpAccountKind;
  maskedEmail?: string;
  emailConfigured: boolean;
}

export interface GoogleOtpSendResponse {
  sent: boolean;
  challengeToken?: string;
  expiresInMinutes: number;
  cooldownSeconds: number;
  maskedEmail: string;
}

export interface GoogleOtpVerifyResponse {
  verified: boolean;
  trusted: boolean;
  trustedUntil: number;
  trustProof: string;
}

export interface PasswordResetSendResponse {
  sent: boolean;
  challengeToken?: string;
  expiresInMinutes: number;
  cooldownSeconds: number;
  maskedEmail: string;
}

export class OtpApiError extends Error {
  code?: string;
  status: number;
  retryAfterSeconds?: number;
  attemptsRemaining?: number;

  constructor(
    message: string,
    options: {
      status: number;
      code?: string;
      retryAfterSeconds?: number;
      attemptsRemaining?: number;
    }
  ) {
    super(message);
    this.name = 'OtpApiError';
    this.status = options.status;
    this.code = options.code;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.attemptsRemaining = options.attemptsRemaining;
  }
}

export function getOrCreateTrustedDeviceId(): string {
  if (typeof window === 'undefined') return 'server_device_placeholder';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY)?.trim() || '';
    if (/^[a-zA-Z0-9_.\-]{8,128}$/.test(existing)) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `dev_${crypto.randomUUID()}`
        : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `dev_${Date.now()}`;
  }
}

export function getStoredTrustProof(uid: string): StoredTrustEntry | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(TRUST_PROOF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, StoredTrustEntry>;
    const entry = parsed[uid];
    if (!entry || !entry.trustProof || !Number.isFinite(entry.expiresAtMs)) {
      return null;
    }
    if (Date.now() >= entry.expiresAtMs) {
      delete parsed[uid];
      window.localStorage.setItem(TRUST_PROOF_STORAGE_KEY, JSON.stringify(parsed));
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}

export function saveStoredTrustProof(
  uid: string,
  trustProof: string,
  expiresAtMs: number
): void {
  if (typeof window === 'undefined' || !uid || !trustProof) return;
  try {
    const raw = window.localStorage.getItem(TRUST_PROOF_STORAGE_KEY);
    const parsed: Record<string, StoredTrustEntry> = raw
      ? (JSON.parse(raw) as Record<string, StoredTrustEntry>)
      : {};
    const now = Date.now();
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || !Number.isFinite(v.expiresAtMs) || now >= v.expiresAtMs) {
        delete parsed[k];
      }
    }
    parsed[uid] = { trustProof, expiresAtMs };
    window.localStorage.setItem(TRUST_PROOF_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

async function postJson<T>(
  path: string,
  body: unknown,
  idToken?: string,
  timeoutMs = 15000
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && timeoutMs > 0
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller?.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new OtpApiError('Verification request timed out. Please try again.', {
        status: 504,
        code: 'otp_timeout',
      });
    }
    throw err;
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
  }

  const rawText = await response.text().catch(() => '');
  let data: {
    error?: string;
    code?: string;
    retryAfterSeconds?: number;
    attemptsRemaining?: number;
  } = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText) as typeof data;
    } catch {
      const textSnippet = rawText
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160);
      if (textSnippet && !response.ok) {
        data = { error: `Request failed (${response.status}): ${textSnippet}` };
      }
    }
  }
  if (!response.ok) {
    throw new OtpApiError(
      data.error || `Request failed (${response.status})`,
      {
        status: response.status,
        code: data.code,
        retryAfterSeconds: data.retryAfterSeconds,
        attemptsRemaining: data.attemptsRemaining,
      }
    );
  }
  return data as T;
}

export function checkGoogleOtpStatus(
  idToken: string,
  deviceId: string,
  trustProof?: string,
  accountKind?: 'owner_admin' | 'signup' | 'staff'
): Promise<GoogleOtpStatusResponse> {
  return postJson<GoogleOtpStatusResponse>(
    '/api/auth/google-otp/status',
    { deviceId, trustProof, accountKind },
    idToken,
    8000
  );
}

export const checkLoginOtpStatus = checkGoogleOtpStatus;

export function sendGoogleOtpCode(
  idToken: string,
  deviceId: string,
  purpose: 'signin' | 'signup'
): Promise<GoogleOtpSendResponse> {
  return postJson<GoogleOtpSendResponse>(
    '/api/auth/google-otp/send',
    { deviceId, purpose },
    idToken
  );
}

export const sendLoginOtpCode = sendGoogleOtpCode;

export function verifyGoogleOtpCode(
  idToken: string,
  payload: {
    deviceId: string;
    code: string;
    challengeToken?: string;
    trustDevice?: boolean;
  }
): Promise<GoogleOtpVerifyResponse> {
  return postJson<GoogleOtpVerifyResponse>(
    '/api/auth/google-otp/verify',
    payload,
    idToken
  );
}

export const verifyLoginOtpCode = verifyGoogleOtpCode;

export function sendPasswordResetOtp(
  email: string
): Promise<PasswordResetSendResponse> {
  return postJson<PasswordResetSendResponse>('/api/auth/password-reset/send', {
    email: email.trim(),
  });
}

export function confirmPasswordResetOtp(payload: {
  email: string;
  code: string;
  newPassword: string;
  challengeToken?: string;
}): Promise<{ reset: boolean }> {
  return postJson<{ reset: boolean }>('/api/auth/password-reset/confirm', {
    ...payload,
    email: payload.email.trim(),
  });
}
