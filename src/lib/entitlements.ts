import type {
  BillingCycle,
  FeatureKey,
  FeatureOverride,
  PlanId,
  PlanLimits,
  QuotaResourceKey,
  SubscriptionPlan,
  SubscriptionStatus,
  Tenant,
  TenantSubscription,
  UsageTracking,
} from '../types/pos';

export interface FeatureDefinition {
  key: FeatureKey;
  label: string;
  description: string;
  minimumPlan: PlanId;
}

export const FEATURE_CATALOG: FeatureDefinition[] = [
  {
    key: 'basic_pos',
    label: 'Fast POS Checkout & Multi-Payment Register',
    description:
      'Sub-3s checkout, 1D/2D barcode scanning, Cash/MoMo/Card/Split payments, thermal & WhatsApp-ready receipts, and cash register shifts.',
    minimumPlan: 'starter',
  },
  {
    key: 'basic_reports',
    label: 'Sales, Profit, Stock & Customer Reports',
    description:
      'Product catalog & invoices, expiry/stock tracking, basic user roles, CSV exports, and WhatsApp & email support.',
    minimumPlan: 'starter',
  },
  {
    key: 'multi_branch',
    label: 'Multi-Branch Management & Comparison',
    description:
      'Create, manage, and compare performance across multiple business branches.',
    minimumPlan: 'professional',
  },
  {
    key: 'stock_transfers',
    label: 'Inter-Branch Stock Transfers',
    description:
      'Dispatch, track, and receive stock movements seamlessly between branches.',
    minimumPlan: 'professional',
  },
  {
    key: 'advanced_inventory',
    label: 'Low-Stock Alerts, Cycle Counts & Bulk Import',
    description:
      'Automated low-stock alerts, bulk CSV/Excel catalog import, barcode printing, and barcode cycle count stocktakes with supervisor approval.',
    minimumPlan: 'professional',
  },
  {
    key: 'purchasing',
    label: 'Suppliers, Purchase Orders & Expense Tracking',
    description:
      'Supplier directory, PO approvals, goods receiving workflows, and branch expense tracking.',
    minimumPlan: 'starter',
  },
  {
    key: 'loyalty_credit',
    label: 'Loyalty Points & Customer Credit Accounts',
    description:
      'Customer loyalty points earn/redeem rules, credit limits, pay-later sales, and credit repayment ledgers.',
    minimumPlan: 'professional',
  },
  {
    key: 'advanced_analytics',
    label: 'Advanced Reporting & Analytics Dashboard',
    description:
      'Branch comparison charts, COGS/margin reports, category trends, and multi-format PDF exports.',
    minimumPlan: 'professional',
  },
  {
    key: 'advanced_permissions',
    label: 'User Roles & Granular Permissions',
    description:
      'Configurable role presets and per-staff permission grant/deny overrides.',
    minimumPlan: 'professional',
  },
  {
    key: 'audit_logs',
    label: 'Activity & Compliance Audit Logs',
    description:
      'Full security and operational activity log with user attribution and compliance export.',
    minimumPlan: 'professional',
  },
  {
    key: 'multi_business',
    label: 'Multi-Business Operations Support',
    description:
      'Create and switch between multiple distinct businesses under one owner workspace.',
    minimumPlan: 'business',
  },
  {
    key: 'warehouse_management',
    label: 'Warehouse & Multi-Store Replenishment',
    description:
      'Centralized warehouse stock controls and high-volume multi-store replenishment.',
    minimumPlan: 'business',
  },
  {
    key: 'wholesale_pricing',
    label: 'Wholesale & Tiered Pricing',
    description:
      'Product wholesale pricing, wholesale customer account tiers, and POS retail/wholesale price switching.',
    minimumPlan: 'business',
  },
  {
    key: 'custom_branding',
    label: 'Custom Invoice/Receipt Templates & Branding',
    description:
      'Custom receipt templates, domain branding, and tailored white-label business presentation.',
    minimumPlan: 'business',
  },
  {
    key: 'custom_reports',
    label: 'Custom Report Builder & Financial P&L',
    description:
      'Custom report views, consolidated profit & loss reporting, and dedicated success manager.',
    minimumPlan: 'business',
  },
  {
    key: 'accounting_hr_assets',
    label: 'Accounting, HR/Payroll & Asset Modules',
    description:
      'Enterprise suite entitlements for double-entry accounting, automated ledger journal sync, HR/payroll, and fixed asset tracking.',
    minimumPlan: 'enterprise',
  },
  {
    key: 'online_storefront',
    label: '1 Integrated Online Storefront',
    description:
      'Sync catalog items and stock levels with an online customer storefront.',
    minimumPlan: 'enterprise',
  },
  {
    key: 'custom_integrations',
    label: 'Custom Roles & ERP/Webhook Integrations',
    description:
      'API integrations, webhooks, custom role policies, and external ERP sync.',
    minimumPlan: 'enterprise',
  },
  {
    key: 'priority_support',
    label: '24/7 Phone Support, Onboarding & Training',
    description:
      'Round-the-clock phone support, staff training, and assisted onboarding.',
    minimumPlan: 'enterprise',
  },
  {
    key: 'crm_manufacturing',
    label: 'CRM & Sales Pipeline',
    description:
      'Specialized CRM pipelines, lead tracking, quotations, and custom sales workflows.',
    minimumPlan: 'tailored',
  },
  {
    key: 'bom_manufacturing',
    label: 'Manufacturing (BOM & Production Runs)',
    description:
      'Bills of Materials (BOM), recipes, raw material consumption, and production run tracking.',
    minimumPlan: 'tailored',
  },
  {
    key: 'advanced_security',
    label: 'On-Premise / Dedicated Cloud & SLA Guarantees',
    description:
      'On-premise or dedicated cloud isolation with contractual uptime SLA guarantees.',
    minimumPlan: 'tailored',
  },
];

export const ALL_FEATURE_KEYS: FeatureKey[] = FEATURE_CATALOG.map((f) => f.key);

function buildFeatureMap(enabled: FeatureKey[]): Record<FeatureKey, boolean> {
  const set = new Set<FeatureKey>(enabled);
  return ALL_FEATURE_KEYS.reduce(
    (acc, key) => {
      acc[key] = set.has(key);
      return acc;
    },
    {} as Record<FeatureKey, boolean>
  );
}

const STARTER_FEATURES: FeatureKey[] = ['basic_pos', 'basic_reports', 'purchasing'];

const PROFESSIONAL_FEATURES: FeatureKey[] = [
  ...STARTER_FEATURES,
  'multi_branch',
  'stock_transfers',
  'advanced_inventory',
  'loyalty_credit',
  'advanced_analytics',
  'advanced_permissions',
  'audit_logs',
];

const BUSINESS_FEATURES: FeatureKey[] = [
  ...PROFESSIONAL_FEATURES,
  'multi_business',
  'warehouse_management',
  'wholesale_pricing',
  'custom_branding',
  'custom_reports',
];

const ENTERPRISE_FEATURES: FeatureKey[] = [
  ...BUSINESS_FEATURES,
  'accounting_hr_assets',
  'online_storefront',
  'custom_integrations',
  'priority_support',
];

export const DEFAULT_SAAS_PLANS: SubscriptionPlan[] = [
  {
    planId: 'starter',
    name: 'Starter',
    tagline: 'For single-branch shops & boutiques',
    description:
      '1 branch, up to 5 users, fast offline-ready POS, purchases, suppliers & expenses, internal transfers (warehouses & rooms), and daily profit reports.',
    currency: 'GHS',
    monthlyPriceMinor: 9900, // GH₵99.00 / mo
    annualPriceMinor: 100000, // GH₵1,000.00 / yr (~2 months free)
    trialDays: 14,
    gracePeriodDays: 5,
    limits: {
      maxBranches: 1,
      maxTerminals: null,
      maxStaff: 5,
      maxProducts: null,
    },
    features: buildFeatureMap(STARTER_FEATURES),
    isCustomPricing: false,
    sortOrder: 1,
    status: 'active',
  },
  {
    planId: 'professional',
    name: 'Professional',
    tagline: 'For growing multi-branch shops & teams',
    description:
      'Up to 3 branches, 15 users, inter-branch stock transfers, cycle counts, loyalty & credit accounts, advanced analytics, roles & activity logs.',
    currency: 'GHS',
    monthlyPriceMinor: 15000, // GH₵150.00 / mo
    annualPriceMinor: 150000, // GH₵1,500.00 / yr (~2 months free)
    trialDays: 14,
    gracePeriodDays: 7,
    limits: {
      maxBranches: 3,
      maxTerminals: null,
      maxStaff: 15,
      maxProducts: null,
    },
    features: buildFeatureMap(PROFESSIONAL_FEATURES),
    isCustomPricing: false,
    sortOrder: 2,
    status: 'active',
  },
  {
    planId: 'business',
    name: 'Business',
    tagline: 'For multi-branch operations & wholesale',
    description:
      'Up to 5 branches, 25 users, wholesale pricing tiers, multi-business support, warehouse controls, custom branding & custom reports.',
    currency: 'GHS',
    monthlyPriceMinor: 25000, // GH₵250.00 / mo
    annualPriceMinor: 250000, // GH₵2,500.00 / yr (~2 months free)
    trialDays: 14,
    gracePeriodDays: 7,
    limits: {
      maxBranches: 5,
      maxTerminals: null,
      maxStaff: 25,
      maxProducts: null,
    },
    features: buildFeatureMap(BUSINESS_FEATURES),
    isCustomPricing: false,
    sortOrder: 3,
    status: 'active',
  },
  {
    planId: 'enterprise',
    name: 'Enterprise',
    tagline: 'For large businesses & multi-department chains',
    description:
      'Up to 10 branches, 50 users, Double-Entry Accounting & Auto-Sync, HR & Payroll, Asset Management, 1 Online Storefront, ERP webhooks & 24/7 support.',
    currency: 'GHS',
    monthlyPriceMinor: 50000, // GH₵500.00 / mo
    annualPriceMinor: 500000, // GH₵5,000.00 / yr (~2 months free)
    trialDays: 14,
    gracePeriodDays: 14,
    limits: {
      maxBranches: 10,
      maxTerminals: null,
      maxStaff: 50,
      maxProducts: null,
    },
    features: buildFeatureMap(ENTERPRISE_FEATURES),
    isCustomPricing: false,
    sortOrder: 4,
    status: 'active',
  },
  {
    planId: 'tailored',
    name: 'Tailored',
    tagline: 'Custom enterprise software & dedicated deployment',
    description:
      'Unlimited branches & users, CRM & Manufacturing modules, custom development, on-premise or dedicated cloud hosting & guaranteed SLA.',
    currency: 'GHS',
    monthlyPriceMinor: 0,
    annualPriceMinor: 0,
    trialDays: 14,
    gracePeriodDays: 14,
    limits: {
      maxBranches: null,
      maxTerminals: null,
      maxStaff: null,
      maxProducts: null,
    },
    features: buildFeatureMap(ALL_FEATURE_KEYS),
    isCustomPricing: true,
    sortOrder: 5,
    status: 'active',
  },
];

export const DEFAULT_PLAN_MAP = new Map<string, SubscriptionPlan>(
  DEFAULT_SAAS_PLANS.map((p) => [p.planId, p])
);

export const LEGACY_PLAN_ID_MAP: Record<string, PlanId> = {
  solo: 'starter',
  growth: 'professional',
  business_plus: 'business',
};

export const RETIRED_LEGACY_PLAN_IDS = new Set<string>(Object.keys(LEGACY_PLAN_ID_MAP));

export function normalizePlanId(planId: string | undefined): string {
  if (!planId) return 'starter';
  return LEGACY_PLAN_ID_MAP[planId] || planId;
}

export function isLegacyUnmigratedEnterpriseDoc(
  plan: SubscriptionPlan,
  allLoaded: SubscriptionPlan[]
): boolean {
  return (
    plan.planId === 'enterprise' &&
    plan.monthlyPriceMinor === 249900 &&
    plan.isCustomPricing === true &&
    !allLoaded.some((p) => p.planId === 'tailored')
  );
}

function normalizePlanBranchCopy(text: string): string {
  return text
    .replace(/\bsingle-location\b/gi, (m) => (m[0] === 'S' ? 'Single-branch' : 'single-branch'))
    .replace(/\b1 location\b/gi, '1 branch')
    .replace(/\b(\d+) locations\b/gi, '$1 branches')
    .replace(/\b(U|u)nlimited locations\b/g, '$1nlimited branches');
}

export function mergePlansWithDefaults(
  firestorePlans: SubscriptionPlan[]
): SubscriptionPlan[] {
  const byId = new Map<string, SubscriptionPlan>(
    DEFAULT_SAAS_PLANS.map((p) => [p.planId, p])
  );
  for (const plan of firestorePlans) {
    if (!plan?.planId || RETIRED_LEGACY_PLAN_IDS.has(plan.planId)) continue;
    if (isLegacyUnmigratedEnterpriseDoc(plan, firestorePlans)) continue;
    const base = byId.get(plan.planId);
    const merged: SubscriptionPlan = base
      ? {
          ...base,
          ...plan,
          tagline: normalizePlanBranchCopy(plan.tagline || base.tagline),
          description: normalizePlanBranchCopy(plan.description || base.description),
          limits: { ...base.limits, ...(plan.limits || {}) },
          features: { ...base.features, ...(plan.features || {}), purchasing: true },
        }
      : {
          ...plan,
          tagline: normalizePlanBranchCopy(plan.tagline || ''),
          description: normalizePlanBranchCopy(plan.description || ''),
          features: { ...(plan.features || {}), purchasing: true } as Record<FeatureKey, boolean>,
        };
    byId.set(plan.planId, merged);
  }
  return Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
}

export function getPlanById(
  planId: string | undefined,
  plans?: SubscriptionPlan[]
): SubscriptionPlan {
  const normalized = normalizePlanId(planId);
  if (plans && plans.length > 0 && planId) {
    const exact = plans.find((p) => p.planId === planId && !RETIRED_LEGACY_PLAN_IDS.has(p.planId));
    if (exact) return exact;
    const mapped = plans.find((p) => p.planId === normalized);
    if (mapped) return mapped;
  }
  if (DEFAULT_PLAN_MAP.has(normalized)) {
    return DEFAULT_PLAN_MAP.get(normalized)!;
  }
  return DEFAULT_SAAS_PLANS[0];
}

export function getPlanPriceMinor(
  plan: SubscriptionPlan,
  billingCycle: BillingCycle
): number {
  return billingCycle === 'annual' ? plan.annualPriceMinor : plan.monthlyPriceMinor;
}

export function getPlanAnnualSavings(plan: SubscriptionPlan): {
  fullYearMinor: number;
  savingsMinor: number;
  savingsPct: number;
  effectiveMonthlyMinor: number;
  monthsFree: number;
} {
  const monthlyMinor = Math.max(0, Number(plan.monthlyPriceMinor) || 0);
  const annualMinor = Math.max(0, Number(plan.annualPriceMinor) || 0);
  const fullYearMinor = monthlyMinor * 12;
  const savingsMinor = Math.max(0, fullYearMinor - annualMinor);
  const savingsPct = fullYearMinor > 0 ? Math.round((savingsMinor / fullYearMinor) * 100) : 0;
  const effectiveMonthlyMinor = annualMinor > 0 ? Math.round(annualMinor / 12) : 0;
  const monthsFree =
    monthlyMinor > 0 && savingsMinor > 0
      ? Number((savingsMinor / monthlyMinor).toFixed(1))
      : 0;
  return {
    fullYearMinor,
    savingsMinor,
    savingsPct,
    effectiveMonthlyMinor,
    monthsFree,
  };
}

export function formatPlanProductLimit(limits: PlanLimits): string {
  if (limits.maxProducts !== null && limits.maxProducts !== undefined) {
    return limits.maxProducts.toLocaleString();
  }
  if (limits.fairUseProductCap !== undefined && limits.fairUseProductCap !== null) {
    return `${limits.fairUseProductCap.toLocaleString()} (fair-use)`;
  }
  return 'Unlimited';
}

export function formatPlanLimitsSummary(limits: PlanLimits): string {
  const branches =
    limits.maxBranches !== null
      ? `${limits.maxBranches.toLocaleString()} branch${limits.maxBranches === 1 ? '' : 'es'}`
      : 'Unlimited branches';
  const staff =
    limits.maxStaff !== null
      ? `Up to ${limits.maxStaff.toLocaleString()} user${limits.maxStaff === 1 ? '' : 's'}`
      : 'Unlimited users';
  const terminals =
    limits.maxTerminals !== null
      ? `${limits.maxTerminals.toLocaleString()} POS terminal${limits.maxTerminals === 1 ? '' : 's'}`
      : 'Unlimited POS';
  const products =
    limits.maxProducts !== null && limits.maxProducts !== undefined
      ? `Up to ${limits.maxProducts.toLocaleString()} product${limits.maxProducts === 1 ? '' : 's'}`
      : limits.fairUseProductCap !== undefined && limits.fairUseProductCap !== null
        ? `Up to ${limits.fairUseProductCap.toLocaleString()} products (fair-use)`
        : 'Unlimited products';
  return `${branches} · ${staff} · ${terminals} · ${products}`;
}

export interface IncrementalPlanFeatures {
  includedFromPlanName: string | null;
  additionalFeatures: FeatureDefinition[];
}

export function getIncrementalPlanFeatures(
  plan: SubscriptionPlan,
  allPlans: SubscriptionPlan[]
): IncrementalPlanFeatures {
  const ordered = [...allPlans]
    .filter((p) => p.status !== 'archived')
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const idx = ordered.findIndex((p) => p.planId === plan.planId);
  const prevPlan = idx > 0 ? ordered[idx - 1] : null;

  if (prevPlan) {
    const prevFeatures = FEATURE_CATALOG.filter((f) => Boolean(prevPlan.features?.[f.key]));
    const includesAllPrev =
      prevFeatures.length > 0 &&
      prevFeatures.every((f) => Boolean(plan.features?.[f.key]));

    if (includesAllPrev) {
      return {
        includedFromPlanName: prevPlan.name,
        additionalFeatures: FEATURE_CATALOG.filter(
          (f) => Boolean(plan.features?.[f.key]) && !prevPlan.features?.[f.key]
        ),
      };
    }
  }

  return {
    includedFromPlanName: null,
    additionalFeatures: FEATURE_CATALOG.filter((f) => Boolean(plan.features?.[f.key])),
  };
}

export interface QuotaEvaluation {
  resource: QuotaResourceKey;
  used: number;
  limit: number | null;
  effectiveCap: number | null;
  remaining: number | null;
  exceeded: boolean;
  atLimit: boolean;
}

export interface EffectiveEntitlements {
  tenantId: string;
  plan: SubscriptionPlan;
  subscriptionStatus: SubscriptionStatus;
  effectiveStatus: SubscriptionStatus;
  billingCycle: BillingCycle;
  isOperational: boolean;
  isReadOnly: boolean;
  inGracePeriod: boolean;
  inTrial: boolean;
  daysRemaining: number | null;
  graceDaysRemaining: number | null;
  renewalWarning: boolean;
  features: Record<FeatureKey, boolean>;
  activeOverrides: FeatureOverride[];
  limits: PlanLimits;
  usage: UsageTracking;
  quotas: Record<QuotaResourceKey, QuotaEvaluation>;
  blockingReason: string | null;
}

function parseIsoTime(value: string | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function resolveSubscriptionLifecycle(
  subscription: TenantSubscription | null,
  plan: SubscriptionPlan,
  nowMs = Date.now()
): {
  effectiveStatus: SubscriptionStatus;
  inTrial: boolean;
  inGracePeriod: boolean;
  daysRemaining: number | null;
  graceDaysRemaining: number | null;
  renewalWarning: boolean;
} {
  if (!subscription) {
    return {
      effectiveStatus: 'expired',
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true,
    };
  }

  if (subscription.status === 'suspended') {
    return {
      effectiveStatus: 'suspended',
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: null,
      graceDaysRemaining: null,
      renewalWarning: true,
    };
  }

  if (subscription.status === 'cancelled') {
    const endMs = parseIsoTime(subscription.currentPeriodEnd);
    if (endMs !== null && nowMs <= endMs) {
      const daysLeft = Math.max(0, Math.ceil((endMs - nowMs) / 86_400_000));
      return {
        effectiveStatus: 'active',
        inTrial: false,
        inGracePeriod: false,
        daysRemaining: daysLeft,
        graceDaysRemaining: null,
        renewalWarning: daysLeft <= 7,
      };
    }
    return {
      effectiveStatus: 'expired',
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true,
    };
  }

  if (subscription.status === 'trial') {
    const trialEndMs =
      parseIsoTime(subscription.trialEndsAt) ?? parseIsoTime(subscription.currentPeriodEnd);
    if (trialEndMs !== null && nowMs > trialEndMs) {
      const graceEndMs =
        parseIsoTime(subscription.gracePeriodEndsAt) ??
        trialEndMs + Math.max(0, plan.gracePeriodDays) * 86_400_000;
      if (nowMs <= graceEndMs) {
        const graceDays = Math.max(0, Math.ceil((graceEndMs - nowMs) / 86_400_000));
        return {
          effectiveStatus: 'grace_period',
          inTrial: false,
          inGracePeriod: true,
          daysRemaining: 0,
          graceDaysRemaining: graceDays,
          renewalWarning: true,
        };
      }
      return {
        effectiveStatus: 'expired',
        inTrial: false,
        inGracePeriod: false,
        daysRemaining: 0,
        graceDaysRemaining: 0,
        renewalWarning: true,
      };
    }
    const daysLeft =
      trialEndMs !== null ? Math.max(0, Math.ceil((trialEndMs - nowMs) / 86_400_000)) : null;
    return {
      effectiveStatus: 'trial',
      inTrial: true,
      inGracePeriod: false,
      daysRemaining: daysLeft,
      graceDaysRemaining: null,
      renewalWarning: daysLeft !== null && daysLeft <= 3,
    };
  }

  const periodEndMs = parseIsoTime(subscription.currentPeriodEnd);
  const graceEndMs =
    parseIsoTime(subscription.gracePeriodEndsAt) ??
    (periodEndMs !== null
      ? periodEndMs + Math.max(0, plan.gracePeriodDays) * 86_400_000
      : null);

  if (subscription.status === 'grace_period' || subscription.status === 'past_due') {
    if (graceEndMs !== null && nowMs <= graceEndMs) {
      const graceDays = Math.max(0, Math.ceil((graceEndMs - nowMs) / 86_400_000));
      return {
        effectiveStatus: 'grace_period',
        inTrial: false,
        inGracePeriod: true,
        daysRemaining: 0,
        graceDaysRemaining: graceDays,
        renewalWarning: true,
      };
    }
    return {
      effectiveStatus: 'expired',
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true,
    };
  }

  if (subscription.status === 'expired') {
    return {
      effectiveStatus: 'expired',
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true,
    };
  }

  // status === 'active'
  if (periodEndMs !== null && nowMs > periodEndMs) {
    if (graceEndMs !== null && nowMs <= graceEndMs) {
      const graceDays = Math.max(0, Math.ceil((graceEndMs - nowMs) / 86_400_000));
      return {
        effectiveStatus: 'grace_period',
        inTrial: false,
        inGracePeriod: true,
        daysRemaining: 0,
        graceDaysRemaining: graceDays,
        renewalWarning: true,
      };
    }
    return {
      effectiveStatus: 'expired',
      inTrial: false,
      inGracePeriod: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      renewalWarning: true,
    };
  }

  const daysLeft =
    periodEndMs !== null ? Math.max(0, Math.ceil((periodEndMs - nowMs) / 86_400_000)) : null;
  return {
    effectiveStatus: 'active',
    inTrial: false,
    inGracePeriod: false,
    daysRemaining: daysLeft,
    graceDaysRemaining: null,
    renewalWarning: daysLeft !== null && daysLeft <= 7,
  };
}

function buildQuotaEvaluation(
  resource: QuotaResourceKey,
  used: number,
  limit: number | null,
  fairUseCap?: number
): QuotaEvaluation {
  const effectiveCap = limit ?? fairUseCap ?? null;
  const remaining = effectiveCap === null ? null : Math.max(0, effectiveCap - used);
  const exceeded = effectiveCap !== null && used > effectiveCap;
  const atLimit = effectiveCap !== null && used >= effectiveCap;
  return {
    resource,
    used,
    limit,
    effectiveCap,
    remaining,
    exceeded,
    atLimit,
  };
}

export function evaluateTenantEntitlements(params: {
  tenant: Pick<Tenant, 'tenantId' | 'status' | 'currentPlanId' | 'suspensionReason'> | null;
  subscription: TenantSubscription | null;
  plan: SubscriptionPlan;
  overrides?: FeatureOverride[];
  usage?: Partial<UsageTracking> | null;
  nowMs?: number;
}): EffectiveEntitlements {
  const nowMs = params.nowMs ?? Date.now();
  const tenantId = params.tenant?.tenantId || params.subscription?.tenantId || '';
  const plan = params.plan;

  const usage: UsageTracking = {
    tenantId,
    branchCount: Math.max(0, params.usage?.branchCount ?? 0),
    terminalCount: Math.max(0, params.usage?.terminalCount ?? 0),
    staffCount: Math.max(0, params.usage?.staffCount ?? 0),
    productCount: Math.max(0, params.usage?.productCount ?? 0),
  };

  const activeOverrides = (params.overrides || []).filter((ov) => {
    if (ov.status !== 'active') return false;
    const expMs = parseIsoTime(ov.expiresAt);
    return expMs === null || expMs > nowMs;
  });

  const lifecycle = resolveSubscriptionLifecycle(params.subscription, plan, nowMs);

  let effectiveStatus: SubscriptionStatus = lifecycle.effectiveStatus;
  let blockingReason: string | null = null;

  if (params.tenant?.status === 'suspended') {
    effectiveStatus = 'suspended';
    blockingReason =
      params.tenant.suspensionReason ||
      'This business tenant has been suspended by the platform administrator.';
  } else if (effectiveStatus === 'suspended') {
    blockingReason = 'Subscription is suspended. Contact platform support or renew billing.';
  } else if (effectiveStatus === 'expired') {
    blockingReason = 'Subscription has expired. Renew or upgrade your plan to resume operations.';
  }

  const isOperational =
    effectiveStatus === 'trial' ||
    effectiveStatus === 'active' ||
    effectiveStatus === 'grace_period';
  const isReadOnly = !isOperational;

  // Start with plan features
  const features: Record<FeatureKey, boolean> = { ...plan.features };
  const limits: PlanLimits = {
    ...plan.limits,
    ...(params.subscription?.customLimits || {}),
  };

  // Apply non-expired temporary feature & quota overrides
  for (const ov of activeOverrides) {
    if (ov.featureKey && typeof ov.enabled === 'boolean') {
      features[ov.featureKey] = ov.enabled;
    }
    if (ov.limitOverrides) {
      if (ov.limitOverrides.maxBranches !== undefined) {
        limits.maxBranches = ov.limitOverrides.maxBranches;
      }
      if (ov.limitOverrides.maxTerminals !== undefined) {
        limits.maxTerminals = ov.limitOverrides.maxTerminals;
      }
      if (ov.limitOverrides.maxStaff !== undefined) {
        limits.maxStaff = ov.limitOverrides.maxStaff;
      }
      if (ov.limitOverrides.maxProducts !== undefined) {
        limits.maxProducts = ov.limitOverrides.maxProducts;
      }
      if (ov.limitOverrides.fairUseProductCap !== undefined) {
        limits.fairUseProductCap = ov.limitOverrides.fairUseProductCap;
      }
    }
  }

  // If tenant is expired or suspended, operational features lock down
  if (!isOperational) {
    for (const key of ALL_FEATURE_KEYS) {
      features[key] = false;
    }
  }

  const quotas: Record<QuotaResourceKey, QuotaEvaluation> = {
    branches: buildQuotaEvaluation('branches', usage.branchCount, limits.maxBranches),
    terminals: buildQuotaEvaluation('terminals', usage.terminalCount, limits.maxTerminals),
    staff: buildQuotaEvaluation('staff', usage.staffCount, limits.maxStaff),
    products: buildQuotaEvaluation(
      'products',
      usage.productCount,
      limits.maxProducts,
      limits.fairUseProductCap
    ),
  };

  return {
    tenantId,
    plan,
    subscriptionStatus: params.subscription?.status || 'expired',
    effectiveStatus,
    billingCycle: params.subscription?.billingCycle || 'monthly',
    isOperational,
    isReadOnly,
    inGracePeriod: lifecycle.inGracePeriod,
    inTrial: lifecycle.inTrial,
    daysRemaining: lifecycle.daysRemaining,
    graceDaysRemaining: lifecycle.graceDaysRemaining,
    renewalWarning: lifecycle.renewalWarning,
    features,
    activeOverrides,
    limits,
    usage,
    quotas,
    blockingReason,
  };
}

export function checkFeatureAccess(
  entitlements: EffectiveEntitlements,
  feature: FeatureKey
): { allowed: boolean; reason?: string; minimumPlan?: PlanId } {
  if (!entitlements.isOperational) {
    return {
      allowed: false,
      reason:
        entitlements.blockingReason ||
        'Subscription is inactive. Renew your plan to access this feature.',
    };
  }
  if (entitlements.features[feature]) {
    return { allowed: true };
  }
  const def = FEATURE_CATALOG.find((f) => f.key === feature);
  const minPlanName = def
    ? getPlanById(def.minimumPlan).name
    : 'Professional';
  return {
    allowed: false,
    minimumPlan: def?.minimumPlan,
    reason: `${def?.label || feature} requires the ${minPlanName} plan or higher.`,
  };
}

export function checkQuotaAllowance(
  entitlements: EffectiveEntitlements,
  resource: QuotaResourceKey,
  increment = 1
): { allowed: boolean; reason?: string; used: number; cap: number | null } {
  if (!entitlements.isOperational) {
    return {
      allowed: false,
      used: entitlements.quotas[resource].used,
      cap: entitlements.quotas[resource].effectiveCap,
      reason:
        entitlements.blockingReason ||
        'Subscription is inactive. Renew your plan before adding new records.',
    };
  }

  const q = entitlements.quotas[resource];
  if (q.effectiveCap === null) {
    return { allowed: true, used: q.used, cap: null };
  }

  if (q.used + increment > q.effectiveCap) {
    const labelMap: Record<QuotaResourceKey, string> = {
      branches: 'branches',
      terminals: 'POS terminals',
      staff: 'staff accounts',
      products: 'products',
    };
    return {
      allowed: false,
      used: q.used,
      cap: q.effectiveCap,
      reason: `Plan limit reached: your ${entitlements.plan.name} plan allows up to ${q.effectiveCap.toLocaleString()} ${labelMap[resource]} (currently ${q.used.toLocaleString()}). Upgrade your subscription to add more.`,
    };
  }

  return { allowed: true, used: q.used, cap: q.effectiveCap };
}

export function evaluatePlanChangeCompatibility(params: {
  targetPlan: SubscriptionPlan;
  usage: UsageTracking;
}): { compatible: boolean; warnings: string[] } {
  const warnings: string[] = [];
  const { targetPlan, usage } = params;

  if (
    targetPlan.limits.maxBranches !== null &&
    usage.branchCount > targetPlan.limits.maxBranches
  ) {
    warnings.push(
      `You currently have ${usage.branchCount} branches, exceeding ${targetPlan.name}'s limit of ${targetPlan.limits.maxBranches}.`
    );
  }
  if (
    targetPlan.limits.maxTerminals !== null &&
    usage.terminalCount > targetPlan.limits.maxTerminals
  ) {
    warnings.push(
      `You currently have ${usage.terminalCount} POS terminals, exceeding ${targetPlan.name}'s limit of ${targetPlan.limits.maxTerminals}.`
    );
  }
  if (
    targetPlan.limits.maxStaff !== null &&
    usage.staffCount > targetPlan.limits.maxStaff
  ) {
    warnings.push(
      `You currently have ${usage.staffCount} staff accounts, exceeding ${targetPlan.name}'s limit of ${targetPlan.limits.maxStaff}.`
    );
  }
  const prodCap = targetPlan.limits.maxProducts ?? targetPlan.limits.fairUseProductCap ?? null;
  if (prodCap !== null && usage.productCount > prodCap) {
    warnings.push(
      `You currently have ${usage.productCount.toLocaleString()} products, exceeding ${targetPlan.name}'s cap of ${prodCap.toLocaleString()}.`
    );
  }

  return {
    compatible: warnings.length === 0,
    warnings,
  };
}

export const ROUTE_FEATURE_REQUIREMENTS: Record<string, FeatureKey> = {
  '/pos': 'basic_pos',
  '/quotations': 'basic_pos',
  '/vouchers': 'basic_pos',
  '/cash-register': 'basic_pos',
  '/sales': 'basic_pos',
  '/refunds': 'basic_pos',
  '/products': 'basic_pos',
  '/categories': 'basic_pos',
  '/inventory': 'basic_pos',
  '/customers': 'basic_pos',
  '/reports': 'basic_reports',
  // /transfers stays accessible on all plans so intra-branch (internal location) transfers work on Starter.
  // Inter-branch transfers are gated inside TransfersPage and createStockTransfer via 'stock_transfers'.
  '/purchases': 'purchasing',
  '/suppliers': 'purchasing',
  '/expenses': 'purchasing',
  '/audit-logs': 'audit_logs',
  '/roles': 'advanced_permissions',
  '/accounting': 'accounting_hr_assets',
  '/hr-payroll': 'accounting_hr_assets',
  '/assets': 'accounting_hr_assets',
  '/storefront': 'online_storefront',
  '/integrations': 'custom_integrations',
  '/crm': 'crm_manufacturing',
  '/manufacturing': 'bom_manufacturing',
};
