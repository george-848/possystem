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
import { z } from 'zod';
import { escapeHtml, isEmailProviderConfigured, sendEmail } from '../lib/mailer.ts';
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

    const {
      organizationId,
      recipientPhone,
      message,
      sendMode,
      phoneNumberId: requestedPhoneNumberId,
    } = parsed.data;
    if (req.tenantContext && req.tenantContext.tenantId !== organizationId) {
      res.status(403).json({
        error: 'Cross-tenant WhatsApp dispatch denied.',
        requestId: req.requestId,
      });
      return;
    }

    const digits = sanitizeWhatsAppPhone(recipientPhone);
    const waUrl = buildWhatsAppUrl(digits, message);

    if (sendMode === 'wa_me') {
      res.json({
        dispatched: false,
        mode: 'wa_me_fallback',
        waUrl,
        requestId: req.requestId,
      });
      return;
    }

    const safeOrgEnvKey = organizationId.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase();
    const token =
      process.env[`WHATSAPP_ACCESS_TOKEN_${safeOrgEnvKey}`]?.trim() ||
      process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    const phoneNumberId =
      requestedPhoneNumberId?.trim() ||
      process.env[`WHATSAPP_PHONE_NUMBER_ID_${safeOrgEnvKey}`]?.trim() ||
      process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();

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
      process.env.WEBHOOK_SIGNING_SECRET?.trim() || 'skymaxpos-dev-webhook-key';
    const signature = crypto
      .createHmac('sha256', signingSecret)
      .update(bodyString)
      .digest('hex');

    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-SkymaxPOS-Event': event,
          'X-SkymaxPOS-Signature': `sha256=${signature}`,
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

    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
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

const ApiKeyGenerateSchema = z.object({
  organizationId: z.string().min(2).max(128),
  name: z.string().min(2).max(80),
  scopes: z.array(z.string().min(2).max(60)).min(1).max(20),
});

extensionsRouter.post(
  '/integrations/api-keys/generate',
  requireFirebaseAuth,
  requireTenantAccess({ permission: 'integrations.manage', allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = ApiKeyGenerateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid API key request.', requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: 'Cross-tenant API key request denied.', requestId: req.requestId });
      return;
    }
    const rawSecret = `sk_live_${crypto.randomBytes(24).toString('base64url')}`;
    const keyHash = crypto.createHash('sha256').update(rawSecret).digest('hex');
    const keyPrefix = `${rawSecret.slice(0, 14)}...${rawSecret.slice(-4)}`;
    res.status(201).json({
      keyId: `key_${crypto.randomBytes(8).toString('hex')}`,
      name: parsed.data.name,
      scopes: parsed.data.scopes,
      keyPrefix,
      keyHash,
      secretKey: rawSecret,
      createdAtIso: new Date().toISOString(),
      requestId: req.requestId,
    });
  }
);

const CustomerPaymentInitSchema = z.object({
  organizationId: z.string().min(2).max(128),
  amountMinor: z.number().int().min(100),
  currency: z.string().min(2).max(8).default('GHS'),
  email: z.string().email().optional(),
  phone: z.string().max(32).optional(),
  source: z.enum(['pos', 'storefront']).default('pos'),
  reference: z.string().min(4).max(100).optional(),
});

extensionsRouter.post(
  '/payments/initialize',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CustomerPaymentInitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment initialization payload.', requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: 'Cross-tenant payment initialization denied.', requestId: req.requestId });
      return;
    }

    const reference =
      parsed.data.reference ||
      `SKY-${parsed.data.source.toUpperCase()}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const secret = process.env.PAYSTACK_SECRET_KEY?.trim();

    if (!secret || !parsed.data.email) {
      res.json({
        mode: 'manual_verification',
        reference,
        provider: secret ? 'paystack' : 'manual',
        configured: Boolean(secret),
        requestId: req.requestId,
      });
      return;
    }

    try {
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: parsed.data.email,
          amount: parsed.data.amountMinor,
          currency: parsed.data.currency,
          reference,
          metadata: {
            organizationId: parsed.data.organizationId,
            source: parsed.data.source,
            phone: parsed.data.phone || '',
          },
        }),
        signal: AbortSignal.timeout(8000),
      });
      const json = (await response.json()) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; reference?: string };
      };
      if (!response.ok || !json.status) {
        res.status(502).json({
          error: json.message || 'Payment provider initialization failed.',
          requestId: req.requestId,
        });
        return;
      }
      res.json({
        mode: 'paystack_checkout',
        configured: true,
        provider: 'paystack',
        reference: json.data?.reference || reference,
        authorizationUrl: json.data?.authorization_url,
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach Paystack.',
        requestId: req.requestId,
      });
    }
  }
);

const CustomerPaymentVerifySchema = z.object({
  organizationId: z.string().min(2).max(128),
  reference: z.string().min(4).max(120),
});

extensionsRouter.post(
  '/payments/verify',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CustomerPaymentVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment verification payload.', requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: 'Cross-tenant payment verification denied.', requestId: req.requestId });
      return;
    }

    const secret = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!secret) {
      res.json({
        verified: false,
        mode: 'manual_unconfigured',
        reference: parsed.data.reference,
        message: 'PAYSTACK_SECRET_KEY is not configured on this server; verify manually via MoMo/Bank receipt.',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const response = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(parsed.data.reference)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${secret}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      const json = (await response.json()) as {
        status?: boolean;
        message?: string;
        data?: {
          status?: string;
          amount?: number;
          currency?: string;
          channel?: string;
          paid_at?: string;
        };
      };
      const verified = Boolean(response.ok && json.status && json.data?.status === 'success');
      res.json({
        verified,
        mode: 'paystack',
        reference: parsed.data.reference,
        amountMinor: json.data?.amount,
        currency: json.data?.currency,
        channel: json.data?.channel,
        paidAt: json.data?.paid_at,
        message: verified ? 'Payment verified with Paystack.' : json.message || 'Payment not confirmed yet.',
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to verify payment.',
        requestId: req.requestId,
      });
    }
  }
);

const AlertDigestEmailSchema = z.object({
  organizationId: z.string().min(2).max(128),
  recipients: z.array(z.string().email()).min(1).max(20),
  subject: z.string().min(3).max(180),
  bodyText: z.string().min(5).max(8000),
});

extensionsRouter.post(
  '/alerts/send-digest',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = AlertDigestEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid digest email request.', requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: 'Cross-tenant alert dispatch denied.', requestId: req.requestId });
      return;
    }
    if (!isEmailProviderConfigured()) {
      res.json({
        sent: false,
        mode: 'preview_only',
        recipientCount: parsed.data.recipients.length,
        message: 'Email provider is not configured on this server; digest saved as preview.',
        requestId: req.requestId,
      });
      return;
    }

    const htmlBody = `<div style="font-family:Arial,sans-serif;color:#172033;line-height:1.5;max-width:640px;margin:0 auto;padding:24px;border:1px solid #E2E8F0;border-radius:12px;">
      <h2 style="margin:0 0 12px;color:#0F172A;">${escapeHtml(parsed.data.subject)}</h2>
      <pre style="white-space:pre-wrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;background:#F8FAFC;padding:16px;border-radius:8px;border:1px solid #E2E8F0;margin:0;">${escapeHtml(parsed.data.bodyText)}</pre>
    </div>`;

    await sendEmail({
      to: parsed.data.recipients.join(','),
      subject: parsed.data.subject,
      text: parsed.data.bodyText,
      html: htmlBody,
    });

    res.json({
      sent: true,
      mode: 'smtp',
      recipientCount: parsed.data.recipients.length,
      requestId: req.requestId,
    });
  }
);

