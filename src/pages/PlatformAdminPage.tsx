import React, { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  Crown,
  Database,
  History,
  KeyRound,
  LifeBuoy,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sliders,
  SlidersHorizontal,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { OfflineConnectivityBadge } from '../components/OfflineStatusIndicator';
import { KpiCard, PageHeader } from '../components/ui/EnterprisePrimitives';
import { PageSkeleton } from '../components/PageSkeleton';
import { TabPanelFallback } from '../components/TabPanelFallback';

const PlatformMaintenancePanel = lazy(() => import('../components/PlatformMaintenancePanel'));
const PlatformTenantFeaturesPanel = lazy(() => import('../components/PlatformTenantFeaturesPanel'));
const PlatformPlansTab = lazy(() =>
  import('../components/platform-admin/PlatformPlansTab').then((m) => ({
    default: m.PlatformPlansTab,
  }))
);
const PlatformOverridesTab = lazy(() =>
  import('../components/platform-admin/PlatformOverridesTab').then((m) => ({
    default: m.PlatformOverridesTab,
  }))
);
const PlatformCreateTenantModal = lazy(() =>
  import('../components/platform-admin/PlatformCreateTenantModal').then((m) => ({
    default: m.PlatformCreateTenantModal,
  }))
);
const PlatformManageSubscriptionModal = lazy(() =>
  import('../components/platform-admin/PlatformManageSubscriptionModal').then((m) => ({
    default: m.PlatformManageSubscriptionModal,
  }))
);
import { useAuth } from '../contexts/AuthContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { useOfflineQueueState } from '../hooks/useOfflineQueueState';
import { replayOfflineSalesQueue } from '../services/offlineSyncService';
import {
  getPlanById,
  resolveSubscriptionLifecycle,
} from '../lib/entitlements';
import {
  formatDateTime,
  formatMoney,
  fromMinorUnits,
  toMinorUnits,
} from '../lib/money';
import {
  adminAssignTenantSubscription,
  adminCreateTenant,
  adminGrantOverride,
  adminRevokeOverride,
  adminRunRenewalSweep,
  adminSavePlanConfig,
  adminToggleTenantStatus,
  adminUpdateSupportTicket,
  fetchPlatformOverview,
  type PlatformOverviewPayload,
} from '../services/platformAdminService';
import type {
  BillingCycle,
  FeatureKey,
  PlanLimits,
  SubscriptionPlan,
  SubscriptionStatus,
  SupportTicket,
  Tenant,
} from '../types/pos';

type AdminTab =
  | 'tenants'
  | 'plans'
  | 'tenant_features'
  | 'overrides'
  | 'payments'
  | 'tickets'
  | 'audit'
  | 'maintenance';

function formatLimitInput(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

function parseNullableLimit(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number.parseInt(trimmed, 10);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export default function PlatformAdminPage() {
  const {
    firebaseUser,
    organization,
    systemSettings,
  } = useAuth();
  const { isPlatformAdmin } = useEntitlements();
  const { notify } = useToast();
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);
  const {
    isOnline,
    queuedSales,
    offlineTerminalCount,
    localQueuedCount,
    queuedCount: queuedOfflineCount,
    failedCount: failedOfflineCount,
  } = useOfflineQueueState(isPlatformAdmin ? undefined : organization?.organizationId, {
    includeAllOrgs: isPlatformAdmin,
    includeRemoteTerminals: isPlatformAdmin,
  });

  const [tab, setTab] = useState<AdminTab>('tenants');
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<PlatformOverviewPayload | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [runningSweep, setRunningSweep] = useState(false);
  const [maintenanceTenantId, setMaintenanceTenantId] = useState('');
  const [featuresTenantId, setFeaturesTenantId] = useState('');
  const [maintenanceFocus, setMaintenanceFocus] = useState<
    'edit' | 'danger' | 'database' | null
  >(null);

  // Register Tenant Modal
  const [showCreateTenant, setShowCreateTenant] = useState(false);
  const [creatingTenant, setCreatingTenant] = useState(false);
  const [newTenantForm, setNewTenantForm] = useState({
    businessName: '',
    ownerEmail: '',
    ownerName: '',
    contactPhone: '',
    planId: 'professional',
    billingCycle: 'monthly' as BillingCycle,
    status: 'trial' as 'trial' | 'active',
    deploymentMode: 'shared' as 'shared' | 'dedicated',
  });

  // Assign / Manage Subscription Modal
  const [manageTenant, setManageTenant] = useState<Tenant | null>(null);
  const [assignForm, setAssignForm] = useState({
    planId: 'starter',
    billingCycle: 'monthly' as BillingCycle,
    status: 'active' as SubscriptionStatus,
    periodDays: '30',
    maxBranches: '',
    maxTerminals: '',
    maxStaff: '',
    maxProducts: '',
  });
  const [savingAssignment, setSavingAssignment] = useState(false);

  // Plan Editor state
  const [editingPlanId, setEditingPlanId] = useState<string>('starter');
  const editingPlanIdRef = React.useRef(editingPlanId);
  editingPlanIdRef.current = editingPlanId;
  const [planDraft, setPlanDraft] = useState<SubscriptionPlan | null>(null);
  const [monthlyPriceInput, setMonthlyPriceInput] = useState<string>('0');
  const [annualPriceInput, setAnnualPriceInput] = useState<string>('0');
  const [savingPlan, setSavingPlan] = useState(false);

  // Feature Override form
  const [overrideForm, setOverrideForm] = useState({
    tenantId: '',
    featureKey: 'advanced_analytics' as FeatureKey,
    enabled: true,
    durationDays: '14',
    reason: '',
    maxBranches: '',
    maxTerminals: '',
    maxStaff: '',
    maxProducts: '',
  });
  const [grantingOverride, setGrantingOverride] = useState(false);

  // Support ticket edit buffer
  const [ticketDrafts, setTicketDrafts] = useState<
    Record<string, { status: SupportTicket['status']; priority: SupportTicket['priority']; adminNotes: string }>
  >({});
  const [savingTicketId, setSavingTicketId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    if (!isPlatformAdmin) return;
    setLoading(true);
    try {
      const data = await fetchPlatformOverview();
      const safePlans = Array.isArray(data?.plans) ? data.plans : [];
      const safeTenants = Array.isArray(data?.tenants) ? data.tenants : [];
      const safeTickets = Array.isArray(data?.tickets) ? data.tickets : [];
      setOverview(data);
      const selectedPlan =
        safePlans.find((p) => p.planId === editingPlanIdRef.current) || safePlans[0] || null;
      if (selectedPlan) {
        setPlanDraft(structuredClone(selectedPlan));
        setMonthlyPriceInput(String(fromMinorUnits(selectedPlan.monthlyPriceMinor)));
        setAnnualPriceInput(String(fromMinorUnits(selectedPlan.annualPriceMinor)));
        setEditingPlanId(selectedPlan.planId);
      }
      if (safeTenants.length > 0) {
        setOverrideForm((prev) =>
          prev.tenantId ? prev : { ...prev, tenantId: safeTenants[0].tenantId }
        );
        setMaintenanceTenantId((prev) =>
          prev && safeTenants.some((t) => t.tenantId === prev)
            ? prev
            : safeTenants[0].tenantId
        );
        setFeaturesTenantId((prev) =>
          prev && safeTenants.some((t) => t.tenantId === prev)
            ? prev
            : safeTenants[0].tenantId
        );
      } else {
        setMaintenanceTenantId('');
        setFeaturesTenantId('');
      }
      const draftMap: Record<
        string,
        { status: SupportTicket['status']; priority: SupportTicket['priority']; adminNotes: string }
      > = {};
      for (const tk of safeTickets) {
        draftMap[tk.ticketId] = {
          status: tk.status,
          priority: tk.priority,
          adminNotes: tk.adminNotes || '',
        };
      }
      setTicketDrafts(draftMap);
    } catch (err) {
      notify(
        'error',
        'Platform Admin Error',
        err instanceof Error ? err.message : 'Could not load platform overview.'
      );
    } finally {
      setLoading(false);
    }
  }, [isPlatformAdmin, notify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const subById = useMemo(
    () => new Map((overview?.subscriptions || []).map((s) => [s.subscriptionId, s])),
    [overview?.subscriptions]
  );

  const usageByTenantId = useMemo(
    () => new Map((overview?.usages || []).map((u) => [u.tenantId, u])),
    [overview?.usages]
  );

  const deferredSearchTerm = useDeferredValue(searchTerm);

  const filteredTenants = useMemo(() => {
    const list = overview?.tenants || [];
    const q = deferredSearchTerm.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) =>
        t.businessName.toLowerCase().includes(q) ||
        t.ownerEmail.toLowerCase().includes(q) ||
        t.tenantId.toLowerCase().includes(q)
    );
  }, [overview?.tenants, deferredSearchTerm]);

  if (!isPlatformAdmin) {
    return (
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 max-w-lg mx-auto mt-10 text-center">
        <span className="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto mb-3">
          <ShieldAlert className="w-6 h-6" />
        </span>
        <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
          Platform Super Admin Access Required
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5">
          Account <span className="font-mono text-xs">{firebaseUser?.email}</span> is not authorized
          as a platform administrator.
        </p>
      </div>
    );
  }

  const handleRunRenewalSweep = async () => {
    setRunningSweep(true);
    try {
      const res = await adminRunRenewalSweep();
      notify(
        'success',
        'Renewal Sweep Complete',
        `Processed ${res.processed} subscriptions (${res.transitioned} transitioned, ${res.remindersSent} renewal reminders logged).`
      );
      await loadOverview();
    } catch (err) {
      notify('error', 'Sweep Failed', err instanceof Error ? err.message : 'Unable to run sweep.');
    } finally {
      setRunningSweep(false);
    }
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTenantForm.businessName.trim() || !newTenantForm.ownerEmail.trim()) {
      notify('error', 'Missing Details', 'Business name and owner email are required.');
      return;
    }
    setCreatingTenant(true);
    try {
      await adminCreateTenant({
        businessName: newTenantForm.businessName.trim(),
        ownerEmail: newTenantForm.ownerEmail.trim().toLowerCase(),
        ownerName: newTenantForm.ownerName.trim() || undefined,
        contactPhone: newTenantForm.contactPhone.trim() || undefined,
        planId: newTenantForm.planId,
        billingCycle: newTenantForm.billingCycle,
        status: newTenantForm.status,
        deploymentMode: newTenantForm.deploymentMode,
      });
      notify('success', 'Tenant Registered', `${newTenantForm.businessName} provisioned.`);
      setShowCreateTenant(false);
      setNewTenantForm({
        businessName: '',
        ownerEmail: '',
        ownerName: '',
        contactPhone: '',
        planId: 'professional',
        billingCycle: 'monthly',
        status: 'trial',
        deploymentMode: 'shared',
      });
      await loadOverview();
    } catch (err) {
      notify(
        'error',
        'Registration Failed',
        err instanceof Error ? err.message : 'Could not provision tenant.'
      );
    } finally {
      setCreatingTenant(false);
    }
  };

  const handleToggleStatus = async (tenant: Tenant) => {
    const nextStatus = tenant.status === 'suspended' ? 'active' : 'suspended';
    try {
      await adminToggleTenantStatus({
        tenantId: tenant.tenantId,
        status: nextStatus,
        reason: nextStatus === 'suspended' ? 'Suspended via Platform Admin console' : undefined,
      });
      notify(
        'success',
        nextStatus === 'suspended' ? 'Tenant Suspended' : 'Tenant Activated',
        `${tenant.businessName} is now ${nextStatus}.`
      );
      await loadOverview();
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const openManageSub = (tenant: Tenant) => {
    const sub = subById.get(tenant.subscriptionId);
    setManageTenant(tenant);
    setAssignForm({
      planId: sub?.planId || tenant.currentPlanId || 'starter',
      billingCycle: sub?.billingCycle || 'monthly',
      status: sub?.status || 'active',
      periodDays: sub?.billingCycle === 'annual' ? '365' : '30',
      maxBranches: formatLimitInput(sub?.customLimits?.maxBranches),
      maxTerminals: formatLimitInput(sub?.customLimits?.maxTerminals),
      maxStaff: formatLimitInput(sub?.customLimits?.maxStaff),
      maxProducts: formatLimitInput(sub?.customLimits?.maxProducts),
    });
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manageTenant) return;
    setSavingAssignment(true);
    try {
      const customLimits: Partial<PlanLimits> = {};
      if (assignForm.maxBranches.trim() !== '') {
        customLimits.maxBranches = parseNullableLimit(assignForm.maxBranches);
      }
      if (assignForm.maxTerminals.trim() !== '') {
        customLimits.maxTerminals = parseNullableLimit(assignForm.maxTerminals);
      }
      if (assignForm.maxStaff.trim() !== '') {
        customLimits.maxStaff = parseNullableLimit(assignForm.maxStaff);
      }
      if (assignForm.maxProducts.trim() !== '') {
        customLimits.maxProducts = parseNullableLimit(assignForm.maxProducts);
      }

      await adminAssignTenantSubscription({
        tenantId: manageTenant.tenantId,
        subscriptionId: manageTenant.subscriptionId,
        planId: assignForm.planId,
        billingCycle: assignForm.billingCycle,
        status: assignForm.status,
        periodDays: Math.max(1, Number.parseInt(assignForm.periodDays || '30', 10) || 30),
        customLimits: Object.keys(customLimits).length > 0 ? customLimits : undefined,
      });
      notify(
        'success',
        'Subscription Updated',
        `${manageTenant.businessName} assigned to ${assignForm.planId}.`
      );
      setManageTenant(null);
      await loadOverview();
    } catch (err) {
      notify(
        'error',
        'Assignment Failed',
        err instanceof Error ? err.message : 'Unable to update subscription.'
      );
    } finally {
      setSavingAssignment(false);
    }
  };

  const handleSelectPlanForEdit = (plan: SubscriptionPlan) => {
    setEditingPlanId(plan.planId);
    setPlanDraft(structuredClone(plan));
    setMonthlyPriceInput(String(fromMinorUnits(plan.monthlyPriceMinor)));
    setAnnualPriceInput(String(fromMinorUnits(plan.annualPriceMinor)));
  };

  const handleSavePlanConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planDraft) return;
    setSavingPlan(true);
    try {
      const updatedPlan: SubscriptionPlan = {
        ...planDraft,
        monthlyPriceMinor: toMinorUnits(monthlyPriceInput),
        annualPriceMinor: toMinorUnits(annualPriceInput),
      };
      await adminSavePlanConfig(updatedPlan);
      notify('success', 'Plan Configuration Saved', `${updatedPlan.name} limits and pricing updated.`);
      await loadOverview();
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save plan.');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleGrantOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideForm.tenantId || !overrideForm.reason.trim()) {
      notify('error', 'Missing Fields', 'Select a business tenant and enter an audit reason.');
      return;
    }
    setGrantingOverride(true);
    try {
      const limitOverrides: Partial<PlanLimits> = {};
      if (overrideForm.maxBranches.trim() !== '') {
        limitOverrides.maxBranches = parseNullableLimit(overrideForm.maxBranches);
      }
      if (overrideForm.maxTerminals.trim() !== '') {
        limitOverrides.maxTerminals = parseNullableLimit(overrideForm.maxTerminals);
      }
      if (overrideForm.maxStaff.trim() !== '') {
        limitOverrides.maxStaff = parseNullableLimit(overrideForm.maxStaff);
      }
      if (overrideForm.maxProducts.trim() !== '') {
        limitOverrides.maxProducts = parseNullableLimit(overrideForm.maxProducts);
      }

      await adminGrantOverride({
        tenantId: overrideForm.tenantId,
        featureKey: overrideForm.featureKey,
        enabled: overrideForm.enabled,
        limitOverrides: Object.keys(limitOverrides).length > 0 ? limitOverrides : undefined,
        reason: overrideForm.reason.trim(),
        durationDays: Math.max(1, Number.parseInt(overrideForm.durationDays || '14', 10) || 14),
      });
      notify('success', 'Override Granted', 'Temporary feature/quota override is now active.');
      setOverrideForm((prev) => ({
        ...prev,
        reason: '',
        maxBranches: '',
        maxTerminals: '',
        maxStaff: '',
        maxProducts: '',
      }));
      await loadOverview();
    } catch (err) {
      notify('error', 'Override Failed', err instanceof Error ? err.message : 'Grant failed.');
    } finally {
      setGrantingOverride(false);
    }
  };

  const handleRevokeOverride = async (overrideId: string) => {
    try {
      await adminRevokeOverride(overrideId);
      notify('success', 'Override Revoked', 'Temporary access has been terminated.');
      await loadOverview();
    } catch (err) {
      notify('error', 'Revoke Failed', err instanceof Error ? err.message : 'Could not revoke.');
    }
  };

  const handleSaveTicket = async (ticketId: string) => {
    const draft = ticketDrafts[ticketId];
    if (!draft) return;
    setSavingTicketId(ticketId);
    try {
      await adminUpdateSupportTicket({
        ticketId,
        status: draft.status,
        priority: draft.priority,
        adminNotes: draft.adminNotes,
      });
      notify('success', 'Ticket Updated', 'Support ticket response saved.');
      await loadOverview();
    } catch (err) {
      notify('error', 'Ticket Error', err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setSavingTicketId(null);
    }
  };

  const metrics = overview?.metrics;
  const tenantNameMap = new Map(
    (overview?.tenants || []).map((t) => [t.tenantId, t.businessName])
  );

  const handleManualSyncQueue = async () => {
    const orgIds = Array.from(
      new Set([
        ...queuedSales.map((q) => q.organizationId).filter(Boolean),
        ...(organization?.organizationId ? [organization.organizationId] : []),
      ])
    );
    if (orgIds.length === 0 || syncingOfflineQueue) return;
    setSyncingOfflineQueue(true);
    try {
      let totalSynced = 0;
      let totalFailed = 0;
      for (const orgId of orgIds) {
        const res = await replayOfflineSalesQueue({
          organizationId: orgId,
          settingId:
            orgId === organization?.organizationId ? systemSettings?.settingId : undefined,
        });
        totalSynced += res.syncedCount;
        totalFailed += res.failedCount;
      }
      if (totalSynced > 0) {
        notify('success', 'Offline Queue Synced', `${totalSynced} queued checkout(s) synced.`);
      } else if (totalFailed > 0) {
        notify('error', 'Sync Needs Attention', `${totalFailed} checkout(s) failed auto-sync.`);
      }
    } finally {
      setSyncingOfflineQueue(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Admin"
        subtitle="Manage businesses, plans, payments, and support."
        breadcrumb="Platform Admin"
        icon={<Crown className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <OfflineConnectivityBadge
              isOnline={isOnline}
              queuedCount={queuedOfflineCount}
              failedCount={failedOfflineCount}
              offlineTerminalCount={offlineTerminalCount}
              syncing={syncingOfflineQueue}
              onSyncNow={localQueuedCount > 0 ? () => void handleManualSyncQueue() : undefined}
              showWhenOnline
            />
            <button
              type="button"
              onClick={() => void handleRunRenewalSweep()}
              disabled={runningSweep || !isOnline}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-[#0F172A] dark:text-slate-200 disabled:opacity-60 whitespace-nowrap shrink-0 transition-colors"
            >
              {runningSweep ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] dark:text-blue-400" />
              ) : (
                <Activity className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              )}
              Run Renewal Sweep
            </button>
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-[#0F172A] dark:text-slate-200 disabled:opacity-60 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setShowCreateTenant(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Register Tenant
            </button>
          </div>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          title="Registered Tenants"
          value={(metrics?.totalTenants ?? 0).toLocaleString()}
          icon={<Building2 className="w-4 h-4" />}
          iconTone="navy"
          subtitle={`${metrics?.activePaidCount ?? 0} paid · ${metrics?.trialCount ?? 0} trial · ${metrics?.suspendedCount ?? 0} suspended`}
        />
        <KpiCard
          title="Monthly Recurring Revenue"
          value={formatMoney(metrics?.mrrMinor ?? 0, 'GH₵')}
          icon={<CheckCircle2 className="w-4 h-4" />}
          iconTone="success"
          subtitle={`ARR Run-Rate: ${formatMoney(metrics?.arrMinor ?? 0, 'GH₵')}`}
        />
        <KpiCard
          title="Collected Revenue"
          value={formatMoney(metrics?.totalRevenueMinor ?? 0, 'GH₵')}
          icon={<CreditCard className="w-4 h-4" />}
          iconTone="blue"
          subtitle={`${(overview?.payments || []).filter((p) => p.status === 'succeeded').length} settled transactions`}
        />
        <KpiCard
          title="Attention Queue"
          value={((metrics?.graceOrExpiredCount ?? 0) + (metrics?.openTicketsCount ?? 0)).toLocaleString()}
          icon={<AlertTriangle className="w-4 h-4" />}
          iconTone="warning"
          subtitle={`${metrics?.graceOrExpiredCount ?? 0} grace/expired · ${metrics?.openTicketsCount ?? 0} open tickets`}
        />
      </div>

      {/* Navigation Tabs */}
      <div className="border-b border-[#E2E8F0] dark:border-slate-800 flex items-center gap-1 overflow-x-auto">
        {(
          [
            { id: 'tenants', label: 'Businesses & Tenants', icon: Building2 },
            { id: 'plans', label: 'Plans & Features', icon: Sliders },
            { id: 'tenant_features', label: 'Tenant Features', icon: SlidersHorizontal },
            { id: 'overrides', label: 'Feature Overrides', icon: KeyRound },
            { id: 'payments', label: 'Payments & Expiries', icon: CreditCard },
            { id: 'tickets', label: 'Support Tickets', icon: LifeBuoy },
            { id: 'audit', label: 'Platform Audit Logs', icon: History },
            { id: 'maintenance', label: 'Tenant & DB Maintenance', icon: Database },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                if (item.id === 'maintenance') setMaintenanceFocus(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-[#2563EB] dark:border-blue-400 text-[#2563EB] dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white hover:border-[#DCE4F0] dark:hover:border-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading && !overview ? (
        <PageSkeleton
          mode="content"
          variant="table"
          label="Loading platform telemetry..."
        />
      ) : !overview ? (
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 text-center space-y-3">
          <span className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
            <WifiOff className="w-5 h-5" />
          </span>
          <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
            {!isOnline
              ? 'Platform Telemetry Unavailable Offline'
              : 'Unable to Load Platform Overview'}
          </h2>
          <p className="text-xs text-[#64748B] dark:text-slate-400 max-w-md mx-auto">
            {!isOnline
              ? 'Internet connection is offline. Multi-tenant server overview will reload once reconnected, while any offline POS queues remain tracked above.'
              : 'Check your connection and retry loading platform control-plane metrics.'}
          </p>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry Connection
          </button>
        </div>
      ) : null}

      {/* TAB 1: TENANTS */}
      {overview && tab === 'tenants' && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">Registered Retail Tenants</h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Inspect usage quotas, assign plans, or suspend non-compliant accounts.
              </p>
            </div>
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search business name, email, or tenant ID..."
              className="w-full sm:w-72 px-3.5 py-2 text-xs border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <th className="px-4 py-2.5">Business & Owner</th>
                  <th className="px-4 py-2.5">Plan & Cycle</th>
                  <th className="px-4 py-2.5">Status / Expiry</th>
                  <th className="px-4 py-2.5">Usage (Br / Term / Staff / Prod)</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {filteredTenants.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      No matching tenants registered.
                    </td>
                  </tr>
                ) : (
                  filteredTenants.map((tenant) => {
                    const sub = subById.get(tenant.subscriptionId) || null;
                    const plan = getPlanById(sub?.planId || tenant.currentPlanId, overview.plans);
                    const lifecycle = resolveSubscriptionLifecycle(sub, plan);
                    const usage = usageByTenantId.get(tenant.tenantId);
                    const isSuspended =
                      tenant.status === 'suspended' || lifecycle.effectiveStatus === 'suspended';

                    return (
                      <tr key={tenant.tenantId} className="hover:bg-[#F8FAFC]/80 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#0F172A] dark:text-slate-100">{tenant.businessName}</div>
                          <div className="text-xs text-slate-600 dark:text-slate-300">{tenant.ownerEmail}</div>
                          <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5">
                            {tenant.tenantId} · {tenant.deploymentMode || 'shared'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-800 dark:text-slate-200">{plan.name}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                            {sub?.billingCycle || 'monthly'} · {sub?.paymentProvider || 'trial'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div
                            className={`text-xs font-semibold capitalize ${
                              isSuspended || lifecycle.effectiveStatus === 'expired'
                                ? 'text-rose-700 dark:text-rose-400'
                                : lifecycle.effectiveStatus === 'grace_period'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {isSuspended
                              ? 'Suspended'
                              : lifecycle.effectiveStatus.replace('_', ' ')}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {sub?.currentPeriodEnd
                              ? `Ends ${formatDateTime(sub.currentPeriodEnd)}`
                              : 'No period end'}
                          </div>
                        </td>
                        <td className="px-4 py-3 tabular-nums text-xs text-slate-700 dark:text-slate-300">
                          {usage?.branchCount ?? 0} / {usage?.terminalCount ?? 0} /{' '}
                          {usage?.staffCount ?? 0} / {usage?.productCount ?? 0}
                        </td>
                        <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setMaintenanceTenantId(tenant.tenantId);
                              setMaintenanceFocus('edit');
                              setTab('maintenance');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-indigo-700 dark:text-indigo-300 transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => openManageSub(tenant)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] transition-colors px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                          >
                            Manage Plan
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFeaturesTenantId(tenant.tenantId);
                              setTab('tenant_features');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-teal-300 dark:border-teal-800/60 bg-teal-50/70 dark:bg-teal-950/30 hover:bg-teal-100 dark:hover:bg-teal-950/60 text-xs font-semibold text-teal-800 dark:text-teal-300 transition-colors"
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                            Features
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(tenant)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                              tenant.status === 'suspended'
                                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                : 'border border-rose-300 dark:border-rose-800/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                            }`}
                          >
                            {tenant.status === 'suspended' ? 'Activate' : 'Suspend'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMaintenanceTenantId(tenant.tenantId);
                              setMaintenanceFocus('danger');
                              setTab('maintenance');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-rose-300 dark:border-rose-800/60 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                          >
                            <Trash2 className="w-3 h-3" />
                            Clean / Delete
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: PLANS & FEATURES */}
      {overview && tab === 'plans' && (
        <Suspense fallback={<TabPanelFallback label="Loading plans..." />}>
          <PlatformPlansTab
            plans={overview.plans || []}
            editingPlanId={editingPlanId}
            planDraft={planDraft}
            monthlyPriceInput={monthlyPriceInput}
            annualPriceInput={annualPriceInput}
            savingPlan={savingPlan}
            onSelectPlan={handleSelectPlanForEdit}
            onPlanDraftChange={setPlanDraft}
            onMonthlyPriceInputChange={setMonthlyPriceInput}
            onAnnualPriceInputChange={setAnnualPriceInput}
            onSubmit={handleSavePlanConfig}
          />
        </Suspense>
      )}

      {/* TAB 2B: PER-TENANT FEATURES & MODULES */}
      {overview && tab === 'tenant_features' && (
        <Suspense fallback={<TabPanelFallback label="Loading tenant features..." />}>
          <PlatformTenantFeaturesPanel
            overview={overview}
            selectedTenantId={featuresTenantId}
            onSelectTenant={setFeaturesTenantId}
            onReload={loadOverview}
          />
        </Suspense>
      )}

      {/* TAB 3: FEATURE OVERRIDES */}
      {overview && tab === 'overrides' && (
        <Suspense fallback={<TabPanelFallback label="Loading overrides..." />}>
          <PlatformOverridesTab
            tenants={overview.tenants || []}
            overrides={overview.overrides || []}
            tenantNameMap={tenantNameMap}
            overrideForm={overrideForm}
            grantingOverride={grantingOverride}
            onOverrideFormChange={setOverrideForm}
            onGrantOverride={handleGrantOverride}
            onRevokeOverride={(overrideId) => void handleRevokeOverride(overrideId)}
          />
        </Suspense>
      )}

      {/* TAB 4: PAYMENTS & EXPIRIES */}
      {overview && tab === 'payments' && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Subscription Payments & Paystack Ledger
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Verified webhook and transaction records across Card and Ghanaian Mobile Money.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <th className="px-4 py-2.5">Reference</th>
                  <th className="px-4 py-2.5">Tenant</th>
                  <th className="px-4 py-2.5">Plan & Channel</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Verified</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {(overview.payments || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      No subscription payments recorded yet.
                    </td>
                  </tr>
                ) : (
                  (overview.payments || []).map((p) => (
                    <tr key={p.paymentId} className="hover:bg-[#F8FAFC]/80 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-800 dark:text-slate-200">{p.reference}</td>
                      <td className="px-4 py-2.5 font-medium text-[#0F172A] dark:text-slate-100">
                        {tenantNameMap.get(p.tenantId) || p.tenantId}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400 capitalize">
                        {p.planId} ({p.billingCycle}) · {p.channel.replace('_', ' ')}
                        {p.mobileMoneyNetwork ? ` (${p.mobileMoneyNetwork.toUpperCase()})` : ''}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums font-semibold text-[#0F172A] dark:text-slate-100">
                        {formatMoney(p.amountMinor, 'GH₵')}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold capitalize ${
                            p.status === 'succeeded'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : p.status === 'failed'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {p.status === 'succeeded' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          )}
                          {p.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                        {formatDateTime(p.verifiedAt || p.createdAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: SUPPORT TICKETS */}
      {overview && tab === 'tickets' && (
        <div className="space-y-3">
          {(overview.tickets || []).length === 0 ? (
            <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No customer support tickets submitted yet.
            </div>
          ) : (
            (overview.tickets || []).map((tk) => {
              const draft = ticketDrafts[tk.ticketId] || {
                status: tk.status,
                priority: tk.priority,
                adminNotes: tk.adminNotes || '',
              };
              return (
                <div
                  key={tk.ticketId}
                  className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 capitalize">
                        {tk.tenantName} · {tk.category.replace('_', ' ')}
                      </div>
                      <h3 className="text-base font-bold text-[#0F172A] dark:text-white mt-0.5">{tk.subject}</h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Submitted by {tk.createdByEmail || tk.createdBy} ·{' '}
                        {formatDateTime(tk.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={draft.priority}
                        onChange={(e) =>
                          setTicketDrafts({
                            ...ticketDrafts,
                            [tk.ticketId]: {
                              ...draft,
                              priority: e.target.value as SupportTicket['priority'],
                            },
                          })
                        }
                        className="px-2.5 py-1.5 text-xs bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB]"
                      >
                        <option value="low">Low Priority</option>
                        <option value="medium">Medium Priority</option>
                        <option value="high">High Priority</option>
                        <option value="urgent">Urgent</option>
                      </select>
                      <select
                        value={draft.status}
                        onChange={(e) =>
                          setTicketDrafts({
                            ...ticketDrafts,
                            [tk.ticketId]: {
                              ...draft,
                              status: e.target.value as SupportTicket['status'],
                            },
                          })
                        }
                        className="px-2.5 py-1.5 text-xs bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg font-medium focus:outline-none focus:border-[#2563EB]"
                      >
                        <option value="open">Open</option>
                        <option value="in_progress">In Progress</option>
                        <option value="resolved">Resolved</option>
                        <option value="closed">Closed</option>
                      </select>
                    </div>
                  </div>

                  <p className="text-sm text-slate-700 dark:text-slate-200 bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-800 rounded-lg p-3">
                    {tk.message}
                  </p>

                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="text"
                      placeholder="Add support response / internal resolution note..."
                      value={draft.adminNotes}
                      onChange={(e) =>
                        setTicketDrafts({
                          ...ticketDrafts,
                          [tk.ticketId]: { ...draft, adminNotes: e.target.value },
                        })
                      }
                      className="flex-1 min-w-[240px] px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
                    />
                    <button
                      type="button"
                      disabled={savingTicketId === tk.ticketId}
                      onClick={() => void handleSaveTicket(tk.ticketId)}
                      className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-60 transition-colors"
                    >
                      {savingTicketId === tk.ticketId ? 'Saving...' : 'Save Response'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 6: PLATFORM AUDIT LOGS */}
      {overview && tab === 'audit' && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Platform Administration Audit Trail
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Actor</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Target Tenant</th>
                  <th className="px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {(overview.auditLogs || []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                      No administrative audit events recorded yet.
                    </td>
                  </tr>
                ) : (
                  (overview.auditLogs || []).map((log) => (
                    <tr key={log.logId} className="hover:bg-[#F8FAFC]/80 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-700 dark:text-slate-300">
                        {log.actorEmail || log.actorUid}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                        {log.action}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
                        {log.targetTenantId
                          ? tenantNameMap.get(log.targetTenantId) || log.targetTenantId
                          : 'Platform'}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">{log.details}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 7: TENANT & DB MAINTENANCE */}
      {overview && tab === 'maintenance' && (
        <Suspense fallback={<TabPanelFallback label="Loading maintenance console..." />}>
          <PlatformMaintenancePanel
            tenants={overview.tenants || []}
            selectedTenantId={maintenanceTenantId}
            onSelectTenantId={(id) => {
              setMaintenanceTenantId(id);
              setMaintenanceFocus(null);
            }}
            focusSection={maintenanceFocus}
            onAfterMutation={loadOverview}
          />
        </Suspense>
      )}

      {/* REGISTER TENANT MODAL */}
      {showCreateTenant && (
        <Suspense fallback={null}>
          <PlatformCreateTenantModal
            open={showCreateTenant}
            plans={overview?.plans || []}
            form={newTenantForm}
            creating={creatingTenant}
            onFormChange={setNewTenantForm}
            onClose={() => setShowCreateTenant(false)}
            onSubmit={handleCreateTenant}
          />
        </Suspense>
      )}

      {/* MANAGE SUBSCRIPTION MODAL */}
      {manageTenant && (
        <Suspense fallback={null}>
          <PlatformManageSubscriptionModal
            tenant={manageTenant}
            plans={overview?.plans || []}
            form={assignForm}
            saving={savingAssignment}
            onFormChange={setAssignForm}
            onClose={() => setManageTenant(null)}
            onSubmit={handleSaveAssignment}
          />
        </Suspense>
      )}
    </div>
  );
}
