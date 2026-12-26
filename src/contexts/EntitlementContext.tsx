import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  checkFeatureAccess,
  checkQuotaAllowance,
  DEFAULT_SAAS_PLANS,
  evaluateTenantEntitlements,
  getPlanById,
  mergePlansWithDefaults,
  type EffectiveEntitlements,
} from '../lib/entitlements';
import {
  fetchDeploymentMode,
  switchActiveTenantMembership,
} from '../services/saasService';
import type {
  FeatureKey,
  FeatureOverride,
  PlanId,
  PlatformAdmin,
  PosTerminal,
  QuotaResourceKey,
  SubscriptionPlan,
  Tenant,
  TenantMembership,
  TenantSubscription,
  UsageTracking,
} from '../types/pos';
import { useAuth } from './AuthContext';
import { useCoreData } from './DataContext';

const PLATFORM_BOOTSTRAP_EMAIL = 'appiahkubi848@gmail.com';
const FALLBACK_PERIOD_START_ISO = new Date(Date.now() - 86_400_000).toISOString();
const FALLBACK_PERIOD_END_30D_ISO = new Date(Date.now() + 30 * 86_400_000).toISOString();
const FALLBACK_PERIOD_END_14D_ISO = new Date(Date.now() + 14 * 86_400_000).toISOString();

interface EntitlementContextValue {
  plans: SubscriptionPlan[];
  tenant: Tenant | null;
  subscription: TenantSubscription | null;
  featureOverrides: FeatureOverride[];
  terminals: PosTerminal[];
  memberships: TenantMembership[];
  businessNamesById: Record<string, string>;
  usage: UsageTracking;
  entitlements: EffectiveEntitlements;
  entitlementsLoading: boolean;
  isPlatformAdmin: boolean;
  deploymentMode: 'shared' | 'dedicated';
  paystackConfigured: boolean;
  hasFeature: (feature: FeatureKey) => boolean;
  checkFeature: (feature: FeatureKey) => {
    allowed: boolean;
    reason?: string;
    minimumPlan?: PlanId;
  };
  checkQuota: (
    resource: QuotaResourceKey,
    increment?: number
  ) => { allowed: boolean; reason?: string; used: number; cap: number | null };
  switchTenant: (tenantId: string) => Promise<void>;
}

const EntitlementContext = createContext<EntitlementContextValue | undefined>(undefined);

export function EntitlementProvider({ children }: { children: React.ReactNode }) {
  const { authReady, firebaseUser, userProfile, organization, branches } = useAuth();
  const { products, users } = useCoreData();

  const [plans, setPlans] = useState<SubscriptionPlan[]>(DEFAULT_SAAS_PLANS);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [subscription, setSubscription] = useState<TenantSubscription | null>(null);
  const [featureOverrides, setFeatureOverrides] = useState<FeatureOverride[]>([]);
  const [terminals, setTerminals] = useState<PosTerminal[]>([]);
  const [memberships, setMemberships] = useState<TenantMembership[]>([]);
  const [memberBusinessNames, setMemberBusinessNames] = useState<Record<string, string>>({});
  const [platformAdminDoc, setPlatformAdminDoc] = useState<PlatformAdmin | null>(null);
  const [usageDoc, setUsageDoc] = useState<UsageTracking | null>(null);
  const [deploymentMode, setDeploymentMode] = useState<'shared' | 'dedicated'>('shared');
  const [paystackConfigured, setPaystackConfigured] = useState(false);
  const [settledTenantId, setSettledTenantId] = useState<string | null>(null);
  const [settledSubscriptionId, setSettledSubscriptionId] = useState<string | null>(null);

  useEffect(() => {
    void fetchDeploymentMode().then((cfg) => {
      setDeploymentMode(cfg.deploymentMode);
      setPaystackConfigured(cfg.paystackConfigured);
    });
  }, []);

  // Load subscription plan catalog + user memberships + platform admin status
  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setPlans(DEFAULT_SAAS_PLANS);
      setMemberships([]);
      setPlatformAdminDoc(null);
      return;
    }

    const unsubPlans = onSnapshot(
      query(collection(db, 'plans'), where('status', 'in', ['active', 'archived'])),
      (snap) => {
        const loaded = snap.docs.map((d) => d.data() as SubscriptionPlan);
        setPlans(mergePlansWithDefaults(loaded));
      },
      () => setPlans(DEFAULT_SAAS_PLANS)
    );

    const unsubMemberships = onSnapshot(
      query(
        collection(db, 'tenantMemberships'),
        where('uid', '==', firebaseUser.uid)
      ),
      (snap) => {
        setMemberships(
          snap.docs
            .map((d) => d.data() as TenantMembership)
            .filter((m) => m.status === 'active')
        );
      },
      () => setMemberships([])
    );

    const unsubPlatformAdmin = onSnapshot(
      doc(db, 'platformAdmins', firebaseUser.uid),
      (snap) => {
        setPlatformAdminDoc(snap.exists() ? (snap.data() as PlatformAdmin) : null);
      },
      () => setPlatformAdminDoc(null)
    );

    return () => {
      unsubPlans();
      unsubMemberships();
      unsubPlatformAdmin();
    };
  }, [authReady, firebaseUser]);

  const membershipTenantIdsKey = useMemo(
    () =>
      Array.from(new Set(memberships.map((m) => m.tenantId).filter(Boolean)))
        .sort()
        .join('|'),
    [memberships]
  );

  const activeOrgIdForNames = organization?.organizationId || userProfile?.organizationId || '';

  // Resolve live business names for secondary tenant memberships (active org already comes from AuthContext)
  useEffect(() => {
    if (!authReady || !firebaseUser?.uid || !membershipTenantIdsKey) {
      setMemberBusinessNames({});
      return;
    }

    let cancelled = false;
    const tenantIds = membershipTenantIdsKey
      .split('|')
      .filter((tid) => Boolean(tid) && tid !== activeOrgIdForNames);

    if (tenantIds.length === 0) {
      return;
    }

    const unsubs = tenantIds.map((tid) =>
      onSnapshot(
        doc(db, 'organizations', tid),
        (orgSnap) => {
          if (cancelled) return;
          const orgName = orgSnap.exists()
            ? (orgSnap.data() as { businessName?: string }).businessName?.trim()
            : '';
          if (orgName) {
            setMemberBusinessNames((prev) =>
              prev[tid] === orgName ? prev : { ...prev, [tid]: orgName }
            );
            return;
          }
          void getDoc(doc(db, 'tenants', tid))
            .then((tenantSnap) => {
              if (cancelled || !tenantSnap.exists()) return;
              const tenantName = (tenantSnap.data() as { businessName?: string }).businessName?.trim();
              if (tenantName) {
                setMemberBusinessNames((prev) =>
                  prev[tid] === tenantName ? prev : { ...prev, [tid]: tenantName }
                );
              }
            })
            .catch(() => {});
        },
        () => {
          void getDoc(doc(db, 'tenants', tid))
            .then((tenantSnap) => {
              if (cancelled || !tenantSnap.exists()) return;
              const tenantName = (tenantSnap.data() as { businessName?: string }).businessName?.trim();
              if (tenantName) {
                setMemberBusinessNames((prev) =>
                  prev[tid] === tenantName ? prev : { ...prev, [tid]: tenantName }
                );
              }
            })
            .catch(() => {});
        }
      )
    );

    return () => {
      cancelled = true;
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [authReady, firebaseUser?.uid, membershipTenantIdsKey, activeOrgIdForNames]);

  const activeUserUid = firebaseUser?.uid || '';
  const activeTenantId = userProfile?.organizationId || '';
  const activeProfileStatus = userProfile?.accountStatus || '';

  // Listen to active tenant record, feature overrides, terminals, and usage tracking
  useEffect(() => {
    if (!authReady || !activeUserUid || !activeTenantId || activeProfileStatus !== 'active') {
      setTenant(null);
      setSubscription(null);
      setFeatureOverrides([]);
      setTerminals([]);
      setUsageDoc(null);
      setSettledTenantId(null);
      setSettledSubscriptionId(null);
      return;
    }

    const tenantId = activeTenantId;

    const unsubTenant = onSnapshot(
      doc(db, 'tenants', tenantId),
      (snap) => {
        setTenant(snap.exists() ? (snap.data() as Tenant) : null);
        setSettledTenantId(tenantId);
      },
      () => {
        setTenant(null);
        setSettledTenantId(tenantId);
      }
    );

    const unsubOverrides = onSnapshot(
      query(
        collection(db, 'featureOverrides'),
        where('tenantId', '==', tenantId),
        where('status', '==', 'active')
      ),
      (snap) => {
        setFeatureOverrides(snap.docs.map((d) => d.data() as FeatureOverride));
      },
      () => setFeatureOverrides([])
    );

    const unsubTerminals = onSnapshot(
      query(collection(db, 'terminals'), where('organizationId', '==', tenantId)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as PosTerminal);
        list.sort((a, b) => a.terminalCode.localeCompare(b.terminalCode));
        setTerminals(list);
      },
      () => setTerminals([])
    );

    const unsubUsage = onSnapshot(
      doc(db, 'usageTracking', tenantId),
      (snap) => {
        setUsageDoc(snap.exists() ? (snap.data() as UsageTracking) : null);
      },
      () => setUsageDoc(null)
    );

    return () => {
      unsubTenant();
      unsubOverrides();
      unsubTerminals();
      unsubUsage();
    };
  }, [authReady, activeUserUid, activeTenantId, activeProfileStatus]);

  // Listen to active subscription document
  useEffect(() => {
    const subId = tenant?.subscriptionId;
    if (!subId) {
      setSubscription(null);
      setSettledSubscriptionId(null);
      return;
    }

    const unsub = onSnapshot(
      doc(db, 'subscriptions', subId),
      (snap) => {
        setSubscription(snap.exists() ? (snap.data() as TenantSubscription) : null);
        setSettledSubscriptionId(subId);
      },
      () => {
        setSubscription(null);
        setSettledSubscriptionId(subId);
      }
    );
    return () => unsub();
  }, [tenant?.subscriptionId]);

  const entitlementsLoading = Boolean(
    !authReady ||
      (firebaseUser &&
        userProfile?.accountStatus === 'active' &&
        (settledTenantId !== userProfile.organizationId ||
          Boolean(tenant?.subscriptionId && settledSubscriptionId !== tenant.subscriptionId)))
  );

  // Extract primitive counts so product/staff edits that don't change counts never trigger entitlement re-renders
  const activeBranchCount = useMemo(
    () => branches.reduce((acc, b) => acc + (b.status === 'active' ? 1 : 0), 0),
    [branches]
  );
  const activeTerminalCount = useMemo(
    () => terminals.reduce((acc, t) => acc + (t.status === 'active' ? 1 : 0), 0),
    [terminals]
  );
  const activeStaffCount = useMemo(
    () => users.reduce((acc, u) => acc + (u.accountStatus === 'active' ? 1 : 0), 0),
    [users]
  );
  const activeProductCount = useMemo(
    () => products.reduce((acc, p) => acc + (p.status === 'active' ? 1 : 0), 0),
    [products]
  );
  const hasUserProfile = Boolean(userProfile);

  // Compute authoritative live usage from reactive collections
  const usage = useMemo<UsageTracking>(() => {
    const tenantId = userProfile?.organizationId || '';
    return {
      tenantId,
      branchCount: Math.max(activeBranchCount, usageDoc?.branchCount ?? 0),
      terminalCount: Math.max(activeTerminalCount, usageDoc?.terminalCount ?? 0),
      staffCount: Math.max(activeStaffCount, usageDoc?.staffCount ?? 0, hasUserProfile ? 1 : 0),
      productCount: Math.max(activeProductCount, usageDoc?.productCount ?? 0),
    };
  }, [
    activeBranchCount,
    activeTerminalCount,
    activeStaffCount,
    activeProductCount,
    hasUserProfile,
    usageDoc?.branchCount,
    usageDoc?.terminalCount,
    usageDoc?.staffCount,
    usageDoc?.productCount,
    userProfile?.organizationId,
  ]);

  const entitlements = useMemo<EffectiveEntitlements>(() => {
    const tenantId = userProfile?.organizationId || '';
    // Legacy compatibility: if organization exists without a tenant record yet, treat as active Professional trial until synced
    const effectiveTenant =
      tenant ||
      (organization
        ? {
            tenantId,
            status: organization.status,
            currentPlanId: 'professional',
          }
        : null);

    const effectiveSub: TenantSubscription | null =
      subscription ||
      (entitlementsLoading && (!effectiveTenant || effectiveTenant.status !== 'suspended')
        ? {
            subscriptionId: tenant?.subscriptionId || `loading_${tenantId}`,
            tenantId,
            planId: effectiveTenant?.currentPlanId || 'professional',
            billingCycle: 'monthly',
            status: 'active',
            currentPeriodStart: FALLBACK_PERIOD_START_ISO,
            currentPeriodEnd: FALLBACK_PERIOD_END_30D_ISO,
            paymentProvider: 'trial',
          }
        : organization && !tenant
          ? {
              subscriptionId: `legacy_${tenantId}`,
              tenantId,
              planId: 'professional',
              billingCycle: 'monthly',
              status: 'trial',
              currentPeriodStart: FALLBACK_PERIOD_START_ISO,
              currentPeriodEnd: FALLBACK_PERIOD_END_14D_ISO,
              trialEndsAt: FALLBACK_PERIOD_END_14D_ISO,
              paymentProvider: 'trial',
            }
          : null);

    const plan = getPlanById(
      effectiveSub?.planId || effectiveTenant?.currentPlanId,
      plans
    );

    return evaluateTenantEntitlements({
      tenant: effectiveTenant,
      subscription: effectiveSub,
      plan,
      overrides: featureOverrides,
      usage,
    });
  }, [
    entitlementsLoading,
    featureOverrides,
    organization,
    plans,
    subscription,
    tenant,
    usage,
    userProfile?.organizationId,
  ]);

  const isPlatformAdmin = useMemo(() => {
    if (!firebaseUser) return false;
    const emailMatch =
      (firebaseUser.email || '').toLowerCase() === PLATFORM_BOOTSTRAP_EMAIL &&
      firebaseUser.emailVerified;
    const docMatch = Boolean(platformAdminDoc?.isActive);
    return emailMatch || docMatch;
  }, [firebaseUser, platformAdminDoc]);

  const checkFeature = useCallback(
    (feature: FeatureKey) => checkFeatureAccess(entitlements, feature),
    [entitlements]
  );

  const hasFeature = useCallback(
    (feature: FeatureKey) => checkFeature(feature).allowed,
    [checkFeature]
  );

  const checkQuota = useCallback(
    (resource: QuotaResourceKey, increment = 1) =>
      checkQuotaAllowance(entitlements, resource, increment),
    [entitlements]
  );

  const switchTenant = useCallback(
    async (tenantId: string) => {
      const target = memberships.find((m) => m.tenantId === tenantId);
      if (!target) {
        throw new Error('You do not have active membership in the selected business.');
      }
      try {
        window.sessionStorage.setItem('lb_expected_org_id', tenantId);
      } catch {
        // Ignore storage errors
      }
      await switchActiveTenantMembership(target);
    },
    [memberships]
  );

  const businessNamesById = useMemo<Record<string, string>>(() => {
    const next: Record<string, string> = { ...memberBusinessNames };
    if (tenant?.tenantId && tenant.businessName?.trim()) {
      next[tenant.tenantId] = tenant.businessName.trim();
    }
    if (organization?.organizationId && organization.businessName?.trim()) {
      next[organization.organizationId] = organization.businessName.trim();
    }
    return next;
  }, [memberBusinessNames, organization?.businessName, organization?.organizationId, tenant?.businessName, tenant?.tenantId]);

  const contextValue = useMemo<EntitlementContextValue>(
    () => ({
      plans,
      tenant,
      subscription,
      featureOverrides,
      terminals,
      memberships,
      businessNamesById,
      usage,
      entitlements,
      entitlementsLoading,
      isPlatformAdmin,
      deploymentMode,
      paystackConfigured,
      hasFeature,
      checkFeature,
      checkQuota,
      switchTenant,
    }),
    [
      plans,
      tenant,
      subscription,
      featureOverrides,
      terminals,
      memberships,
      businessNamesById,
      usage,
      entitlements,
      entitlementsLoading,
      isPlatformAdmin,
      deploymentMode,
      paystackConfigured,
      hasFeature,
      checkFeature,
      checkQuota,
      switchTenant,
    ]
  );

  return (
    <EntitlementContext.Provider value={contextValue}>
      {children}
    </EntitlementContext.Provider>
  );
}

export function useEntitlements() {
  const ctx = useContext(EntitlementContext);
  if (!ctx) {
    throw new Error('useEntitlements must be used within EntitlementProvider');
  }
  return ctx;
}
