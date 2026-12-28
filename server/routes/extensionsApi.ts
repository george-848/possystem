import crypto from 'crypto';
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
import {
  buildAlertDigestEmail,
  isEmailProviderConfigured,
  sendEmail,
} from '../lib/mailer.ts';
import {
  dispatchSms,
  getSmsProviderAvailability,
} from '../services/smsService.ts';
import {
  dispatchEventWebhooksServer,
  signAndDeliverWebhook,
} from '../services/webhookDispatcher.ts';
import type { StorefrontConfig } from '../../src/types/pos.ts';
import { sanitizeWhatsAppPhone, buildWhatsAppUrl } from '../../src/lib/whatsapp.ts';

export const extensionsRouter = Router();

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

    try {
      const outcome = await signAndDeliverWebhook({
        targetUrl,
        organizationId,
        event,
        isTest: true,
        payload: payload || {
          sampleSaleNumber: 'TXN-TEST-001',
          totalMinor: 12500,
          currency: 'GHS',
        },
      });
      res.json({
        ...outcome,
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Blocked webhook destination.',
        requestId: req.requestId,
      });
    }
  }
);

const WebhookDispatchEventSchema = z.object({
  organizationId: z.string().min(2).max(128),
  event: z.string().min(2).max(80),
  payload: z.record(z.string(), z.unknown()),
  endpoints: z
    .array(
      z.object({
        endpointId: z.string().min(1).max(128),
        name: z.string().min(1).max(120),
        targetUrl: z.string().url().max(500),
        events: z.array(z.string().min(1).max(80)).max(30),
        isActive: z.boolean(),
      })
    )
    .max(20)
    .optional(),
});

extensionsRouter.post(
  '/integrations/webhooks/dispatch',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = WebhookDispatchEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid webhook event payload.', requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: 'Cross-tenant webhook event denied.', requestId: req.requestId });
      return;
    }
    const result = await dispatchEventWebhooksServer({
      organizationId: parsed.data.organizationId,
      event: parsed.data.event,
      payload: parsed.data.payload,
      explicitEndpoints: parsed.data.endpoints,
    });
    res.json({ ...result, requestId: req.requestId });
  }
);

extensionsRouter.get(
  '/integrations/sms/status',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  (req: AuthenticatedRequest, res: Response) => {
    const orgId =
      req.tenantContext?.tenantId ||
      (typeof req.query.organizationId === 'string' ? req.query.organizationId.trim() : '');
    if (!orgId) {
      res.status(400).json({ error: 'organizationId is required.', requestId: req.requestId });
      return;
    }
    res.json({
      providers: getSmsProviderAvailability(orgId),
      requestId: req.requestId,
    });
  }
);

const SmsSendSchema = z.object({
  organizationId: z.string().min(2).max(128),
  provider: z.enum(['disabled', 'arkesel', 'hubtel', 'twilio', 'termii']),
  senderId: z.string().min(1).max(20).default('SkymaxPOS'),
  recipients: z.array(z.string().min(7).max(24)).min(1).max(50),
  message: z.string().min(1).max(480),
});

extensionsRouter.post(
  '/integrations/sms/send',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = SmsSendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid SMS dispatch payload.', requestId: req.requestId });
      return;
    }
    if (req.tenantContext && req.tenantContext.tenantId !== parsed.data.organizationId) {
      res.status(403).json({ error: 'Cross-tenant SMS dispatch denied.', requestId: req.requestId });
      return;
    }
    const result = await dispatchSms(parsed.data);
    res.json({ ...result, requestId: req.requestId });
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

    let publicSettings: {
      deliveryZones: unknown[];
      allowPromoCodes: boolean;
      allowGiftCards: boolean;
      requireOnlinePaymentForDelivery: boolean;
      orderTracking: Record<string, unknown>;
    } | null = null;
    try {
      const pubSnap = await adminDb.collection('publicStorefrontSettings').doc(orgId).get();
      if (pubSnap.exists) {
        const pd = pubSnap.data() as Record<string, unknown>;
        publicSettings = {
          deliveryZones: JSON.parse(String(pd.deliveryZonesJson || '[]')) as unknown[],
          allowPromoCodes: Boolean(pd.allowPromoCodes ?? true),
          allowGiftCards: Boolean(pd.allowGiftCards ?? true),
          requireOnlinePaymentForDelivery: Boolean(pd.requireOnlinePaymentForDelivery ?? false),
          orderTracking: JSON.parse(String(pd.orderTrackingJson || '{}')) as Record<string, unknown>,
        };
      }
    } catch {
      publicSettings = null;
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
        publicSettings,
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

    void dispatchEventWebhooksServer({
      organizationId: orgId,
      event: 'order.created',
      payload: {
        orderId,
        orderNumber,
        fulfillmentType: parsed.data.fulfillmentType,
        totalMinor,
        itemCount: orderItems.length,
      },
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
    const keyId = `key_${crypto.randomBytes(8).toString('hex')}`;
    const createdAtIso = new Date().toISOString();

    let persistedServerSide = false;
    if (adminDb && req.authUser?.uid) {
      try {
        await adminDb.collection('apiKeys').doc(keyId).set({
          keyId,
          organizationId: parsed.data.organizationId,
          name: parsed.data.name,
          keyPrefix,
          keyHash,
          scopes: parsed.data.scopes,
          status: 'active',
          createdBy: req.authUser.uid,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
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

    const emailContent = buildAlertDigestEmail({
      subject: parsed.data.subject,
      bodyText: parsed.data.bodyText,
    });

    await sendEmail({
      to: parsed.data.recipients.join(','),
      subject: emailContent.subject,
      text: emailContent.text,
      html: emailContent.html,
    });

    res.json({
      sent: true,
      mode: 'smtp',
      recipientCount: parsed.data.recipients.length,
      requestId: req.requestId,
    });
  }
);

extensionsRouter.all('/cron/run-scheduled-alerts', async (req: AuthenticatedRequest, res: Response) => {
  const configuredSecret = process.env.CRON_SECRET?.trim() || '';
  const authHeader = req.headers.authorization || '';
  const provided = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';

  if (!configuredSecret) {
    res.status(503).json({
      error: 'CRON_SECRET is not configured on this server.',
      requestId: req.requestId,
    });
    return;
  }

  const secretOk =
    provided.length === configuredSecret.length &&
    crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(configuredSecret));
  if (!secretOk) {
    res.status(401).json({ error: 'Unauthorized cron trigger.', requestId: req.requestId });
    return;
  }

  if (!adminDb) {
    res.status(503).json({
      error: 'Scheduled alert sweep requires Admin Firestore access.',
      code: 'admin_sdk_iam_required',
      requestId: req.requestId,
    });
    return;
  }

  try {
    const schedulesSnap = await adminDb
      .collection('tenantExtensionDocs')
      .where('namespace', '==', 'alert_schedule')
      .limit(100)
      .get();

    let processed = 0;
    let emailsSent = 0;
    let smsSent = 0;

    for (const docSnap of schedulesSnap.docs) {
      const data = docSnap.data() as Record<string, unknown>;
      const orgId = String(data.organizationId || '');
      if (!orgId) continue;

      let cfg: Record<string, unknown> = {};
      try {
        cfg = JSON.parse(String(data.payloadJson || '{}')) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (!cfg.eodReportEnabled && !cfg.lowStockDigestEnabled) continue;
      processed += 1;

      const salesSnap = await adminDb
        .collection('sales')
        .where('organizationId', '==', orgId)
        .limit(200)
        .get();
      const completed = salesSnap.docs
        .map((d) => d.data() as Record<string, unknown>)
        .filter((s) => s.saleStatus === 'completed');
      const totalMinor = completed.reduce((sum, s) => sum + (Number(s.totalMinor) || 0), 0);
      const summaryText = `Scheduled Alert Digest (${new Date().toISOString().slice(0, 10)})\nCompleted sales tracked: ${completed.length}\nTotal value (minor units): ${totalMinor}`;

      const channels = (cfg.channels || {}) as Record<string, boolean>;
      const recipients = String(cfg.eodRecipients || cfg.lowStockRecipients || '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.includes('@'));

      if (channels.email && recipients.length > 0 && isEmailProviderConfigured()) {
        const content = buildAlertDigestEmail({
          subject: 'SkymaxPOS Scheduled Daily Digest',
          bodyText: summaryText,
        });
        const mailRes = await sendEmail({
          to: recipients.join(','),
          subject: content.subject,
          text: content.text,
          html: content.html,
        });
        if (mailRes.emailed) emailsSent += 1;
      }

      if (channels.sms) {
        try {
          const msgSnap = await adminDb
            .collection('tenantExtensionDocs')
            .doc(`${orgId}_messaging_config`)
            .get();
          if (msgSnap.exists) {
            const msgCfg = JSON.parse(String(msgSnap.data()?.payloadJson || '{}')) as {
              smsProvider?: 'disabled' | 'arkesel' | 'hubtel' | 'twilio' | 'termii';
              smsSenderId?: string;
            };
            const phoneRecipients = String(cfg.eodRecipients || '')
              .split(',')
              .map((s) => s.trim())
              .filter((s) => !s.includes('@') && s.length >= 9);
            if (msgCfg.smsProvider && msgCfg.smsProvider !== 'disabled' && phoneRecipients.length > 0) {
              const smsRes = await dispatchSms({
                organizationId: orgId,
                provider: msgCfg.smsProvider,
                senderId: msgCfg.smsSenderId || 'SkymaxPOS',
                recipients: phoneRecipients,
                message: summaryText,
              });
              if (smsRes.sent) smsSent += 1;
            }
          }
        } catch {
          // Non-fatal SMS sweep error
        }
      }
    }

    res.json({
      ok: true,
      processed,
      emailsSent,
      smsSent,
      requestId: req.requestId,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Scheduled alert sweep failed.',
      requestId: req.requestId,
    });
  }
});
