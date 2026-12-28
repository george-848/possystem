import crypto from 'crypto';
import { type NextFunction, Router, type Response } from 'express';
import { adminDb, isAdminFirestorePermissionError } from '../lib/firebaseAdmin.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';

interface ApiKeyAuthContext {
  keyId: string;
  organizationId: string;
  name: string;
  scopes: string[];
}

interface ApiKeyRequest extends AuthenticatedRequest {
  apiKeyContext?: ApiKeyAuthContext;
}

function extractApiKey(req: ApiKeyRequest): string | null {
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer sk_live_')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  return null;
}

function requireApiKeyScope(requiredScope: string) {
  return async (req: ApiKeyRequest, res: Response, next: NextFunction): Promise<void> => {
    const rawKey = extractApiKey(req);
    if (!rawKey || !rawKey.startsWith('sk_live_')) {
      res.status(401).json({
        error: 'Missing or invalid API key. Pass X-API-Key header or Bearer sk_live_ token.',
        requestId: req.requestId,
      });
      return;
    }

    if (!adminDb) {
      res.status(503).json({
        error: 'API key authentication requires Admin Firestore access on this server.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');

    try {
      const snap = await adminDb
        .collection('apiKeys')
        .where('keyHash', '==', keyHash)
        .limit(1)
        .get();

      if (snap.empty) {
        res.status(401).json({ error: 'API key not recognized.', requestId: req.requestId });
        return;
      }

      const docSnap = snap.docs[0];
      const data = docSnap.data() as Record<string, unknown>;
      const storedHash = String(data.keyHash || '');
      const hashMatches =
        storedHash.length === keyHash.length &&
        crypto.timingSafeEqual(Buffer.from(storedHash), Buffer.from(keyHash));

      if (!hashMatches || data.status !== 'active') {
        res.status(403).json({ error: 'API key is revoked or inactive.', requestId: req.requestId });
        return;
      }

      const scopes = Array.isArray(data.scopes) ? data.scopes.map(String) : [];
      if (!scopes.includes(requiredScope) && !scopes.includes('*')) {
        res.status(403).json({
          error: `API key lacks required scope: ${requiredScope}`,
          requestId: req.requestId,
        });
        return;
      }

      const organizationId = String(data.organizationId || '');
      if (!organizationId) {
        res.status(403).json({ error: 'API key is missing organization scope.', requestId: req.requestId });
        return;
      }

      req.apiKeyContext = {
        keyId: String(data.keyId || docSnap.id),
        organizationId,
        name: String(data.name || ''),
        scopes,
      };

      // Best-effort lastUsedAtIso update without blocking request
      void docSnap.ref
        .update({ lastUsedAtIso: new Date().toISOString() })
        .catch(() => {});

      next();
    } catch (err) {
      if (isAdminFirestorePermissionError(err)) {
        res.status(503).json({
          error: 'API key lookup unavailable under current IAM permissions.',
          code: 'admin_sdk_iam_required',
          requestId: req.requestId,
        });
        return;
      }
      res.status(500).json({ error: 'API key verification failed.', requestId: req.requestId });
    }
  };
}

export const externalApiRouter = Router();

externalApiRouter.get('/sales', requireApiKeyScope('sales:read'), async (req: ApiKeyRequest, res: Response) => {
  const ctx = req.apiKeyContext!;
  const limitRaw = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const snap = await adminDb!
    .collection('sales')
    .where('organizationId', '==', ctx.organizationId)
    .limit(limitRaw)
    .get();
  res.json({
    organizationId: ctx.organizationId,
    count: snap.size,
    data: snap.docs.map((d) => d.data()),
    requestId: req.requestId,
  });
});

externalApiRouter.get('/products', requireApiKeyScope('products:read'), async (req: ApiKeyRequest, res: Response) => {
  const ctx = req.apiKeyContext!;
  const limitRaw = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
  const snap = await adminDb!
    .collection('products')
    .where('organizationId', '==', ctx.organizationId)
    .limit(limitRaw)
    .get();
  res.json({
    organizationId: ctx.organizationId,
    count: snap.size,
    data: snap.docs.map((d) => d.data()),
    requestId: req.requestId,
  });
});

externalApiRouter.get('/inventory', requireApiKeyScope('inventory:read'), async (req: ApiKeyRequest, res: Response) => {
  const ctx = req.apiKeyContext!;
  const limitRaw = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
  const snap = await adminDb!
    .collection('branchInventory')
    .where('organizationId', '==', ctx.organizationId)
    .limit(limitRaw)
    .get();
  res.json({
    organizationId: ctx.organizationId,
    count: snap.size,
    data: snap.docs.map((d) => d.data()),
    requestId: req.requestId,
  });
});

externalApiRouter.get('/customers', requireApiKeyScope('customers:read'), async (req: ApiKeyRequest, res: Response) => {
  const ctx = req.apiKeyContext!;
  const limitRaw = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
  const snap = await adminDb!
    .collection('customers')
    .where('organizationId', '==', ctx.organizationId)
    .limit(limitRaw)
    .get();
  res.json({
    organizationId: ctx.organizationId,
    count: snap.size,
    data: snap.docs.map((d) => d.data()),
    requestId: req.requestId,
  });
});

externalApiRouter.get('/reports/summary', requireApiKeyScope('reports:read'), async (req: ApiKeyRequest, res: Response) => {
  const ctx = req.apiKeyContext!;
  const [salesSnap, productsSnap, customersSnap] = await Promise.all([
    adminDb!.collection('sales').where('organizationId', '==', ctx.organizationId).limit(500).get(),
    adminDb!.collection('products').where('organizationId', '==', ctx.organizationId).limit(500).get(),
    adminDb!.collection('customers').where('organizationId', '==', ctx.organizationId).limit(500).get(),
  ]);
  const completedSales = salesSnap.docs
    .map((d) => d.data() as Record<string, unknown>)
    .filter((s) => s.saleStatus === 'completed');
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
      customerCount: customersSnap.size,
    },
    requestId: req.requestId,
  });
});
