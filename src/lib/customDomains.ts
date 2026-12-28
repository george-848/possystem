export const DOMAIN_VERIFICATION_PREFIX = '_skymaxpos-verify';
export const MAX_CUSTOM_DOMAIN_LENGTH = 160;
export const MAX_PUBLIC_LOGO_URL_LENGTH = 2048;

const FQDN_REGEX =
  /^(?=.{4,160}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const IPV4_REGEX = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

const RESERVED_EXACT_HOSTS = new Set<string>(['localhost', '127.0.0.1', '0.0.0.0']);
const RESERVED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.run.app',
  '.vercel.app',
  '.web.app',
  '.firebaseapp.com',
  '.googleapis.com',
  '.appspot.com',
  '.cloudfunctions.net',
  '.netlify.app',
  '.pages.dev',
  '.github.io',
] as const;

export type DomainMappingStatus = 'pending' | 'verified' | 'disabled';

export interface DomainMapping {
  hostname: string;
  tenantId: string;
  organizationId: string;
  status: DomainMappingStatus;
  verificationToken: string;
  verifiedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DomainMappingSummary {
  hostname: string;
  status: DomainMappingStatus;
  verificationRecordHost: string;
  verificationToken: string;
  verifiedAt?: unknown;
}

export interface PublicTenantBranding {
  matched: boolean;
  businessName?: string;
  branding?: {
    primaryColor?: string;
    logoUrl?: string;
  };
}

/**
 * Normalizes user-entered or incoming hostname strings to lowercase bare FQDNs.
 * Strips URL schemes, paths, queries, fragments, ports, and trailing dots.
 */
export function normalizeCustomDomain(raw: string): string {
  if (typeof raw !== 'string') return '';
  let value = raw.trim().toLowerCase();
  if (!value) return '';

  // Strip scheme if user pasted a full URL
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  // Strip path, query, fragment
  value = value.split(/[/?#]/, 1)[0] || '';
  // Strip userinfo if present
  const atIdx = value.lastIndexOf('@');
  if (atIdx !== -1) {
    value = value.slice(atIdx + 1);
  }
  // Strip IPv6 brackets or port suffix
  if (value.startsWith('[')) {
    const endIdx = value.indexOf(']');
    if (endIdx !== -1) {
      value = value.slice(1, endIdx);
    }
  } else if (value.includes(':')) {
    value = value.split(':', 1)[0] || '';
  }
  // Strip trailing DNS root dot
  value = value.replace(/\.+$/, '');
  return value.slice(0, MAX_CUSTOM_DOMAIN_LENGTH);
}

export function isReservedPlatformHost(rawHost: string): boolean {
  const host = normalizeCustomDomain(rawHost);
  if (!host) return true;
  if (RESERVED_EXACT_HOSTS.has(host) || IPV4_REGEX.test(host) || host.includes(':')) {
    return true;
  }
  return RESERVED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export function isValidCustomDomain(rawHost: string): boolean {
  const host = normalizeCustomDomain(rawHost);
  if (!host || host.length > MAX_CUSTOM_DOMAIN_LENGTH) return false;
  if (IPV4_REGEX.test(host) || host.includes(':')) return false;
  if (isReservedPlatformHost(host)) return false;
  return FQDN_REGEX.test(host);
}

export function getVerificationRecordHost(rawHost: string): string {
  const host = normalizeCustomDomain(rawHost);
  return host ? `${DOMAIN_VERIFICATION_PREFIX}.${host}` : '';
}

export function sanitizeHexColor(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return HEX_COLOR_REGEX.test(trimmed) ? trimmed.toUpperCase() : undefined;
}

/**
 * Allows only clean https:// logo URLs with no embedded credentials.
 * Blocks http:, javascript:, data:, vbscript:, and malformed URLs.
 */
export function sanitizePublicLogoUrl(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PUBLIC_LOGO_URL_LENGTH) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (parsed.username || parsed.password) return undefined;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || IPV4_REGEX.test(host) || host.includes(':')) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/**
 * Browser helper: returns normalized window.location.hostname only when the app
 * is served on a non-reserved custom hostname. Returns null on default hosts.
 */
export function getActiveCustomHostname(): string | null {
  if (typeof window === 'undefined' || !window.location?.hostname) return null;
  const host = normalizeCustomDomain(window.location.hostname);
  return isValidCustomDomain(host) ? host : null;
}

/**
 * Creates a cryptographically random DNS verification token value in browsers
 * (used only in the Starter-tier client fallback when Admin API is unavailable).
 */
export function createClientVerificationToken(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `skymax-verify=${hex}`;
  }
  return `skymax-verify=${Date.now().toString(16)}${Math.random().toString(16).slice(2, 14)}`;
}
