import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkFeatureAccess,
  checkQuotaAllowance,
  DEFAULT_SAAS_PLANS,
  evaluatePlanChangeCompatibility,
  evaluateTenantEntitlements,
  getIncrementalPlanFeatures,
  getPlanById,
  mergePlansWithDefaults,
  resolveSubscriptionLifecycle,
} from '../src/lib/entitlements.ts';
import { sanitizeHttpUrl, sanitizeOptionalImageUrl } from '../src/lib/url.ts';
import {
  getClientDeploymentInfo,
  isTenantPermittedInTopology,
} from '../src/lib/deploymentConfig.ts';
import {
  mapCheckoutChannelToPaystack,
  verifyPaystackWebhookSignature,
} from '../server/lib/paystack.ts';
import type {
  FeatureOverride,
  Tenant,
  TenantSubscription,
  UsageTracking,
} from '../src/types/pos.ts';

function makeTenant(overrides: Partial<Tenant> = {}): Tenant {
  return {
    tenantId: 'org_alpha',
    organizationId: 'org_alpha',
    businessName: 'Alpha Mart Ltd',
    ownerUid: 'uid_owner_alpha',
    ownerEmail: 'owner@alphamart.gh',
    currency: 'GHS',
    currencySymbol: 'GH₵',
    status: 'active',
    currentPlanId: 'solo',
    subscriptionId: 'sub_alpha',
    ...overrides,
  };
}

function makeSubscription(
  overrides: Partial<TenantSubscription> = {}
): TenantSubscription {
  const now = Date.now();
  return {
    subscriptionId: 'sub_alpha',
    tenantId: 'org_alpha',
    planId: 'solo',
    billingCycle: 'monthly',
    status: 'active',
    currentPeriodStart: new Date(now - 5 * 86_400_000).toISOString(),
    currentPeriodEnd: new Date(now + 25 * 86_400_000).toISOString(),
    paymentProvider: 'paystack',
    ...overrides,
  };
}

function runSaasEntitlementTests() {
  const now = Date.parse('2026-11-25T12:00:00.000Z');
  const soloPlan = getPlanById('solo', DEFAULT_SAAS_PLANS);
  const growthPlan = getPlanById('growth', DEFAULT_SAAS_PLANS);
  const businessPlan = getPlanById('business', DEFAULT_SAAS_PLANS);
  const enterprisePlan = getPlanById('enterprise', DEFAULT_SAAS_PLANS);
  const tailoredPlan = getPlanById('tailored', DEFAULT_SAAS_PLANS);

  // 1. SellarPro 5-Tier Plan Pricing & Quotas Verification
  assert.equal(soloPlan.monthlyPriceMinor, 9900);
  assert.equal(soloPlan.annualPriceMinor, 100000);
  assert.deepEqual(soloPlan.limits, {
    maxBranches: 1,
    maxTerminals: null,
    maxStaff: 5,
    maxProducts: null,
  });

  assert.equal(growthPlan.monthlyPriceMinor, 15000);
  assert.equal(growthPlan.annualPriceMinor, 150000);
  assert.equal(growthPlan.limits.maxBranches, 3);
  assert.equal(growthPlan.limits.maxTerminals, null);
  assert.equal(growthPlan.limits.maxStaff, 15);
  assert.equal(growthPlan.limits.maxProducts, null);

  assert.equal(businessPlan.monthlyPriceMinor, 25000);
  assert.equal(businessPlan.annualPriceMinor, 250000);
  assert.equal(businessPlan.limits.maxBranches, 5);
  assert.equal(businessPlan.limits.maxTerminals, null);
  assert.equal(businessPlan.limits.maxStaff, 25);
  assert.equal(businessPlan.limits.maxProducts, null);

  assert.equal(enterprisePlan.monthlyPriceMinor, 50000);
  assert.equal(enterprisePlan.annualPriceMinor, 500000);
  assert.equal(enterprisePlan.limits.maxBranches, 10);
  assert.equal(enterprisePlan.limits.maxTerminals, null);
  assert.equal(enterprisePlan.limits.maxStaff, 50);
  assert.equal(enterprisePlan.limits.maxProducts, null);
  assert.equal(enterprisePlan.isCustomPricing, false);

  assert.equal(tailoredPlan.isCustomPricing, true);
  assert.equal(tailoredPlan.monthlyPriceMinor, 0);
  assert.equal(tailoredPlan.limits.maxBranches, null);
  assert.equal(tailoredPlan.limits.maxTerminals, null);
  assert.equal(tailoredPlan.limits.maxStaff, null);
  assert.equal(tailoredPlan.limits.maxProducts, null);

  // Legacy plan ID compatibility & retired doc filtering
  assert.equal(getPlanById('starter', DEFAULT_SAAS_PLANS).planId, 'solo');
  assert.equal(getPlanById('professional', DEFAULT_SAAS_PLANS).planId, 'growth');
  assert.equal(getPlanById('business_plus', DEFAULT_SAAS_PLANS).planId, 'business');

  // Plan price override merging preserves all 5 SellarPro tiers sorted by sortOrder
  // and ignores retired legacy docs / pre-SellarPro enterprise placeholder
  const mergedPlans = mergePlansWithDefaults([
    {
      ...soloPlan,
      monthlyPriceMinor: 11000,
      annualPriceMinor: 110000,
    },
    {
      ...soloPlan,
      planId: 'starter',
      name: 'Starter',
      monthlyPriceMinor: 19900,
    },
    {
      ...enterprisePlan,
      monthlyPriceMinor: 249900,
      isCustomPricing: true,
    },
  ]);
  assert.equal(mergedPlans.length, 5);
  assert.deepEqual(
    mergedPlans.map((p) => p.planId),
    ['solo', 'growth', 'business', 'enterprise', 'tailored']
  );
  assert.equal(getPlanById('solo', mergedPlans).monthlyPriceMinor, 11000);
  assert.equal(getPlanById('solo', mergedPlans).annualPriceMinor, 110000);
  assert.equal(getPlanById('growth', mergedPlans).monthlyPriceMinor, growthPlan.monthlyPriceMinor);
  assert.equal(getPlanById('enterprise', mergedPlans).monthlyPriceMinor, 50000);

  // Solo Quota Enforcement (1 location, 5 users, unlimited registers & products)
  const soloAtCap = evaluateTenantEntitlements({
    tenant: makeTenant({ currentPlanId: 'solo' }),
    subscription: makeSubscription({ planId: 'solo' }),
    plan: soloPlan,
    usage: {
      tenantId: 'org_alpha',
      branchCount: 1,
      terminalCount: 8,
      staffCount: 5,
      productCount: 12000,
    },
    nowMs: now,
  });

  assert.equal(checkQuotaAllowance(soloAtCap, 'branches', 1).allowed, false);
  assert.equal(checkQuotaAllowance(soloAtCap, 'staff', 1).allowed, false);
  assert.equal(checkQuotaAllowance(soloAtCap, 'terminals', 1).allowed, true);
  assert.equal(checkQuotaAllowance(soloAtCap, 'products', 100).allowed, true);
  assert.match(
    checkQuotaAllowance(soloAtCap, 'branches', 1).reason || '',
    /Plan limit reached/
  );

  // 2. Feature Gating Across SellarPro 5 Plans
  assert.equal(checkFeatureAccess(soloAtCap, 'basic_pos').allowed, true);
  assert.equal(checkFeatureAccess(soloAtCap, 'basic_reports').allowed, true);
  assert.equal(checkFeatureAccess(soloAtCap, 'multi_branch').allowed, false);
  assert.equal(checkFeatureAccess(soloAtCap, 'stock_transfers').allowed, false);
  assert.equal(checkFeatureAccess(soloAtCap, 'purchasing').allowed, false);
  assert.equal(checkFeatureAccess(soloAtCap, 'advanced_analytics').allowed, false);
  assert.equal(checkFeatureAccess(soloAtCap, 'audit_logs').allowed, false);

  const growthEnt = evaluateTenantEntitlements({
    tenant: makeTenant({ currentPlanId: 'growth' }),
    subscription: makeSubscription({ planId: 'growth' }),
    plan: growthPlan,
    usage: { tenantId: 'org_alpha', branchCount: 2, terminalCount: 6, staffCount: 10, productCount: 5000 },
    nowMs: now,
  });
  assert.equal(checkFeatureAccess(growthEnt, 'multi_branch').allowed, true);
  assert.equal(checkFeatureAccess(growthEnt, 'stock_transfers').allowed, true);
  assert.equal(checkFeatureAccess(growthEnt, 'advanced_inventory').allowed, true);
  assert.equal(checkFeatureAccess(growthEnt, 'purchasing').allowed, true);
  assert.equal(checkFeatureAccess(growthEnt, 'advanced_analytics').allowed, true);
  assert.equal(checkFeatureAccess(growthEnt, 'advanced_permissions').allowed, true);
  assert.equal(checkFeatureAccess(growthEnt, 'audit_logs').allowed, true);
  assert.equal(checkFeatureAccess(growthEnt, 'multi_business').allowed, false);
  assert.equal(checkFeatureAccess(growthEnt, 'warehouse_management').allowed, false);
  assert.equal(checkQuotaAllowance(growthEnt, 'products', 100).allowed, true);

  const businessEnt = evaluateTenantEntitlements({
    tenant: makeTenant({ currentPlanId: 'business' }),
    subscription: makeSubscription({ planId: 'business' }),
    plan: businessPlan,
    nowMs: now,
  });
  assert.equal(checkFeatureAccess(businessEnt, 'multi_business').allowed, true);
  assert.equal(checkFeatureAccess(businessEnt, 'warehouse_management').allowed, true);
  assert.equal(checkFeatureAccess(businessEnt, 'custom_branding').allowed, true);
  assert.equal(checkFeatureAccess(businessEnt, 'custom_reports').allowed, true);
  assert.equal(checkFeatureAccess(businessEnt, 'accounting_hr_assets').allowed, false);
  assert.equal(checkFeatureAccess(businessEnt, 'online_storefront').allowed, false);

  const enterpriseEnt = evaluateTenantEntitlements({
    tenant: makeTenant({ currentPlanId: 'enterprise' }),
    subscription: makeSubscription({ planId: 'enterprise' }),
    plan: enterprisePlan,
    usage: { tenantId: 'org_alpha', branchCount: 8, terminalCount: 25, staffCount: 40, productCount: 50000 },
    nowMs: now,
  });
  assert.equal(checkFeatureAccess(enterpriseEnt, 'accounting_hr_assets').allowed, true);
  assert.equal(checkFeatureAccess(enterpriseEnt, 'online_storefront').allowed, true);
  assert.equal(checkFeatureAccess(enterpriseEnt, 'custom_integrations').allowed, true);
  assert.equal(checkFeatureAccess(enterpriseEnt, 'priority_support').allowed, true);
  assert.equal(checkFeatureAccess(enterpriseEnt, 'crm_manufacturing').allowed, false);
  assert.equal(checkFeatureAccess(enterpriseEnt, 'advanced_security').allowed, false);
  assert.equal(checkQuotaAllowance(enterpriseEnt, 'branches', 2).allowed, true);
  assert.equal(checkQuotaAllowance(enterpriseEnt, 'branches', 3).allowed, false);

  const tailoredEnt = evaluateTenantEntitlements({
    tenant: makeTenant({ currentPlanId: 'tailored' }),
    subscription: makeSubscription({
      planId: 'tailored',
      customLimits: { maxBranches: 25, maxTerminals: 60 },
    }),
    plan: tailoredPlan,
    usage: { tenantId: 'org_alpha', branchCount: 20, terminalCount: 40, staffCount: 120, productCount: 50000 },
    nowMs: now,
  });
  assert.equal(checkFeatureAccess(tailoredEnt, 'crm_manufacturing').allowed, true);
  assert.equal(checkFeatureAccess(tailoredEnt, 'advanced_security').allowed, true);
  assert.equal(checkQuotaAllowance(tailoredEnt, 'branches', 5).allowed, true);
  assert.equal(checkQuotaAllowance(tailoredEnt, 'branches', 6).allowed, false);

  // 3. Downgrade / Upgrade Compatibility Checks
  const heavyUsage: UsageTracking = {
    tenantId: 'org_alpha',
    branchCount: 3,
    terminalCount: 5,
    staffCount: 12,
    productCount: 1500,
  };
  const invalidDowngrade = evaluatePlanChangeCompatibility({
    targetPlan: soloPlan,
    usage: heavyUsage,
  });
  assert.equal(invalidDowngrade.compatible, false);
  assert.equal(invalidDowngrade.warnings.length, 2); // branches (3 > 1) and staff (12 > 5)

  const validUpgrade = evaluatePlanChangeCompatibility({
    targetPlan: businessPlan,
    usage: heavyUsage,
  });
  assert.equal(validUpgrade.compatible, true);
  assert.equal(validUpgrade.warnings.length, 0);

  // 4. Subscription Lifecycle Transitions (Trial -> Grace -> Expired, Suspended, Cancelled)
  const trialExpired3DaysAgo = makeSubscription({
    status: 'trial',
    planId: 'solo',
    trialEndsAt: new Date(now - 3 * 86_400_000).toISOString(),
    currentPeriodEnd: new Date(now - 3 * 86_400_000).toISOString(),
  });
  const trialInGrace = resolveSubscriptionLifecycle(trialExpired3DaysAgo, soloPlan, now);
  assert.equal(trialInGrace.effectiveStatus, 'grace_period');
  assert.equal(trialInGrace.inGracePeriod, true);
  assert.equal(trialInGrace.graceDaysRemaining, 2); // solo has 5 grace days

  const trialExpired10DaysAgo = makeSubscription({
    status: 'trial',
    planId: 'solo',
    trialEndsAt: new Date(now - 10 * 86_400_000).toISOString(),
    currentPeriodEnd: new Date(now - 10 * 86_400_000).toISOString(),
  });
  const trialFullyExpired = resolveSubscriptionLifecycle(trialExpired10DaysAgo, soloPlan, now);
  assert.equal(trialFullyExpired.effectiveStatus, 'expired');

  const expiredTenantEnt = evaluateTenantEntitlements({
    tenant: makeTenant(),
    subscription: trialExpired10DaysAgo,
    plan: soloPlan,
    nowMs: now,
  });
  assert.equal(expiredTenantEnt.isOperational, false);
  assert.equal(expiredTenantEnt.isReadOnly, true);
  assert.equal(checkFeatureAccess(expiredTenantEnt, 'basic_pos').allowed, false);
  assert.equal(checkQuotaAllowance(expiredTenantEnt, 'products', 1).allowed, false);

  const suspendedTenantEnt = evaluateTenantEntitlements({
    tenant: makeTenant({ status: 'suspended', suspensionReason: 'Chargeback review' }),
    subscription: makeSubscription({ status: 'active', planId: 'enterprise' }),
    plan: enterprisePlan,
    nowMs: now,
  });
  assert.equal(suspendedTenantEnt.effectiveStatus, 'suspended');
  assert.equal(suspendedTenantEnt.isOperational, false);
  assert.equal(checkFeatureAccess(suspendedTenantEnt, 'basic_pos').allowed, false);

  const cancelledMidCycle = resolveSubscriptionLifecycle(
    makeSubscription({
      status: 'cancelled',
      currentPeriodEnd: new Date(now + 4 * 86_400_000).toISOString(),
    }),
    growthPlan,
    now
  );
  assert.equal(cancelledMidCycle.effectiveStatus, 'active');
  assert.equal(cancelledMidCycle.daysRemaining, 4);

  // 5. Temporary Feature & Quota Overrides
  const overrides: FeatureOverride[] = [
    {
      overrideId: 'ovr_active_feature',
      tenantId: 'org_alpha',
      featureKey: 'audit_logs',
      enabled: true,
      limitOverrides: { maxBranches: 4 },
      reason: 'Onboarding pilot',
      expiresAt: new Date(now + 7 * 86_400_000).toISOString(),
      status: 'active',
      grantedBy: 'platform_admin',
    },
    {
      overrideId: 'ovr_expired_feature',
      tenantId: 'org_alpha',
      featureKey: 'warehouse_management',
      enabled: true,
      reason: 'Expired promo',
      expiresAt: new Date(now - 86_400_000).toISOString(),
      status: 'active',
      grantedBy: 'platform_admin',
    },
    {
      overrideId: 'ovr_revoked_feature',
      tenantId: 'org_alpha',
      featureKey: 'advanced_analytics',
      enabled: true,
      reason: 'Revoked test',
      expiresAt: new Date(now + 30 * 86_400_000).toISOString(),
      status: 'revoked',
      grantedBy: 'platform_admin',
    },
  ];

  const overriddenSolo = evaluateTenantEntitlements({
    tenant: makeTenant({ currentPlanId: 'solo' }),
    subscription: makeSubscription({ planId: 'solo' }),
    plan: soloPlan,
    overrides,
    usage: { tenantId: 'org_alpha', branchCount: 3, terminalCount: 1, staffCount: 2, productCount: 50 },
    nowMs: now,
  });
  assert.equal(checkFeatureAccess(overriddenSolo, 'audit_logs').allowed, true);
  assert.equal(checkFeatureAccess(overriddenSolo, 'warehouse_management').allowed, false);
  assert.equal(checkFeatureAccess(overriddenSolo, 'advanced_analytics').allowed, false);
  assert.equal(checkQuotaAllowance(overriddenSolo, 'branches', 1).allowed, true); // 3 + 1 <= 4
  assert.equal(checkQuotaAllowance(overriddenSolo, 'branches', 2).allowed, false);

  // 6. Multi-Tenant & Dedicated Topology Isolation + Firestore Rules Guard Verification
  const defaultInfo = getClientDeploymentInfo();
  assert.equal(defaultInfo.mode, 'shared');
  assert.equal(isTenantPermittedInTopology('org_alpha', 'shared', null), true);
  assert.equal(isTenantPermittedInTopology('org_beta', 'shared', null), true);
  assert.equal(isTenantPermittedInTopology('org_alpha', 'dedicated', 'org_alpha'), true);
  assert.equal(isTenantPermittedInTopology('org_beta', 'dedicated', 'org_alpha'), false);

  const rulesContent = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rulesContent, /match \/tenants\/\{tenantId\}/);
  assert.match(rulesContent, /match \/tenantMemberships\/\{membershipId\}/);
  assert.match(rulesContent, /match \/subscriptionPayments\/\{paymentId\}/);
  assert.match(rulesContent, /match \/plans\/\{planId\}/);
  assert.match(rulesContent, /match \/featureOverrides\/\{overrideId\}/);
  assert.match(rulesContent, /match \/platformAdmins\/\{uid\}/);
  assert.match(rulesContent, /function isPlatformAdmin\(\)/);
  assert.match(rulesContent, /function isTenantMember\(tenantId\)/);
  assert.match(rulesContent, /allow create, update, delete: if false;/); // Client cannot forge subscriptionPayments

  // 7. Paystack HMAC-SHA512 Webhook Signature Verification
  const testSecret = 'sk_test_webhook_secret_12345';
  const rawPayload = Buffer.from(
    JSON.stringify({
      event: 'charge.success',
      data: {
        reference: 'sub_org_alpha_001',
        amount: 15000,
        currency: 'GHS',
        status: 'success',
      },
    }),
    'utf8'
  );
  const validSig = crypto
    .createHmac('sha512', testSecret)
    .update(rawPayload)
    .digest('hex');

  assert.equal(verifyPaystackWebhookSignature(rawPayload, validSig, testSecret), true);
  assert.equal(
    verifyPaystackWebhookSignature(rawPayload, validSig.toUpperCase(), testSecret),
    true
  );
  assert.equal(
    verifyPaystackWebhookSignature(
      Buffer.from('{"event":"charge.success","data":{"amount":1}}', 'utf8'),
      validSig,
      testSecret
    ),
    false
  );
  assert.equal(verifyPaystackWebhookSignature(rawPayload, 'bad_signature', testSecret), false);
  assert.equal(verifyPaystackWebhookSignature(rawPayload, undefined, testSecret), false);
  assert.equal(verifyPaystackWebhookSignature(rawPayload, validSig, ''), false);

  assert.deepEqual(mapCheckoutChannelToPaystack('mobile_money'), ['mobile_money']);
  assert.deepEqual(mapCheckoutChannelToPaystack('card'), ['card']);
  assert.deepEqual(mapCheckoutChannelToPaystack('bank_transfer'), ['bank', 'bank_transfer']);

  // 8. Incremental Plan Feature Inheritance ("Everything in <PrevPlan>, plus:")
  const soloInc = getIncrementalPlanFeatures(soloPlan, DEFAULT_SAAS_PLANS);
  assert.equal(soloInc.includedFromPlanName, null);
  assert.deepEqual(
    soloInc.additionalFeatures.map((f) => f.key),
    ['basic_pos', 'basic_reports']
  );

  const growthInc = getIncrementalPlanFeatures(growthPlan, DEFAULT_SAAS_PLANS);
  assert.equal(growthInc.includedFromPlanName, 'Solo');
  assert.deepEqual(
    growthInc.additionalFeatures.map((f) => f.key),
    [
      'multi_branch',
      'stock_transfers',
      'advanced_inventory',
      'purchasing',
      'advanced_analytics',
      'advanced_permissions',
      'audit_logs',
    ]
  );

  const businessInc = getIncrementalPlanFeatures(businessPlan, DEFAULT_SAAS_PLANS);
  assert.equal(businessInc.includedFromPlanName, 'Growth');
  assert.deepEqual(
    businessInc.additionalFeatures.map((f) => f.key),
    ['multi_business', 'warehouse_management', 'custom_branding', 'custom_reports']
  );

  const entInc = getIncrementalPlanFeatures(enterprisePlan, DEFAULT_SAAS_PLANS);
  assert.equal(entInc.includedFromPlanName, 'Business');
  assert.deepEqual(
    entInc.additionalFeatures.map((f) => f.key),
    ['accounting_hr_assets', 'online_storefront', 'custom_integrations', 'priority_support']
  );

  const tailoredInc = getIncrementalPlanFeatures(tailoredPlan, DEFAULT_SAAS_PLANS);
  assert.equal(tailoredInc.includedFromPlanName, 'Enterprise');
  assert.deepEqual(
    tailoredInc.additionalFeatures.map((f) => f.key),
    ['crm_manufacturing', 'advanced_security']
  );

  // 9. URL Sanitization
  assert.equal(sanitizeHttpUrl('https://checkout.paystack.com/abc', { httpsOnly: true }), 'https://checkout.paystack.com/abc');
  assert.equal(sanitizeHttpUrl('http://checkout.paystack.com/abc', { httpsOnly: true }), null);
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeOptionalImageUrl('  '), undefined);
  assert.equal(sanitizeOptionalImageUrl('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');

  console.log('ALL SAAS ISOLATION, ENTITLEMENT & BILLING TESTS PASSED');
}

runSaasEntitlementTests();
