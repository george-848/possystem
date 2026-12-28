import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  type DocumentReference,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  createClientVerificationToken,
  type DomainMapping,
  type DomainMappingSummary,
  getVerificationRecordHost,
  isReservedPlatformHost,
  isValidCustomDomain,
  normalizeCustomDomain,
  sanitizeHexColor,
} from '../lib/customDomains';
import {
  DEFAULT_SAAS_PLANS,
  getPlanById,
  mergePlansWithDefaults,
  resolveSubscriptionLifecycle,
} from '../lib/entitlements';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DEFAULT_ROLE_PRESETS } from '../lib/permissions';
import { DEFAULT_RECEIPT_VISIBLE_FIELDS } from '../lib/receiptConfig';
import {
  type CleanOperationResult,
  type DatabaseCleanMode,
  type DatabaseStatsResult,
  PARENT_SUBCOLLECTIONS,
  TENANT_CATALOG_ORG_COLLECTIONS,
  TENANT_IDENTITY_ORG_COLLECTIONS,
  TENANT_OPERATIONAL_ORG_COLLECTIONS,
  TENANT_SAAS_TENANTID_COLLECTIONS,
  type TenantCleanScope,
  type TenantInspectionResult,
} from '../lib/tenantCollections';
import type {
  BillingCycle,
  FeatureKey,
  FeatureOverride,
  Organization,
  PlanLimits,
  PlatformAuditLog,
  SubscriptionPayment,
  SubscriptionPlan,
  SubscriptionStatus,
  SupportTicket,
  Tenant,
  TenantMembership,
  TenantSubscription,
  UsageTracking,
  UserProfile,
} from '../types/pos';
import {
  apiRequest,
  cleanOptional,
  isBackendFallbackError,
  makeId,
} from './auditService';

export interface PlatformOverviewPayload {
  metrics: {
    totalTenants: number;
    activePaidCount: number;
    trialCount: number;
    graceOrExpiredCount: number;
    suspendedCount: number;
    mrrMinor: number;
    arrMinor: number;
    totalRevenueMinor: number;
    openTicketsCount: number;
  };
  plans: SubscriptionPlan[];
  tenants: Tenant[];
  subscriptions: TenantSubscription[];
  usages: UsageTracking[];
  payments: SubscriptionPayment[];
  overrides: FeatureOverride[];
  tickets: SupportTicket[];
  auditLogs: PlatformAuditLog[];
  degradedFallback?: boolean;
}

export async function fetchPlatformOverview(): Promise<PlatformOverviewPayload> {
  try {
    const payload = await apiRequest<PlatformOverviewPayload>('/api/platform/overview');
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.plans)) {
      throw new Error('Malformed platform overview response.');
    }
    return {
      metrics: payload.metrics || {
        totalTenants: 0,
        activePaidCount: 0,
        trialCount: 0,
        graceOrExpiredCount: 0,
        suspendedCount: 0,
        mrrMinor: 0,
        arrMinor: 0,
        totalRevenueMinor: 0,
        openTicketsCount: 0,
      },
      plans:
        Array.isArray(payload.plans) && payload.plans.length > 0
          ? payload.plans
          : DEFAULT_SAAS_PLANS,
      tenants: Array.isArray(payload.tenants) ? payload.tenants : [],
      subscriptions: Array.isArray(payload.subscriptions) ? payload.subscriptions : [],
      usages: Array.isArray(payload.usages) ? payload.usages : [],
      payments: Array.isArray(payload.payments) ? payload.payments : [],
      overrides: Array.isArray(payload.overrides) ? payload.overrides : [],
      tickets: Array.isArray(payload.tickets) ? payload.tickets : [],
      auditLogs: Array.isArray(payload.auditLogs) ? payload.auditLogs : [],
      degradedFallback: payload.degradedFallback,
    };
  } catch (err) {
    // Starter Preview IAM-free fallback strictly guarded by isPlatformAdmin() in firestore.rules
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('Unauthorized')) throw err;

    const [
      plansSnap,
      tenantsSnap,
      orgsSnap,
      subsSnap,
      usageSnap,
      paymentsSnap,
      overridesSnap,
      ticketsSnap,
      logsSnap,
    ] = await Promise.all([
      getDocs(
        query(collection(db, 'plans'), where('status', 'in', ['active', 'archived']))
      ).catch(() => null),
      getDocs(collection(db, 'tenants')).catch(() => null),
      getDocs(collection(db, 'organizations')).catch(() => null),
      getDocs(collection(db, 'subscriptions')).catch(() => null),
      getDocs(collection(db, 'usageTracking')).catch(() => null),
      getDocs(collection(db, 'subscriptionPayments')).catch(() => null),
      getDocs(collection(db, 'featureOverrides')).catch(() => null),
      getDocs(collection(db, 'supportTickets')).catch(() => null),
      getDocs(query(collection(db, 'platformAuditLogs'), limit(100))).catch(() => null),
    ]);

    const firestorePlans = plansSnap
      ? plansSnap.docs.map((d) => d.data() as SubscriptionPlan)
      : [];
    const plans = mergePlansWithDefaults(firestorePlans);

    const rawTenants = tenantsSnap ? tenantsSnap.docs.map((d) => d.data() as Tenant) : [];
    const tenantIds = new Set(rawTenants.map((t) => t.tenantId));

    // Include legacy organizations created before SaaS tenants collection existed
    const legacyOrgs = orgsSnap ? orgsSnap.docs.map((d) => d.data() as Organization) : [];
    const synthesizedTenants: Tenant[] = legacyOrgs
      .filter((org) => !tenantIds.has(org.organizationId))
      .map((org) => ({
        tenantId: org.organizationId,
        organizationId: org.organizationId,
        businessName: org.businessName,
        ownerUid: org.ownerUid,
        ownerEmail: org.email || '',
        ...(org.phone ? { contactPhone: org.phone } : {}),
        country: org.country || 'Ghana',
        currency: org.currency || 'GHS',
        currencySymbol: org.currencySymbol || 'GH₵',
        status: org.status || 'active',
        currentPlanId: 'professional',
        subscriptionId: `legacy_${org.organizationId}`,
        deploymentMode: 'shared',
      }));

    const tenants = [...rawTenants, ...synthesizedTenants];
    const subscriptions = subsSnap
      ? subsSnap.docs.map((d) => d.data() as TenantSubscription)
      : [];
    const usages = usageSnap ? usageSnap.docs.map((d) => d.data() as UsageTracking) : [];
    const payments = paymentsSnap
      ? paymentsSnap.docs.map((d) => d.data() as SubscriptionPayment)
      : [];
    const overrides = overridesSnap
      ? overridesSnap.docs.map((d) => d.data() as FeatureOverride)
      : [];
    const tickets = ticketsSnap ? ticketsSnap.docs.map((d) => d.data() as SupportTicket) : [];
    const auditLogs = logsSnap ? logsSnap.docs.map((d) => d.data() as PlatformAuditLog) : [];

    const subMap = new Map(subscriptions.map((s) => [s.subscriptionId, s]));
    let mrrMinor = 0;
    let totalRevenueMinor = 0;
    let activePaidCount = 0;
    let trialCount = 0;
    let graceOrExpiredCount = 0;
    let suspendedCount = 0;

    for (const t of tenants) {
      const sub =
        subMap.get(t.subscriptionId) ||
        (t.subscriptionId.startsWith('legacy_')
          ? {
              subscriptionId: t.subscriptionId,
              tenantId: t.tenantId,
              planId: 'professional',
              billingCycle: 'monthly' as const,
              status: 'trial' as const,
              currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
              currentPeriodEnd: new Date(Date.now() + 14 * 86_400_000).toISOString(),
              trialEndsAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
              paymentProvider: 'trial' as const,
            }
          : null);
      const plan = getPlanById(sub?.planId || t.currentPlanId, plans);
      const lifecycle = resolveSubscriptionLifecycle(sub, plan);

      if (t.status === 'suspended' || lifecycle.effectiveStatus === 'suspended') {
        suspendedCount += 1;
      } else if (lifecycle.effectiveStatus === 'active') {
        activePaidCount += 1;
        mrrMinor +=
          sub?.billingCycle === 'annual'
            ? Math.round(plan.annualPriceMinor / 12)
            : plan.monthlyPriceMinor;
      } else if (lifecycle.effectiveStatus === 'trial') {
        trialCount += 1;
      } else {
        graceOrExpiredCount += 1;
      }
    }

    for (const p of payments) {
      if (p.status === 'succeeded') totalRevenueMinor += p.amountMinor;
    }

    return {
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
      degradedFallback: true,
    };
  }
}

export async function adminCreateTenant(params: {
  businessName: string;
  ownerEmail: string;
  ownerName?: string;
  contactPhone?: string;
  planId: string;
  billingCycle: BillingCycle;
  status: 'trial' | 'active';
  deploymentMode: 'shared' | 'dedicated';
}): Promise<{ tenantId: string }> {
  try {
    return await apiRequest<{ tenantId: string }>('/api/platform/tenants', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  } catch (err) {
    if (!isBackendFallbackError(err)) {
      throw err;
    }
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Platform admin authentication required.');
  }

  const safeBusinessName = params.businessName.trim().slice(0, 160);
  const normalizedOwnerEmail = params.ownerEmail.trim().toLowerCase().slice(0, 160);
  if (safeBusinessName.length < 2) {
    throw new Error('Business name must be at least 2 characters.');
  }
  if (normalizedOwnerEmail.length < 3 || !normalizedOwnerEmail.includes('@')) {
    throw new Error('Valid owner email is required.');
  }

  const organizationId = makeId('org');
  const branchId = makeId('br');
  const terminalId = makeId('term');
  const settingId = makeId('set');
  const subscriptionId = makeId('sub');
  const auditLogId = makeId('plog');
  const superAdminRoleId = `${organizationId}_role_super_admin`;

  const isSelfOwner = Boolean(
    currentUser.email && currentUser.email.toLowerCase() === normalizedOwnerEmail
  );
  const ownerUid = isSelfOwner ? currentUser.uid : makeId('pending_owner');
  const rawOwnerName =
    params.ownerName?.trim() ||
    normalizedOwnerEmail.split('@')[0]?.trim() ||
    'Business Owner';
  const safeOwnerName =
    rawOwnerName.length >= 2 ? rawOwnerName.slice(0, 160) : 'Business Owner';

  try {
    const planSnap = await getDoc(doc(db, 'plans', params.planId)).catch(() => null);
    const selectedPlan =
      planSnap && planSnap.exists()
        ? (planSnap.data() as SubscriptionPlan)
        : getPlanById(params.planId, DEFAULT_SAAS_PLANS);

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const periodDays =
      params.status === 'trial'
        ? selectedPlan.trialDays > 0
          ? selectedPlan.trialDays
          : 14
        : params.billingCycle === 'annual'
          ? 365
          : 30;
    const periodEndIso = new Date(nowMs + periodDays * 86_400_000).toISOString();

    // 1. Create Organization root first so branches rule exists(orgPath(...)) succeeds in batch
    await setDoc(
      doc(db, 'organizations', organizationId),
      cleanOptional({
        organizationId,
        businessName: safeBusinessName,
        email: normalizedOwnerEmail,
        phone: params.contactPhone?.trim().slice(0, 40),
        country: 'Ghana',
        currency: 'GHS',
        currencySymbol: 'GH₵',
        timezone: 'Africa/Accra',
        defaultTaxRateBps: 1500,
        taxLabel: 'VAT',
        allowNegativeInventory: false,
        status: 'active',
        ownerUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // 2. Branch and POS Terminal
    await setDoc(doc(db, 'branches', branchId), {
      branchId,
      organizationId,
      branchCode: 'BR-001',
      branchName: `${safeBusinessName} — Head Office`.slice(0, 160),
      country: 'Ghana',
      email: normalizedOwnerEmail,
      managerName: safeOwnerName.slice(0, 120),
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'terminals', terminalId), {
      terminalId,
      organizationId,
      branchId,
      terminalCode: 'POS-01',
      name: 'Front Counter Register 1',
      status: 'active',
      createdBy: currentUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 3. Roles (2 docs per batch to stay well under per-batch lookup limits for non-bootstrap admins)
    for (let i = 0; i < DEFAULT_ROLE_PRESETS.length; i += 2) {
      const roleBatch = writeBatch(db);
      for (const preset of DEFAULT_ROLE_PRESETS.slice(i, i + 2)) {
        const scopedRoleId = `${organizationId}_${preset.roleId}`;
        roleBatch.set(doc(db, 'roles', scopedRoleId), {
          roleId: scopedRoleId,
          organizationId,
          name: preset.name,
          description: preset.description,
          scope: preset.scope,
          permissions: preset.permissions,
          isSystem: true,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await roleBatch.commit();
    }

    // 4. Settings, Subscription, Membership/Invitation, Usage, Audit Log, and Tenant
    const configBatch = writeBatch(db);
    configBatch.set(doc(db, 'systemSettings', settingId), {
      settingId,
      organizationId,
      receiptHeader: `${safeBusinessName} — Official Retail Receipt`.slice(0, 300),
      receiptFooter: 'Thank you for your patronage.',
      receiptVisibleFields: DEFAULT_RECEIPT_VISIBLE_FIELDS,
      supportedPaymentMethods: ['cash', 'mobile_money', 'card', 'bank_transfer'],
      maxCashierDiscountPct: 10,
      expenseApprovalLimitMinor: 50000,
      refundWindowDays: 7,
      lowStockNotificationsEnabled: true,
      blindCloseEnabled: false,
      updatedAt: serverTimestamp(),
    });
    configBatch.set(doc(db, 'subscriptions', subscriptionId), {
      subscriptionId,
      tenantId: organizationId,
      planId: selectedPlan.planId,
      billingCycle: params.billingCycle,
      status: params.status,
      ...(params.status === 'trial' ? { trialEndsAt: periodEndIso } : {}),
      currentPeriodStart: nowIso,
      currentPeriodEnd: periodEndIso,
      paymentProvider: params.status === 'trial' ? 'trial' : 'manual',
      assignedBy: currentUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await configBatch.commit();

    const batch = writeBatch(db);
    batch.set(
      doc(db, 'tenants', organizationId),
      cleanOptional({
        tenantId: organizationId,
        organizationId,
        businessName: safeBusinessName,
        ownerUid,
        ownerEmail: normalizedOwnerEmail,
        contactPhone: params.contactPhone?.trim().slice(0, 40),
        country: 'Ghana',
        currency: 'GHS',
        currencySymbol: 'GH₵',
        status: 'active',
        currentPlanId: selectedPlan.planId,
        subscriptionId,
        deploymentMode: params.deploymentMode,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    if (isSelfOwner) {
      const membershipId = `${organizationId}_${currentUser.uid}`;
      batch.set(doc(db, 'tenantMemberships', membershipId), {
        membershipId,
        tenantId: organizationId,
        uid: currentUser.uid,
        email: normalizedOwnerEmail,
        fullName: safeOwnerName,
        roleId: superAdminRoleId,
        branchIds: [branchId],
        defaultBranchId: branchId,
        isOwner: true,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const invitationId = makeId('inv');
      batch.set(doc(db, 'invitations', invitationId), {
        invitationId,
        organizationId,
        email: normalizedOwnerEmail,
        fullName: safeOwnerName,
        roleId: superAdminRoleId,
        branchIds: [branchId],
        defaultBranchId: branchId,
        status: 'pending',
        invitedBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'usageTracking', organizationId), {
      tenantId: organizationId,
      branchCount: 1,
      terminalCount: 1,
      staffCount: isSelfOwner ? 1 : 0,
      productCount: 0,
      updatedAt: serverTimestamp(),
    });

    batch.set(
      doc(db, 'platformAuditLogs', auditLogId),
      cleanOptional({
        logId: auditLogId,
        actorUid: currentUser.uid,
        actorEmail: currentUser.email || undefined,
        targetTenantId: organizationId,
        action: 'platform.tenant_created',
        resourceType: 'tenant',
        resourceId: organizationId,
        details: `Platform admin registered tenant "${safeBusinessName}" (${normalizedOwnerEmail}) on ${selectedPlan.name} (${params.status})`.slice(
          0,
          1000
        ),
        createdAt: serverTimestamp(),
      })
    );

    await batch.commit();

    return { tenantId: organizationId };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tenants/${organizationId}`);
  }
}

export async function adminToggleTenantStatus(params: {
  tenantId: string;
  status: 'active' | 'suspended';
  reason?: string;
}): Promise<void> {
  try {
    await apiRequest(`/api/platform/tenants/${params.tenantId}/status`, {
      method: 'POST',
      body: JSON.stringify({ status: params.status, reason: params.reason }),
    });
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
    const tenantRef = doc(db, 'tenants', params.tenantId);
    const snap = await getDoc(tenantRef);
    if (snap.exists()) {
      await updateDoc(
        tenantRef,
        cleanOptional({
          status: params.status,
          suspensionReason:
            params.status === 'suspended'
              ? (params.reason || 'Suspended by Platform Admin.').trim().slice(0, 300)
              : deleteField(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    await updateDoc(doc(db, 'organizations', params.tenantId), {
      status: params.status,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function adminAssignTenantSubscription(params: {
  tenantId: string;
  subscriptionId?: string;
  planId: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  periodDays?: number;
  customLimits?: Partial<PlanLimits>;
}): Promise<void> {
  try {
    await apiRequest(`/api/platform/tenants/${params.tenantId}/subscription`, {
      method: 'POST',
      body: JSON.stringify({
        planId: params.planId,
        billingCycle: params.billingCycle,
        status: params.status,
        periodDays: params.periodDays,
        customLimits: params.customLimits,
      }),
    });
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;

    const rawSubId =
      params.subscriptionId && !params.subscriptionId.startsWith('legacy_')
        ? params.subscriptionId
        : makeId('sub');
    const days = params.periodDays || (params.billingCycle === 'annual' ? 365 : 30);
    const nowIso = new Date().toISOString();
    const endIso = new Date(Date.now() + days * 86_400_000).toISOString();
    const actorUid = auth.currentUser?.uid || 'platform_admin';

    const tenantRef = doc(db, 'tenants', params.tenantId);
    const subRef = doc(db, 'subscriptions', rawSubId);
    const [tenantSnap, subSnap, orgSnap] = await Promise.all([
      getDoc(tenantRef),
      getDoc(subRef),
      getDoc(doc(db, 'organizations', params.tenantId)),
    ]);

    const batch = writeBatch(db);
    const subPayload: Record<string, unknown> = cleanOptional({
      subscriptionId: rawSubId,
      tenantId: params.tenantId,
      planId: params.planId,
      billingCycle: params.billingCycle,
      status: params.status,
      ...(params.status === 'trial' ? { trialEndsAt: endIso } : {}),
      currentPeriodStart: nowIso,
      currentPeriodEnd: endIso,
      ...(params.customLimits ? { customLimits: params.customLimits } : {}),
      paymentProvider: params.status === 'trial' ? 'trial' : 'manual',
      assignedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
    if (!subSnap.exists()) {
      subPayload.createdAt = serverTimestamp();
    }
    batch.set(subRef, subPayload, { merge: true });

    if (tenantSnap.exists()) {
      batch.update(tenantRef, {
        currentPlanId: params.planId,
        subscriptionId: rawSubId,
        status: params.status === 'suspended' ? 'suspended' : 'active',
        updatedAt: serverTimestamp(),
      });
    } else if (orgSnap.exists()) {
      const org = orgSnap.data() as Organization;
      batch.set(
        tenantRef,
        cleanOptional({
          tenantId: params.tenantId,
          organizationId: params.tenantId,
          businessName: org.businessName || 'Retail Business',
          ownerUid: org.ownerUid || actorUid,
          ownerEmail: org.email || auth.currentUser?.email || 'owner@business.local',
          contactPhone: org.phone?.trim(),
          country: org.country?.trim(),
          currency: org.currency || 'GHS',
          currencySymbol: org.currencySymbol || 'GH₵',
          status: params.status === 'suspended' ? 'suspended' : 'active',
          currentPlanId: params.planId,
          subscriptionId: rawSubId,
          deploymentMode: 'shared',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }

    await batch.commit();
  }
}

export async function adminSavePlanConfig(plan: SubscriptionPlan): Promise<void> {
  const safeMonthlyMinor = Math.max(0, Math.round(Number(plan.monthlyPriceMinor) || 0));
  const safeAnnualMinor = Math.max(0, Math.round(Number(plan.annualPriceMinor) || 0));
  const safeTrialDays = Math.max(0, Math.min(90, Math.round(Number(plan.trialDays) || 0)));
  const safeGraceDays = Math.max(
    0,
    Math.min(60, Math.round(Number(plan.gracePeriodDays) || 0))
  );
  const safeSortOrder = Math.max(0, Math.round(Number(plan.sortOrder) || 1));

  const cleanLimits: PlanLimits = {
    maxBranches: plan.limits.maxBranches ?? null,
    maxTerminals: plan.limits.maxTerminals ?? null,
    maxStaff: plan.limits.maxStaff ?? null,
    maxProducts: plan.limits.maxProducts ?? null,
    ...(plan.limits.fairUseProductCap !== undefined
      ? { fairUseProductCap: plan.limits.fairUseProductCap }
      : {}),
  };

  try {
    await apiRequest(`/api/platform/plans/${plan.planId}`, {
      method: 'POST',
      body: JSON.stringify({
        name: plan.name,
        tagline: plan.tagline,
        description: plan.description,
        monthlyPriceMinor: safeMonthlyMinor,
        annualPriceMinor: safeAnnualMinor,
        trialDays: safeTrialDays,
        gracePeriodDays: safeGraceDays,
        isCustomPricing: Boolean(plan.isCustomPricing),
        status: plan.status,
        limits: cleanLimits,
        features: plan.features,
      }),
    });
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
    const planPath = `plans/${plan.planId}`;
    try {
      await setDoc(
        doc(db, 'plans', plan.planId),
        {
          planId: plan.planId,
          name: plan.name.trim().slice(0, 80),
          tagline: plan.tagline.trim().slice(0, 160),
          description: plan.description.trim().slice(0, 500),
          currency: plan.currency || 'GHS',
          monthlyPriceMinor: safeMonthlyMinor,
          annualPriceMinor: safeAnnualMinor,
          trialDays: safeTrialDays,
          gracePeriodDays: safeGraceDays,
          limits: cleanLimits,
          features: plan.features,
          ...(plan.isCustomPricing !== undefined
            ? { isCustomPricing: Boolean(plan.isCustomPricing) }
            : {}),
          sortOrder: safeSortOrder,
          status: plan.status || 'active',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (fsErr) {
      handleFirestoreError(fsErr, OperationType.WRITE, planPath);
    }
  }
}

export async function adminGrantOverride(params: {
  tenantId: string;
  featureKey?: FeatureKey;
  enabled?: boolean;
  limitOverrides?: Partial<PlanLimits>;
  reason: string;
  durationDays: number;
  permanent?: boolean;
}): Promise<void> {
  try {
    await apiRequest('/api/platform/overrides', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
    const overrideId = makeId('ovr');
    const expiresAt = params.permanent
      ? '2099-12-31T23:59:59.000Z'
      : new Date(Date.now() + params.durationDays * 86_400_000).toISOString();
    await setDoc(
      doc(db, 'featureOverrides', overrideId),
      cleanOptional({
        overrideId,
        tenantId: params.tenantId,
        featureKey: params.featureKey,
        enabled: params.enabled,
        limitOverrides: params.limitOverrides,
        reason: params.reason.trim().slice(0, 300),
        expiresAt,
        status: 'active',
        grantedBy: auth.currentUser?.uid || 'platform_admin',
        grantedByEmail: auth.currentUser?.email || undefined,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }
}

export async function adminRevokeOverride(overrideId: string): Promise<void> {
  try {
    await apiRequest(`/api/platform/overrides/${overrideId}/revoke`, {
      method: 'POST',
    });
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
    await updateDoc(doc(db, 'featureOverrides', overrideId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  }
}

export async function adminUpdateSupportTicket(params: {
  ticketId: string;
  status?: 'open' | 'in_progress' | 'resolved' | 'closed';
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  adminNotes?: string;
}): Promise<void> {
  try {
    await apiRequest(`/api/platform/support-tickets/${params.ticketId}`, {
      method: 'POST',
      body: JSON.stringify({
        status: params.status,
        priority: params.priority,
        adminNotes: params.adminNotes,
      }),
    });
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
    const ticketPatch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (params.status) ticketPatch.status = params.status;
    if (params.priority) ticketPatch.priority = params.priority;
    if (params.adminNotes !== undefined) {
      ticketPatch.adminNotes = params.adminNotes.trim().slice(0, 2000) || deleteField();
    }
    await updateDoc(doc(db, 'supportTickets', params.ticketId), cleanOptional(ticketPatch));
  }
}

export async function adminRunRenewalSweep(): Promise<{
  processed: number;
  transitioned: number;
  remindersSent: number;
}> {
  return apiRequest('/api/platform/renewals/sweep', {
    method: 'POST',
  });
}

export interface AdminTenantEditInput {
  businessName?: string;
  ownerEmail?: string;
  contactPhone?: string;
  country?: string;
  currency?: string;
  currencySymbol?: string;
  timezone?: string;
  defaultTaxRateBps?: number;
  taxLabel?: string;
  registrationNumber?: string;
  address?: string;
  allowNegativeInventory?: boolean;
  status?: 'active' | 'suspended';
  suspensionReason?: string;
  deploymentMode?: 'shared' | 'dedicated';
  customDomain?: string;
  branding?: {
    primaryColor?: string;
    logoUrl?: string;
    receiptTagline?: string;
  };
}

async function commitClientDeletes(refs: DocumentReference[]): Promise<number> {
  if (refs.length === 0) return 0;
  let deleted = 0;
  for (let i = 0; i < refs.length; i += 400) {
    const chunk = refs.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const ref of chunk) {
      batch.delete(ref);
    }
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

async function deleteClientCollectionDocs(params: {
  collectionName: string;
  filterField?: string;
  filterValue?: string;
  preserveTenantId?: string;
  tenantScopeField?: string;
}): Promise<number> {
  const colRef = collection(db, params.collectionName);
  const q =
    params.filterField && params.filterValue
      ? query(colRef, where(params.filterField, '==', params.filterValue))
      : colRef;
  const snap = await getDocs(q);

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
    const subRefs: DocumentReference[] = [];
    for (const parentDoc of targetDocs) {
      const subSnap = await getDocs(
        collection(db, params.collectionName, parentDoc.id, subColName)
      );
      for (const sd of subSnap.docs) {
        subRefs.push(sd.ref);
      }
    }
    deleted += await commitClientDeletes(subRefs);
  }

  deleted += await commitClientDeletes(targetDocs.map((d) => d.ref));
  return deleted;
}

async function writeClientPlatformAuditLog(params: {
  targetTenantId?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const logId = makeId('plog');
  await setDoc(
    doc(db, 'platformAuditLogs', logId),
    cleanOptional({
      logId,
      actorUid: currentUser.uid,
      actorEmail: currentUser.email || undefined,
      targetTenantId: params.targetTenantId,
      action: params.action.slice(0, 80),
      resourceType: params.resourceType.slice(0, 80),
      resourceId: params.resourceId.slice(0, 128),
      details: params.details.slice(0, 1000),
      createdAt: serverTimestamp(),
    })
  ).catch(() => {});
}

export async function adminInspectTenant(
  tenantId: string
): Promise<TenantInspectionResult> {
  try {
    return await apiRequest<TenantInspectionResult>(
      `/api/platform/tenants/${encodeURIComponent(tenantId)}/inspection`
    );
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;

    const [tenantSnap, orgSnap] = await Promise.all([
      getDoc(doc(db, 'tenants', tenantId)).catch(() => null),
      getDoc(doc(db, 'organizations', tenantId)).catch(() => null),
    ]);

    const breakdown: Record<string, number> = {};
    const countGroup = async (
      cols: readonly string[],
      field: string
    ): Promise<number> => {
      let sum = 0;
      const results = await Promise.all(
        cols.map(async (c) => {
          const snap = await getCountFromServer(
            query(collection(db, c), where(field, '==', tenantId))
          ).catch(() => null);
          return { col: c, count: snap ? snap.data().count : 0 };
        })
      );
      for (const r of results) {
        if (r.count > 0) breakdown[r.col] = r.count;
        sum += r.count;
      }
      return sum;
    };

    const [operational, catalog, identity, saas, usersCountSnap] = await Promise.all([
      countGroup(TENANT_OPERATIONAL_ORG_COLLECTIONS, 'organizationId'),
      countGroup(TENANT_CATALOG_ORG_COLLECTIONS, 'organizationId'),
      countGroup(TENANT_IDENTITY_ORG_COLLECTIONS, 'organizationId'),
      countGroup(TENANT_SAAS_TENANTID_COLLECTIONS, 'tenantId'),
      getCountFromServer(
        query(collection(db, 'users'), where('organizationId', '==', tenantId))
      ).catch(() => null),
    ]);

    const users = usersCountSnap ? usersCountSnap.data().count : 0;
    if (users > 0) breakdown.users = users;

    const tenantData = tenantSnap && tenantSnap.exists() ? (tenantSnap.data() as Tenant) : null;
    let domainMapping: DomainMappingSummary | null = null;
    const currentDomain = normalizeCustomDomain(tenantData?.customDomain || '');
    if (currentDomain && isValidCustomDomain(currentDomain)) {
      const domainSnap = await getDoc(doc(db, 'domains', currentDomain)).catch(() => null);
      if (domainSnap && domainSnap.exists()) {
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

    return {
      tenant: tenantData,
      organization:
        orgSnap && orgSnap.exists() ? (orgSnap.data() as Organization) : null,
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
    };
  }
}

export async function adminVerifyTenantDomain(tenantId: string): Promise<{
  verified: boolean;
  hostname: string;
  status: 'verified';
  recordHost: string;
}> {
  return apiRequest(`/api/platform/tenants/${encodeURIComponent(tenantId)}/domain/verify`, {
    method: 'POST',
  });
}

export async function adminUpdateTenantDetails(
  tenantId: string,
  input: AdminTenantEditInput
): Promise<void> {
  try {
    await apiRequest(`/api/platform/tenants/${encodeURIComponent(tenantId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    return;
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
  }

  let normalizedDomain: string | undefined;
  if (input.customDomain !== undefined) {
    const raw = input.customDomain.trim();
    if (raw === '') {
      normalizedDomain = '';
    } else {
      const candidate = normalizeCustomDomain(raw);
      if (isReservedPlatformHost(candidate)) {
        throw new Error('This hostname is reserved and cannot be assigned as a custom domain.');
      }
      if (!isValidCustomDomain(candidate)) {
        throw new Error('Enter a valid domain name such as pos.retailer.com (no paths or ports).');
      }
      normalizedDomain = candidate;
    }
  }

  const tenantRef = doc(db, 'tenants', tenantId);
  const orgRef = doc(db, 'organizations', tenantId);

  await runTransaction(db, async (tx) => {
    const [tenantSnap, orgSnap] = await Promise.all([tx.get(tenantRef), tx.get(orgRef)]);
    if (!tenantSnap.exists() && !orgSnap.exists()) {
      throw new Error('Tenant record not found.');
    }

    const existingTenant = tenantSnap.exists() ? (tenantSnap.data() as Tenant) : null;
    const oldDomain = normalizeCustomDomain(existingTenant?.customDomain || '');

    if (normalizedDomain !== undefined && tenantSnap.exists() && normalizedDomain !== oldDomain) {
      const newDomainRef = normalizedDomain ? doc(db, 'domains', normalizedDomain) : null;
      const oldDomainRef = oldDomain ? doc(db, 'domains', oldDomain) : null;
      const [newDomainSnap, oldDomainSnap] = await Promise.all([
        newDomainRef ? tx.get(newDomainRef) : Promise.resolve(null),
        oldDomainRef ? tx.get(oldDomainRef) : Promise.resolve(null),
      ]);

      if (newDomainSnap && newDomainSnap.exists()) {
        const existingMapping = newDomainSnap.data() as DomainMapping;
        if (existingMapping.tenantId && existingMapping.tenantId !== tenantId) {
          throw new Error('This custom domain is already claimed by another tenant.');
        }
      }

      if (newDomainRef) {
        tx.set(newDomainRef, {
          hostname: normalizedDomain,
          tenantId,
          organizationId: tenantId,
          status: 'pending',
          verificationToken: createClientVerificationToken(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (oldDomainRef && oldDomainSnap && oldDomainSnap.exists()) {
        const oldMapping = oldDomainSnap.data() as DomainMapping;
        if (oldMapping.tenantId === tenantId) {
          tx.delete(oldDomainRef);
        }
      }
    }

    if (tenantSnap.exists() && existingTenant) {
      const tenantUpdate: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (input.businessName !== undefined) {
        tenantUpdate.businessName = input.businessName.trim().slice(0, 160);
      }
      if (input.ownerEmail !== undefined) {
        tenantUpdate.ownerEmail = input.ownerEmail.trim().toLowerCase().slice(0, 160);
      }
      if (input.contactPhone !== undefined) {
        const trimmed = input.contactPhone.trim().slice(0, 40);
        tenantUpdate.contactPhone = trimmed ? trimmed : deleteField();
      }
      if (input.country !== undefined && input.country.trim().length >= 2) {
        tenantUpdate.country = input.country.trim().slice(0, 80);
      }
      if (input.currency !== undefined && input.currency.trim().length >= 3) {
        tenantUpdate.currency = input.currency.trim().toUpperCase().slice(0, 8);
      }
      if (input.currencySymbol !== undefined && input.currencySymbol.trim().length >= 1) {
        tenantUpdate.currencySymbol = input.currencySymbol.trim().slice(0, 8);
      }
      if (input.status !== undefined) {
        tenantUpdate.status = input.status;
        tenantUpdate.suspensionReason =
          input.status === 'suspended'
            ? input.suspensionReason?.trim().slice(0, 300) ||
              'Suspended by Platform Administrator.'
            : deleteField();
      } else if (input.suspensionReason !== undefined) {
        const trimmed = input.suspensionReason.trim().slice(0, 300);
        tenantUpdate.suspensionReason = trimmed ? trimmed : deleteField();
      }
      if (input.deploymentMode !== undefined) {
        tenantUpdate.deploymentMode = input.deploymentMode;
      }
      if (normalizedDomain !== undefined) {
        tenantUpdate.customDomain = normalizedDomain ? normalizedDomain : deleteField();
      }
      if (input.branding !== undefined) {
        const safePrimaryColor =
          input.branding.primaryColor !== undefined
            ? sanitizeHexColor(input.branding.primaryColor)
            : undefined;
        const nextBranding = cleanOptional({
          ...(existingTenant.branding || {}),
          primaryColor: safePrimaryColor || existingTenant.branding?.primaryColor,
          logoUrl: input.branding.logoUrl?.trim().slice(0, 65536) || undefined,
          receiptTagline: input.branding.receiptTagline?.trim().slice(0, 200) || undefined,
        });
        tenantUpdate.branding = nextBranding;
      }
      tx.update(tenantRef, tenantUpdate);
    }

    if (orgSnap.exists()) {
      const orgUpdate: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (input.businessName !== undefined) {
        orgUpdate.businessName = input.businessName.trim().slice(0, 160);
      }
      if (input.ownerEmail !== undefined) {
        orgUpdate.email = input.ownerEmail.trim().toLowerCase().slice(0, 160);
      }
      if (input.contactPhone !== undefined) {
        const trimmed = input.contactPhone.trim().slice(0, 40);
        orgUpdate.phone = trimmed ? trimmed : deleteField();
      }
      if (input.registrationNumber !== undefined) {
        const trimmed = input.registrationNumber.trim().slice(0, 80);
        orgUpdate.registrationNumber = trimmed ? trimmed : deleteField();
      }
      if (input.address !== undefined) {
        const trimmed = input.address.trim().slice(0, 300);
        orgUpdate.address = trimmed ? trimmed : deleteField();
      }
      if (input.country !== undefined && input.country.trim().length >= 2) {
        orgUpdate.country = input.country.trim().slice(0, 80);
      }
      if (input.currency !== undefined && input.currency.trim().length >= 3) {
        orgUpdate.currency = input.currency.trim().toUpperCase().slice(0, 8);
      }
      if (input.currencySymbol !== undefined && input.currencySymbol.trim().length >= 1) {
        orgUpdate.currencySymbol = input.currencySymbol.trim().slice(0, 8);
      }
      if (input.timezone !== undefined && input.timezone.trim().length >= 2) {
        orgUpdate.timezone = input.timezone.trim().slice(0, 80);
      }
      if (input.defaultTaxRateBps !== undefined) {
        orgUpdate.defaultTaxRateBps = input.defaultTaxRateBps;
      }
      if (input.taxLabel !== undefined) {
        const trimmed = input.taxLabel.trim().slice(0, 40);
        orgUpdate.taxLabel = trimmed ? trimmed : deleteField();
      }
      if (input.allowNegativeInventory !== undefined) {
        orgUpdate.allowNegativeInventory = input.allowNegativeInventory;
      }
      if (input.status !== undefined) {
        orgUpdate.status = input.status;
      }
      tx.update(orgRef, orgUpdate);
    }
  });

  await writeClientPlatformAuditLog({
    targetTenantId: tenantId,
    action: 'platform.tenant_edited',
    resourceType: 'tenant',
    resourceId: tenantId,
    details: `Updated tenant details (${Object.keys(input).join(', ')})`,
  });
}

export async function adminCleanTenantData(params: {
  tenantId: string;
  scope: TenantCleanScope;
  confirmText: string;
}): Promise<CleanOperationResult> {
  try {
    return await apiRequest<CleanOperationResult>(
      `/api/platform/tenants/${encodeURIComponent(params.tenantId)}/clean-data`,
      {
        method: 'POST',
        body: JSON.stringify({
          scope: params.scope,
          confirmText: params.confirmText,
        }),
      }
    );
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
  }

  const collections =
    params.scope === 'all_data'
      ? [...TENANT_OPERATIONAL_ORG_COLLECTIONS, ...TENANT_CATALOG_ORG_COLLECTIONS]
      : [...TENANT_OPERATIONAL_ORG_COLLECTIONS];

  let deletedDocs = 0;
  let collectionsAffected = 0;

  try {
    for (const col of collections) {
      const count = await deleteClientCollectionDocs({
        collectionName: col,
        filterField: 'organizationId',
        filterValue: params.tenantId,
      });
      if (count > 0) collectionsAffected += 1;
      deletedDocs += count;
    }

    if (params.scope === 'all_data') {
      const usageRef = doc(db, 'usageTracking', params.tenantId);
      const usageSnap = await getDoc(usageRef).catch(() => null);
      if (usageSnap && usageSnap.exists()) {
        await updateDoc(usageRef, {
          productCount: 0,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${params.tenantId}/data`);
  }

  await writeClientPlatformAuditLog({
    targetTenantId: params.tenantId,
    action: 'platform.tenant_data_cleaned',
    resourceType: 'tenant',
    resourceId: params.tenantId,
    details: `Cleaned tenant data (${params.scope}) — removed ${deletedDocs} document(s) across ${collectionsAffected} collection(s).`,
  });

  return { deletedDocs, collectionsAffected };
}

export async function adminDeleteTenant(
  tenantId: string
): Promise<CleanOperationResult> {
  try {
    return await apiRequest<CleanOperationResult>(
      `/api/platform/tenants/${encodeURIComponent(tenantId)}`,
      { method: 'DELETE' }
    );
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
  }

  let deletedDocs = 0;
  let collectionsAffected = 0;
  let reassignedUsers = 0;
  let deletedUsers = 0;

  try {
    for (const col of [
      ...TENANT_OPERATIONAL_ORG_COLLECTIONS,
      ...TENANT_CATALOG_ORG_COLLECTIONS,
      ...TENANT_IDENTITY_ORG_COLLECTIONS,
    ]) {
      const count = await deleteClientCollectionDocs({
        collectionName: col,
        filterField: 'organizationId',
        filterValue: tenantId,
      });
      if (count > 0) collectionsAffected += 1;
      deletedDocs += count;
    }

    for (const col of TENANT_SAAS_TENANTID_COLLECTIONS) {
      const count = await deleteClientCollectionDocs({
        collectionName: col,
        filterField: 'tenantId',
        filterValue: tenantId,
      });
      if (count > 0) collectionsAffected += 1;
      deletedDocs += count;
    }

    const usersSnap = await getDocs(
      query(collection(db, 'users'), where('organizationId', '==', tenantId))
    );
    for (const userDoc of usersSnap.docs) {
      const userData = userDoc.data() as UserProfile;
      const membershipsSnap = await getDocs(
        query(collection(db, 'tenantMemberships'), where('uid', '==', userData.uid))
      );
      const fallbackMembership = membershipsSnap.docs
        .map((m) => m.data() as TenantMembership)
        .find((m) => m.tenantId !== tenantId && m.status === 'active');

      if (fallbackMembership) {
        await updateDoc(userDoc.ref, {
          organizationId: fallbackMembership.tenantId,
          roleId: fallbackMembership.roleId,
          branchIds: fallbackMembership.branchIds,
          defaultBranchId: fallbackMembership.defaultBranchId,
          updatedAt: serverTimestamp(),
        });
        reassignedUsers += 1;
      } else {
        await deleteDoc(userDoc.ref);
        deletedUsers += 1;
        deletedDocs += 1;
      }
    }

    for (const col of ['usageTracking', 'organizations', 'tenants']) {
      const ref = doc(db, col, tenantId);
      const snap = await getDoc(ref).catch(() => null);
      if (snap && snap.exists()) {
        await deleteDoc(ref);
        deletedDocs += 1;
        collectionsAffected += 1;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}`);
  }

  await writeClientPlatformAuditLog({
    targetTenantId: tenantId,
    action: 'platform.tenant_deleted',
    resourceType: 'tenant',
    resourceId: tenantId,
    details: `Permanently deleted tenant ${tenantId} (${deletedDocs} docs removed, ${reassignedUsers} users reassigned, ${deletedUsers} users removed).`,
  });

  return {
    deletedDocs,
    reassignedUsers,
    deletedUsers,
    collectionsAffected,
  };
}

export async function adminFetchDatabaseStats(): Promise<DatabaseStatsResult> {
  try {
    const res = await apiRequest<{ stats: DatabaseStatsResult }>(
      '/api/platform/database/stats'
    );
    return res.stats;
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
  }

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
    getDocs(collection(db, 'tenants')).catch(() => null),
    getCountFromServer(collection(db, 'organizations')).catch(() => null),
    getCountFromServer(collection(db, 'users')).catch(() => null),
    getDocs(collection(db, 'products')).catch(() => null),
    getDocs(collection(db, 'sales')).catch(() => null),
    getCountFromServer(collection(db, 'auditLogs')).catch(() => null),
    getCountFromServer(collection(db, 'platformAuditLogs')).catch(() => null),
    getDocs(collection(db, 'subscriptions')).catch(() => null),
  ]);

  const validOrgIds = new Set(tenantsSnap ? tenantsSnap.docs.map((d) => d.id) : []);
  let orphanedDocs = 0;
  for (const p of productsSnap?.docs || []) {
    if (!validOrgIds.has(String(p.get('organizationId') || ''))) orphanedDocs += 1;
  }
  for (const s of salesSnap?.docs || []) {
    if (!validOrgIds.has(String(s.get('organizationId') || ''))) orphanedDocs += 1;
  }
  for (const sub of subsSnap?.docs || []) {
    if (!validOrgIds.has(String(sub.get('tenantId') || ''))) orphanedDocs += 1;
  }

  const tenants = tenantsSnap ? tenantsSnap.size : 0;
  const organizations = orgsSnap ? orgsSnap.data().count : 0;
  const users = usersSnap ? usersSnap.data().count : 0;
  const products = productsSnap ? productsSnap.size : 0;
  const sales = salesSnap ? salesSnap.size : 0;
  const auditLogs = auditSnap ? auditSnap.data().count : 0;
  const platformAuditLogs = platformAuditSnap ? platformAuditSnap.data().count : 0;
  const subsCount = subsSnap ? subsSnap.size : 0;

  return {
    tenants,
    organizations,
    users,
    products,
    sales,
    auditLogs,
    platformAuditLogs,
    orphanedDocs,
    totalEstimatedDocs:
      tenants +
      organizations +
      users +
      products +
      sales +
      auditLogs +
      platformAuditLogs +
      subsCount,
  };
}

export async function adminCleanDatabase(params: {
  mode: DatabaseCleanMode;
  preserveTenantId?: string;
  confirmPhrase: string;
}): Promise<CleanOperationResult> {
  try {
    return await apiRequest<CleanOperationResult>('/api/platform/database/clean', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  } catch (err) {
    if (!isBackendFallbackError(err)) throw err;
  }

  let deletedDocs = 0;
  let collectionsAffected = 0;
  const { mode, preserveTenantId } = params;

  try {
    if (mode === 'orphans_and_stale') {
      const [tenantsSnap, orgsSnap] = await Promise.all([
        getDocs(collection(db, 'tenants')),
        getDocs(collection(db, 'organizations')),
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
        const snap = await getDocs(collection(db, col));
        const orphanDocs = snap.docs.filter(
          (d) => !validIds.has(String(d.get('organizationId') || ''))
        );
        if (orphanDocs.length > 0) {
          const subColName = PARENT_SUBCOLLECTIONS[col];
          if (subColName) {
            for (const parentDoc of orphanDocs) {
              const subSnap = await getDocs(
                collection(db, col, parentDoc.id, subColName)
              );
              deletedDocs += await commitClientDeletes(
                subSnap.docs.map((sd) => sd.ref)
              );
            }
          }
          deletedDocs += await commitClientDeletes(orphanDocs.map((d) => d.ref));
          collectionsAffected += 1;
        }
      }

      for (const col of TENANT_SAAS_TENANTID_COLLECTIONS) {
        const snap = await getDocs(collection(db, col));
        const orphanRefs = snap.docs
          .filter((d) => !validIds.has(String(d.get('tenantId') || '')))
          .map((d) => d.ref);
        if (orphanRefs.length > 0) {
          deletedDocs += await commitClientDeletes(orphanRefs);
          collectionsAffected += 1;
        }
      }

      for (const col of ['idempotencyKeys', 'notifications', 'webhookDeliveries']) {
        const removed = await deleteClientCollectionDocs({ collectionName: col });
        if (removed > 0) {
          deletedDocs += removed;
          collectionsAffected += 1;
        }
      }
    } else if (mode === 'operational_all_tenants') {
      for (const col of TENANT_OPERATIONAL_ORG_COLLECTIONS) {
        const removed = await deleteClientCollectionDocs({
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
      for (const col of [
        ...TENANT_OPERATIONAL_ORG_COLLECTIONS,
        ...TENANT_CATALOG_ORG_COLLECTIONS,
        ...TENANT_IDENTITY_ORG_COLLECTIONS,
      ]) {
        const removed = await deleteClientCollectionDocs({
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
        const removed = await deleteClientCollectionDocs({
          collectionName: col,
          preserveTenantId,
          tenantScopeField: 'tenantId',
        });
        if (removed > 0) {
          deletedDocs += removed;
          collectionsAffected += 1;
        }
      }

      for (const col of [
        'usageTracking',
        'organizations',
        'tenants',
        'users',
        'platformAuditLogs',
      ]) {
        const snap = await getDocs(collection(db, col));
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
          deletedDocs += await commitClientDeletes(refs);
          collectionsAffected += 1;
        }
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `database/${mode}`);
  }

  await writeClientPlatformAuditLog({
    targetTenantId: preserveTenantId,
    action: 'platform.database_cleaned',
    resourceType: 'database',
    resourceId: mode,
    details: `Database clean (${mode}${preserveTenantId ? `, preserved ${preserveTenantId}` : ''}) removed ${deletedDocs} document(s) across ${collectionsAffected} collection(s).`,
  });

  return {
    deletedDocs,
    collectionsAffected,
    ...(preserveTenantId ? { preservedTenantId: preserveTenantId } : {}),
  };
}

