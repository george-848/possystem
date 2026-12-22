import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import express, { type Express, type NextFunction, type Response } from 'express';
import { calculateOrderTotals } from '../src/lib/money.ts';
import { escapeHtml, isEmailProviderConfigured, sendEmail } from './lib/mailer.ts';
import {
  apiRateLimiter,
  attachRequestContext,
  type AuthenticatedRequest,
  requireFirebaseAuth,
} from './middleware/requestAuth.ts';
import { otpRouter } from './routes/otpApi.ts';
import {
  CheckoutVerifySchema,
  CsvExportSchema,
  InvitationEmailSchema,
} from './validation/schemas.ts';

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

function createLightweightVercelApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  const jsonParser = express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  });
  app.use((req, res, next) => {
    if (req.body && typeof req.body === 'object' && Object.keys(req.body as object).length > 0) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });
  app.use(attachRequestContext);

  const api = express.Router();
  api.use(otpRouter);

  api.get('/health', (req: AuthenticatedRequest, res: Response) => {
    res.json({
      status: 'ok',
      service: 'multibranch-pos-saas-api',
      runtime: 'vercel-serverless',
      timestamp: new Date().toISOString(),
      requestId: req.requestId,
    });
  });

  api.post('/auth/verify', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({
      verified: true,
      user: req.authUser,
      requestId: req.requestId,
    });
  });

  api.post(
    '/pos/verify-checkout',
    requireFirebaseAuth,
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
        items,
        orderDiscountMinor,
        loyaltyDiscountMinor,
        storeCreditUsedMinor,
        allowCreditSale,
        defaultTaxRateBps,
        taxIncludedInPrice,
        payments,
      } = parsed.data;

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
      const totalSettledMinor =
        totalPaidMinor + (loyaltyDiscountMinor || 0) + extraStoreCreditMinor;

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

  api.post(
    '/reports/export-csv',
    requireFirebaseAuth,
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

  api.post(
    '/invitations/send-email',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = InvitationEmailSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid invitation email payload.',
          requestId: req.requestId,
        });
        return;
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

        res.json({
          emailed: delivery.emailed,
          provider: delivery.provider,
          reason: delivery.emailed ? undefined : delivery.reason || 'Email provider failed.',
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

  api.get('/system/architecture', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const allowedEmails = (process.env.PLATFORM_ADMIN_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const callerEmail = (req.authUser?.email || '').trim().toLowerCase();
    if (!callerEmail || !req.authUser?.emailVerified || !allowedEmails.includes(callerEmail)) {
      res.status(403).json({
        error: 'Platform Super Admin access required.',
        requestId: req.requestId,
      });
      return;
    }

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
        database: 'Managed Cloud Database (Multi-Tenant Isolation + Security Rules)',
        authentication: 'Managed Identity Authentication (Verified tokens + RBAC Middleware)',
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

  api.get('/system/deployment-mode', (req: AuthenticatedRequest, res: Response) => {
    const mode =
      process.env.DEPLOYMENT_MODE?.trim().toLowerCase() === 'dedicated'
        ? 'dedicated'
        : 'shared';
    const dedicatedTenantId = process.env.DEDICATED_TENANT_ID?.trim() || null;
    res.json({
      deploymentMode: mode,
      dedicatedTenantId,
      paystackConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY?.trim()),
      emailConfigured: isEmailProviderConfigured(),
      requestId: req.requestId,
    });
  });

  api.use(
    [
      '/platform',
      '/platform-admin',
      '/tenants',
      '/entitlements',
      '/terminals',
      '/saas',
      '/billing',
      '/extensions',
      '/integrations',
      '/public/shop',
      '/pos/terminal-heartbeat',
      '/pos/terminal-status',
    ],
    (req: AuthenticatedRequest, res: Response) => {
      res.status(503).json({
        error:
          'Server-side database permissions are not enabled on this deployment yet.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
    }
  );

  app.use('/api', apiRateLimiter, api);
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  app.use(
    (
      err: unknown,
      req: AuthenticatedRequest,
      res: Response,
      _next: NextFunction
    ) => {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unexpected server error.';
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: message,
        requestId: req.requestId,
      });
    }
  );

  return app;
}

let cachedApp: Express | null = null;

function getVercelApp(): Express {
  if (!cachedApp) {
    cachedApp = createLightweightVercelApiApp();
  }
  return cachedApp;
}

export default async function vercelHandler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    const app = getVercelApp();
    await new Promise<void>((resolve, reject) => {
      res.once('finish', resolve);
      res.once('close', resolve);
      app(req as express.Request, res as express.Response, (err?: unknown) => {
        if (err) {
          reject(err);
          return;
        }
        if (!res.writableEnded && !res.headersSent) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'API route not found.' }));
        }
        resolve();
      });
    });
  } catch (err) {
    console.error('Vercel API handler error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error:
            err instanceof Error && err.message
              ? err.message
              : 'Unexpected serverless handler error.',
          code: 'vercel_handler_error',
        })
      );
    }
  }
}
