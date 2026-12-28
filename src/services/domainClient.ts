import {
  getActiveCustomHostname,
  type PublicTenantBranding,
  sanitizeHexColor,
  sanitizePublicLogoUrl,
} from '../lib/customDomains';
import { auth } from '../lib/firebase';

let cachedBrandingPromise: Promise<PublicTenantBranding> | null = null;
let cachedHost: string | null = null;

/**
 * Fetches minimal public branding for the current custom domain once per session.
 * Returns immediately with zero network traffic on default platform hosts.
 */
export function fetchCustomDomainBranding(): Promise<PublicTenantBranding> {
  const host = getActiveCustomHostname();
  if (!host) {
    return Promise.resolve({ matched: false });
  }
  if (cachedBrandingPromise && cachedHost === host) {
    return cachedBrandingPromise;
  }
  cachedHost = host;
  cachedBrandingPromise = (async (): Promise<PublicTenantBranding> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch('/api/public/tenant-by-host', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) return { matched: false };
      const data = (await res.json()) as PublicTenantBranding;
      if (!data || !data.matched || !data.businessName) {
        return { matched: false };
      }
      const primaryColor = sanitizeHexColor(data.branding?.primaryColor);
      const logoUrl = sanitizePublicLogoUrl(data.branding?.logoUrl);
      const branding: { primaryColor?: string; logoUrl?: string } = {};
      if (primaryColor) branding.primaryColor = primaryColor;
      if (logoUrl) branding.logoUrl = logoUrl;
      return {
        matched: true,
        businessName: String(data.businessName).trim().slice(0, 160),
        ...(Object.keys(branding).length > 0 ? { branding } : {}),
      };
    } catch {
      return { matched: false };
    } finally {
      window.clearTimeout(timer);
    }
  })();
  return cachedBrandingPromise;
}

export interface HostAccessCheckResult {
  allowed: boolean;
  customHost: boolean;
  reason?: string;
}

/**
 * Verifies post-login that the signed-in user belongs to the tenant pinned to
 * the current custom hostname. Immediately allows default platform hosts.
 */
export async function verifyCustomHostAccess(
  organizationId?: string
): Promise<HostAccessCheckResult> {
  const host = getActiveCustomHostname();
  if (!host) {
    return { allowed: true, customHost: false };
  }
  const user = auth.currentUser;
  if (!user) {
    return { allowed: true, customHost: false };
  }

  try {
    const token = await user.getIdToken();
    const url = organizationId
      ? `/api/auth/verify-host-access?organizationId=${encodeURIComponent(organizationId)}`
      : '/api/auth/verify-host-access';
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
    const data = (await res.json().catch(() => ({}))) as {
      allowed?: boolean;
      customHost?: boolean;
      reason?: string;
    };
    if (res.status === 403 && data.allowed === false) {
      return {
        allowed: false,
        customHost: true,
        reason:
          data.reason ||
          'This account does not belong to the business assigned to this domain.',
      };
    }
    if (res.ok) {
      return {
        allowed: data.allowed !== false,
        customHost: Boolean(data.customHost),
        reason: data.reason,
      };
    }
    return { allowed: true, customHost: true };
  } catch {
    return { allowed: true, customHost: false };
  }
}
