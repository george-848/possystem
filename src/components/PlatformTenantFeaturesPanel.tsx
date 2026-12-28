import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Lock,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { useToast } from '../contexts/ToastContext';
import {
  FEATURE_CATALOG,
  getPlanById,
  resolveSubscriptionLifecycle,
} from '../lib/entitlements';
import { formatDateTime } from '../lib/money';
import {
  adminAssignTenantSubscription,
  adminGrantOverride,
  adminRevokeOverride,
  type PlatformOverviewPayload,
} from '../services/platformAdminService';
import type {
  FeatureKey,
  FeatureOverride,
  PlanId,
  PlanLimits,
  Tenant,
} from '../types/pos';

type FeatureFilterMode = 'all' | 'enabled' | 'customized' | 'locked';

const FEATURE_GROUPS: Array<{ id: string; title: string; keys: FeatureKey[] }> = [
  {
    id: 'core',
    title: 'Core Retail, Purchasing & Expenses',
    keys: ['basic_pos', 'basic_reports', 'purchasing'],
  },
  {
    id: 'growth',
    title: 'Multi-Branch, Transfers & Growth',
    keys: [
      'multi_branch',
      'stock_transfers',
      'advanced_inventory',
      'loyalty_credit',
      'advanced_analytics',
      'advanced_permissions',
      'audit_logs',
    ],
  },
  {
    id: 'business',
    title: 'Wholesale & Business Operations',
    keys: [
      'multi_business',
      'warehouse_management',
      'wholesale_pricing',
      'custom_branding',
      'custom_reports',
    ],
  },
  {
    id: 'enterprise',
    title: 'Enterprise Suite',
    keys: [
      'accounting_hr_assets',
      'online_storefront',
      'custom_integrations',
      'priority_support',
    ],
  },
  {
    id: 'specialized',
    title: 'Specialized Modules & Add-Ons',
    keys: ['bom_manufacturing', 'crm_manufacturing', 'advanced_security'],
  },
];

function isPermanentExpiry(expiresAt: string | undefined): boolean {
  if (!expiresAt) return false;
  const year = new Date(expiresAt).getUTCFullYear();
  return Number.isFinite(year) && year >= 2090;
}

function isOverrideActive(ov: FeatureOverride, nowMs = Date.now()): boolean {
  if (ov.status !== 'active') return false;
  const exp = Date.parse(ov.expiresAt);
  return !Number.isFinite(exp) || exp > nowMs;
}

function formatLimitInput(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

function parseNullableLimit(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number.parseInt(trimmed, 10);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

const PLAN_LABELS: Record<PlanId, string> = {
  starter: 'Starter',
  professional: 'Professional',
  business: 'Business',
  enterprise: 'Enterprise',
  tailored: 'Tailored',
};

export default function PlatformTenantFeaturesPanel({
  overview,
  selectedTenantId,
  onSelectTenant,
  onReload,
}: {
  overview: PlatformOverviewPayload;
  selectedTenantId: string;
  onSelectTenant: (tenantId: string) => void;
  onReload: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [tenantSearch, setTenantSearch] = useState('');
  const [featureSearch, setFeatureSearch] = useState('');
  const [filterMode, setFilterMode] = useState<FeatureFilterMode>('all');
  const [durationPreset, setDurationPreset] = useState<'permanent' | '14' | '30' | '90' | 'custom'>(
    'permanent'
  );
  const [customDays, setCustomDays] = useState('30');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [draftFeatures, setDraftFeatures] = useState<Record<string, boolean>>({});
  const [quotaDraft, setQuotaDraft] = useState({
    maxBranches: '',
    maxTerminals: '',
    maxStaff: '',
    maxProducts: '',
  });
  const [quotaDirty, setQuotaDirty] = useState(false);

  const tenants = useMemo(() => overview.tenants || [], [overview.tenants]);
  const subById = useMemo(
    () => new Map((overview.subscriptions || []).map((s) => [s.subscriptionId, s])),
    [overview.subscriptions]
  );
  const activeOverridesByTenant = useMemo(() => {
    const map = new Map<string, FeatureOverride[]>();
    const nowMs = Date.now();
    for (const ov of overview.overrides || []) {
      if (!isOverrideActive(ov, nowMs) || !ov.featureKey) continue;
      const list = map.get(ov.tenantId) || [];
      list.push(ov);
      map.set(ov.tenantId, list);
    }
    return map;
  }, [overview.overrides]);

  const selectedTenant: Tenant | null = useMemo(
    () => tenants.find((t) => t.tenantId === selectedTenantId) || tenants[0] || null,
    [tenants, selectedTenantId]
  );

  const selectedSub = selectedTenant ? subById.get(selectedTenant.subscriptionId) || null : null;
  const selectedPlan = useMemo(
    () =>
      selectedTenant
        ? getPlanById(selectedSub?.planId || selectedTenant.currentPlanId, overview.plans)
        : null,
    [selectedTenant, selectedSub, overview.plans]
  );
  const selectedLifecycle = useMemo(
    () => (selectedPlan ? resolveSubscriptionLifecycle(selectedSub, selectedPlan) : null),
    [selectedSub, selectedPlan]
  );

  const tenantActiveOverrides = useMemo(
    () => (selectedTenant ? activeOverridesByTenant.get(selectedTenant.tenantId) || [] : []),
    [selectedTenant, activeOverridesByTenant]
  );

  const overrideByFeature = useMemo(() => {
    const map = new Map<FeatureKey, FeatureOverride>();
    for (const ov of tenantActiveOverrides) {
      if (ov.featureKey) {
        map.set(ov.featureKey, ov);
      }
    }
    return map;
  }, [tenantActiveOverrides]);

  const currentEffectiveFeatures = useMemo(() => {
    const result: Record<string, boolean> = {};
    if (!selectedPlan) return result;
    for (const feat of FEATURE_CATALOG) {
      const ov = overrideByFeature.get(feat.key);
      if (ov && typeof ov.enabled === 'boolean') {
        result[feat.key] = ov.enabled;
      } else {
        result[feat.key] = Boolean(selectedPlan.features?.[feat.key]);
      }
    }
    return result;
  }, [selectedPlan, overrideByFeature]);

  useEffect(() => {
    setDraftFeatures({ ...currentEffectiveFeatures });
    setQuotaDraft({
      maxBranches: formatLimitInput(selectedSub?.customLimits?.maxBranches),
      maxTerminals: formatLimitInput(selectedSub?.customLimits?.maxTerminals),
      maxStaff: formatLimitInput(selectedSub?.customLimits?.maxStaff),
      maxProducts: formatLimitInput(selectedSub?.customLimits?.maxProducts),
    });
    setQuotaDirty(false);
    setReason('');
  }, [selectedTenant?.tenantId, selectedSub?.subscriptionId, currentEffectiveFeatures]);

  const pendingFeatureChanges = useMemo(() => {
    const changes: Array<{ key: FeatureKey; nextEnabled: boolean; planDefault: boolean }> = [];
    if (!selectedPlan) return changes;
    for (const feat of FEATURE_CATALOG) {
      const currentVal = Boolean(currentEffectiveFeatures[feat.key]);
      const nextVal = Boolean(draftFeatures[feat.key]);
      if (currentVal !== nextVal) {
        changes.push({
          key: feat.key,
          nextEnabled: nextVal,
          planDefault: Boolean(selectedPlan.features?.[feat.key]),
        });
      }
    }
    return changes;
  }, [selectedPlan, currentEffectiveFeatures, draftFeatures]);

  const filteredTenants = useMemo(() => {
    const q = tenantSearch.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter(
      (t) =>
        t.businessName.toLowerCase().includes(q) ||
        t.ownerEmail.toLowerCase().includes(q) ||
        t.tenantId.toLowerCase().includes(q)
    );
  }, [tenants, tenantSearch]);

  const featureDefByKey = useMemo(
    () => new Map(FEATURE_CATALOG.map((f) => [f.key, f])),
    []
  );

  const summaryCounts = useMemo(() => {
    if (!selectedPlan) return { planCount: 0, customOn: 0, customOff: 0, totalEnabled: 0 };
    let planCount = 0;
    let customOn = 0;
    let customOff = 0;
    let totalEnabled = 0;
    for (const feat of FEATURE_CATALOG) {
      const baseOn = Boolean(selectedPlan.features?.[feat.key]);
      const draftOn = Boolean(draftFeatures[feat.key]);
      if (baseOn) planCount += 1;
      if (draftOn) totalEnabled += 1;
      if (draftOn && !baseOn) customOn += 1;
      if (!draftOn && baseOn) customOff += 1;
    }
    return { planCount, customOn, customOff, totalEnabled };
  }, [selectedPlan, draftFeatures]);

  const handleSave = async () => {
    if (!selectedTenant || !selectedPlan) return;
    if (pendingFeatureChanges.length === 0 && !quotaDirty) return;

    const isPermanent = durationPreset === 'permanent';
    const parsedDays =
      durationPreset === 'custom'
        ? Math.max(1, Number.parseInt(customDays || '30', 10) || 30)
        : durationPreset === 'permanent'
          ? 36500
          : Number.parseInt(durationPreset, 10);
    const auditReason = reason.trim() || 'Custom tenant module configuration';

    setSaving(true);
    try {
      for (const change of pendingFeatureChanges) {
        const existingOverrides = tenantActiveOverrides.filter(
          (ov) => ov.featureKey === change.key
        );
        for (const oldOv of existingOverrides) {
          await adminRevokeOverride(oldOv.overrideId);
        }
        if (change.nextEnabled !== change.planDefault) {
          await adminGrantOverride({
            tenantId: selectedTenant.tenantId,
            featureKey: change.key,
            enabled: change.nextEnabled,
            reason: auditReason,
            durationDays: parsedDays,
            permanent: isPermanent,
          });
        }
      }

      if (quotaDirty && selectedSub) {
        const customLimits: Partial<PlanLimits> = {};
        if (quotaDraft.maxBranches.trim() !== '') {
          customLimits.maxBranches = parseNullableLimit(quotaDraft.maxBranches);
        }
        if (quotaDraft.maxTerminals.trim() !== '') {
          customLimits.maxTerminals = parseNullableLimit(quotaDraft.maxTerminals);
        }
        if (quotaDraft.maxStaff.trim() !== '') {
          customLimits.maxStaff = parseNullableLimit(quotaDraft.maxStaff);
        }
        if (quotaDraft.maxProducts.trim() !== '') {
          customLimits.maxProducts = parseNullableLimit(quotaDraft.maxProducts);
        }
        const periodDays = Math.max(
          1,
          Math.ceil(
            (Date.parse(selectedSub.currentPeriodEnd) - Date.now()) / 86_400_000
          ) || (selectedSub.billingCycle === 'annual' ? 365 : 30)
        );
        await adminAssignTenantSubscription({
          tenantId: selectedTenant.tenantId,
          subscriptionId: selectedTenant.subscriptionId,
          planId: selectedSub.planId,
          billingCycle: selectedSub.billingCycle,
          status: selectedSub.status,
          periodDays,
          customLimits: Object.keys(customLimits).length > 0 ? customLimits : undefined,
        });
      }

      notify(
        'success',
        'Tenant Features Saved',
        `Updated modules for ${selectedTenant.businessName}${
          pendingFeatureChanges.length > 0
            ? ` (${pendingFeatureChanges.length} feature change${pendingFeatureChanges.length === 1 ? '' : 's'})`
            : ''
        }.`
      );
      setReason('');
      setQuotaDirty(false);
      await onReload();
    } catch (err) {
      notify(
        'error',
        'Save Failed',
        err instanceof Error ? err.message : 'Unable to save tenant feature customizations.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleResetToPlanDefaults = async () => {
    if (!selectedTenant || tenantActiveOverrides.length === 0) return;
    setResetting(true);
    try {
      for (const ov of tenantActiveOverrides) {
        await adminRevokeOverride(ov.overrideId);
      }
      notify(
        'success',
        'Reset to Plan Defaults',
        `Removed ${tenantActiveOverrides.length} custom feature override${tenantActiveOverrides.length === 1 ? '' : 's'} for ${selectedTenant.businessName}.`
      );
      await onReload();
    } catch (err) {
      notify(
        'error',
        'Reset Failed',
        err instanceof Error ? err.message : 'Unable to reset tenant overrides.'
      );
    } finally {
      setResetting(false);
    }
  };

  if (tenants.length === 0) {
    return (
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
        No registered tenants available to customize.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left: Tenant Picker */}
      <div className="lg:col-span-4 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3 h-fit">
        <div>
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
            Select Organization / Tenant
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Customize individual modules for one business without changing its plan.
          </p>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={tenantSearch}
            onChange={(e) => setTenantSearch(e.target.value)}
            placeholder="Search tenant name or email..."
            className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
          />
        </div>

        <div className="space-y-1.5 max-h-[560px] overflow-y-auto pr-0.5">
          {filteredTenants.map((tenant) => {
            const sub = subById.get(tenant.subscriptionId) || null;
            const plan = getPlanById(sub?.planId || tenant.currentPlanId, overview.plans);
            const customCount = (activeOverridesByTenant.get(tenant.tenantId) || []).length;
            const isSelected = selectedTenant?.tenantId === tenant.tenantId;
            return (
              <button
                key={tenant.tenantId}
                type="button"
                onClick={() => onSelectTenant(tenant.tenantId)}
                className={`w-full text-left p-3 rounded-xl border transition-all ${
 isSelected
 ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-sm'
 : 'bg-[#F8FAFC]/80 dark:bg-[#0B1320]/60 border-[#E2E8F0] dark:border-slate-800 hover:border-[#2563EB]/60 text-[#0F172A] dark:text-slate-100'
 }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold truncate">{tenant.businessName}</span>
                  {customCount > 0 && (
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md shrink-0 ${
                        isSelected
                          ? 'bg-white/20 text-white'
                          : 'bg-teal-100 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                      }`}
                    >
                      {customCount} custom
                    </span>
                  )}
                </div>
                <div
                  className={`text-[11px] truncate mt-0.5 ${
                    isSelected ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {tenant.ownerEmail || tenant.tenantId}
                </div>
                <div
                  className={`text-[10px] font-mono mt-1 ${
                    isSelected ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {plan.name} · {sub?.status || tenant.status}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Module & Feature Matrix */}
      {selectedTenant && selectedPlan && (
        <div className="lg:col-span-8 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] dark:border-slate-800 pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                  {selectedTenant.businessName}
                </h2>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300 border border-blue-200 dark:border-blue-900">
                  Base Plan: {selectedPlan.name}
                </span>
                {selectedLifecycle && (
                  <span className="text-[11px] capitalize font-medium text-slate-600 dark:text-slate-400">
                    ({selectedLifecycle.effectiveStatus.replace('_', ' ')})
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                {summaryCounts.totalEnabled} active modules ({summaryCounts.planCount} from {selectedPlan.name}
                {summaryCounts.customOn > 0 ? ` · +${summaryCounts.customOn} enabled` : ''}
                {summaryCounts.customOff > 0 ? ` · -${summaryCounts.customOff} disabled` : ''})
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {tenantActiveOverrides.length > 0 && (
                <button
                  type="button"
                  disabled={resetting || saving}
                  onClick={() => void handleResetToPlanDefaults()}
                  className="rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
                >
                  {resetting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  Reset to Plan Defaults
                </button>
              )}
              <button
                type="button"
                disabled={saving || (pendingFeatureChanges.length === 0 && !quotaDirty)}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                Save Changes
                {pendingFeatureChanges.length > 0 && ` (${pendingFeatureChanges.length})`}
              </button>
            </div>
          </div>

          {/* Access Duration + Audit Note */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320]/70 border border-[#E2E8F0] dark:border-slate-800">
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Override Duration
              </label>
              <select
                value={durationPreset}
                onChange={(e) =>
                  setDurationPreset(
                    e.target.value as 'permanent' | '14' | '30' | '90' | 'custom'
                  )
                }
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="permanent">Permanent (No Expiry)</option>
                <option value="14">14 Days</option>
                <option value="30">30 Days</option>
                <option value="90">90 Days</option>
                <option value="custom">Custom Days</option>
              </select>
            </div>
            {durationPreset === 'custom' && (
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Days
                </label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={customDays}
                  onChange={(e) => setCustomDays(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            )}
            <div className={durationPreset === 'custom' ? 'sm:col-span-6' : 'sm:col-span-8'}>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Reason / Audit Note (Optional)
              </label>
              <input
                type="text"
                maxLength={250}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Custom BOM access enabled for Starter tenant"
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          {/* Search & Filter */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={featureSearch}
                onChange={(e) => setFeatureSearch(e.target.value)}
                placeholder="Filter modules (e.g. BOM, purchasing, wholesale)..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'enabled', label: 'Enabled' },
                  { id: 'customized', label: 'Customized' },
                  { id: 'locked', label: 'Locked' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilterMode(item.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
 filterMode === item.id
 ? 'bg-[#2563EB] text-white'
 : 'bg-[#F8FAFC] dark:bg-[#0B1320] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
 }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Grouped Feature Toggles */}
          <div className="space-y-4">
            {FEATURE_GROUPS.map((group) => {
              const q = featureSearch.trim().toLowerCase();
              const visibleDefs = group.keys
                .map((k) => featureDefByKey.get(k))
                .filter((f): f is NonNullable<typeof f> => Boolean(f))
                .filter((feat) => {
                  const baseOn = Boolean(selectedPlan.features?.[feat.key]);
                  const draftOn = Boolean(draftFeatures[feat.key]);
                  const isCustom = draftOn !== baseOn || overrideByFeature.has(feat.key);
                  if (filterMode === 'enabled' && !draftOn) return false;
                  if (filterMode === 'customized' && !isCustom) return false;
                  if (filterMode === 'locked' && draftOn) return false;
                  if (q) {
                    const hay = `${feat.label} ${feat.description} ${feat.key}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                  }
                  return true;
                });

              if (visibleDefs.length === 0) return null;

              return (
                <div key={group.id} className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {group.title}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {visibleDefs.map((feat) => {
                      const baseOn = Boolean(selectedPlan.features?.[feat.key]);
                      const draftOn = Boolean(draftFeatures[feat.key]);
                      const activeOv = overrideByFeature.get(feat.key);
                      const isPending = draftOn !== Boolean(currentEffectiveFeatures[feat.key]);
                      const isCustomOn = draftOn && !baseOn;
                      const isCustomOff = !draftOn && baseOn;

                      return (
                        <label
                          key={feat.key}
                          className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
 isPending
 ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-[#2563EB]/40'
 : isCustomOn
 ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20'
 : isCustomOff
 ? 'border-rose-300 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/20'
 : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC]/60 dark:bg-[#0B1320]/50 hover:border-slate-300 dark:hover:border-slate-700'
 }`}
                        >
                          <input
                            type="checkbox"
                            checked={draftOn}
                            onChange={(e) =>
                              setDraftFeatures((prev) => ({
                                ...prev,
                                [feat.key]: e.target.checked,
                              }))
                            }
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB] shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="text-xs font-bold text-[#0F172A] dark:text-slate-100 leading-tight">
                                {feat.label}
                              </span>
                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                                {PLAN_LABELS[feat.minimumPlan]}+
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                              {feat.description}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] font-semibold">
                              {isCustomOn ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Custom ON
                                  {activeOv && !isPending
                                    ? isPermanentExpiry(activeOv.expiresAt)
                                      ? ' · Permanent'
                                      : ` · until ${formatDateTime(activeOv.expiresAt)}`
                                    : isPending
                                      ? ' · Unsaved'
                                      : ''}
                                </span>
                              ) : isCustomOff ? (
                                <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400">
                                  <Lock className="w-3 h-3" />
                                  Custom OFF
                                  {isPending ? ' · Unsaved' : activeOv && isPermanentExpiry(activeOv.expiresAt) ? ' · Permanent' : ''}
                                </span>
                              ) : draftOn ? (
                                <span className="text-slate-500 dark:text-slate-400">
                                  Included in {selectedPlan.name}
                                </span>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">
                                  Locked on {selectedPlan.name}
                                </span>
                              )}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Optional Tenant Quota Overrides */}
          {selectedSub && (
            <div className="pt-3 border-t border-[#E2E8F0] dark:border-slate-800 space-y-2">
              <h3 className="text-xs font-bold text-[#0F172A] dark:text-slate-200">
                Custom Tenant Quota Overrides (Optional — blank uses {selectedPlan.name} default)
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {(
                  [
                    { key: 'maxBranches', label: 'Max Branches' },
                    { key: 'maxTerminals', label: 'Max Terminals' },
                    { key: 'maxStaff', label: 'Max Staff' },
                    { key: 'maxProducts', label: 'Max Products' },
                  ] as const
                ).map((field) => (
                  <div key={field.key}>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      {field.label}
                    </label>
                    <input
                      type="number"
                      min={1}
                      placeholder="Plan default"
                      value={quotaDraft[field.key]}
                      onChange={(e) => {
                        setQuotaDraft((prev) => ({ ...prev, [field.key]: e.target.value }));
                        setQuotaDirty(true);
                      }}
                      className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 rounded-xl font-mono focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
