import crypto from 'crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { isConfiguredPlatformAdminEmail } from './firebaseTokenVerifier.ts';

export interface OtpFirestoreAdapter {
  getDb: () => Firestore | null;
  isUnavailable: () => boolean;
  isPermissionError: (err: unknown) => boolean;
  withTimeout: <T>(operation: Promise<T>, timeoutMs?: number) => Promise<T>;
}

let firestoreAdapter: OtpFirestoreAdapter | null = null;

export function registerOtpFirestoreAdapter(adapter: OtpFirestoreAdapter): void {
  firestoreAdapter = adapter;
}

let firestoreBackoffUntilMs = 0;
const FIRESTORE_OTP_TIMEOUT_MS = 1200;
const FIRESTORE_BACKOFF_MS = 60_000;

function getActiveFirestoreAdapter(): OtpFirestoreAdapter | null {
  if (!firestoreAdapter) return null;
  if (Date.now() < firestoreBackoffUntilMs) {
    return null;
  }
  if (!firestoreAdapter.getDb() || firestoreAdapter.isUnavailable()) {
    return null;
  }
  return firestoreAdapter;
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /timed?\s*out|deadline/i.test(err.message);
}

function handleFirestoreOtpError(adapter: OtpFirestoreAdapter, err: unknown): void {
  if (adapter.isPermissionError(err) || isTimeoutError(err)) {
    firestoreBackoffUntilMs = Date.now() + FIRESTORE_BACKOFF_MS;
    return;
  }
  throw err;
}

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const TRUSTED_DEVICE_TTL_MS = 3 * 24 * 60 * 60 * 1000; // 3 days (72 hours)

export type OtpScope = 'google_auth' | 'email_auth' | 'password_reset';

interface StoredChallenge {
  challengeId: string;
  scope: OtpScope;
  subjectKey: string; // uid or normalizedEmail
  email: string;
  otpHash: string;
  attempts: number;
  maxAttempts: number;
  cooldownUntilMs: number;
  expiresAtMs: number;
  createdAtMs: number;
}

interface StoredTrustedDevice {
  trustId: string;
  uid: string;
  deviceIdHash: string;
  trustedAtMs: number;
  expiresAtMs: number;
}

interface SignedChallengePayload {
  cid: string;
  sc: OtpScope;
  sub: string;
  h: string;
  exp: number;
}

interface SignedTrustPayload {
  uid: string;
  dh: string;
  iat: number;
  exp: number;
}

let ephemeralSigningKey: Buffer | null = null;

function getOtpSigningKey(): Buffer | string {
  const configured =
    process.env.OTP_SIGNING_SECRET?.trim() ||
    process.env.WEBHOOK_SIGNING_SECRET?.trim();
  if (configured) return configured;

  const fallbackSecret =
    process.env.SMTP_PASS?.trim() ||
    process.env.RESEND_API_KEY?.trim() ||
    process.env.PAYSTACK_SECRET_KEY?.trim() ||
    process.env.FIREBASE_PRIVATE_KEY?.trim();
  if (fallbackSecret) {
    return crypto
      .createHash('sha256')
      .update(`skymaxpos-otp-signing:v1:${fallbackSecret}`)
      .digest();
  }

  if (!ephemeralSigningKey) {
    ephemeralSigningKey = crypto.randomBytes(32);
  }
  return ephemeralSigningKey;
}

const inMemoryChallenges = new Map<string, StoredChallenge>();
const inMemoryTrustedDevices = new Map<string, StoredTrustedDevice>();
const consumedChallengeIds = new Map<string, number>();

function pruneMemoryCaches(nowMs = Date.now()): void {
  if (inMemoryChallenges.size > 500) {
    for (const [k, v] of inMemoryChallenges.entries()) {
      if (nowMs > v.expiresAtMs + 60_000) {
        inMemoryChallenges.delete(k);
      }
    }
  }
  if (inMemoryTrustedDevices.size > 1000) {
    for (const [k, v] of inMemoryTrustedDevices.entries()) {
      if (nowMs > v.expiresAtMs) {
        inMemoryTrustedDevices.delete(k);
      }
    }
  }
  if (consumedChallengeIds.size > 1000) {
    for (const [k, exp] of consumedChallengeIds.entries()) {
      if (nowMs > exp) {
        consumedChallengeIds.delete(k);
      }
    }
  }
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtpCode(code: string, salt: string): string {
  return crypto
    .createHmac('sha256', getOtpSigningKey())
    .update(`${salt}:${code.trim()}`)
    .digest('hex');
}

export function verifyOtpHash(code: string, salt: string, expectedHex: string): boolean {
  const candidateHex = hashOtpCode(code, salt);
  const a = Buffer.from(candidateHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function hashIdentifier(raw: string): string {
  return crypto.createHash('sha256').update(raw.trim()).digest('hex');
}

export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) return '***';
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

function signPayload(payloadObj: object): string {
  const body = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getOtpSigningKey())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifySignedPayload<T>(token: string): T | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;
  const body = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);

  const expectedSig = crypto
    .createHmac('sha256', getOtpSigningKey())
    .update(body)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length === 0 || sigBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function createTrustProof(params: {
  uid: string;
  deviceId: string;
  issuedAtMs?: number;
  expiresAtMs?: number;
}): { token: string; issuedAtMs: number; expiresAtMs: number } {
  const issuedAtMs = params.issuedAtMs ?? Date.now();
  const expiresAtMs = params.expiresAtMs ?? issuedAtMs + TRUSTED_DEVICE_TTL_MS;
  const payload: SignedTrustPayload = {
    uid: params.uid,
    dh: hashIdentifier(params.deviceId),
    iat: issuedAtMs,
    exp: expiresAtMs,
  };
  return {
    token: signPayload(payload),
    issuedAtMs,
    expiresAtMs,
  };
}

export function verifyTrustProof(
  token: string | undefined,
  expectedUid: string,
  expectedDeviceId: string,
  nowMs = Date.now()
): { valid: boolean; issuedAtMs?: number; expiresAtMs?: number } {
  if (!token) return { valid: false };
  const payload = verifySignedPayload<SignedTrustPayload>(token);
  if (!payload) return { valid: false };
  if (payload.uid !== expectedUid) return { valid: false };
  if (payload.dh !== hashIdentifier(expectedDeviceId)) return { valid: false };
  if (!Number.isFinite(payload.exp) || nowMs >= payload.exp) {
    return { valid: false };
  }
  return {
    valid: true,
    issuedAtMs: payload.iat,
    expiresAtMs: payload.exp,
  };
}

function getChallengeDocId(scope: OtpScope, subjectKey: string): string {
  const prefix =
    scope === 'google_auth'
      ? 'google'
      : scope === 'email_auth'
        ? 'email'
        : 'reset';
  return `${prefix}_${hashIdentifier(subjectKey)}`;
}

function getTrustedDeviceDocId(uid: string, deviceId: string): string {
  return `${uid}_${hashIdentifier(deviceId)}`;
}

async function readChallengeRecord(docId: string): Promise<StoredChallenge | null> {
  const mem = inMemoryChallenges.get(docId);
  if (mem) {
    return mem;
  }
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      const snap = await adapter.withTimeout(
        db.collection('authOtpChallenges').doc(docId).get(),
        FIRESTORE_OTP_TIMEOUT_MS
      );
      if (snap.exists) {
        const data = snap.data() as StoredChallenge;
        inMemoryChallenges.set(docId, data);
        return data;
      }
      return null;
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
  return null;
}

async function writeChallengeRecord(docId: string, record: StoredChallenge): Promise<void> {
  inMemoryChallenges.set(docId, record);
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      await adapter.withTimeout(
        db.collection('authOtpChallenges').doc(docId).set(record),
        FIRESTORE_OTP_TIMEOUT_MS
      );
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
}

async function deleteChallengeRecord(docId: string): Promise<void> {
  inMemoryChallenges.delete(docId);
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      await adapter.withTimeout(
        db.collection('authOtpChallenges').doc(docId).delete(),
        FIRESTORE_OTP_TIMEOUT_MS
      );
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
}

export async function clearOtpChallenge(scope: OtpScope, subjectKey: string): Promise<void> {
  const docId = getChallengeDocId(scope, subjectKey);
  await deleteChallengeRecord(docId);
}

export async function isTrustedDeviceActive(params: {
  uid: string;
  deviceId: string;
  trustProof?: string;
  nowMs?: number;
}): Promise<{ trusted: boolean; trustedUntil: number | null }> {
  const nowMs = params.nowMs ?? Date.now();
  pruneMemoryCaches(nowMs);
  const trustDocId = getTrustedDeviceDocId(params.uid, params.deviceId);

  // Fast path 1: check in-memory trusted device cache (<0.01ms)
  const mem = inMemoryTrustedDevices.get(trustDocId);
  if (mem) {
    if (nowMs < mem.expiresAtMs) {
      return { trusted: true, trustedUntil: mem.expiresAtMs };
    }
    inMemoryTrustedDevices.delete(trustDocId);
  }

  // Fast path 2: verify HMAC-signed trustProof token in memory (<0.05ms) before network lookup
  const verifiedProof = verifyTrustProof(
    params.trustProof,
    params.uid,
    params.deviceId,
    nowMs
  );
  if (verifiedProof.valid && verifiedProof.expiresAtMs) {
    return { trusted: true, trustedUntil: verifiedProof.expiresAtMs };
  }

  // Fallback: check Firestore for trusted device record created on another server instance
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      const snap = await adapter.withTimeout(
        db.collection('authTrustedDevices').doc(trustDocId).get(),
        FIRESTORE_OTP_TIMEOUT_MS
      );
      if (snap.exists) {
        const data = snap.data() as StoredTrustedDevice;
        if (
          data.uid === params.uid &&
          data.deviceIdHash === hashIdentifier(params.deviceId) &&
          Number.isFinite(data.expiresAtMs) &&
          nowMs < data.expiresAtMs
        ) {
          inMemoryTrustedDevices.set(trustDocId, data);
          return { trusted: true, trustedUntil: data.expiresAtMs };
        }
        return { trusted: false, trustedUntil: null };
      }
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }

  return { trusted: false, trustedUntil: null };
}

export async function grantTrustedDevice(params: {
  uid: string;
  deviceId: string;
  nowMs?: number;
}): Promise<{ trustedUntil: number; trustProof: string }> {
  const nowMs = params.nowMs ?? Date.now();
  const expiresAtMs = nowMs + TRUSTED_DEVICE_TTL_MS;
  const trustId = getTrustedDeviceDocId(params.uid, params.deviceId);
  const record: StoredTrustedDevice = {
    trustId,
    uid: params.uid,
    deviceIdHash: hashIdentifier(params.deviceId),
    trustedAtMs: nowMs,
    expiresAtMs,
  };

  inMemoryTrustedDevices.set(trustId, record);

  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      await adapter.withTimeout(
        db.collection('authTrustedDevices').doc(trustId).set(record),
        FIRESTORE_OTP_TIMEOUT_MS
      );
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }

  const { token: trustProof } = createTrustProof({
    uid: params.uid,
    deviceId: params.deviceId,
    issuedAtMs: nowMs,
    expiresAtMs,
  });

  return { trustedUntil: expiresAtMs, trustProof };
}

export async function issueOtpChallenge(params: {
  scope: OtpScope;
  subjectKey: string;
  email: string;
  nowMs?: number;
}): Promise<
  | {
      allowed: true;
      code: string;
      challengeToken: string;
      expiresInMinutes: number;
      cooldownSeconds: number;
    }
  | {
      allowed: false;
      retryAfterSeconds: number;
    }
> {
  const nowMs = params.nowMs ?? Date.now();
  pruneMemoryCaches(nowMs);
  const docId = getChallengeDocId(params.scope, params.subjectKey);

  const existing = await readChallengeRecord(docId);
  if (
    existing &&
    nowMs < existing.cooldownUntilMs &&
    nowMs < existing.expiresAtMs
  ) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((existing.cooldownUntilMs - nowMs) / 1000)
    );
    return { allowed: false, retryAfterSeconds };
  }

  const code = generateSixDigitOtp();
  const challengeId = crypto.randomUUID();
  const otpHash = hashOtpCode(code, challengeId);
  const expiresAtMs = nowMs + OTP_TTL_MS;
  const cooldownUntilMs = nowMs + OTP_RESEND_COOLDOWN_MS;

  const record: StoredChallenge = {
    challengeId,
    scope: params.scope,
    subjectKey: params.subjectKey,
    email: params.email.trim().toLowerCase(),
    otpHash,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    cooldownUntilMs,
    expiresAtMs,
    createdAtMs: nowMs,
  };

  await writeChallengeRecord(docId, record);

  const challengeToken = signPayload({
    cid: challengeId,
    sc: params.scope,
    sub: params.subjectKey,
    h: otpHash,
    exp: expiresAtMs,
  } satisfies SignedChallengePayload);

  return {
    allowed: true,
    code,
    challengeToken,
    expiresInMinutes: Math.round(OTP_TTL_MS / 60_000),
    cooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

export type VerifyOtpResult =
  | { ok: true }
  | {
      ok: false;
      code:
        | 'challenge_not_found'
        | 'challenge_expired'
        | 'too_many_attempts'
        | 'invalid_code';
      message: string;
      attemptsRemaining?: number;
    };

export async function verifyOtpChallenge(params: {
  scope: OtpScope;
  subjectKey: string;
  code: string;
  challengeToken?: string;
  nowMs?: number;
}): Promise<VerifyOtpResult> {
  const nowMs = params.nowMs ?? Date.now();
  pruneMemoryCaches(nowMs);
  const docId = getChallengeDocId(params.scope, params.subjectKey);

  let record = await readChallengeRecord(docId);

  if (!record && params.challengeToken) {
    const tokenPayload = verifySignedPayload<SignedChallengePayload>(params.challengeToken);
    if (
      tokenPayload &&
      tokenPayload.sc === params.scope &&
      tokenPayload.sub === params.subjectKey &&
      !consumedChallengeIds.has(tokenPayload.cid)
    ) {
      record = {
        challengeId: tokenPayload.cid,
        scope: tokenPayload.sc,
        subjectKey: tokenPayload.sub,
        email: '',
        otpHash: tokenPayload.h,
        attempts: 0,
        maxAttempts: OTP_MAX_ATTEMPTS,
        cooldownUntilMs: nowMs,
        expiresAtMs: tokenPayload.exp,
        createdAtMs: nowMs,
      };
    }
  }

  if (!record || consumedChallengeIds.has(record.challengeId)) {
    return {
      ok: false,
      code: 'challenge_not_found',
      message: 'Verification code not found or already used. Request a new code.',
    };
  }

  if (nowMs > record.expiresAtMs) {
    await deleteChallengeRecord(docId);
    return {
      ok: false,
      code: 'challenge_expired',
      message: 'This verification code has expired. Request a new 6-digit code.',
    };
  }

  if (record.attempts >= record.maxAttempts) {
    return {
      ok: false,
      code: 'too_many_attempts',
      message: 'Too many incorrect attempts. Request a new verification code.',
      attemptsRemaining: 0,
    };
  }

  const matches = verifyOtpHash(params.code, record.challengeId, record.otpHash);
  if (!matches) {
    const nextAttempts = record.attempts + 1;
    const updated: StoredChallenge = { ...record, attempts: nextAttempts };
    await writeChallengeRecord(docId, updated);
    const remaining = Math.max(0, record.maxAttempts - nextAttempts);
    return {
      ok: false,
      code: remaining === 0 ? 'too_many_attempts' : 'invalid_code',
      message:
        remaining === 0
          ? 'Too many incorrect attempts. Request a new verification code.'
          : `Invalid verification code. ${remaining} attempt(s) remaining.`,
      attemptsRemaining: remaining,
    };
  }

  consumedChallengeIds.set(record.challengeId, record.expiresAtMs + 60_000);
  await deleteChallengeRecord(docId);
  return { ok: true };
}

export type EmailAccountKind = 'owner_admin' | 'signup' | 'staff';

export async function resolveEmailPasswordOtpRequirement(params: {
  uid: string;
  email?: string;
  hintKind?: EmailAccountKind;
}): Promise<{ otpEligible: boolean; accountKind: EmailAccountKind }> {
  if (isConfiguredPlatformAdminEmail(params.email)) {
    return { otpEligible: true, accountKind: 'owner_admin' };
  }

  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      const [userSnap, ownedOrgSnap] = await Promise.all([
        adapter.withTimeout(db.collection('users').doc(params.uid).get(), 2000),
        adapter.withTimeout(
          db.collection('organizations').where('ownerUid', '==', params.uid).limit(1).get(),
          2000
        ),
      ]);

      if (!ownedOrgSnap.empty) {
        return { otpEligible: true, accountKind: 'owner_admin' };
      }

      if (!userSnap.exists) {
        return { otpEligible: true, accountKind: 'signup' };
      }

      const userData = userSnap.data() as {
        organizationId?: string;
        roleId?: string;
        createdByAdmin?: boolean;
      };

      if (userData.createdByAdmin === true) {
        return { otpEligible: false, accountKind: 'staff' };
      }

      const roleId = typeof userData.roleId === 'string' ? userData.roleId : '';
      const orgId = typeof userData.organizationId === 'string' ? userData.organizationId : '';

      const [roleSnap, membershipSnap] = await Promise.all([
        roleId
          ? adapter.withTimeout(db.collection('roles').doc(roleId).get(), 2000)
          : Promise.resolve(null),
        orgId
          ? adapter.withTimeout(
              db.collection('tenantMemberships').doc(`${orgId}_${params.uid}`).get(),
              2000
            )
          : Promise.resolve(null),
      ]);

      const membershipData = membershipSnap?.exists
        ? (membershipSnap.data() as { isOwner?: boolean; status?: string })
        : null;
      if (membershipData?.isOwner === true && membershipData?.status === 'active') {
        return { otpEligible: true, accountKind: 'owner_admin' };
      }

      const roleScope = roleSnap?.exists
        ? (roleSnap.data() as { scope?: string }).scope
        : undefined;
      if (roleScope === 'organization' || roleId.endsWith('_role_super_admin')) {
        return { otpEligible: true, accountKind: 'owner_admin' };
      }

      return { otpEligible: false, accountKind: 'staff' };
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }

  if (params.hintKind === 'staff') {
    return { otpEligible: false, accountKind: 'staff' };
  }
  return {
    otpEligible: true,
    accountKind: params.hintKind === 'signup' ? 'signup' : 'owner_admin',
  };
}
