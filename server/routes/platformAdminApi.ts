import { Router, type Response } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import {
  type DomainMapping,
  type DomainMappingSummary,
  getVerificationRecordHost,
  isReservedPlatformHost,
  isValidCustomDomain,
  normalizeCustomDomain,
  sanitizeHexColor,
} from '../../src/lib/customDomains.ts';
import {
  getPlanById,
  resolveSubscriptionLifecycle,
} from '../../src/lib/entitlements.ts';
import { DEFAULT_ROLE_PRESETS, PERMISSION_CATALOG } from '../../src/lib/permissions.ts';
import { DEFAULT_RECEIPT_VISIBLE_FIELDS } from '../../src/lib/receiptConfig.ts';
import type {
  FeatureOverride,
  PlatformAuditLog,
  SubscriptionPayment,
  SubscriptionPlan,
  SupportTicket,
  Tenant,
  TenantSubscription,
  UsageTracking,
} from '../../src/types/pos.ts';
import {
  adminDb,
  isAdminFirestorePermissionError,
} from '../lib/firebaseAdmin.ts';
import {
  type AuthenticatedRequest,
  requireFirebaseAuth,
  requirePlatformAdmin,
} from '../middleware/auth.ts';
import {
  generateDomainVerificationToken,
  invalidateDomainCache,
  verifyDomainDnsTxt,
} from '../services/domainService.ts';
import {
  ensureDefaultPlansSeeded,
  makeServerId,
  writePlatformAuditLog,
} from '../services/entitlementServer.ts';
import {
  AdminAssignPlanSchema,
  AdminDatabaseCleanSchema,
  AdminOverrideCreateSchema,
  AdminPlanUpdateSchema,
  AdminTenantCleanSchema,
  AdminTenantCreateSchema,
  AdminTenantStatusSchema,
  AdminTenantUpdateSchema,
  AdminTicketUpdateSchema,
  PlanIdSchema,
} from '../validation/schemas.ts';
import {
  PARENT_SUBCOLLECTIONS,
  TENANT_CATALOG_ORG_COLLECTIONS,
  TENANT_IDENTITY_ORG_COLLECTIONS,
  TENANT_OPERATIONAL_ORG_COLLECTIONS,
  TENANT_SAAS_TENANTID_COLLECTIONS,
} from '../../src/lib/tenantCollections.ts';
import type { Organization, TenantMembership, UserProfile } from '../../src/types/pos.ts';

export const platformAdminRouter = Router();

platformAdminRouter.use('/platform', requireFirebaseAuth, requirePlatformAdmin);

platformAdminRouter.get(
  '/platform/overview',
  async (req: AuthenticatedRequest, res: Response) => {
    if (!adminDb) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const [
        plans,
        tenantsSnap,
        subsSnap,
        usageSnap,
        paymentsSnap,
        overridesSnap,
        ticketsSnap,
        logsSnap,
      ] = await Promise.all([
        ensureDefaultPlansSeeded(),
        adminDb.collection('tenants').get(),
        adminDb.collection('subscriptions').get(),
        adminDb.collection('usageTracking').get(),
        adminDb.collection('subscriptionPayments').get(),
        adminDb.collection('featureOverrides').get(),
        adminDb.collection('supportTickets').get(),
        adminDb.collection('platformAuditLogs').limit(100).get(),
      ]);

      const tenants = tenantsSnap.docs.map((d) => d.data() as Tenant);
      const subscriptions = subsSnap.docs.map((d) => d.data() as TenantSubscription);
      const usages = usageSnap.docs.map((d) => d.data() as UsageTracking);
      const payments = paymentsSnap.docs.map((d) => d.data() as SubscriptionPayment);
      const overrides = overridesSnap.docs.map((d) => d.data() as FeatureOverride);
      const tickets = ticketsSnap.docs.map((d) => d.data() as SupportTicket);
      const auditLogs = logsSnap.docs.map((d) => d.data() as PlatformAuditLog);

      const subMap = new Map(subscriptions.map((s) => [s.subscriptionId, s]));
      let mrrMinor = 0;
      let totalRevenueMinor = 0;
      let activePaidCount = 0;
      let trialCount = 0;
      let graceOrExpiredCount = 0;
      let suspendedCount = 0;

      for (const t of tenants) {
        const sub = subMap.get(t.subscriptionId) || null;
        const plan = getPlanById(sub?.planId || t.currentPlanId, plans);
        const lifecycle = resolveSubscriptionLifecycle(sub, plan);

        if (t.status === 'suspended' || lifecycle.effectiveStatus === 'suspended') {
          suspendedCount += 1;
        } else if (lifecycle.effectiveStatus === 'active') {
          activePaidCount += 1;
          const monthlyEq =
            sub?.billingCycle === 'annual'
              ? Math.round(plan.annualPriceMinor / 12)
              : plan.monthlyPriceMinor;
          mrrMinor += monthlyEq;
        } else if (lifecycle.effectiveStatus === 'trial') {
          trialCount += 1;
        } else if (
          lifecycle.effectiveStatus === 'grace_period' ||
          lifecycle.effectiveStatus === 'expired'
        ) {
          graceOrExpiredCount += 1;
        }
      }

      for (const p of payments) {
        if (p.status === 'succeeded') {
          totalRevenueMinor += p.amountMinor;
        }
      }

      res.json({
        metrics: {
          totalTenants: tenants.length,
          activePaidCount,
          trialCount,
          graceOrExpiredCount,
          suspendedCount,
          mrrMinor,
          arrMinor: mrrMinor * 12,
          totalRevenueMinor,
          openTicketsCount: tickets.filter(
            (tk) => tk.status === 'open' || tk.status === 'in_progress'
          ).length,
        },
        plans,
        tenants,
        subscriptions,
        usages,
        payments,
        overrides,
        tickets,
        auditLogs,
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: err instanceof Error ? err.message : 'Unable to load platform overview.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'platform_overview_error',
        requestId: req.requestId,
      });
    }
  }
);

platformAdminRouter.post(
  '/platform/tenants',
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = AdminTenantCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid tenant creation payload.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId: req.requestId,
      });
      return;
    }

    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const input = parsed.data;
    const organizationId = makeServerId('org');
    const branchId = makeServerId('br');
    const terminalId = makeServerId('term');
    const settingId = makeServerId('set');
    const subscriptionId = makeServerId('sub');
    const ownerUid = input.ownerUid || makeServerId('owner');
    const ownerEmail = input.ownerEmail.trim().toLowerCase();
    const superAdminRoleId = `${organizationId}_role_super_admin`;

    try {
      const plans = await ensureDefaultPlansSeeded();
      const selectedPlan = getPlanById(input.planId, plans);
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const periodDays =
        input.status === 'trial'
          ? selectedPlan.trialDays || 14
          : input.billingCycle === 'annual'
            ? 365
            : 30;
      const periodEndIso = new Date(nowMs + periodDays * 86_400_000).toISOString();

      const batch = adminDb.batch();

      batch.set(adminDb.collection('organizations').doc(organizationId), {
        organizationId,
        businessName: input.businessName,
        email: ownerEmail,
        ...(input.contactPhone ? { phone: input.contactPhone } : {}),
        country: input.country,
        currency: input.currency.toUpperCase(),
        currencySymbol: input.currencySymbol,
        timezone: 'Africa/Accra',
        defaultTaxRateBps: 1500,
        taxLabel: 'VAT',
        allowNegativeInventory: false,
        status: 'active',
        ownerUid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      batch.set(adminDb.collection('tenants').doc(organizationId), {
        tenantId: organizationId,
        organizationId,
        businessName: input.businessName,
        ownerUid,
        ownerEmail,
        ...(input.contactPhone ? { contactPhone: input.contactPhone } : {}),
        country: input.country,
        currency: input.currency.toUpperCase(),
        currencySymbol: input.currencySymbol,
        status: 'active',
        currentPlanId: selectedPlan.planId,
        subscriptionId,
        deploymentMode: input.deploymentMode,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      batch.set(adminDb.collection('subscriptions').doc(subscriptionId), {
        subscriptionId,
        tenantId: organizationId,
        planId: selectedPlan.planId,
        billingCycle: input.billingCycle,
        status: input.status,
        ...(input.status === 'trial' ? { trialEndsAt: periodEndIso } : {}),
        currentPeriodStart: nowIso,
        currentPeriodEnd: periodEndIso,
        paymentProvider: input.status === 'trial' ? 'trial' : 'manual',
        assignedBy: req.platformAdmin.uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      for (const preset of DEFAULT_ROLE_PRESETS) {
        const scopedRoleId = `${organizationId}_${preset.roleId}`;
        batch.set(adminDb.collection('roles').doc(scopedRoleId), {
          roleId: scopedRoleId,
          organizationId,
          name: preset.name,
          description: preset.description,
          scope: preset.scope,
          permissions: preset.permissions,
          isSystem: true,
          isActive: true,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      for (const perm of PERMISSION_CATALOG) {
        batch.set(
          adminDb
            .collection('permissions')
            .doc(`${organizationId}_${perm.id.replace(/\./g, '_')}`),
          {
            permissionId: perm.id,
            organizationId,
            module: perm.module,
            action: perm.action,
            label: perm.label,
            description: perm.description,
          }
        );
      }

      batch.set(adminDb.collection('branches').doc(branchId), {
        branchId,
        organizationId,
        branchCode: 'BR-001',
        branchName: `${input.businessName} — Head Office`,
        country: input.country,
        email: ownerEmail,
        managerName: input.ownerName || ownerEmail.split('@')[0],
        status: 'active',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      batch.set(adminDb.collection('terminals').doc(terminalId), {
        terminalId,
        organizationId,
        branchId,
        terminalCode: 'POS-01',
        name: 'Front Counter Register 1',
        status: 'active',
        createdBy: req.platformAdmin.uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      batch.set(adminDb.collection('systemSettings').doc(settingId), {
        settingId,
        organizationId,
        receiptHeader: `${input.businessName} — Official Retail Receipt`,
        receiptFooter: 'Thank you for your patronage.',
        receiptVisibleFields: DEFAULT_RECEIPT_VISIBLE_FIELDS,
        supportedPaymentMethods: ['cash', 'mobile_money', 'card', 'bank_transfer'],
        maxCashierDiscountPct: 10,
        expenseApprovalLimitMinor: 50000,
        refundWindowDays: 7,
        lowStockNotificationsEnabled: true,
        updatedAt: FieldValue.serverTimestamp(),
      });

      if (input.ownerUid) {
        const fullName = input.ownerName || ownerEmail.split('@')[0] || 'Business Owner';
        batch.set(adminDb.collection('tenantMemberships').doc(`${organizationId}_${ownerUid}`), {
          membershipId: `${organizationId}_${ownerUid}`,
          tenantId: organizationId,
          uid: ownerUid,
          email: ownerEmail,
          fullName,
          roleId: superAdminRoleId,
          branchIds: [branchId],
          defaultBranchId: branchId,
          isOwner: true,
          status: 'active',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        const invitationId = makeServerId('inv');
        batch.set(adminDb.collection('invitations').doc(invitationId), {
          invitationId,
          organizationId,
          email: ownerEmail,
          fullName: input.ownerName || ownerEmail.split('@')[0] || 'Business Owner',
          roleId: superAdminRoleId,
          branchIds: [branchId],
          defaultBranchId: branchId,
          status: 'pending',
          invitedBy: req.platformAdmin.uid,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      batch.set(adminDb.collection('usageTracking').doc(organizationId), {
        tenantId: organizationId,
        branchCount: 1,
        terminalCount: 1,
        staffCount: input.ownerUid ? 1 : 0,
        productCount: 0,
        updatedAt: FieldValue.serverTimestamp(),
      });

      await batch.commit();

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: organizationId,
        action: 'platform.tenant_created',
        resourceType: 'tenant',
        resourceId: organizationId,
        details: `Platform admin registered tenant "${input.businessName}" (${ownerEmail}) on ${selectedPlan.name} (${input.status})`,
      });

      res.status(201).json({
        tenantId: organizationId,
        subscriptionId,
        branchId,
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: err instanceof Error ? err.message : 'Failed to create tenant.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'tenant_create_error',
        requestId: req.requestId,
      });
    }
  }
);

const handleTenantStatusUpdate = async (req: AuthenticatedRequest, res: Response) => {
  const parsed = AdminTenantStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status payload.', requestId: req.requestId });
      return;
    }

    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ''));
    if (!tenantIdParsed.success) {
      res.status(400).json({ error: 'Invalid tenant ID.', requestId: req.requestId });
      return;
    }
    const tenantId = tenantIdParsed.data;
    const { status, reason } = parsed.data;

    try {
      const tenantRef = adminDb.collection('tenants').doc(tenantId);
      const tenantSnap = await tenantRef.get();
      if (!tenantSnap.exists) {
        res.status(404).json({ error: 'Tenant not found.', requestId: req.requestId });
        return;
      }
      const tenant = tenantSnap.data() as Tenant;

      const batch = adminDb.batch();
      batch.update(tenantRef, {
        status,
        ...(status === 'suspended'
          ? { suspensionReason: reason || 'Suspended by Platform Administrator.' }
          : { suspensionReason: FieldValue.delete() }),
        updatedAt: FieldValue.serverTimestamp(),
      });
      batch.update(adminDb.collection('organizations').doc(tenantId), {
        status,
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (tenant.subscriptionId) {
        batch.update(adminDb.collection('subscriptions').doc(tenant.subscriptionId), {
          status: status === 'suspended' ? 'suspended' : 'active',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: tenantId,
        action: `platform.tenant_${status}`,
        resourceType: 'tenant',
        resourceId: tenantId,
        details: `Set tenant ${tenantId} status to ${status}${reason ? ` (${reason})` : ''}`,
      });

      res.json({ updated: true, tenantId, status, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to update tenant status.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'tenant_status_error',
        requestId: req.requestId,
      });
    }
  };

platformAdminRouter.patch('/platform/tenants/:tenantId/status', handleTenantStatusUpdate);
platformAdminRouter.post('/platform/tenants/:tenantId/status', handleTenantStatusUpdate);

platformAdminRouter.post(
  '/platform/tenants/:tenantId/subscription',
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = AdminAssignPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid subscription assignment payload.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId: req.requestId,
      });
      return;
    }

    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ''));
    if (!tenantIdParsed.success) {
      res.status(400).json({ error: 'Invalid tenant ID.', requestId: req.requestId });
      return;
    }
    const tenantId = tenantIdParsed.data;
    const { planId, billingCycle, status, periodDays, customLimits } = parsed.data;

    try {
      const [plans, tenantSnap] = await Promise.all([
        ensureDefaultPlansSeeded(),
        adminDb.collection('tenants').doc(tenantId).get(),
      ]);
      if (!tenantSnap.exists) {
        res.status(404).json({ error: 'Tenant not found.', requestId: req.requestId });
        return;
      }

      const tenant = tenantSnap.data() as Tenant;
      const plan = getPlanById(planId, plans);
      const subscriptionId = tenant.subscriptionId || makeServerId('sub');
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const days =
        periodDays ?? (status === 'trial' ? plan.trialDays || 14 : billingCycle === 'annual' ? 365 : 30);
      const endIso = new Date(nowMs + days * 86_400_000).toISOString();

      const batch = adminDb.batch();
      batch.set(
        adminDb.collection('subscriptions').doc(subscriptionId),
        {
          subscriptionId,
          tenantId,
          planId: plan.planId,
          billingCycle,
          status,
          ...(status === 'trial' ? { trialEndsAt: endIso } : {}),
          currentPeriodStart: nowIso,
          currentPeriodEnd: endIso,
          ...(status === 'active' || status === 'trial'
            ? { gracePeriodEndsAt: FieldValue.delete() }
            : {}),
          ...(customLimits ? { customLimits } : {}),
          paymentProvider: status === 'trial' ? 'trial' : 'manual',
          assignedBy: req.platformAdmin.uid,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      batch.update(adminDb.collection('tenants').doc(tenantId), {
        currentPlanId: plan.planId,
        subscriptionId,
        status: status === 'suspended' ? 'suspended' : 'active',
        updatedAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: tenantId,
        action: 'platform.subscription_assigned',
        resourceType: 'subscription',
        resourceId: subscriptionId,
        details: `Assigned ${plan.name} (${billingCycle}, ${status}) for ${days} days`,
      });

      res.json({
        updated: true,
        tenantId,
        subscriptionId,
        planId: plan.planId,
        status,
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to assign tenant subscription.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'assign_sub_error',
        requestId: req.requestId,
      });
    }
  }
);

const handlePlanConfigUpdate = async (req: AuthenticatedRequest, res: Response) => {
  const parsed = AdminPlanUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid plan configuration payload.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId: req.requestId,
      });
      return;
    }

    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const planIdParsed = PlanIdSchema.safeParse(String(req.params.planId || ''));
    if (!planIdParsed.success) {
      res.status(400).json({ error: 'Invalid plan ID.', requestId: req.requestId });
      return;
    }
    const planId = planIdParsed.data;
    try {
      const plans = await ensureDefaultPlansSeeded();
      const existing = plans.find((p) => p.planId === planId);
      if (!existing) {
        res.status(404).json({ error: 'Subscription plan not found.', requestId: req.requestId });
        return;
      }
      const updatedPlan: SubscriptionPlan = {
        ...existing,
        ...parsed.data,
        planId: existing.planId,
        limits: parsed.data.limits
          ? {
              maxBranches: parsed.data.limits.maxBranches,
              maxTerminals: parsed.data.limits.maxTerminals,
              maxStaff: parsed.data.limits.maxStaff,
              maxProducts: parsed.data.limits.maxProducts,
              ...(parsed.data.limits.fairUseProductCap !== undefined
                ? { fairUseProductCap: parsed.data.limits.fairUseProductCap }
                : {}),
            }
          : existing.limits,
        features: parsed.data.features
          ? { ...existing.features, ...parsed.data.features }
          : existing.features,
      };

      await adminDb
        .collection('plans')
        .doc(planId)
        .set(
          {
            ...updatedPlan,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        action: 'platform.plan_configured',
        resourceType: 'plan',
        resourceId: planId,
        details: `Updated plan ${updatedPlan.name} (monthly=${updatedPlan.monthlyPriceMinor}, annual=${updatedPlan.annualPriceMinor})`,
      });

      res.json({ plan: updatedPlan, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to update subscription plan.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'plan_update_error',
        requestId: req.requestId,
      });
    }
};

platformAdminRouter.put('/platform/plans/:planId', handlePlanConfigUpdate);
platformAdminRouter.post('/platform/plans/:planId', handlePlanConfigUpdate);

platformAdminRouter.post(
  '/platform/overrides',
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = AdminOverrideCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid override payload.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId: req.requestId,
      });
      return;
    }

    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const input = parsed.data;
    const overrideId = makeServerId('ovr');
    const isPermanent = Boolean(input.permanent);
    const expiresAt = isPermanent
      ? '2099-12-31T23:59:59.000Z'
      : new Date(Date.now() + input.durationDays * 86_400_000).toISOString();

    const overrideDoc: FeatureOverride = {
      overrideId,
      tenantId: input.tenantId,
      ...(input.featureKey ? { featureKey: input.featureKey } : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.limitOverrides ? { limitOverrides: input.limitOverrides } : {}),
      reason: input.reason,
      expiresAt,
      status: 'active',
      grantedBy: req.platformAdmin.uid,
      grantedByEmail: req.platformAdmin.email,
    };

    try {
      await adminDb.collection('featureOverrides').doc(overrideId).set({
        ...overrideDoc,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: input.tenantId,
        action: 'platform.override_granted',
        resourceType: 'featureOverride',
        resourceId: overrideId,
        details: `Set ${input.enabled === false ? 'disabled' : 'enabled'} override (${input.featureKey || 'limits'}) ${isPermanent ? 'permanently' : `for ${input.durationDays} days`}: ${input.reason}`,
      });

      res.status(201).json({ override: overrideDoc, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to grant feature override.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'override_error',
        requestId: req.requestId,
      });
    }
  }
);

const handleOverrideRevoke = async (req: AuthenticatedRequest, res: Response) => {
  if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const overrideIdParsed = PlanIdSchema.safeParse(String(req.params.overrideId || ''));
    if (!overrideIdParsed.success) {
      res.status(400).json({ error: 'Invalid override ID.', requestId: req.requestId });
      return;
    }
    const overrideId = overrideIdParsed.data;
    try {
      const ref = adminDb.collection('featureOverrides').doc(overrideId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Override not found.', requestId: req.requestId });
        return;
      }
      const data = snap.data() as FeatureOverride;

      await ref.update({
        status: 'revoked',
        updatedAt: FieldValue.serverTimestamp(),
      });

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: data.tenantId,
        action: 'platform.override_revoked',
        resourceType: 'featureOverride',
        resourceId: overrideId,
        details: `Revoked override ${overrideId}`,
      });

      res.json({ revoked: true, overrideId, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to revoke override.',
        requestId: req.requestId,
      });
    }
};

platformAdminRouter.patch('/platform/overrides/:overrideId/revoke', handleOverrideRevoke);
platformAdminRouter.post('/platform/overrides/:overrideId/revoke', handleOverrideRevoke);

const handleTicketUpdate = async (req: AuthenticatedRequest, res: Response) => {
  const parsed = AdminTicketUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ticket update payload.', requestId: req.requestId });
      return;
    }

    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const ticketIdParsed = PlanIdSchema.safeParse(String(req.params.ticketId || ''));
    if (!ticketIdParsed.success) {
      res.status(400).json({ error: 'Invalid ticket ID.', requestId: req.requestId });
      return;
    }
    const ticketId = ticketIdParsed.data;
    try {
      const ref = adminDb.collection('supportTickets').doc(ticketId);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Support ticket not found.', requestId: req.requestId });
        return;
      }
      const ticket = snap.data() as SupportTicket;

      await ref.update({
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        ...(parsed.data.priority ? { priority: parsed.data.priority } : {}),
        ...(parsed.data.adminNotes !== undefined ? { adminNotes: parsed.data.adminNotes } : {}),
        assignedTo: req.platformAdmin.email || req.platformAdmin.uid,
        updatedAt: FieldValue.serverTimestamp(),
      });

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: ticket.tenantId,
        action: 'platform.ticket_updated',
        resourceType: 'supportTicket',
        resourceId: ticketId,
        details: `Updated ticket ${ticketId}: ${Object.keys(parsed.data).join(', ')}`,
      });

      res.json({ updated: true, ticketId, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to update support ticket.',
        requestId: req.requestId,
      });
    }
};

platformAdminRouter.patch('/platform/support-tickets/:ticketId', handleTicketUpdate);
platformAdminRouter.post('/platform/support-tickets/:ticketId', handleTicketUpdate);

platformAdminRouter.post(
  '/platform/renewals/sweep',
  async (req: AuthenticatedRequest, res: Response) => {
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const [plans, subsSnap] = await Promise.all([
        ensureDefaultPlansSeeded(),
        adminDb.collection('subscriptions').get(),
      ]);

      const nowIso = new Date().toISOString();
      const todayKey = nowIso.slice(0, 10);
      let transitioned = 0;
      let remindersSent = 0;

      for (const d of subsSnap.docs) {
        const sub = d.data() as TenantSubscription;
        const plan = getPlanById(sub.planId, plans);
        const lifecycle = resolveSubscriptionLifecycle(sub, plan);

        if (lifecycle.effectiveStatus !== sub.status) {
          await d.ref.update({
            status: lifecycle.effectiveStatus,
            ...(lifecycle.effectiveStatus === 'grace_period' && !sub.gracePeriodEndsAt
              ? {
                  gracePeriodEndsAt: new Date(
                    Date.now() + plan.gracePeriodDays * 86_400_000
                  ).toISOString(),
                }
              : {}),
            updatedAt: FieldValue.serverTimestamp(),
          });
          transitioned += 1;
        }

        if (
          lifecycle.renewalWarning &&
          (!sub.lastRenewalReminderAt || !sub.lastRenewalReminderAt.startsWith(todayKey))
        ) {
          const notifId = makeServerId('notif');
          await adminDb.collection('notifications').doc(notifId).set({
            notificationId: notifId,
            organizationId: sub.tenantId,
            type: 'system_alert',
            title:
              lifecycle.effectiveStatus === 'grace_period'
                ? 'Urgent: Subscription Payment Grace Period'
                : lifecycle.effectiveStatus === 'expired'
                  ? 'Subscription Expired — Renewal Required'
                  : `Renewal Reminder: ${plan.name} Plan`,
            message:
              lifecycle.effectiveStatus === 'expired'
                ? `Your ${plan.name} subscription has expired. Renew via Paystack / Mobile Money to resume POS operations.`
                : lifecycle.inGracePeriod
                  ? `Grace period active (${lifecycle.graceDaysRemaining ?? 0} day(s) remaining). Complete payment in Plan & Billing.`
                  : `Your ${plan.name} period renews in ${lifecycle.daysRemaining ?? 0} day(s).`,
            readBy: [],
            createdAt: FieldValue.serverTimestamp(),
          });
          await d.ref.update({
            lastRenewalReminderAt: nowIso,
            updatedAt: FieldValue.serverTimestamp(),
          });
          remindersSent += 1;
        }
      }

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        action: 'platform.renewals_swept',
        resourceType: 'subscription',
        resourceId: todayKey,
        details: `Renewal sweep processed ${subsSnap.size} subscriptions: ${transitioned} status transition(s), ${remindersSent} reminder(s).`,
      });

      res.json({
        processed: subsSnap.size,
        transitioned,
        remindersSent,
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to sweep subscription renewals.',
        requestId: req.requestId,
      });
    }
  }
);

async function commitAdminDeletes(
  refs: FirebaseFirestore.DocumentReference[]
): Promise<number> {
  if (!adminDb || refs.length === 0) return 0;
  let deleted = 0;
  for (let i = 0; i < refs.length; i += 400) {
    const chunk = refs.slice(i, i + 400);
    const batch = adminDb.batch();
    for (const ref of chunk) {
      batch.delete(ref);
    }
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

async function deleteAdminCollectionDocs(params: {
  collectionName: string;
  filterField?: string;
  filterValue?: string;
  preserveTenantId?: string;
  tenantScopeField?: string;
}): Promise<number> {
  if (!adminDb) return 0;
  const colRef = adminDb.collection(params.collectionName);
  const snap =
    params.filterField && params.filterValue
      ? await colRef.where(params.filterField, '==', params.filterValue).get()
      : await colRef.get();

  const targetDocs = snap.docs.filter((d) => {
    if (!params.preserveTenantId) return true;
    const data = d.data() as Record<string, unknown>;
    const scopeVal = params.tenantScopeField ? data[params.tenantScopeField] : undefined;
    return scopeVal !== params.preserveTenantId && d.id !== params.preserveTenantId;
  });

  if (targetDocs.length === 0) return 0;

  let deleted = 0;
  const subColName = PARENT_SUBCOLLECTIONS[params.collectionName];
  if (subColName) {
    const subRefs: FirebaseFirestore.DocumentReference[] = [];
    for (const parentDoc of targetDocs) {
      const subSnap = await parentDoc.ref.collection(subColName).get();
      for (const sd of subSnap.docs) {
        subRefs.push(sd.ref);
      }
    }
    deleted += await commitAdminDeletes(subRefs);
  }

  deleted += await commitAdminDeletes(targetDocs.map((d) => d.ref));
  return deleted;
}

platformAdminRouter.get(
  '/platform/tenants/:tenantId/inspection',
  async (req: AuthenticatedRequest, res: Response) => {
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ''));
    if (!tenantIdParsed.success) {
      res.status(400).json({ error: 'Invalid tenant ID.', requestId: req.requestId });
      return;
    }
    const tenantId = tenantIdParsed.data;

    try {
      const [tenantSnap, orgSnap] = await Promise.all([
        adminDb.collection('tenants').doc(tenantId).get(),
        adminDb.collection('organizations').doc(tenantId).get(),
      ]);

      const breakdown: Record<string, number> = {};
      let operational = 0;
      let catalog = 0;
      let identity = 0;
      let saas = 0;

      const countGroup = async (
        cols: readonly string[],
        field: string
      ): Promise<number> => {
        let sum = 0;
        const snaps = await Promise.all(
          cols.map(async (c) => ({
            col: c,
            snap: await adminDb!.collection(c).where(field, '==', tenantId).count().get(),
          }))
        );
        for (const item of snaps) {
          const count = item.snap.data().count;
          if (count > 0) breakdown[item.col] = count;
          sum += count;
        }
        return sum;
      };

      const [opCount, catCount, idCount, saasCount, usersSnap] = await Promise.all([
        countGroup(TENANT_OPERATIONAL_ORG_COLLECTIONS, 'organizationId'),
        countGroup(TENANT_CATALOG_ORG_COLLECTIONS, 'organizationId'),
        countGroup(TENANT_IDENTITY_ORG_COLLECTIONS, 'organizationId'),
        countGroup(TENANT_SAAS_TENANTID_COLLECTIONS, 'tenantId'),
        adminDb.collection('users').where('organizationId', '==', tenantId).count().get(),
      ]);

      operational = opCount;
      catalog = catCount;
      identity = idCount;
      saas = saasCount;
      const users = usersSnap.data().count;
      if (users > 0) breakdown.users = users;

      const tenantData = tenantSnap.exists ? (tenantSnap.data() as Tenant) : null;
      let domainMapping: DomainMappingSummary | null = null;
      const currentDomain = normalizeCustomDomain(tenantData?.customDomain || '');
      if (currentDomain && isValidCustomDomain(currentDomain)) {
        const domainSnap = await adminDb.collection('domains').doc(currentDomain).get();
        if (domainSnap.exists) {
          const d = domainSnap.data() as DomainMapping;
          if (d.tenantId === tenantId) {
            domainMapping = {
              hostname: d.hostname,
              status: d.status,
              verificationRecordHost: getVerificationRecordHost(d.hostname),
              verificationToken: d.verificationToken,
              verifiedAt: d.verifiedAt,
            };
          }
        }
      }

      res.json({
        tenant: tenantData,
        organization: orgSnap.exists ? (orgSnap.data() as Organization) : null,
        domainMapping,
        counts: {
          operational,
          catalog,
          identity,
          saas,
          users,
          total: operational + catalog + identity + saas + users,
          breakdown,
        },
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to inspect tenant records.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'inspect_error',
        requestId: req.requestId,
      });
    }
  }
);

const handleTenantEdit = async (req: AuthenticatedRequest, res: Response) => {
  const parsed = AdminTenantUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid tenant update payload.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      requestId: req.requestId,
    });
    return;
  }

  if (!adminDb || !req.platformAdmin) {
    res.status(503).json({
      error: 'Database unavailable.',
      code: 'admin_sdk_iam_required',
      requestId: req.requestId,
    });
    return;
  }

  const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ''));
  if (!tenantIdParsed.success) {
    res.status(400).json({ error: 'Invalid tenant ID.', requestId: req.requestId });
    return;
  }
  const tenantId = tenantIdParsed.data;
  const input = parsed.data;

  // Normalize & validate customDomain before entering transaction
  let normalizedDomain: string | undefined;
  if (input.customDomain !== undefined) {
    const raw = input.customDomain.trim();
    if (raw === '') {
      normalizedDomain = '';
    } else {
      const candidate = normalizeCustomDomain(raw);
      if (isReservedPlatformHost(candidate)) {
        res.status(400).json({
          error: 'This hostname is reserved and cannot be assigned as a custom domain.',
          requestId: req.requestId,
        });
        return;
      }
      if (!isValidCustomDomain(candidate)) {
        res.status(400).json({
          error: 'Enter a valid domain name such as pos.retailer.com (no paths or ports).',
          requestId: req.requestId,
        });
        return;
      }
      normalizedDomain = candidate;
    }
  }

  let previousDomainToInvalidate = '';
  let nextDomainToInvalidate = '';
  let domainConflict = false;
  let notFound = false;

  try {
    const tenantRef = adminDb.collection('tenants').doc(tenantId);
    const orgRef = adminDb.collection('organizations').doc(tenantId);

    await adminDb.runTransaction(async (tx) => {
      const [tenantSnap, orgSnap] = await Promise.all([tx.get(tenantRef), tx.get(orgRef)]);
      if (!tenantSnap.exists && !orgSnap.exists) {
        notFound = true;
        return;
      }

      const currentTenant = tenantSnap.exists ? (tenantSnap.data() as Tenant) : null;
      const oldDomain = normalizeCustomDomain(currentTenant?.customDomain || '');
      previousDomainToInvalidate = oldDomain;

      if (normalizedDomain !== undefined && tenantSnap.exists) {
        nextDomainToInvalidate = normalizedDomain;
        if (normalizedDomain !== oldDomain) {
          const newDomainRef = normalizedDomain
            ? adminDb!.collection('domains').doc(normalizedDomain)
            : null;
          const oldDomainRef = oldDomain
            ? adminDb!.collection('domains').doc(oldDomain)
            : null;
          const [newDomainSnap, oldDomainSnap] = await Promise.all([
            newDomainRef ? tx.get(newDomainRef) : Promise.resolve(null),
            oldDomainRef ? tx.get(oldDomainRef) : Promise.resolve(null),
          ]);

          if (newDomainSnap && newDomainSnap.exists) {
            const existingMapping = newDomainSnap.data() as DomainMapping;
            if (existingMapping.tenantId && existingMapping.tenantId !== tenantId) {
              domainConflict = true;
              return;
            }
          }

          if (newDomainRef) {
            tx.set(newDomainRef, {
              hostname: normalizedDomain,
              tenantId,
              organizationId: tenantId,
              status: 'pending',
              verificationToken: generateDomainVerificationToken(),
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          }

          if (oldDomainRef && oldDomainSnap && oldDomainSnap.exists) {
            const oldMapping = oldDomainSnap.data() as DomainMapping;
            if (oldMapping.tenantId === tenantId) {
              tx.delete(oldDomainRef);
            }
          }
        }
      }

      if (tenantSnap.exists && currentTenant) {
        const tenantUpdate: Record<string, unknown> = {
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (input.businessName !== undefined) tenantUpdate.businessName = input.businessName;
        if (input.ownerEmail !== undefined) tenantUpdate.ownerEmail = input.ownerEmail.toLowerCase();
        if (input.contactPhone !== undefined) {
          tenantUpdate.contactPhone = input.contactPhone || FieldValue.delete();
        }
        if (input.country !== undefined) tenantUpdate.country = input.country;
        if (input.currency !== undefined) tenantUpdate.currency = input.currency.toUpperCase();
        if (input.currencySymbol !== undefined) tenantUpdate.currencySymbol = input.currencySymbol;
        if (input.status !== undefined) {
          tenantUpdate.status = input.status;
          tenantUpdate.suspensionReason =
            input.status === 'suspended'
              ? input.suspensionReason || 'Suspended by Platform Administrator.'
              : FieldValue.delete();
        } else if (input.suspensionReason !== undefined) {
          tenantUpdate.suspensionReason = input.suspensionReason || FieldValue.delete();
        }
        if (input.deploymentMode !== undefined) tenantUpdate.deploymentMode = input.deploymentMode;
        if (normalizedDomain !== undefined) {
          tenantUpdate.customDomain = normalizedDomain ? normalizedDomain : FieldValue.delete();
        }
        if (input.branding !== undefined) {
          const currentBranding = currentTenant.branding || {};
          const safePrimaryColor =
            input.branding.primaryColor !== undefined
              ? sanitizeHexColor(input.branding.primaryColor)
              : undefined;
          tenantUpdate.branding = {
            ...currentBranding,
            ...(safePrimaryColor ? { primaryColor: safePrimaryColor } : {}),
            ...(input.branding.logoUrl !== undefined ? { logoUrl: input.branding.logoUrl } : {}),
            ...(input.branding.receiptTagline !== undefined
              ? { receiptTagline: input.branding.receiptTagline }
              : {}),
          };
        }
        tx.update(tenantRef, tenantUpdate);
      }

      if (orgSnap.exists) {
        const orgUpdate: Record<string, unknown> = {
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (input.businessName !== undefined) orgUpdate.businessName = input.businessName;
        if (input.ownerEmail !== undefined) orgUpdate.email = input.ownerEmail.toLowerCase();
        if (input.contactPhone !== undefined) {
          orgUpdate.phone = input.contactPhone || FieldValue.delete();
        }
        if (input.registrationNumber !== undefined) {
          orgUpdate.registrationNumber = input.registrationNumber || FieldValue.delete();
        }
        if (input.address !== undefined) {
          orgUpdate.address = input.address || FieldValue.delete();
        }
        if (input.country !== undefined) orgUpdate.country = input.country;
        if (input.currency !== undefined) orgUpdate.currency = input.currency.toUpperCase();
        if (input.currencySymbol !== undefined) orgUpdate.currencySymbol = input.currencySymbol;
        if (input.timezone !== undefined) orgUpdate.timezone = input.timezone;
        if (input.defaultTaxRateBps !== undefined) {
          orgUpdate.defaultTaxRateBps = input.defaultTaxRateBps;
        }
        if (input.taxLabel !== undefined) {
          orgUpdate.taxLabel = input.taxLabel || FieldValue.delete();
        }
        if (input.allowNegativeInventory !== undefined) {
          orgUpdate.allowNegativeInventory = input.allowNegativeInventory;
        }
        if (input.status !== undefined) orgUpdate.status = input.status;
        tx.update(orgRef, orgUpdate);
      }
    });

    if (notFound) {
      res.status(404).json({ error: 'Tenant not found.', requestId: req.requestId });
      return;
    }
    if (domainConflict) {
      res.status(409).json({
        error: 'This custom domain is already claimed by another tenant.',
        requestId: req.requestId,
      });
      return;
    }

    invalidateDomainCache(previousDomainToInvalidate);
    invalidateDomainCache(nextDomainToInvalidate);

    await writePlatformAuditLog({
      actorUid: req.platformAdmin.uid,
      actorEmail: req.platformAdmin.email,
      targetTenantId: tenantId,
      action: 'platform.tenant_edited',
      resourceType: 'tenant',
      resourceId: tenantId,
      details: `Updated tenant details (${Object.keys(input).join(', ')})`,
    });

    res.json({ updated: true, tenantId, requestId: req.requestId });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
      error: 'Unable to update tenant details.',
      code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'tenant_edit_error',
      requestId: req.requestId,
    });
  }
};

platformAdminRouter.patch('/platform/tenants/:tenantId', handleTenantEdit);
platformAdminRouter.post('/platform/tenants/:tenantId/edit', handleTenantEdit);

platformAdminRouter.post(
  '/platform/tenants/:tenantId/domain/verify',
  async (req: AuthenticatedRequest, res: Response) => {
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ''));
    if (!tenantIdParsed.success) {
      res.status(400).json({ error: 'Invalid tenant ID.', requestId: req.requestId });
      return;
    }
    const tenantId = tenantIdParsed.data;

    try {
      const tenantSnap = await adminDb.collection('tenants').doc(tenantId).get();
      if (!tenantSnap.exists) {
        res.status(404).json({ error: 'Tenant not found.', requestId: req.requestId });
        return;
      }

      const tenant = tenantSnap.data() as Tenant;
      const hostname = normalizeCustomDomain(tenant.customDomain || '');
      if (!hostname || !isValidCustomDomain(hostname)) {
        res.status(400).json({
          error: 'No valid custom domain is configured for this tenant.',
          requestId: req.requestId,
        });
        return;
      }

      const domainRef = adminDb.collection('domains').doc(hostname);
      const domainSnap = await domainRef.get();
      if (!domainSnap.exists) {
        res.status(404).json({
          error: 'Domain registry entry not found. Save the tenant custom domain first.',
          requestId: req.requestId,
        });
        return;
      }

      const mapping = domainSnap.data() as DomainMapping;
      if (mapping.tenantId !== tenantId) {
        res.status(409).json({
          error: 'This domain belongs to a different tenant.',
          requestId: req.requestId,
        });
        return;
      }

      const result = await verifyDomainDnsTxt(hostname, mapping.verificationToken);
      if (!result.verified) {
        res.status(422).json({
          verified: false,
          hostname,
          recordHost: result.recordHost,
          error: result.error || 'DNS TXT verification failed.',
          requestId: req.requestId,
        });
        return;
      }

      await domainRef.update({
        status: 'verified',
        verifiedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      invalidateDomainCache(hostname);

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: tenantId,
        action: 'platform.domain_verified',
        resourceType: 'domain',
        resourceId: hostname,
        details: `Verified custom domain DNS ownership for ${hostname}.`,
      });

      res.json({
        verified: true,
        hostname,
        status: 'verified',
        recordHost: result.recordHost,
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to verify custom domain.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'domain_verify_error',
        requestId: req.requestId,
      });
    }
  }
);

platformAdminRouter.post(
  '/platform/tenants/:tenantId/clean-data',
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = AdminTenantCleanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid tenant clean payload.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId: req.requestId,
      });
      return;
    }

    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ''));
    if (!tenantIdParsed.success) {
      res.status(400).json({ error: 'Invalid tenant ID.', requestId: req.requestId });
      return;
    }
    const tenantId = tenantIdParsed.data;
    const { scope } = parsed.data;

    try {
      const collections =
        scope === 'all_data'
          ? [...TENANT_OPERATIONAL_ORG_COLLECTIONS, ...TENANT_CATALOG_ORG_COLLECTIONS]
          : [...TENANT_OPERATIONAL_ORG_COLLECTIONS];

      let deletedDocs = 0;
      let collectionsAffected = 0;
      for (const col of collections) {
        const count = await deleteAdminCollectionDocs({
          collectionName: col,
          filterField: 'organizationId',
          filterValue: tenantId,
        });
        if (count > 0) collectionsAffected += 1;
        deletedDocs += count;
      }

      if (scope === 'all_data') {
        const usageRef = adminDb.collection('usageTracking').doc(tenantId);
        const usageSnap = await usageRef.get();
        if (usageSnap.exists) {
          await usageRef.update({
            productCount: 0,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: tenantId,
        action: 'platform.tenant_data_cleaned',
        resourceType: 'tenant',
        resourceId: tenantId,
        details: `Cleaned tenant data (${scope}) — removed ${deletedDocs} document(s) across ${collectionsAffected} collection(s).`,
      });

      res.json({
        deletedDocs,
        collectionsAffected,
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to clean tenant data.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'tenant_clean_error',
        requestId: req.requestId,
      });
    }
  }
);

const handleDeleteTenant = async (req: AuthenticatedRequest, res: Response) => {
  if (!adminDb || !req.platformAdmin) {
    res.status(503).json({
      error: 'Database unavailable.',
      code: 'admin_sdk_iam_required',
      requestId: req.requestId,
    });
    return;
  }

  const tenantIdParsed = PlanIdSchema.safeParse(String(req.params.tenantId || ''));
  if (!tenantIdParsed.success) {
    res.status(400).json({ error: 'Invalid tenant ID.', requestId: req.requestId });
    return;
  }
  const tenantId = tenantIdParsed.data;

  try {
    let deletedDocs = 0;
    let collectionsAffected = 0;
    let reassignedUsers = 0;
    let deletedUsers = 0;

    // 1. Delete operational, catalog, identity, and SaaS collections scoped to tenant
    for (const col of [
      ...TENANT_OPERATIONAL_ORG_COLLECTIONS,
      ...TENANT_CATALOG_ORG_COLLECTIONS,
      ...TENANT_IDENTITY_ORG_COLLECTIONS,
    ]) {
      const count = await deleteAdminCollectionDocs({
        collectionName: col,
        filterField: 'organizationId',
        filterValue: tenantId,
      });
      if (count > 0) collectionsAffected += 1;
      deletedDocs += count;
    }

    for (const col of TENANT_SAAS_TENANTID_COLLECTIONS) {
      const count = await deleteAdminCollectionDocs({
        collectionName: col,
        filterField: 'tenantId',
        filterValue: tenantId,
      });
      if (count > 0) collectionsAffected += 1;
      deletedDocs += count;
    }

    // 2. Reassign or remove user profiles whose active organizationId was this tenant
    const usersSnap = await adminDb
      .collection('users')
      .where('organizationId', '==', tenantId)
      .get();

    for (const userDoc of usersSnap.docs) {
      const userData = userDoc.data() as UserProfile;
      const otherMembershipsSnap = await adminDb
        .collection('tenantMemberships')
        .where('uid', '==', userData.uid)
        .get();
      const fallbackMembership = otherMembershipsSnap.docs
        .map((m) => m.data() as TenantMembership)
        .find((m) => m.tenantId !== tenantId && m.status === 'active');

      if (fallbackMembership) {
        await userDoc.ref.update({
          organizationId: fallbackMembership.tenantId,
          roleId: fallbackMembership.roleId,
          branchIds: fallbackMembership.branchIds,
          defaultBranchId: fallbackMembership.defaultBranchId,
          updatedAt: FieldValue.serverTimestamp(),
        });
        reassignedUsers += 1;
      } else {
        await userDoc.ref.delete();
        deletedUsers += 1;
        deletedDocs += 1;
      }
    }

    // 3. Delete any custom domain registry mappings belonging to this tenant
    const domainSnaps = await adminDb
      .collection('domains')
      .where('tenantId', '==', tenantId)
      .get();
    for (const d of domainSnaps.docs) {
      await d.ref.delete();
      invalidateDomainCache(d.id);
      deletedDocs += 1;
      collectionsAffected += 1;
    }

    // 4. Delete root docs: usageTracking, organizations, tenants
    const rootRefs = [
      adminDb.collection('usageTracking').doc(tenantId),
      adminDb.collection('organizations').doc(tenantId),
      adminDb.collection('tenants').doc(tenantId),
    ];
    for (const r of rootRefs) {
      const snap = await r.get();
      if (snap.exists) {
        await r.delete();
        deletedDocs += 1;
        collectionsAffected += 1;
      }
    }

    await writePlatformAuditLog({
      actorUid: req.platformAdmin.uid,
      actorEmail: req.platformAdmin.email,
      targetTenantId: tenantId,
      action: 'platform.tenant_deleted',
      resourceType: 'tenant',
      resourceId: tenantId,
      details: `Permanently deleted tenant ${tenantId} (${deletedDocs} docs removed, ${reassignedUsers} users reassigned, ${deletedUsers} users removed).`,
    });

    res.json({
      deletedDocs,
      reassignedUsers,
      deletedUsers,
      collectionsAffected,
      requestId: req.requestId,
    });
  } catch (err) {
    res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
      error: 'Unable to delete tenant.',
      code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'tenant_delete_error',
      requestId: req.requestId,
    });
  }
};

platformAdminRouter.delete('/platform/tenants/:tenantId', handleDeleteTenant);
platformAdminRouter.post('/platform/tenants/:tenantId/delete', handleDeleteTenant);

platformAdminRouter.get(
  '/platform/database/stats',
  async (req: AuthenticatedRequest, res: Response) => {
    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    try {
      const [
        tenantsSnap,
        orgsSnap,
        usersSnap,
        productsSnap,
        salesSnap,
        auditSnap,
        platformAuditSnap,
        subsSnap,
      ] = await Promise.all([
        adminDb.collection('tenants').get(),
        adminDb.collection('organizations').count().get(),
        adminDb.collection('users').count().get(),
        adminDb.collection('products').get(),
        adminDb.collection('sales').get(),
        adminDb.collection('auditLogs').count().get(),
        adminDb.collection('platformAuditLogs').count().get(),
        adminDb.collection('subscriptions').get(),
      ]);

      const validOrgIds = new Set(tenantsSnap.docs.map((d) => d.id));
      let orphanedDocs = 0;
      for (const p of productsSnap.docs) {
        if (!validOrgIds.has(String(p.get('organizationId') || ''))) orphanedDocs += 1;
      }
      for (const s of salesSnap.docs) {
        if (!validOrgIds.has(String(s.get('organizationId') || ''))) orphanedDocs += 1;
      }
      for (const sub of subsSnap.docs) {
        if (!validOrgIds.has(String(sub.get('tenantId') || ''))) orphanedDocs += 1;
      }

      const counts = {
        tenants: tenantsSnap.size,
        organizations: orgsSnap.data().count,
        users: usersSnap.data().count,
        products: productsSnap.size,
        sales: salesSnap.size,
        auditLogs: auditSnap.data().count,
        platformAuditLogs: platformAuditSnap.data().count,
        orphanedDocs,
        totalEstimatedDocs:
          tenantsSnap.size +
          orgsSnap.data().count +
          usersSnap.data().count +
          productsSnap.size +
          salesSnap.size +
          auditSnap.data().count +
          platformAuditSnap.data().count +
          subsSnap.size,
      };

      res.json({ stats: counts, requestId: req.requestId });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to load database stats.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'db_stats_error',
        requestId: req.requestId,
      });
    }
  }
);

platformAdminRouter.post(
  '/platform/database/clean',
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = AdminDatabaseCleanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid database cleanup payload.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId: req.requestId,
      });
      return;
    }

    if (!adminDb || !req.platformAdmin) {
      res.status(503).json({
        error: 'Database unavailable.',
        code: 'admin_sdk_iam_required',
        requestId: req.requestId,
      });
      return;
    }

    const { mode, preserveTenantId } = parsed.data;

    try {
      let deletedDocs = 0;
      let collectionsAffected = 0;

      if (mode === 'orphans_and_stale') {
        const [tenantsSnap, orgsSnap] = await Promise.all([
          adminDb.collection('tenants').get(),
          adminDb.collection('organizations').get(),
        ]);
        const validIds = new Set<string>([
          ...tenantsSnap.docs.map((d) => d.id),
          ...orgsSnap.docs.map((d) => d.id),
        ]);

        for (const col of [
          ...TENANT_OPERATIONAL_ORG_COLLECTIONS,
          ...TENANT_CATALOG_ORG_COLLECTIONS,
          ...TENANT_IDENTITY_ORG_COLLECTIONS,
        ]) {
          const snap = await adminDb.collection(col).get();
          const orphanRefs = snap.docs
            .filter((d) => !validIds.has(String(d.get('organizationId') || '')))
            .map((d) => d.ref);
          if (orphanRefs.length > 0) {
            const subColName = PARENT_SUBCOLLECTIONS[col];
            if (subColName) {
              for (const ref of orphanRefs) {
                const subSnap = await ref.collection(subColName).get();
                deletedDocs += await commitAdminDeletes(subSnap.docs.map((sd) => sd.ref));
              }
            }
            deletedDocs += await commitAdminDeletes(orphanRefs);
            collectionsAffected += 1;
          }
        }

        for (const col of TENANT_SAAS_TENANTID_COLLECTIONS) {
          const snap = await adminDb.collection(col).get();
          const orphanRefs = snap.docs
            .filter((d) => !validIds.has(String(d.get('tenantId') || '')))
            .map((d) => d.ref);
          if (orphanRefs.length > 0) {
            deletedDocs += await commitAdminDeletes(orphanRefs);
            collectionsAffected += 1;
          }
        }

        for (const col of ['idempotencyKeys', 'notifications', 'webhookDeliveries']) {
          const removed = await deleteAdminCollectionDocs({ collectionName: col });
          if (removed > 0) {
            deletedDocs += removed;
            collectionsAffected += 1;
          }
        }
      } else if (mode === 'operational_all_tenants') {
        for (const col of TENANT_OPERATIONAL_ORG_COLLECTIONS) {
          const removed = await deleteAdminCollectionDocs({
            collectionName: col,
            preserveTenantId,
            tenantScopeField: 'organizationId',
          });
          if (removed > 0) {
            deletedDocs += removed;
            collectionsAffected += 1;
          }
        }
      } else if (mode === 'full_wipe') {
        const allOrgScoped = [
          ...TENANT_OPERATIONAL_ORG_COLLECTIONS,
          ...TENANT_CATALOG_ORG_COLLECTIONS,
          ...TENANT_IDENTITY_ORG_COLLECTIONS,
        ];
        for (const col of allOrgScoped) {
          const removed = await deleteAdminCollectionDocs({
            collectionName: col,
            preserveTenantId,
            tenantScopeField: 'organizationId',
          });
          if (removed > 0) {
            deletedDocs += removed;
            collectionsAffected += 1;
          }
        }

        for (const col of TENANT_SAAS_TENANTID_COLLECTIONS) {
          const removed = await deleteAdminCollectionDocs({
            collectionName: col,
            preserveTenantId,
            tenantScopeField: 'tenantId',
          });
          if (removed > 0) {
            deletedDocs += removed;
            collectionsAffected += 1;
          }
        }

        for (const col of ['usageTracking', 'organizations', 'tenants', 'users', 'platformAuditLogs']) {
          const snap = await adminDb.collection(col).get();
          const refs = snap.docs
            .filter((d) => {
              if (!preserveTenantId) return true;
              const data = d.data() as Record<string, unknown>;
              if (col === 'users') {
                return data.organizationId !== preserveTenantId;
              }
              return (
                d.id !== preserveTenantId &&
                data.tenantId !== preserveTenantId &&
                data.organizationId !== preserveTenantId
              );
            })
            .map((d) => d.ref);
          if (refs.length > 0) {
            deletedDocs += await commitAdminDeletes(refs);
            collectionsAffected += 1;
          }
        }
      }

      await writePlatformAuditLog({
        actorUid: req.platformAdmin.uid,
        actorEmail: req.platformAdmin.email,
        targetTenantId: preserveTenantId,
        action: 'platform.database_cleaned',
        resourceType: 'database',
        resourceId: mode,
        details: `Database clean (${mode}${preserveTenantId ? `, preserved ${preserveTenantId}` : ''}) removed ${deletedDocs} document(s) across ${collectionsAffected} collection(s).`,
      });

      res.json({
        deletedDocs,
        collectionsAffected,
        ...(preserveTenantId ? { preservedTenantId: preserveTenantId } : {}),
        requestId: req.requestId,
      });
    } catch (err) {
      res.status(isAdminFirestorePermissionError(err) ? 503 : 500).json({
        error: 'Unable to clean platform database.',
        code: isAdminFirestorePermissionError(err) ? 'admin_sdk_iam_required' : 'db_clean_error',
        requestId: req.requestId,
      });
    }
  }
);

