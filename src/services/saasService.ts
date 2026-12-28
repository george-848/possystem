import {
  deleteField,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { getPlanById, DEFAULT_SAAS_PLANS } from '../lib/entitlements';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateLocationCode, getDefaultLocationId } from '../lib/multiLocationInventory';
import { DEFAULT_ROLE_PRESETS } from '../lib/permissions';
import { DEFAULT_RECEIPT_VISIBLE_FIELDS } from '../lib/receiptConfig';
import type {
  BillingCycle,
  FeatureKey,
  PlanId,
  PosTerminal,
  QuotaResourceKey,
  TenantMembership,
  UsageTracking,
} from '../types/pos';
import {
  apiRequest,
  cleanOptional,
  isBackendFallbackError,
  isBackendIamUnavailable,
  makeId,
  markBackendIamUnavailable,
  recordAuditLog,
} from './auditService';

export interface TenantRegistrationInput {
  businessName: string;
  registrationNumber?: string;
  email?: string;
  phone?: string;
  address?: string;
  country: string;
  currency: string;
  currencySymbol: string;
  timezone: string;
  defaultTaxRateBps: number;
  taxLabel?: string;
  branchName: string;
  branchCity?: string;
  branchRegion?: string;
  branchAddress?: string;
  branchPhone?: string;
  planId?: 'starter' | 'professional' | 'business' | 'enterprise' | 'solo' | 'growth';
  billingCycle?: BillingCycle;
  seedStarterCategories: boolean;
}

export async function enforceServerEntitlement(params: {
  organizationId: string;
  featureKey?: FeatureKey;
  quotaResource?: QuotaResourceKey;
  increment?: number;
}): Promise<{ allowed: boolean; degradedFallback?: boolean }> {
  if (!auth.currentUser) {
    throw new Error('Authentication required.');
  }

  if (isBackendIamUnavailable()) {
    return { allowed: true, degradedFallback: true };
  }

  try {
    await apiRequest<{ allowed: boolean }>('/api/entitlements/enforce', {
      method: 'POST',
      body: JSON.stringify(params),
      timeoutMs: 2500,
    });
    return { allowed: true };
  } catch (err) {
    // In preview environments without server IAM or when preview proxy returns HTML,
    // allow client-side EntitlementContext + hardened firestore.rules to enforce safely.
    if (isBackendFallbackError(err)) {
      markBackendIamUnavailable();
      return { allowed: true, degradedFallback: true };
    }
    throw err;
  }
}

export async function registerTenantBusiness(
  input: TenantRegistrationInput
): Promise<{ organizationId: string; branchId: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to register a retail business.');
  }

  // Try authoritative server-side registration first (skip immediately if Admin SDK IAM is known unavailable)
  if (!isBackendIamUnavailable()) {
    try {
      const data = await apiRequest<{
        organizationId: string;
        branchId: string;
      }>('/api/tenants/register', {
        method: 'POST',
        timeoutMs: 3500,
        body: JSON.stringify({
          ...input,
          planId: input.planId || 'professional',
          billingCycle: input.billingCycle || 'monthly',
        }),
      });
      return { organizationId: data.organizationId, branchId: data.branchId };
    } catch (err) {
      if (!isBackendFallbackError(err)) {
        throw err;
      }
      markBackendIamUnavailable();
    }
  }

  // Client Firestore bootstrap fallback guarded by isBootstrapOrgOwner() in firestore.rules.
  // Ordered in small batches (<=3 docs/batch) while tenants/{orgId} does not yet exist so every write stays well within Firestore Security Rules' per-request get/exists lookup limits.
  const organizationId = makeId('org');
  const branchId = makeId('br');
  const terminalId = makeId('term');
  const settingId = makeId('set');
  const subscriptionId = makeId('sub');
  const membershipId = `${organizationId}_${currentUser.uid}`;
  const selectedPlan = getPlanById(input.planId || 'professional', DEFAULT_SAAS_PLANS);
  const superAdminRoleId = `${organizationId}_role_super_admin`;
  const rawEmail = (input.email?.trim() || currentUser.email || '').toLowerCase();
  const safeEmail =
    rawEmail.length >= 3 ? rawEmail.slice(0, 160) : `${currentUser.uid}@tenant.local`;
  const rawName =
    currentUser.displayName?.trim() ||
    rawEmail.split('@')[0]?.trim() ||
    'Business Owner';
  const fullName = rawName.length >= 2 ? rawName.slice(0, 160) : 'Business Owner';
  const safeTaxRateBps = Math.max(
    0,
    Math.min(5000, Math.round(Number(input.defaultTaxRateBps) || 0))
  );

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const trialEndsAt = new Date(nowMs + (selectedPlan.trialDays || 14) * 86_400_000).toISOString();

  let currentStepPath = `users/${currentUser.uid}`;
  try {
    const isBootstrapAdmin =
      (currentUser.email || '').toLowerCase() === 'appiahkubi848@gmail.com' &&
      currentUser.emailVerified;

    const [existingUserSnap, platformAdminSnap] = await Promise.all([
      getDoc(doc(db, 'users', currentUser.uid)),
      isBootstrapAdmin
        ? Promise.resolve(null)
        : getDoc(doc(db, 'platformAdmins', currentUser.uid)).catch(() => null),
    ]);

    if (existingUserSnap.exists()) {
      const existingProfile = existingUserSnap.data() as {
        roleId?: string;
        accountStatus?: string;
      };
      const isPlatformAdminUser =
        isBootstrapAdmin ||
        Boolean(
          platformAdminSnap?.exists() &&
            (platformAdminSnap.data() as { isActive?: boolean }).isActive
        );

      if (!isPlatformAdminUser) {
        if (existingProfile.accountStatus !== 'active') {
          throw new Error(
            'Only active Business Owners (Super Admins) or Platform Administrators can create a new business.'
          );
        }
        const roleSnap = existingProfile.roleId
          ? await getDoc(doc(db, 'roles', existingProfile.roleId)).catch(() => null)
          : null;
        const roleData = roleSnap?.exists()
          ? (roleSnap.data() as { scope?: string; isActive?: boolean })
          : null;
        if (!roleData || roleData.scope !== 'organization' || !roleData.isActive) {
          throw new Error(
            'Only Business Owners (Super Admins) or Platform Administrators can create a new business.'
          );
        }
      }
    }

    // Wave 1: Create Organization root first so isBootstrapOrgOwner(orgId) verifies ownerUid
    currentStepPath = `organizations/${organizationId}`;
    await setDoc(
      doc(db, 'organizations', organizationId),
      cleanOptional({
        organizationId,
        businessName: input.businessName.trim().slice(0, 160),
        registrationNumber: input.registrationNumber?.trim().slice(0, 80),
        email: rawEmail || undefined,
        phone: input.phone?.trim().slice(0, 40),
        address: input.address?.trim().slice(0, 300),
        country: input.country.trim().slice(0, 80),
        currency: input.currency.trim().toUpperCase().slice(0, 8),
        currencySymbol: input.currencySymbol.trim().slice(0, 8),
        timezone: input.timezone.trim().slice(0, 80),
        defaultTaxRateBps: safeTaxRateBps,
        taxLabel: (input.taxLabel?.trim() || 'VAT').slice(0, 40),
        allowNegativeInventory: false,
        status: 'active',
        ownerUid: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Wave 2: Provision Branch, RBAC Roles, System Settings, Trial Subscription, Membership, Usage Tracking, and Starter Categories in parallel!
    currentStepPath = `branches/${branchId}`;

    const roleBatch = writeBatch(db);
    for (const preset of DEFAULT_ROLE_PRESETS) {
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

    const configBatch = writeBatch(db);
    configBatch.set(doc(db, 'systemSettings', settingId), {
      settingId,
      organizationId,
      receiptHeader: `${input.businessName.trim()} — Official Retail Receipt`.slice(0, 300),
      receiptFooter:
        'Thank you for shopping with us! Goods sold in good condition are returnable per policy.',
      returnPolicy:
        'Returns accepted within 7 days with original receipt and unopened packaging.',
      receiptVisibleFields: DEFAULT_RECEIPT_VISIBLE_FIELDS,
      supportedPaymentMethods: ['cash', 'mobile_money', 'card', 'bank_transfer'],
      maxCashierDiscountPct: 10,
      expenseApprovalLimitMinor: 50000,
      refundWindowDays: 7,
      lowStockNotificationsEnabled: true,
      taxIncludedInPrice: false,
      blindCloseEnabled: false,
      updatedAt: serverTimestamp(),
    });
    configBatch.set(doc(db, 'subscriptions', subscriptionId), {
      subscriptionId,
      tenantId: organizationId,
      planId: selectedPlan.planId as PlanId,
      billingCycle: input.billingCycle || 'monthly',
      status: 'trial',
      trialEndsAt,
      currentPeriodStart: nowIso,
      currentPeriodEnd: trialEndsAt,
      paymentProvider: 'trial',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const memberUsageBatch = writeBatch(db);
    memberUsageBatch.set(doc(db, 'tenantMemberships', membershipId), {
      membershipId,
      tenantId: organizationId,
      uid: currentUser.uid,
      email: safeEmail,
      fullName,
      roleId: superAdminRoleId,
      branchIds: [branchId],
      defaultBranchId: branchId,
      isOwner: true,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    memberUsageBatch.set(doc(db, 'usageTracking', organizationId), {
      tenantId: organizationId,
      branchCount: 1,
      terminalCount: 1,
      staffCount: 1,
      productCount: 0,
      updatedAt: serverTimestamp(),
    });

    const starterCategoryCommit = input.seedStarterCategories
      ? (() => {
          const catBatch = writeBatch(db);
          const starterCats = [
            'Beverages & Drinks',
            'Groceries & Pantry',
            'Electronics & Accessories',
            'Personal Care',
            'Household Supplies',
          ];
          for (const name of starterCats) {
            const categoryId = makeId('cat');
            catBatch.set(doc(db, 'categories', categoryId), {
              categoryId,
              organizationId,
              name,
              description: `${name} retail category`,
              status: 'active',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          return catBatch.commit();
        })()
      : Promise.resolve();

    await Promise.all([
      setDoc(
        doc(db, 'branches', branchId),
        cleanOptional({
          branchId,
          organizationId,
          branchCode: 'BR-001',
          branchName: input.branchName.trim().slice(0, 160),
          address: (input.branchAddress?.trim() || input.address?.trim())?.slice(0, 300),
          city: (input.branchCity?.trim() || 'Accra').slice(0, 100),
          region: (input.branchRegion?.trim() || 'Greater Accra').slice(0, 100),
          country: input.country.trim().slice(0, 80),
          contactNumber: (input.branchPhone?.trim() || input.phone?.trim())?.slice(0, 40),
          email: rawEmail ? rawEmail.slice(0, 160) : undefined,
          managerName: fullName.slice(0, 120),
          operatingHours: 'Mon–Sat 08:00–20:00',
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      ),
      roleBatch.commit(),
      configBatch.commit(),
      memberUsageBatch.commit(),
      starterCategoryCommit,
    ]);

    // Wave 3: Default Main Warehouse Location + Primary POS Terminal (requires branches/{branchId} to exist and !exists(tenants/{orgId}))
    const defaultLocationId = getDefaultLocationId(branchId);
    const defaultLocationCode = generateLocationCode('BR-001', 'main_warehouse', []);
    currentStepPath = `inventoryLocations/${defaultLocationId}`;
    await setDoc(
      doc(db, 'inventoryLocations', defaultLocationId),
      cleanOptional({
        locationId: defaultLocationId,
        organizationId,
        branchId,
        name: 'Main Warehouse',
        code: defaultLocationCode,
        locationType: 'main_warehouse',
        isDefault: true,
        isSellableLocation: true,
        allowNegativeStock: false,
        description: `Primary default inventory warehouse for ${input.branchName.trim()}`,
        address: (input.branchAddress?.trim() || input.address?.trim())?.slice(0, 300),
        managerName: fullName.slice(0, 120),
        assignedUserIds: [],
        locationPermissions: {},
        status: 'active',
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    currentStepPath = `terminals/${terminalId}`;
    await setDoc(doc(db, 'terminals', terminalId), {
      terminalId,
      organizationId,
      branchId,
      terminalCode: 'POS-01',
      name: 'Front Counter Register 1',
      deviceLabel: 'Primary Web Counter',
      defaultLocationId,
      defaultLocationName: 'Main Warehouse',
      status: 'active',
      createdBy: currentUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Wave 4: Atomically commit SaaS Tenant record + Active User Profile last
    currentStepPath = `tenants/${organizationId}`;
    const finalBatch = writeBatch(db);
    finalBatch.set(
      doc(db, 'tenants', organizationId),
      cleanOptional({
        tenantId: organizationId,
        organizationId,
        businessName: input.businessName.trim().slice(0, 160),
        ownerUid: currentUser.uid,
        ownerEmail: safeEmail,
        contactPhone: input.phone?.trim().slice(0, 40),
        country: input.country.trim().slice(0, 80),
        currency: input.currency.trim().toUpperCase().slice(0, 8),
        currencySymbol: input.currencySymbol.trim().slice(0, 8),
        status: 'active',
        currentPlanId: selectedPlan.planId,
        subscriptionId,
        deploymentMode: 'shared',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    if (existingUserSnap.exists()) {
      finalBatch.update(doc(db, 'users', currentUser.uid), {
        organizationId,
        branchIds: [branchId],
        defaultBranchId: branchId,
        roleId: superAdminRoleId,
        grantedPermissions: [],
        deniedPermissions: [],
        lastLogin: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      finalBatch.set(
        doc(db, 'users', currentUser.uid),
        cleanOptional({
          uid: currentUser.uid,
          fullName,
          email: safeEmail,
          phone: input.phone?.trim().slice(0, 40),
          organizationId,
          branchIds: [branchId],
          defaultBranchId: branchId,
          roleId: superAdminRoleId,
          grantedPermissions: [],
          deniedPermissions: [],
          accountStatus: 'active',
          lastLogin: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    await finalBatch.commit();

    void recordAuditLog({
      organizationId,
      branchId,
      action: 'tenant.register',
      resourceType: 'tenant',
      resourceId: organizationId,
      details: `Registered tenant "${input.businessName}" on ${selectedPlan.name} trial`,
    });

    return { organizationId, branchId };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, currentStepPath);
  }
}

export async function switchActiveTenantMembership(
  membership: TenantMembership
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  if (membership.uid !== currentUser.uid || membership.status !== 'active') {
    throw new Error('Invalid or inactive tenant membership.');
  }

  const path = `users/${currentUser.uid}`;
  try {
    await updateDoc(doc(db, 'users', currentUser.uid), {
      organizationId: membership.tenantId,
      roleId: membership.roleId,
      branchIds: membership.branchIds,
      defaultBranchId: membership.defaultBranchId || membership.branchIds[0] || '',
      grantedPermissions: [],
      deniedPermissions: [],
      lastLogin: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createPosTerminal(params: {
  organizationId: string;
  branchId: string;
  name: string;
  deviceLabel?: string;
  defaultLocationId?: string;
  defaultLocationName?: string;
  existingCount: number;
}): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');

  if (!isBackendIamUnavailable()) {
    try {
      const body = await apiRequest<{ terminal: PosTerminal }>('/api/terminals', {
        method: 'POST',
        timeoutMs: 3000,
        body: JSON.stringify({
          organizationId: params.organizationId,
          branchId: params.branchId,
          name: params.name.trim(),
          deviceLabel: params.deviceLabel?.trim() || undefined,
          defaultLocationId: params.defaultLocationId || undefined,
          defaultLocationName: params.defaultLocationName?.trim() || undefined,
        }),
      });
      return body.terminal.terminalId;
    } catch (err) {
      if (!isBackendFallbackError(err)) {
        throw err;
      }
      markBackendIamUnavailable();
    }
  }

  // Fallback on preview environments without IAM or HTML proxy responses
  const terminalId = makeId('term');
  const terminalCode = `POS-${String(params.existingCount + 1).padStart(2, '0')}`;
  const path = `terminals/${terminalId}`;
  try {
    await setDoc(
      doc(db, 'terminals', terminalId),
      cleanOptional({
        terminalId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        terminalCode,
        name: params.name.trim(),
        deviceLabel: params.deviceLabel?.trim(),
        defaultLocationId: params.defaultLocationId || undefined,
        defaultLocationName: params.defaultLocationName?.trim() || undefined,
        status: 'active',
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'terminal.create',
      resourceType: 'terminal',
      resourceId: terminalId,
      details: `Registered POS terminal ${terminalCode} (${params.name})`,
    });
    return terminalId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePosTerminalStatus(params: {
  terminalId: string;
  organizationId: string;
  status: 'active' | 'suspended';
  name?: string;
  deviceLabel?: string;
  defaultLocationId?: string;
  defaultLocationName?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');

  if (!isBackendIamUnavailable()) {
    try {
      await apiRequest(`/api/terminals/${params.terminalId}`, {
        method: 'POST',
        timeoutMs: 3000,
        body: JSON.stringify({
          organizationId: params.organizationId,
          status: params.status,
          ...(params.name ? { name: params.name } : {}),
          ...(params.deviceLabel !== undefined ? { deviceLabel: params.deviceLabel } : {}),
          ...(params.defaultLocationId !== undefined
            ? { defaultLocationId: params.defaultLocationId }
            : {}),
          ...(params.defaultLocationName !== undefined
            ? { defaultLocationName: params.defaultLocationName }
            : {}),
        }),
      });
      return;
    } catch (err) {
      if (!isBackendFallbackError(err)) {
        throw err;
      }
      markBackendIamUnavailable();
    }
  }

  const path = `terminals/${params.terminalId}`;
  const trimmedName = params.name?.trim();
  const payload: Record<string, unknown> = {
    status: params.status,
    updatedAt: serverTimestamp(),
  };
  if (trimmedName) {
    payload.name = trimmedName.slice(0, 120);
  }
  if ('deviceLabel' in params && params.deviceLabel !== undefined) {
    payload.deviceLabel = params.deviceLabel.trim().slice(0, 120) || deleteField();
  }
  if ('defaultLocationId' in params && params.defaultLocationId !== undefined) {
    payload.defaultLocationId = params.defaultLocationId.trim() || deleteField();
  }
  if ('defaultLocationName' in params && params.defaultLocationName !== undefined) {
    payload.defaultLocationName = params.defaultLocationName.trim().slice(0, 160) || deleteField();
  }
  try {
    await updateDoc(doc(db, 'terminals', params.terminalId), cleanOptional(payload));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncTenantUsageSnapshot(usage: UsageTracking): Promise<void> {
  if (!usage.tenantId) return;
  try {
    await setDoc(
      doc(db, 'usageTracking', usage.tenantId),
      {
        tenantId: usage.tenantId,
        branchCount: Math.max(0, usage.branchCount),
        terminalCount: Math.max(0, usage.terminalCount),
        staffCount: Math.max(0, usage.staffCount),
        productCount: Math.max(0, usage.productCount),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // Non-fatal background counter sync
  }
}

const DEPLOYMENT_MODE_CACHE_KEY = 'skymaxpos_deploy_mode_v1';
const DEPLOYMENT_MODE_TTL_MS = 10 * 60 * 1000;
let inFlightDeploymentMode: Promise<{
  deploymentMode: 'shared' | 'dedicated';
  dedicatedTenantId: string | null;
  paystackConfigured: boolean;
}> | null = null;

export async function fetchDeploymentMode(): Promise<{
  deploymentMode: 'shared' | 'dedicated';
  dedicatedTenantId: string | null;
  paystackConfigured: boolean;
}> {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(DEPLOYMENT_MODE_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          expiresAt: number;
          data: {
            deploymentMode: 'shared' | 'dedicated';
            dedicatedTenantId: string | null;
            paystackConfigured: boolean;
          };
        };
        if (parsed.expiresAt > Date.now() && parsed.data) {
          return parsed.data;
        }
      }
    } catch {
      // Ignore cache read failures
    }
  }

  if (inFlightDeploymentMode) return inFlightDeploymentMode;

  inFlightDeploymentMode = (async () => {
    try {
      const data = await apiRequest<{
        deploymentMode: 'shared' | 'dedicated';
        dedicatedTenantId: string | null;
        paystackConfigured: boolean;
      }>('/api/system/deployment-mode', { timeoutMs: 2500 });
      if (typeof window !== 'undefined') {
        try {
          window.sessionStorage.setItem(
            DEPLOYMENT_MODE_CACHE_KEY,
            JSON.stringify({ expiresAt: Date.now() + DEPLOYMENT_MODE_TTL_MS, data })
          );
        } catch {
          // Ignore cache write failures
        }
      }
      return data;
    } catch {
      return {
        deploymentMode: 'shared' as const,
        dedicatedTenantId: null,
        paystackConfigured: false,
      };
    } finally {
      inFlightDeploymentMode = null;
    }
  })();

  return inFlightDeploymentMode;
}
