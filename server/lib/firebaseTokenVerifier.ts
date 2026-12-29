import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

export interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  emailVerified: boolean;
  signInProvider?: string;
}

export function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  let moduleDir = '';
  try {
    moduleDir = path.dirname(fileURLToPath(import.meta.url));
  } catch {
    moduleDir = process.cwd();
  }

  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(moduleDir, '../firebase-applet-config.json'),
    path.resolve(moduleDir, '../../firebase-applet-config.json'),
  ];

  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        return JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
      }
    } catch {
      // Try next candidate
    }
  }
  return {};
}

const fileConfig = loadFirebaseAppletConfig();

const rawProjectId =
  process.env.FIREBASE_PROJECT_ID?.trim() ||
  process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
  fileConfig.projectId?.trim() ||
  '';

const rawDatabaseId =
  process.env.FIRESTORE_DATABASE_ID?.trim() ||
  fileConfig.firestoreDatabaseId?.trim() ||
  'ai-studio-c407e108-91a5-4af6-afa9-6e7048272a3f';

const hasValidProjectId =
  Boolean(rawProjectId) && rawProjectId !== 'remixed-project-id';
const hasValidDatabaseId =
  rawDatabaseId !== 'remixed-firestore-database-id';

export const resolvedFirebaseProjectId: string | null = hasValidProjectId
  ? rawProjectId
  : null;

export const resolvedFirestoreDatabaseId: string =
  hasValidDatabaseId && rawDatabaseId ? rawDatabaseId : '(default)';

export function isServerEmailConfigured(): boolean {
  return Boolean(
    (process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim()) ||
      process.env.RESEND_API_KEY?.trim()
  );
}

const DEFAULT_PLATFORM_ADMINS = ['appiahkubi848@gmail.com'];

export function getConfiguredPlatformAdminEmails(): Set<string> {
  const envEmails = (process.env.PLATFORM_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set([
    ...DEFAULT_PLATFORM_ADMINS.map((e) => e.toLowerCase()),
    ...envEmails,
  ]);
}

export function isConfiguredPlatformAdminEmail(email?: string): boolean {
  if (!email) return false;
  return getConfiguredPlatformAdminEmails().has(email.trim().toLowerCase());
}

let cachedAdminAuthAttempted = false;
let cachedAdminAuthInstance: import('firebase-admin/auth').Auth | null = null;

export async function getSafeAdminAuth(): Promise<import('firebase-admin/auth').Auth | null> {
  if (!resolvedFirebaseProjectId) return null;
  if (
    Boolean(process.env.VERCEL) &&
    !process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
  ) {
    return null;
  }
  if (cachedAdminAuthAttempted) return cachedAdminAuthInstance;
  cachedAdminAuthAttempted = true;
  try {
    const [{ getApp, getApps, initializeApp }, { getAuth }] = await Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/auth'),
    ]);
    const app =
      getApps().length > 0
        ? getApp()
        : initializeApp({ projectId: resolvedFirebaseProjectId });
    cachedAdminAuthInstance = getAuth(app);
    return cachedAdminAuthInstance;
  } catch {
    cachedAdminAuthInstance = null;
    return null;
  }
}

const GOOGLE_SECURE_TOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> | null = null;
let cachedCertsExpiresAtMs = 0;

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCertsExpiresAtMs) {
    return cachedCerts;
  }

  const response = await fetch(GOOGLE_SECURE_TOKEN_CERTS_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch authentication public certificates (${response.status}).`);
  }

  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await response.json()) as Record<string, string>;

  cachedCerts = certs;
  cachedCertsExpiresAtMs = Date.now() + Math.max(60, maxAgeSec) * 1000;
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

async function verifyIdTokenWithPublicCerts(
  token: string,
  projectId: string
): Promise<VerifiedFirebaseToken> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed authentication token.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown }>(headerB64);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Invalid authentication token header.');
  }

  let certs = await fetchGooglePublicCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    // Key may have rotated; force-refresh once.
    cachedCertsExpiresAtMs = 0;
    certs = await fetchGooglePublicCerts();
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Unknown authentication token key ID.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureValid = verifier.verify(certPem, Buffer.from(signatureB64, 'base64url'));
  if (!signatureValid) {
    throw new Error('Invalid authentication token signature.');
  }

  const payload = decodeBase64UrlJson<{
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    email?: unknown;
    email_verified?: unknown;
    firebase?: { sign_in_provider?: unknown };
  }>(payloadB64);

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) {
    throw new Error('Authentication token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Authentication token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new Error('Invalid authentication token subject.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Expired authentication token.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Invalid authentication token issued-at timestamp.');
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new Error('Invalid authentication token auth_time.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: Boolean(payload.email_verified),
    signInProvider:
      typeof payload.firebase?.sign_in_provider === 'string'
        ? payload.firebase.sign_in_provider
        : undefined,
  };
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseToken> {
  if (!resolvedFirebaseProjectId) {
    throw new Error('FIREBASE_PROJECT_NOT_CONFIGURED');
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
        signInProvider: typeof signInProvider === 'string' ? signInProvider : undefined,
      };
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      // Genuine Firebase token validation errors should reject immediately;
      // otherwise fall back to public X.509 cert verification.
      if (code.startsWith('auth/')) {
        throw err;
      }
    }
  }

  return verifyIdTokenWithPublicCerts(token, resolvedFirebaseProjectId);
}
