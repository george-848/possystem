import crypto from 'crypto';
import dns from 'dns/promises';
import type { NextFunction, Response } from 'express';
import {
  type DomainMapping,
  getVerificationRecordHost,
  isValidCustomDomain,
  normalizeCustomDomain,
  type PublicTenantBranding,
  sanitizeHexColor,
  sanitizePublicLogoUrl,
} from '../../src/lib/customDomains.ts';
import type { Tenant } from '../../src/types/pos.ts';
import {
  adminDb,
  isAdminFirestoreUnavailable,
  withAdminTimeout,
} from '../lib/firebaseAdmin.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';

const DOMAIN_HIT_TTL_MS = 5 * 60_000;
const DOMAIN_MISS_TTL_MS = 2 * 60_000;
const DOMAIN_CACHE_MAX_ENTRIES = 500;
const DNS_TIMEOUT_MS = 4_000;

interface CachedDomainEntry {
  publicBranding: PublicTenantBranding;
  tenantId: string | null;
  status: DomainMapping['status'] | 'missing';
  expiresAt: number;
}

const domainCache = new Map<string, CachedDomainEntry>();

const PUBLIC_LOOKUP_WINDOW_MS = 60_000;
const PUBLIC_LOOKUP_MAX_REQUESTS = 60;
const PUBLIC_LOOKUP_CLEANUP_THRESHOLD = 1000;
const publicLookupBuckets = new Map<string, { count: number; resetAt: number }>();

export function publicDomainRateLimiter(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const key = req.ip || 'unknown';
  const now = Date.now();
  if (publicLookupBuckets.size > PUBLIC_LOOKUP_CLEANUP_THRESHOLD) {
    for (const [entryKey, bucket] of publicLookupBuckets.entries()) {
      if (now > bucket.resetAt) {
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
      error: 'Too many domain lookup requests. Please retry shortly.',
      requestId: req.requestId,
    });
    return;
  }
  bucket.count += 1;
  next();
}

export function generateDomainVerificationToken(): string {
  return `skymax-verify=${crypto.randomBytes(16).toString('hex')}`;
}

export function invalidateDomainCache(rawHost?: string | null): void {
  if (!rawHost) return;
  const host = normalizeCustomDomain(rawHost);
  if (host) {
    domainCache.delete(host);
  }
}

function setDomainCache(host: string, entry: CachedDomainEntry): void {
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

function getConfiguredPlatformHosts(): Set<string> {
  const hosts = new Set<string>();
  const envValues = [
    process.env.APP_URL,
    process.env.PLATFORM_PRIMARY_HOST,
    process.env.ADDITIONAL_PLATFORM_HOSTS,
  ];
  for (const raw of envValues) {
    if (!raw) continue;
    for (const part of raw.split(',')) {
      const normalized = normalizeCustomDomain(part);
      if (normalized) hosts.add(normalized);
    }
  }
  return hosts;
}

export function isCustomLookupCandidate(rawHost: string | undefined): string | null {
  if (!rawHost) return null;
  const host = normalizeCustomDomain(rawHost);
  if (!isValidCustomDomain(host)) return null;
  if (getConfiguredPlatformHosts().has(host)) return null;
  return host;
}

async function loadDomainEntry(host: string): Promise<CachedDomainEntry> {
  const cached = domainCache.get(host);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  if (!adminDb || isAdminFirestoreUnavailable()) {
    return {
      publicBranding: { matched: false },
      tenantId: null,
      status: 'missing',
      expiresAt: Date.now() + 15_000,
    };
  }

  const domainSnap = await withAdminTimeout(
    adminDb.collection('domains').doc(host).get(),
    2500
  );

  if (!domainSnap.exists) {
    const miss: CachedDomainEntry = {
      publicBranding: { matched: false },
      tenantId: null,
      status: 'missing',
      expiresAt: Date.now() + DOMAIN_MISS_TTL_MS,
    };
    setDomainCache(host, miss);
    return miss;
  }

  const mapping = domainSnap.data() as DomainMapping;
  if (!mapping || mapping.status !== 'verified' || !mapping.tenantId) {
    const unverified: CachedDomainEntry = {
      publicBranding: { matched: false },
      tenantId: mapping?.tenantId || null,
      status: mapping?.status || 'pending',
      expiresAt: Date.now() + DOMAIN_MISS_TTL_MS,
    };
    setDomainCache(host, unverified);
    return unverified;
  }

  const tenantSnap = await withAdminTimeout(
    adminDb.collection('tenants').doc(mapping.tenantId).get(),
    2500
  );

  if (!tenantSnap.exists) {
    const missingTenant: CachedDomainEntry = {
      publicBranding: { matched: false },
      tenantId: null,
      status: 'missing',
      expiresAt: Date.now() + DOMAIN_MISS_TTL_MS,
    };
    setDomainCache(host, missingTenant);
    return missingTenant;
  }

  const tenant = tenantSnap.data() as Tenant;
  if (tenant.status !== 'active') {
    const inactive: CachedDomainEntry = {
      publicBranding: { matched: false },
      tenantId: mapping.tenantId,
      status: 'disabled',
      expiresAt: Date.now() + DOMAIN_MISS_TTL_MS,
    };
    setDomainCache(host, inactive);
    return inactive;
  }

  const primaryColor = sanitizeHexColor(tenant.branding?.primaryColor);
  const logoUrl = sanitizePublicLogoUrl(tenant.branding?.logoUrl);
  const branding: { primaryColor?: string; logoUrl?: string } = {};
  if (primaryColor) branding.primaryColor = primaryColor;
  if (logoUrl) branding.logoUrl = logoUrl;

  const hit: CachedDomainEntry = {
    publicBranding: {
      matched: true,
      businessName: String(tenant.businessName || '').trim().slice(0, 160),
      ...(Object.keys(branding).length > 0 ? { branding } : {}),
    },
    tenantId: mapping.tenantId,
    status: 'verified',
    expiresAt: Date.now() + DOMAIN_HIT_TTL_MS,
  };
  setDomainCache(host, hit);
  return hit;
}

/**
 * Resolves ONLY minimal safe pre-login branding for a verified custom host.
 * Never returns tenantId, organizationId, ownerEmail, or verification tokens.
 */
export async function resolvePublicBrandingByHost(
  rawHost: string | undefined
): Promise<PublicTenantBranding> {
  const host = isCustomLookupCandidate(rawHost);
  if (!host) return { matched: false };
  const entry = await loadDomainEntry(host);
  return entry.publicBranding;
}

/**
 * Post-login check: ensures a signed-in user on a verified custom host actually
 * belongs to that host's tenant (Platform Admins bypass host pinning).
 */
export async function verifyCallerHostAccess(params: {
  rawHost: string | undefined;
  tenantId: string;
  isPlatformAdmin: boolean;
}): Promise<{ allowed: boolean; customHost: boolean; reason?: string }> {
  if (params.isPlatformAdmin) {
    return { allowed: true, customHost: false };
  }
  const host = isCustomLookupCandidate(params.rawHost);
  if (!host) {
    return { allowed: true, customHost: false };
  }
  const entry = await loadDomainEntry(host);
  if (entry.status !== 'verified' || !entry.tenantId) {
    return { allowed: true, customHost: false };
  }
  if (entry.tenantId !== params.tenantId) {
    return {
      allowed: false,
      customHost: true,
      reason: 'This account does not belong to the business assigned to this domain.',
    };
  }
  return { allowed: true, customHost: true };
}

function timingSafeTokenEquals(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate.trim(), 'utf8');
  const b = Buffer.from(expected.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function verifyDomainDnsTxt(
  rawHost: string,
  expectedToken: string
): Promise<{ verified: boolean; recordHost: string; error?: string }> {
  const host = normalizeCustomDomain(rawHost);
  const recordHost = getVerificationRecordHost(host);
  if (!isValidCustomDomain(host) || !recordHost || !expectedToken.trim()) {
    return {
      verified: false,
      recordHost,
      error: 'Invalid hostname or missing verification token.',
    };
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const txtRecords = await Promise.race([
      dns.resolveTxt(recordHost),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('DNS_TIMEOUT')), DNS_TIMEOUT_MS);
      }),
    ]);

    const matched = txtRecords.some((chunks) => {
      const joined = chunks.join('').trim();
      return timingSafeTokenEquals(joined, expectedToken);
    });

    return {
      verified: matched,
      recordHost,
      ...(matched
        ? {}
        : {
            error: `TXT record at ${recordHost} was found, but did not match the expected verification token.`,
          }),
    };
  } catch (err) {
    const code = (err as { code?: string; message?: string })?.code || (err as Error)?.message;
    if (code === 'DNS_TIMEOUT') {
      return {
        verified: false,
        recordHost,
        error: 'DNS lookup timed out. Wait for DNS propagation and try again.',
      };
    }
    if (code === 'ENOTFOUND' || code === 'ENODATA') {
      return {
        verified: false,
        recordHost,
        error: `No TXT record found yet at ${recordHost}.`,
      };
    }
    return {
      verified: false,
      recordHost,
      error: 'Unable to query DNS records right now. Please try again shortly.',
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
