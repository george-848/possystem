import { Router, type Response } from 'express';
import {
  adminDb,
  isAdminFirestoreUnavailable,
  isConfiguredPlatformAdminEmail,
  withAdminTimeout,
} from '../lib/firebaseAdmin.ts';
import {
  type AuthenticatedRequest,
  requireFirebaseAuth,
  requireTenantAccess,
} from '../middleware/auth.ts';
import {
  publicDomainRateLimiter,
  resolvePublicBrandingByHost,
  verifyCallerHostAccess,
} from '../services/domainService.ts';

export const domainsRouter = Router();

/**
 * Public pre-login branding lookup keyed strictly by Express req.hostname
 * (respecting `trust proxy: 1`). Never accepts arbitrary ?host= overrides and
 * never returns tenantId, organizationId, ownerEmail, or verification tokens.
 */
domainsRouter.get(
  '/public/tenant-by-host',
  publicDomainRateLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await resolvePublicBrandingByHost(req.hostname);
      res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=120');
      res.json(result);
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ matched: false });
    }
  }
);

/**
 * Post-login check: verifies the authenticated user belongs to the tenant
 * assigned to the current custom domain. Never grants access on its own.
 */
domainsRouter.get(
  '/auth/verify-host-access',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    if (isAdminFirestoreUnavailable() || !adminDb) {
      res.json({
        allowed: true,
        customHost: false,
        skipped: true,
        requestId: req.requestId,
      });
      return;
    }

    const uid = req.authUser?.uid || '';
    const email = (req.authUser?.email || '').toLowerCase();

    let isPlatformAdmin = isConfiguredPlatformAdminEmail(email);
    if (!isPlatformAdmin && uid) {
      try {
        const adminSnap = await withAdminTimeout(
          adminDb.collection('platformAdmins').doc(uid).get(),
          2000
        );
        const data = adminSnap.data() as { status?: string } | undefined;
        isPlatformAdmin = Boolean(adminSnap.exists && data?.status === 'active');
      } catch {
        isPlatformAdmin = false;
      }
    }

    const tenantId = req.tenantContext?.tenantId || '';
    if (!tenantId && !isPlatformAdmin) {
      res.json({
        allowed: true,
        customHost: false,
        requestId: req.requestId,
      });
      return;
    }

    try {
      const check = await verifyCallerHostAccess({
        rawHost: req.hostname,
        tenantId,
        isPlatformAdmin,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(check.allowed ? 200 : 403).json({
        ...check,
        requestId: req.requestId,
      });
    } catch {
      res.status(503).json({
        allowed: false,
        customHost: true,
        reason: 'Unable to verify domain access right now. Please retry.',
        requestId: req.requestId,
      });
    }
  }
);
