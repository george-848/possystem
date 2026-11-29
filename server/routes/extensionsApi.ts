import crypto from 'crypto';
import net from 'net';
import { Router, type Response } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import {
  adminDb,
  isAdminFirestorePermissionError,
} from '../lib/firebaseAdmin.ts';
import {
  type AuthenticatedRequest,
  requireFeature,
  requireFirebaseAuth,
  requireTenantAccess,
} from '../middleware/auth.ts';
import {
  PublicStorefrontOrderSchema,
  WebhookTestSchema,
  WhatsAppDispatchSchema,
} from '../validation/schemas.ts';
import type { StorefrontConfig } from '../../src/types/pos.ts';
import { sanitizeWhatsAppPhone, buildWhatsAppUrl } from '../../src/lib/whatsapp.ts';

export const extensionsRouter = Router();

function isBlockedPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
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
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:')
    ) {
      return true;
    }
  }
  return false;
}

function assertSafeOutboundWebhookUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS webhook destinations are allowed.');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    hostname === 'localhost' ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Private or internal webhook hostnames are blocked.');
  }
  if (net.isIP(hostname) && isBlockedPrivateIp(hostname)) {
    throw new Error('Private or loopback IP webhook targets are blocked.');
  }
  return parsed;
}

extensionsRouter.post(
  '/integrations/whatsapp-notify',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  requireFeature('basic_pos', { allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = WhatsAppDispatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid WhatsApp notification payload.',
        requestId: req.requestId,
      });
      return;
    }

    const { organizationId, recipientPhone, message } = parsed.data;
    if (req.tenantContext && req.tenantContext.tenantId !== organizationId) {
      res.status(403).json({
        error: 'Cross-tenant WhatsApp dispatch denied.',
        requestId: req.requestId,
      });
      return;
    }

    const digits = sanitizeWhatsAppPhone(recipientPhone);
    const waUrl = buildWhatsAppUrl(digits, message);

    const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();

    if (!token || !phoneNumberId || !digits) {
      res.json({
        dispatched: false,
        mode: 'wa_me_fallback',
        waUrl,
        requestId: req.requestId,
      });
      return;
    }

    try {
      const response = await fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: digits,
            type: 'text',
            text: { body: message },
          }),
          signal: AbortSignal.timeout(7000),
        }
      );

      if (!response.ok) {
        const errBody = await response.text().catch(() => response.statusText);
        res.json({
          dispatched: false,
          mode: 'wa_me_fallback',
          waUrl,
          providerError: errBody.slice(0, 200),
          requestId: req.requestId,
        });
        return;
      }

      res.json({
        dispatched: true,
        mode: 'cloud_api',
        waUrl,
        requestId: req.requestId,
      });
    } catch (err) {
      res.json({
        dispatched: false,
        mode: 'wa_me_fallback',
        waUrl,
        providerError: err instanceof Error ? err.message : 'Network error',
        requestId: req.requestId,
      });
    }
  }
);

extensionsRouter.post(
  '/integrations/webhooks/test',
  requireFirebaseAuth,
  requireTenantAccess({ permission: 'integrations.manage', allowStarterFallback: true }),
  requireFeature('custom_integrations', { allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = WebhookTestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid webhook test request.',
        requestId: req.requestId,
      });
      return;
    }

    const { organizationId, targetUrl, event, payload } = parsed.data;
    if (req.tenantContext && req.tenantContext.tenantId !== organizationId) {
      res.status(403).json({
        error: 'Cross-tenant webhook dispatch denied.',
        requestId: req.requestId,
      });
      return;
    }

    let safeUrl: URL;
    try {
      safeUrl = assertSafeOutboundWebhookUrl(targetUrl);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Blocked webhook destination.',
        requestId: req.requestId,
      });
      return;
    }

    const envelope = {
      event,
      organizationId,
      deliveredAt: new Date().toISOString(),
      test: true,
      data: payload || {
        sampleSaleNumber: 'TXN-TEST-001',
        totalMinor: 12500,
        currency: 'GHS',
      },
    };
    const bodyString = JSON.stringify(envelope);
    const signingSecret =
      process.env.WEBHOOK_SIGNING_SECRET?.trim() || 'sellarpro-dev-webhook-key';
    const signature = crypto
      .createHmac('sha256', signingSecret)
      .update(bodyString)
      .digest('hex');

    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-SellarPro-Event': event,
          'X-SellarPro-Signature': `sha256=${signature}`,
        },
        body: bodyString,
        signal: AbortSignal.timeout(7000),
      });

      const responseText = await response.text().catch(() => '');
      res.json({
        delivered: response.ok,
        httpStatus: response.status,
        responsePreview: responseText.slice(0, 240),
        signaturePreview: `sha256=${signature.slice(0, 12)}...`,
        requestId: req.requestId,
      });
    } catch (err) {
      res.json({
        delivered: false,
        httpStatus: 0,
        responsePreview:
          err instanceof Error ? err.message : 'Failed to reach webhook target.',
        requestId: req.requestId,
      });
    }
  }
);

extensionsRouter.get('/public/shop/:orgId', async (req: AuthenticatedRequest, res: Response) => {
  const orgId = req.params.orgId?.trim();
  if (!orgId || !/^[a-zA-Z0-9_\-]+$/.test(orgId)) {
    res.status(400).json({ error: 'Invalid shop identifier.', requestId: req.requestId });
    return;
  }

  if (!adminDb) {
    res.status(503).json({
      error: 'Admin database unavailable; use client storefront lookup.',
      code: 'admin_sdk_iam_required',
      requestId: req.requestId,
    });
    return;
  }

  try {
    const configSnap = await adminDb.collection('storefrontConfigs').doc(orgId).get();
    if (!configSnap.exists) {
      res.status(404).json({ error: 'Online storefront not found.', requestId: req.requestId });
      return;
    }
    const config = configSnap.data() as StorefrontConfig;
    if (!config.isPublished) {
      res.status(404).json({ error: 'This storefront is currently offline.', requestId: req.requestId });
      return;
    }

    res.json({
      storefront: {
        organizationId: config.organizationId,
        storeName: config.storeName,
        tagline: config.tagline || '',
        primaryColor: config.primaryColor,
        whatsappOrderPhone: config.whatsappOrderPhone,
        deliveryFeeMinor: config.deliveryFeeMinor,
        pickupEnabled: config.pickupEnabled,
        deliveryEnabled: config.deliveryEnabled,
        defaultBranchId: config.defaultBranchId,
        publishedCatalog: config.publishedCatalog || [],
      },
      requestId: req.requestId,
    });
  } catch (err) {
    if (isAdminFirestorePermissionError(err)) {
      res.status(503).json({
        error: 'Starter IAM fallback required.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }
    res.status(500).json({
      error: 'Unable to load storefront.',
      requestId: req.requestId,
    });
  }
});

extensionsRouter.post('/public/shop/:orgId/orders', async (req: AuthenticatedRequest, res: Response) => {
  const orgId = req.params.orgId?.trim();
  if (!orgId || !/^[a-zA-Z0-9_\-]+$/.test(orgId)) {
    res.status(400).json({ error: 'Invalid shop identifier.', requestId: req.requestId });
    return;
  }

  const parsed = PublicStorefrontOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid storefront order details.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      requestId: req.requestId,
    });
    return;
  }

  if (!adminDb) {
    res.status(503).json({
      error: 'Starter IAM fallback required.',
      code: 'admin_sdk_iam_required',
      requestId: req.requestId,
    });
    return;
  }

  try {
    const configSnap = await adminDb.collection('storefrontConfigs').doc(orgId).get();
    if (!configSnap.exists) {
      res.status(404).json({ error: 'Storefront not found.', requestId: req.requestId });
      return;
    }
    const config = configSnap.data() as StorefrontConfig;
    if (!config.isPublished) {
      res.status(403).json({ error: 'Storefront is not accepting orders.', requestId: req.requestId });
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
          requestId: req.requestId,
        });
        return;
      }
      const lineTotalMinor = catItem.sellingPriceMinor * reqItem.quantity;
      subtotalMinor += lineTotalMinor;
      orderItems.push({
        productId: catItem.productId,
        productName: catItem.name,
        sku: catItem.sku || '',
        quantity: reqItem.quantity,
        unitPriceMinor: catItem.sellingPriceMinor,
        lineTotalMinor,
      });
    }

    const deliveryFeeMinor =
      parsed.data.fulfillmentType === 'delivery'
        ? Math.max(0, config.deliveryFeeMinor || 0)
        : 0;
    const totalMinor = subtotalMinor + deliveryFeeMinor;
    const orderId = crypto.randomUUID();
    const orderNumber = `ORD-${Date.now().toString(36).toUpperCase()}`;

    await adminDb.collection('storefrontOrders').doc(orderId).set({
      orderId,
      orderNumber,
      organizationId: orgId,
      branchId: config.defaultBranchId,
      customerName: parsed.data.customerName,
      customerPhone: parsed.data.customerPhone,
      customerEmail: parsed.data.customerEmail || '',
      fulfillmentType: parsed.data.fulfillmentType,
      deliveryAddress: parsed.data.deliveryAddress || '',
      notes: parsed.data.notes || '',
      items: orderItems,
      subtotalMinor,
      deliveryFeeMinor,
      totalMinor,
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    res.status(201).json({
      orderId,
      orderNumber,
      totalMinor,
      requestId: req.requestId,
    });
  } catch (err) {
    if (isAdminFirestorePermissionError(err)) {
      res.status(503).json({
        error: 'Starter IAM fallback required.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }
    res.status(500).json({
      error: 'Unable to submit storefront order.',
      requestId: req.requestId,
    });
  }
});
