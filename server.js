// server.ts
import "dotenv/config";
import express2 from "express";
import fs2 from "fs";
import http from "http";
import path2 from "path";
import { createServer as createViteServer } from "vite";

// server/createApiApp.ts
import express from "express";

// server/lib/firebaseAdmin.ts
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

// server/lib/firebaseTokenVerifier.ts
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
function loadFirebaseAppletConfig() {
  let moduleDir = "";
  try {
    moduleDir = path.dirname(fileURLToPath(import.meta.url));
  } catch {
    moduleDir = process.cwd();
  }
  const candidates = [
    path.resolve(process.cwd(), "firebase-applet-config.json"),
    path.resolve(moduleDir, "../firebase-applet-config.json"),
    path.resolve(moduleDir, "../../firebase-applet-config.json")
  ];
  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        return JSON.parse(fs.readFileSync(configPath, "utf8"));
      }
    } catch {
    }
  }
  return {};
}
var fileConfig = loadFirebaseAppletConfig();
var rawProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim() || fileConfig.projectId?.trim() || "";
var rawDatabaseId = process.env.FIRESTORE_DATABASE_ID?.trim() || fileConfig.firestoreDatabaseId?.trim() || "ai-studio-c407e108-91a5-4af6-afa9-6e7048272a3f";
var hasValidProjectId = Boolean(rawProjectId) && rawProjectId !== "remixed-project-id";
var hasValidDatabaseId = rawDatabaseId !== "remixed-firestore-database-id";
var resolvedFirebaseProjectId = hasValidProjectId ? rawProjectId : null;
var resolvedFirestoreDatabaseId = hasValidDatabaseId && rawDatabaseId ? rawDatabaseId : "(default)";
function isServerEmailConfigured() {
  return Boolean(
    process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim() || process.env.RESEND_API_KEY?.trim()
  );
}
var DEFAULT_PLATFORM_ADMINS = ["appiahkubi848@gmail.com"];
function getConfiguredPlatformAdminEmails() {
  const envEmails = (process.env.PLATFORM_ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return /* @__PURE__ */ new Set([
    ...DEFAULT_PLATFORM_ADMINS.map((e) => e.toLowerCase()),
    ...envEmails
  ]);
}
function isConfiguredPlatformAdminEmail(email) {
  if (!email) return false;
  return getConfiguredPlatformAdminEmails().has(email.trim().toLowerCase());
}
var cachedAdminAuthAttempted = false;
var cachedAdminAuthInstance = null;
async function getSafeAdminAuth() {
  if (!resolvedFirebaseProjectId) return null;
  if (Boolean(process.env.VERCEL) && !process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    return null;
  }
  if (cachedAdminAuthAttempted) return cachedAdminAuthInstance;
  cachedAdminAuthAttempted = true;
  try {
    const [{ getApp: getApp2, getApps: getApps2, initializeApp: initializeApp2 }, { getAuth }] = await Promise.all([
      import("firebase-admin/app"),
      import("firebase-admin/auth")
    ]);
    const app = getApps2().length > 0 ? getApp2() : initializeApp2({ projectId: resolvedFirebaseProjectId });
    cachedAdminAuthInstance = getAuth(app);
    return cachedAdminAuthInstance;
  } catch {
    cachedAdminAuthInstance = null;
    return null;
  }
}
var GOOGLE_SECURE_TOKEN_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
var cachedCerts = null;
var cachedCertsExpiresAtMs = 0;
async function fetchGooglePublicCerts() {
  if (cachedCerts && Date.now() < cachedCertsExpiresAtMs) {
    return cachedCerts;
  }
  const response = await fetch(GOOGLE_SECURE_TOKEN_CERTS_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch authentication public certificates (${response.status}).`);
  }
  const cacheControl = response.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = await response.json();
  cachedCerts = certs;
  cachedCertsExpiresAtMs = Date.now() + Math.max(60, maxAgeSec) * 1e3;
  return certs;
}
function decodeBase64UrlJson(segment) {
  const json = Buffer.from(segment, "base64url").toString("utf8");
  return JSON.parse(json);
}
async function verifyIdTokenWithPublicCerts(token, projectId) {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed authentication token.");
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    throw new Error("Invalid authentication token header.");
  }
  let certs = await fetchGooglePublicCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    cachedCertsExpiresAtMs = 0;
    certs = await fetchGooglePublicCerts();
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error("Unknown authentication token key ID.");
  }
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureValid = verifier.verify(certPem, Buffer.from(signatureB64, "base64url"));
  if (!signatureValid) {
    throw new Error("Invalid authentication token signature.");
  }
  const payload = decodeBase64UrlJson(payloadB64);
  const nowSec = Math.floor(Date.now() / 1e3);
  if (payload.aud !== projectId) {
    throw new Error("Authentication token audience mismatch.");
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("Authentication token issuer mismatch.");
  }
  if (typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 128) {
    throw new Error("Invalid authentication token subject.");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    throw new Error("Expired authentication token.");
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) {
    throw new Error("Invalid authentication token issued-at timestamp.");
  }
  if (typeof payload.auth_time === "number" && payload.auth_time > nowSec + 300) {
    throw new Error("Invalid authentication token auth_time.");
  }
  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email : void 0,
    emailVerified: Boolean(payload.email_verified),
    signInProvider: typeof payload.firebase?.sign_in_provider === "string" ? payload.firebase.sign_in_provider : void 0
  };
}
async function verifyFirebaseIdToken(token) {
  if (!resolvedFirebaseProjectId) {
    throw new Error("FIREBASE_PROJECT_NOT_CONFIGURED");
  }
  const adminAuth = await getSafeAdminAuth();
  if (adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      const signInProvider = decoded.firebase?.sign_in_provider;
      return {
        uid: decoded.uid,
        email: decoded.email,
        emailVerified: Boolean(decoded.email_verified),
        signInProvider: typeof signInProvider === "string" ? signInProvider : void 0
      };
    } catch (err) {
      const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
      if (code.startsWith("auth/")) {
        throw err;
      }
    }
  }
  return verifyIdTokenWithPublicCerts(token, resolvedFirebaseProjectId);
}

// server/lib/firebaseAdmin.ts
var firebaseProjectId = resolvedFirebaseProjectId;
var firestoreDatabaseId = resolvedFirestoreDatabaseId;
var shouldSkipEagerAdminInit = Boolean(process.env.VERCEL) && !process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
var adminApp = !shouldSkipEagerAdminInit && firebaseProjectId ? getApps().length > 0 ? getApp() : initializeApp({ projectId: firebaseProjectId }) : null;
var adminDb = adminApp ? firestoreDatabaseId && firestoreDatabaseId !== "(default)" ? getFirestore(adminApp, firestoreDatabaseId) : getFirestore(adminApp) : null;
function getDeploymentRuntimeConfig() {
  const mode = process.env.DEPLOYMENT_MODE?.trim().toLowerCase() === "dedicated" ? "dedicated" : "shared";
  const dedicatedTenantId = process.env.DEDICATED_TENANT_ID?.trim() || null;
  return {
    deploymentMode: mode,
    dedicatedTenantId,
    projectId: firebaseProjectId,
    firestoreDatabaseId,
    paystackConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY?.trim()),
    paystackWebhookConfigured: Boolean(
      process.env.PAYSTACK_WEBHOOK_SECRET?.trim() || process.env.PAYSTACK_SECRET_KEY?.trim()
    ),
    emailConfigured: isServerEmailConfigured()
  };
}
var adminFirestoreUnavailableUntil = 0;
function isAdminFirestorePermissionError(err) {
  if (!err || typeof err !== "object") return false;
  const anyErr = err;
  const code = anyErr.code;
  const message = String(anyErr.message || "").toLowerCase();
  const details = String(anyErr.details || "").toLowerCase();
  return code === 7 || code === 4 || code === 14 || code === 16 || code === "permission-denied" || code === "PERMISSION_DENIED" || code === "DEADLINE_EXCEEDED" || code === "UNAVAILABLE" || code === "UNAUTHENTICATED" || code === "admin_sdk_iam_required" || message.includes("permission_denied") || message.includes("missing or insufficient permissions") || message.includes("could not load the default credentials") || message.includes("default credentials") || message.includes("unable to detect a project id") || message.includes("failed to fetch a valid google oauth2 access token") || message.includes("deadline exceeded") || message.includes("admin firestore timeout") || details.includes("permission_denied");
}
function markAdminFirestoreUnavailable(ttlMs = 5 * 6e4) {
  adminFirestoreUnavailableUntil = Date.now() + ttlMs;
}
function isAdminFirestoreUnavailable() {
  if (!adminDb || Date.now() < adminFirestoreUnavailableUntil) {
    return true;
  }
  if (Boolean(process.env.VERCEL) && !process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    return true;
  }
  return false;
}
async function withAdminTimeout(operation, timeoutMs = 2500) {
  if (isAdminFirestoreUnavailable()) {
    const err = new Error("Server Firestore IAM access is unavailable.");
    err.code = "admin_sdk_iam_required";
    throw err;
  }
  let timer = null;
  try {
    return await Promise.race([
      operation,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          markAdminFirestoreUnavailable();
          const err = new Error("Admin Firestore timeout exceeded.");
          err.code = "admin_sdk_iam_required";
          reject(err);
        }, timeoutMs);
      })
    ]);
  } catch (err) {
    if (isAdminFirestorePermissionError(err)) {
      markAdminFirestoreUnavailable();
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// server/lib/otpService.ts
import crypto2 from "crypto";
var firestoreAdapter = null;
function registerOtpFirestoreAdapter(adapter) {
  firestoreAdapter = adapter;
}
var firestoreBackoffUntilMs = 0;
var FIRESTORE_OTP_TIMEOUT_MS = 1200;
var FIRESTORE_BACKOFF_MS = 6e4;
function getActiveFirestoreAdapter() {
  if (!firestoreAdapter) return null;
  if (Date.now() < firestoreBackoffUntilMs) {
    return null;
  }
  if (!firestoreAdapter.getDb() || firestoreAdapter.isUnavailable()) {
    return null;
  }
  return firestoreAdapter;
}
function isTimeoutError(err) {
  if (!(err instanceof Error)) return false;
  return /timed?\s*out|deadline/i.test(err.message);
}
function handleFirestoreOtpError(adapter, err) {
  if (adapter.isPermissionError(err) || isTimeoutError(err)) {
    firestoreBackoffUntilMs = Date.now() + FIRESTORE_BACKOFF_MS;
    return;
  }
  throw err;
}
var OTP_TTL_MS = 10 * 60 * 1e3;
var OTP_RESEND_COOLDOWN_MS = 60 * 1e3;
var OTP_MAX_ATTEMPTS = 5;
var TRUSTED_DEVICE_TTL_MS = 3 * 24 * 60 * 60 * 1e3;
var ephemeralSigningKey = null;
function getOtpSigningKey() {
  const configured = process.env.OTP_SIGNING_SECRET?.trim() || process.env.WEBHOOK_SIGNING_SECRET?.trim();
  if (configured) return configured;
  const fallbackSecret = process.env.SMTP_PASS?.trim() || process.env.RESEND_API_KEY?.trim() || process.env.PAYSTACK_SECRET_KEY?.trim() || process.env.FIREBASE_PRIVATE_KEY?.trim();
  if (fallbackSecret) {
    return crypto2.createHash("sha256").update(`skymaxpos-otp-signing:v1:${fallbackSecret}`).digest();
  }
  if (!ephemeralSigningKey) {
    ephemeralSigningKey = crypto2.randomBytes(32);
  }
  return ephemeralSigningKey;
}
var inMemoryChallenges = /* @__PURE__ */ new Map();
var inMemoryTrustedDevices = /* @__PURE__ */ new Map();
var consumedChallengeIds = /* @__PURE__ */ new Map();
function pruneMemoryCaches(nowMs = Date.now()) {
  if (inMemoryChallenges.size > 500) {
    for (const [k, v] of inMemoryChallenges.entries()) {
      if (nowMs > v.expiresAtMs + 6e4) {
        inMemoryChallenges.delete(k);
      }
    }
  }
  if (inMemoryTrustedDevices.size > 1e3) {
    for (const [k, v] of inMemoryTrustedDevices.entries()) {
      if (nowMs > v.expiresAtMs) {
        inMemoryTrustedDevices.delete(k);
      }
    }
  }
  if (consumedChallengeIds.size > 1e3) {
    for (const [k, exp] of consumedChallengeIds.entries()) {
      if (nowMs > exp) {
        consumedChallengeIds.delete(k);
      }
    }
  }
}
function generateSixDigitOtp() {
  return String(crypto2.randomInt(1e5, 1e6));
}
function hashOtpCode(code, salt) {
  return crypto2.createHmac("sha256", getOtpSigningKey()).update(`${salt}:${code.trim()}`).digest("hex");
}
function verifyOtpHash(code, salt, expectedHex) {
  const candidateHex = hashOtpCode(code, salt);
  const a = Buffer.from(candidateHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto2.timingSafeEqual(a, b);
}
function hashIdentifier(raw) {
  return crypto2.createHash("sha256").update(raw.trim()).digest("hex");
}
function maskEmailAddress(email) {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) return "***";
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}
function signPayload(payloadObj) {
  const body = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
  const sig = crypto2.createHmac("sha256", getOtpSigningKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifySignedPayload(token) {
  if (!token || typeof token !== "string") return null;
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;
  const body = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto2.createHmac("sha256", getOtpSigningKey()).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length === 0 || sigBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!crypto2.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
function createTrustProof(params) {
  const issuedAtMs = params.issuedAtMs ?? Date.now();
  const expiresAtMs = params.expiresAtMs ?? issuedAtMs + TRUSTED_DEVICE_TTL_MS;
  const payload = {
    uid: params.uid,
    dh: hashIdentifier(params.deviceId),
    iat: issuedAtMs,
    exp: expiresAtMs
  };
  return {
    token: signPayload(payload),
    issuedAtMs,
    expiresAtMs
  };
}
function verifyTrustProof(token, expectedUid, expectedDeviceId, nowMs = Date.now()) {
  if (!token) return { valid: false };
  const payload = verifySignedPayload(token);
  if (!payload) return { valid: false };
  if (payload.uid !== expectedUid) return { valid: false };
  if (payload.dh !== hashIdentifier(expectedDeviceId)) return { valid: false };
  if (!Number.isFinite(payload.exp) || nowMs >= payload.exp) {
    return { valid: false };
  }
  return {
    valid: true,
    issuedAtMs: payload.iat,
    expiresAtMs: payload.exp
  };
}
function getChallengeDocId(scope, subjectKey) {
  const prefix = scope === "google_auth" ? "google" : scope === "email_auth" ? "email" : "reset";
  return `${prefix}_${hashIdentifier(subjectKey)}`;
}
function getTrustedDeviceDocId(uid, deviceId) {
  return `${uid}_${hashIdentifier(deviceId)}`;
}
async function readChallengeRecord(docId) {
  const mem = inMemoryChallenges.get(docId);
  if (mem) {
    return mem;
  }
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      const snap = await adapter.withTimeout(
        db.collection("authOtpChallenges").doc(docId).get(),
        FIRESTORE_OTP_TIMEOUT_MS
      );
      if (snap.exists) {
        const data = snap.data();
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
async function writeChallengeRecord(docId, record) {
  inMemoryChallenges.set(docId, record);
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      await adapter.withTimeout(
        db.collection("authOtpChallenges").doc(docId).set(record),
        FIRESTORE_OTP_TIMEOUT_MS
      );
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
}
async function deleteChallengeRecord(docId) {
  inMemoryChallenges.delete(docId);
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      await adapter.withTimeout(
        db.collection("authOtpChallenges").doc(docId).delete(),
        FIRESTORE_OTP_TIMEOUT_MS
      );
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
}
async function clearOtpChallenge(scope, subjectKey) {
  const docId = getChallengeDocId(scope, subjectKey);
  await deleteChallengeRecord(docId);
}
async function isTrustedDeviceActive(params) {
  const nowMs = params.nowMs ?? Date.now();
  pruneMemoryCaches(nowMs);
  const trustDocId = getTrustedDeviceDocId(params.uid, params.deviceId);
  const mem = inMemoryTrustedDevices.get(trustDocId);
  if (mem) {
    if (nowMs < mem.expiresAtMs) {
      return { trusted: true, trustedUntil: mem.expiresAtMs };
    }
    inMemoryTrustedDevices.delete(trustDocId);
  }
  const verifiedProof = verifyTrustProof(
    params.trustProof,
    params.uid,
    params.deviceId,
    nowMs
  );
  if (verifiedProof.valid && verifiedProof.expiresAtMs) {
    return { trusted: true, trustedUntil: verifiedProof.expiresAtMs };
  }
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      const snap = await adapter.withTimeout(
        db.collection("authTrustedDevices").doc(trustDocId).get(),
        FIRESTORE_OTP_TIMEOUT_MS
      );
      if (snap.exists) {
        const data = snap.data();
        if (data.uid === params.uid && data.deviceIdHash === hashIdentifier(params.deviceId) && Number.isFinite(data.expiresAtMs) && nowMs < data.expiresAtMs) {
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
async function grantTrustedDevice(params) {
  const nowMs = params.nowMs ?? Date.now();
  const expiresAtMs = nowMs + TRUSTED_DEVICE_TTL_MS;
  const trustId = getTrustedDeviceDocId(params.uid, params.deviceId);
  const record = {
    trustId,
    uid: params.uid,
    deviceIdHash: hashIdentifier(params.deviceId),
    trustedAtMs: nowMs,
    expiresAtMs
  };
  inMemoryTrustedDevices.set(trustId, record);
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      await adapter.withTimeout(
        db.collection("authTrustedDevices").doc(trustId).set(record),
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
    expiresAtMs
  });
  return { trustedUntil: expiresAtMs, trustProof };
}
async function issueOtpChallenge(params) {
  const nowMs = params.nowMs ?? Date.now();
  pruneMemoryCaches(nowMs);
  const docId = getChallengeDocId(params.scope, params.subjectKey);
  const existing = await readChallengeRecord(docId);
  if (existing && nowMs < existing.cooldownUntilMs && nowMs < existing.expiresAtMs) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((existing.cooldownUntilMs - nowMs) / 1e3)
    );
    return { allowed: false, retryAfterSeconds };
  }
  const code = generateSixDigitOtp();
  const challengeId = crypto2.randomUUID();
  const otpHash = hashOtpCode(code, challengeId);
  const expiresAtMs = nowMs + OTP_TTL_MS;
  const cooldownUntilMs = nowMs + OTP_RESEND_COOLDOWN_MS;
  const record = {
    challengeId,
    scope: params.scope,
    subjectKey: params.subjectKey,
    email: params.email.trim().toLowerCase(),
    otpHash,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    cooldownUntilMs,
    expiresAtMs,
    createdAtMs: nowMs
  };
  await writeChallengeRecord(docId, record);
  const challengeToken = signPayload({
    cid: challengeId,
    sc: params.scope,
    sub: params.subjectKey,
    h: otpHash,
    exp: expiresAtMs
  });
  return {
    allowed: true,
    code,
    challengeToken,
    expiresInMinutes: Math.round(OTP_TTL_MS / 6e4),
    cooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1e3)
  };
}
async function verifyOtpChallenge(params) {
  const nowMs = params.nowMs ?? Date.now();
  pruneMemoryCaches(nowMs);
  const docId = getChallengeDocId(params.scope, params.subjectKey);
  let record = await readChallengeRecord(docId);
  if (!record && params.challengeToken) {
    const tokenPayload = verifySignedPayload(params.challengeToken);
    if (tokenPayload && tokenPayload.sc === params.scope && tokenPayload.sub === params.subjectKey && !consumedChallengeIds.has(tokenPayload.cid)) {
      record = {
        challengeId: tokenPayload.cid,
        scope: tokenPayload.sc,
        subjectKey: tokenPayload.sub,
        email: "",
        otpHash: tokenPayload.h,
        attempts: 0,
        maxAttempts: OTP_MAX_ATTEMPTS,
        cooldownUntilMs: nowMs,
        expiresAtMs: tokenPayload.exp,
        createdAtMs: nowMs
      };
    }
  }
  if (!record || consumedChallengeIds.has(record.challengeId)) {
    return {
      ok: false,
      code: "challenge_not_found",
      message: "Verification code not found or already used. Request a new code."
    };
  }
  if (nowMs > record.expiresAtMs) {
    await deleteChallengeRecord(docId);
    return {
      ok: false,
      code: "challenge_expired",
      message: "This verification code has expired. Request a new 6-digit code."
    };
  }
  if (record.attempts >= record.maxAttempts) {
    return {
      ok: false,
      code: "too_many_attempts",
      message: "Too many incorrect attempts. Request a new verification code.",
      attemptsRemaining: 0
    };
  }
  const matches = verifyOtpHash(params.code, record.challengeId, record.otpHash);
  if (!matches) {
    const nextAttempts = record.attempts + 1;
    const updated = { ...record, attempts: nextAttempts };
    await writeChallengeRecord(docId, updated);
    const remaining = Math.max(0, record.maxAttempts - nextAttempts);
    return {
      ok: false,
      code: remaining === 0 ? "too_many_attempts" : "invalid_code",
      message: remaining === 0 ? "Too many incorrect attempts. Request a new verification code." : `Invalid verification code. ${remaining} attempt(s) remaining.`,
      attemptsRemaining: remaining
    };
  }
  consumedChallengeIds.set(record.challengeId, record.expiresAtMs + 6e4);
  await deleteChallengeRecord(docId);
  return { ok: true };
}
async function resolveEmailPasswordOtpRequirement(params) {
  if (isConfiguredPlatformAdminEmail(params.email)) {
    return { otpEligible: true, accountKind: "owner_admin" };
  }
  const adapter = getActiveFirestoreAdapter();
  const db = adapter?.getDb();
  if (adapter && db) {
    try {
      const [userSnap, ownedOrgSnap] = await Promise.all([
        adapter.withTimeout(db.collection("users").doc(params.uid).get(), 2e3),
        adapter.withTimeout(
          db.collection("organizations").where("ownerUid", "==", params.uid).limit(1).get(),
          2e3
        )
      ]);
      if (!ownedOrgSnap.empty) {
        return { otpEligible: true, accountKind: "owner_admin" };
      }
      if (!userSnap.exists) {
        return { otpEligible: true, accountKind: "signup" };
      }
      const userData = userSnap.data();
      if (userData.createdByAdmin === true) {
        return { otpEligible: false, accountKind: "staff" };
      }
      const roleId = typeof userData.roleId === "string" ? userData.roleId : "";
      const orgId = typeof userData.organizationId === "string" ? userData.organizationId : "";
      const [roleSnap, membershipSnap] = await Promise.all([
        roleId ? adapter.withTimeout(db.collection("roles").doc(roleId).get(), 2e3) : Promise.resolve(null),
        orgId ? adapter.withTimeout(
          db.collection("tenantMemberships").doc(`${orgId}_${params.uid}`).get(),
          2e3
        ) : Promise.resolve(null)
      ]);
      const membershipData = membershipSnap?.exists ? membershipSnap.data() : null;
      if (membershipData?.isOwner === true && membershipData?.status === "active") {
        return { otpEligible: true, accountKind: "owner_admin" };
      }
      const roleScope = roleSnap?.exists ? roleSnap.data().scope : void 0;
      if (roleScope === "organization" || roleId.endsWith("_role_super_admin")) {
        return { otpEligible: true, accountKind: "owner_admin" };
      }
      return { otpEligible: false, accountKind: "staff" };
    } catch (err) {
      handleFirestoreOtpError(adapter, err);
    }
  }
  if (params.hintKind === "staff") {
    return { otpEligible: false, accountKind: "staff" };
  }
  return {
    otpEligible: true,
    accountKind: params.hintKind === "signup" ? "signup" : "owner_admin"
  };
}

// server/services/entitlementServer.ts
import crypto3 from "crypto";
import { FieldValue } from "firebase-admin/firestore";

// src/lib/entitlements.ts
var FEATURE_CATALOG = [
  {
    key: "basic_pos",
    label: "Fast POS Checkout & Multi-Payment Register",
    description: "Sub-3s checkout, 1D/2D barcode scanning, Cash/MoMo/Card/Split payments, thermal & WhatsApp-ready receipts, and cash register shifts.",
    minimumPlan: "starter"
  },
  {
    key: "basic_reports",
    label: "Sales, Profit, Stock & Customer Reports",
    description: "Product catalog & invoices, expiry/stock tracking, basic user roles, CSV exports, and WhatsApp & email support.",
    minimumPlan: "starter"
  },
  {
    key: "multi_branch",
    label: "Multi-Branch Management & Comparison",
    description: "Create, manage, and compare performance across multiple business branches.",
    minimumPlan: "professional"
  },
  {
    key: "stock_transfers",
    label: "Inter-Branch Stock Transfers",
    description: "Dispatch, track, and receive stock movements seamlessly between branches.",
    minimumPlan: "professional"
  },
  {
    key: "advanced_inventory",
    label: "Low-Stock Alerts, Cycle Counts & Bulk Import",
    description: "Automated low-stock alerts, bulk CSV/Excel catalog import, barcode printing, and barcode cycle count stocktakes with supervisor approval.",
    minimumPlan: "professional"
  },
  {
    key: "purchasing",
    label: "Suppliers, Purchase Orders & Expense Tracking",
    description: "Supplier directory, PO approvals, goods receiving workflows, and branch expense tracking.",
    minimumPlan: "starter"
  },
  {
    key: "loyalty_credit",
    label: "Loyalty Points & Customer Credit Accounts",
    description: "Customer loyalty points earn/redeem rules, credit limits, pay-later sales, and credit repayment ledgers.",
    minimumPlan: "professional"
  },
  {
    key: "advanced_analytics",
    label: "Advanced Reporting & Analytics Dashboard",
    description: "Branch comparison charts, COGS/margin reports, category trends, and multi-format PDF exports.",
    minimumPlan: "professional"
  },
  {
    key: "advanced_permissions",
    label: "User Roles & Granular Permissions",
    description: "Configurable role presets and per-staff permission grant/deny overrides.",
    minimumPlan: "professional"
  },
  {
    key: "audit_logs",
    label: "Activity & Compliance Audit Logs",
    description: "Full security and operational activity log with user attribution and compliance export.",
    minimumPlan: "professional"
  },
  {
    key: "multi_business",
    label: "Multi-Business Operations Support",
    description: "Create and switch between multiple distinct businesses under one owner workspace.",
    minimumPlan: "business"
  },
  {
    key: "warehouse_management",
    label: "Warehouse & Multi-Store Replenishment",
    description: "Centralized warehouse stock controls and high-volume multi-store replenishment.",
    minimumPlan: "business"
  },
  {
    key: "wholesale_pricing",
    label: "Wholesale & Tiered Pricing",
    description: "Product wholesale pricing, wholesale customer account tiers, and POS retail/wholesale price switching.",
    minimumPlan: "business"
  },
  {
    key: "custom_branding",
    label: "Custom Invoice/Receipt Templates & Branding",
    description: "Custom receipt templates, domain branding, and tailored white-label business presentation.",
    minimumPlan: "business"
  },
  {
    key: "custom_reports",
    label: "Custom Report Builder & Financial P&L",
    description: "Custom report views, consolidated profit & loss reporting, and dedicated success manager.",
    minimumPlan: "business"
  },
  {
    key: "accounting_hr_assets",
    label: "Accounting, HR/Payroll & Asset Modules",
    description: "Enterprise suite entitlements for double-entry accounting, automated ledger journal sync, HR/payroll, and fixed asset tracking.",
    minimumPlan: "enterprise"
  },
  {
    key: "online_storefront",
    label: "1 Integrated Online Storefront",
    description: "Sync catalog items and stock levels with an online customer storefront.",
    minimumPlan: "enterprise"
  },
  {
    key: "custom_integrations",
    label: "Custom Roles & ERP/Webhook Integrations",
    description: "API integrations, webhooks, custom role policies, and external ERP sync.",
    minimumPlan: "enterprise"
  },
  {
    key: "priority_support",
    label: "24/7 Phone Support, Onboarding & Training",
    description: "Round-the-clock phone support, staff training, and assisted onboarding.",
    minimumPlan: "enterprise"
  },
  {
    key: "crm_manufacturing",
    label: "CRM & Sales Pipeline",
    description: "Specialized CRM pipelines, lead tracking, quotations, and custom sales workflows.",
    minimumPlan: "tailored"
  },
  {
    key: "bom_manufacturing",
    label: "Manufacturing (BOM & Production Runs)",
    description: "Bills of Materials (BOM), recipes, raw material consumption, and production run tracking.",
    minimumPlan: "tailored"
  },
  {
    key: "advanced_security",
    label: "On-Premise / Dedicated Cloud & SLA Guarantees",
    description: "On-premise or dedicated cloud isolation with contractual uptime SLA guarantees.",
    minimumPlan: "tailored"
  }
];
var ALL_FEATURE_KEYS = FEATURE_CATALOG.map((f) => f.key);
function buildFeatureMap(enabled) {
  const set = new Set(enabled);
  return ALL_FEATURE_KEYS.reduce(
    (acc, key) => {
      acc[key] = set.has(key);
      return acc;
    },
    {}
  );
}
var STARTER_FEATURES = ["basic_pos", "basic_reports", "purchasing"];
var PROFESSIONAL_FEATURES = [
  ...STARTER_FEATURES,
  "multi_branch",
  "stock_transfers",
  "advanced_inventory",
  "loyalty_credit",
  "advanced_analytics",
  "advanced_permissions",
  "audit_logs"
];
var BUSINESS_FEATURES = [
  ...PROFESSIONAL_FEATURES,
  "multi_business",
  "warehouse_management",
  "wholesale_pricing",
  "custom_branding",
  "custom_reports"
];
var ENTERPRISE_FEATURES = [
  ...BUSINESS_FEATURES,
  "accounting_hr_assets",
  "online_storefront",
  "custom_integrations",
  "priority_support"
];
var DEFAULT_SAAS_PLANS = [
  {
    planId: "starter",
    name: "Starter",
    tagline: "For single-branch shops & boutiques",
    description: "1 branch, up to 5 users, fast offline-ready POS, purchases, suppliers & expenses, internal transfers (warehouses & rooms), and daily profit reports.",
    currency: "GHS",
    monthlyPriceMinor: 9900,
    // GH₵99.00 / mo
    annualPriceMinor: 1e5,
    // GH₵1,000.00 / yr (~2 months free)
    trialDays: 14,
    gracePeriodDays: 5,
    limits: {
      maxBranches: 1,
      maxTerminals: null,
      maxStaff: 5,
      maxProducts: null
    },
    features: buildFeatureMap(STARTER_FEATURES),
    isCustomPricing: false,
    sortOrder: 1,
    status: "active"
  },
  {
    planId: "professional",
    name: "Professional",
    tagline: "For growing multi-branch shops & teams",
    description: "Up to 3 branches, 15 users, inter-branch stock transfers, cycle counts, loyalty & credit accounts, advanced analytics, roles & activity logs.",
    currency: "GHS",
    monthlyPriceMinor: 15e3,
    // GH₵150.00 / mo
    annualPriceMinor: 15e4,
    // GH₵1,500.00 / yr (~2 months free)
    trialDays: 14,
    gracePeriodDays: 7,
    limits: {
      maxBranches: 3,
      maxTerminals: null,
      maxStaff: 15,
      maxProducts: null
    },
    features: buildFeatureMap(PROFESSIONAL_FEATURES),
    isCustomPricing: false,
    sortOrder: 2,
    status: "active"
  },
  {
    planId: "business",
    name: "Business",
    tagline: "For multi-branch operations & wholesale",
    description: "Up to 5 branches, 25 users, wholesale pricing tiers, multi-business support, warehouse controls, custom branding & custom reports.",
    currency: "GHS",
    monthlyPriceMinor: 25e3,
    // GH₵250.00 / mo
    annualPriceMinor: 25e4,
    // GH₵2,500.00 / yr (~2 months free)
    trialDays: 14,
    gracePeriodDays: 7,
    limits: {
      maxBranches: 5,
      maxTerminals: null,
      maxStaff: 25,
      maxProducts: null
    },
    features: buildFeatureMap(BUSINESS_FEATURES),
    isCustomPricing: false,
    sortOrder: 3,
    status: "active"
  },
  {
    planId: "enterprise",
    name: "Enterprise",
    tagline: "For large businesses & multi-department chains",
    description: "Up to 10 branches, 50 users, Double-Entry Accounting & Auto-Sync, HR & Payroll, Asset Management, 1 Online Storefront, ERP webhooks & 24/7 support.",
    currency: "GHS",
    monthlyPriceMinor: 5e4,
    // GH₵500.00 / mo
    annualPriceMinor: 5e5,
    // GH₵5,000.00 / yr (~2 months free)
    trialDays: 14,
    gracePeriodDays: 14,
    limits: {
      maxBranches: 10,
      maxTerminals: null,
      maxStaff: 50,
      maxProducts: null
    },
    features: buildFeatureMap(ENTERPRISE_FEATURES),
    isCustomPricing: false,
    sortOrder: 4,
    status: "active"
  },
  {
    planId: "tailored",
    name: "Tailored",
    tagline: "Custom enterprise software & dedicated deployment",
    description: "Unlimited branches & users, CRM & Manufacturing modules, custom development, on-premise or dedicated cloud hosting & guaranteed SLA.",
    currency: "GHS",
    monthlyPriceMinor: 0,
    annualPriceMinor: 0,
    trialDays: 14,
    gracePeriodDays: 14,
    limits: {
      maxBranches: null,
      maxTerminals: null,
      maxStaff: null,
      maxProducts: null
    },
    features: buildFeatureMap(ALL_FEATURE_KEYS),
    isCustomPricing: true,
    sortOrder: 5,
    status: "active"
  }
];
var DEFAULT_PLAN_MAP = new Map(
  DEFAULT_SAAS_PLANS.map((p) => [p.planId, p])
);
var LEGACY_PLAN_ID_MAP = {
  solo: "starter",
  growth: "professional",
  business_plus: "business"
};
var RETIRED_LEGACY_PLAN_IDS = new Set(Object.keys(LEGACY_PLAN_ID_MAP));
function normalizePlanId(planId) {
  if (!planId) return "starter";
  return LEGACY_PLAN_ID_MAP[planId] || planId;
}
function isLegacyUnmigratedEnterpriseDoc(plan, allLoaded) {
  return plan.planId === "enterprise" && plan.monthlyPriceMinor === 249900 && plan.isCustomPricing === true && !allLoaded.some((p) => p.planId === "tailored");
}
function normalizePlanBranchCopy(text) {
  return text.replace(/\bsingle-location\b/gi, (m) => m[0] === "S" ? "Single-branch" : "single-branch").replace(/\b1 location\b/gi, "1 branch").replace(/\b(\d+) locations\b/gi, "$1 branches").replace(/\b(U|u)nlimited locations\b/g, "$1nlimited branches");
}
function mergePlansWithDefaults(firestorePlans) {
  const byId = new Map(
    DEFAULT_SAAS_PLANS.map((p) => [p.planId, p])
  );
  for (const plan of firestorePlans) {
    if (!plan?.planId || RETIRED_LEGACY_PLAN_IDS.has(plan.planId)) continue;
    if (isLegacyUnmigratedEnterpriseDoc(plan, firestorePlans)) continue;
    const base = byId.get(plan.planId);
    const merged = base ? {
      ...base,
      ...plan,
      tagline: normalizePlanBranchCopy(plan.tagline || base.tagline),
      description: normalizePlanBranchCopy(plan.description || base.description),
      limits: { ...base.limits, ...plan.limits || {} },
      features: { ...base.features, ...plan.features || {}, purchasing: true }
    } : {
      ...plan,
      tagline: normalizePlanBranchCopy(plan.tagline || ""),
      description: normalizePlanBranchCopy(plan.description || ""),
      features: { ...plan.features || {}, purchasing: true }
    };
    byId.set(plan.planId, merged);
  }
  return Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
}
function getPlanById(planId, plans) {
  const normalized = normalizePlanId(planId);
  if (plans && plans.length > 0 && planId) {
    const exact = plans.find((p) => p.planId === planId && !RETIRED_LEGACY_PLAN_IDS.has(p.planId));
    if (exact) return exact;
    const mapped = plans.find((p) => p.planId === normalized);
    if (mapped) return mapped;
  }
  if (DEFAULT_PLAN_MAP.has(normalized)) {
    return DEFAULT_PLAN_MAP.get(normalized);
  }
  return DEFAULT_SAAS_PLANS[0];
}
function getPlanPriceMinor(plan, billingCycle) {
  return billingCycle === "annual" ? plan.annualPriceMinor : plan.monthlyPriceMinor;
}
function parseIsoTime(value) {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
function resolveSubscriptionLifecycle(subscription, plan, nowMs = Date.now()) {
  if (!subscription) {
    return {
      effectiveStatus: "expired",
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true
    };
  }
  if (subscription.status === "suspended") {
    return {
      effectiveStatus: "suspended",
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: null,
      graceDaysRemaining: null,
      renewalWarning: true
    };
  }
  if (subscription.status === "cancelled") {
    const endMs = parseIsoTime(subscription.currentPeriodEnd);
    if (endMs !== null && nowMs <= endMs) {
      const daysLeft2 = Math.max(0, Math.ceil((endMs - nowMs) / 864e5));
      return {
        effectiveStatus: "active",
        inTrial: false,
        inGracePeriod: false,
        daysRemaining: daysLeft2,
        graceDaysRemaining: null,
        renewalWarning: daysLeft2 <= 7
      };
    }
    return {
      effectiveStatus: "expired",
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true
    };
  }
  if (subscription.status === "trial") {
    const trialEndMs = parseIsoTime(subscription.trialEndsAt) ?? parseIsoTime(subscription.currentPeriodEnd);
    if (trialEndMs !== null && nowMs > trialEndMs) {
      const graceEndMs2 = parseIsoTime(subscription.gracePeriodEndsAt) ?? trialEndMs + Math.max(0, plan.gracePeriodDays) * 864e5;
      if (nowMs <= graceEndMs2) {
        const graceDays = Math.max(0, Math.ceil((graceEndMs2 - nowMs) / 864e5));
        return {
          effectiveStatus: "grace_period",
          inTrial: false,
          inGracePeriod: true,
          daysRemaining: 0,
          graceDaysRemaining: graceDays,
          renewalWarning: true
        };
      }
      return {
        effectiveStatus: "expired",
        inTrial: false,
        inGracePeriod: false,
        daysRemaining: 0,
        graceDaysRemaining: 0,
        renewalWarning: true
      };
    }
    const daysLeft2 = trialEndMs !== null ? Math.max(0, Math.ceil((trialEndMs - nowMs) / 864e5)) : null;
    return {
      effectiveStatus: "trial",
      inTrial: true,
      inGracePeriod: false,
      daysRemaining: daysLeft2,
      graceDaysRemaining: null,
      renewalWarning: daysLeft2 !== null && daysLeft2 <= 3
    };
  }
  const periodEndMs = parseIsoTime(subscription.currentPeriodEnd);
  const graceEndMs = parseIsoTime(subscription.gracePeriodEndsAt) ?? (periodEndMs !== null ? periodEndMs + Math.max(0, plan.gracePeriodDays) * 864e5 : null);
  if (subscription.status === "grace_period" || subscription.status === "past_due") {
    if (graceEndMs !== null && nowMs <= graceEndMs) {
      const graceDays = Math.max(0, Math.ceil((graceEndMs - nowMs) / 864e5));
      return {
        effectiveStatus: "grace_period",
        inTrial: false,
        inGracePeriod: true,
        daysRemaining: 0,
        graceDaysRemaining: graceDays,
        renewalWarning: true
      };
    }
    return {
      effectiveStatus: "expired",
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true
    };
  }
  if (subscription.status === "expired") {
    return {
      effectiveStatus: "expired",
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true
    };
  }
  if (periodEndMs !== null && nowMs > periodEndMs) {
    if (graceEndMs !== null && nowMs <= graceEndMs) {
      const graceDays = Math.max(0, Math.ceil((graceEndMs - nowMs) / 864e5));
      return {
        effectiveStatus: "grace_period",
        inTrial: false,
        inGracePeriod: true,
        daysRemaining: 0,
        graceDaysRemaining: graceDays,
        renewalWarning: true
      };
    }
    return {
      effectiveStatus: "expired",
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true
    };
  }
  const daysLeft = periodEndMs !== null ? Math.max(0, Math.ceil((periodEndMs - nowMs) / 864e5)) : null;
  return {
    effectiveStatus: "active",
    inTrial: false,
    inGracePeriod: false,
    daysRemaining: daysLeft,
    graceDaysRemaining: null,
    renewalWarning: daysLeft !== null && daysLeft <= 7
  };
}
function buildQuotaEvaluation(resource, used, limit, fairUseCap) {
  const effectiveCap = limit ?? fairUseCap ?? null;
  const remaining = effectiveCap === null ? null : Math.max(0, effectiveCap - used);
  const exceeded = effectiveCap !== null && used > effectiveCap;
  const atLimit = effectiveCap !== null && used >= effectiveCap;
  return {
    resource,
    used,
    limit,
    effectiveCap,
    remaining,
    exceeded,
    atLimit
  };
}
function evaluateTenantEntitlements(params) {
  const nowMs = params.nowMs ?? Date.now();
  const tenantId = params.tenant?.tenantId || params.subscription?.tenantId || "";
  const plan = params.plan;
  const usage = {
    tenantId,
    branchCount: Math.max(0, params.usage?.branchCount ?? 0),
    terminalCount: Math.max(0, params.usage?.terminalCount ?? 0),
    staffCount: Math.max(0, params.usage?.staffCount ?? 0),
    productCount: Math.max(0, params.usage?.productCount ?? 0)
  };
  const activeOverrides = (params.overrides || []).filter((ov) => {
    if (ov.status !== "active") return false;
    const expMs = parseIsoTime(ov.expiresAt);
    return expMs === null || expMs > nowMs;
  });
  const lifecycle = resolveSubscriptionLifecycle(params.subscription, plan, nowMs);
  let effectiveStatus = lifecycle.effectiveStatus;
  let blockingReason = null;
  if (params.tenant?.status === "suspended") {
    effectiveStatus = "suspended";
    blockingReason = params.tenant.suspensionReason || "This business tenant has been suspended by the platform administrator.";
  } else if (effectiveStatus === "suspended") {
    blockingReason = "Subscription is suspended. Contact platform support or renew billing.";
  } else if (effectiveStatus === "expired") {
    blockingReason = "Subscription has expired. Renew or upgrade your plan to resume operations.";
  }
  const isOperational = effectiveStatus === "trial" || effectiveStatus === "active" || effectiveStatus === "grace_period";
  const isReadOnly = !isOperational;
  const features = { ...plan.features };
  const limits = {
    ...plan.limits,
    ...params.subscription?.customLimits || {}
  };
  for (const ov of activeOverrides) {
    if (ov.featureKey && typeof ov.enabled === "boolean") {
      features[ov.featureKey] = ov.enabled;
    }
    if (ov.limitOverrides) {
      if (ov.limitOverrides.maxBranches !== void 0) {
        limits.maxBranches = ov.limitOverrides.maxBranches;
      }
      if (ov.limitOverrides.maxTerminals !== void 0) {
        limits.maxTerminals = ov.limitOverrides.maxTerminals;
      }
      if (ov.limitOverrides.maxStaff !== void 0) {
        limits.maxStaff = ov.limitOverrides.maxStaff;
      }
      if (ov.limitOverrides.maxProducts !== void 0) {
        limits.maxProducts = ov.limitOverrides.maxProducts;
      }
      if (ov.limitOverrides.fairUseProductCap !== void 0) {
        limits.fairUseProductCap = ov.limitOverrides.fairUseProductCap;
      }
    }
  }
  if (!isOperational) {
    for (const key of ALL_FEATURE_KEYS) {
      features[key] = false;
    }
  }
  const quotas = {
    branches: buildQuotaEvaluation("branches", usage.branchCount, limits.maxBranches),
    terminals: buildQuotaEvaluation("terminals", usage.terminalCount, limits.maxTerminals),
    staff: buildQuotaEvaluation("staff", usage.staffCount, limits.maxStaff),
    products: buildQuotaEvaluation(
      "products",
      usage.productCount,
      limits.maxProducts,
      limits.fairUseProductCap
    )
  };
  return {
    tenantId,
    plan,
    subscriptionStatus: params.subscription?.status || "expired",
    effectiveStatus,
    billingCycle: params.subscription?.billingCycle || "monthly",
    isOperational,
    isReadOnly,
    inGracePeriod: lifecycle.inGracePeriod,
    inTrial: lifecycle.inTrial,
    daysRemaining: lifecycle.daysRemaining,
    graceDaysRemaining: lifecycle.graceDaysRemaining,
    renewalWarning: lifecycle.renewalWarning,
    features,
    activeOverrides,
    limits,
    usage,
    quotas,
    blockingReason
  };
}
function checkFeatureAccess(entitlements, feature) {
  if (!entitlements.isOperational) {
    return {
      allowed: false,
      reason: entitlements.blockingReason || "Subscription is inactive. Renew your plan to access this feature."
    };
  }
  if (entitlements.features[feature]) {
    return { allowed: true };
  }
  const def = FEATURE_CATALOG.find((f) => f.key === feature);
  const minPlanName = def ? getPlanById(def.minimumPlan).name : "Professional";
  return {
    allowed: false,
    minimumPlan: def?.minimumPlan,
    reason: `${def?.label || feature} requires the ${minPlanName} plan or higher.`
  };
}
function checkQuotaAllowance(entitlements, resource, increment = 1) {
  if (!entitlements.isOperational) {
    return {
      allowed: false,
      used: entitlements.quotas[resource].used,
      cap: entitlements.quotas[resource].effectiveCap,
      reason: entitlements.blockingReason || "Subscription is inactive. Renew your plan before adding new records."
    };
  }
  const q = entitlements.quotas[resource];
  if (q.effectiveCap === null) {
    return { allowed: true, used: q.used, cap: null };
  }
  if (q.used + increment > q.effectiveCap) {
    const labelMap = {
      branches: "branches",
      terminals: "POS terminals",
      staff: "staff accounts",
      products: "products"
    };
    return {
      allowed: false,
      used: q.used,
      cap: q.effectiveCap,
      reason: `Plan limit reached: your ${entitlements.plan.name} plan allows up to ${q.effectiveCap.toLocaleString()} ${labelMap[resource]} (currently ${q.used.toLocaleString()}). Upgrade your subscription to add more.`
    };
  }
  return { allowed: true, used: q.used, cap: q.effectiveCap };
}
function evaluatePlanChangeCompatibility(params) {
  const warnings = [];
  const { targetPlan, usage } = params;
  if (targetPlan.limits.maxBranches !== null && usage.branchCount > targetPlan.limits.maxBranches) {
    warnings.push(
      `You currently have ${usage.branchCount} branches, exceeding ${targetPlan.name}'s limit of ${targetPlan.limits.maxBranches}.`
    );
  }
  if (targetPlan.limits.maxTerminals !== null && usage.terminalCount > targetPlan.limits.maxTerminals) {
    warnings.push(
      `You currently have ${usage.terminalCount} POS terminals, exceeding ${targetPlan.name}'s limit of ${targetPlan.limits.maxTerminals}.`
    );
  }
  if (targetPlan.limits.maxStaff !== null && usage.staffCount > targetPlan.limits.maxStaff) {
    warnings.push(
      `You currently have ${usage.staffCount} staff accounts, exceeding ${targetPlan.name}'s limit of ${targetPlan.limits.maxStaff}.`
    );
  }
  const prodCap = targetPlan.limits.maxProducts ?? targetPlan.limits.fairUseProductCap ?? null;
  if (prodCap !== null && usage.productCount > prodCap) {
    warnings.push(
      `You currently have ${usage.productCount.toLocaleString()} products, exceeding ${targetPlan.name}'s cap of ${prodCap.toLocaleString()}.`
    );
  }
  return {
    compatible: warnings.length === 0,
    warnings
  };
}

// server/services/entitlementServer.ts
function makeServerId(prefix) {
  return `${prefix}_${crypto3.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}
async function verifyTenantMembershipServer(uid, requestedTenantId) {
  if (!adminDb) {
    throw new Error("ADMIN_DB_UNAVAILABLE");
  }
  const deployment = getDeploymentRuntimeConfig();
  if (deployment.deploymentMode === "dedicated" && deployment.dedicatedTenantId && requestedTenantId && requestedTenantId !== deployment.dedicatedTenantId) {
    throw new Error("DEDICATED_TENANT_MISMATCH");
  }
  const userSnap = await adminDb.collection("users").doc(uid).get();
  const userDoc = userSnap.exists ? userSnap.data() : null;
  let resolvedTenantId = requestedTenantId?.trim() || userDoc?.organizationId || "";
  if (deployment.deploymentMode === "dedicated" && deployment.dedicatedTenantId && !resolvedTenantId) {
    resolvedTenantId = deployment.dedicatedTenantId;
  }
  if (!resolvedTenantId) {
    throw new Error("NO_TENANT_MEMBERSHIP");
  }
  const membershipId = `${resolvedTenantId}_${uid}`;
  const membershipSnap = await adminDb.collection("tenantMemberships").doc(membershipId).get();
  const membership = membershipSnap.exists ? membershipSnap.data() : null;
  const hasUserFallback = Boolean(userDoc) && userDoc.organizationId === resolvedTenantId && userDoc.accountStatus === "active";
  const hasMembership = Boolean(membership) && membership.status === "active";
  if (!hasMembership && !hasUserFallback) {
    throw new Error("TENANT_ACCESS_DENIED");
  }
  if (userDoc && userDoc.organizationId === resolvedTenantId && userDoc.accountStatus !== "active") {
    throw new Error("USER_SUSPENDED");
  }
  const roleId = membership?.roleId || userDoc.roleId;
  const branchIds = membership?.branchIds || userDoc?.branchIds || [];
  const defaultBranchId = membership?.defaultBranchId || userDoc?.defaultBranchId || branchIds[0] || "";
  const roleSnap = await adminDb.collection("roles").doc(roleId).get();
  const roleDoc = roleSnap.exists ? roleSnap.data() : null;
  const isOrgSuperAdmin = Boolean(roleDoc?.isActive && roleDoc?.scope === "organization");
  const permissions = new Set(roleDoc?.isActive ? roleDoc.permissions || [] : []);
  if (userDoc && userDoc.organizationId === resolvedTenantId) {
    for (const p of userDoc.grantedPermissions || []) permissions.add(p);
    for (const p of userDoc.deniedPermissions || []) permissions.delete(p);
  }
  return {
    tenantId: resolvedTenantId,
    uid,
    email: membership?.email || userDoc?.email || "",
    fullName: membership?.fullName || userDoc?.fullName || "Staff Member",
    roleId,
    branchIds,
    defaultBranchId,
    isOwner: Boolean(membership?.isOwner),
    isOrgSuperAdmin,
    permissions
  };
}
var plansSeededPromise = null;
var cachedPlans = null;
async function ensureDefaultPlansSeeded() {
  if (!adminDb) return DEFAULT_SAAS_PLANS;
  if (cachedPlans && Date.now() < cachedPlans.expiresAt) {
    return cachedPlans.data;
  }
  const plansCol = adminDb.collection("plans");
  const existingSnap = await plansCol.get();
  if (existingSnap.empty) {
    if (!plansSeededPromise) {
      plansSeededPromise = (async () => {
        const batch = adminDb.batch();
        for (const plan of DEFAULT_SAAS_PLANS) {
          batch.set(plansCol.doc(plan.planId), {
            ...plan,
            updatedAt: FieldValue.serverTimestamp()
          });
        }
        await batch.commit();
      })().finally(() => {
        plansSeededPromise = null;
      });
    }
    await plansSeededPromise;
    return DEFAULT_SAAS_PLANS;
  }
  const loaded = existingSnap.docs.map((d) => d.data());
  const existingIds = new Set(loaded.map((p) => p.planId));
  const needsWrite = DEFAULT_SAAS_PLANS.filter(
    (p) => !existingIds.has(p.planId) || loaded.some(
      (lp) => lp.planId === p.planId && isLegacyUnmigratedEnterpriseDoc(lp, loaded)
    )
  );
  const legacyToArchive = loaded.filter(
    (p) => RETIRED_LEGACY_PLAN_IDS.has(p.planId) && p.status !== "archived"
  );
  if (needsWrite.length > 0 || legacyToArchive.length > 0) {
    const batch = adminDb.batch();
    for (const p of needsWrite) {
      batch.set(plansCol.doc(p.planId), {
        ...p,
        updatedAt: FieldValue.serverTimestamp()
      });
    }
    for (const oldPlan of legacyToArchive) {
      batch.set(
        plansCol.doc(oldPlan.planId),
        {
          status: "archived",
          updatedAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    }
    await batch.commit();
  }
  const merged = mergePlansWithDefaults(loaded);
  cachedPlans = { data: merged, expiresAt: Date.now() + 5 * 6e4 };
  return merged;
}
async function computeLiveTenantUsage(tenantId) {
  if (!adminDb) {
    return { tenantId, branchCount: 0, terminalCount: 0, staffCount: 0, productCount: 0 };
  }
  const [branchesSnap, terminalsSnap, membershipsSnap, usersSnap, productsSnap] = await Promise.all([
    adminDb.collection("branches").where("organizationId", "==", tenantId).where("status", "==", "active").get(),
    adminDb.collection("terminals").where("organizationId", "==", tenantId).where("status", "==", "active").get(),
    adminDb.collection("tenantMemberships").where("tenantId", "==", tenantId).where("status", "==", "active").get(),
    adminDb.collection("users").where("organizationId", "==", tenantId).where("accountStatus", "==", "active").get(),
    adminDb.collection("products").where("organizationId", "==", tenantId).where("status", "==", "active").get()
  ]);
  const activeStaffUids = /* @__PURE__ */ new Set();
  for (const d of membershipsSnap.docs) {
    const m = d.data();
    activeStaffUids.add(m.uid);
  }
  for (const d of usersSnap.docs) {
    const u = d.data();
    activeStaffUids.add(u.uid);
  }
  const usage = {
    tenantId,
    branchCount: branchesSnap.size,
    terminalCount: terminalsSnap.size,
    staffCount: activeStaffUids.size,
    productCount: productsSnap.size
  };
  void adminDb.collection("usageTracking").doc(tenantId).set(
    {
      ...usage,
      updatedAt: FieldValue.serverTimestamp()
    },
    { merge: true }
  ).catch(() => {
  });
  return usage;
}
async function ensureLegacyTenantShadow(tenantId) {
  if (!adminDb) return { tenant: null, subscription: null };
  const tenantSnap = await adminDb.collection("tenants").doc(tenantId).get();
  if (tenantSnap.exists) {
    const tenant2 = tenantSnap.data();
    const subSnap = await adminDb.collection("subscriptions").doc(tenant2.subscriptionId).get();
    return {
      tenant: tenant2,
      subscription: subSnap.exists ? subSnap.data() : null
    };
  }
  const orgSnap = await adminDb.collection("organizations").doc(tenantId).get();
  if (!orgSnap.exists) return { tenant: null, subscription: null };
  const org = orgSnap.data();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const trialEndIso = new Date(Date.now() + 14 * 864e5).toISOString();
  const subscriptionId = makeServerId("sub");
  const tenant = {
    tenantId,
    organizationId: tenantId,
    businessName: org.businessName,
    ownerUid: org.ownerUid,
    ownerEmail: org.email || "",
    contactPhone: org.phone || "",
    country: org.country || "Ghana",
    currency: org.currency || "GHS",
    currencySymbol: org.currencySymbol || "GH\u20B5",
    status: org.status || "active",
    currentPlanId: "professional",
    subscriptionId,
    deploymentMode: getDeploymentRuntimeConfig().deploymentMode
  };
  const subscription = {
    subscriptionId,
    tenantId,
    planId: "professional",
    billingCycle: "monthly",
    status: "trial",
    trialEndsAt: trialEndIso,
    currentPeriodStart: nowIso,
    currentPeriodEnd: trialEndIso,
    paymentProvider: "trial"
  };
  const batch = adminDb.batch();
  batch.set(adminDb.collection("tenants").doc(tenantId), {
    ...tenant,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });
  batch.set(adminDb.collection("subscriptions").doc(subscriptionId), {
    ...subscription,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });
  const ownerSnap = await adminDb.collection("users").doc(org.ownerUid).get();
  if (ownerSnap.exists) {
    const owner = ownerSnap.data();
    const membershipId = `${tenantId}_${owner.uid}`;
    batch.set(adminDb.collection("tenantMemberships").doc(membershipId), {
      membershipId,
      tenantId,
      uid: owner.uid,
      email: owner.email,
      fullName: owner.fullName,
      roleId: owner.roleId,
      branchIds: owner.branchIds || [],
      defaultBranchId: owner.defaultBranchId || "",
      isOwner: true,
      status: "active",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
  }
  await batch.commit();
  return { tenant, subscription };
}
async function getEffectiveEntitlementsForTenant(tenantId) {
  if (!adminDb) {
    throw new Error("ADMIN_DB_UNAVAILABLE");
  }
  const [plans, { tenant, subscription }, overridesSnap, usage] = await Promise.all([
    ensureDefaultPlansSeeded(),
    ensureLegacyTenantShadow(tenantId),
    adminDb.collection("featureOverrides").where("tenantId", "==", tenantId).where("status", "==", "active").get(),
    computeLiveTenantUsage(tenantId)
  ]);
  const plan = getPlanById(subscription?.planId || tenant?.currentPlanId, plans);
  const overrides = overridesSnap.docs.map((d) => d.data());
  if (subscription) {
    const lifecycle = resolveSubscriptionLifecycle(subscription, plan);
    if (lifecycle.effectiveStatus !== subscription.status && (lifecycle.effectiveStatus === "grace_period" || lifecycle.effectiveStatus === "expired")) {
      await adminDb.collection("subscriptions").doc(subscription.subscriptionId).update({
        status: lifecycle.effectiveStatus,
        ...lifecycle.effectiveStatus === "grace_period" && !subscription.gracePeriodEndsAt ? {
          gracePeriodEndsAt: new Date(
            Date.now() + plan.gracePeriodDays * 864e5
          ).toISOString()
        } : {},
        updatedAt: FieldValue.serverTimestamp()
      });
      subscription.status = lifecycle.effectiveStatus;
    }
  }
  return evaluateTenantEntitlements({
    tenant: tenant || {
      tenantId,
      status: "active",
      currentPlanId: plan.planId
    },
    subscription,
    plan,
    overrides,
    usage
  });
}
async function enforceFeatureAccessServer(tenantId, feature) {
  const entitlements = await getEffectiveEntitlementsForTenant(tenantId);
  const check = checkFeatureAccess(entitlements, feature);
  if (!check.allowed) {
    return {
      allowed: false,
      statusCode: entitlements.isOperational ? 403 : 402,
      reason: check.reason,
      entitlements
    };
  }
  return { allowed: true, statusCode: 200, entitlements };
}
async function enforceQuotaServer(tenantId, resource, increment = 1) {
  const entitlements = await getEffectiveEntitlementsForTenant(tenantId);
  const check = checkQuotaAllowance(entitlements, resource, increment);
  if (!check.allowed) {
    return {
      allowed: false,
      statusCode: entitlements.isOperational ? 403 : 402,
      reason: check.reason,
      entitlements
    };
  }
  return { allowed: true, statusCode: 200, entitlements };
}
async function writePlatformAuditLog(params) {
  if (!adminDb) return;
  try {
    const logId = makeServerId("pal");
    const docData = {
      logId,
      actorUid: params.actorUid,
      ...params.actorEmail ? { actorEmail: params.actorEmail } : {},
      ...params.targetTenantId ? { targetTenantId: params.targetTenantId } : {},
      action: params.action.slice(0, 80),
      resourceType: params.resourceType.slice(0, 80),
      resourceId: params.resourceId.slice(0, 128),
      details: params.details.slice(0, 1e3)
    };
    await adminDb.collection("platformAuditLogs").doc(logId).set({
      ...docData,
      createdAt: FieldValue.serverTimestamp()
    });
  } catch (err) {
    if (!isAdminFirestorePermissionError(err)) {
      console.error("Failed to write platform audit log:", err);
    }
  }
}

// server/middleware/requestAuth.ts
import crypto4 from "crypto";
function attachRequestContext(req, res, next) {
  const requestId = req.headers["x-request-id"] || crypto4.randomUUID();
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
}
var RATE_WINDOW_MS = 6e4;
var RATE_MAX_REQUESTS = 360;
var RATE_CLEANUP_THRESHOLD = 1e3;
var rateBuckets = /* @__PURE__ */ new Map();
function apiRateLimiter(req, res, next) {
  const key = req.ip || "unknown";
  const now = Date.now();
  if (rateBuckets.size > RATE_CLEANUP_THRESHOLD) {
    for (const [entryKey, entryBucket] of rateBuckets.entries()) {
      if (now > entryBucket.resetAt) {
        rateBuckets.delete(entryKey);
      }
    }
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    next();
    return;
  }
  if (bucket.count >= RATE_MAX_REQUESTS) {
    res.status(429).json({
      error: "Too many requests. Please slow down and try again shortly.",
      requestId: req.requestId
    });
    return;
  }
  bucket.count += 1;
  next();
}
async function requireFirebaseAuth(req, res, next) {
  if (!resolvedFirebaseProjectId) {
    res.status(503).json({
      error: "Authentication service is not configured.",
      requestId: req.requestId
    });
    return;
  }
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({
      error: "Missing Authorization Bearer token.",
      requestId: req.requestId
    });
    return;
  }
  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({
      error: "Empty authentication token.",
      requestId: req.requestId
    });
    return;
  }
  try {
    const verified = await verifyFirebaseIdToken(token);
    if (!verified.emailVerified && verified.signInProvider !== "password") {
      res.status(403).json({
        error: "Verified email address is required.",
        requestId: req.requestId
      });
      return;
    }
    req.authUser = verified;
    next();
  } catch {
    res.status(401).json({
      error: "Invalid or expired authentication token.",
      requestId: req.requestId
    });
  }
}

// server/middleware/auth.ts
function extractRequestedTenantId(req) {
  const bodyTenant = typeof req.body?.organizationId === "string" ? req.body.organizationId : typeof req.body?.tenantId === "string" ? req.body.tenantId : void 0;
  const queryTenant = typeof req.query?.organizationId === "string" ? req.query.organizationId : typeof req.query?.tenantId === "string" ? req.query.tenantId : void 0;
  const headerTenant = typeof req.headers["x-tenant-id"] === "string" ? req.headers["x-tenant-id"] : void 0;
  return (bodyTenant || queryTenant || headerTenant)?.trim() || void 0;
}
function requireTenantAccess(options) {
  return async (req, res, next) => {
    if (!req.authUser) {
      res.status(401).json({ error: "Authentication required.", requestId: req.requestId });
      return;
    }
    if (isAdminFirestoreUnavailable()) {
      if (options?.allowStarterFallback) {
        next();
        return;
      }
      res.status(503).json({
        error: "Server-side database permissions are not enabled on this deployment yet.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const requestedTenantId = extractRequestedTenantId(req);
    try {
      const membership = await withAdminTimeout(
        verifyTenantMembershipServer(req.authUser.uid, requestedTenantId),
        2500
      );
      if (options?.permission && !membership.isOrgSuperAdmin && !membership.permissions.has(options.permission)) {
        res.status(403).json({
          error: `Permission denied: requires ${options.permission}.`,
          requestId: req.requestId
        });
        return;
      }
      req.tenantContext = membership;
      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg === "DEDICATED_TENANT_MISMATCH") {
        res.status(403).json({
          error: "This dedicated deployment serves a single isolated tenant.",
          requestId: req.requestId
        });
        return;
      }
      if (msg === "TENANT_ACCESS_DENIED" || msg === "NO_TENANT_MEMBERSHIP" || msg === "USER_SUSPENDED") {
        res.status(403).json({
          error: "Cross-tenant access denied: active tenant membership not found.",
          code: msg,
          requestId: req.requestId
        });
        return;
      }
      if (msg === "ADMIN_DB_UNAVAILABLE" || isAdminFirestorePermissionError(err)) {
        if (options?.allowStarterFallback) {
          next();
          return;
        }
        res.status(503).json({
          error: "Server-side database permissions are not enabled on this deployment yet.",
          code: "admin_sdk_iam_required",
          requestId: req.requestId
        });
        return;
      }
      res.status(500).json({
        error: "Unable to verify tenant membership.",
        requestId: req.requestId
      });
    }
  };
}
function requireFeature(featureKey, options) {
  return async (req, res, next) => {
    const tenantId = req.tenantContext?.tenantId;
    if (!tenantId) {
      if (options?.allowStarterFallback) {
        next();
        return;
      }
      res.status(403).json({
        error: "Verified tenant context is required.",
        requestId: req.requestId
      });
      return;
    }
    try {
      const check = await withAdminTimeout(
        enforceFeatureAccessServer(tenantId, featureKey),
        2500
      );
      if (!check.allowed) {
        res.status(check.statusCode).json({
          error: check.reason || `Feature ${featureKey} is not enabled on your plan.`,
          code: "feature_entitlement_blocked",
          featureKey,
          planId: check.entitlements.plan.planId,
          effectiveStatus: check.entitlements.effectiveStatus,
          requestId: req.requestId
        });
        return;
      }
      next();
    } catch (err) {
      if (isAdminFirestorePermissionError(err) && options?.allowStarterFallback) {
        next();
        return;
      }
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to evaluate subscription feature entitlement.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "entitlement_error",
        requestId: req.requestId
      });
    }
  };
}
function requireQuotaAvailable(resourceKey) {
  return async (req, res, next) => {
    const tenantId = req.tenantContext?.tenantId;
    if (!tenantId) {
      res.status(403).json({ error: "Verified tenant context is required.", requestId: req.requestId });
      return;
    }
    try {
      const check = await withAdminTimeout(
        enforceQuotaServer(tenantId, resourceKey, 1),
        2500
      );
      if (!check.allowed) {
        res.status(check.statusCode).json({
          error: check.reason || `Plan quota limit reached for ${resourceKey}.`,
          code: "quota_limit_reached",
          quotaResource: resourceKey,
          planId: check.entitlements.plan.planId,
          requestId: req.requestId
        });
        return;
      }
      next();
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to evaluate subscription quota.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "quota_error",
        requestId: req.requestId
      });
    }
  };
}
async function requirePlatformAdmin(req, res, next) {
  if (!req.authUser) {
    res.status(401).json({ error: "Authentication required.", requestId: req.requestId });
    return;
  }
  if (!req.authUser.emailVerified) {
    res.status(403).json({
      error: "Verified email required for Platform Super Admin operations.",
      requestId: req.requestId
    });
    return;
  }
  if (isConfiguredPlatformAdminEmail(req.authUser.email)) {
    req.platformAdmin = {
      uid: req.authUser.uid,
      email: req.authUser.email || "",
      role: "platform_owner"
    };
    next();
    return;
  }
  if (!adminDb) {
    res.status(403).json({
      error: "Platform Super Admin privileges required.",
      requestId: req.requestId
    });
    return;
  }
  try {
    const snap = await withAdminTimeout(
      adminDb.collection("platformAdmins").doc(req.authUser.uid).get(),
      2500
    );
    if (snap.exists) {
      const admin = snap.data();
      if (admin.isActive) {
        req.platformAdmin = {
          uid: req.authUser.uid,
          email: admin.email || req.authUser.email || "",
          role: admin.role
        };
        next();
        return;
      }
    }
    res.status(403).json({
      error: "Unauthorized: Platform Super Admin access required.",
      requestId: req.requestId
    });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 403).json({
      error: isAdminFirestorePermissionError(err) ? "Platform Super Admin verification requires server database permissions." : "Unauthorized: Platform Super Admin access required.",
      code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "forbidden",
      requestId: req.requestId
    });
  }
}

// server/middleware/gzipCompression.ts
import zlib from "zlib";
var COMPRESSIBLE_CONTENT_TYPE_RE = /^(?:text\/(?!event-stream)|application\/(?:json|javascript|x-javascript|xml|manifest\+json)|image\/svg\+xml)/i;
var MIN_COMPRESS_BYTES = 1024;
function isAcceptingGzip(req) {
  const header = req.headers["accept-encoding"];
  if (!header) return false;
  const value = Array.isArray(header) ? header.join(",") : header;
  return /\bgzip\b/i.test(value);
}
function appendVaryAcceptEncoding(res) {
  const existing = res.getHeader("Vary");
  if (!existing) {
    res.setHeader("Vary", "Accept-Encoding");
    return;
  }
  const value = Array.isArray(existing) ? existing.join(", ") : String(existing);
  if (!/accept-encoding/i.test(value)) {
    res.setHeader("Vary", `${value}, Accept-Encoding`);
  }
}
function shouldCompress(res, bodyLengthHint) {
  if (res.statusCode < 200 || res.statusCode === 204 || res.statusCode === 206 || res.statusCode === 304) {
    return false;
  }
  if (res.getHeader("Content-Encoding")) {
    return false;
  }
  const cacheControl = String(res.getHeader("Cache-Control") ?? "");
  if (/no-transform/i.test(cacheControl)) {
    return false;
  }
  const contentType = String(res.getHeader("Content-Type") ?? "").trim();
  if (!COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) {
    return false;
  }
  const contentLengthHeader = res.getHeader("Content-Length");
  const knownLength = contentLengthHeader !== void 0 && contentLengthHeader !== null ? Number(contentLengthHeader) : bodyLengthHint;
  if (typeof knownLength === "number" && Number.isFinite(knownLength) && knownLength < MIN_COMPRESS_BYTES) {
    return false;
  }
  return true;
}
function gzipCompression(req, res, next) {
  if (req.method === "HEAD" || !isAcceptingGzip(req)) {
    next();
    return;
  }
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const origWriteHead = res.writeHead.bind(res);
  let decided = false;
  let gzipStream = null;
  let ended = false;
  const initCompression = (bodyLengthHint) => {
    if (decided) return gzipStream;
    decided = true;
    if (!shouldCompress(res, bodyLengthHint)) {
      return null;
    }
    appendVaryAcceptEncoding(res);
    res.removeHeader("Content-Length");
    res.setHeader("Content-Encoding", "gzip");
    const stream = zlib.createGzip({ level: 5 });
    stream.on("data", (chunk) => {
      if (!res.destroyed) {
        origWrite(chunk);
      }
    });
    stream.on("end", () => {
      if (!ended && !res.writableEnded) {
        ended = true;
        origEnd();
      }
    });
    stream.on("error", () => {
      if (!res.writableEnded) {
        ended = true;
        origEnd();
      }
    });
    res.on("close", () => {
      if (!stream.destroyed) {
        stream.destroy();
      }
    });
    gzipStream = stream;
    return stream;
  };
  res.writeHead = function patchedWriteHead(statusCode, ...args) {
    let statusMessage;
    let headers;
    if (typeof args[0] === "string") {
      statusMessage = args[0];
      headers = args[1];
    } else if (args[0] && typeof args[0] === "object") {
      headers = args[0];
    }
    if (headers && !Array.isArray(headers)) {
      for (const [key, val] of Object.entries(headers)) {
        if (val !== void 0) {
          res.setHeader(key, val);
        }
      }
    }
    res.statusCode = statusCode;
    if (!decided && shouldCompress(res)) {
      initCompression();
    }
    if (gzipStream) {
      res.removeHeader("Content-Length");
    }
    if (statusMessage !== void 0) {
      return origWriteHead(statusCode, statusMessage);
    }
    return origWriteHead(statusCode);
  };
  res.write = function patchedWrite(chunk, encodingOrCb, cb) {
    if (ended) return false;
    const encoding = typeof encodingOrCb === "string" ? encodingOrCb : void 0;
    const callback = typeof encodingOrCb === "function" ? encodingOrCb : cb;
    const stream = initCompression();
    if (stream) {
      if (typeof chunk === "string") {
        return stream.write(chunk, encoding ?? "utf8", callback);
      }
      return stream.write(chunk, callback);
    }
    if (encoding !== void 0) {
      return origWrite(chunk, encoding, callback);
    }
    return origWrite(chunk, callback);
  };
  res.end = function patchedEnd(chunk, encodingOrCb, cb) {
    if (ended) return res;
    const hasChunk = chunk !== void 0 && chunk !== null && typeof chunk !== "function";
    const encoding = typeof encodingOrCb === "string" ? encodingOrCb : void 0;
    const callback = typeof chunk === "function" ? chunk : typeof encodingOrCb === "function" ? encodingOrCb : cb;
    const hintLength = hasChunk ? Buffer.isBuffer(chunk) ? chunk.length : typeof chunk === "string" ? Buffer.byteLength(chunk, encoding ?? "utf8") : void 0 : 0;
    const stream = initCompression(hintLength);
    if (stream) {
      if (callback) {
        res.once("finish", callback);
      }
      if (hasChunk) {
        if (typeof chunk === "string") {
          stream.end(chunk, encoding ?? "utf8");
        } else {
          stream.end(chunk);
        }
      } else {
        stream.end();
      }
      return res;
    }
    ended = true;
    if (!hasChunk) {
      return origEnd(callback);
    }
    if (encoding !== void 0) {
      return origEnd(chunk, encoding, callback);
    }
    return origEnd(chunk, callback);
  };
  next();
}

// server/routes/api.ts
import crypto11 from "crypto";
import { Router as Router8 } from "express";
import { z as z3 } from "zod";

// src/lib/money.ts
function calculateOrderTotals(items, orderDiscountMinor, defaultTaxRateBps, taxIncludedInPrice = false) {
  let subtotalMinor = 0;
  let lineDiscountsMinor = 0;
  let cogsMinor = 0;
  let taxableBaseMinor = 0;
  for (const item of items) {
    const grossMinor = Math.max(0, Math.round(item.unitPriceMinor * item.quantity));
    const clampedDiscount = Math.min(grossMinor, Math.max(0, Math.round(item.discountMinor)));
    const netAfterLineDiscount = grossMinor - clampedDiscount;
    subtotalMinor += grossMinor;
    lineDiscountsMinor += clampedDiscount;
    cogsMinor += Math.max(0, Math.round(item.costPriceMinor * item.quantity));
    if (item.taxCategory === "standard") {
      taxableBaseMinor += netAfterLineDiscount;
    }
  }
  const afterLineDiscounts = Math.max(0, subtotalMinor - lineDiscountsMinor);
  const safeOrderDiscount = Math.min(afterLineDiscounts, Math.max(0, Math.round(orderDiscountMinor)));
  const discountRatio = afterLineDiscounts > 0 ? (afterLineDiscounts - safeOrderDiscount) / afterLineDiscounts : 1;
  const adjustedTaxableBase = Math.round(taxableBaseMinor * discountRatio);
  const rateBps = Math.max(0, defaultTaxRateBps);
  const taxMinor = rateBps === 0 ? 0 : taxIncludedInPrice ? Math.round(adjustedTaxableBase * rateBps / (1e4 + rateBps)) : Math.round(adjustedTaxableBase * rateBps / 1e4);
  const totalDiscountMinor = lineDiscountsMinor + safeOrderDiscount;
  const totalMinor = taxIncludedInPrice ? Math.max(0, subtotalMinor - totalDiscountMinor) : Math.max(0, subtotalMinor - totalDiscountMinor + taxMinor);
  return {
    subtotalMinor,
    discountMinor: totalDiscountMinor,
    taxMinor,
    totalMinor,
    cogsMinor
  };
}

// server/services/terminalPresenceServer.ts
import { Timestamp } from "firebase-admin/firestore";
var TERMINAL_OFFLINE_THRESHOLD_MS = 14e3;
var TERMINAL_DISCONNECT_GRACE_MS = 6e3;
var TERMINAL_OFFLINE_RETENTION_MS = 4 * 60 * 6e4;
var TERMINAL_QUEUE_RETENTION_MS = 24 * 60 * 6e4;
var COLLECTION_NAME = "terminalHeartbeats";
var memoryRegistry = /* @__PURE__ */ new Map();
function makeDocId(organizationId, tabId) {
  return `${organizationId}__${tabId}`;
}
function pruneAndEvaluateRecord(key, record, nowMs) {
  if (record.status === "disconnecting") {
    const discAge = nowMs - (record.disconnectingAtMs || record.updatedAtMs);
    if (discAge > TERMINAL_DISCONNECT_GRACE_MS) {
      memoryRegistry.delete(key);
      return "delete";
    }
    return "keep";
  }
  const age = nowMs - record.lastSeenMs;
  const maxRetention = record.queuedCount > 0 ? TERMINAL_QUEUE_RETENTION_MS : TERMINAL_OFFLINE_RETENTION_MS;
  if (age > maxRetention) {
    memoryRegistry.delete(key);
    return "delete";
  }
  const isHeartbeatExpired = age > TERMINAL_OFFLINE_THRESHOLD_MS;
  if ((record.status === "offline" || isHeartbeatExpired) && !record.offlineSinceMs) {
    record.offlineSinceMs = record.status === "offline" ? record.lastSeenMs : record.lastSeenMs + TERMINAL_OFFLINE_THRESHOLD_MS;
  }
  return "keep";
}
function toPublicDto(record, nowMs) {
  const heartbeatExpired = nowMs - record.lastSeenMs > TERMINAL_OFFLINE_THRESHOLD_MS;
  const isOnline = record.status === "online" && !record.disconnectingAtMs && !heartbeatExpired;
  const offlineSinceMs = !isOnline ? record.offlineSinceMs || (record.status === "offline" ? record.lastSeenMs : record.lastSeenMs + TERMINAL_OFFLINE_THRESHOLD_MS) : void 0;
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
    offlineSinceIso: offlineSinceMs ? new Date(offlineSinceMs).toISOString() : void 0,
    updatedAtIso: new Date(record.updatedAtMs).toISOString(),
    source: "remote"
  };
}
function persistRecordBestEffort(docId, record) {
  if (!adminDb || isAdminFirestoreUnavailable()) return;
  try {
    const ref = adminDb.collection(COLLECTION_NAME).doc(docId);
    if (record === null) {
      void withAdminTimeout(ref.delete(), 2e3).catch(() => {
      });
      return;
    }
    const cleanPayload = {
      heartbeatId: docId,
      updatedAt: Timestamp.fromMillis(record.updatedAtMs)
    };
    for (const [k, v] of Object.entries(record)) {
      if (v !== void 0) {
        cleanPayload[k] = v;
      }
    }
    void withAdminTimeout(ref.set(cleanPayload, { merge: true }), 2e3).catch(() => {
    });
  } catch {
  }
}
async function recordTerminalHeartbeatServer(input, nowMs = Date.now()) {
  const organizationId = (input.organizationId || "").trim();
  const tabId = (input.tabId || "").trim();
  if (!organizationId || !tabId) {
    return null;
  }
  const docId = makeDocId(organizationId, tabId);
  if (input.status === "signed_out") {
    memoryRegistry.delete(docId);
    persistRecordBestEffort(docId, null);
    return null;
  }
  const existing = memoryRegistry.get(docId);
  if (input.status === "disconnecting") {
    if (!existing) {
      return null;
    }
    const updated = {
      ...existing,
      status: "disconnecting",
      disconnectingAtMs: nowMs,
      updatedAtMs: nowMs,
      queuedCount: Math.max(0, Math.round(input.queuedCount || 0))
    };
    memoryRegistry.set(docId, updated);
    persistRecordBestEffort(docId, updated);
    return toPublicDto(updated, nowMs);
  }
  const isExplicitOffline = input.status === "offline";
  const nextRecord = {
    tabId: input.tabId,
    organizationId: input.organizationId,
    organizationName: input.organizationName?.trim() || existing?.organizationName,
    branchId: input.branchId,
    branchCode: input.branchCode?.trim() || existing?.branchCode,
    branchName: input.branchName?.trim() || existing?.branchName,
    userId: input.userId,
    userName: input.userName?.trim() || existing?.userName || "Cashier",
    roleName: input.roleName?.trim() || existing?.roleName,
    cashSessionId: input.cashSessionId?.trim() || existing?.cashSessionId,
    terminalName: input.terminalName?.trim() || existing?.terminalName || "POS Terminal",
    route: input.route?.trim() || existing?.route,
    status: isExplicitOffline ? "offline" : "online",
    queuedCount: Math.max(0, Math.round(input.queuedCount || 0)),
    lastSeenMs: isExplicitOffline ? existing?.lastSeenMs || nowMs : nowMs,
    disconnectingAtMs: void 0,
    offlineSinceMs: isExplicitOffline ? existing?.offlineSinceMs || nowMs : void 0,
    updatedAtMs: nowMs
  };
  memoryRegistry.set(docId, nextRecord);
  persistRecordBestEffort(docId, nextRecord);
  return toPublicDto(nextRecord, nowMs);
}
async function listTerminalStatusesServer(options, nowMs = Date.now()) {
  const includeAllOrgs = Boolean(options.includeAllOrgs);
  const targetOrgId = (options.organizationId || "").trim();
  if (!includeAllOrgs && !targetOrgId) {
    return [];
  }
  if (adminDb && !isAdminFirestoreUnavailable()) {
    try {
      const q = includeAllOrgs ? adminDb.collection(COLLECTION_NAME) : adminDb.collection(COLLECTION_NAME).where("organizationId", "==", targetOrgId);
      const snap = await withAdminTimeout(q.get(), 1800);
      for (const docSnap of snap.docs) {
        const remote = docSnap.data();
        if (!remote || !remote.organizationId || !remote.tabId) continue;
        if (!includeAllOrgs && remote.organizationId !== targetOrgId) continue;
        const local = memoryRegistry.get(docSnap.id);
        if (!local || (remote.updatedAtMs || 0) > (local.updatedAtMs || 0)) {
          memoryRegistry.set(docSnap.id, remote);
        }
      }
    } catch {
    }
  }
  const results = [];
  for (const [key, record] of memoryRegistry.entries()) {
    const verdict = pruneAndEvaluateRecord(key, record, nowMs);
    if (verdict === "delete") {
      persistRecordBestEffort(key, null);
      continue;
    }
    if (!includeAllOrgs && record.organizationId !== targetOrgId) {
      continue;
    }
    if (record.status === "disconnecting") {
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

// server/validation/schemas.ts
import { z } from "zod";
var ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
function isHttpOrHttpsUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
var FeatureKeySchema = z.enum([
  "basic_pos",
  "basic_reports",
  "multi_branch",
  "stock_transfers",
  "advanced_inventory",
  "purchasing",
  "loyalty_credit",
  "advanced_analytics",
  "advanced_permissions",
  "audit_logs",
  "multi_business",
  "warehouse_management",
  "wholesale_pricing",
  "custom_branding",
  "custom_reports",
  "accounting_hr_assets",
  "online_storefront",
  "custom_integrations",
  "priority_support",
  "crm_manufacturing",
  "bom_manufacturing",
  "advanced_security"
]);
var QuotaResourceSchema = z.enum(["branches", "terminals", "staff", "products"]);
var BillingCycleSchema = z.enum(["monthly", "annual"]);
var PlanIdSchema = z.string().min(2).max(64).regex(ID_REGEX);
var CheckoutVerifySchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  branchId: z.string().min(2).max(128).regex(ID_REGEX),
  locationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  locationName: z.string().trim().max(160).optional(),
  terminalId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  defaultTaxRateBps: z.number().int().min(0).max(5e3),
  taxIncludedInPrice: z.boolean().optional(),
  orderDiscountMinor: z.number().int().min(0),
  loyaltyDiscountMinor: z.number().int().min(0).optional().default(0),
  storeCreditUsedMinor: z.number().int().min(0).optional().default(0),
  allowCreditSale: z.boolean().optional().default(false),
  items: z.array(
    z.object({
      productId: z.string().min(2).max(128),
      quantity: z.number().positive().max(1e5),
      unitPriceMinor: z.number().int().min(0),
      costPriceMinor: z.number().int().min(0),
      discountMinor: z.number().int().min(0),
      taxCategory: z.enum(["standard", "exempt", "zero"])
    })
  ).min(1).max(200),
  payments: z.array(
    z.object({
      method: z.enum(["cash", "mobile_money", "card", "bank_transfer", "store_credit"]),
      amountMinor: z.number().int().min(0),
      reference: z.string().max(120).optional()
    })
  ).min(0).max(6)
});
var CsvExportSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  filename: z.string().min(1).max(80).regex(ID_REGEX),
  headers: z.array(z.string().max(120)).min(1).max(40),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(40)).max(5e3)
});
var InvitationEmailSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  invitationId: z.string().min(2).max(128),
  recipientEmail: z.string().email().max(160),
  recipientName: z.string().min(2).max(160),
  organizationName: z.string().min(1).max(160),
  roleName: z.string().min(1).max(100),
  branchSummary: z.string().min(1).max(300),
  inviteUrl: z.string().url().max(500).refine(isHttpOrHttpsUrl, "Invite URL must use http:// or https://.")
});
var TenantRegisterSchema = z.object({
  businessName: z.string().trim().min(2).max(160),
  registrationNumber: z.string().trim().max(80).optional(),
  email: z.string().trim().email().max(160).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  country: z.string().trim().min(2).max(80).default("Ghana"),
  currency: z.string().trim().min(3).max(8).default("GHS"),
  currencySymbol: z.string().trim().min(1).max(8).default("GH\u20B5"),
  timezone: z.string().trim().min(2).max(80).default("Africa/Accra"),
  defaultTaxRateBps: z.number().int().min(0).max(5e3).default(1500),
  taxLabel: z.string().trim().max(40).optional(),
  branchName: z.string().trim().min(2).max(160),
  branchCity: z.string().trim().max(100).optional(),
  branchRegion: z.string().trim().max(100).optional(),
  branchAddress: z.string().trim().max(300).optional(),
  branchPhone: z.string().trim().max(40).optional(),
  planId: z.enum(["starter", "professional", "business", "enterprise", "solo", "growth"]).default("starter"),
  billingCycle: z.enum(["monthly", "annual"]).default("monthly"),
  seedStarterCategories: z.boolean().default(true)
});
var EntitlementCheckSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  featureKey: FeatureKeySchema.optional(),
  quotaResource: QuotaResourceSchema.optional(),
  increment: z.number().int().min(1).max(1e3).default(1)
});
var TerminalCreateSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  branchId: z.string().min(2).max(128).regex(ID_REGEX),
  terminalCode: z.string().trim().min(2).max(40).optional(),
  name: z.string().trim().min(2).max(120),
  deviceLabel: z.string().trim().max(120).optional(),
  defaultLocationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  defaultLocationName: z.string().trim().max(160).optional()
});
var TerminalUpdateSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  name: z.string().trim().min(2).max(120).optional(),
  deviceLabel: z.string().trim().max(120).optional(),
  defaultLocationId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  defaultLocationName: z.string().trim().max(160).optional(),
  status: z.enum(["active", "suspended"]).optional()
});
var PaystackCheckoutSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  planId: PlanIdSchema,
  billingCycle: BillingCycleSchema,
  channel: z.enum(["card", "mobile_money", "bank_transfer"]).default("mobile_money"),
  mobileMoneyNetwork: z.enum(["mtn", "telecel", "airteltigo", "unknown"]).optional(),
  callbackUrl: z.string().url().max(500).refine(isHttpOrHttpsUrl, "Callback URL must use http:// or https://.").optional()
});
var PaystackVerifySchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  reference: z.string().trim().min(4).max(128)
});
var PlanChangeSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  targetPlanId: PlanIdSchema,
  targetBillingCycle: BillingCycleSchema,
  immediate: z.boolean().default(false)
});
var SupportTicketCreateSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  subject: z.string().trim().min(2).max(160),
  category: z.enum(["billing", "technical", "entitlements", "onboarding", "other"]),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  message: z.string().trim().min(2).max(2e3)
});
var AdminTenantCreateSchema = z.object({
  businessName: z.string().trim().min(2).max(160),
  ownerEmail: z.string().trim().email().max(160),
  ownerName: z.string().trim().min(2).max(160).optional(),
  ownerUid: z.string().trim().min(2).max(128).regex(ID_REGEX).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  country: z.string().trim().min(2).max(80).default("Ghana"),
  currency: z.string().trim().min(3).max(8).default("GHS"),
  currencySymbol: z.string().trim().min(1).max(8).default("GH\u20B5"),
  planId: PlanIdSchema.default("starter"),
  billingCycle: BillingCycleSchema.default("monthly"),
  status: z.enum(["trial", "active"]).default("trial"),
  deploymentMode: z.enum(["shared", "dedicated"]).default("shared")
});
var AdminTenantStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
  reason: z.string().trim().max(300).optional()
});
var AdminAssignPlanSchema = z.object({
  planId: PlanIdSchema,
  billingCycle: BillingCycleSchema,
  status: z.enum(["trial", "active", "grace_period", "past_due", "expired", "suspended", "cancelled"]),
  periodDays: z.number().int().min(1).max(1095).optional(),
  customLimits: z.object({
    maxBranches: z.number().int().min(1).nullable().optional(),
    maxTerminals: z.number().int().min(1).nullable().optional(),
    maxStaff: z.number().int().min(1).nullable().optional(),
    maxProducts: z.number().int().min(1).nullable().optional(),
    fairUseProductCap: z.number().int().min(1).optional()
  }).optional()
});
var AdminPlanUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  tagline: z.string().trim().max(160).optional(),
  description: z.string().trim().max(500).optional(),
  monthlyPriceMinor: z.number().int().min(0).optional(),
  annualPriceMinor: z.number().int().min(0).optional(),
  trialDays: z.number().int().min(0).max(90).optional(),
  gracePeriodDays: z.number().int().min(0).max(60).optional(),
  isCustomPricing: z.boolean().optional(),
  status: z.enum(["active", "archived"]).optional(),
  limits: z.object({
    maxBranches: z.number().int().min(1).nullable(),
    maxTerminals: z.number().int().min(1).nullable(),
    maxStaff: z.number().int().min(1).nullable(),
    maxProducts: z.number().int().min(1).nullable(),
    fairUseProductCap: z.number().int().min(1).optional()
  }).optional(),
  features: z.record(FeatureKeySchema, z.boolean()).optional()
});
var AdminOverrideCreateSchema = z.object({
  tenantId: z.string().min(2).max(128).regex(ID_REGEX),
  featureKey: FeatureKeySchema.optional(),
  enabled: z.boolean().optional(),
  limitOverrides: z.object({
    maxBranches: z.number().int().min(1).nullable().optional(),
    maxTerminals: z.number().int().min(1).nullable().optional(),
    maxStaff: z.number().int().min(1).nullable().optional(),
    maxProducts: z.number().int().min(1).nullable().optional(),
    fairUseProductCap: z.number().int().min(1).optional()
  }).optional(),
  reason: z.string().trim().min(2).max(300),
  durationDays: z.number().int().min(1).max(36500).default(14),
  permanent: z.boolean().optional()
});
var AdminTicketUpdateSchema = z.object({
  status: z.enum(["open", "in_progress", "resolved", "closed"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  adminNotes: z.string().trim().max(2e3).optional()
});
var AdminTenantUpdateSchema = z.object({
  businessName: z.string().trim().min(2).max(160).optional(),
  ownerEmail: z.string().trim().email().max(160).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  country: z.string().trim().min(2).max(80).optional(),
  currency: z.string().trim().min(3).max(8).optional(),
  currencySymbol: z.string().trim().min(1).max(8).optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  defaultTaxRateBps: z.number().int().min(0).max(5e3).optional(),
  taxLabel: z.string().trim().max(40).optional(),
  registrationNumber: z.string().trim().max(80).optional(),
  address: z.string().trim().max(300).optional(),
  allowNegativeInventory: z.boolean().optional(),
  status: z.enum(["active", "suspended"]).optional(),
  suspensionReason: z.string().trim().max(300).optional(),
  deploymentMode: z.enum(["shared", "dedicated"]).optional(),
  customDomain: z.string().trim().max(160).optional(),
  branding: z.object({
    primaryColor: z.string().trim().max(32).optional(),
    logoUrl: z.string().trim().max(65536).optional(),
    receiptTagline: z.string().trim().max(200).optional()
  }).optional()
});
var AdminTenantCleanSchema = z.object({
  scope: z.enum(["operational", "all_data"]),
  confirmText: z.string().trim().min(1).max(160).optional()
});
var AdminDatabaseCleanSchema = z.object({
  mode: z.enum(["orphans_and_stale", "operational_all_tenants", "full_wipe"]),
  preserveTenantId: z.string().min(2).max(128).regex(ID_REGEX).optional(),
  confirmPhrase: z.string().trim().min(1).max(80).optional()
});
var WhatsAppDispatchSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  recipientPhone: z.string().trim().min(7).max(30),
  message: z.string().trim().min(1).max(3e3),
  sendMode: z.enum(["wa_me", "cloud_api"]).optional(),
  phoneNumberId: z.string().trim().regex(/^\d{6,32}$/, "Phone Number ID must contain digits only.").optional()
});
var WebhookTestSchema = z.object({
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  targetUrl: z.string().trim().url().max(500).refine(isHttpOrHttpsUrl, "Webhook URL must use http:// or https://."),
  event: z.string().trim().min(2).max(80).default("sale.completed"),
  payload: z.record(z.string(), z.unknown()).optional()
});
var PublicStorefrontOrderSchema = z.object({
  customerName: z.string().trim().min(2).max(120),
  customerPhone: z.string().trim().min(7).max(32),
  customerEmail: z.string().trim().email().max(160).optional().or(z.literal("")),
  fulfillmentType: z.enum(["pickup", "delivery"]),
  deliveryAddress: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(500).optional(),
  items: z.array(
    z.object({
      productId: z.string().min(1).max(128),
      quantity: z.number().int().min(1).max(500)
    })
  ).min(1).max(50)
});
var TerminalHeartbeatSchema = z.object({
  tabId: z.string().trim().min(4).max(128).regex(/^[a-zA-Z0-9_.\-]+$/),
  organizationId: z.string().min(2).max(128).regex(ID_REGEX),
  organizationName: z.string().trim().max(160).optional(),
  branchId: z.string().trim().min(1).max(128).regex(ID_REGEX),
  branchCode: z.string().trim().max(32).optional(),
  branchName: z.string().trim().max(160).optional(),
  userName: z.string().trim().max(160).optional(),
  roleName: z.string().trim().max(120).optional(),
  cashSessionId: z.string().trim().max(128).regex(ID_REGEX).optional(),
  terminalName: z.string().trim().max(120).optional(),
  route: z.string().trim().max(160).optional(),
  status: z.enum(["online", "offline", "disconnecting", "signed_out"]),
  queuedCount: z.number().int().min(0).max(1e4).default(0)
});
var DEVICE_ID_REGEX = /^[a-zA-Z0-9_.\-]{8,128}$/;
var GoogleOtpStatusSchema = z.object({
  deviceId: z.string().trim().regex(DEVICE_ID_REGEX, "Invalid device identifier."),
  trustProof: z.string().trim().max(1024).optional(),
  accountKind: z.enum(["owner_admin", "signup", "staff"]).optional()
});
var GoogleOtpSendSchema = z.object({
  deviceId: z.string().trim().regex(DEVICE_ID_REGEX, "Invalid device identifier."),
  purpose: z.enum(["signin", "signup"]).default("signin")
});
var GoogleOtpVerifySchema = z.object({
  deviceId: z.string().trim().regex(DEVICE_ID_REGEX, "Invalid device identifier."),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit verification code."),
  challengeToken: z.string().trim().max(1024).optional(),
  trustDevice: z.boolean().optional().default(true)
});
var PasswordResetOtpSendSchema = z.object({
  email: z.string().trim().email().max(160)
});
var PasswordResetOtpConfirmSchema = z.object({
  email: z.string().trim().email().max(160),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit verification code."),
  newPassword: z.string().min(8, "Password must be at least 8 characters.").max(128),
  challengeToken: z.string().trim().max(1024).optional()
});

// server/lib/mailer.ts
import crypto5 from "crypto";
import nodemailer from "nodemailer";
var cachedTransportKey = "";
var cachedTransporter = null;
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function getSmtpConfig() {
  const user = process.env.SMTP_USER?.trim() || "";
  const rawPass = process.env.SMTP_PASS?.trim() || "";
  if (!user || !rawPass) {
    return null;
  }
  const host = process.env.SMTP_HOST?.trim() || "smtp.gmail.com";
  const portRaw = Number(process.env.SMTP_PORT?.trim() || "465");
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 465;
  const secure = process.env.SMTP_SECURE !== void 0 ? process.env.SMTP_SECURE.trim().toLowerCase() === "true" : port === 465;
  const pass = rawPass.replace(/\s+/g, "");
  const fromAddress = process.env.EMAIL_FROM?.trim() || user;
  return {
    host,
    port,
    secure,
    user,
    pass,
    fromAddress
  };
}
function isSmtpConfigured() {
  return getSmtpConfig() !== null;
}
function isResendConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}
function isEmailProviderConfigured() {
  return isSmtpConfigured() || isResendConfigured();
}
function getOrCreateSmtpTransporter(cfg) {
  const passFingerprint = crypto5.createHash("sha256").update(cfg.pass).digest("hex").slice(0, 12);
  const key = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${passFingerprint}`;
  if (cachedTransporter && cachedTransportKey === key) {
    return cachedTransporter;
  }
  cachedTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    pool: true,
    maxConnections: 3,
    maxMessages: 50,
    auth: {
      user: cfg.user,
      pass: cfg.pass
    },
    connectionTimeout: 8e3,
    greetingTimeout: 8e3,
    socketTimeout: 12e3
  });
  cachedTransportKey = key;
  return cachedTransporter;
}
async function sendEmail(input) {
  const smtp = getSmtpConfig();
  if (smtp) {
    try {
      const transporter = getOrCreateSmtpTransporter(smtp);
      const displayName = (input.fromName || "SkymaxPOS").replace(/["\r\n<>]/g, "").trim();
      const fromHeader = displayName ? `"${displayName}" <${smtp.user}>` : smtp.user;
      const entityRefId = crypto5.randomUUID();
      await transporter.sendMail({
        from: fromHeader,
        replyTo: smtp.user,
        to: input.to,
        envelope: {
          from: smtp.user,
          to: input.to
        },
        subject: input.subject,
        text: input.text,
        html: input.html,
        headers: {
          "Auto-Submitted": "auto-generated",
          "X-Auto-Response-Suppress": "OOF, AutoReply",
          "X-Entity-Ref-ID": entityRefId
        }
      });
      return { emailed: true, provider: "smtp" };
    } catch (err) {
      return {
        emailed: false,
        reason: err instanceof Error ? err.message : "SMTP delivery failed."
      };
    }
  }
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (!resendApiKey) {
    return { emailed: false, reason: "email_provider_not_configured" };
  }
  try {
    const emailFrom = process.env.EMAIL_FROM?.trim() || `${input.fromName || "SkymaxPOS"} <onboarding@resend.dev>`;
    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: emailFrom,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
        headers: {
          "Auto-Submitted": "auto-generated",
          "X-Auto-Response-Suppress": "OOF, AutoReply",
          "X-Entity-Ref-ID": crypto5.randomUUID()
        }
      })
    });
    if (!resendRes.ok) {
      const errText = await resendRes.text().catch(() => resendRes.statusText);
      return {
        emailed: false,
        reason: `Email provider rejected request (${resendRes.status}): ${errText.slice(0, 180)}`
      };
    }
    return { emailed: true, provider: "resend" };
  } catch (err) {
    return {
      emailed: false,
      reason: err instanceof Error ? err.message : "Unable to reach email provider."
    };
  }
}
var SKYMAX_EMAIL_LOGO_URL = "https://i.imgur.com/qp4tkqX.png";
function buildEmailLogoHeaderHtml(brandLabel, labelColor) {
  const safeBrand = escapeHtml(brandLabel);
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0;">
                <tr>
                  <td valign="middle" style="padding-right:10px;">
                    <img src="${SKYMAX_EMAIL_LOGO_URL}" alt="${safeBrand}" height="38" style="display:block;border:0;outline:none;text-decoration:none;height:38px;width:auto;max-width:110px;border-radius:8px;" />
                  </td>
                  <td valign="middle">
                    <p style="margin:0;font-size:13px;font-weight:700;letter-spacing:0.06em;color:${labelColor};text-transform:uppercase;line-height:1.2;">
                      ${safeBrand}
                    </p>
                  </td>
                </tr>
              </table>`;
}
function buildStyledSecurityEmailHtml(params) {
  const safeCode = escapeHtml(params.code);
  const safeRecipient = escapeHtml(params.recipientEmail);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(params.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#eef2f7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:${params.headerBg};padding:20px 26px;">
              ${buildEmailLogoHeaderHtml(params.brandLabel, "#e0f2fe")}
              <h1 style="margin:10px 0 0;font-size:20px;font-weight:700;color:#ffffff;line-height:1.3;">
                ${escapeHtml(params.title)}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 26px 20px;background-color:#ffffff;">
              <p style="margin:0 0 12px;font-size:14px;color:#0f172a;font-weight:600;">Hello,</p>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
                ${params.introText}
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;">
                <tr>
                  <td align="center" style="background-color:${params.codeBg};border:1px solid ${params.codeBorder};border-radius:10px;padding:16px 14px;">
                    <p style="margin:0 0 4px;font-size:11px;font-weight:600;color:#475569;text-transform:uppercase;letter-spacing:0.08em;">
                      One-Time Verification Code
                    </p>
                    <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:7px;color:${params.codeColor};line-height:1.25;">
                      ${safeCode}
                    </p>
                    <p style="margin:6px 0 0;font-size:12px;color:#475569;">
                      Valid for ${params.expiresInMinutes} minute${params.expiresInMinutes === 1 ? "" : "s"}
                    </p>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 14px;font-size:13px;line-height:1.6;color:#334155;">
                ${escapeHtml(params.retentionNote)}
              </p>
              <p style="margin:0;padding:12px 14px;background-color:#f8fafc;border-left:3px solid ${params.codeBorder};border-radius:4px;font-size:12px;line-height:1.55;color:#475569;">
                ${escapeHtml(params.warningText)}
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 26px;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                This email was sent to ${safeRecipient} for your SkymaxPOS account. If you need help, you can reply directly to this message.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
function buildGoogleOtpEmail(params) {
  const actionLabel = params.purpose === "signup" ? params.provider === "email" ? "owner account registration" : "account setup" : params.provider === "email" ? "admin/owner sign-in" : "sign-in";
  const subject = `${params.code} is your SkymaxPOS verification code`;
  const html = buildStyledSecurityEmailHtml({
    brandLabel: "SkymaxPOS",
    title: "Verification Code",
    recipientEmail: params.recipientEmail,
    introText: `Use the code below to complete your ${escapeHtml(actionLabel)} for ${escapeHtml(params.recipientEmail)}.`,
    code: params.code,
    expiresInMinutes: params.expiresInMinutes,
    retentionNote: "Once verified, this browser will be remembered as trusted for 3 days.",
    headerBg: "#1d4ed8",
    codeBg: "#eff6ff",
    codeBorder: "#3b82f6",
    codeColor: "#0f172a",
    warningText: "For your account safety, please do not share this code with anyone. If you did not request it, you can ignore this email and no changes will be made."
  });
  const text = [
    "SkymaxPOS Verification Code",
    "",
    "Hello,",
    `Use the code below to complete your ${actionLabel} for ${params.recipientEmail}:`,
    "",
    params.code,
    "",
    `This code is valid for ${params.expiresInMinutes} minutes. Once verified, this browser will be remembered as trusted for 3 days.`,
    "",
    "For your account safety, please do not share this code with anyone. If you did not request it, you can ignore this email and no changes will be made.",
    "",
    "If you need help, you can reply directly to this message."
  ].join("\n");
  return { subject, html, text };
}
var buildLoginOtpEmail = buildGoogleOtpEmail;
function buildPasswordResetOtpEmail(params) {
  const subject = `${params.code} is your SkymaxPOS password reset code`;
  const html = buildStyledSecurityEmailHtml({
    brandLabel: "SkymaxPOS",
    title: "Password Reset Code",
    recipientEmail: params.recipientEmail,
    introText: `We received a request to reset the password for ${escapeHtml(params.recipientEmail)}. Enter the code below on the reset screen to continue.`,
    code: params.code,
    expiresInMinutes: params.expiresInMinutes,
    retentionNote: "Enter this 6-digit code along with your new password to sign back in.",
    headerBg: "#0f766e",
    codeBg: "#f0fdfa",
    codeBorder: "#14b8a6",
    codeColor: "#0f172a",
    warningText: "If you did not request a password reset, you can safely ignore this email and your current password will remain unchanged."
  });
  const text = [
    "SkymaxPOS Password Reset Code",
    "",
    "Hello,",
    `We received a request to reset the password for ${params.recipientEmail}. Enter the code below on the reset screen to continue:`,
    "",
    params.code,
    "",
    `This code is valid for ${params.expiresInMinutes} minutes. Enter this 6-digit code along with your new password to sign back in.`,
    "",
    "If you did not request a password reset, you can safely ignore this email and your current password will remain unchanged.",
    "",
    "If you need help, you can reply directly to this message."
  ].join("\n");
  return { subject, html, text };
}
function buildStaffInvitationEmail(params) {
  const safeOrg = escapeHtml(params.organizationName);
  const safeName = escapeHtml(params.recipientName);
  const safeRole = escapeHtml(params.roleName);
  const safeBranches = escapeHtml(params.branchSummary);
  const safeRecipient = escapeHtml(params.recipientEmail);
  const safeUrl = escapeHtml(params.inviteUrl);
  const subject = `Staff Invitation: Join ${params.organizationName} on SkymaxPOS`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#eef2f7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:540px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:#0f172a;padding:20px 26px;">
              ${buildEmailLogoHeaderHtml("SkymaxPOS", "#38bdf8")}
              <h1 style="margin:10px 0 0;font-size:20px;font-weight:700;color:#ffffff;line-height:1.3;">
                You're invited to ${safeOrg}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 26px 20px;background-color:#ffffff;">
              <p style="margin:0 0 12px;font-size:14px;color:#0f172a;font-weight:600;">Hello ${safeName},</p>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
                An administrator has invited you to join <strong>${safeOrg}</strong> on SkymaxPOS.
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px;">
                <tr>
                  <td style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;">
                    <p style="margin:0 0 6px;font-size:13px;color:#0f172a;line-height:1.5;">
                      <strong>Role:</strong> ${safeRole}
                    </p>
                    <p style="margin:0;font-size:13px;color:#0f172a;line-height:1.5;">
                      <strong>Branch Access:</strong> ${safeBranches}
                    </p>
                  </td>
                </tr>
              </table>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px;">
                <tr>
                  <td align="center" style="border-radius:8px;background-color:#059669;">
                    <a href="${safeUrl}" style="background-color:#059669;color:#ffffff;padding:12px 22px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600;display:inline-block;">
                      Accept Staff Invitation
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0;font-size:13px;line-height:1.55;color:#475569;">
                Sign in using your verified email address (<strong>${safeRecipient}</strong>) to activate your account.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 26px;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                This invitation was sent to ${safeRecipient} via SkymaxPOS. If you were not expecting it, you can safely ignore this email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  const text = [
    `You're invited to ${params.organizationName} on SkymaxPOS`,
    "",
    `Hello ${params.recipientName},`,
    `An administrator has invited you to join ${params.organizationName} on SkymaxPOS.`,
    `Role: ${params.roleName}`,
    `Branch Access: ${params.branchSummary}`,
    `Accept Staff Invitation: ${params.inviteUrl}`,
    "",
    `Sign in using your verified email address (${params.recipientEmail}) to activate your account.`
  ].join("\n");
  return { subject, html, text };
}
function buildAlertDigestEmail(params) {
  const safeSubject = escapeHtml(params.subject);
  const safeBody = escapeHtml(params.bodyText);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${safeSubject}</title>
</head>
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#eef2f7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:620px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:#0f172a;padding:20px 26px;">
              ${buildEmailLogoHeaderHtml("SkymaxPOS", "#38bdf8")}
              <h1 style="margin:10px 0 0;font-size:18px;font-weight:700;color:#ffffff;line-height:1.3;">
                ${safeSubject}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 26px;background-color:#ffffff;">
              <pre style="white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:13px;line-height:1.55;background:#f8fafc;padding:16px;border-radius:8px;border:1px solid #e2e8f0;margin:0;color:#0f172a;">${safeBody}</pre>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 26px;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                Automated daily digest sent by SkymaxPOS.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  return { subject: params.subject, html, text: params.bodyText };
}

// server/routes/billingApi.ts
import { Router } from "express";
import { FieldValue as FieldValue2 } from "firebase-admin/firestore";

// server/lib/paystack.ts
import crypto6 from "crypto";
function getPaystackSecretKey() {
  return process.env.PAYSTACK_SECRET_KEY?.trim() || "";
}
function getPaystackWebhookSecret() {
  return process.env.PAYSTACK_WEBHOOK_SECRET?.trim() || getPaystackSecretKey();
}
function isPaystackConfigured() {
  return Boolean(getPaystackSecretKey());
}
function verifyPaystackWebhookSignature(rawBody, signatureHeader, secret = getPaystackWebhookSecret()) {
  if (!secret || !signatureHeader) return false;
  const computedHex = crypto6.createHmac("sha512", secret).update(rawBody).digest("hex");
  const expectedBuf = Buffer.from(computedHex, "utf8");
  const providedBuf = Buffer.from(signatureHeader.trim().toLowerCase(), "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto6.timingSafeEqual(expectedBuf, providedBuf);
}
function mapCheckoutChannelToPaystack(channel) {
  if (channel === "mobile_money") return ["mobile_money"];
  if (channel === "bank_transfer") return ["bank", "bank_transfer"];
  return ["card"];
}
async function initializePaystackTransaction(params) {
  const secretKey = getPaystackSecretKey();
  if (!secretKey) {
    throw new Error("PAYSTACK_NOT_CONFIGURED");
  }
  const res = await fetch("https://api.paystack.co/transaction/initialize", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      email: params.email,
      amount: params.amountMinor,
      currency: params.currency,
      reference: params.reference,
      channels: params.channels,
      ...params.callbackUrl ? { callback_url: params.callbackUrl } : {},
      metadata: params.metadata
    })
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload.status || !payload.data) {
    throw new Error(payload.message || `Paystack initialization failed (${res.status}).`);
  }
  let parsedAuthUrl;
  try {
    parsedAuthUrl = new URL(payload.data.authorization_url);
  } catch {
    throw new Error("Paystack returned an invalid authorization URL.");
  }
  if (parsedAuthUrl.protocol !== "https:") {
    throw new Error("Paystack authorization URL must use HTTPS.");
  }
  return payload.data;
}
async function verifyPaystackTransaction(reference) {
  const secretKey = getPaystackSecretKey();
  if (!secretKey) {
    throw new Error("PAYSTACK_NOT_CONFIGURED");
  }
  const res = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${secretKey}`
      }
    }
  );
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload.status || !payload.data) {
    throw new Error(payload.message || `Paystack verification failed (${res.status}).`);
  }
  return payload.data;
}

// server/routes/billingApi.ts
var billingRouter = Router();
function addBillingPeriodIso(startMs, cycle) {
  const days = cycle === "annual" ? 365 : 30;
  return new Date(startMs + days * 864e5).toISOString();
}
async function activatePaidSubscriptionFromPayment(params) {
  if (!adminDb) {
    throw new Error("ADMIN_DB_UNAVAILABLE");
  }
  const { payment } = params;
  const paymentRef = adminDb.collection("subscriptionPayments").doc(payment.paymentId);
  const subRef = adminDb.collection("subscriptions").doc(payment.subscriptionId);
  const tenantRef = adminDb.collection("tenants").doc(payment.tenantId);
  let alreadyProcessed = false;
  let nextPeriodEnd = addBillingPeriodIso(Date.now(), payment.billingCycle);
  await adminDb.runTransaction(async (tx) => {
    const [paySnap, subSnap, tenantSnap] = await Promise.all([
      tx.get(paymentRef),
      tx.get(subRef),
      tx.get(tenantRef)
    ]);
    if (paySnap.exists && paySnap.data()?.status === "succeeded") {
      alreadyProcessed = true;
      if (subSnap.exists && subSnap.data()?.currentPeriodEnd) {
        nextPeriodEnd = String(subSnap.data().currentPeriodEnd);
      }
      return;
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let periodBaseMs = nowMs;
    if (subSnap.exists) {
      const subData = subSnap.data();
      const existingEndMs = Date.parse(subData.currentPeriodEnd || "");
      if (subData.status === "active" && subData.planId === payment.planId && Number.isFinite(existingEndMs) && existingEndMs > nowMs) {
        periodBaseMs = existingEndMs;
      }
    }
    nextPeriodEnd = addBillingPeriodIso(periodBaseMs, payment.billingCycle);
    tx.set(
      paymentRef,
      {
        status: "succeeded",
        ...params.paystackTransactionId ? { paystackTransactionId: params.paystackTransactionId } : {},
        verifiedAt: nowIso,
        updatedAt: FieldValue2.serverTimestamp()
      },
      { merge: true }
    );
    tx.set(
      subRef,
      {
        subscriptionId: payment.subscriptionId,
        tenantId: payment.tenantId,
        planId: payment.planId,
        billingCycle: payment.billingCycle,
        status: "active",
        currentPeriodStart: nowIso,
        currentPeriodEnd: nextPeriodEnd,
        gracePeriodEndsAt: FieldValue2.delete(),
        pendingPlanId: FieldValue2.delete(),
        pendingBillingCycle: FieldValue2.delete(),
        cancelAtPeriodEnd: false,
        paymentProvider: "paystack",
        ...params.customerCode ? { paystackCustomerCode: params.customerCode } : {},
        lastPaymentReference: payment.reference,
        lastPaymentStatus: "succeeded",
        updatedAt: FieldValue2.serverTimestamp()
      },
      { merge: true }
    );
    if (tenantSnap.exists) {
      tx.update(tenantRef, {
        currentPlanId: payment.planId,
        subscriptionId: payment.subscriptionId,
        status: "active",
        updatedAt: FieldValue2.serverTimestamp()
      });
    }
  });
  if (!alreadyProcessed) {
    const notifId = makeServerId("notif");
    await Promise.allSettled([
      adminDb.collection("notifications").doc(notifId).set({
        notificationId: notifId,
        organizationId: payment.tenantId,
        type: "system_alert",
        title: "Subscription Activated",
        message: `Your ${payment.planId.toUpperCase()} (${payment.billingCycle}) subscription payment (${payment.reference}) was verified and activated through ${nextPeriodEnd.slice(0, 10)}.`,
        readBy: [],
        createdAt: FieldValue2.serverTimestamp()
      }),
      writePlatformAuditLog({
        actorUid: params.actorUid || payment.initiatedBy || "paystack_webhook",
        actorEmail: params.actorEmail,
        targetTenantId: payment.tenantId,
        action: "billing.payment_succeeded",
        resourceType: "subscriptionPayment",
        resourceId: payment.paymentId,
        details: `Verified Paystack ${payment.channel} payment ${payment.reference} (${payment.currency} ${(payment.amountMinor / 100).toFixed(2)}) -> plan ${payment.planId} (${payment.billingCycle})`
      })
    ]);
  }
  return { alreadyProcessed, periodEnd: nextPeriodEnd };
}
async function handleFailedSubscriptionPayment(params) {
  if (!adminDb) return;
  const nowMs = Date.now();
  const plans = await ensureDefaultPlansSeeded();
  const plan = getPlanById(params.payment.planId, plans);
  const graceEndsIso = new Date(
    nowMs + Math.max(1, plan.gracePeriodDays) * 864e5
  ).toISOString();
  await adminDb.collection("subscriptionPayments").doc(params.payment.paymentId).set(
    {
      status: "failed",
      failureReason: params.reason.slice(0, 300),
      updatedAt: FieldValue2.serverTimestamp()
    },
    { merge: true }
  );
  const subRef = adminDb.collection("subscriptions").doc(params.payment.subscriptionId);
  const subSnap = await subRef.get();
  if (subSnap.exists) {
    const subData = subSnap.data();
    const nextStatus = subData.status === "active" || subData.status === "past_due" ? "grace_period" : subData.status;
    await subRef.update({
      status: nextStatus,
      lastPaymentReference: params.payment.reference,
      lastPaymentStatus: "failed",
      ...nextStatus === "grace_period" ? { gracePeriodEndsAt: graceEndsIso } : {},
      updatedAt: FieldValue2.serverTimestamp()
    });
  }
  const notifId = makeServerId("notif");
  await Promise.allSettled([
    adminDb.collection("notifications").doc(notifId).set({
      notificationId: notifId,
      organizationId: params.payment.tenantId,
      type: "system_alert",
      title: "Subscription Payment Failed",
      message: `Payment ${params.payment.reference} failed (${params.reason}). Please retry payment before your grace period ends.`,
      readBy: [],
      createdAt: FieldValue2.serverTimestamp()
    }),
    writePlatformAuditLog({
      actorUid: "paystack_webhook",
      targetTenantId: params.payment.tenantId,
      action: "billing.payment_failed",
      resourceType: "subscriptionPayment",
      resourceId: params.payment.paymentId,
      details: `Payment ${params.payment.reference} failed: ${params.reason}`
    })
  ]);
}
billingRouter.post(
  "/billing/webhooks/paystack",
  async (req, res) => {
    const signature = typeof req.headers["x-paystack-signature"] === "string" ? req.headers["x-paystack-signature"] : void 0;
    const secret = getPaystackWebhookSecret();
    if (!Buffer.isBuffer(req.rawBody)) {
      res.status(400).json({
        error: "Raw webhook request body is required for signature verification.",
        requestId: req.requestId
      });
      return;
    }
    if (!verifyPaystackWebhookSignature(req.rawBody, signature, secret)) {
      res.status(401).json({
        error: "Invalid Paystack webhook signature.",
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb) {
      res.status(503).json({ error: "Database unavailable.", requestId: req.requestId });
      return;
    }
    const event = req.body;
    const eventName = event?.event || "";
    const data = event?.data;
    const reference = data?.reference?.trim();
    if (!reference) {
      res.status(200).json({ received: true, ignored: "missing_reference" });
      return;
    }
    try {
      const snap = await adminDb.collection("subscriptionPayments").where("reference", "==", reference).limit(1).get();
      let payment = snap.empty ? null : snap.docs[0].data();
      if (!payment && data?.metadata?.paymentId) {
        const docSnap = await adminDb.collection("subscriptionPayments").doc(String(data.metadata.paymentId)).get();
        if (docSnap.exists) payment = docSnap.data();
      }
      if (!payment) {
        res.status(200).json({ received: true, ignored: "unknown_payment_reference" });
        return;
      }
      if (eventName === "charge.success") {
        const paidAmountMinor = Number(data?.amount || 0);
        const expectedCurrency = (payment.currency || "GHS").toUpperCase();
        const paidCurrency = String(data?.currency || "").toUpperCase();
        if (paidAmountMinor < payment.amountMinor) {
          await handleFailedSubscriptionPayment({
            payment,
            reason: `Underpayment received (${paidAmountMinor} vs expected ${payment.amountMinor}).`
          });
          res.status(200).json({ received: true, status: "amount_mismatch" });
          return;
        }
        if (paidCurrency && paidCurrency !== expectedCurrency) {
          await handleFailedSubscriptionPayment({
            payment,
            reason: `Currency mismatch received (${paidCurrency} vs expected ${expectedCurrency}).`
          });
          res.status(200).json({ received: true, status: "currency_mismatch" });
          return;
        }
        await activatePaidSubscriptionFromPayment({
          payment,
          paystackTransactionId: data?.id ? String(data.id) : void 0,
          customerCode: data?.customer?.customer_code
        });
        res.status(200).json({ received: true, activated: true });
        return;
      }
      if (eventName === "charge.failed" || eventName === "invoice.payment_failed") {
        await handleFailedSubscriptionPayment({
          payment,
          reason: data?.gateway_response || eventName
        });
        res.status(200).json({ received: true, recordedFailure: true });
        return;
      }
      res.status(200).json({ received: true, event: eventName });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: err instanceof Error ? err.message : "Webhook processing failed.",
        requestId: req.requestId
      });
    }
  }
);
billingRouter.post(
  "/billing/checkout",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "settings.manage" }),
  async (req, res) => {
    const parsed = PaystackCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid billing checkout request.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb || !req.authUser || !req.tenantContext) {
      res.status(503).json({ error: "Database unavailable.", requestId: req.requestId });
      return;
    }
    if (!isPaystackConfigured()) {
      res.status(503).json({
        error: "Paystack secret key is not configured on this server. Set PAYSTACK_SECRET_KEY in environment variables or ask your Platform Super Admin to assign/activate your plan.",
        code: "paystack_not_configured",
        requestId: req.requestId
      });
      return;
    }
    const { planId, billingCycle, channel, mobileMoneyNetwork, callbackUrl } = parsed.data;
    const tenantId = req.tenantContext.tenantId;
    try {
      const [plans, entitlements, tenantSnap] = await Promise.all([
        ensureDefaultPlansSeeded(),
        getEffectiveEntitlementsForTenant(tenantId),
        adminDb.collection("tenants").doc(tenantId).get()
      ]);
      const targetPlan = getPlanById(planId, plans);
      const tenant = tenantSnap.data();
      const amountMinor = getPlanPriceMinor(targetPlan, billingCycle);
      if (amountMinor <= 0) {
        res.status(400).json({
          error: `${targetPlan.name} uses custom enterprise invoicing. Please open a billing support ticket or contact platform administration.`,
          requestId: req.requestId
        });
        return;
      }
      const compatibility = evaluatePlanChangeCompatibility({
        targetPlan,
        usage: entitlements.usage
      });
      if (!compatibility.compatible) {
        res.status(409).json({
          error: compatibility.warnings[0],
          warnings: compatibility.warnings,
          requestId: req.requestId
        });
        return;
      }
      const paymentId = makeServerId("spay");
      const reference = `POS-${tenantId.slice(-6).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
      const subscriptionId = tenant?.subscriptionId || makeServerId("sub");
      const payerEmail = req.authUser.email || tenant?.ownerEmail || `${req.authUser.uid}@tenant.local`;
      const paymentRecord = {
        paymentId,
        tenantId,
        subscriptionId,
        planId: targetPlan.planId,
        billingCycle,
        amountMinor,
        currency: targetPlan.currency || "GHS",
        provider: "paystack",
        channel,
        ...channel === "mobile_money" && mobileMoneyNetwork ? { mobileMoneyNetwork } : {},
        reference,
        status: "pending",
        initiatedBy: req.authUser.uid
      };
      await adminDb.collection("subscriptionPayments").doc(paymentId).set({
        ...paymentRecord,
        createdAt: FieldValue2.serverTimestamp(),
        updatedAt: FieldValue2.serverTimestamp()
      });
      const initData = await initializePaystackTransaction({
        email: payerEmail,
        amountMinor,
        currency: targetPlan.currency || "GHS",
        reference,
        callbackUrl,
        channels: mapCheckoutChannelToPaystack(channel),
        metadata: {
          tenantId,
          subscriptionId,
          paymentId,
          planId: targetPlan.planId,
          billingCycle,
          channel,
          ...mobileMoneyNetwork ? { mobileMoneyNetwork } : {}
        }
      });
      await writePlatformAuditLog({
        actorUid: req.authUser.uid,
        actorEmail: req.authUser.email,
        targetTenantId: tenantId,
        action: "billing.checkout_initialized",
        resourceType: "subscriptionPayment",
        resourceId: paymentId,
        details: `Initialized Paystack ${channel} checkout for ${targetPlan.name} (${billingCycle}), ref=${reference}`
      });
      res.status(201).json({
        paymentId,
        reference: initData.reference,
        authorizationUrl: initData.authorization_url,
        accessCode: initData.access_code,
        amountMinor,
        currency: targetPlan.currency || "GHS",
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: err instanceof Error ? err.message : "Unable to initialize Paystack checkout.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "checkout_error",
        requestId: req.requestId
      });
    }
  }
);
billingRouter.post(
  "/billing/verify",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "settings.manage" }),
  async (req, res) => {
    const parsed = PaystackVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid verification payload.", requestId: req.requestId });
      return;
    }
    if (!adminDb || !req.tenantContext || !req.authUser) {
      res.status(503).json({ error: "Database unavailable.", requestId: req.requestId });
      return;
    }
    if (!getPaystackSecretKey()) {
      res.status(503).json({
        error: "Paystack verification is unavailable without PAYSTACK_SECRET_KEY.",
        code: "paystack_not_configured",
        requestId: req.requestId
      });
      return;
    }
    const tenantId = req.tenantContext.tenantId;
    const { reference } = parsed.data;
    try {
      const snap = await adminDb.collection("subscriptionPayments").where("reference", "==", reference).where("tenantId", "==", tenantId).limit(1).get();
      if (snap.empty) {
        res.status(404).json({
          error: "No payment record matching this reference for your business.",
          requestId: req.requestId
        });
        return;
      }
      const payment = snap.docs[0].data();
      const verified = await verifyPaystackTransaction(reference);
      if (verified.status !== "success") {
        await handleFailedSubscriptionPayment({
          payment,
          reason: `Paystack status: ${verified.status}`
        });
        res.status(402).json({
          verified: false,
          status: verified.status,
          error: `Payment was not completed (Paystack status: ${verified.status}).`,
          requestId: req.requestId
        });
        return;
      }
      const expectedCurrency = (payment.currency || "GHS").toUpperCase();
      const verifiedCurrency = String(verified.currency || "").toUpperCase();
      if (Number(verified.amount || 0) < payment.amountMinor) {
        res.status(402).json({
          verified: false,
          error: "Verified amount does not cover the subscription price.",
          requestId: req.requestId
        });
        return;
      }
      if (verifiedCurrency && verifiedCurrency !== expectedCurrency) {
        res.status(402).json({
          verified: false,
          error: `Verified currency (${verifiedCurrency}) does not match expected currency (${expectedCurrency}).`,
          requestId: req.requestId
        });
        return;
      }
      const result = await activatePaidSubscriptionFromPayment({
        payment,
        paystackTransactionId: verified.id ? String(verified.id) : void 0,
        customerCode: verified.customer?.customer_code,
        actorUid: req.authUser.uid,
        actorEmail: req.authUser.email
      });
      res.json({
        verified: true,
        alreadyProcessed: result.alreadyProcessed,
        periodEnd: result.periodEnd,
        planId: payment.planId,
        billingCycle: payment.billingCycle,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: err instanceof Error ? err.message : "Unable to verify Paystack transaction.",
        requestId: req.requestId
      });
    }
  }
);
billingRouter.post(
  "/billing/change-plan",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "settings.manage" }),
  async (req, res) => {
    const parsed = PlanChangeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid plan change payload.", requestId: req.requestId });
      return;
    }
    if (!adminDb || !req.tenantContext || !req.authUser) {
      res.status(503).json({ error: "Database unavailable.", requestId: req.requestId });
      return;
    }
    const tenantId = req.tenantContext.tenantId;
    const { targetPlanId, targetBillingCycle, immediate } = parsed.data;
    try {
      const [plans, entitlements, tenantSnap] = await Promise.all([
        ensureDefaultPlansSeeded(),
        getEffectiveEntitlementsForTenant(tenantId),
        adminDb.collection("tenants").doc(tenantId).get()
      ]);
      const targetPlan = getPlanById(targetPlanId, plans);
      const currentPlan = entitlements.plan;
      const tenant = tenantSnap.data();
      if (!tenant?.subscriptionId) {
        res.status(404).json({ error: "Tenant subscription record not found.", requestId: req.requestId });
        return;
      }
      const compatibility = evaluatePlanChangeCompatibility({
        targetPlan,
        usage: entitlements.usage
      });
      if (!compatibility.compatible) {
        res.status(409).json({
          error: compatibility.warnings[0],
          warnings: compatibility.warnings,
          requestId: req.requestId
        });
        return;
      }
      const subRef = adminDb.collection("subscriptions").doc(tenant.subscriptionId);
      const isUpgrade = targetPlan.sortOrder > currentPlan.sortOrder;
      const isDowngrade = targetPlan.sortOrder < currentPlan.sortOrder;
      if (isUpgrade && entitlements.effectiveStatus === "active") {
        res.status(402).json({
          requiresPayment: true,
          error: `Upgrading from ${currentPlan.name} to ${targetPlan.name} requires Paystack payment confirmation.`,
          amountMinor: getPlanPriceMinor(targetPlan, targetBillingCycle),
          requestId: req.requestId
        });
        return;
      }
      if (entitlements.effectiveStatus === "trial" && !targetPlan.isCustomPricing && getPlanPriceMinor(targetPlan, targetBillingCycle) > 0) {
        await Promise.all([
          subRef.update({
            planId: targetPlan.planId,
            billingCycle: targetBillingCycle,
            pendingPlanId: FieldValue2.delete(),
            pendingBillingCycle: FieldValue2.delete(),
            updatedAt: FieldValue2.serverTimestamp()
          }),
          adminDb.collection("tenants").doc(tenantId).update({
            currentPlanId: targetPlan.planId,
            updatedAt: FieldValue2.serverTimestamp()
          })
        ]);
        res.json({
          changed: true,
          immediate: true,
          planId: targetPlan.planId,
          billingCycle: targetBillingCycle,
          requestId: req.requestId
        });
        return;
      }
      if (isDowngrade && !immediate && entitlements.effectiveStatus === "active") {
        await subRef.update({
          pendingPlanId: targetPlan.planId,
          pendingBillingCycle: targetBillingCycle,
          updatedAt: FieldValue2.serverTimestamp()
        });
        await writePlatformAuditLog({
          actorUid: req.authUser.uid,
          actorEmail: req.authUser.email,
          targetTenantId: tenantId,
          action: "billing.downgrade_scheduled",
          resourceType: "subscription",
          resourceId: tenant.subscriptionId,
          details: `Scheduled downgrade from ${currentPlan.name} to ${targetPlan.name} (${targetBillingCycle}) at period end.`
        });
        res.json({
          changed: true,
          scheduledForPeriodEnd: true,
          pendingPlanId: targetPlan.planId,
          pendingBillingCycle: targetBillingCycle,
          requestId: req.requestId
        });
        return;
      }
      if (isDowngrade && immediate && entitlements.effectiveStatus === "active") {
        await Promise.all([
          subRef.update({
            planId: targetPlan.planId,
            billingCycle: targetBillingCycle,
            pendingPlanId: FieldValue2.delete(),
            pendingBillingCycle: FieldValue2.delete(),
            updatedAt: FieldValue2.serverTimestamp()
          }),
          adminDb.collection("tenants").doc(tenantId).update({
            currentPlanId: targetPlan.planId,
            updatedAt: FieldValue2.serverTimestamp()
          })
        ]);
        res.json({
          changed: true,
          immediate: true,
          planId: targetPlan.planId,
          requestId: req.requestId
        });
        return;
      }
      res.status(402).json({
        requiresPayment: true,
        error: `Please complete checkout to activate ${targetPlan.name}.`,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: err instanceof Error ? err.message : "Unable to process plan change.",
        requestId: req.requestId
      });
    }
  }
);
billingRouter.get(
  "/billing/history",
  requireFirebaseAuth,
  requireTenantAccess(),
  async (req, res) => {
    if (!adminDb || !req.tenantContext) {
      res.status(503).json({ error: "Database unavailable.", requestId: req.requestId });
      return;
    }
    const tenantId = req.tenantContext.tenantId;
    try {
      const [paymentsSnap, ticketsSnap] = await Promise.all([
        adminDb.collection("subscriptionPayments").where("tenantId", "==", tenantId).get(),
        adminDb.collection("supportTickets").where("tenantId", "==", tenantId).get()
      ]);
      const payments = paymentsSnap.docs.map((d) => d.data());
      const tickets = ticketsSnap.docs.map((d) => d.data());
      res.json({
        payments,
        tickets,
        paystackConfigured: isPaystackConfigured(),
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to load billing history.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "billing_history_error",
        requestId: req.requestId
      });
    }
  }
);
billingRouter.post(
  "/billing/support-tickets",
  requireFirebaseAuth,
  requireTenantAccess(),
  async (req, res) => {
    const parsed = SupportTicketCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid support ticket payload.",
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb || !req.tenantContext || !req.authUser) {
      res.status(503).json({ error: "Database unavailable.", requestId: req.requestId });
      return;
    }
    const tenantId = req.tenantContext.tenantId;
    try {
      const tenantSnap = await adminDb.collection("tenants").doc(tenantId).get();
      const tenantName = String(tenantSnap.data()?.businessName || tenantId);
      const ticketId = makeServerId("tkt");
      const ticket = {
        ticketId,
        tenantId,
        tenantName,
        subject: parsed.data.subject,
        category: parsed.data.category,
        priority: parsed.data.priority,
        status: "open",
        message: parsed.data.message,
        createdBy: req.authUser.uid,
        ...req.authUser.email ? { createdByEmail: req.authUser.email } : {}
      };
      await adminDb.collection("supportTickets").doc(ticketId).set({
        ...ticket,
        createdAt: FieldValue2.serverTimestamp(),
        updatedAt: FieldValue2.serverTimestamp()
      });
      await writePlatformAuditLog({
        actorUid: req.authUser.uid,
        actorEmail: req.authUser.email,
        targetTenantId: tenantId,
        action: "support.ticket_created",
        resourceType: "supportTicket",
        resourceId: ticketId,
        details: `Ticket "${parsed.data.subject}" (${parsed.data.priority}) opened`
      });
      res.status(201).json({ ticket, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to submit support ticket.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "ticket_error",
        requestId: req.requestId
      });
    }
  }
);

// server/routes/domainsApi.ts
import { Router as Router2 } from "express";

// server/services/domainService.ts
import crypto7 from "crypto";
import dns from "dns/promises";

// src/lib/customDomains.ts
var DOMAIN_VERIFICATION_PREFIX = "_skymaxpos-verify";
var MAX_CUSTOM_DOMAIN_LENGTH = 160;
var MAX_PUBLIC_LOGO_URL_LENGTH = 2048;
var FQDN_REGEX = /^(?=.{4,160}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
var IPV4_REGEX = /^(?:\d{1,3}\.){3}\d{1,3}$/;
var HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
var RESERVED_EXACT_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "0.0.0.0"]);
var RESERVED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".run.app",
  ".vercel.app",
  ".web.app",
  ".firebaseapp.com",
  ".googleapis.com",
  ".appspot.com",
  ".cloudfunctions.net",
  ".netlify.app",
  ".pages.dev",
  ".github.io"
];
function normalizeCustomDomain(raw) {
  if (typeof raw !== "string") return "";
  let value = raw.trim().toLowerCase();
  if (!value) return "";
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split(/[/?#]/, 1)[0] || "";
  const atIdx = value.lastIndexOf("@");
  if (atIdx !== -1) {
    value = value.slice(atIdx + 1);
  }
  if (value.startsWith("[")) {
    const endIdx = value.indexOf("]");
    if (endIdx !== -1) {
      value = value.slice(1, endIdx);
    }
  } else if (value.includes(":")) {
    value = value.split(":", 1)[0] || "";
  }
  value = value.replace(/\.+$/, "");
  return value.slice(0, MAX_CUSTOM_DOMAIN_LENGTH);
}
function isReservedPlatformHost(rawHost) {
  const host = normalizeCustomDomain(rawHost);
  if (!host) return true;
  if (RESERVED_EXACT_HOSTS.has(host) || IPV4_REGEX.test(host) || host.includes(":")) {
    return true;
  }
  return RESERVED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
function isValidCustomDomain(rawHost) {
  const host = normalizeCustomDomain(rawHost);
  if (!host || host.length > MAX_CUSTOM_DOMAIN_LENGTH) return false;
  if (IPV4_REGEX.test(host) || host.includes(":")) return false;
  if (isReservedPlatformHost(host)) return false;
  return FQDN_REGEX.test(host);
}
function getVerificationRecordHost(rawHost) {
  const host = normalizeCustomDomain(rawHost);
  return host ? `${DOMAIN_VERIFICATION_PREFIX}.${host}` : "";
}
function sanitizeHexColor(raw) {
  if (typeof raw !== "string") return void 0;
  const trimmed = raw.trim();
  return HEX_COLOR_REGEX.test(trimmed) ? trimmed.toUpperCase() : void 0;
}
function sanitizePublicLogoUrl(raw) {
  if (typeof raw !== "string") return void 0;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PUBLIC_LOGO_URL_LENGTH) return void 0;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return void 0;
    if (parsed.username || parsed.password) return void 0;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || IPV4_REGEX.test(host) || host.includes(":")) {
      return void 0;
    }
    return parsed.toString();
  } catch {
    return void 0;
  }
}

// server/services/domainService.ts
var DOMAIN_HIT_TTL_MS = 5 * 6e4;
var DOMAIN_MISS_TTL_MS = 2 * 6e4;
var DOMAIN_CACHE_MAX_ENTRIES = 500;
var DNS_TIMEOUT_MS = 4e3;
var domainCache = /* @__PURE__ */ new Map();
var PUBLIC_LOOKUP_WINDOW_MS = 6e4;
var PUBLIC_LOOKUP_MAX_REQUESTS = 60;
var PUBLIC_LOOKUP_CLEANUP_THRESHOLD = 1e3;
var publicLookupBuckets = /* @__PURE__ */ new Map();
function publicDomainRateLimiter(req, res, next) {
  const key = req.ip || "unknown";
  const now = Date.now();
  if (publicLookupBuckets.size > PUBLIC_LOOKUP_CLEANUP_THRESHOLD) {
    for (const [entryKey, bucket2] of publicLookupBuckets.entries()) {
      if (now > bucket2.resetAt) {
        publicLookupBuckets.delete(entryKey);
      }
    }
  }
  const bucket = publicLookupBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    publicLookupBuckets.set(key, { count: 1, resetAt: now + PUBLIC_LOOKUP_WINDOW_MS });
    next();
    return;
  }
  if (bucket.count >= PUBLIC_LOOKUP_MAX_REQUESTS) {
    res.status(429).json({
      error: "Too many domain lookup requests. Please retry shortly.",
      requestId: req.requestId
    });
    return;
  }
  bucket.count += 1;
  next();
}
function generateDomainVerificationToken() {
  return `skymax-verify=${crypto7.randomBytes(16).toString("hex")}`;
}
function invalidateDomainCache(rawHost) {
  if (!rawHost) return;
  const host = normalizeCustomDomain(rawHost);
  if (host) {
    domainCache.delete(host);
  }
}
function setDomainCache(host, entry) {
  if (domainCache.size >= DOMAIN_CACHE_MAX_ENTRIES) {
    const now = Date.now();
    for (const [key, existing] of domainCache.entries()) {
      if (existing.expiresAt <= now) {
        domainCache.delete(key);
      }
    }
    if (domainCache.size >= DOMAIN_CACHE_MAX_ENTRIES) {
      const oldestKey = domainCache.keys().next().value;
      if (oldestKey) domainCache.delete(oldestKey);
    }
  }
  domainCache.set(host, entry);
}
function getConfiguredPlatformHosts() {
  const hosts = /* @__PURE__ */ new Set();
  const envValues = [
    process.env.APP_URL,
    process.env.PLATFORM_PRIMARY_HOST,
    process.env.ADDITIONAL_PLATFORM_HOSTS
  ];
  for (const raw of envValues) {
    if (!raw) continue;
    for (const part of raw.split(",")) {
      const normalized = normalizeCustomDomain(part);
      if (normalized) hosts.add(normalized);
    }
  }
  return hosts;
}
function isCustomLookupCandidate(rawHost) {
  if (!rawHost) return null;
  const host = normalizeCustomDomain(rawHost);
  if (!isValidCustomDomain(host)) return null;
  if (getConfiguredPlatformHosts().has(host)) return null;
  return host;
}
async function loadDomainEntry(host) {
  const cached = domainCache.get(host);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }
  if (!adminDb || isAdminFirestoreUnavailable()) {
    return {
      publicBranding: { matched: false },
      tenantId: null,
      status: "missing",
      expiresAt: Date.now() + 15e3
    };
  }
  const domainSnap = await withAdminTimeout(
    adminDb.collection("domains").doc(host).get(),
    2500
  );
  if (!domainSnap.exists) {
    const miss = {
      publicBranding: { matched: false },
      tenantId: null,
      status: "missing",
      expiresAt: Date.now() + DOMAIN_MISS_TTL_MS
    };
    setDomainCache(host, miss);
    return miss;
  }
  const mapping = domainSnap.data();
  if (!mapping || mapping.status !== "verified" || !mapping.tenantId) {
    const unverified = {
      publicBranding: { matched: false },
      tenantId: mapping?.tenantId || null,
      status: mapping?.status || "pending",
      expiresAt: Date.now() + DOMAIN_MISS_TTL_MS
    };
    setDomainCache(host, unverified);
    return unverified;
  }
  const tenantSnap = await withAdminTimeout(
    adminDb.collection("tenants").doc(mapping.tenantId).get(),
    2500
  );
  if (!tenantSnap.exists) {
    const missingTenant = {
      publicBranding: { matched: false },
      tenantId: null,
      status: "missing",
      expiresAt: Date.now() + DOMAIN_MISS_TTL_MS
    };
    setDomainCache(host, missingTenant);
    return missingTenant;
  }
  const tenant = tenantSnap.data();
  if (tenant.status !== "active") {
    const inactive = {
      publicBranding: { matched: false },
      tenantId: mapping.tenantId,
      status: "disabled",
      expiresAt: Date.now() + DOMAIN_MISS_TTL_MS
    };
    setDomainCache(host, inactive);
    return inactive;
  }
  const primaryColor = sanitizeHexColor(tenant.branding?.primaryColor);
  const logoUrl = sanitizePublicLogoUrl(tenant.branding?.logoUrl);
  const branding = {};
  if (primaryColor) branding.primaryColor = primaryColor;
  if (logoUrl) branding.logoUrl = logoUrl;
  const hit = {
    publicBranding: {
      matched: true,
      businessName: String(tenant.businessName || "").trim().slice(0, 160),
      ...Object.keys(branding).length > 0 ? { branding } : {}
    },
    tenantId: mapping.tenantId,
    status: "verified",
    expiresAt: Date.now() + DOMAIN_HIT_TTL_MS
  };
  setDomainCache(host, hit);
  return hit;
}
async function resolvePublicBrandingByHost(rawHost) {
  const host = isCustomLookupCandidate(rawHost);
  if (!host) return { matched: false };
  const entry = await loadDomainEntry(host);
  return entry.publicBranding;
}
async function verifyCallerHostAccess(params) {
  if (params.isPlatformAdmin) {
    return { allowed: true, customHost: false };
  }
  const host = isCustomLookupCandidate(params.rawHost);
  if (!host) {
    return { allowed: true, customHost: false };
  }
  const entry = await loadDomainEntry(host);
  if (entry.status !== "verified" || !entry.tenantId) {
    return { allowed: true, customHost: false };
  }
  if (entry.tenantId !== params.tenantId) {
    return {
      allowed: false,
      customHost: true,
      reason: "This account does not belong to the business assigned to this domain."
    };
  }
  return { allowed: true, customHost: true };
}
function timingSafeTokenEquals(candidate, expected) {
  const a = Buffer.from(candidate.trim(), "utf8");
  const b = Buffer.from(expected.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto7.timingSafeEqual(a, b);
}
async function verifyDomainDnsTxt(rawHost, expectedToken) {
  const host = normalizeCustomDomain(rawHost);
  const recordHost = getVerificationRecordHost(host);
  if (!isValidCustomDomain(host) || !recordHost || !expectedToken.trim()) {
    return {
      verified: false,
      recordHost,
      error: "Invalid hostname or missing verification token."
    };
  }
  let timeoutId;
  try {
    const txtRecords = await Promise.race([
      dns.resolveTxt(recordHost),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("DNS_TIMEOUT")), DNS_TIMEOUT_MS);
      })
    ]);
    const matched = txtRecords.some((chunks) => {
      const joined = chunks.join("").trim();
      return timingSafeTokenEquals(joined, expectedToken);
    });
    return {
      verified: matched,
      recordHost,
      ...matched ? {} : {
        error: `TXT record at ${recordHost} was found, but did not match the expected verification token.`
      }
    };
  } catch (err) {
    const code = err?.code || err?.message;
    if (code === "DNS_TIMEOUT") {
      return {
        verified: false,
        recordHost,
        error: "DNS lookup timed out. Wait for DNS propagation and try again."
      };
    }
    if (code === "ENOTFOUND" || code === "ENODATA") {
      return {
        verified: false,
        recordHost,
        error: `No TXT record found yet at ${recordHost}.`
      };
    }
    return {
      verified: false,
      recordHost,
      error: "Unable to query DNS records right now. Please try again shortly."
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

// server/routes/domainsApi.ts
var domainsRouter = Router2();
domainsRouter.get(
  "/public/tenant-by-host",
  publicDomainRateLimiter,
  async (req, res) => {
    try {
      const result = await resolvePublicBrandingByHost(req.hostname);
      res.setHeader("Cache-Control", "public, max-age=120, s-maxage=120");
      res.json(result);
    } catch {
      res.setHeader("Cache-Control", "no-store");
      res.json({ matched: false });
    }
  }
);
domainsRouter.get(
  "/auth/verify-host-access",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req, res) => {
    if (isAdminFirestoreUnavailable() || !adminDb) {
      res.json({
        allowed: true,
        customHost: false,
        skipped: true,
        requestId: req.requestId
      });
      return;
    }
    const uid = req.authUser?.uid || "";
    const email = (req.authUser?.email || "").toLowerCase();
    let isPlatformAdmin = isConfiguredPlatformAdminEmail(email);
    if (!isPlatformAdmin && uid) {
      try {
        const adminSnap = await withAdminTimeout(
          adminDb.collection("platformAdmins").doc(uid).get(),
          2e3
        );
        const data = adminSnap.data();
        isPlatformAdmin = Boolean(adminSnap.exists && data?.status === "active");
      } catch {
        isPlatformAdmin = false;
      }
    }
    const tenantId = req.tenantContext?.tenantId || "";
    if (!tenantId && !isPlatformAdmin) {
      res.json({
        allowed: true,
        customHost: false,
        requestId: req.requestId
      });
      return;
    }
    try {
      const check = await verifyCallerHostAccess({
        rawHost: req.hostname,
        tenantId,
        isPlatformAdmin
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(check.allowed ? 200 : 403).json({
        ...check,
        requestId: req.requestId
      });
    } catch {
      res.status(503).json({
        allowed: false,
        customHost: true,
        reason: "Unable to verify domain access right now. Please retry.",
        requestId: req.requestId
      });
    }
  }
);

// server/routes/extensionsApi.ts
import crypto9 from "crypto";
import { Router as Router3 } from "express";
import { FieldValue as FieldValue4 } from "firebase-admin/firestore";
import { z as z2 } from "zod";

// src/lib/whatsapp.ts
var DEFAULT_WHATSAPP_TEMPLATES = {
  receipt: [
    "*{{businessName}}*",
    "{{branchLine}}",
    "Receipt #: {{receiptNumber}}",
    "Customer: {{customerName}}",
    "",
    "*Items:*",
    "{{items}}",
    "",
    "Subtotal: {{subtotal}}",
    "{{discountLine}}",
    "{{loyaltyLine}}",
    "{{taxLine}}",
    "*Total: {{total}}*",
    "{{storeCreditLine}}",
    "{{creditBalanceLine}}",
    "Method: {{paymentMethod}}",
    "",
    "{{footer}}",
    "{{businessPhoneLine}}"
  ].join("\n"),
  quote: [
    "*Quotation {{quoteNumber}}* \u2014 {{businessName}}",
    "Prepared for: {{customerName}}",
    "Valid until: {{validUntil}}",
    "",
    "*Line Items:*",
    "{{items}}",
    "",
    "*Estimated Total: {{total}}*",
    "{{notesLine}}",
    "{{businessPhoneLine}}"
  ].join("\n"),
  order: [
    "*Order {{orderNumber}}* \u2014 {{businessName}}",
    "Customer: {{customerName}} ({{customerPhone}})",
    "Fulfillment: {{fulfillmentType}}",
    "{{addressLine}}",
    "",
    "{{items}}",
    "",
    "*Total: {{total}}*",
    "{{businessPhoneLine}}"
  ].join("\n"),
  debtReminder: [
    "Hello {{customerName}},",
    "This is a friendly reminder from *{{businessName}}* regarding your open balance of *{{balance}}*.",
    "Please reach out if you have any questions or would like to arrange payment.",
    "{{businessPhoneLine}}",
    "Thank you!"
  ].join("\n")
};
function sanitizeWhatsAppPhone(rawPhone, defaultCountryCode = "233") {
  if (!rawPhone) return "";
  let digits = rawPhone.replace(/\D/g, "");
  if (!digits) return "";
  const cc = defaultCountryCode.replace(/\D/g, "") || "233";
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0") && digits.length >= 9 && digits.length <= 10) {
    digits = `${cc}${digits.slice(1)}`;
  }
  return digits.length >= 9 && digits.length <= 15 ? digits : "";
}
function buildWhatsAppUrl(phoneDigits, message) {
  const encoded = encodeURIComponent(message);
  if (!phoneDigits) {
    return `https://wa.me/?text=${encoded}`;
  }
  return `https://wa.me/${phoneDigits}?text=${encoded}`;
}

// server/services/smsService.ts
function orgEnvSuffix(organizationId) {
  return organizationId.replace(/[^a-zA-Z0-9]/g, "_").toUpperCase();
}
function envForOrg(baseKey, organizationId) {
  const scoped = process.env[`${baseKey}_${orgEnvSuffix(organizationId)}`]?.trim();
  if (scoped) return scoped;
  return process.env[baseKey]?.trim() || "";
}
function getSmsProviderAvailability(organizationId) {
  return {
    arkesel: Boolean(envForOrg("ARKESEL_API_KEY", organizationId)),
    hubtel: Boolean(
      envForOrg("HUBTEL_CLIENT_ID", organizationId) && envForOrg("HUBTEL_CLIENT_SECRET", organizationId)
    ),
    termii: Boolean(envForOrg("TERMII_API_KEY", organizationId)),
    twilio: Boolean(
      envForOrg("TWILIO_ACCOUNT_SID", organizationId) && envForOrg("TWILIO_AUTH_TOKEN", organizationId) && envForOrg("TWILIO_FROM_NUMBER", organizationId)
    )
  };
}
async function dispatchSms(params) {
  const cleanRecipients = Array.from(
    new Set(
      params.recipients.map((r) => sanitizeWhatsAppPhone(r)).filter((r) => r.length >= 9 && r.length <= 15)
    )
  ).slice(0, 50);
  if (params.provider === "disabled") {
    return {
      sent: false,
      provider: "disabled",
      mode: "disabled",
      recipientCount: cleanRecipients.length,
      message: "SMS provider is disabled for this organization."
    };
  }
  if (cleanRecipients.length === 0) {
    return {
      sent: false,
      provider: params.provider,
      mode: "failed",
      recipientCount: 0,
      message: "No valid recipient phone numbers provided."
    };
  }
  const sender = (params.senderId || "SkymaxPOS").trim().slice(0, 11) || "SkymaxPOS";
  const text = params.message.trim().slice(0, 480);
  try {
    if (params.provider === "arkesel") {
      const apiKey = envForOrg("ARKESEL_API_KEY", params.organizationId);
      if (!apiKey) {
        return {
          sent: false,
          provider: "arkesel",
          mode: "unconfigured",
          recipientCount: cleanRecipients.length,
          message: "ARKESEL_API_KEY is not configured on the server."
        };
      }
      const res = await fetch("https://sms.arkesel.com/api/v2/sms/send", {
        method: "POST",
        headers: {
          "api-key": apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sender,
          message: text,
          recipients: cleanRecipients
        }),
        signal: AbortSignal.timeout(8e3)
      });
      const body = await res.text().catch(() => "");
      return {
        sent: res.ok,
        provider: "arkesel",
        mode: res.ok ? "live" : "failed",
        recipientCount: cleanRecipients.length,
        message: res.ok ? "SMS dispatched via Arkesel." : `Arkesel returned HTTP ${res.status}.`,
        providerResponse: body.slice(0, 200)
      };
    }
    if (params.provider === "hubtel") {
      const clientId = envForOrg("HUBTEL_CLIENT_ID", params.organizationId);
      const clientSecret = envForOrg("HUBTEL_CLIENT_SECRET", params.organizationId);
      if (!clientId || !clientSecret) {
        return {
          sent: false,
          provider: "hubtel",
          mode: "unconfigured",
          recipientCount: cleanRecipients.length,
          message: "HUBTEL_CLIENT_ID / HUBTEL_CLIENT_SECRET are not configured on the server."
        };
      }
      const authHeader = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
      let okCount = 0;
      let lastBody = "";
      for (const recipient of cleanRecipients) {
        const res = await fetch("https://smsc.hubtel.com/v1/messages/send", {
          method: "POST",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            From: sender,
            To: recipient,
            Content: text
          }),
          signal: AbortSignal.timeout(8e3)
        });
        lastBody = await res.text().catch(() => "");
        if (res.ok) okCount += 1;
      }
      return {
        sent: okCount > 0,
        provider: "hubtel",
        mode: okCount > 0 ? "live" : "failed",
        recipientCount: cleanRecipients.length,
        message: okCount > 0 ? `Dispatched ${okCount}/${cleanRecipients.length} SMS message(s) via Hubtel.` : "Hubtel rejected SMS dispatch.",
        providerResponse: lastBody.slice(0, 200)
      };
    }
    if (params.provider === "termii") {
      const apiKey = envForOrg("TERMII_API_KEY", params.organizationId);
      if (!apiKey) {
        return {
          sent: false,
          provider: "termii",
          mode: "unconfigured",
          recipientCount: cleanRecipients.length,
          message: "TERMII_API_KEY is not configured on the server."
        };
      }
      const res = await fetch("https://api.ng.termii.com/api/sms/send/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: cleanRecipients,
          from: sender,
          sms: text,
          type: "plain",
          channel: "generic",
          api_key: apiKey
        }),
        signal: AbortSignal.timeout(8e3)
      });
      const body = await res.text().catch(() => "");
      return {
        sent: res.ok,
        provider: "termii",
        mode: res.ok ? "live" : "failed",
        recipientCount: cleanRecipients.length,
        message: res.ok ? "SMS dispatched via Termii." : `Termii returned HTTP ${res.status}.`,
        providerResponse: body.slice(0, 200)
      };
    }
    if (params.provider === "twilio") {
      const accountSid = envForOrg("TWILIO_ACCOUNT_SID", params.organizationId);
      const authToken = envForOrg("TWILIO_AUTH_TOKEN", params.organizationId);
      const fromNumber = envForOrg("TWILIO_FROM_NUMBER", params.organizationId);
      if (!accountSid || !authToken || !fromNumber) {
        return {
          sent: false,
          provider: "twilio",
          mode: "unconfigured",
          recipientCount: cleanRecipients.length,
          message: "TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM_NUMBER are not configured."
        };
      }
      const authHeader = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`;
      let okCount = 0;
      let lastBody = "";
      for (const recipient of cleanRecipients) {
        const form = new URLSearchParams({
          To: `+${recipient}`,
          From: fromNumber,
          Body: text
        });
        const res = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
          {
            method: "POST",
            headers: {
              Authorization: authHeader,
              "Content-Type": "application/x-www-form-urlencoded"
            },
            body: form.toString(),
            signal: AbortSignal.timeout(8e3)
          }
        );
        lastBody = await res.text().catch(() => "");
        if (res.ok) okCount += 1;
      }
      return {
        sent: okCount > 0,
        provider: "twilio",
        mode: okCount > 0 ? "live" : "failed",
        recipientCount: cleanRecipients.length,
        message: okCount > 0 ? `Dispatched ${okCount}/${cleanRecipients.length} SMS message(s) via Twilio.` : "Twilio rejected SMS dispatch.",
        providerResponse: lastBody.slice(0, 200)
      };
    }
  } catch (err) {
    return {
      sent: false,
      provider: params.provider,
      mode: "failed",
      recipientCount: cleanRecipients.length,
      message: err instanceof Error ? err.message : "SMS provider network error."
    };
  }
  return {
    sent: false,
    provider: params.provider,
    mode: "unconfigured",
    recipientCount: cleanRecipients.length,
    message: "Unsupported SMS provider."
  };
}

// server/services/webhookDispatcher.ts
import crypto8 from "crypto";
import net from "net";
import { FieldValue as FieldValue3 } from "firebase-admin/firestore";
var EPHEMERAL_WEBHOOK_SECRET = crypto8.randomBytes(32).toString("hex");
function getWebhookSigningSecret() {
  return process.env.WEBHOOK_SIGNING_SECRET?.trim() || EPHEMERAL_WEBHOOK_SECRET;
}
function isBlockedPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:")) {
      return true;
    }
  }
  return false;
}
function assertSafeOutboundWebhookUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only HTTP/HTTPS webhook destinations are allowed.");
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostname === "localhost" || hostname === "metadata.google.internal" || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Private or internal webhook hostnames are blocked.");
  }
  if (net.isIP(hostname) && isBlockedPrivateIp(hostname)) {
    throw new Error("Private or loopback IP webhook targets are blocked.");
  }
  return parsed;
}
async function signAndDeliverWebhook(params) {
  const safeUrl = assertSafeOutboundWebhookUrl(params.targetUrl);
  const envelope = {
    event: params.event,
    organizationId: params.organizationId,
    deliveredAt: (/* @__PURE__ */ new Date()).toISOString(),
    ...params.isTest ? { test: true } : {},
    data: params.payload
  };
  const bodyString = JSON.stringify(envelope);
  const signature = crypto8.createHmac("sha256", getWebhookSigningSecret()).update(bodyString).digest("hex");
  try {
    const response = await fetch(safeUrl.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SkymaxPOS-Event": params.event,
        "X-SkymaxPOS-Signature": `sha256=${signature}`
      },
      body: bodyString,
      signal: AbortSignal.timeout(7e3)
    });
    const responseText = await response.text().catch(() => "");
    return {
      delivered: response.ok,
      httpStatus: response.status,
      responsePreview: responseText.slice(0, 240),
      signaturePreview: `sha256=${signature.slice(0, 12)}...`
    };
  } catch (err) {
    return {
      delivered: false,
      httpStatus: 0,
      responsePreview: err instanceof Error ? err.message : "Failed to reach webhook target.",
      signaturePreview: `sha256=${signature.slice(0, 12)}...`
    };
  }
}
async function dispatchEventWebhooksServer(params) {
  let endpoints = params.explicitEndpoints || [];
  if (endpoints.length === 0 && adminDb) {
    try {
      const snap = await adminDb.collection("webhookEndpoints").where("organizationId", "==", params.organizationId).limit(50).get();
      endpoints = snap.docs.map((d) => {
        const data = d.data();
        return {
          endpointId: String(data.endpointId || d.id),
          name: String(data.name || "Webhook"),
          targetUrl: String(data.targetUrl || ""),
          events: Array.isArray(data.events) ? data.events.map(String) : [],
          isActive: Boolean(data.isActive)
        };
      });
    } catch {
      return { attempted: 0, succeeded: 0, failed: 0, results: [] };
    }
  }
  const matching = endpoints.filter(
    (ep) => ep.isActive && ep.targetUrl && (ep.events.includes(params.event) || ep.events.includes("*"))
  );
  let succeeded = 0;
  let failed = 0;
  const results = [];
  for (const ep of matching.slice(0, 15)) {
    let outcome;
    try {
      outcome = await signAndDeliverWebhook({
        targetUrl: ep.targetUrl,
        organizationId: params.organizationId,
        event: params.event,
        payload: params.payload
      });
    } catch (err) {
      outcome = {
        delivered: false,
        httpStatus: 0,
        responsePreview: err instanceof Error ? err.message : "Blocked webhook destination."
      };
    }
    if (outcome.delivered) succeeded += 1;
    else failed += 1;
    results.push({
      endpointId: ep.endpointId,
      endpointName: ep.name,
      delivered: outcome.delivered,
      httpStatus: outcome.httpStatus,
      responsePreview: outcome.responsePreview
    });
    if (adminDb) {
      const deliveryId = `dlv_${Date.now().toString(36)}_${crypto8.randomBytes(4).toString("hex")}`;
      try {
        await adminDb.collection("webhookDeliveries").doc(deliveryId).set({
          deliveryId,
          organizationId: params.organizationId,
          endpointId: ep.endpointId,
          endpointName: ep.name,
          event: params.event,
          status: outcome.delivered ? "success" : "failed",
          httpStatus: outcome.httpStatus,
          responsePreview: outcome.responsePreview.slice(0, 300),
          payloadSummary: JSON.stringify(params.payload).slice(0, 300),
          createdAt: FieldValue3.serverTimestamp()
        });
        await adminDb.collection("webhookEndpoints").doc(ep.endpointId).update({
          lastStatusCode: outcome.httpStatus,
          lastDeliveredAt: (/* @__PURE__ */ new Date()).toISOString(),
          updatedAt: FieldValue3.serverTimestamp()
        });
      } catch {
      }
    }
  }
  return {
    attempted: matching.length,
    succeeded,
    failed,
    results
  };
}

// server/routes/extensionsApi.ts
var extensionsRouter = Router3();
extensionsRouter.post(
  "/integrations/whatsapp-notify",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  requireFeature("basic_pos", { allowStarterFallback: true }),
  async (req, res) => {
    const parsed = WhatsAppDispatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid WhatsApp notification payload.",
        requestId: req.requestId
      });
      return;
    }
    const {
      organizationId,
      recipientPhone,
      message,
      sendMode,
      phoneNumberId: requestedPhoneNumberId
    } = parsed.data;
    if (req.tenantContext && req.tenantContext.tenantId !== organizationId) {
      res.status(403).json({
        error: "Cross-tenant WhatsApp dispatch denied.",
        requestId: req.requestId
      });
      return;
    }
    const digits = sanitizeWhatsAppPhone(recipientPhone);
    const waUrl = buildWhatsAppUrl(digits, message);
    if (sendMode === "wa_me") {
      res.json({
        dispatched: false,
        mode: "wa_me_fallback",
        waUrl,
        requestId: req.requestId
      });
      return;
    }
    const safeOrgEnvKey = organizationId.replace(/[^a-zA-Z0-9]/g, "_").toUpperCase();
    const token = process.env[`WHATSAPP_ACCESS_TOKEN_${safeOrgEnvKey}`]?.trim() || process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    const phoneNumberId = requestedPhoneNumberId?.trim() || process.env[`WHATSAPP_PHONE_NUMBER_ID_${safeOrgEnvKey}`]?.trim() || process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
    if (!token || !phoneNumberId || !digits) {
      res.json({
        dispatched: false,
        mode: "wa_me_fallback",
        waUrl,
        requestId: req.requestId
      });
      return;
    }
    try {
      const response = await fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: digits,
            type: "text",
            text: { body: message }
          }),
          signal: AbortSignal.timeout(7e3)
        }
      );
      if (!response.ok) {
        const errBody = await response.text().catch(() => response.statusText);
        res.json({
          dispatched: false,
          mode: "wa_me_fallback",
          waUrl,
          providerError: errBody.slice(0, 200),
          requestId: req.requestId
        });
        return;
      }
      res.json({
        dispatched: true,
        mode: "cloud_api",
        waUrl,
        requestId: req.requestId
      });
    } catch (err) {
      res.json({
        dispatched: false,
        mode: "wa_me_fallback",
        waUrl,
        providerError: err instanceof Error ? err.message : "Network error",
        requestId: req.requestId
      });
    }
  }
);
extensionsRouter.post(
  "/integrations/webhooks/test",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "integrations.manage", allowStarterFallback: true }),
  requireFeature("custom_integrations", { allowStarterFallback: true }),
  async (req, res) => {
    const parsed = WebhookTestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid webhook test request.",
        requestId: req.requestId
      });
      return;
    }
    const { organizationId, targetUrl, event, payload } = parsed.data;
    if (req.tenantContext && req.tenantContext.tenantId !== organizationId) {
      res.status(403).json({
        error: "Cross-tenant webhook dispatch denied.",
        requestId: req.requestId
      });
      return;
    }
    try {
      const outcome = await signAndDeliverWebhook({
        targetUrl,
        organizationId,
        event,
        isTest: true,
        payload: payload || {
          sampleSaleNumber: "TXN-TEST-001",
          totalMinor: 12500,
          currency: "GHS"
        }
      });
      res.json({
        ...outcome,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Blocked webhook destination.",
        requestId: req.requestId
      });
    }
  }
);
var WebhookDispatchEventSchema = z2.object({
  organizationId: z2.string().min(2).max(128),
  event: z2.string().min(2).max(80),
  payload: z2.record(z2.string(), z2.unknown()),
  endpoints: z2.array(
    z2.object({
      endpointId: z2.string().min(1).max(128),
      name: z2.string().min(1).max(120),
      targetUrl: z2.string().url().max(500),
      events: z2.array(z2.string().min(1).max(80)).max(30),
      isActive: z2.boolean()
    })
  ).max(20).optional()
});
extensionsRouter.post(
  "/integrations/webhooks/dispatch",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req, res) => {
    const parsed = WebhookDispatchEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid webhook event payload.", requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: "Cross-tenant webhook event denied.", requestId: req.requestId });
      return;
    }
    const result = await dispatchEventWebhooksServer({
      organizationId: parsed.data.organizationId,
      event: parsed.data.event,
      payload: parsed.data.payload,
      explicitEndpoints: parsed.data.endpoints
    });
    res.json({ ...result, requestId: req.requestId });
  }
);
extensionsRouter.get(
  "/integrations/sms/status",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  (req, res) => {
    const orgId = req.tenantContext?.tenantId || (typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : "");
    if (!orgId) {
      res.status(400).json({ error: "organizationId is required.", requestId: req.requestId });
      return;
    }
    res.json({
      providers: getSmsProviderAvailability(orgId),
      requestId: req.requestId
    });
  }
);
var SmsSendSchema = z2.object({
  organizationId: z2.string().min(2).max(128),
  provider: z2.enum(["disabled", "arkesel", "hubtel", "twilio", "termii"]),
  senderId: z2.string().min(1).max(20).default("SkymaxPOS"),
  recipients: z2.array(z2.string().min(7).max(24)).min(1).max(50),
  message: z2.string().min(1).max(480)
});
extensionsRouter.post(
  "/integrations/sms/send",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req, res) => {
    const parsed = SmsSendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid SMS dispatch payload.", requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: "Cross-tenant SMS dispatch denied.", requestId: req.requestId });
      return;
    }
    const result = await dispatchSms(parsed.data);
    res.json({ ...result, requestId: req.requestId });
  }
);
extensionsRouter.get("/public/shop/:orgId", async (req, res) => {
  const orgId = req.params.orgId?.trim();
  if (!orgId || !/^[a-zA-Z0-9_\-]+$/.test(orgId)) {
    res.status(400).json({ error: "Invalid shop identifier.", requestId: req.requestId });
    return;
  }
  if (!adminDb) {
    res.status(503).json({
      error: "Admin database unavailable; use client storefront lookup.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  try {
    const configSnap = await adminDb.collection("storefrontConfigs").doc(orgId).get();
    if (!configSnap.exists) {
      res.status(404).json({ error: "Online storefront not found.", requestId: req.requestId });
      return;
    }
    const config = configSnap.data();
    if (!config.isPublished) {
      res.status(404).json({ error: "This storefront is currently offline.", requestId: req.requestId });
      return;
    }
    let publicSettings = null;
    try {
      const pubSnap = await adminDb.collection("publicStorefrontSettings").doc(orgId).get();
      if (pubSnap.exists) {
        const pd = pubSnap.data();
        publicSettings = {
          deliveryZones: JSON.parse(String(pd.deliveryZonesJson || "[]")),
          allowPromoCodes: Boolean(pd.allowPromoCodes ?? true),
          allowGiftCards: Boolean(pd.allowGiftCards ?? true),
          requireOnlinePaymentForDelivery: Boolean(pd.requireOnlinePaymentForDelivery ?? false),
          orderTracking: JSON.parse(String(pd.orderTrackingJson || "{}"))
        };
      }
    } catch {
      publicSettings = null;
    }
    res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    res.json({
      storefront: {
        organizationId: config.organizationId,
        storeName: config.storeName,
        tagline: config.tagline || "",
        primaryColor: config.primaryColor,
        whatsappOrderPhone: config.whatsappOrderPhone,
        deliveryFeeMinor: config.deliveryFeeMinor,
        pickupEnabled: config.pickupEnabled,
        deliveryEnabled: config.deliveryEnabled,
        defaultBranchId: config.defaultBranchId,
        publishedCatalog: config.publishedCatalog || [],
        publicSettings
      },
      requestId: req.requestId
    });
  } catch (err) {
    if (isAdminFirestorePermissionError(err)) {
      res.status(503).json({
        error: "Starter IAM fallback required.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    res.status(500).json({
      error: "Unable to load storefront.",
      requestId: req.requestId
    });
  }
});
extensionsRouter.post("/public/shop/:orgId/orders", async (req, res) => {
  const orgId = req.params.orgId?.trim();
  if (!orgId || !/^[a-zA-Z0-9_\-]+$/.test(orgId)) {
    res.status(400).json({ error: "Invalid shop identifier.", requestId: req.requestId });
    return;
  }
  const parsed = PublicStorefrontOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid storefront order details.",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      requestId: req.requestId
    });
    return;
  }
  if (!adminDb) {
    res.status(503).json({
      error: "Starter IAM fallback required.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  try {
    const configSnap = await adminDb.collection("storefrontConfigs").doc(orgId).get();
    if (!configSnap.exists) {
      res.status(404).json({ error: "Storefront not found.", requestId: req.requestId });
      return;
    }
    const config = configSnap.data();
    if (!config.isPublished) {
      res.status(403).json({ error: "Storefront is not accepting orders.", requestId: req.requestId });
      return;
    }
    const catalogMap = new Map(
      (config.publishedCatalog || []).map((item) => [item.productId, item])
    );
    const orderItems = [];
    let subtotalMinor = 0;
    for (const reqItem of parsed.data.items) {
      const catItem = catalogMap.get(reqItem.productId);
      if (!catItem) {
        res.status(400).json({
          error: `Product ${reqItem.productId} is not available on this storefront.`,
          requestId: req.requestId
        });
        return;
      }
      const lineTotalMinor = catItem.sellingPriceMinor * reqItem.quantity;
      subtotalMinor += lineTotalMinor;
      orderItems.push({
        productId: catItem.productId,
        productName: catItem.name,
        sku: catItem.sku || "",
        quantity: reqItem.quantity,
        unitPriceMinor: catItem.sellingPriceMinor,
        lineTotalMinor
      });
    }
    const deliveryFeeMinor = parsed.data.fulfillmentType === "delivery" ? Math.max(0, config.deliveryFeeMinor || 0) : 0;
    const totalMinor = subtotalMinor + deliveryFeeMinor;
    const orderId = crypto9.randomUUID();
    const orderNumber = `ORD-${Date.now().toString(36).toUpperCase()}`;
    await adminDb.collection("storefrontOrders").doc(orderId).set({
      orderId,
      orderNumber,
      organizationId: orgId,
      branchId: config.defaultBranchId,
      customerName: parsed.data.customerName,
      customerPhone: parsed.data.customerPhone,
      customerEmail: parsed.data.customerEmail || "",
      fulfillmentType: parsed.data.fulfillmentType,
      deliveryAddress: parsed.data.deliveryAddress || "",
      notes: parsed.data.notes || "",
      items: orderItems,
      subtotalMinor,
      deliveryFeeMinor,
      totalMinor,
      status: "pending",
      createdAt: FieldValue4.serverTimestamp(),
      updatedAt: FieldValue4.serverTimestamp()
    });
    void dispatchEventWebhooksServer({
      organizationId: orgId,
      event: "order.created",
      payload: {
        orderId,
        orderNumber,
        fulfillmentType: parsed.data.fulfillmentType,
        totalMinor,
        itemCount: orderItems.length
      }
    });
    res.status(201).json({
      orderId,
      orderNumber,
      totalMinor,
      requestId: req.requestId
    });
  } catch (err) {
    if (isAdminFirestorePermissionError(err)) {
      res.status(503).json({
        error: "Starter IAM fallback required.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    res.status(500).json({
      error: "Unable to submit storefront order.",
      requestId: req.requestId
    });
  }
});
var ApiKeyGenerateSchema = z2.object({
  organizationId: z2.string().min(2).max(128),
  name: z2.string().min(2).max(80),
  scopes: z2.array(z2.string().min(2).max(60)).min(1).max(20)
});
extensionsRouter.post(
  "/integrations/api-keys/generate",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "integrations.manage", allowStarterFallback: true }),
  async (req, res) => {
    const parsed = ApiKeyGenerateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid API key request.", requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: "Cross-tenant API key request denied.", requestId: req.requestId });
      return;
    }
    const rawSecret = `sk_live_${crypto9.randomBytes(24).toString("base64url")}`;
    const keyHash = crypto9.createHash("sha256").update(rawSecret).digest("hex");
    const keyPrefix = `${rawSecret.slice(0, 14)}...${rawSecret.slice(-4)}`;
    const keyId = `key_${crypto9.randomBytes(8).toString("hex")}`;
    const createdAtIso = (/* @__PURE__ */ new Date()).toISOString();
    let persistedServerSide = false;
    if (adminDb && req.authUser?.uid) {
      try {
        await adminDb.collection("apiKeys").doc(keyId).set({
          keyId,
          organizationId: parsed.data.organizationId,
          name: parsed.data.name,
          keyPrefix,
          keyHash,
          scopes: parsed.data.scopes,
          status: "active",
          createdBy: req.authUser.uid,
          createdAt: FieldValue4.serverTimestamp(),
          updatedAt: FieldValue4.serverTimestamp()
        });
        persistedServerSide = true;
      } catch {
        persistedServerSide = false;
      }
    }
    res.status(201).json({
      keyId,
      name: parsed.data.name,
      scopes: parsed.data.scopes,
      keyPrefix,
      keyHash,
      secretKey: rawSecret,
      persistedServerSide,
      createdAtIso,
      requestId: req.requestId
    });
  }
);
var CustomerPaymentInitSchema = z2.object({
  organizationId: z2.string().min(2).max(128),
  amountMinor: z2.number().int().min(100),
  currency: z2.string().min(2).max(8).default("GHS"),
  email: z2.string().email().optional(),
  phone: z2.string().max(32).optional(),
  source: z2.enum(["pos", "storefront"]).default("pos"),
  reference: z2.string().min(4).max(100).optional()
});
extensionsRouter.post(
  "/payments/initialize",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req, res) => {
    const parsed = CustomerPaymentInitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid payment initialization payload.", requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: "Cross-tenant payment initialization denied.", requestId: req.requestId });
      return;
    }
    const reference = parsed.data.reference || `SKY-${parsed.data.source.toUpperCase()}-${Date.now().toString(36).toUpperCase()}-${crypto9.randomBytes(3).toString("hex").toUpperCase()}`;
    const secret = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!secret || !parsed.data.email) {
      res.json({
        mode: "manual_verification",
        reference,
        provider: secret ? "paystack" : "manual",
        configured: Boolean(secret),
        requestId: req.requestId
      });
      return;
    }
    try {
      const response = await fetch("https://api.paystack.co/transaction/initialize", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: parsed.data.email,
          amount: parsed.data.amountMinor,
          currency: parsed.data.currency,
          reference,
          metadata: {
            organizationId: parsed.data.organizationId,
            source: parsed.data.source,
            phone: parsed.data.phone || ""
          }
        }),
        signal: AbortSignal.timeout(8e3)
      });
      const json = await response.json();
      if (!response.ok || !json.status) {
        res.status(502).json({
          error: json.message || "Payment provider initialization failed.",
          requestId: req.requestId
        });
        return;
      }
      res.json({
        mode: "paystack_checkout",
        configured: true,
        provider: "paystack",
        reference: json.data?.reference || reference,
        authorizationUrl: json.data?.authorization_url,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Unable to reach Paystack.",
        requestId: req.requestId
      });
    }
  }
);
var CustomerPaymentVerifySchema = z2.object({
  organizationId: z2.string().min(2).max(128),
  reference: z2.string().min(4).max(120)
});
extensionsRouter.post(
  "/payments/verify",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req, res) => {
    const parsed = CustomerPaymentVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid payment verification payload.", requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: "Cross-tenant payment verification denied.", requestId: req.requestId });
      return;
    }
    const secret = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!secret) {
      res.json({
        verified: false,
        mode: "manual_unconfigured",
        reference: parsed.data.reference,
        message: "PAYSTACK_SECRET_KEY is not configured on this server; verify manually via MoMo/Bank receipt.",
        requestId: req.requestId
      });
      return;
    }
    try {
      const response = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(parsed.data.reference)}`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${secret}` },
          signal: AbortSignal.timeout(8e3)
        }
      );
      const json = await response.json();
      const verified = Boolean(response.ok && json.status && json.data?.status === "success");
      res.json({
        verified,
        mode: "paystack",
        reference: parsed.data.reference,
        amountMinor: json.data?.amount,
        currency: json.data?.currency,
        channel: json.data?.channel,
        paidAt: json.data?.paid_at,
        message: verified ? "Payment verified with Paystack." : json.message || "Payment not confirmed yet.",
        requestId: req.requestId
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Unable to verify payment.",
        requestId: req.requestId
      });
    }
  }
);
var AlertDigestEmailSchema = z2.object({
  organizationId: z2.string().min(2).max(128),
  recipients: z2.array(z2.string().email()).min(1).max(20),
  subject: z2.string().min(3).max(180),
  bodyText: z2.string().min(5).max(8e3)
});
extensionsRouter.post(
  "/alerts/send-digest",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req, res) => {
    const parsed = AlertDigestEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid digest email request.", requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: "Cross-tenant alert dispatch denied.", requestId: req.requestId });
      return;
    }
    if (!isEmailProviderConfigured()) {
      res.json({
        sent: false,
        mode: "preview_only",
        recipientCount: parsed.data.recipients.length,
        message: "Email provider is not configured on this server; digest saved as preview.",
        requestId: req.requestId
      });
      return;
    }
    const emailContent = buildAlertDigestEmail({
      subject: parsed.data.subject,
      bodyText: parsed.data.bodyText
    });
    await sendEmail({
      to: parsed.data.recipients.join(","),
      subject: emailContent.subject,
      text: emailContent.text,
      html: emailContent.html
    });
    res.json({
      sent: true,
      mode: "smtp",
      recipientCount: parsed.data.recipients.length,
      requestId: req.requestId
    });
  }
);
extensionsRouter.all("/cron/run-scheduled-alerts", async (req, res) => {
  const configuredSecret = process.env.CRON_SECRET?.trim() || "";
  const authHeader = req.headers.authorization || "";
  const provided = authHeader.startsWith("Bearer ") ? authHeader.slice("Bearer ".length).trim() : "";
  if (!configuredSecret) {
    res.status(503).json({
      error: "CRON_SECRET is not configured on this server.",
      requestId: req.requestId
    });
    return;
  }
  const secretOk = provided.length === configuredSecret.length && crypto9.timingSafeEqual(Buffer.from(provided), Buffer.from(configuredSecret));
  if (!secretOk) {
    res.status(401).json({ error: "Unauthorized cron trigger.", requestId: req.requestId });
    return;
  }
  if (!adminDb) {
    res.status(503).json({
      error: "Scheduled alert sweep requires Admin Firestore access.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  try {
    const schedulesSnap = await adminDb.collection("tenantExtensionDocs").where("namespace", "==", "alert_schedule").limit(100).get();
    let processed = 0;
    let emailsSent = 0;
    let smsSent = 0;
    for (const docSnap of schedulesSnap.docs) {
      const data = docSnap.data();
      const orgId = String(data.organizationId || "");
      if (!orgId) continue;
      let cfg = {};
      try {
        cfg = JSON.parse(String(data.payloadJson || "{}"));
      } catch {
        continue;
      }
      if (!cfg.eodReportEnabled && !cfg.lowStockDigestEnabled) continue;
      processed += 1;
      const salesSnap = await adminDb.collection("sales").where("organizationId", "==", orgId).limit(200).get();
      const completed = salesSnap.docs.map((d) => d.data()).filter((s) => s.saleStatus === "completed");
      const totalMinor = completed.reduce((sum, s) => sum + (Number(s.totalMinor) || 0), 0);
      const summaryText = `Scheduled Alert Digest (${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)})
Completed sales tracked: ${completed.length}
Total value (minor units): ${totalMinor}`;
      const channels = cfg.channels || {};
      const recipients = String(cfg.eodRecipients || cfg.lowStockRecipients || "").split(",").map((s) => s.trim()).filter((s) => s.includes("@"));
      if (channels.email && recipients.length > 0 && isEmailProviderConfigured()) {
        const content = buildAlertDigestEmail({
          subject: "SkymaxPOS Scheduled Daily Digest",
          bodyText: summaryText
        });
        const mailRes = await sendEmail({
          to: recipients.join(","),
          subject: content.subject,
          text: content.text,
          html: content.html
        });
        if (mailRes.emailed) emailsSent += 1;
      }
      if (channels.sms) {
        try {
          const msgSnap = await adminDb.collection("tenantExtensionDocs").doc(`${orgId}_messaging_config`).get();
          if (msgSnap.exists) {
            const msgCfg = JSON.parse(String(msgSnap.data()?.payloadJson || "{}"));
            const phoneRecipients = String(cfg.eodRecipients || "").split(",").map((s) => s.trim()).filter((s) => !s.includes("@") && s.length >= 9);
            if (msgCfg.smsProvider && msgCfg.smsProvider !== "disabled" && phoneRecipients.length > 0) {
              const smsRes = await dispatchSms({
                organizationId: orgId,
                provider: msgCfg.smsProvider,
                senderId: msgCfg.smsSenderId || "SkymaxPOS",
                recipients: phoneRecipients,
                message: summaryText
              });
              if (smsRes.sent) smsSent += 1;
            }
          }
        } catch {
        }
      }
    }
    res.json({
      ok: true,
      processed,
      emailsSent,
      smsSent,
      requestId: req.requestId
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Scheduled alert sweep failed.",
      requestId: req.requestId
    });
  }
});

// server/routes/externalApi.ts
import crypto10 from "crypto";
import { Router as Router4 } from "express";
function extractApiKey(req) {
  const headerKey = req.headers["x-api-key"];
  if (typeof headerKey === "string" && headerKey.trim()) {
    return headerKey.trim();
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer sk_live_")) {
    return authHeader.slice("Bearer ".length).trim();
  }
  return null;
}
function requireApiKeyScope(requiredScope) {
  return async (req, res, next) => {
    const rawKey = extractApiKey(req);
    if (!rawKey || !rawKey.startsWith("sk_live_")) {
      res.status(401).json({
        error: "Missing or invalid API key. Pass X-API-Key header or Bearer sk_live_ token.",
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb) {
      res.status(503).json({
        error: "API key authentication requires Admin Firestore access on this server.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const keyHash = crypto10.createHash("sha256").update(rawKey).digest("hex");
    try {
      const snap = await adminDb.collection("apiKeys").where("keyHash", "==", keyHash).limit(1).get();
      if (snap.empty) {
        res.status(401).json({ error: "API key not recognized.", requestId: req.requestId });
        return;
      }
      const docSnap = snap.docs[0];
      const data = docSnap.data();
      const storedHash = String(data.keyHash || "");
      const hashMatches = storedHash.length === keyHash.length && crypto10.timingSafeEqual(Buffer.from(storedHash), Buffer.from(keyHash));
      if (!hashMatches || data.status !== "active") {
        res.status(403).json({ error: "API key is revoked or inactive.", requestId: req.requestId });
        return;
      }
      const scopes = Array.isArray(data.scopes) ? data.scopes.map(String) : [];
      if (!scopes.includes(requiredScope) && !scopes.includes("*")) {
        res.status(403).json({
          error: `API key lacks required scope: ${requiredScope}`,
          requestId: req.requestId
        });
        return;
      }
      const organizationId = String(data.organizationId || "");
      if (!organizationId) {
        res.status(403).json({ error: "API key is missing organization scope.", requestId: req.requestId });
        return;
      }
      req.apiKeyContext = {
        keyId: String(data.keyId || docSnap.id),
        organizationId,
        name: String(data.name || ""),
        scopes
      };
      void docSnap.ref.update({ lastUsedAtIso: (/* @__PURE__ */ new Date()).toISOString() }).catch(() => {
      });
      next();
    } catch (err) {
      if (isAdminFirestorePermissionError(err)) {
        res.status(503).json({
          error: "API key lookup unavailable under current IAM permissions.",
          code: "admin_sdk_iam_required",
          requestId: req.requestId
        });
        return;
      }
      res.status(500).json({ error: "API key verification failed.", requestId: req.requestId });
    }
  };
}
var externalApiRouter = Router4();
externalApiRouter.get("/sales", requireApiKeyScope("sales:read"), async (req, res) => {
  const ctx = req.apiKeyContext;
  const limitRaw = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const snap = await adminDb.collection("sales").where("organizationId", "==", ctx.organizationId).limit(limitRaw).get();
  res.json({
    organizationId: ctx.organizationId,
    count: snap.size,
    data: snap.docs.map((d) => d.data()),
    requestId: req.requestId
  });
});
externalApiRouter.get("/products", requireApiKeyScope("products:read"), async (req, res) => {
  const ctx = req.apiKeyContext;
  const limitRaw = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
  const snap = await adminDb.collection("products").where("organizationId", "==", ctx.organizationId).limit(limitRaw).get();
  res.json({
    organizationId: ctx.organizationId,
    count: snap.size,
    data: snap.docs.map((d) => d.data()),
    requestId: req.requestId
  });
});
externalApiRouter.get("/inventory", requireApiKeyScope("inventory:read"), async (req, res) => {
  const ctx = req.apiKeyContext;
  const limitRaw = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
  const snap = await adminDb.collection("branchInventory").where("organizationId", "==", ctx.organizationId).limit(limitRaw).get();
  res.json({
    organizationId: ctx.organizationId,
    count: snap.size,
    data: snap.docs.map((d) => d.data()),
    requestId: req.requestId
  });
});
externalApiRouter.get("/customers", requireApiKeyScope("customers:read"), async (req, res) => {
  const ctx = req.apiKeyContext;
  const limitRaw = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
  const snap = await adminDb.collection("customers").where("organizationId", "==", ctx.organizationId).limit(limitRaw).get();
  res.json({
    organizationId: ctx.organizationId,
    count: snap.size,
    data: snap.docs.map((d) => d.data()),
    requestId: req.requestId
  });
});
externalApiRouter.get("/reports/summary", requireApiKeyScope("reports:read"), async (req, res) => {
  const ctx = req.apiKeyContext;
  const [salesSnap, productsSnap, customersSnap] = await Promise.all([
    adminDb.collection("sales").where("organizationId", "==", ctx.organizationId).limit(500).get(),
    adminDb.collection("products").where("organizationId", "==", ctx.organizationId).limit(500).get(),
    adminDb.collection("customers").where("organizationId", "==", ctx.organizationId).limit(500).get()
  ]);
  const completedSales = salesSnap.docs.map((d) => d.data()).filter((s) => s.saleStatus === "completed");
  const totalRevenueMinor = completedSales.reduce(
    (sum, s) => sum + (Number(s.totalMinor) || 0),
    0
  );
  res.json({
    organizationId: ctx.organizationId,
    summary: {
      completedSalesCount: completedSales.length,
      totalRevenueMinor,
      productCount: productsSnap.size,
      customerCount: customersSnap.size
    },
    requestId: req.requestId
  });
});

// server/routes/otpApi.ts
import { Router as Router5 } from "express";
var otpRouter = Router5();
var AUTH_OTP_WINDOW_MS = 10 * 60 * 1e3;
var AUTH_OTP_MAX_ATTEMPTS = 25;
var authOtpBuckets = /* @__PURE__ */ new Map();
function authOtpRateLimiter(req, res, next) {
  const key = `${req.ip || "unknown"}:${req.path}`;
  const now = Date.now();
  if (authOtpBuckets.size > 1e3) {
    for (const [entryKey, bucket] of authOtpBuckets.entries()) {
      if (now > bucket.resetAt) {
        authOtpBuckets.delete(entryKey);
      }
    }
  }
  const existing = authOtpBuckets.get(key);
  if (!existing || now > existing.resetAt) {
    authOtpBuckets.set(key, { count: 1, resetAt: now + AUTH_OTP_WINDOW_MS });
    next();
    return;
  }
  if (existing.count >= AUTH_OTP_MAX_ATTEMPTS) {
    res.status(429).json({
      error: "Too many verification attempts. Please wait a few minutes before trying again.",
      code: "rate_limited",
      requestId: req.requestId
    });
    return;
  }
  existing.count += 1;
  next();
}
function isFirebaseAuthIamError(err) {
  if (!err || typeof err !== "object") return false;
  const anyErr = err;
  const code = String(anyErr.code || "").toLowerCase();
  const msg = String(anyErr.message || "").toLowerCase();
  return code.includes("insufficient-permission") || code.includes("permission-denied") || code.includes("invalid-credential") || code.includes("internal-error") || msg.includes("insufficient permission") || msg.includes("permission_denied") || msg.includes("could not load the default credentials") || msg.includes("default credentials") || msg.includes("access token") || msg.includes("metadata") || msg.includes("identitytoolkit") || msg.includes("has not been used in project") || msg.includes("it is disabled");
}
function getLoginOtpScopeForProvider(provider) {
  if (provider === "google.com") return "google_auth";
  if (provider === "password") return "email_auth";
  return null;
}
async function handleLoginOtpStatus(req, res) {
  const parsed = GoogleOtpStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid device verification check payload.",
      requestId: req.requestId
    });
    return;
  }
  const provider = req.authUser?.signInProvider || "unknown";
  const emailConfigured = isEmailProviderConfigured();
  const maskedEmail = req.authUser?.email ? maskEmailAddress(req.authUser.email) : void 0;
  if (provider !== "google.com" && provider !== "password") {
    res.json({
      otpRequired: false,
      trusted: true,
      trustedUntil: null,
      provider,
      maskedEmail,
      emailConfigured,
      requestId: req.requestId
    });
    return;
  }
  try {
    let resolvedKind = "google";
    if (provider === "password") {
      const requirement = await resolveEmailPasswordOtpRequirement({
        uid: req.authUser.uid,
        email: req.authUser?.email,
        hintKind: parsed.data.accountKind
      });
      resolvedKind = requirement.accountKind;
      if (!requirement.otpEligible) {
        res.json({
          otpRequired: false,
          trusted: true,
          trustedUntil: null,
          provider,
          accountKind: "staff",
          maskedEmail,
          emailConfigured,
          requestId: req.requestId
        });
        return;
      }
    }
    const trust = await isTrustedDeviceActive({
      uid: req.authUser.uid,
      deviceId: parsed.data.deviceId,
      trustProof: parsed.data.trustProof
    });
    res.json({
      otpRequired: !trust.trusted,
      trusted: trust.trusted,
      trustedUntil: trust.trustedUntil,
      provider,
      accountKind: resolvedKind,
      maskedEmail,
      emailConfigured,
      requestId: req.requestId
    });
  } catch {
    res.status(500).json({
      error: "Unable to check trusted device status.",
      requestId: req.requestId
    });
  }
}
async function handleLoginOtpSend(req, res) {
  const parsed = GoogleOtpSendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid OTP request payload.",
      requestId: req.requestId
    });
    return;
  }
  const provider = req.authUser?.signInProvider || "";
  const scope = getLoginOtpScopeForProvider(provider);
  if (!scope) {
    res.status(400).json({
      error: "Email OTP verification applies only to Google or Admin/Owner email authentication.",
      requestId: req.requestId
    });
    return;
  }
  const recipientEmail = req.authUser?.email?.trim();
  if (!recipientEmail) {
    res.status(400).json({
      error: "No email address is associated with this account.",
      requestId: req.requestId
    });
    return;
  }
  if (!isEmailProviderConfigured()) {
    res.status(503).json({
      error: "Email verification delivery is not configured on the server yet. Contact your administrator.",
      code: "email_provider_not_configured",
      requestId: req.requestId
    });
    return;
  }
  try {
    const challenge = await issueOtpChallenge({
      scope,
      subjectKey: req.authUser.uid,
      email: recipientEmail
    });
    if (!challenge.allowed) {
      res.status(429).json({
        error: `Please wait ${challenge.retryAfterSeconds}s before requesting a new verification code.`,
        code: "otp_cooldown",
        retryAfterSeconds: challenge.retryAfterSeconds,
        requestId: req.requestId
      });
      return;
    }
    const emailContent = buildLoginOtpEmail({
      recipientEmail,
      code: challenge.code,
      expiresInMinutes: challenge.expiresInMinutes,
      purpose: parsed.data.purpose,
      provider: provider === "password" ? "email" : "google"
    });
    const sendResult = await sendEmail({
      to: recipientEmail,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
      fromName: "SkymaxPOS"
    });
    if (!sendResult.emailed) {
      await clearOtpChallenge(scope, req.authUser.uid);
      res.status(502).json({
        error: sendResult.reason || "Failed to deliver verification email via SMTP.",
        code: "email_delivery_failed",
        requestId: req.requestId
      });
      return;
    }
    res.json({
      sent: true,
      challengeToken: challenge.challengeToken,
      expiresInMinutes: challenge.expiresInMinutes,
      cooldownSeconds: challenge.cooldownSeconds,
      maskedEmail: maskEmailAddress(recipientEmail),
      provider: sendResult.provider,
      requestId: req.requestId
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Unable to send verification code.",
      requestId: req.requestId
    });
  }
}
async function handleLoginOtpVerify(req, res) {
  const parsed = GoogleOtpVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Enter a valid 6-digit verification code.",
      requestId: req.requestId
    });
    return;
  }
  const provider = req.authUser?.signInProvider || "";
  const scope = getLoginOtpScopeForProvider(provider);
  if (!scope) {
    res.status(400).json({
      error: "Email OTP verification applies only to Google or Admin/Owner email authentication.",
      requestId: req.requestId
    });
    return;
  }
  try {
    const verification = await verifyOtpChallenge({
      scope,
      subjectKey: req.authUser.uid,
      code: parsed.data.code,
      challengeToken: parsed.data.challengeToken
    });
    if (!verification.ok) {
      res.status(verification.code === "too_many_attempts" ? 429 : 400).json({
        error: verification.message,
        code: verification.code,
        attemptsRemaining: verification.attemptsRemaining,
        requestId: req.requestId
      });
      return;
    }
    const trust = await grantTrustedDevice({
      uid: req.authUser.uid,
      deviceId: parsed.data.deviceId
    });
    res.json({
      verified: true,
      trusted: true,
      trustedUntil: trust.trustedUntil,
      trustProof: trust.trustProof,
      requestId: req.requestId
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Unable to verify verification code.",
      requestId: req.requestId
    });
  }
}
otpRouter.post("/auth/google-otp/status", requireFirebaseAuth, handleLoginOtpStatus);
otpRouter.post("/auth/login-otp/status", requireFirebaseAuth, handleLoginOtpStatus);
otpRouter.post(
  "/auth/google-otp/send",
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpSend
);
otpRouter.post(
  "/auth/login-otp/send",
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpSend
);
otpRouter.post(
  "/auth/google-otp/verify",
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpVerify
);
otpRouter.post(
  "/auth/login-otp/verify",
  requireFirebaseAuth,
  authOtpRateLimiter,
  handleLoginOtpVerify
);
otpRouter.post(
  "/auth/password-reset/send",
  authOtpRateLimiter,
  async (req, res) => {
    const parsed = PasswordResetOtpSendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Enter a valid email address.",
        requestId: req.requestId
      });
      return;
    }
    if (!isEmailProviderConfigured()) {
      res.status(503).json({
        error: "Email delivery is not configured on the server yet. Use the password reset link option below instead.",
        code: "email_provider_not_configured",
        requestId: req.requestId
      });
      return;
    }
    const adminAuth = await getSafeAdminAuth();
    if (!adminAuth) {
      res.status(503).json({
        error: "Instant OTP password reset is not enabled on this deployment. Use the password reset link option below instead.",
        code: "password_reset_admin_unavailable",
        requestId: req.requestId
      });
      return;
    }
    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const maskedEmail = maskEmailAddress(normalizedEmail);
    try {
      try {
        await adminAuth.getUserByEmail(normalizedEmail);
      } catch (lookupErr) {
        const errCode = typeof lookupErr === "object" && lookupErr !== null && "code" in lookupErr ? String(lookupErr.code) : "";
        if (errCode === "auth/user-not-found") {
          res.json({
            sent: true,
            expiresInMinutes: 10,
            cooldownSeconds: 60,
            maskedEmail,
            requestId: req.requestId
          });
          return;
        }
        if (isFirebaseAuthIamError(lookupErr)) {
          res.status(503).json({
            error: "Instant OTP password reset is not enabled on this deployment. Use the password reset link option below instead.",
            code: "password_reset_admin_unavailable",
            requestId: req.requestId
          });
          return;
        }
        throw lookupErr;
      }
      const challenge = await issueOtpChallenge({
        scope: "password_reset",
        subjectKey: normalizedEmail,
        email: normalizedEmail
      });
      if (!challenge.allowed) {
        res.status(429).json({
          error: `Please wait ${challenge.retryAfterSeconds}s before requesting another reset code.`,
          code: "otp_cooldown",
          retryAfterSeconds: challenge.retryAfterSeconds,
          requestId: req.requestId
        });
        return;
      }
      const emailContent = buildPasswordResetOtpEmail({
        recipientEmail: normalizedEmail,
        code: challenge.code,
        expiresInMinutes: challenge.expiresInMinutes
      });
      const sendResult = await sendEmail({
        to: normalizedEmail,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
        fromName: "SkymaxPOS"
      });
      if (!sendResult.emailed) {
        await clearOtpChallenge("password_reset", normalizedEmail);
        res.status(502).json({
          error: sendResult.reason || "Failed to send password reset code via SMTP.",
          code: "email_delivery_failed",
          requestId: req.requestId
        });
        return;
      }
      res.json({
        sent: true,
        challengeToken: challenge.challengeToken,
        expiresInMinutes: challenge.expiresInMinutes,
        cooldownSeconds: challenge.cooldownSeconds,
        maskedEmail,
        provider: sendResult.provider,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Unable to process password reset request.",
        requestId: req.requestId
      });
    }
  }
);
otpRouter.post(
  "/auth/password-reset/confirm",
  authOtpRateLimiter,
  async (req, res) => {
    const parsed = PasswordResetOtpConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Check your verification code and new password.",
        requestId: req.requestId
      });
      return;
    }
    const adminAuth = await getSafeAdminAuth();
    if (!adminAuth) {
      res.status(503).json({
        error: "Instant OTP password reset is not enabled on this deployment. Use the password reset link option instead.",
        code: "password_reset_admin_unavailable",
        requestId: req.requestId
      });
      return;
    }
    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    try {
      let userRecord;
      try {
        userRecord = await adminAuth.getUserByEmail(normalizedEmail);
      } catch (lookupErr) {
        const errCode = typeof lookupErr === "object" && lookupErr !== null && "code" in lookupErr ? String(lookupErr.code) : "";
        if (errCode === "auth/user-not-found") {
          res.status(400).json({
            error: "Verification code is invalid or expired.",
            code: "invalid_code",
            requestId: req.requestId
          });
          return;
        }
        if (isFirebaseAuthIamError(lookupErr)) {
          res.status(503).json({
            error: "Instant OTP password reset is not enabled on this deployment. Use the password reset link option instead.",
            code: "password_reset_admin_unavailable",
            requestId: req.requestId
          });
          return;
        }
        throw lookupErr;
      }
      const verification = await verifyOtpChallenge({
        scope: "password_reset",
        subjectKey: normalizedEmail,
        code: parsed.data.code,
        challengeToken: parsed.data.challengeToken
      });
      if (!verification.ok) {
        res.status(verification.code === "too_many_attempts" ? 429 : 400).json({
          error: verification.message,
          code: verification.code,
          attemptsRemaining: verification.attemptsRemaining,
          requestId: req.requestId
        });
        return;
      }
      try {
        await adminAuth.updateUser(userRecord.uid, {
          password: parsed.data.newPassword
        });
      } catch (updateErr) {
        if (isFirebaseAuthIamError(updateErr)) {
          res.status(503).json({
            error: "Direct password update is not enabled on this deployment. Use the password reset link option instead.",
            code: "password_reset_admin_unavailable",
            requestId: req.requestId
          });
          return;
        }
        throw updateErr;
      }
      res.json({
        reset: true,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Unable to reset password.",
        requestId: req.requestId
      });
    }
  }
);

// server/routes/platformAdminApi.ts
import { Router as Router6 } from "express";
import { FieldValue as FieldValue5 } from "firebase-admin/firestore";

// src/lib/permissions.ts
var PERMISSION_CATALOG = [
  { id: "dashboard.view", module: "Dashboard", action: "View", label: "View Dashboard", description: "Access role-specific KPI dashboard" },
  { id: "sales.view", module: "POS & Sales", action: "View", label: "View Sales", description: "Inspect sales history and receipts" },
  { id: "sales.create", module: "POS & Sales", action: "Create", label: "Create POS Sales", description: "Process checkout transactions at POS" },
  { id: "sales.edit", module: "POS & Sales", action: "Edit", label: "Apply Discounts", description: "Apply authorized line or cart discounts" },
  { id: "sales.wholesale", module: "POS & Sales", action: "Manage", label: "Wholesale Price Tier", description: "Manually switch POS orders to wholesale pricing tier" },
  { id: "sales.credit", module: "POS & Sales", action: "Manage", label: "Customer Credit Sales", description: "Sell on credit / pay-later up to customer credit limits" },
  { id: "sales.cancel", module: "POS & Sales", action: "Delete", label: "Cancel Sales", description: "Void unposted or pending sales" },
  { id: "sales.refund", module: "POS & Sales", action: "Create", label: "Request Refunds", description: "Submit customer return and refund requests" },
  { id: "sales.approve", module: "POS & Sales", action: "Approve", label: "Approve Refunds", description: "Approve and process refund requests" },
  { id: "sales.export", module: "POS & Sales", action: "Export", label: "Export Sales", description: "Export sales records to CSV/PDF" },
  { id: "products.view", module: "Products", action: "View", label: "View Products", description: "View central product catalog" },
  { id: "products.create", module: "Products", action: "Create", label: "Create Products", description: "Add new products and categories" },
  { id: "products.edit", module: "Products", action: "Edit", label: "Edit Products", description: "Modify product pricing and details" },
  { id: "products.delete", module: "Products", action: "Delete", label: "Archive Products", description: "Archive inactive products" },
  { id: "inventory.view", module: "Inventory", action: "View", label: "View Inventory", description: "View branch stock levels and movements" },
  { id: "inventory.stocktake", module: "Inventory", action: "Create", label: "Perform Cycle Counts", description: "Run barcode cycle counts and submit stocktakes for approval" },
  { id: "inventory.adjust", module: "Inventory", action: "Edit", label: "Adjust Stock", description: "Perform direct stock additions, reductions, and write-offs" },
  { id: "inventory.consumables.issue", module: "Inventory", action: "Create", label: "Issue Consumables & Internal Stock", description: "Record opening stock, internal issuance, consumption, damaged/expired non-sellable stock" },
  { id: "inventory.convert", module: "Inventory", action: "Manage", label: "Convert & Repack Stock", description: "Execute carton breaking, bulk repacking, and stock transformation" },
  { id: "inventory.uom.manage", module: "Inventory", action: "Manage", label: "Manage Units of Measure", description: "Configure organization units of measurement and conversion rules" },
  { id: "inventory.bom.manage", module: "Inventory", action: "Manage", label: "Manage BOMs & Recipes", description: "Create and edit Bills of Materials and POS sale recipes" },
  { id: "inventory.bundles.manage", module: "Inventory", action: "Manage", label: "Manage Product Bundles", description: "Create and configure product bundles and kits" },
  { id: "inventory.transfer", module: "Inventory", action: "Create", label: "Stock Transfers", description: "Create, dispatch, and receive inter-branch stock transfers" },
  { id: "inventory.transfer.intra", module: "Inventory", action: "Create", label: "Intra-Branch Transfers", description: "Create and submit internal location-to-location transfers within a branch" },
  { id: "inventory.transfer.approve", module: "Inventory", action: "Approve", label: "Approve Location Transfers", description: "Approve or reject intra-branch and inter-branch transfer requests" },
  { id: "inventory.transfer.dispatch", module: "Inventory", action: "Manage", label: "Dispatch Transfers", description: "Dispatch approved stock transfers into transit" },
  { id: "inventory.transfer.receive", module: "Inventory", action: "Manage", label: "Receive Transfers", description: "Confirm received, damaged, and missing quantities at destination location" },
  { id: "inventory.discrepancy.resolve", module: "Inventory", action: "Approve", label: "Resolve Transfer Discrepancies", description: "Resolve partial receipts, damaged transit stock, or missing inventory variances" },
  { id: "inventory.approve", module: "Inventory", action: "Approve", label: "Approve Transfers & Stocktakes", description: "Approve or reject stock transfer requests, issuances, and cycle count variances" },
  { id: "inventory.export", module: "Inventory", action: "Export", label: "Export Inventory", description: "Export inventory valuation and movement reports" },
  { id: "inventory.reports.export", module: "Inventory", action: "Export", label: "Export Advanced Inventory Reports", description: "Export multi-UOM, BOM, bundle, and ledger CSV/Excel reports" },
  { id: "locations.view", module: "Warehouses & Locations", action: "View", label: "View Warehouses & Locations", description: "View branch warehouses, stockrooms, sales floors, and location stock" },
  { id: "locations.manage", module: "Warehouses & Locations", action: "Manage", label: "Manage Warehouses & Locations", description: "Create, edit, activate, or deactivate inventory locations and custom types" },
  { id: "locations.permissions", module: "Warehouses & Locations", action: "Manage", label: "Configure Location Permissions", description: "Assign managers, staff access, and location-specific permissions" },
  { id: "pos.location.override", module: "POS & Sales", action: "Manage", label: "Override POS Selling Location", description: "Switch active selling location on a POS terminal at checkout" },
  { id: "purchases.view", module: "Purchases", action: "View", label: "View Purchases", description: "View branch purchase orders and invoices" },
  { id: "purchases.create", module: "Purchases", action: "Create", label: "Create Purchases", description: "Create and submit purchase orders" },
  { id: "purchases.approve", module: "Purchases", action: "Approve", label: "Approve & Receive POs", description: "Approve purchase orders and receive goods into stock" },
  { id: "suppliers.view", module: "Suppliers", action: "View", label: "View Suppliers", description: "View supplier directory" },
  { id: "suppliers.manage", module: "Suppliers", action: "Manage", label: "Manage Suppliers", description: "Create and update supplier profiles" },
  { id: "customers.view", module: "Customers", action: "View", label: "View Customers", description: "View customer profiles and purchase history" },
  { id: "customers.create", module: "Customers", action: "Create", label: "Create Customers", description: "Register new retail customers" },
  { id: "customers.edit", module: "Customers", action: "Edit", label: "Edit Customers", description: "Edit customer contact details" },
  { id: "customers.delete", module: "Customers", action: "Delete", label: "Delete Customers", description: "Remove inactive customer records" },
  { id: "expenses.view", module: "Expenses", action: "View", label: "View Expenses", description: "View branch expense records" },
  { id: "expenses.create", module: "Expenses", action: "Create", label: "Submit Expenses", description: "Record branch operating expenses" },
  { id: "expenses.approve", module: "Expenses", action: "Approve", label: "Approve Expenses", description: "Approve or reject expense submissions" },
  { id: "cashSessions.view", module: "Cash Register", action: "View", label: "View Cash Sessions", description: "View cash register shift logs" },
  { id: "cashSessions.open", module: "Cash Register", action: "Create", label: "Open Cash Session", description: "Open a new cashier shift with opening float" },
  { id: "cashSessions.close", module: "Cash Register", action: "Edit", label: "Close Cash Session", description: "Count drawer and close an open shift" },
  { id: "cashSessions.approve", module: "Cash Register", action: "Approve", label: "Approve Cash Sessions", description: "Sign off closed shifts and discrepancies" },
  { id: "reports.view", module: "Reports", action: "View", label: "View Reports", description: "Access sales, inventory, and financial reports" },
  { id: "reports.export", module: "Reports", action: "Export", label: "Export Reports", description: "Download CSV/PDF and print reports" },
  { id: "users.view", module: "User Management", action: "View", label: "View Users", description: "View staff accounts and login history" },
  { id: "users.create", module: "User Management", action: "Create", label: "Invite Users", description: "Send staff invitations with role/branch assignments" },
  { id: "users.edit", module: "User Management", action: "Edit", label: "Edit Users", description: "Edit user branch assignments and roles" },
  { id: "users.suspend", module: "User Management", action: "Manage", label: "Suspend/Activate Users", description: "Suspend or reactivate user accounts" },
  { id: "users.manage", module: "User Management", action: "Manage", label: "Manage Permission Overrides", description: "Apply individual user permission overrides" },
  { id: "branches.view", module: "Branches", action: "View", label: "View Branches", description: "View branch details and comparison metrics" },
  { id: "branches.create", module: "Branches", action: "Create", label: "Create Branches", description: "Register new retail branches" },
  { id: "branches.edit", module: "Branches", action: "Edit", label: "Edit Branches", description: "Update branch profile and hours" },
  { id: "branches.manage", module: "Branches", action: "Manage", label: "Activate/Suspend Branches", description: "Suspend or reactivate branch operations" },
  { id: "roles.view", module: "Access Policies", action: "View", label: "View Roles & Matrix", description: "View RBAC roles and permission assignments" },
  { id: "roles.create", module: "Access Policies", action: "Create", label: "Create Roles", description: "Create custom administrator-defined roles" },
  { id: "roles.edit", module: "Access Policies", action: "Edit", label: "Edit Role Permissions", description: "Modify permissions assigned to roles" },
  { id: "roles.delete", module: "Access Policies", action: "Delete", label: "Delete Roles", description: "Delete unused custom roles" },
  { id: "roles.manage", module: "Access Policies", action: "Manage", label: "Toggle Role Status", description: "Activate or deactivate roles" },
  { id: "settings.view", module: "Settings", action: "View", label: "View Settings", description: "View organization and receipt policies" },
  { id: "settings.manage", module: "Settings", action: "Manage", label: "Manage Settings", description: "Update tax, currency, receipt, and approval settings" },
  { id: "auditLogs.view", module: "Audit & Security", action: "View", label: "View Audit Logs", description: "Inspect security and operational audit trail" },
  { id: "accounting.view", module: "Accounting", action: "View", label: "View Accounting", description: "Inspect Chart of Accounts, Journal Entries, and Financial Statements" },
  { id: "accounting.manage", module: "Accounting", action: "Manage", label: "Manage Accounting", description: "Create accounts, post manual journals, and reconcile bank statements" },
  { id: "hr.view", module: "HR & Payroll", action: "View", label: "View HR & Payroll", description: "View employee directory, leave requests, and payroll runs" },
  { id: "hr.manage", module: "HR & Payroll", action: "Manage", label: "Manage Employees & Leave", description: "Add/update employees, leave approvals, and draft monthly payroll" },
  { id: "payroll.approve", module: "HR & Payroll", action: "Approve", label: "Approve & Pay Payroll", description: "Approve statutory PAYE/SSNIT payroll runs and mark salaries paid" },
  { id: "assets.view", module: "Fixed Assets", action: "View", label: "View Fixed Assets", description: "View fixed asset register and depreciation schedule" },
  { id: "assets.manage", module: "Fixed Assets", action: "Manage", label: "Manage Fixed Assets", description: "Register assets, run depreciation, and dispose of assets" },
  { id: "storefront.view", module: "Online Storefront", action: "View", label: "View Storefront & Orders", description: "View storefront configuration and online customer orders" },
  { id: "storefront.manage", module: "Online Storefront", action: "Manage", label: "Manage Storefront", description: "Publish online shop catalog and fulfill customer orders" },
  { id: "crm.view", module: "CRM & Pipeline", action: "View", label: "View CRM & Quotes", description: "Inspect sales pipeline leads and quotations" },
  { id: "crm.manage", module: "CRM & Pipeline", action: "Manage", label: "Manage CRM & Quotes", description: "Create/advance leads, generate quotes, and convert leads to customers" },
  { id: "manufacturing.view", module: "Manufacturing", action: "View", label: "View BOM & Production", description: "Inspect Bills of Materials and production run logs" },
  { id: "manufacturing.manage", module: "Manufacturing", action: "Manage", label: "Manage Production Runs", description: "Create BOM recipes and execute stock production runs" },
  { id: "integrations.view", module: "Webhooks & ERP", action: "View", label: "View Webhooks & ERP", description: "Inspect outbound webhook endpoints and delivery logs" },
  { id: "integrations.manage", module: "Webhooks & ERP", action: "Manage", label: "Manage Webhooks & ERP", description: "Configure webhook endpoints and test ERP event delivery" }
];
var ALL_PERMISSION_IDS = PERMISSION_CATALOG.map((p) => p.id);
var DEFAULT_ROLE_PRESETS = [
  {
    roleId: "role_super_admin",
    name: "Super Admin",
    description: "Head Office administrator with unrestricted organization-wide control across all branches and policies.",
    scope: "organization",
    permissions: ALL_PERMISSION_IDS
  },
  {
    roleId: "role_branch_admin",
    name: "Branch Administrator",
    description: "Manages assigned branch operations, staff, inventory, purchasing, and branch reporting.",
    scope: "branch",
    permissions: [
      "dashboard.view",
      "sales.view",
      "sales.create",
      "sales.edit",
      "sales.wholesale",
      "sales.credit",
      "sales.cancel",
      "sales.refund",
      "sales.approve",
      "sales.export",
      "products.view",
      "products.create",
      "products.edit",
      "inventory.view",
      "inventory.stocktake",
      "inventory.adjust",
      "inventory.consumables.issue",
      "inventory.convert",
      "inventory.uom.manage",
      "inventory.bom.manage",
      "inventory.bundles.manage",
      "inventory.transfer",
      "inventory.transfer.intra",
      "inventory.transfer.approve",
      "inventory.transfer.dispatch",
      "inventory.transfer.receive",
      "inventory.discrepancy.resolve",
      "inventory.approve",
      "inventory.export",
      "inventory.reports.export",
      "locations.view",
      "locations.manage",
      "locations.permissions",
      "pos.location.override",
      "purchases.view",
      "purchases.create",
      "purchases.approve",
      "suppliers.view",
      "suppliers.manage",
      "customers.view",
      "customers.create",
      "customers.edit",
      "expenses.view",
      "expenses.create",
      "expenses.approve",
      "cashSessions.view",
      "cashSessions.open",
      "cashSessions.close",
      "cashSessions.approve",
      "reports.view",
      "reports.export",
      "users.view",
      "users.create",
      "users.edit",
      "users.suspend",
      "branches.view",
      "settings.view",
      "accounting.view",
      "hr.view",
      "hr.manage",
      "assets.view",
      "assets.manage",
      "storefront.view",
      "storefront.manage",
      "crm.view",
      "crm.manage",
      "manufacturing.view",
      "manufacturing.manage"
    ]
  },
  {
    roleId: "role_supervisor",
    name: "Supervisor",
    description: "Oversees daily floor operations, cashier shifts, wholesale & credit overrides, refund/stocktake approvals, and branch expenses.",
    scope: "branch",
    permissions: [
      "dashboard.view",
      "sales.view",
      "sales.create",
      "sales.edit",
      "sales.wholesale",
      "sales.credit",
      "sales.refund",
      "sales.approve",
      "sales.export",
      "pos.location.override",
      "products.view",
      "inventory.view",
      "inventory.stocktake",
      "inventory.adjust",
      "inventory.consumables.issue",
      "inventory.convert",
      "inventory.transfer",
      "inventory.transfer.intra",
      "inventory.transfer.approve",
      "inventory.transfer.dispatch",
      "inventory.transfer.receive",
      "inventory.discrepancy.resolve",
      "inventory.approve",
      "inventory.export",
      "inventory.reports.export",
      "locations.view",
      "locations.manage",
      "purchases.view",
      "purchases.create",
      "suppliers.view",
      "customers.view",
      "customers.create",
      "customers.edit",
      "expenses.view",
      "expenses.create",
      "expenses.approve",
      "cashSessions.view",
      "cashSessions.open",
      "cashSessions.close",
      "cashSessions.approve",
      "reports.view",
      "branches.view",
      "storefront.view",
      "storefront.manage",
      "crm.view",
      "crm.manage",
      "manufacturing.view"
    ]
  },
  {
    roleId: "role_cashier",
    name: "Cashier",
    description: "Processes retail POS sales, capped discounts, loyalty/store-credit redemptions, credit repayments, and personal cash register shifts.",
    scope: "branch",
    permissions: [
      "dashboard.view",
      "sales.view",
      "sales.create",
      "sales.edit",
      "sales.refund",
      "products.view",
      "inventory.view",
      "customers.view",
      "customers.create",
      "expenses.view",
      "expenses.create",
      "cashSessions.view",
      "cashSessions.open",
      "cashSessions.close"
    ]
  }
];

// src/lib/receiptConfig.ts
var DEFAULT_RECEIPT_VISIBLE_FIELDS = [
  "logo",
  "branchInfo",
  "receiptHeader",
  "date",
  "cashier",
  "customer",
  "itemBreakdown",
  "discount",
  "tax",
  "paymentMethod",
  "returnPolicy",
  "receiptFooter"
];

// src/lib/tenantCollections.ts
var PARENT_SUBCOLLECTIONS = {
  sales: "items",
  purchases: "items",
  stockTransfers: "items",
  refunds: "items",
  cashSessions: "transactions"
};
var TENANT_OPERATIONAL_ORG_COLLECTIONS = [
  "sales",
  "payments",
  "refunds",
  "purchases",
  "suppliers",
  "customers",
  "customerCreditPayments",
  "cashSessions",
  "expenses",
  "stockMovements",
  "stockBatches",
  "stockTransfers",
  "stocktakes",
  "branchDailySummaries",
  "notifications",
  "auditLogs",
  "idempotencyKeys",
  "accountingAccounts",
  "journalEntries",
  "bankReconciliations",
  "employees",
  "leaveRequests",
  "payrollRuns",
  "fixedAssets",
  "storefrontOrders",
  "crmLeads",
  "crmQuotes",
  "productionRuns",
  "customReports",
  "webhookDeliveries"
];
var TENANT_CATALOG_ORG_COLLECTIONS = [
  "categories",
  "products",
  "branchInventory",
  "inventoryLocations",
  "locationInventory",
  "manufacturingBoms",
  "storefrontConfigs",
  "publicStorefrontSettings",
  "webhookEndpoints",
  "apiKeys",
  "tenantExtensionDocs"
];
var TENANT_IDENTITY_ORG_COLLECTIONS = [
  "branches",
  "terminals",
  "roles",
  "permissions",
  "systemSettings",
  "invitations"
];
var TENANT_SAAS_TENANTID_COLLECTIONS = [
  "tenantMemberships",
  "subscriptions",
  "subscriptionPayments",
  "featureOverrides",
  "supportTickets"
];

// server/routes/platformAdminApi.ts
var platformAdminRouter = Router6();
platformAdminRouter.use("/platform", requireFirebaseAuth, requirePlatformAdmin);
platformAdminRouter.get(
  "/platform/overview",
  async (req, res) => {
    if (!adminDb) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    try {
      const [
        plans,
        tenantsSnap,
        subsSnap,
        usageSnap,
        paymentsSnap,
        overridesSnap,
        ticketsSnap,
        logsSnap
      ] = await Promise.all([
        ensureDefaultPlansSeeded(),
        adminDb.collection("tenants").get(),
        adminDb.collection("subscriptions").get(),
        adminDb.collection("usageTracking").get(),
        adminDb.collection("subscriptionPayments").get(),
        adminDb.collection("featureOverrides").get(),
        adminDb.collection("supportTickets").get(),
        adminDb.collection("platformAuditLogs").limit(100).get()
      ]);
      const tenants = tenantsSnap.docs.map((d) => d.data());
      const subscriptions = subsSnap.docs.map((d) => d.data());
      const usages = usageSnap.docs.map((d) => d.data());
      const payments = paymentsSnap.docs.map((d) => d.data());
      const overrides = overridesSnap.docs.map((d) => d.data());
      const tickets = ticketsSnap.docs.map((d) => d.data());
      const auditLogs = logsSnap.docs.map((d) => d.data());
      const subMap = new Map(subscriptions.map((s) => [s.subscriptionId, s]));
      let mrrMinor = 0;
      let totalRevenueMinor = 0;
      let activePaidCount = 0;
      let trialCount = 0;
      let graceOrExpiredCount = 0;
      let suspendedCount = 0;
      for (const t of tenants) {
        const sub = subMap.get(t.subscriptionId) || null;
        const plan = getPlanById(sub?.planId || t.currentPlanId, plans);
        const lifecycle = resolveSubscriptionLifecycle(sub, plan);
        if (t.status === "suspended" || lifecycle.effectiveStatus === "suspended") {
          suspendedCount += 1;
        } else if (lifecycle.effectiveStatus === "active") {
          activePaidCount += 1;
          const monthlyEq = sub?.billingCycle === "annual" ? Math.round(plan.annualPriceMinor / 12) : plan.monthlyPriceMinor;
          mrrMinor += monthlyEq;
        } else if (lifecycle.effectiveStatus === "trial") {
          trialCount += 1;
        } else if (lifecycle.effectiveStatus === "grace_period" || lifecycle.effectiveStatus === "expired") {
          graceOrExpiredCount += 1;
        }
      }
      for (const p of payments) {
        if (p.status === "succeeded") {
          totalRevenueMinor += p.amountMinor;
        }
      }
      res.json({
        metrics: {
          totalTenants: tenants.length,
          activePaidCount,
          trialCount,
          graceOrExpiredCount,
          suspendedCount,
          mrrMinor,
          arrMinor: mrrMinor * 12,
          totalRevenueMinor,
          openTicketsCount: tickets.filter(
            (tk) => tk.status === "open" || tk.status === "in_progress"
          ).length
        },
        plans,
        tenants,
        subscriptions,
        usages,
        payments,
        overrides,
        tickets,
        auditLogs,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: err instanceof Error ? err.message : "Unable to load platform overview.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "platform_overview_error",
        requestId: req.requestId
      });
    }
  }
);
platformAdminRouter.post(
  "/platform/tenants",
  async (req, res) => {
    const parsed = AdminTenantCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid tenant creation payload.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const input = parsed.data;
    const organizationId = makeServerId("org");
    const branchId = makeServerId("br");
    const terminalId = makeServerId("term");
    const settingId = makeServerId("set");
    const subscriptionId = makeServerId("sub");
    const ownerUid = input.ownerUid || makeServerId("owner");
    const ownerEmail = input.ownerEmail.trim().toLowerCase();
    const superAdminRoleId = `${organizationId}_role_super_admin`;
    try {
      const plans = await ensureDefaultPlansSeeded();
      const selectedPlan = getPlanById(input.planId, plans);
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const periodDays = input.status === "trial" ? selectedPlan.trialDays || 14 : input.billingCycle === "annual" ? 365 : 30;
      const periodEndIso = new Date(nowMs + periodDays * 864e5).toISOString();
      const batch = adminDb.batch();
      batch.set(adminDb.collection("organizations").doc(organizationId), {
        organizationId,
        businessName: input.businessName,
        email: ownerEmail,
        ...input.contactPhone ? { phone: input.contactPhone } : {},
        country: input.country,
        currency: input.currency.toUpperCase(),
        currencySymbol: input.currencySymbol,
        timezone: "Africa/Accra",
        defaultTaxRateBps: 1500,
        taxLabel: "VAT",
        allowNegativeInventory: false,
        status: "active",
        ownerUid,
        createdAt: FieldValue5.serverTimestamp(),
        updatedAt: FieldValue5.serverTimestamp()
      });
      batch.set(adminDb.collection("tenants").doc(organizationId), {
        tenantId: organizationId,
        organizationId,
        businessName: input.businessName,
        ownerUid,
        ownerEmail,
        ...input.contactPhone ? { contactPhone: input.contactPhone } : {},
        country: input.country,
        currency: input.currency.toUpperCase(),
        currencySymbol: input.currencySymbol,
        status: "active",
        currentPlanId: selectedPlan.planId,
        subscriptionId,
        deploymentMode: input.deploymentMode,
        createdAt: FieldValue5.serverTimestamp(),
        updatedAt: FieldValue5.serverTimestamp()
      });
      batch.set(adminDb.collection("subscriptions").doc(subscriptionId), {
        subscriptionId,
        tenantId: organizationId,
        planId: selectedPlan.planId,
        billingCycle: input.billingCycle,
        status: input.status,
        ...input.status === "trial" ? { trialEndsAt: periodEndIso } : {},
        currentPeriodStart: nowIso,
        currentPeriodEnd: periodEndIso,
        paymentProvider: input.status === "trial" ? "trial" : "manual",
        assignedBy: req.platformAdmin.uid,
        createdAt: FieldValue5.serverTimestamp(),
        updatedAt: FieldValue5.serverTimestamp()
      });
      for (const preset of DEFAULT_ROLE_PRESETS) {
        const scopedRoleId = `${organizationId}_${preset.roleId}`;
        batch.set(adminDb.collection("roles").doc(scopedRoleId), {
          roleId: scopedRoleId,
          organizationId,
          name: preset.name,
          description: preset.description,
          scope: preset.scope,
          permissions: preset.permissions,
          isSystem: true,
          isActive: true,
          createdAt: FieldValue5.serverTimestamp(),
          updatedAt: FieldValue5.serverTimestamp()
        });
      }
      for (const perm of PERMISSION_CATALOG) {
        batch.set(
          adminDb.collection("permissions").doc(`${organizationId}_${perm.id.replace(/\./g, "_")}`),
          {
            permissionId: perm.id,
            organizationId,
            module: perm.module,
            action: perm.action,
            label: perm.label,
            description: perm.description
          }
        );
      }
      batch.set(adminDb.collection("branches").doc(branchId), {
        branchId,
        organizationId,
        branchCode: "BR-001",
        branchName: `${input.businessName} \u2014 Head Office`,
        country: input.country,
        email: ownerEmail,
        managerName: input.ownerName || ownerEmail.split("@")[0],
        status: "active",
        createdAt: FieldValue5.serverTimestamp(),
        updatedAt: FieldValue5.serverTimestamp()
      });
      batch.set(adminDb.collection("terminals").doc(terminalId), {
        terminalId,
        organizationId,
        branchId,
        terminalCode: "POS-01",
        name: "Front Counter Register 1",
        status: "active",
        createdBy: req.platformAdmin.uid,
        createdAt: FieldValue5.serverTimestamp(),
        updatedAt: FieldValue5.serverTimestamp()
      });
      batch.set(adminDb.collection("systemSettings").doc(settingId), {
        settingId,
        organizationId,
        receiptHeader: `${input.businessName} \u2014 Official Retail Receipt`,
        receiptFooter: "Thank you for your patronage.",
        receiptVisibleFields: DEFAULT_RECEIPT_VISIBLE_FIELDS,
        supportedPaymentMethods: ["cash", "mobile_money", "card", "bank_transfer"],
        maxCashierDiscountPct: 10,
        expenseApprovalLimitMinor: 5e4,
        refundWindowDays: 7,
        lowStockNotificationsEnabled: true,
        updatedAt: FieldValue5.serverTimestamp()
      });
      if (input.ownerUid) {
        const fullName = input.ownerName || ownerEmail.split("@")[0] || "Business Owner";
        batch.set(adminDb.collection("tenantMemberships").doc(`${organizationId}_${ownerUid}`), {
          membershipId: `${organizationId}_${ownerUid}`,
          tenantId: organizationId,
          uid: ownerUid,
          email: ownerEmail,
          fullName,
          roleId: superAdminRoleId,
          branchIds: [branchId],
          defaultBranchId: branchId,
          isOwner: true,
          status: "active",
          createdAt: FieldValue5.serverTimestamp(),
          updatedAt: FieldValue5.serverTimestamp()
        });
      } else {
        const invitationId = makeServerId("inv");
        batch.set(adminDb.collection("invitations").doc(invitationId), {
          invitationId,
          organizationId,
          email: ownerEmail,
          fullName: input.ownerName || ownerEmail.split("@")[0] || "Business Owner",
          roleId: superAdminRoleId,
          branchIds: [branchId],
          defaultBranchId: branchId,
          status: "pending",
          invitedBy: req.platformAdmin.uid,
          createdAt: FieldValue5.serverTimestamp(),
          updatedAt: FieldValue5.serverTimestamp()
        });
      }
      batch.set(adminDb.collection("usageTracking").doc(organizationId), {
        tenantId: organizationId,
        branchCount: 1,
        terminalCount: 1,
        staffCount: input.ownerUid ? 1 : 0,
        productCount: 0,
        updatedAt: FieldValue5.serverTimestamp()
      });
      await batch.commit();
      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: organizationId,
        action: "platform.tenant_created",
        resourceType: "tenant",
        resourceId: organizationId,
        details: `Platform admin registered tenant "${input.businessName}" (${ownerEmail}) on ${selectedPlan.name} (${input.status})`
      });
      res.status(201).json({
        tenantId: organizationId,
        subscriptionId,
        branchId,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: err instanceof Error ? err.message : "Failed to create tenant.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "tenant_create_error",
        requestId: req.requestId
      });
    }
  }
);
var handleTenantStatusUpdate = async (req, res) => {
  const parsed = AdminTenantStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid status payload.", requestId: req.requestId });
    return;
  }
  if (!adminDb || !req.platformAdmin) {
    res.status(503).json({
      error: "Database unavailable.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ""));
  if (!tenantIdParsed.success) {
    res.status(400).json({ error: "Invalid tenant ID.", requestId: req.requestId });
    return;
  }
  const tenantId = tenantIdParsed.data;
  const { status, reason } = parsed.data;
  try {
    const tenantRef = adminDb.collection("tenants").doc(tenantId);
    const tenantSnap = await tenantRef.get();
    if (!tenantSnap.exists) {
      res.status(404).json({ error: "Tenant not found.", requestId: req.requestId });
      return;
    }
    const tenant = tenantSnap.data();
    const batch = adminDb.batch();
    batch.update(tenantRef, {
      status,
      ...status === "suspended" ? { suspensionReason: reason || "Suspended by Platform Administrator." } : { suspensionReason: FieldValue5.delete() },
      updatedAt: FieldValue5.serverTimestamp()
    });
    batch.update(adminDb.collection("organizations").doc(tenantId), {
      status,
      updatedAt: FieldValue5.serverTimestamp()
    });
    if (tenant.subscriptionId) {
      batch.update(adminDb.collection("subscriptions").doc(tenant.subscriptionId), {
        status: status === "suspended" ? "suspended" : "active",
        updatedAt: FieldValue5.serverTimestamp()
      });
    }
    await batch.commit();
    await writePlatformAuditLog({
      actorUid: req.platformAdmin.uid,
      actorEmail: req.platformAdmin.email,
      targetTenantId: tenantId,
      action: `platform.tenant_${status}`,
      resourceType: "tenant",
      resourceId: tenantId,
      details: `Set tenant ${tenantId} status to ${status}${reason ? ` (${reason})` : ""}`
    });
    res.json({ updated: true, tenantId, status, requestId: req.requestId });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
      error: "Unable to update tenant status.",
      code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "tenant_status_error",
      requestId: req.requestId
    });
  }
};
platformAdminRouter.patch("/platform/tenants/:tenantId/status", handleTenantStatusUpdate);
platformAdminRouter.post("/platform/tenants/:tenantId/status", handleTenantStatusUpdate);
platformAdminRouter.post(
  "/platform/tenants/:tenantId/subscription",
  async (req, res) => {
    const parsed = AdminAssignPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid subscription assignment payload.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ""));
    if (!tenantIdParsed.success) {
      res.status(400).json({ error: "Invalid tenant ID.", requestId: req.requestId });
      return;
    }
    const tenantId = tenantIdParsed.data;
    const { planId, billingCycle, status, periodDays, customLimits } = parsed.data;
    try {
      const [plans, tenantSnap] = await Promise.all([
        ensureDefaultPlansSeeded(),
        adminDb.collection("tenants").doc(tenantId).get()
      ]);
      if (!tenantSnap.exists) {
        res.status(404).json({ error: "Tenant not found.", requestId: req.requestId });
        return;
      }
      const tenant = tenantSnap.data();
      const plan = getPlanById(planId, plans);
      const subscriptionId = tenant.subscriptionId || makeServerId("sub");
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const days = periodDays ?? (status === "trial" ? plan.trialDays || 14 : billingCycle === "annual" ? 365 : 30);
      const endIso = new Date(nowMs + days * 864e5).toISOString();
      const batch = adminDb.batch();
      batch.set(
        adminDb.collection("subscriptions").doc(subscriptionId),
        {
          subscriptionId,
          tenantId,
          planId: plan.planId,
          billingCycle,
          status,
          ...status === "trial" ? { trialEndsAt: endIso } : {},
          currentPeriodStart: nowIso,
          currentPeriodEnd: endIso,
          ...status === "active" || status === "trial" ? { gracePeriodEndsAt: FieldValue5.delete() } : {},
          ...customLimits ? { customLimits } : {},
          paymentProvider: status === "trial" ? "trial" : "manual",
          assignedBy: req.platformAdmin.uid,
          updatedAt: FieldValue5.serverTimestamp()
        },
        { merge: true }
      );
      batch.update(adminDb.collection("tenants").doc(tenantId), {
        currentPlanId: plan.planId,
        subscriptionId,
        status: status === "suspended" ? "suspended" : "active",
        updatedAt: FieldValue5.serverTimestamp()
      });
      await batch.commit();
      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: tenantId,
        action: "platform.subscription_assigned",
        resourceType: "subscription",
        resourceId: subscriptionId,
        details: `Assigned ${plan.name} (${billingCycle}, ${status}) for ${days} days`
      });
      res.json({
        updated: true,
        tenantId,
        subscriptionId,
        planId: plan.planId,
        status,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to assign tenant subscription.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "assign_sub_error",
        requestId: req.requestId
      });
    }
  }
);
var handlePlanConfigUpdate = async (req, res) => {
  const parsed = AdminPlanUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid plan configuration payload.",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      requestId: req.requestId
    });
    return;
  }
  if (!adminDb || !req.platformAdmin) {
    res.status(503).json({
      error: "Database unavailable.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  const planIdParsed = PlanIdSchema.safeParse(String(req.params.planId || ""));
  if (!planIdParsed.success) {
    res.status(400).json({ error: "Invalid plan ID.", requestId: req.requestId });
    return;
  }
  const planId = planIdParsed.data;
  try {
    const plans = await ensureDefaultPlansSeeded();
    const existing = plans.find((p) => p.planId === planId);
    if (!existing) {
      res.status(404).json({ error: "Subscription plan not found.", requestId: req.requestId });
      return;
    }
    const updatedPlan = {
      ...existing,
      ...parsed.data,
      planId: existing.planId,
      limits: parsed.data.limits ? {
        maxBranches: parsed.data.limits.maxBranches,
        maxTerminals: parsed.data.limits.maxTerminals,
        maxStaff: parsed.data.limits.maxStaff,
        maxProducts: parsed.data.limits.maxProducts,
        ...parsed.data.limits.fairUseProductCap !== void 0 ? { fairUseProductCap: parsed.data.limits.fairUseProductCap } : {}
      } : existing.limits,
      features: parsed.data.features ? { ...existing.features, ...parsed.data.features } : existing.features
    };
    await adminDb.collection("plans").doc(planId).set(
      {
        ...updatedPlan,
        updatedAt: FieldValue5.serverTimestamp()
      },
      { merge: true }
    );
    await writePlatformAuditLog({
      actorUid: req.platformAdmin.uid,
      actorEmail: req.platformAdmin.email,
      action: "platform.plan_configured",
      resourceType: "plan",
      resourceId: planId,
      details: `Updated plan ${updatedPlan.name} (monthly=${updatedPlan.monthlyPriceMinor}, annual=${updatedPlan.annualPriceMinor})`
    });
    res.json({ plan: updatedPlan, requestId: req.requestId });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
      error: "Unable to update subscription plan.",
      code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "plan_update_error",
      requestId: req.requestId
    });
  }
};
platformAdminRouter.put("/platform/plans/:planId", handlePlanConfigUpdate);
platformAdminRouter.post("/platform/plans/:planId", handlePlanConfigUpdate);
platformAdminRouter.post(
  "/platform/overrides",
  async (req, res) => {
    const parsed = AdminOverrideCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid override payload.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const input = parsed.data;
    const overrideId = makeServerId("ovr");
    const isPermanent = Boolean(input.permanent);
    const expiresAt = isPermanent ? "2099-12-31T23:59:59.000Z" : new Date(Date.now() + input.durationDays * 864e5).toISOString();
    const overrideDoc = {
      overrideId,
      tenantId: input.tenantId,
      ...input.featureKey ? { featureKey: input.featureKey } : {},
      ...input.enabled !== void 0 ? { enabled: input.enabled } : {},
      ...input.limitOverrides ? { limitOverrides: input.limitOverrides } : {},
      reason: input.reason,
      expiresAt,
      status: "active",
      grantedBy: req.platformAdmin.uid,
      grantedByEmail: req.platformAdmin.email
    };
    try {
      await adminDb.collection("featureOverrides").doc(overrideId).set({
        ...overrideDoc,
        createdAt: FieldValue5.serverTimestamp(),
        updatedAt: FieldValue5.serverTimestamp()
      });
      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: input.tenantId,
        action: "platform.override_granted",
        resourceType: "featureOverride",
        resourceId: overrideId,
        details: `Set ${input.enabled === false ? "disabled" : "enabled"} override (${input.featureKey || "limits"}) ${isPermanent ? "permanently" : `for ${input.durationDays} days`}: ${input.reason}`
      });
      res.status(201).json({ override: overrideDoc, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to grant feature override.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "override_error",
        requestId: req.requestId
      });
    }
  }
);
var handleOverrideRevoke = async (req, res) => {
  if (!adminDb || !req.platformAdmin) {
    res.status(503).json({
      error: "Database unavailable.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  const overrideIdParsed = PlanIdSchema.safeParse(String(req.params.overrideId || ""));
  if (!overrideIdParsed.success) {
    res.status(400).json({ error: "Invalid override ID.", requestId: req.requestId });
    return;
  }
  const overrideId = overrideIdParsed.data;
  try {
    const ref = adminDb.collection("featureOverrides").doc(overrideId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: "Override not found.", requestId: req.requestId });
      return;
    }
    const data = snap.data();
    await ref.update({
      status: "revoked",
      updatedAt: FieldValue5.serverTimestamp()
    });
    await writePlatformAuditLog({
      actorUid: req.platformAdmin.uid,
      actorEmail: req.platformAdmin.email,
      targetTenantId: data.tenantId,
      action: "platform.override_revoked",
      resourceType: "featureOverride",
      resourceId: overrideId,
      details: `Revoked override ${overrideId}`
    });
    res.json({ revoked: true, overrideId, requestId: req.requestId });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
      error: "Unable to revoke override.",
      requestId: req.requestId
    });
  }
};
platformAdminRouter.patch("/platform/overrides/:overrideId/revoke", handleOverrideRevoke);
platformAdminRouter.post("/platform/overrides/:overrideId/revoke", handleOverrideRevoke);
var handleTicketUpdate = async (req, res) => {
  const parsed = AdminTicketUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid ticket update payload.", requestId: req.requestId });
    return;
  }
  if (!adminDb || !req.platformAdmin) {
    res.status(503).json({
      error: "Database unavailable.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  const ticketIdParsed = PlanIdSchema.safeParse(String(req.params.ticketId || ""));
  if (!ticketIdParsed.success) {
    res.status(400).json({ error: "Invalid ticket ID.", requestId: req.requestId });
    return;
  }
  const ticketId = ticketIdParsed.data;
  try {
    const ref = adminDb.collection("supportTickets").doc(ticketId);
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: "Support ticket not found.", requestId: req.requestId });
      return;
    }
    const ticket = snap.data();
    await ref.update({
      ...parsed.data.status ? { status: parsed.data.status } : {},
      ...parsed.data.priority ? { priority: parsed.data.priority } : {},
      ...parsed.data.adminNotes !== void 0 ? { adminNotes: parsed.data.adminNotes } : {},
      assignedTo: req.platformAdmin.email || req.platformAdmin.uid,
      updatedAt: FieldValue5.serverTimestamp()
    });
    await writePlatformAuditLog({
      actorUid: req.platformAdmin.uid,
      actorEmail: req.platformAdmin.email,
      targetTenantId: ticket.tenantId,
      action: "platform.ticket_updated",
      resourceType: "supportTicket",
      resourceId: ticketId,
      details: `Updated ticket ${ticketId}: ${Object.keys(parsed.data).join(", ")}`
    });
    res.json({ updated: true, ticketId, requestId: req.requestId });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
      error: "Unable to update support ticket.",
      requestId: req.requestId
    });
  }
};
platformAdminRouter.patch("/platform/support-tickets/:ticketId", handleTicketUpdate);
platformAdminRouter.post("/platform/support-tickets/:ticketId", handleTicketUpdate);
platformAdminRouter.post(
  "/platform/renewals/sweep",
  async (req, res) => {
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    try {
      const [plans, subsSnap] = await Promise.all([
        ensureDefaultPlansSeeded(),
        adminDb.collection("subscriptions").get()
      ]);
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const todayKey = nowIso.slice(0, 10);
      let transitioned = 0;
      let remindersSent = 0;
      for (const d of subsSnap.docs) {
        const sub = d.data();
        const plan = getPlanById(sub.planId, plans);
        const lifecycle = resolveSubscriptionLifecycle(sub, plan);
        if (lifecycle.effectiveStatus !== sub.status) {
          await d.ref.update({
            status: lifecycle.effectiveStatus,
            ...lifecycle.effectiveStatus === "grace_period" && !sub.gracePeriodEndsAt ? {
              gracePeriodEndsAt: new Date(
                Date.now() + plan.gracePeriodDays * 864e5
              ).toISOString()
            } : {},
            updatedAt: FieldValue5.serverTimestamp()
          });
          transitioned += 1;
        }
        if (lifecycle.renewalWarning && (!sub.lastRenewalReminderAt || !sub.lastRenewalReminderAt.startsWith(todayKey))) {
          const notifId = makeServerId("notif");
          await adminDb.collection("notifications").doc(notifId).set({
            notificationId: notifId,
            organizationId: sub.tenantId,
            type: "system_alert",
            title: lifecycle.effectiveStatus === "grace_period" ? "Urgent: Subscription Payment Grace Period" : lifecycle.effectiveStatus === "expired" ? "Subscription Expired \u2014 Renewal Required" : `Renewal Reminder: ${plan.name} Plan`,
            message: lifecycle.effectiveStatus === "expired" ? `Your ${plan.name} subscription has expired. Renew via Paystack / Mobile Money to resume POS operations.` : lifecycle.inGracePeriod ? `Grace period active (${lifecycle.graceDaysRemaining ?? 0} day(s) remaining). Complete payment in Plan & Billing.` : `Your ${plan.name} period renews in ${lifecycle.daysRemaining ?? 0} day(s).`,
            readBy: [],
            createdAt: FieldValue5.serverTimestamp()
          });
          await d.ref.update({
            lastRenewalReminderAt: nowIso,
            updatedAt: FieldValue5.serverTimestamp()
          });
          remindersSent += 1;
        }
      }
      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        action: "platform.renewals_swept",
        resourceType: "subscription",
        resourceId: todayKey,
        details: `Renewal sweep processed ${subsSnap.size} subscriptions: ${transitioned} status transition(s), ${remindersSent} reminder(s).`
      });
      res.json({
        processed: subsSnap.size,
        transitioned,
        remindersSent,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to sweep subscription renewals.",
        requestId: req.requestId
      });
    }
  }
);
async function commitAdminDeletes(refs) {
  if (!adminDb || refs.length === 0) return 0;
  let deleted = 0;
  for (let i = 0; i < refs.length; i += 400) {
    const chunk = refs.slice(i, i + 400);
    const batch = adminDb.batch();
    for (const ref of chunk) {
      batch.delete(ref);
    }
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}
async function deleteAdminCollectionDocs(params) {
  if (!adminDb) return 0;
  const colRef = adminDb.collection(params.collectionName);
  const snap = params.filterField && params.filterValue ? await colRef.where(params.filterField, "==", params.filterValue).get() : await colRef.get();
  const targetDocs = snap.docs.filter((d) => {
    if (!params.preserveTenantId) return true;
    const data = d.data();
    const scopeVal = params.tenantScopeField ? data[params.tenantScopeField] : void 0;
    return scopeVal !== params.preserveTenantId && d.id !== params.preserveTenantId;
  });
  if (targetDocs.length === 0) return 0;
  let deleted = 0;
  const subColName = PARENT_SUBCOLLECTIONS[params.collectionName];
  if (subColName) {
    const subRefs = [];
    for (const parentDoc of targetDocs) {
      const subSnap = await parentDoc.ref.collection(subColName).get();
      for (const sd of subSnap.docs) {
        subRefs.push(sd.ref);
      }
    }
    deleted += await commitAdminDeletes(subRefs);
  }
  deleted += await commitAdminDeletes(targetDocs.map((d) => d.ref));
  return deleted;
}
platformAdminRouter.get(
  "/platform/tenants/:tenantId/inspection",
  async (req, res) => {
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ""));
    if (!tenantIdParsed.success) {
      res.status(400).json({ error: "Invalid tenant ID.", requestId: req.requestId });
      return;
    }
    const tenantId = tenantIdParsed.data;
    try {
      const [tenantSnap, orgSnap] = await Promise.all([
        adminDb.collection("tenants").doc(tenantId).get(),
        adminDb.collection("organizations").doc(tenantId).get()
      ]);
      const breakdown = {};
      let operational = 0;
      let catalog = 0;
      let identity = 0;
      let saas = 0;
      const countGroup = async (cols, field) => {
        let sum = 0;
        const snaps = await Promise.all(
          cols.map(async (c) => ({
            col: c,
            snap: await adminDb.collection(c).where(field, "==", tenantId).count().get()
          }))
        );
        for (const item of snaps) {
          const count = item.snap.data().count;
          if (count > 0) breakdown[item.col] = count;
          sum += count;
        }
        return sum;
      };
      const [opCount, catCount, idCount, saasCount, usersSnap] = await Promise.all([
        countGroup(TENANT_OPERATIONAL_ORG_COLLECTIONS, "organizationId"),
        countGroup(TENANT_CATALOG_ORG_COLLECTIONS, "organizationId"),
        countGroup(TENANT_IDENTITY_ORG_COLLECTIONS, "organizationId"),
        countGroup(TENANT_SAAS_TENANTID_COLLECTIONS, "tenantId"),
        adminDb.collection("users").where("organizationId", "==", tenantId).count().get()
      ]);
      operational = opCount;
      catalog = catCount;
      identity = idCount;
      saas = saasCount;
      const users = usersSnap.data().count;
      if (users > 0) breakdown.users = users;
      const tenantData = tenantSnap.exists ? tenantSnap.data() : null;
      let domainMapping = null;
      const currentDomain = normalizeCustomDomain(tenantData?.customDomain || "");
      if (currentDomain && isValidCustomDomain(currentDomain)) {
        const domainSnap = await adminDb.collection("domains").doc(currentDomain).get();
        if (domainSnap.exists) {
          const d = domainSnap.data();
          if (d.tenantId === tenantId) {
            domainMapping = {
              hostname: d.hostname,
              status: d.status,
              verificationRecordHost: getVerificationRecordHost(d.hostname),
              verificationToken: d.verificationToken,
              verifiedAt: d.verifiedAt
            };
          }
        }
      }
      res.json({
        tenant: tenantData,
        organization: orgSnap.exists ? orgSnap.data() : null,
        domainMapping,
        counts: {
          operational,
          catalog,
          identity,
          saas,
          users,
          total: operational + catalog + identity + saas + users,
          breakdown
        },
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to inspect tenant records.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "inspect_error",
        requestId: req.requestId
      });
    }
  }
);
var handleTenantEdit = async (req, res) => {
  const parsed = AdminTenantUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid tenant update payload.",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      requestId: req.requestId
    });
    return;
  }
  if (!adminDb || !req.platformAdmin) {
    res.status(503).json({
      error: "Database unavailable.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ""));
  if (!tenantIdParsed.success) {
    res.status(400).json({ error: "Invalid tenant ID.", requestId: req.requestId });
    return;
  }
  const tenantId = tenantIdParsed.data;
  const input = parsed.data;
  let normalizedDomain;
  if (input.customDomain !== void 0) {
    const raw = input.customDomain.trim();
    if (raw === "") {
      normalizedDomain = "";
    } else {
      const candidate = normalizeCustomDomain(raw);
      if (isReservedPlatformHost(candidate)) {
        res.status(400).json({
          error: "This hostname is reserved and cannot be assigned as a custom domain.",
          requestId: req.requestId
        });
        return;
      }
      if (!isValidCustomDomain(candidate)) {
        res.status(400).json({
          error: "Enter a valid domain name such as pos.retailer.com (no paths or ports).",
          requestId: req.requestId
        });
        return;
      }
      normalizedDomain = candidate;
    }
  }
  let previousDomainToInvalidate = "";
  let nextDomainToInvalidate = "";
  let domainConflict = false;
  let notFound = false;
  try {
    const tenantRef = adminDb.collection("tenants").doc(tenantId);
    const orgRef = adminDb.collection("organizations").doc(tenantId);
    await adminDb.runTransaction(async (tx) => {
      const [tenantSnap, orgSnap] = await Promise.all([tx.get(tenantRef), tx.get(orgRef)]);
      if (!tenantSnap.exists && !orgSnap.exists) {
        notFound = true;
        return;
      }
      const currentTenant = tenantSnap.exists ? tenantSnap.data() : null;
      const oldDomain = normalizeCustomDomain(currentTenant?.customDomain || "");
      previousDomainToInvalidate = oldDomain;
      if (normalizedDomain !== void 0 && tenantSnap.exists) {
        nextDomainToInvalidate = normalizedDomain;
        if (normalizedDomain !== oldDomain) {
          const newDomainRef = normalizedDomain ? adminDb.collection("domains").doc(normalizedDomain) : null;
          const oldDomainRef = oldDomain ? adminDb.collection("domains").doc(oldDomain) : null;
          const [newDomainSnap, oldDomainSnap] = await Promise.all([
            newDomainRef ? tx.get(newDomainRef) : Promise.resolve(null),
            oldDomainRef ? tx.get(oldDomainRef) : Promise.resolve(null)
          ]);
          if (newDomainSnap && newDomainSnap.exists) {
            const existingMapping = newDomainSnap.data();
            if (existingMapping.tenantId && existingMapping.tenantId !== tenantId) {
              domainConflict = true;
              return;
            }
          }
          if (newDomainRef) {
            tx.set(newDomainRef, {
              hostname: normalizedDomain,
              tenantId,
              organizationId: tenantId,
              status: "pending",
              verificationToken: generateDomainVerificationToken(),
              createdAt: FieldValue5.serverTimestamp(),
              updatedAt: FieldValue5.serverTimestamp()
            });
          }
          if (oldDomainRef && oldDomainSnap && oldDomainSnap.exists) {
            const oldMapping = oldDomainSnap.data();
            if (oldMapping.tenantId === tenantId) {
              tx.delete(oldDomainRef);
            }
          }
        }
      }
      if (tenantSnap.exists && currentTenant) {
        const tenantUpdate = {
          updatedAt: FieldValue5.serverTimestamp()
        };
        if (input.businessName !== void 0) tenantUpdate.businessName = input.businessName;
        if (input.ownerEmail !== void 0) tenantUpdate.ownerEmail = input.ownerEmail.toLowerCase();
        if (input.contactPhone !== void 0) {
          tenantUpdate.contactPhone = input.contactPhone || FieldValue5.delete();
        }
        if (input.country !== void 0) tenantUpdate.country = input.country;
        if (input.currency !== void 0) tenantUpdate.currency = input.currency.toUpperCase();
        if (input.currencySymbol !== void 0) tenantUpdate.currencySymbol = input.currencySymbol;
        if (input.status !== void 0) {
          tenantUpdate.status = input.status;
          tenantUpdate.suspensionReason = input.status === "suspended" ? input.suspensionReason || "Suspended by Platform Administrator." : FieldValue5.delete();
        } else if (input.suspensionReason !== void 0) {
          tenantUpdate.suspensionReason = input.suspensionReason || FieldValue5.delete();
        }
        if (input.deploymentMode !== void 0) tenantUpdate.deploymentMode = input.deploymentMode;
        if (normalizedDomain !== void 0) {
          tenantUpdate.customDomain = normalizedDomain ? normalizedDomain : FieldValue5.delete();
        }
        if (input.branding !== void 0) {
          const currentBranding = currentTenant.branding || {};
          const safePrimaryColor = input.branding.primaryColor !== void 0 ? sanitizeHexColor(input.branding.primaryColor) : void 0;
          tenantUpdate.branding = {
            ...currentBranding,
            ...safePrimaryColor ? { primaryColor: safePrimaryColor } : {},
            ...input.branding.logoUrl !== void 0 ? { logoUrl: input.branding.logoUrl } : {},
            ...input.branding.receiptTagline !== void 0 ? { receiptTagline: input.branding.receiptTagline } : {}
          };
        }
        tx.update(tenantRef, tenantUpdate);
      }
      if (orgSnap.exists) {
        const orgUpdate = {
          updatedAt: FieldValue5.serverTimestamp()
        };
        if (input.businessName !== void 0) orgUpdate.businessName = input.businessName;
        if (input.ownerEmail !== void 0) orgUpdate.email = input.ownerEmail.toLowerCase();
        if (input.contactPhone !== void 0) {
          orgUpdate.phone = input.contactPhone || FieldValue5.delete();
        }
        if (input.registrationNumber !== void 0) {
          orgUpdate.registrationNumber = input.registrationNumber || FieldValue5.delete();
        }
        if (input.address !== void 0) {
          orgUpdate.address = input.address || FieldValue5.delete();
        }
        if (input.country !== void 0) orgUpdate.country = input.country;
        if (input.currency !== void 0) orgUpdate.currency = input.currency.toUpperCase();
        if (input.currencySymbol !== void 0) orgUpdate.currencySymbol = input.currencySymbol;
        if (input.timezone !== void 0) orgUpdate.timezone = input.timezone;
        if (input.defaultTaxRateBps !== void 0) {
          orgUpdate.defaultTaxRateBps = input.defaultTaxRateBps;
        }
        if (input.taxLabel !== void 0) {
          orgUpdate.taxLabel = input.taxLabel || FieldValue5.delete();
        }
        if (input.allowNegativeInventory !== void 0) {
          orgUpdate.allowNegativeInventory = input.allowNegativeInventory;
        }
        if (input.status !== void 0) orgUpdate.status = input.status;
        tx.update(orgRef, orgUpdate);
      }
    });
    if (notFound) {
      res.status(404).json({ error: "Tenant not found.", requestId: req.requestId });
      return;
    }
    if (domainConflict) {
      res.status(409).json({
        error: "This custom domain is already claimed by another tenant.",
        requestId: req.requestId
      });
      return;
    }
    invalidateDomainCache(previousDomainToInvalidate);
    invalidateDomainCache(nextDomainToInvalidate);
    await writePlatformAuditLog({
      actorUid: req.platformAdmin.uid,
      actorEmail: req.platformAdmin.email,
      targetTenantId: tenantId,
      action: "platform.tenant_edited",
      resourceType: "tenant",
      resourceId: tenantId,
      details: `Updated tenant details (${Object.keys(input).join(", ")})`
    });
    res.json({ updated: true, tenantId, requestId: req.requestId });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
      error: "Unable to update tenant details.",
      code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "tenant_edit_error",
      requestId: req.requestId
    });
  }
};
platformAdminRouter.patch("/platform/tenants/:tenantId", handleTenantEdit);
platformAdminRouter.post("/platform/tenants/:tenantId/edit", handleTenantEdit);
platformAdminRouter.post(
  "/platform/tenants/:tenantId/domain/verify",
  async (req, res) => {
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ""));
    if (!tenantIdParsed.success) {
      res.status(400).json({ error: "Invalid tenant ID.", requestId: req.requestId });
      return;
    }
    const tenantId = tenantIdParsed.data;
    try {
      const tenantSnap = await adminDb.collection("tenants").doc(tenantId).get();
      if (!tenantSnap.exists) {
        res.status(404).json({ error: "Tenant not found.", requestId: req.requestId });
        return;
      }
      const tenant = tenantSnap.data();
      const hostname = normalizeCustomDomain(tenant.customDomain || "");
      if (!hostname || !isValidCustomDomain(hostname)) {
        res.status(400).json({
          error: "No valid custom domain is configured for this tenant.",
          requestId: req.requestId
        });
        return;
      }
      const domainRef = adminDb.collection("domains").doc(hostname);
      const domainSnap = await domainRef.get();
      if (!domainSnap.exists) {
        res.status(404).json({
          error: "Domain registry entry not found. Save the tenant custom domain first.",
          requestId: req.requestId
        });
        return;
      }
      const mapping = domainSnap.data();
      if (mapping.tenantId !== tenantId) {
        res.status(409).json({
          error: "This domain belongs to a different tenant.",
          requestId: req.requestId
        });
        return;
      }
      const result = await verifyDomainDnsTxt(hostname, mapping.verificationToken);
      if (!result.verified) {
        res.status(422).json({
          verified: false,
          hostname,
          recordHost: result.recordHost,
          error: result.error || "DNS TXT verification failed.",
          requestId: req.requestId
        });
        return;
      }
      await domainRef.update({
        status: "verified",
        verifiedAt: FieldValue5.serverTimestamp(),
        updatedAt: FieldValue5.serverTimestamp()
      });
      invalidateDomainCache(hostname);
      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: tenantId,
        action: "platform.domain_verified",
        resourceType: "domain",
        resourceId: hostname,
        details: `Verified custom domain DNS ownership for ${hostname}.`
      });
      res.json({
        verified: true,
        hostname,
        status: "verified",
        recordHost: result.recordHost,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to verify custom domain.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "domain_verify_error",
        requestId: req.requestId
      });
    }
  }
);
platformAdminRouter.post(
  "/platform/tenants/:tenantId/clean-data",
  async (req, res) => {
    const parsed = AdminTenantCleanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid tenant clean payload.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ""));
    if (!tenantIdParsed.success) {
      res.status(400).json({ error: "Invalid tenant ID.", requestId: req.requestId });
      return;
    }
    const tenantId = tenantIdParsed.data;
    const { scope } = parsed.data;
    try {
      const collections = scope === "all_data" ? [...TENANT_OPERATIONAL_ORG_COLLECTIONS, ...TENANT_CATALOG_ORG_COLLECTIONS] : [...TENANT_OPERATIONAL_ORG_COLLECTIONS];
      let deletedDocs = 0;
      let collectionsAffected = 0;
      for (const col of collections) {
        const count = await deleteAdminCollectionDocs({
          collectionName: col,
          filterField: "organizationId",
          filterValue: tenantId
        });
        if (count > 0) collectionsAffected += 1;
        deletedDocs += count;
      }
      if (scope === "all_data") {
        const usageRef = adminDb.collection("usageTracking").doc(tenantId);
        const usageSnap = await usageRef.get();
        if (usageSnap.exists) {
          await usageRef.update({
            productCount: 0,
            updatedAt: FieldValue5.serverTimestamp()
          });
        }
      }
      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: tenantId,
        action: "platform.tenant_data_cleaned",
        resourceType: "tenant",
        resourceId: tenantId,
        details: `Cleaned tenant data (${scope}) \u2014 removed ${deletedDocs} document(s) across ${collectionsAffected} collection(s).`
      });
      res.json({
        deletedDocs,
        collectionsAffected,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to clean tenant data.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "tenant_clean_error",
        requestId: req.requestId
      });
    }
  }
);
var handleDeleteTenant = async (req, res) => {
  if (!adminDb || !req.platformAdmin) {
    res.status(503).json({
      error: "Database unavailable.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ""));
  if (!tenantIdParsed.success) {
    res.status(400).json({ error: "Invalid tenant ID.", requestId: req.requestId });
    return;
  }
  const tenantId = tenantIdParsed.data;
  try {
    let deletedDocs = 0;
    let collectionsAffected = 0;
    let reassignedUsers = 0;
    let deletedUsers = 0;
    for (const col of [
      ...TENANT_OPERATIONAL_ORG_COLLECTIONS,
      ...TENANT_CATALOG_ORG_COLLECTIONS,
      ...TENANT_IDENTITY_ORG_COLLECTIONS
    ]) {
      const count = await deleteAdminCollectionDocs({
        collectionName: col,
        filterField: "organizationId",
        filterValue: tenantId
      });
      if (count > 0) collectionsAffected += 1;
      deletedDocs += count;
    }
    for (const col of TENANT_SAAS_TENANTID_COLLECTIONS) {
      const count = await deleteAdminCollectionDocs({
        collectionName: col,
        filterField: "tenantId",
        filterValue: tenantId
      });
      if (count > 0) collectionsAffected += 1;
      deletedDocs += count;
    }
    const usersSnap = await adminDb.collection("users").where("organizationId", "==", tenantId).get();
    for (const userDoc of usersSnap.docs) {
      const userData = userDoc.data();
      const otherMembershipsSnap = await adminDb.collection("tenantMemberships").where("uid", "==", userData.uid).get();
      const fallbackMembership = otherMembershipsSnap.docs.map((m) => m.data()).find((m) => m.tenantId !== tenantId && m.status === "active");
      if (fallbackMembership) {
        await userDoc.ref.update({
          organizationId: fallbackMembership.tenantId,
          roleId: fallbackMembership.roleId,
          branchIds: fallbackMembership.branchIds,
          defaultBranchId: fallbackMembership.defaultBranchId,
          updatedAt: FieldValue5.serverTimestamp()
        });
        reassignedUsers += 1;
      } else {
        await userDoc.ref.delete();
        deletedUsers += 1;
        deletedDocs += 1;
      }
    }
    const domainSnaps = await adminDb.collection("domains").where("tenantId", "==", tenantId).get();
    for (const d of domainSnaps.docs) {
      await d.ref.delete();
      invalidateDomainCache(d.id);
      deletedDocs += 1;
      collectionsAffected += 1;
    }
    const rootRefs = [
      adminDb.collection("usageTracking").doc(tenantId),
      adminDb.collection("organizations").doc(tenantId),
      adminDb.collection("tenants").doc(tenantId)
    ];
    for (const r of rootRefs) {
      const snap = await r.get();
      if (snap.exists) {
        await r.delete();
        deletedDocs += 1;
        collectionsAffected += 1;
      }
    }
    await writePlatformAuditLog({
      actorUid: req.platformAdmin.uid,
      actorEmail: req.platformAdmin.email,
      targetTenantId: tenantId,
      action: "platform.tenant_deleted",
      resourceType: "tenant",
      resourceId: tenantId,
      details: `Permanently deleted tenant ${tenantId} (${deletedDocs} docs removed, ${reassignedUsers} users reassigned, ${deletedUsers} users removed).`
    });
    res.json({
      deletedDocs,
      reassignedUsers,
      deletedUsers,
      collectionsAffected,
      requestId: req.requestId
    });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
      error: "Unable to delete tenant.",
      code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "tenant_delete_error",
      requestId: req.requestId
    });
  }
};
platformAdminRouter.delete("/platform/tenants/:tenantId", handleDeleteTenant);
platformAdminRouter.post("/platform/tenants/:tenantId/delete", handleDeleteTenant);
platformAdminRouter.get(
  "/platform/database/stats",
  async (req, res) => {
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    try {
      const [
        tenantsSnap,
        orgsSnap,
        usersSnap,
        productsSnap,
        salesSnap,
        auditSnap,
        platformAuditSnap,
        subsSnap
      ] = await Promise.all([
        adminDb.collection("tenants").get(),
        adminDb.collection("organizations").count().get(),
        adminDb.collection("users").count().get(),
        adminDb.collection("products").get(),
        adminDb.collection("sales").get(),
        adminDb.collection("auditLogs").count().get(),
        adminDb.collection("platformAuditLogs").count().get(),
        adminDb.collection("subscriptions").get()
      ]);
      const validOrgIds = new Set(tenantsSnap.docs.map((d) => d.id));
      let orphanedDocs = 0;
      for (const p of productsSnap.docs) {
        if (!validOrgIds.has(String(p.get("organizationId") || ""))) orphanedDocs += 1;
      }
      for (const s of salesSnap.docs) {
        if (!validOrgIds.has(String(s.get("organizationId") || ""))) orphanedDocs += 1;
      }
      for (const sub of subsSnap.docs) {
        if (!validOrgIds.has(String(sub.get("tenantId") || ""))) orphanedDocs += 1;
      }
      const counts = {
        tenants: tenantsSnap.size,
        organizations: orgsSnap.data().count,
        users: usersSnap.data().count,
        products: productsSnap.size,
        sales: salesSnap.size,
        auditLogs: auditSnap.data().count,
        platformAuditLogs: platformAuditSnap.data().count,
        orphanedDocs,
        totalEstimatedDocs: tenantsSnap.size + orgsSnap.data().count + usersSnap.data().count + productsSnap.size + salesSnap.size + auditSnap.data().count + platformAuditSnap.data().count + subsSnap.size
      };
      res.json({ stats: counts, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to load database stats.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "db_stats_error",
        requestId: req.requestId
      });
    }
  }
);
platformAdminRouter.post(
  "/platform/database/clean",
  async (req, res) => {
    const parsed = AdminDatabaseCleanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid database cleanup payload.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: "Database unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const { mode, preserveTenantId } = parsed.data;
    try {
      let deletedDocs = 0;
      let collectionsAffected = 0;
      if (mode === "orphans_and_stale") {
        const [tenantsSnap, orgsSnap] = await Promise.all([
          adminDb.collection("tenants").get(),
          adminDb.collection("organizations").get()
        ]);
        const validIds = /* @__PURE__ */ new Set([
          ...tenantsSnap.docs.map((d) => d.id),
          ...orgsSnap.docs.map((d) => d.id)
        ]);
        for (const col of [
          ...TENANT_OPERATIONAL_ORG_COLLECTIONS,
          ...TENANT_CATALOG_ORG_COLLECTIONS,
          ...TENANT_IDENTITY_ORG_COLLECTIONS
        ]) {
          const snap = await adminDb.collection(col).get();
          const orphanRefs = snap.docs.filter((d) => !validIds.has(String(d.get("organizationId") || ""))).map((d) => d.ref);
          if (orphanRefs.length > 0) {
            const subColName = PARENT_SUBCOLLECTIONS[col];
            if (subColName) {
              for (const ref of orphanRefs) {
                const subSnap = await ref.collection(subColName).get();
                deletedDocs += await commitAdminDeletes(subSnap.docs.map((sd) => sd.ref));
              }
            }
            deletedDocs += await commitAdminDeletes(orphanRefs);
            collectionsAffected += 1;
          }
        }
        for (const col of TENANT_SAAS_TENANTID_COLLECTIONS) {
          const snap = await adminDb.collection(col).get();
          const orphanRefs = snap.docs.filter((d) => !validIds.has(String(d.get("tenantId") || ""))).map((d) => d.ref);
          if (orphanRefs.length > 0) {
            deletedDocs += await commitAdminDeletes(orphanRefs);
            collectionsAffected += 1;
          }
        }
        for (const col of ["idempotencyKeys", "notifications", "webhookDeliveries"]) {
          const removed = await deleteAdminCollectionDocs({ collectionName: col });
          if (removed > 0) {
            deletedDocs += removed;
            collectionsAffected += 1;
          }
        }
      } else if (mode === "operational_all_tenants") {
        for (const col of TENANT_OPERATIONAL_ORG_COLLECTIONS) {
          const removed = await deleteAdminCollectionDocs({
            collectionName: col,
            preserveTenantId,
            tenantScopeField: "organizationId"
          });
          if (removed > 0) {
            deletedDocs += removed;
            collectionsAffected += 1;
          }
        }
      } else if (mode === "full_wipe") {
        const allOrgScoped = [
          ...TENANT_OPERATIONAL_ORG_COLLECTIONS,
          ...TENANT_CATALOG_ORG_COLLECTIONS,
          ...TENANT_IDENTITY_ORG_COLLECTIONS
        ];
        for (const col of allOrgScoped) {
          const removed = await deleteAdminCollectionDocs({
            collectionName: col,
            preserveTenantId,
            tenantScopeField: "organizationId"
          });
          if (removed > 0) {
            deletedDocs += removed;
            collectionsAffected += 1;
          }
        }
        for (const col of TENANT_SAAS_TENANTID_COLLECTIONS) {
          const removed = await deleteAdminCollectionDocs({
            collectionName: col,
            preserveTenantId,
            tenantScopeField: "tenantId"
          });
          if (removed > 0) {
            deletedDocs += removed;
            collectionsAffected += 1;
          }
        }
        for (const col of ["usageTracking", "organizations", "tenants", "users", "platformAuditLogs"]) {
          const snap = await adminDb.collection(col).get();
          const refs = snap.docs.filter((d) => {
            if (!preserveTenantId) return true;
            const data = d.data();
            if (col === "users") {
              return data.organizationId !== preserveTenantId;
            }
            return d.id !== preserveTenantId && data.tenantId !== preserveTenantId && data.organizationId !== preserveTenantId;
          }).map((d) => d.ref);
          if (refs.length > 0) {
            deletedDocs += await commitAdminDeletes(refs);
            collectionsAffected += 1;
          }
        }
      }
      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: preserveTenantId,
        action: "platform.database_cleaned",
        resourceType: "database",
        resourceId: mode,
        details: `Database clean (${mode}${preserveTenantId ? `, preserved ${preserveTenantId}` : ""}) removed ${deletedDocs} document(s) across ${collectionsAffected} collection(s).`
      });
      res.json({
        deletedDocs,
        collectionsAffected,
        ...preserveTenantId ? { preservedTenantId: preserveTenantId } : {},
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to clean platform database.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "db_clean_error",
        requestId: req.requestId
      });
    }
  }
);

// server/routes/saasApi.ts
import { Router as Router7 } from "express";
import { FieldValue as FieldValue6 } from "firebase-admin/firestore";

// src/lib/multiLocationInventory.ts
var PRESET_LOCATION_TYPES = [
  {
    value: "main_warehouse",
    label: "Main Warehouse",
    shortTag: "WH-MAIN",
    isWarehouse: true,
    defaultSellable: true,
    defaultCodePrefix: "WH"
  },
  {
    value: "secondary_warehouse",
    label: "Secondary Warehouse",
    shortTag: "WH-SEC",
    isWarehouse: true,
    defaultSellable: false,
    defaultCodePrefix: "WHS"
  },
  {
    value: "distribution_centre",
    label: "Distribution Centre",
    shortTag: "DC",
    isWarehouse: true,
    defaultSellable: false,
    defaultCodePrefix: "DC"
  },
  {
    value: "retail_store",
    label: "Retail Store",
    shortTag: "RET",
    isWarehouse: false,
    defaultSellable: true,
    defaultCodePrefix: "RET"
  },
  {
    value: "sales_floor",
    label: "Sales Floor",
    shortTag: "FLR",
    isWarehouse: false,
    defaultSellable: true,
    defaultCodePrefix: "FLR"
  },
  {
    value: "stockroom",
    label: "Stockroom",
    shortTag: "STK",
    isWarehouse: false,
    defaultSellable: false,
    defaultCodePrefix: "STK"
  },
  {
    value: "cold_room",
    label: "Cold Room",
    shortTag: "CLD",
    isWarehouse: false,
    defaultSellable: false,
    defaultCodePrefix: "CLD"
  },
  {
    value: "storage_room",
    label: "Storage Room",
    shortTag: "STR",
    isWarehouse: false,
    defaultSellable: false,
    defaultCodePrefix: "STR"
  },
  {
    value: "other",
    label: "Other / Custom",
    shortTag: "OTH",
    isWarehouse: false,
    defaultSellable: false,
    defaultCodePrefix: "LOC"
  }
];
function getDefaultLocationId(branchId) {
  const safe = branchId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96);
  return `loc_${safe}_default`;
}
function generateLocationCode(branchCode, locationType, existingCodes) {
  const prefixBranch = (branchCode || "BR").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "BR";
  const typeMeta = PRESET_LOCATION_TYPES.find((t) => t.value === locationType);
  const typePrefix = typeMeta?.defaultCodePrefix || "LOC";
  const normalizedSet = new Set(existingCodes.map((c) => c.trim().toUpperCase()));
  for (let i = 1; i <= 999; i += 1) {
    const candidate = `${prefixBranch}-${typePrefix}-${String(i).padStart(2, "0")}`;
    if (!normalizedSet.has(candidate)) {
      return candidate;
    }
  }
  return `${prefixBranch}-${typePrefix}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

// server/routes/saasApi.ts
var saasRouter = Router7();
saasRouter.get("/system/deployment-mode", (req, res) => {
  const cfg = getDeploymentRuntimeConfig();
  res.json({
    deploymentMode: cfg.deploymentMode,
    dedicatedTenantId: cfg.dedicatedTenantId,
    paystackConfigured: cfg.paystackConfigured,
    emailConfigured: cfg.emailConfigured,
    requestId: req.requestId
  });
});
saasRouter.post(
  "/tenants/register",
  requireFirebaseAuth,
  async (req, res) => {
    const parsed = TenantRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid tenant registration payload.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb || !req.authUser || isAdminFirestoreUnavailable()) {
      res.status(503).json({
        error: "Server database access is unavailable.",
        code: "admin_sdk_iam_required",
        requestId: req.requestId
      });
      return;
    }
    const deployment = getDeploymentRuntimeConfig();
    if (deployment.deploymentMode === "dedicated" && deployment.dedicatedTenantId) {
      res.status(403).json({
        error: "Self-service multi-tenant registration is disabled on dedicated single-tenant deployments.",
        requestId: req.requestId
      });
      return;
    }
    const input = parsed.data;
    const uid = req.authUser.uid;
    const authEmailLower = (req.authUser.email || "").trim().toLowerCase();
    const ownerEmail = input.email?.trim() || req.authUser.email || "";
    try {
      const [paSnap, existingUserSnap] = await withAdminTimeout(
        Promise.all([
          !isConfiguredPlatformAdminEmail(req.authUser.email) && req.authUser.emailVerified ? adminDb.collection("platformAdmins").doc(uid).get() : Promise.resolve(null),
          adminDb.collection("users").doc(uid).get()
        ]),
        2500
      );
      let isPlatformAdminCaller = req.authUser.emailVerified && isConfiguredPlatformAdminEmail(req.authUser.email);
      if (!isPlatformAdminCaller && paSnap?.exists && paSnap.data()?.isActive === true) {
        isPlatformAdminCaller = true;
      }
      if (!isPlatformAdminCaller) {
        if (existingUserSnap.exists) {
          const userData = existingUserSnap.data();
          let isAuthorizedOwner = false;
          if (userData.accountStatus === "active" && userData.roleId) {
            const roleSnap = await withAdminTimeout(
              adminDb.collection("roles").doc(userData.roleId).get(),
              2500
            );
            const roleData = roleSnap.exists ? roleSnap.data() : null;
            if (roleData?.scope === "organization" && roleData.isActive === true) {
              isAuthorizedOwner = true;
            }
          }
          if (!isAuthorizedOwner) {
            const ownerMemberships = await withAdminTimeout(
              adminDb.collection("tenantMemberships").where("uid", "==", uid).where("status", "==", "active").where("isOwner", "==", true).limit(1).get(),
              2500
            );
            if (!ownerMemberships.empty) {
              isAuthorizedOwner = true;
            }
          }
          if (!isAuthorizedOwner) {
            res.status(403).json({
              error: "Only Business Owners (Super Admins) or Platform Administrators can create a new business.",
              requestId: req.requestId
            });
            return;
          }
        } else if (authEmailLower) {
          const pendingInvites = await withAdminTimeout(
            adminDb.collection("invitations").where("email", "==", authEmailLower).where("status", "==", "pending").limit(1).get(),
            2500
          );
          if (!pendingInvites.empty) {
            res.status(403).json({
              error: "Invited staff accounts cannot create a separate business. Accept your staff invitation to continue.",
              requestId: req.requestId
            });
            return;
          }
        }
      }
    } catch (authErr) {
      if (isAdminFirestorePermissionError(authErr)) {
        res.status(503).json({
          error: "Server database access is unavailable.",
          code: "admin_sdk_iam_required",
          requestId: req.requestId
        });
        return;
      }
      res.status(500).json({
        error: "Unable to verify business creation authorization.",
        requestId: req.requestId
      });
      return;
    }
    const organizationId = makeServerId("org");
    const branchId = makeServerId("br");
    const terminalId = makeServerId("term");
    const settingId = makeServerId("set");
    const subscriptionId = makeServerId("sub");
    const membershipId = `${organizationId}_${uid}`;
    const superAdminRoleId = `${organizationId}_role_super_admin`;
    try {
      const plans = await ensureDefaultPlansSeeded();
      const selectedPlan = getPlanById(input.planId, plans);
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const trialDays = selectedPlan.trialDays > 0 ? selectedPlan.trialDays : 14;
      const trialEndsAt = new Date(nowMs + trialDays * 864e5).toISOString();
      const batch = adminDb.batch();
      batch.set(adminDb.collection("organizations").doc(organizationId), {
        organizationId,
        businessName: input.businessName,
        ...input.registrationNumber ? { registrationNumber: input.registrationNumber } : {},
        ...ownerEmail ? { email: ownerEmail } : {},
        ...input.phone ? { phone: input.phone } : {},
        ...input.address ? { address: input.address } : {},
        country: input.country,
        currency: input.currency.toUpperCase(),
        currencySymbol: input.currencySymbol,
        timezone: input.timezone,
        defaultTaxRateBps: input.defaultTaxRateBps,
        taxLabel: input.taxLabel || "VAT",
        allowNegativeInventory: false,
        status: "active",
        ownerUid: uid,
        createdAt: FieldValue6.serverTimestamp(),
        updatedAt: FieldValue6.serverTimestamp()
      });
      batch.set(adminDb.collection("tenants").doc(organizationId), {
        tenantId: organizationId,
        organizationId,
        businessName: input.businessName,
        ownerUid: uid,
        ownerEmail: ownerEmail || `${uid}@tenant.local`,
        ...input.phone ? { contactPhone: input.phone } : {},
        country: input.country,
        currency: input.currency.toUpperCase(),
        currencySymbol: input.currencySymbol,
        status: "active",
        currentPlanId: selectedPlan.planId,
        subscriptionId,
        deploymentMode: "shared",
        createdAt: FieldValue6.serverTimestamp(),
        updatedAt: FieldValue6.serverTimestamp()
      });
      batch.set(adminDb.collection("subscriptions").doc(subscriptionId), {
        subscriptionId,
        tenantId: organizationId,
        planId: selectedPlan.planId,
        billingCycle: input.billingCycle || "monthly",
        status: "trial",
        trialEndsAt,
        currentPeriodStart: nowIso,
        currentPeriodEnd: trialEndsAt,
        paymentProvider: "trial",
        createdAt: FieldValue6.serverTimestamp(),
        updatedAt: FieldValue6.serverTimestamp()
      });
      for (const preset of DEFAULT_ROLE_PRESETS) {
        const scopedRoleId = `${organizationId}_${preset.roleId}`;
        batch.set(adminDb.collection("roles").doc(scopedRoleId), {
          roleId: scopedRoleId,
          organizationId,
          name: preset.name,
          description: preset.description,
          scope: preset.scope,
          permissions: preset.permissions,
          isSystem: true,
          isActive: true,
          createdAt: FieldValue6.serverTimestamp(),
          updatedAt: FieldValue6.serverTimestamp()
        });
      }
      for (const perm of PERMISSION_CATALOG) {
        const permDocId = `${organizationId}_${perm.id.replace(/\./g, "_")}`;
        batch.set(adminDb.collection("permissions").doc(permDocId), {
          permissionId: perm.id,
          organizationId,
          module: perm.module,
          action: perm.action,
          label: perm.label,
          description: perm.description
        });
      }
      batch.set(adminDb.collection("branches").doc(branchId), {
        branchId,
        organizationId,
        branchCode: "BR-001",
        branchName: input.branchName,
        ...input.branchAddress || input.address ? { address: input.branchAddress || input.address } : {},
        city: input.branchCity || "Accra",
        region: input.branchRegion || "Greater Accra",
        country: input.country,
        ...input.branchPhone || input.phone ? { contactNumber: input.branchPhone || input.phone } : {},
        ...ownerEmail ? { email: ownerEmail } : {},
        managerName: "Business Owner",
        operatingHours: "Mon\u2013Sat 08:00\u201320:00",
        status: "active",
        createdAt: FieldValue6.serverTimestamp(),
        updatedAt: FieldValue6.serverTimestamp()
      });
      const defaultLocationId = getDefaultLocationId(branchId);
      const defaultLocationCode = generateLocationCode("BR-001", "main_warehouse", []);
      batch.set(adminDb.collection("inventoryLocations").doc(defaultLocationId), {
        locationId: defaultLocationId,
        organizationId,
        branchId,
        name: "Main Warehouse",
        code: defaultLocationCode,
        locationType: "main_warehouse",
        isDefault: true,
        isSellableLocation: true,
        allowNegativeStock: false,
        description: `Primary default inventory warehouse for ${input.branchName}`,
        ...input.branchAddress || input.address ? { address: input.branchAddress || input.address } : {},
        managerName: "Business Owner",
        assignedUserIds: [],
        locationPermissions: {},
        status: "active",
        createdBy: uid,
        createdAt: FieldValue6.serverTimestamp(),
        updatedAt: FieldValue6.serverTimestamp()
      });
      batch.set(adminDb.collection("terminals").doc(terminalId), {
        terminalId,
        organizationId,
        branchId,
        terminalCode: "POS-01",
        name: "Front Counter Register 1",
        deviceLabel: "Primary Web Counter",
        defaultLocationId,
        defaultLocationName: "Main Warehouse",
        status: "active",
        createdBy: uid,
        createdAt: FieldValue6.serverTimestamp(),
        updatedAt: FieldValue6.serverTimestamp()
      });
      batch.set(adminDb.collection("systemSettings").doc(settingId), {
        settingId,
        organizationId,
        receiptHeader: `${input.businessName} \u2014 Official Retail Receipt`,
        receiptFooter: "Thank you for shopping with us! Goods sold in good condition are returnable per policy.",
        returnPolicy: "Returns accepted within 7 days with original receipt and unopened packaging.",
        receiptVisibleFields: DEFAULT_RECEIPT_VISIBLE_FIELDS,
        supportedPaymentMethods: ["cash", "mobile_money", "card", "bank_transfer"],
        maxCashierDiscountPct: 10,
        expenseApprovalLimitMinor: 5e4,
        refundWindowDays: 7,
        lowStockNotificationsEnabled: true,
        taxIncludedInPrice: false,
        updatedAt: FieldValue6.serverTimestamp()
      });
      const fullName = ownerEmail.split("@")[0] || "Business Owner";
      batch.set(adminDb.collection("tenantMemberships").doc(membershipId), {
        membershipId,
        tenantId: organizationId,
        uid,
        email: ownerEmail,
        fullName,
        roleId: superAdminRoleId,
        branchIds: [branchId],
        defaultBranchId: branchId,
        isOwner: true,
        status: "active",
        createdAt: FieldValue6.serverTimestamp(),
        updatedAt: FieldValue6.serverTimestamp()
      });
      batch.set(adminDb.collection("users").doc(uid), {
        uid,
        fullName,
        email: ownerEmail,
        ...input.phone ? { phone: input.phone } : {},
        organizationId,
        branchIds: [branchId],
        defaultBranchId: branchId,
        roleId: superAdminRoleId,
        grantedPermissions: [],
        deniedPermissions: [],
        accountStatus: "active",
        lastLogin: FieldValue6.serverTimestamp(),
        createdAt: FieldValue6.serverTimestamp(),
        updatedAt: FieldValue6.serverTimestamp()
      });
      const usage = {
        tenantId: organizationId,
        branchCount: 1,
        terminalCount: 1,
        staffCount: 1,
        productCount: 0
      };
      batch.set(adminDb.collection("usageTracking").doc(organizationId), {
        ...usage,
        updatedAt: FieldValue6.serverTimestamp()
      });
      if (input.seedStarterCategories) {
        const starterCats = [
          "Beverages & Drinks",
          "Groceries & Pantry",
          "Electronics & Accessories",
          "Personal Care",
          "Household Supplies"
        ];
        for (const name of starterCats) {
          const categoryId = makeServerId("cat");
          batch.set(adminDb.collection("categories").doc(categoryId), {
            categoryId,
            organizationId,
            name,
            description: `${name} retail category`,
            status: "active",
            createdAt: FieldValue6.serverTimestamp(),
            updatedAt: FieldValue6.serverTimestamp()
          });
        }
      }
      const logId = makeServerId("log");
      batch.set(adminDb.collection("auditLogs").doc(logId), {
        logId,
        userId: uid,
        userEmail: ownerEmail,
        organizationId,
        branchId,
        action: "tenant.register",
        resourceType: "tenant",
        resourceId: organizationId,
        requestId: req.requestId,
        details: `Registered tenant "${input.businessName}" on ${selectedPlan.name} (${trialDays}-day trial)`,
        createdAt: FieldValue6.serverTimestamp()
      });
      await withAdminTimeout(batch.commit(), 4e3);
      void writePlatformAuditLog({
        actorUid: uid,
        actorEmail: ownerEmail,
        targetTenantId: organizationId,
        action: "tenant.self_register",
        resourceType: "tenant",
        resourceId: organizationId,
        details: `New tenant "${input.businessName}" registered with ${selectedPlan.name} trial.`
      }).catch(() => {
      });
      res.status(201).json({
        tenantId: organizationId,
        organizationId,
        branchId,
        terminalId,
        subscriptionId,
        planId: selectedPlan.planId,
        requestId: req.requestId
      });
    } catch (err) {
      if (isAdminFirestorePermissionError(err)) {
        res.status(503).json({
          error: "Server database permissions are required for server-side registration.",
          code: "admin_sdk_iam_required",
          requestId: req.requestId
        });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to register retail business.",
        requestId: req.requestId
      });
    }
  }
);
saasRouter.get(
  "/entitlements/me",
  requireFirebaseAuth,
  requireTenantAccess(),
  async (req, res) => {
    try {
      const tenantId = req.tenantContext.tenantId;
      const [entitlements, plans] = await Promise.all([
        getEffectiveEntitlementsForTenant(tenantId),
        ensureDefaultPlansSeeded()
      ]);
      res.json({
        tenantId,
        entitlements,
        plans,
        requestId: req.requestId
      });
    } catch (err) {
      if (isAdminFirestorePermissionError(err)) {
        res.status(503).json({
          error: "Server entitlement evaluation requires server database permissions.",
          code: "admin_sdk_iam_required",
          fallbackPlans: DEFAULT_SAAS_PLANS,
          requestId: req.requestId
        });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : "Unable to load tenant entitlements.",
        requestId: req.requestId
      });
    }
  }
);
saasRouter.post(
  "/entitlements/enforce",
  requireFirebaseAuth,
  requireTenantAccess(),
  async (req, res) => {
    const parsed = EntitlementCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid entitlement enforcement payload.",
        requestId: req.requestId
      });
      return;
    }
    const { featureKey, quotaResource, increment } = parsed.data;
    const tenantId = req.tenantContext.tenantId;
    try {
      let entitlements = await getEffectiveEntitlementsForTenant(tenantId);
      if (!entitlements.isOperational) {
        res.status(402).json({
          allowed: false,
          code: "subscription_inactive",
          error: entitlements.blockingReason || "Subscription is inactive.",
          entitlements,
          requestId: req.requestId
        });
        return;
      }
      if (featureKey) {
        const featureRes = await enforceFeatureAccessServer(tenantId, featureKey);
        entitlements = featureRes.entitlements;
        if (!featureRes.allowed) {
          res.status(featureRes.statusCode).json({
            allowed: false,
            code: "feature_entitlement_blocked",
            error: featureRes.reason,
            entitlements,
            requestId: req.requestId
          });
          return;
        }
      }
      if (quotaResource) {
        const quotaRes = await enforceQuotaServer(tenantId, quotaResource, increment);
        entitlements = quotaRes.entitlements;
        if (!quotaRes.allowed) {
          res.status(quotaRes.statusCode).json({
            allowed: false,
            code: "quota_limit_reached",
            error: quotaRes.reason,
            entitlements,
            requestId: req.requestId
          });
          return;
        }
      }
      res.json({
        allowed: true,
        entitlements,
        requestId: req.requestId
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to enforce entitlements.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "entitlement_error",
        requestId: req.requestId
      });
    }
  }
);
saasRouter.get(
  "/terminals",
  requireFirebaseAuth,
  requireTenantAccess(),
  async (req, res) => {
    if (!adminDb) {
      res.status(503).json({ error: "Database unavailable.", requestId: req.requestId });
      return;
    }
    try {
      const tenantId = req.tenantContext.tenantId;
      const snap = await adminDb.collection("terminals").where("organizationId", "==", tenantId).get();
      const terminals = snap.docs.map((d) => d.data());
      res.json({ terminals, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: "Unable to list POS terminals.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "terminals_error",
        requestId: req.requestId
      });
    }
  }
);
saasRouter.post(
  "/terminals",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "branches.manage" }),
  requireQuotaAvailable("terminals"),
  async (req, res) => {
    const parsed = TerminalCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid POS terminal payload.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    if (!adminDb || !req.authUser) {
      res.status(503).json({ error: "Database unavailable.", requestId: req.requestId });
      return;
    }
    const tenantId = req.tenantContext.tenantId;
    const {
      branchId,
      name,
      deviceLabel,
      terminalCode,
      defaultLocationId,
      defaultLocationName
    } = parsed.data;
    try {
      const branchSnap = await adminDb.collection("branches").doc(branchId).get();
      if (!branchSnap.exists || branchSnap.data()?.organizationId !== tenantId) {
        res.status(403).json({
          error: "Target branch does not belong to your organization.",
          requestId: req.requestId
        });
        return;
      }
      const existingSnap = await adminDb.collection("terminals").where("organizationId", "==", tenantId).get();
      const terminalId = makeServerId("term");
      const code = terminalCode || `POS-${String(existingSnap.size + 1).padStart(2, "0")}`;
      const docData = {
        terminalId,
        organizationId: tenantId,
        branchId,
        terminalCode: code,
        name,
        ...deviceLabel ? { deviceLabel } : {},
        ...defaultLocationId ? { defaultLocationId } : {},
        ...defaultLocationName ? { defaultLocationName } : {},
        status: "active",
        createdBy: req.authUser.uid
      };
      await adminDb.collection("terminals").doc(terminalId).set({
        ...docData,
        createdAt: FieldValue6.serverTimestamp(),
        updatedAt: FieldValue6.serverTimestamp()
      });
      await computeLiveTenantUsage(tenantId);
      res.status(201).json({ terminal: docData, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: err instanceof Error ? err.message : "Unable to register POS terminal.",
        code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "terminal_create_error",
        requestId: req.requestId
      });
    }
  }
);
var handleTerminalUpdate = async (req, res) => {
  const parsed = TerminalUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid terminal update payload.", requestId: req.requestId });
    return;
  }
  if (!adminDb) {
    res.status(503).json({
      error: "Database unavailable.",
      code: "admin_sdk_iam_required",
      requestId: req.requestId
    });
    return;
  }
  const terminalIdParsed = PlanIdSchema.safeParse(String(req.params.terminalId || ""));
  if (!terminalIdParsed.success) {
    res.status(400).json({ error: "Invalid terminal ID.", requestId: req.requestId });
    return;
  }
  const terminalId = terminalIdParsed.data;
  const tenantId = req.tenantContext.tenantId;
  try {
    const ref = adminDb.collection("terminals").doc(terminalId);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.organizationId !== tenantId) {
      res.status(404).json({ error: "POS terminal not found for your tenant.", requestId: req.requestId });
      return;
    }
    if (parsed.data.status === "active" && snap.data()?.status === "suspended") {
      const quota = await enforceQuotaServer(tenantId, "terminals", 1);
      if (!quota.allowed) {
        res.status(quota.statusCode).json({
          error: quota.reason,
          code: "quota_limit_reached",
          requestId: req.requestId
        });
        return;
      }
    }
    await ref.update({
      ...parsed.data.name ? { name: parsed.data.name } : {},
      ...parsed.data.deviceLabel !== void 0 ? { deviceLabel: parsed.data.deviceLabel } : {},
      ...parsed.data.defaultLocationId !== void 0 ? { defaultLocationId: parsed.data.defaultLocationId } : {},
      ...parsed.data.defaultLocationName !== void 0 ? { defaultLocationName: parsed.data.defaultLocationName } : {},
      ...parsed.data.status ? { status: parsed.data.status } : {},
      updatedAt: FieldValue6.serverTimestamp()
    });
    await computeLiveTenantUsage(tenantId);
    res.json({ updated: true, terminalId, requestId: req.requestId });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
      error: "Unable to update POS terminal.",
      code: isAdminFirestorePermissionError(err) ? "admin_sdk_iam_required" : "terminal_update_error",
      requestId: req.requestId
    });
  }
};
saasRouter.patch(
  "/terminals/:terminalId",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "branches.manage" }),
  handleTerminalUpdate
);
saasRouter.post(
  "/terminals/:terminalId",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "branches.manage" }),
  handleTerminalUpdate
);

// server/routes/api.ts
var apiRouter = Router8();
apiRouter.use(otpRouter);
apiRouter.use(domainsRouter);
apiRouter.use(saasRouter);
apiRouter.use(billingRouter);
apiRouter.use(platformAdminRouter);
apiRouter.use(extensionsRouter);
apiRouter.use("/v1", externalApiRouter);
apiRouter.get("/health", (req, res) => {
  res.json({
    status: "ok",
    service: "multibranch-pos-saas-api",
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    requestId: req.requestId
  });
});
apiRouter.post("/auth/verify", requireFirebaseAuth, (req, res) => {
  res.json({
    verified: true,
    user: req.authUser,
    requestId: req.requestId
  });
});
var REST_MEMBERSHIP_TTL_MS = 6e4;
var restMembershipCache = /* @__PURE__ */ new Map();
function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token || null;
}
function getFirestoreStringField(fields, key) {
  if (!fields || typeof fields !== "object") return "";
  const entry = fields[key];
  if (entry && typeof entry === "object" && "stringValue" in entry) {
    return String(entry.stringValue || "").trim();
  }
  return "";
}
async function fetchFirestoreDocWithUserToken(token, collectionName, docId) {
  if (!firebaseProjectId || !docId) return null;
  const dbSegment = firestoreDatabaseId || "(default)";
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseProjectId
  )}/databases/${encodeURIComponent(dbSegment)}/documents/${encodeURIComponent(
    collectionName
  )}/${encodeURIComponent(docId)}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json.fields && typeof json.fields === "object" ? json.fields : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}
async function verifyCallerTenantAccessFallback(req, organizationId) {
  const uid = req.authUser?.uid;
  const orgId = organizationId.trim();
  if (!uid || !orgId) return false;
  if (req.tenantContext) {
    return req.tenantContext.tenantId === orgId;
  }
  const cacheKey = `${uid}::${orgId}`;
  const cached = restMembershipCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.allowed;
  }
  const token = extractBearerToken(req);
  if (!token) return false;
  const userFields = await fetchFirestoreDocWithUserToken(token, "users", uid);
  let allowed = getFirestoreStringField(userFields || void 0, "organizationId") === orgId && getFirestoreStringField(userFields || void 0, "accountStatus") === "active";
  if (!allowed) {
    const membershipFields = await fetchFirestoreDocWithUserToken(
      token,
      "tenantMemberships",
      `${orgId}_${uid}`
    );
    allowed = getFirestoreStringField(membershipFields || void 0, "tenantId") === orgId && getFirestoreStringField(membershipFields || void 0, "status") === "active";
  }
  if (restMembershipCache.size > 1e3) {
    const now = Date.now();
    for (const [k, v] of restMembershipCache.entries()) {
      if (v.expiresAt <= now) restMembershipCache.delete(k);
    }
  }
  restMembershipCache.set(cacheKey, {
    allowed,
    expiresAt: Date.now() + (allowed ? REST_MEMBERSHIP_TTL_MS : 1e4)
  });
  return allowed;
}
apiRouter.post(
  "/pos/terminal-heartbeat",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req, res) => {
    const parsed = TerminalHeartbeatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid terminal heartbeat payload.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    const authorizedForOrg = await verifyCallerTenantAccessFallback(
      req,
      parsed.data.organizationId
    );
    if (!authorizedForOrg) {
      res.status(403).json({
        error: "Cross-tenant terminal heartbeat denied.",
        requestId: req.requestId
      });
      return;
    }
    const terminal = await recordTerminalHeartbeatServer({
      ...parsed.data,
      userId: req.authUser.uid,
      userName: parsed.data.userName || req.authUser?.email || "Staff"
    });
    res.json({
      ok: true,
      terminal,
      serverTimeIso: (/* @__PURE__ */ new Date()).toISOString(),
      requestId: req.requestId
    });
  }
);
var authorizeTerminalStatusRead = async (req, res, next) => {
  if (String(req.query.includeAllOrgs) === "true") {
    await requirePlatformAdmin(req, res, next);
    return;
  }
  await requireTenantAccess({ allowStarterFallback: true })(req, res, next);
};
apiRouter.get(
  "/pos/terminal-status",
  requireFirebaseAuth,
  authorizeTerminalStatusRead,
  async (req, res) => {
    const includeAllOrgs = String(req.query.includeAllOrgs) === "true";
    const requestedOrgId = typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : "";
    if (!includeAllOrgs) {
      const targetOrgId = req.tenantContext?.tenantId || requestedOrgId;
      if (!targetOrgId) {
        res.status(400).json({
          error: "organizationId is required.",
          requestId: req.requestId
        });
        return;
      }
      if (req.tenantContext && requestedOrgId && req.tenantContext.tenantId !== requestedOrgId) {
        res.status(403).json({
          error: "Cross-tenant terminal status access denied.",
          requestId: req.requestId
        });
        return;
      }
      if (!req.tenantContext) {
        const authorizedForOrg = await verifyCallerTenantAccessFallback(req, targetOrgId);
        if (!authorizedForOrg) {
          res.status(403).json({
            error: "Cross-tenant terminal status access denied.",
            requestId: req.requestId
          });
          return;
        }
      }
      const terminals2 = await listTerminalStatusesServer({
        organizationId: targetOrgId,
        includeAllOrgs: false
      });
      res.json({
        terminals: terminals2,
        serverTimeIso: (/* @__PURE__ */ new Date()).toISOString(),
        requestId: req.requestId
      });
      return;
    }
    if (!req.platformAdmin) {
      res.status(403).json({
        error: "Platform Super Admin access required for cross-tenant terminal status.",
        requestId: req.requestId
      });
      return;
    }
    const terminals = await listTerminalStatusesServer({
      includeAllOrgs: true
    });
    res.json({
      terminals,
      serverTimeIso: (/* @__PURE__ */ new Date()).toISOString(),
      requestId: req.requestId
    });
  }
);
var CUSTOMER_DISPLAY_TTL_MS = 2 * 60 * 60 * 1e3;
var CUSTOMER_DISPLAY_MAX_ENTRIES = 500;
var CustomerDisplayLineSchema = z3.object({
  productId: z3.string().min(1).max(160),
  productName: z3.string().min(1).max(240),
  unitCode: z3.string().max(32).optional(),
  quantity: z3.number().finite().min(0).max(1e6),
  unitPriceMinor: z3.number().finite().min(0).max(1e11),
  discountMinor: z3.number().finite().min(0).max(1e11),
  lineTotalMinor: z3.number().finite().min(0).max(1e11)
});
var CustomerDisplayPayloadSchema = z3.object({
  organizationId: z3.string().min(1).max(128),
  branchId: z3.string().min(1).max(128),
  organizationName: z3.string().min(1).max(200),
  branchName: z3.string().min(1).max(200),
  currencySymbol: z3.string().min(1).max(16),
  logoUrl: z3.string().max(2048).optional(),
  status: z3.enum(["idle", "active_cart", "completed"]),
  customerName: z3.string().max(160).optional(),
  transactionNumber: z3.string().max(80).optional(),
  items: z3.array(CustomerDisplayLineSchema).max(500),
  subtotalMinor: z3.number().finite().min(0).max(1e11),
  discountMinor: z3.number().finite().min(0).max(1e11),
  promoCode: z3.string().max(80).optional(),
  promoDiscountMinor: z3.number().finite().min(0).max(1e11).optional(),
  loyaltyDiscountMinor: z3.number().finite().min(0).max(1e11).optional(),
  taxMinor: z3.number().finite().min(0).max(1e11),
  totalMinor: z3.number().finite().min(0).max(1e11),
  tenderedMinor: z3.number().finite().min(0).max(1e11).optional(),
  changeMinor: z3.number().finite().min(0).max(1e11).optional(),
  updatedAt: z3.number().finite().positive()
});
var customerDisplayStore = /* @__PURE__ */ new Map();
function pruneCustomerDisplayStore(now) {
  for (const [key, entry] of customerDisplayStore.entries()) {
    if (entry.expiresAt <= now) {
      customerDisplayStore.delete(key);
    }
  }
  if (customerDisplayStore.size > CUSTOMER_DISPLAY_MAX_ENTRIES) {
    const entries = Array.from(customerDisplayStore.entries()).sort(
      (a, b) => a[1].payload.updatedAt - b[1].payload.updatedAt
    );
    const removeCount = customerDisplayStore.size - CUSTOMER_DISPLAY_MAX_ENTRIES;
    for (let i = 0; i < removeCount; i++) {
      customerDisplayStore.delete(entries[i][0]);
    }
  }
}
function isCallerAllowedForBranch(req, branchId) {
  if (!req.tenantContext) return true;
  if (req.tenantContext.isOrgSuperAdmin) return true;
  return req.tenantContext.branchIds.includes(branchId);
}
apiRouter.post(
  "/pos/customer-display",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req, res) => {
    const parsed = CustomerDisplayPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid customer display payload.",
        requestId: req.requestId
      });
      return;
    }
    const data = parsed.data;
    const authorizedForOrg = await verifyCallerTenantAccessFallback(
      req,
      data.organizationId
    );
    if (!authorizedForOrg || !isCallerAllowedForBranch(req, data.branchId)) {
      res.status(403).json({
        error: "Cross-tenant or unauthorized branch customer display publish denied.",
        requestId: req.requestId
      });
      return;
    }
    const now = Date.now();
    const key = `${data.organizationId}::${data.branchId}`;
    const existing = customerDisplayStore.get(key);
    if (existing && existing.payload.updatedAt > data.updatedAt) {
      res.json({
        ok: true,
        ignoredStale: true,
        updatedAt: existing.payload.updatedAt,
        requestId: req.requestId
      });
      return;
    }
    pruneCustomerDisplayStore(now);
    customerDisplayStore.set(key, {
      payload: data,
      expiresAt: now + CUSTOMER_DISPLAY_TTL_MS
    });
    res.json({
      ok: true,
      updatedAt: data.updatedAt,
      requestId: req.requestId
    });
  }
);
apiRouter.get(
  "/pos/customer-display",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req, res) => {
    const organizationId = typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : "";
    const branchId = typeof req.query.branchId === "string" ? req.query.branchId.trim() : "";
    const sinceRaw = Number(req.query.since);
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
    if (!organizationId || !branchId) {
      res.status(400).json({
        error: "organizationId and branchId are required.",
        requestId: req.requestId
      });
      return;
    }
    const authorizedForOrg = await verifyCallerTenantAccessFallback(
      req,
      organizationId
    );
    if (!authorizedForOrg || !isCallerAllowedForBranch(req, branchId)) {
      res.status(403).json({
        error: "Cross-tenant or unauthorized branch customer display read denied.",
        requestId: req.requestId
      });
      return;
    }
    const now = Date.now();
    const key = `${organizationId}::${branchId}`;
    const entry = customerDisplayStore.get(key);
    if (!entry || entry.expiresAt <= now) {
      if (entry) customerDisplayStore.delete(key);
      res.json({
        ok: true,
        payload: null,
        requestId: req.requestId
      });
      return;
    }
    if (since > 0 && entry.payload.updatedAt <= since) {
      res.json({
        ok: true,
        unchanged: true,
        updatedAt: entry.payload.updatedAt,
        requestId: req.requestId
      });
      return;
    }
    res.json({
      ok: true,
      payload: entry.payload,
      updatedAt: entry.payload.updatedAt,
      requestId: req.requestId
    });
  }
);
apiRouter.post(
  "/pos/verify-checkout",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "sales.create", allowStarterFallback: true }),
  requireFeature("basic_pos", { allowStarterFallback: true }),
  (req, res) => {
    const parsed = CheckoutVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid checkout payload.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: req.requestId
      });
      return;
    }
    const {
      organizationId,
      branchId,
      items,
      orderDiscountMinor,
      loyaltyDiscountMinor,
      storeCreditUsedMinor,
      allowCreditSale,
      defaultTaxRateBps,
      taxIncludedInPrice,
      payments
    } = parsed.data;
    if (req.tenantContext) {
      if (req.tenantContext.tenantId !== organizationId) {
        res.status(403).json({
          error: "Cross-tenant POS checkout denied.",
          requestId: req.requestId
        });
        return;
      }
      if (!req.tenantContext.isOrgSuperAdmin && !req.tenantContext.branchIds.includes(branchId)) {
        res.status(403).json({
          error: "You are not assigned to this retail branch.",
          requestId: req.requestId
        });
        return;
      }
    }
    const totals = calculateOrderTotals(
      items,
      orderDiscountMinor,
      defaultTaxRateBps,
      Boolean(taxIncludedInPrice)
    );
    const totalPaidMinor = payments.reduce((sum, p) => sum + p.amountMinor, 0);
    const paymentStoreCreditMinor = payments.filter((p) => p.method === "store_credit").reduce((sum, p) => sum + p.amountMinor, 0);
    const extraStoreCreditMinor = paymentStoreCreditMinor > 0 ? 0 : storeCreditUsedMinor || 0;
    const totalSettledMinor = totalPaidMinor + (loyaltyDiscountMinor || 0) + extraStoreCreditMinor;
    if (!allowCreditSale && totalSettledMinor < totals.totalMinor) {
      res.status(422).json({
        error: "Total payment tendered is less than the calculated grand total.",
        totals,
        totalPaidMinor: totalSettledMinor,
        requestId: req.requestId
      });
      return;
    }
    const now = /* @__PURE__ */ new Date();
    const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
      now.getDate()
    ).padStart(2, "0")}`;
    const randomSuffix = crypto11.randomBytes(3).toString("hex").toUpperCase();
    const transactionNumber = `TXN-${datePart}-${randomSuffix}`;
    const changeMinor = Math.max(0, totalSettledMinor - totals.totalMinor);
    const creditBalanceMinor = allowCreditSale ? Math.max(0, totals.totalMinor - totalSettledMinor) : 0;
    res.json({
      verified: true,
      transactionNumber,
      totals,
      totalPaidMinor: totalSettledMinor,
      creditBalanceMinor,
      changeMinor,
      paymentIntegrationNote: "Cash payments settle immediately; Mobile Money, Card, Bank Transfer, Store Credit, and Customer Credit are logged on the ledger.",
      requestId: req.requestId
    });
  }
);
function sanitizeCsvCell(value) {
  if (value === null || value === void 0) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
apiRouter.post(
  "/reports/export-csv",
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  requireFeature("basic_reports", { allowStarterFallback: true }),
  (req, res) => {
    const parsed = CsvExportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid export dataset.",
        requestId: req.requestId
      });
      return;
    }
    const { filename, headers, rows } = parsed.data;
    const lines = [
      headers.map(sanitizeCsvCell).join(","),
      ...rows.map((row) => row.map(sanitizeCsvCell).join(","))
    ];
    const csv = lines.join("\r\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}.csv"`);
    res.send(csv);
  }
);
apiRouter.get("/system/architecture", requireFirebaseAuth, requirePlatformAdmin, (req, res) => {
  const emailConfigured = isEmailProviderConfigured();
  const paystackConfigured = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
  const whatsappCloudConfigured = Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
  );
  const webhookSigningConfigured = Boolean(process.env.WEBHOOK_SIGNING_SECRET?.trim());
  const dedicatedMode = process.env.DEPLOYMENT_MODE?.trim().toLowerCase() === "dedicated";
  res.json({
    requestId: req.requestId,
    architecture: {
      database: "Cloud Firestore (Multi-Tenant SaaS Isolation + Hardened firestore.rules)",
      authentication: "Firebase Authentication (Verified identity tokens + Express RBAC/Tenant Middleware)",
      monetaryModel: "Integer minor currency units (GHS / GH\u20B5 pesewas)",
      stages: [
        { stage: 1, name: "Multi-Tenant Schema, Firestore Security Rules & Entitlement Engine", status: "completed" },
        { stage: 2, name: "Backend Tenant Verification, Feature Enforcement & POS Terminals", status: "completed" },
        { stage: 3, name: "Self-Service Tenant Onboarding & UI Entitlement Gating", status: "completed" },
        { stage: 4, name: "Paystack & Ghanaian Mobile Money Subscription Billing", status: "completed" },
        { stage: 5, name: "Platform Super Admin Dashboard & Dedicated Deployment Config", status: "completed" }
      ],
      services: [
        { key: "database", name: "Cloud Firestore Multi-Tenant Database", active: true, detail: "Tenant isolation & security rules ready" },
        { key: "auth", name: "Firebase Auth & RBAC Middleware", active: true, detail: "Verified identity tokens active" },
        { key: "customer_display", name: "Live Customer Display Relay", active: true, detail: "Branch-locked realtime sync ready" },
        { key: "email", name: "Email / SMTP & OTP Delivery", active: emailConfigured, detail: emailConfigured ? "SMTP / Resend configured" : "Optional \u2014 not configured on server" },
        { key: "paystack", name: "Paystack & MoMo Billing", active: paystackConfigured, detail: paystackConfigured ? "Server secret key configured" : "Optional \u2014 not configured on server" },
        { key: "whatsapp_cloud", name: "Meta WhatsApp Cloud API", active: whatsappCloudConfigured, detail: whatsappCloudConfigured ? "Global Cloud API keys configured" : "Optional \u2014 uses wa.me links unless configured" },
        { key: "webhooks", name: "ERP Webhook HMAC Signing", active: webhookSigningConfigured, detail: webhookSigningConfigured ? "Signing secret configured" : "Optional \u2014 unsigned unless secret is set" },
        { key: "dedicated", name: "Dedicated Single-Tenant Mode", active: dedicatedMode, detail: dedicatedMode ? "Running in dedicated tenant mode" : "Running in shared multi-tenant SaaS mode" }
      ]
    }
  });
});
apiRouter.post(
  "/invitations/send-email",
  requireFirebaseAuth,
  requireTenantAccess({ permission: "users.create", allowStarterFallback: true }),
  async (req, res) => {
    const parsed = InvitationEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid invitation email payload.",
        requestId: req.requestId
      });
      return;
    }
    if (req.tenantContext) {
      try {
        const quota = await enforceQuotaServer(req.tenantContext.tenantId, "staff", 1);
        if (!quota.allowed) {
          res.status(quota.statusCode).json({
            error: quota.reason,
            code: "quota_limit_reached",
            requestId: req.requestId
          });
          return;
        }
      } catch {
      }
    }
    const {
      recipientEmail,
      recipientName,
      organizationName,
      roleName,
      branchSummary,
      inviteUrl
    } = parsed.data;
    let parsedUrl;
    try {
      parsedUrl = new URL(inviteUrl);
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
        res.status(400).json({ error: "Invalid invite URL protocol.", requestId: req.requestId });
        return;
      }
    } catch {
      res.status(400).json({ error: "Invalid invite URL.", requestId: req.requestId });
      return;
    }
    if (!isEmailProviderConfigured()) {
      res.json({
        emailed: false,
        reason: "email_provider_not_configured",
        requestId: req.requestId
      });
      return;
    }
    try {
      const safeUrl = parsedUrl.toString();
      const emailContent = buildStaffInvitationEmail({
        recipientEmail,
        recipientName,
        organizationName,
        roleName,
        branchSummary,
        inviteUrl: safeUrl
      });
      const delivery = await sendEmail({
        to: recipientEmail,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
        fromName: organizationName
      });
      if (!delivery.emailed) {
        res.json({
          emailed: false,
          reason: delivery.reason || "Email provider failed to send invitation.",
          requestId: req.requestId
        });
        return;
      }
      res.json({
        emailed: true,
        provider: delivery.provider,
        requestId: req.requestId
      });
    } catch (err) {
      res.json({
        emailed: false,
        reason: err instanceof Error ? err.message : "Unable to reach email provider.",
        requestId: req.requestId
      });
    }
  }
);

// server/createApiApp.ts
function createApiApp() {
  registerOtpFirestoreAdapter({
    getDb: () => adminDb,
    isUnavailable: isAdminFirestoreUnavailable,
    isPermissionError: isAdminFirestorePermissionError,
    withTimeout: withAdminTimeout
  });
  const app = express();
  app.set("trust proxy", 1);
  app.use(gzipCompression);
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app.use(attachRequestContext);
  app.use("/api", apiRateLimiter, apiRouter);
  app.use("/api", (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`
    });
  });
  app.use(
    (err, req, res, _next) => {
      const status = typeof err === "object" && err !== null && "status" in err && typeof err.status === "number" ? err.status : 500;
      const message = err instanceof Error && err.message ? err.message : "Unexpected server error.";
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: message,
        requestId: req.requestId
      });
    }
  );
  return app;
}

// server.ts
async function startServer() {
  const app = createApiApp();
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT) || 3e3;
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    if (process.env.DISABLE_HMR === "true") {
      app.get("/@vite/client", (_req, res) => {
        res.type("application/javascript").send(`
import "/node_modules/vite/dist/client/env.mjs";
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === "true" ? false : { server: httpServer }
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(process.cwd(), "dist");
    if (fs2.existsSync(distDir)) {
      app.use(
        express2.static(distDir, {
          setHeaders: (res, filePath) => {
            const normalized = filePath.replace(/\\/g, "/");
            if (normalized.includes("/assets/")) {
              res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            } else if (normalized.endsWith(".html") || normalized.endsWith("/sw.js") || normalized.endsWith("/manifest.webmanifest")) {
              res.setHeader("Cache-Control", "no-cache");
            } else if (/\.(?:png|jpe?g|webp|svg|ico|woff2?)$/i.test(normalized)) {
              res.setHeader("Cache-Control", "public, max-age=86400");
            }
          }
        })
      );
      app.get("*", (_req, res) => {
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile(path2.join(distDir, "index.html"));
      });
    }
  }
  httpServer.listen(port, "0.0.0.0", () => {
    console.log(
      JSON.stringify({
        severity: "INFO",
        message: `Multi-Branch POS System server listening on port ${port}`,
        mode: isProd ? "production" : "development"
      })
    );
  });
}
startServer().catch((err) => {
  console.error(
    JSON.stringify({
      severity: "ERROR",
      message: "Failed to start server",
      error: err instanceof Error ? err.message : String(err)
    })
  );
  process.exit(1);
});
