import type { NextFunction, Response } from 'express';
import type { FeatureKey, PlatformAdmin, QuotaResourceKey } from '../../src/types/pos.ts';
import {
  adminDb,
  isAdminFirestorePermissionError,
  isAdminFirestoreUnavailable,
  isConfiguredPlatformAdminEmail,
  withAdminTimeout,
} from '../lib/firebaseAdmin.ts';
import {
  enforceFeatureAccessServer,
  enforceQuotaServer,
  verifyTenantMembershipServer,
} from '../services/entitlementServer.ts';
import {
  apiRateLimiter,
  attachRequestContext,
  type AuthenticatedRequest,
  requireFirebaseAuth,
} from './requestAuth.ts';

export {
  apiRateLimiter,
  attachRequestContext,
  type AuthenticatedRequest,
  requireFirebaseAuth,
};

export function extractRequestedTenantId(req: AuthenticatedRequest): string | undefined {
  const bodyTenant =
    typeof req.body?.organizationId === 'string'
      ? req.body.organizationId
      : typeof req.body?.tenantId === 'string'
        ? req.body.tenantId
        : undefined;
  const queryTenant =
    typeof req.query?.organizationId === 'string'
      ? req.query.organizationId
      : typeof req.query?.tenantId === 'string'
        ? req.query.tenantId
        : undefined;
  const headerTenant =
    typeof req.headers['x-tenant-id'] === 'string' ? req.headers['x-tenant-id'] : undefined;

  return (bodyTenant || queryTenant || headerTenant)?.trim() || undefined;
}

/**
 * Verifies caller is an active member of the requested (or active) tenant and checks optional RBAC permission.
 * Returns 503 with `code: 'admin_sdk_iam_required'` if server Admin SDK lacks IAM permissions on Starter Tier.
 */
export function requireTenantAccess(options?: {
  permission?: string;
  allowStarterFallback?: boolean;
}) {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.', requestId: req.requestId });
      return;
    }

    if (isAdminFirestoreUnavailable()) {
      if (options?.allowStarterFallback) {
        next();
        return;
      }
      res.status(503).json({
        error:
          'Server-side Firestore IAM access is not enabled on this project yet. Grant roles/datastore.user to enable server enforcement.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const requestedTenantId = extractRequestedTenantId(req);

    try {
      const membership = await withAdminTimeout(
        verifyTenantMembershipServer(req.authUser.uid, requestedTenantId),
        2500
      );

      if (
        options?.permission &&
        !membership.isOrgSuperAdmin &&
        !membership.permissions.has(options.permission)
      ) {
        res.status(403).json({
          error: `Permission denied: requires ${options.permission}.`,
          requestId: req.requestId,
        });
        return;
      }

      req.tenantContext = membership;
      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'DEDICATED_TENANT_MISMATCH') {
        res.status(403).json({
          error: 'This dedicated deployment serves a single isolated tenant.',
          requestId: req.requestId,
        });
        return;
      }
      if (
        msg === 'TENANT_ACCESS_DENIED' ||
        msg === 'NO_TENANT_MEMBERSHIP' ||
        msg === 'USER_SUSPENDED'
      ) {
        res.status(403).json({
          error: 'Cross-tenant access denied: active tenant membership not found.',
          code: msg,
          requestId: req.requestId,
        });
        return;
      }
      if (msg === 'ADMIN_DB_UNAVAILABLE' || isAdminFirestorePermissionError(err)) {
        if (options?.allowStarterFallback) {
          next();
          return;
        }
        res.status(503).json({
          error:
            'Server-side Firestore IAM access is not enabled on this project yet. Grant roles/datastore.user to enable server enforcement.',
          code: 'admin_sdk_iam_required',
          requestId: req.requestId,
        });
        return;
      }
      res.status(500).json({
        error: 'Unable to verify tenant membership.',
        requestId: req.requestId,
      });
    }
  };
}

export function requireFeature(
  featureKey: FeatureKey,
  options?: { allowStarterFallback?: boolean }
) {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const tenantId = req.tenantContext?.tenantId;
    if (!tenantId) {
      if (options?.allowStarterFallback) {
        next();
        return;
      }
      res.status(403).json({
        error: 'Verified tenant context is required.',
        requestId: req.requestId,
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
          code: 'feature_entitlement_blocked',
          featureKey,
          planId: check.entitlements.plan.planId,
          effectiveStatus: check.entitlements.effectiveStatus,
          requestId: req.requestId,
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
        error: 'Unable to evaluate subscription feature entitlement.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'entitlement_error',
        requestId: req.requestId,
      });
    }
  };
}

export function requireQuotaAvailable(resourceKey: QuotaResourceKey) {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const tenantId = req.tenantContext?.tenantId;
    if (!tenantId) {
      res.status(403).json({ error: 'Verified tenant context is required.', requestId: req.requestId });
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
          code: 'quota_limit_reached',
          quotaResource: resourceKey,
          planId: check.entitlements.plan.planId,
          requestId: req.requestId,
        });
        return;
      }
      next();
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to evaluate subscription quota.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'quota_error',
        requestId: req.requestId,
      });
    }
  };
}

export async function requirePlatformAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.', requestId: req.requestId });
    return;
  }

  if (!req.authUser.emailVerified) {
    res.status(403).json({
      error: 'Verified email required for Platform Super Admin operations.',
      requestId: req.requestId,
    });
    return;
  }

  if (isConfiguredPlatformAdminEmail(req.authUser.email)) {
    req.platformAdmin = {
      uid: req.authUser.uid,
      email: req.authUser.email || '',
      role: 'platform_owner',
    };
    next();
    return;
  }

  if (!adminDb) {
    res.status(403).json({
      error: 'Platform Super Admin privileges required.',
      requestId: req.requestId,
    });
    return;
  }

  try {
    const snap = await withAdminTimeout(
      adminDb.collection('platformAdmins').doc(req.authUser.uid).get(),
      2500
    );
    if (snap.exists) {
      const admin = snap.data() as PlatformAdmin;
      if (admin.isActive) {
        req.platformAdmin = {
          uid: req.authUser.uid,
          email: admin.email || req.authUser.email || '',
          role: admin.role,
        };
        next();
        return;
      }
    }
    res.status(403).json({
      error: 'Unauthorized: Platform Super Admin access required.',
      requestId: req.requestId,
    });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 403).json({
      error: isAdminFirestorePermissionError(err)
        ? 'Platform Super Admin verification requires server Firestore IAM permissions.'
        : 'Unauthorized: Platform Super Admin access required.',
      code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'forbidden',
      requestId: req.requestId,
    });
  }
}
