import crypto from 'crypto';
import { type NextFunction, Router, type Response } from 'express';
import { z } from 'zod';
import { calculateOrderTotals } from '../../src/lib/money.ts';
import {
  firebaseProjectId,
  firestoreDatabaseId,
} from '../lib/firebaseAdmin.ts';
import {
  type AuthenticatedRequest,
  requireFeature,
  requireFirebaseAuth,
  requirePlatformAdmin,
  requireTenantAccess,
} from '../middleware/auth.ts';
import { enforceQuotaServer } from '../services/entitlementServer.ts';
import {
  listTerminalStatusesServer,
  recordTerminalHeartbeatServer,
} from '../services/terminalPresenceServer.ts';
import {
  CheckoutVerifySchema,
  CsvExportSchema,
  InvitationEmailSchema,
  TerminalHeartbeatSchema,
} from '../validation/schemas.ts';
import { escapeHtml, isEmailProviderConfigured, sendEmail } from '../lib/mailer.ts';
import { billingRouter } from './billingApi.ts';
import { extensionsRouter } from './extensionsApi.ts';
import { otpRouter } from './otpApi.ts';
import { platformAdminRouter } from './platformAdminApi.ts';
import { saasRouter } from './saasApi.ts';

export const apiRouter = Router();

apiRouter.use(otpRouter);
apiRouter.use(saasRouter);
apiRouter.use(billingRouter);
apiRouter.use(platformAdminRouter);
apiRouter.use(extensionsRouter);

apiRouter.get('/health', (req: AuthenticatedRequest, res: Response) => {
  res.json({
    status: 'ok',
    service: 'multibranch-pos-saas-api',
    timestamp: new Date().toISOString(),
    requestId: req.requestId,
  });
});

apiRouter.post('/auth/verify', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({
    verified: true,
    user: req.authUser,
    requestId: req.requestId,
  });
});

const REST_MEMBERSHIP_TTL_MS = 60_000;
const restMembershipCache = new Map<string, { allowed: boolean; expiresAt: number }>();

function extractBearerToken(req: AuthenticatedRequest): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

function getFirestoreStringField(
  fields: Record<string, unknown> | undefined,
  key: string
): string {
  if (!fields || typeof fields !== 'object') return '';
  const entry = fields[key];
  if (entry && typeof entry === 'object' && 'stringValue' in entry) {
    return String((entry as { stringValue?: unknown }).stringValue || '').trim();
  }
  return '';
}

async function fetchFirestoreDocWithUserToken(
  token: string,
  collectionName: string,
  docId: string
): Promise<Record<string, unknown> | null> {
  if (!firebaseProjectId || !docId) return null;
  const dbSegment = firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseProjectId
  )}/databases/${encodeURIComponent(dbSegment)}/documents/${encodeURIComponent(
    collectionName
  )}/${encodeURIComponent(docId)}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, unknown> };
    return json.fields && typeof json.fields === 'object' ? json.fields : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function verifyCallerTenantAccessFallback(
  req: AuthenticatedRequest,
  organizationId: string
): Promise<boolean> {
  const uid = req.authUser?.uid;
  const orgId = organizationId.trim();
  if (!uid || !orgId) return false;

  if (req.tenantContext) {
    return req.tenantContext.tenantId === orgId;
  }

  const cacheKey = `${uid}::${orgId}`;
  const cached = restMembershipCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.allowed;
  }

  const token = extractBearerToken(req);
  if (!token) return false;

  const userFields = await fetchFirestoreDocWithUserToken(token, 'users', uid);
  let allowed =
    getFirestoreStringField(userFields || undefined, 'organizationId') === orgId &&
    getFirestoreStringField(userFields || undefined, 'accountStatus') === 'active';

  if (!allowed) {
    const membershipFields = await fetchFirestoreDocWithUserToken(
      token,
      'tenantMemberships',
      `${orgId}_${uid}`
    );
    allowed =
      getFirestoreStringField(membershipFields || undefined, 'tenantId') === orgId &&
      getFirestoreStringField(membershipFields || undefined, 'status') === 'active';
  }

  if (restMembershipCache.size > 1000) {
    const now = Date.now();
    for (const [k, v] of restMembershipCache.entries()) {
      if (v.expiresAt <= now) restMembershipCache.delete(k);
    }
  }
  restMembershipCache.set(cacheKey, {
    allowed,
    expiresAt: Date.now() + (allowed ? REST_MEMBERSHIP_TTL_MS : 10_000),
  });
  return allowed;
}

apiRouter.post(
  '/pos/terminal-heartbeat',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = TerminalHeartbeatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid terminal heartbeat payload.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId: req.requestId,
      });
      return;
    }

    const authorizedForOrg = await verifyCallerTenantAccessFallback(
      req,
      parsed.data.organizationId
    );
    if (!authorizedForOrg) {
      res.status(403).json({
        error: 'Cross-tenant terminal heartbeat denied.',
        requestId: req.requestId,
      });
      return;
    }

    const terminal = await recordTerminalHeartbeatServer({
      ...parsed.data,
      userId: req.authUser!.uid,
      userName: parsed.data.userName || req.authUser?.email || 'Staff',
    });

    res.json({
      ok: true,
      terminal,
      serverTimeIso: new Date().toISOString(),
      requestId: req.requestId,
    });
  }
);

const authorizeTerminalStatusRead = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  if (String(req.query.includeAllOrgs) === 'true') {
    await requirePlatformAdmin(req, res, next);
    return;
  }
  await requireTenantAccess({ allowStarterFallback: true })(req, res, next);
};

apiRouter.get(
  '/pos/terminal-status',
  requireFirebaseAuth,
  authorizeTerminalStatusRead,
  async (req: AuthenticatedRequest, res: Response) => {
    const includeAllOrgs = String(req.query.includeAllOrgs) === 'true';
    const requestedOrgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId.trim()
        : '';

    if (!includeAllOrgs) {
      const targetOrgId = req.tenantContext?.tenantId || requestedOrgId;
      if (!targetOrgId) {
        res.status(400).json({
          error: 'organizationId is required.',
          requestId: req.requestId,
        });
        return;
      }
      if (
        req.tenantContext &&
        requestedOrgId &&
        req.tenantContext.tenantId !== requestedOrgId
      ) {
        res.status(403).json({
          error: 'Cross-tenant terminal status access denied.',
          requestId: req.requestId,
        });
        return;
      }

      if (!req.tenantContext) {
        const authorizedForOrg = await verifyCallerTenantAccessFallback(req, targetOrgId);
        if (!authorizedForOrg) {
          res.status(403).json({
            error: 'Cross-tenant terminal status access denied.',
            requestId: req.requestId,
          });
          return;
        }
      }

      const terminals = await listTerminalStatusesServer({
        organizationId: targetOrgId,
        includeAllOrgs: false,
      });
      res.json({
        terminals,
        serverTimeIso: new Date().toISOString(),
        requestId: req.requestId,
      });
      return;
    }

    if (!req.platformAdmin) {
      res.status(403).json({
        error: 'Platform Super Admin access required for cross-tenant terminal status.',
        requestId: req.requestId,
      });
      return;
    }

    const terminals = await listTerminalStatusesServer({
      includeAllOrgs: true,
    });
    res.json({
      terminals,
      serverTimeIso: new Date().toISOString(),
      requestId: req.requestId,
    });
  }
);

const CUSTOMER_DISPLAY_TTL_MS = 2 * 60 * 60 * 1000;
const CUSTOMER_DISPLAY_MAX_ENTRIES = 500;

const CustomerDisplayLineSchema = z.object({
  productId: z.string().min(1).max(160),
  productName: z.string().min(1).max(240),
  unitCode: z.string().max(32).optional(),
  quantity: z.number().finite().min(0).max(1_000_000),
  unitPriceMinor: z.number().finite().min(0).max(100_000_000_000),
  discountMinor: z.number().finite().min(0).max(100_000_000_000),
  lineTotalMinor: z.number().finite().min(0).max(100_000_000_000),
});

const CustomerDisplayPayloadSchema = z.object({
  organizationId: z.string().min(1).max(128),
  branchId: z.string().min(1).max(128),
  organizationName: z.string().min(1).max(200),
  branchName: z.string().min(1).max(200),
  currencySymbol: z.string().min(1).max(16),
  logoUrl: z.string().max(2048).optional(),
  status: z.enum(['idle', 'active_cart', 'completed']),
  customerName: z.string().max(160).optional(),
  transactionNumber: z.string().max(80).optional(),
  items: z.array(CustomerDisplayLineSchema).max(500),
  subtotalMinor: z.number().finite().min(0).max(100_000_000_000),
  discountMinor: z.number().finite().min(0).max(100_000_000_000),
  promoCode: z.string().max(80).optional(),
  promoDiscountMinor: z.number().finite().min(0).max(100_000_000_000).optional(),
  loyaltyDiscountMinor: z.number().finite().min(0).max(100_000_000_000).optional(),
  taxMinor: z.number().finite().min(0).max(100_000_000_000),
  totalMinor: z.number().finite().min(0).max(100_000_000_000),
  tenderedMinor: z.number().finite().min(0).max(100_000_000_000).optional(),
  changeMinor: z.number().finite().min(0).max(100_000_000_000).optional(),
  updatedAt: z.number().finite().positive(),
});

type CustomerDisplaySnapshot = z.infer<typeof CustomerDisplayPayloadSchema>;

const customerDisplayStore = new Map<
  string,
  { payload: CustomerDisplaySnapshot; expiresAt: number }
>();

function pruneCustomerDisplayStore(now: number): void {
  for (const [key, entry] of customerDisplayStore.entries()) {
    if (entry.expiresAt <= now) {
      customerDisplayStore.delete(key);
    }
  }
  if (customerDisplayStore.size > CUSTOMER_DISPLAY_MAX_ENTRIES) {
    const entries = Array.from(customerDisplayStore.entries()).sort(
      (a, b) => a[1].payload.updatedAt - b[1].payload.updatedAt
    );
    const removeCount = customerDisplayStore.size - CUSTOMER_DISPLAY_MAX_ENTRIES;
    for (let i = 0; i < removeCount; i++) {
      customerDisplayStore.delete(entries[i][0]);
    }
  }
}

function isCallerAllowedForBranch(
  req: AuthenticatedRequest,
  branchId: string
): boolean {
  if (!req.tenantContext) return true;
  if (req.tenantContext.isOrgSuperAdmin) return true;
  return req.tenantContext.branchIds.includes(branchId);
}

apiRouter.post(
  '/pos/customer-display',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CustomerDisplayPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid customer display payload.',
        requestId: req.requestId,
      });
      return;
    }

    const data = parsed.data;
    const authorizedForOrg = await verifyCallerTenantAccessFallback(
      req,
      data.organizationId
    );
    if (!authorizedForOrg || !isCallerAllowedForBranch(req, data.branchId)) {
      res.status(403).json({
        error: 'Cross-tenant or unauthorized branch customer display publish denied.',
        requestId: req.requestId,
      });
      return;
    }

    const now = Date.now();
    const key = `${data.organizationId}::${data.branchId}`;
    const existing = customerDisplayStore.get(key);
    if (existing && existing.payload.updatedAt > data.updatedAt) {
      res.json({
        ok: true,
        ignoredStale: true,
        updatedAt: existing.payload.updatedAt,
        requestId: req.requestId,
      });
      return;
    }

    pruneCustomerDisplayStore(now);
    customerDisplayStore.set(key, {
      payload: data,
      expiresAt: now + CUSTOMER_DISPLAY_TTL_MS,
    });

    res.json({
      ok: true,
      updatedAt: data.updatedAt,
      requestId: req.requestId,
    });
  }
);

apiRouter.get(
  '/pos/customer-display',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const organizationId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId.trim()
        : '';
    const branchId =
      typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const sinceRaw = Number(req.query.since);
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;

    if (!organizationId || !branchId) {
      res.status(400).json({
        error: 'organizationId and branchId are required.',
        requestId: req.requestId,
      });
      return;
    }

    const authorizedForOrg = await verifyCallerTenantAccessFallback(
      req,
      organizationId
    );
    if (!authorizedForOrg || !isCallerAllowedForBranch(req, branchId)) {
      res.status(403).json({
        error: 'Cross-tenant or unauthorized branch customer display read denied.',
        requestId: req.requestId,
      });
      return;
    }

    const now = Date.now();
    const key = `${organizationId}::${branchId}`;
    const entry = customerDisplayStore.get(key);
    if (!entry || entry.expiresAt <= now) {
      if (entry) customerDisplayStore.delete(key);
      res.json({
        ok: true,
        payload: null,
        requestId: req.requestId,
      });
      return;
    }

    if (since > 0 && entry.payload.updatedAt <= since) {
      res.json({
        ok: true,
        unchanged: true,
        updatedAt: entry.payload.updatedAt,
        requestId: req.requestId,
      });
      return;
    }

    res.json({
      ok: true,
      payload: entry.payload,
      updatedAt: entry.payload.updatedAt,
      requestId: req.requestId,
    });
  }
);

apiRouter.post(
  '/pos/verify-checkout',
  requireFirebaseAuth,
  requireTenantAccess({ permission: 'sales.create', allowStarterFallback: true }),
  requireFeature('basic_pos', { allowStarterFallback: true }),
  (req: AuthenticatedRequest, res: Response) => {
    const parsed = CheckoutVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid checkout payload.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId: req.requestId,
      });
      return;
    }

    const {
      organizationId,
      branchId,
      items,
      orderDiscountMinor,
      loyaltyDiscountMinor,
      storeCreditUsedMinor,
      allowCreditSale,
      defaultTaxRateBps,
      taxIncludedInPrice,
      payments,
    } = parsed.data;

    if (req.tenantContext) {
      if (req.tenantContext.tenantId !== organizationId) {
        res.status(403).json({
          error: 'Cross-tenant POS checkout denied.',
          requestId: req.requestId,
        });
        return;
      }
      if (
        !req.tenantContext.isOrgSuperAdmin &&
        !req.tenantContext.branchIds.includes(branchId)
      ) {
        res.status(403).json({
          error: 'You are not assigned to this retail branch.',
          requestId: req.requestId,
        });
        return;
      }
    }

    const totals = calculateOrderTotals(
      items,
      orderDiscountMinor,
      defaultTaxRateBps,
      Boolean(taxIncludedInPrice)
    );
    const totalPaidMinor = payments.reduce((sum, p) => sum + p.amountMinor, 0);
    const paymentStoreCreditMinor = payments
      .filter((p) => p.method === 'store_credit')
      .reduce((sum, p) => sum + p.amountMinor, 0);
    const extraStoreCreditMinor = paymentStoreCreditMinor > 0 ? 0 : storeCreditUsedMinor || 0;
    const totalSettledMinor = totalPaidMinor + (loyaltyDiscountMinor || 0) + extraStoreCreditMinor;

    if (!allowCreditSale && totalSettledMinor < totals.totalMinor) {
      res.status(422).json({
        error: 'Total payment tendered is less than the calculated grand total.',
        totals,
        totalPaidMinor: totalSettledMinor,
        requestId: req.requestId,
      });
      return;
    }

    const now = new Date();
    const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate()
    ).padStart(2, '0')}`;
    const randomSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const transactionNumber = `TXN-${datePart}-${randomSuffix}`;
    const changeMinor = Math.max(0, totalSettledMinor - totals.totalMinor);
    const creditBalanceMinor = allowCreditSale
      ? Math.max(0, totals.totalMinor - totalSettledMinor)
      : 0;

    res.json({
      verified: true,
      transactionNumber,
      totals,
      totalPaidMinor: totalSettledMinor,
      creditBalanceMinor,
      changeMinor,
      paymentIntegrationNote:
        'Cash payments settle immediately; Mobile Money, Card, Bank Transfer, Store Credit, and Customer Credit are logged on the ledger.',
      requestId: req.requestId,
    });
  }
);

function sanitizeCsvCell(value: string | number | boolean | null): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

apiRouter.post(
  '/reports/export-csv',
  requireFirebaseAuth,
  requireTenantAccess({ allowStarterFallback: true }),
  requireFeature('basic_reports', { allowStarterFallback: true }),
  (req: AuthenticatedRequest, res: Response) => {
    const parsed = CsvExportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid export dataset.',
        requestId: req.requestId,
      });
      return;
    }

    const { filename, headers, rows } = parsed.data;
    const lines = [
      headers.map(sanitizeCsvCell).join(','),
      ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
    ];
    const csv = lines.join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}.csv"`);
    res.send(csv);
  }
);

apiRouter.get('/system/architecture', requireFirebaseAuth, requirePlatformAdmin, (req: AuthenticatedRequest, res: Response) => {
  const emailConfigured = isEmailProviderConfigured();
  const paystackConfigured = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
  const whatsappCloudConfigured = Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
      process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
  );
  const webhookSigningConfigured = Boolean(process.env.WEBHOOK_SIGNING_SECRET?.trim());
  const dedicatedMode =
    process.env.DEPLOYMENT_MODE?.trim().toLowerCase() === 'dedicated';

  res.json({
    requestId: req.requestId,
    architecture: {
      database: 'Cloud Firestore (Multi-Tenant SaaS Isolation + Hardened firestore.rules)',
      authentication: 'Firebase Authentication (Verified identity tokens + Express RBAC/Tenant Middleware)',
      monetaryModel: 'Integer minor currency units (GHS / GH₵ pesewas)',
      stages: [
        { stage: 1, name: 'Multi-Tenant Schema, Firestore Security Rules & Entitlement Engine', status: 'completed' },
        { stage: 2, name: 'Backend Tenant Verification, Feature Enforcement & POS Terminals', status: 'completed' },
        { stage: 3, name: 'Self-Service Tenant Onboarding & UI Entitlement Gating', status: 'completed' },
        { stage: 4, name: 'Paystack & Ghanaian Mobile Money Subscription Billing', status: 'completed' },
        { stage: 5, name: 'Platform Super Admin Dashboard & Dedicated Deployment Config', status: 'completed' },
      ],
      services: [
        { key: 'database', name: 'Cloud Firestore Multi-Tenant Database', active: true, detail: 'Tenant isolation & security rules ready' },
        { key: 'auth', name: 'Firebase Auth & RBAC Middleware', active: true, detail: 'Verified identity tokens active' },
        { key: 'customer_display', name: 'Live Customer Display Relay', active: true, detail: 'Branch-locked realtime sync ready' },
        { key: 'email', name: 'Email / SMTP & OTP Delivery', active: emailConfigured, detail: emailConfigured ? 'SMTP / Resend configured' : 'Optional — not configured on server' },
        { key: 'paystack', name: 'Paystack & MoMo Billing', active: paystackConfigured, detail: paystackConfigured ? 'Server secret key configured' : 'Optional — not configured on server' },
        { key: 'whatsapp_cloud', name: 'Meta WhatsApp Cloud API', active: whatsappCloudConfigured, detail: whatsappCloudConfigured ? 'Global Cloud API keys configured' : 'Optional — uses wa.me links unless configured' },
        { key: 'webhooks', name: 'ERP Webhook HMAC Signing', active: webhookSigningConfigured, detail: webhookSigningConfigured ? 'Signing secret configured' : 'Optional — unsigned unless secret is set' },
        { key: 'dedicated', name: 'Dedicated Single-Tenant Mode', active: dedicatedMode, detail: dedicatedMode ? 'Running in dedicated tenant mode' : 'Running in shared multi-tenant SaaS mode' },
      ],
    },
  });
});


apiRouter.post(
  '/invitations/send-email',
  requireFirebaseAuth,
  requireTenantAccess({ permission: 'users.create', allowStarterFallback: true }),
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = InvitationEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid invitation email payload.',
        requestId: req.requestId,
      });
      return;
    }

    if (req.tenantContext) {
      try {
        const quota = await enforceQuotaServer(req.tenantContext.tenantId, 'staff', 1);
        if (!quota.allowed) {
          res.status(quota.statusCode).json({
            error: quota.reason,
            code: 'quota_limit_reached',
            requestId: req.requestId,
          });
          return;
        }
      } catch {
        // Starter fallback skips server quota check if Admin Firestore IAM is disabled
      }
    }

    const {
      recipientEmail,
      recipientName,
      organizationName,
      roleName,
      branchSummary,
      inviteUrl,
    } = parsed.data;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(inviteUrl);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        res.status(400).json({ error: 'Invalid invite URL protocol.', requestId: req.requestId });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Invalid invite URL.', requestId: req.requestId });
      return;
    }

    if (!isEmailProviderConfigured()) {
      res.json({
        emailed: false,
        reason: 'email_provider_not_configured',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const safeUrl = parsedUrl.toString();
      const html = `
        <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;">
          <h2 style="margin:0 0 12px;">You're invited to ${escapeHtml(organizationName)}</h2>
          <p>Hello ${escapeHtml(recipientName)},</p>
          <p>An administrator has invited you to join <strong>${escapeHtml(organizationName)}</strong> on Multi-Branch POS System.</p>
          <p><strong>Role:</strong> ${escapeHtml(roleName)}<br/><strong>Branch Access:</strong> ${escapeHtml(branchSummary)}</p>
          <p style="margin:24px 0;">
            <a href="${escapeHtml(safeUrl)}" style="background:#059669;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">
              Accept Staff Invitation
            </a>
          </p>
          <p style="font-size:13px;color:#475569;">Sign in using your verified email address (<strong>${escapeHtml(recipientEmail)}</strong>) to activate your account.</p>
        </div>
      `;
      const text = [
        `You're invited to ${organizationName}`,
        '',
        `Hello ${recipientName},`,
        `Role: ${roleName}`,
        `Branch Access: ${branchSummary}`,
        `Accept Staff Invitation: ${safeUrl}`,
      ].join('\n');

      const delivery = await sendEmail({
        to: recipientEmail,
        subject: `Staff Invitation: Join ${organizationName} on Multi-Branch POS System`,
        html,
        text,
        fromName: organizationName,
      });

      if (!delivery.emailed) {
        res.json({
          emailed: false,
          reason: delivery.reason || 'Email provider failed to send invitation.',
          requestId: req.requestId,
        });
        return;
      }

      res.json({
        emailed: true,
        provider: delivery.provider,
        requestId: req.requestId,
      });
    } catch (err) {
      res.json({
        emailed: false,
        reason: err instanceof Error ? err.message : 'Unable to reach email provider.',
        requestId: req.requestId,
      });
    }
  }
);
