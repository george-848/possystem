import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Copy,
  Database,
  Eraser,
  Layers,
  Loader2,
  Package,
  Pencil,
  Receipt,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type {
  CleanOperationResult,
  DatabaseCleanMode,
  DatabaseStatsResult,
  TenantCleanScope,
  TenantInspectionResult,
} from '../lib/tenantCollections';
import {
  adminCleanDatabase,
  adminCleanTenantData,
  adminDeleteTenant,
  adminFetchDatabaseStats,
  adminInspectTenant,
  adminUpdateTenantDetails,
  adminVerifyTenantDomain,
} from '../services/platformAdminService';
import { migrateAllPlatformLegacyBrands } from '../services/brandMigrationService';
import type { Tenant } from '../types/pos';

interface PlatformMaintenancePanelProps {
  tenants: Tenant[];
  selectedTenantId: string;
  onSelectTenantId: (tenantId: string) => void;
  focusSection?: 'edit' | 'danger' | 'database' | null;
  onAfterMutation: () => Promise<void>;
}

interface ConfirmDialogState {
  title: string;
  subtitle: string;
  severity: 'warning' | 'danger';
  consequences: string[];
  expectedPhrase: string;
  alternatePhrase?: string;
  actionLabel: string;
  onConfirm: () => Promise<void>;
}

export default function PlatformMaintenancePanel({
  tenants,
  selectedTenantId,
  onSelectTenantId,
  focusSection,
  onAfterMutation,
}: PlatformMaintenancePanelProps) {
  const { organization: activeOrg } = useAuth();
  const { notify } = useToast();

  const [tenantFilter, setTenantFilter] = useState('');
  const [inspection, setInspection] = useState<TenantInspectionResult | null>(null);
  const [inspecting, setInspecting] = useState(false);

  const [dbStats, setDbStats] = useState<DatabaseStatsResult | null>(null);
  const [loadingDbStats, setLoadingDbStats] = useState(false);

  // Edit tenant details form
  const [savingEdit, setSavingEdit] = useState(false);
  const [verifyingDomain, setVerifyingDomain] = useState(false);
  const [editForm, setEditForm] = useState({
    businessName: '',
    ownerEmail: '',
    contactPhone: '',
    registrationNumber: '',
    address: '',
    country: 'Ghana',
    currency: 'GHS',
    currencySymbol: 'GH₵',
    timezone: 'Africa/Accra',
    defaultTaxRatePct: '15',
    taxLabel: 'VAT',
    allowNegativeInventory: false,
    status: 'active' as 'active' | 'suspended',
    suspensionReason: '',
    deploymentMode: 'shared' as 'shared' | 'dedicated',
    customDomain: '',
    primaryColor: '#2563EB',
    receiptTagline: '',
  });

  // DB clean options
  const [preserveActiveWorkspace, setPreserveActiveWorkspace] = useState(true);
  const [runningAction, setRunningAction] = useState(false);
  const [migratingBrand, setMigratingBrand] = useState(false);

  // Typed confirmation modal
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [typedPhrase, setTypedPhrase] = useState('');

  const selectedTenant = useMemo(
    () => tenants.find((t) => t.tenantId === selectedTenantId) || null,
    [tenants, selectedTenantId]
  );

  const filteredTenants = useMemo(() => {
    const q = tenantFilter.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter(
      (t) =>
        t.businessName.toLowerCase().includes(q) ||
        t.ownerEmail.toLowerCase().includes(q) ||
        t.tenantId.toLowerCase().includes(q)
    );
  }, [tenants, tenantFilter]);

  const loadInspection = useCallback(async (tenantId: string) => {
    if (!tenantId) {
      setInspection(null);
      return;
    }
    setInspecting(true);
    try {
      const res = await adminInspectTenant(tenantId);
      setInspection(res);
      const t = res.tenant;
      const o = res.organization;
      setEditForm({
        businessName: t?.businessName || o?.businessName || '',
        ownerEmail: t?.ownerEmail || o?.email || '',
        contactPhone: t?.contactPhone || o?.phone || '',
        registrationNumber: o?.registrationNumber || '',
        address: o?.address || '',
        country: t?.country || o?.country || 'Ghana',
        currency: t?.currency || o?.currency || 'GHS',
        currencySymbol: t?.currencySymbol || o?.currencySymbol || 'GH₵',
        timezone: o?.timezone || 'Africa/Accra',
        defaultTaxRatePct:
          o?.defaultTaxRateBps !== undefined
            ? String((o.defaultTaxRateBps / 100).toFixed(2).replace(/\.00$/, ''))
            : '15',
        taxLabel: o?.taxLabel || 'VAT',
        allowNegativeInventory: Boolean(o?.allowNegativeInventory),
        status: t?.status || o?.status || 'active',
        suspensionReason: t?.suspensionReason || '',
        deploymentMode: t?.deploymentMode || 'shared',
        customDomain: t?.customDomain || '',
        primaryColor: t?.branding?.primaryColor || '#2563EB',
        receiptTagline: t?.branding?.receiptTagline || '',
      });
    } catch (err) {
      notify(
        'error',
        'Inspection Failed',
        err instanceof Error ? err.message : 'Unable to load tenant record counts.'
      );
    } finally {
      setInspecting(false);
    }
  }, [notify]);

  const loadDbStats = useCallback(async () => {
    setLoadingDbStats(true);
    try {
      const stats = await adminFetchDatabaseStats();
      setDbStats(stats);
    } catch (err) {
      notify(
        'error',
        'Database Telemetry Error',
        err instanceof Error ? err.message : 'Unable to inspect database counts.'
      );
    } finally {
      setLoadingDbStats(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadInspection(selectedTenantId);
  }, [selectedTenantId, loadInspection]);

  useEffect(() => {
    void loadDbStats();
  }, [loadDbStats]);

  useEffect(() => {
    if (!focusSection) return;
    const elId =
      focusSection === 'edit'
        ? 'maintenance-edit-section'
        : focusSection === 'danger'
          ? 'maintenance-danger-section'
          : 'maintenance-database-section';
    const el = document.getElementById(elId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusSection]);

  const handleSaveTenantEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTenantId) return;

    const cleanName = editForm.businessName.trim();
    const cleanEmail = editForm.ownerEmail.trim().toLowerCase();
    if (cleanName.length < 2) {
      notify('error', 'Validation Error', 'Business name must be at least 2 characters.');
      return;
    }
    if (!cleanEmail.includes('@')) {
      notify('error', 'Validation Error', 'A valid owner email is required.');
      return;
    }

    const parsedTaxPct = Number.parseFloat(editForm.defaultTaxRatePct);
    const defaultTaxRateBps = Number.isFinite(parsedTaxPct)
      ? Math.max(0, Math.min(5000, Math.round(parsedTaxPct * 100)))
      : 1500;

    setSavingEdit(true);
    try {
      await adminUpdateTenantDetails(selectedTenantId, {
        businessName: cleanName,
        ownerEmail: cleanEmail,
        contactPhone: editForm.contactPhone.trim(),
        registrationNumber: editForm.registrationNumber.trim(),
        address: editForm.address.trim(),
        country: editForm.country.trim() || 'Ghana',
        currency: editForm.currency.trim().toUpperCase() || 'GHS',
        currencySymbol: editForm.currencySymbol.trim() || 'GH₵',
        timezone: editForm.timezone.trim() || 'Africa/Accra',
        defaultTaxRateBps,
        taxLabel: editForm.taxLabel.trim(),
        allowNegativeInventory: editForm.allowNegativeInventory,
        status: editForm.status,
        suspensionReason:
          editForm.status === 'suspended' ? editForm.suspensionReason.trim() : '',
        deploymentMode: editForm.deploymentMode,
        customDomain: editForm.customDomain.trim(),
        branding: {
          primaryColor: editForm.primaryColor.trim() || '#2563EB',
          receiptTagline: editForm.receiptTagline.trim(),
        },
      });
      notify(
        'success',
        'Tenant Details Updated',
        `Saved configuration changes for ${cleanName}.`
      );
      await Promise.all([onAfterMutation(), loadInspection(selectedTenantId)]);
    } catch (err) {
      notify(
        'error',
        'Update Failed',
        err instanceof Error ? err.message : 'Unable to save tenant changes.'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleVerifyDomain = async () => {
    if (!selectedTenantId) return;
    setVerifyingDomain(true);
    try {
      const res = await adminVerifyTenantDomain(selectedTenantId);
      notify(
        'success',
        'Domain Verified',
        `${res.hostname} passed DNS TXT verification and is now active.`
      );
      await loadInspection(selectedTenantId);
    } catch (err) {
      notify(
        'error',
        'Verification Failed',
        err instanceof Error ? err.message : 'Unable to verify DNS TXT record yet.'
      );
    } finally {
      setVerifyingDomain(false);
    }
  };

  const handleCopyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      notify('success', 'Copied', `${label} copied to clipboard.`);
    } catch {
      notify('error', 'Copy Failed', 'Unable to access clipboard in this browser.');
    }
  };

  const openCleanTenantModal = (scope: TenantCleanScope) => {
    if (!selectedTenant) return;
    const isAll = scope === 'all_data';
    setTypedPhrase('');
    setConfirmDialog({
      title: isAll
        ? `Clean All Data for "${selectedTenant.businessName}"`
        : `Clean Operational Data for "${selectedTenant.businessName}"`,
      subtitle: isAll
        ? 'Removes all transactions AND product/inventory catalog records while keeping branches, staff accounts, roles, and subscription intact.'
        : 'Removes sales, purchases, stock movements, batches, cash sessions, customers, suppliers, accounting, HR, and logs while keeping products, branches, and staff intact.',
      severity: isAll ? 'danger' : 'warning',
      consequences: isAll
        ? [
            `${inspection?.counts.operational ?? 0} operational record(s) + subcollections will be permanently deleted.`,
            `${inspection?.counts.catalog ?? 0} catalog & inventory record(s) will be permanently deleted and product quota reset to 0.`,
            'Tenant login, branches, POS terminals, staff, and billing subscription remain intact.',
          ]
        : [
            `${inspection?.counts.operational ?? 0} operational record(s) + subcollections will be permanently deleted.`,
            'Products, categories, branches, terminals, staff users, and billing plan remain intact.',
          ],
      expectedPhrase: selectedTenant.businessName,
      alternatePhrase: selectedTenant.tenantId,
      actionLabel: isAll ? 'Clean All Tenant Data' : 'Clean Operational Data',
      onConfirm: async () => {
        const res: CleanOperationResult = await adminCleanTenantData({
          tenantId: selectedTenant.tenantId,
          scope,
          confirmText: selectedTenant.businessName,
        });
        notify(
          'success',
          'Tenant Data Cleaned',
          `Removed ${res.deletedDocs} document(s) across ${res.collectionsAffected} collection(s) for ${selectedTenant.businessName}.`
        );
        await Promise.all([
          onAfterMutation(),
          loadInspection(selectedTenant.tenantId),
          loadDbStats(),
        ]);
      },
    });
  };

  const openDeleteTenantModal = () => {
    if (!selectedTenant) return;
    const isCurrentWorkspace = activeOrg?.organizationId === selectedTenant.tenantId;
    setTypedPhrase('');
    setConfirmDialog({
      title: `Permanently Delete Tenant "${selectedTenant.businessName}"`,
      subtitle:
        'Irreversibly erases the entire tenant workspace, its branches, terminals, catalog, sales history, memberships, and subscription records.',
      severity: 'danger',
      consequences: [
        `Deletes all ${inspection?.counts.total ?? 0} tenant-scoped records across operational, catalog, identity, and SaaS collections.`,
        'Users belonging to other active tenants will automatically switch to their next active workspace; single-tenant users are removed.',
        ...(isCurrentWorkspace
          ? ['Warning: You are currently signed into this workspace. Deleting it will switch or reset your active workspace.']
          : []),
      ],
      expectedPhrase: selectedTenant.businessName,
      alternatePhrase: selectedTenant.tenantId,
      actionLabel: 'Delete Tenant Permanently',
      onConfirm: async () => {
        const deletedName = selectedTenant.businessName;
        const deletedId = selectedTenant.tenantId;
        const res = await adminDeleteTenant(deletedId);
        notify(
          'success',
          'Tenant Deleted',
          `Deleted "${deletedName}" (${res.deletedDocs} docs removed, ${res.reassignedUsers ?? 0} user(s) reassigned).`
        );
        const nextTenant = tenants.find((t) => t.tenantId !== deletedId);
        onSelectTenantId(nextTenant ? nextTenant.tenantId : '');
        await Promise.all([onAfterMutation(), loadDbStats()]);
      },
    });
  };

  const openDatabaseCleanModal = (mode: DatabaseCleanMode) => {
    const activePreserveId =
      preserveActiveWorkspace && activeOrg?.organizationId
        ? activeOrg.organizationId
        : undefined;

    const configMap: Record<
      DatabaseCleanMode,
      {
        title: string;
        subtitle: string;
        phrase: string;
        severity: 'warning' | 'danger';
        consequences: string[];
        actionLabel: string;
      }
    > = {
      orphans_and_stale: {
        title: 'Clean Orphaned Records & Transient Logs',
        subtitle:
          'Removes dangling documents with no matching active tenant plus transient idempotency keys, notifications, and webhook logs.',
        phrase: 'CLEAN ORPHANS',
        severity: 'warning',
        consequences: [
          `Detected ${dbStats?.orphanedDocs ?? 0} orphaned core record(s) across products, sales, and subscriptions.`,
          'Clears transient idempotencyKeys, notifications, and webhookDeliveries collections.',
          'Active tenants, branches, staff, products, sales, plans, and platformAdmins are NOT touched.',
        ],
        actionLabel: 'Clean Orphans & Logs',
      },
      operational_all_tenants: {
        title: 'Clean Operational Data Across Tenants',
        subtitle: activePreserveId
          ? `Wipes transactional history across all tenants EXCEPT "${activeOrg?.businessName || activePreserveId}".`
          : 'Wipes transactional history (sales, purchases, inventory movements, accounting, HR, audit logs) across ALL tenants.',
        phrase: 'CLEAN OPERATIONAL',
        severity: 'danger',
        consequences: [
          'Removes sales, purchases, stock movements, batches, cash sessions, expenses, customers, suppliers, accounting, and audit logs.',
          activePreserveId
            ? `Preserves workspace "${activeOrg?.businessName || activePreserveId}" (${activePreserveId}).`
            : 'Applies to ALL tenants across the platform.',
          'Tenant accounts, products, categories, branches, users, plans, and platformAdmins remain intact.',
        ],
        actionLabel: 'Clean All Operational Data',
      },
      full_wipe: {
        title: 'Clean Entire Platform Database',
        subtitle: activePreserveId
          ? `Factory-resets every tenant and database collection EXCEPT "${activeOrg?.businessName || activePreserveId}", plans, and platformAdmins.`
          : 'Factory-resets the entire database across all tenants, organizations, users, products, and transactions.',
        phrase: 'WIPE DATABASE',
        severity: 'danger',
        consequences: [
          'Deletes all tenant operational data, products, inventory, branches, terminals, roles, settings, subscriptions, and platform audit logs.',
          activePreserveId
            ? `Preserves active workspace "${activeOrg?.businessName || activePreserveId}" and its users.`
            : 'Deletes ALL registered tenants, organizations, and user profiles (you will be prompted to onboard a fresh workspace).',
          'Platform Super Admin accounts (platformAdmins) and billing plans (plans) are ALWAYS preserved.',
        ],
        actionLabel: 'Execute Full Database Reset',
      },
    };

    const cfg = configMap[mode];
    setTypedPhrase('');
    setConfirmDialog({
      title: cfg.title,
      subtitle: cfg.subtitle,
      severity: cfg.severity,
      consequences: cfg.consequences,
      expectedPhrase: cfg.phrase,
      actionLabel: cfg.actionLabel,
      onConfirm: async () => {
        const res = await adminCleanDatabase({
          mode,
          preserveTenantId: activePreserveId,
          confirmPhrase: cfg.phrase,
        });
        notify(
          'success',
          'Database Cleanup Complete',
          `Removed ${res.deletedDocs} document(s) across ${res.collectionsAffected} collection(s).`
        );
        await Promise.all([
          onAfterMutation(),
          loadDbStats(),
          selectedTenantId ? loadInspection(selectedTenantId) : Promise.resolve(),
        ]);
      },
    });
  };

  const isPhraseValid = useMemo(() => {
    if (!confirmDialog) return false;
    const candidate = typedPhrase.trim();
    if (!candidate) return false;
    if (candidate === confirmDialog.expectedPhrase) return true;
    if (confirmDialog.alternatePhrase && candidate === confirmDialog.alternatePhrase) {
      return true;
    }
    return false;
  }, [confirmDialog, typedPhrase]);

  const handleConfirmExecute = async () => {
    if (!confirmDialog || !isPhraseValid) return;
    setRunningAction(true);
    try {
      await confirmDialog.onConfirm();
      setConfirmDialog(null);
      setTypedPhrase('');
    } catch (err) {
      notify(
        'error',
        'Maintenance Operation Failed',
        err instanceof Error ? err.message : 'Unable to complete requested action.'
      );
    } finally {
      setRunningAction(false);
    }
  };

  const breakdownEntries = useMemo(() => {
    if (!inspection?.counts.breakdown) return [];
    return Object.entries(inspection.counts.breakdown).sort((a, b) => b[1] - a[1]);
  }, [inspection]);

  return (
    <div className="space-y-6">
      {/* 1. Target Tenant Selector & Live Footprint */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-10 h-10 text-blue-600 dark:text-blue-400">
              <Building2 className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Target Tenant Maintenance Scope
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Select any registered tenant to inspect its live document footprint, edit details, clean data, or permanently delete it.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={tenantFilter}
              onChange={(e) => setTenantFilter(e.target.value)}
              placeholder="Filter tenants..."
              className="w-44 px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
            />
            <select
              value={selectedTenantId}
              onChange={(e) => onSelectTenantId(e.target.value)}
              className="min-w-[230px] px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              {filteredTenants.length === 0 ? (
                <option value="">No tenants available</option>
              ) : (
                filteredTenants.map((t) => (
                  <option key={t.tenantId} value={t.tenantId}>
                    {t.businessName} ({t.status}) — {t.tenantId}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={!selectedTenantId || inspecting}
              onClick={() => void loadInspection(selectedTenantId)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-[#0F172A] dark:text-slate-200 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-teal-600 dark:text-teal-400 ${inspecting ? 'animate-spin' : ''}`} />
              Inspect
            </button>
          </div>
        </div>

        {selectedTenant ? (
          <>
            {activeOrg?.organizationId === selectedTenant.tenantId && (
              <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 text-xs text-blue-800 dark:text-blue-200">
                <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>
                  This tenant is currently your active signed-in workspace. Edits apply immediately; deleting it will cleanly transition or reset your active workspace.
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span>Operational</span>
                  <Receipt className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                </div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#0F172A] dark:text-white">
                  {inspecting ? '—' : (inspection?.counts.operational ?? 0).toLocaleString()}
                </div>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span>Catalog & Stock</span>
                  <Package className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                </div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#0F172A] dark:text-white">
                  {inspecting ? '—' : (inspection?.counts.catalog ?? 0).toLocaleString()}
                </div>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span>Branches & Roles</span>
                  <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                </div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#0F172A] dark:text-white">
                  {inspecting ? '—' : (inspection?.counts.identity ?? 0).toLocaleString()}
                </div>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span>Users & SaaS</span>
                  <Users className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#0F172A] dark:text-white">
                  {inspecting
                    ? '—'
                    : (
                        (inspection?.counts.saas ?? 0) + (inspection?.counts.users ?? 0)
                      ).toLocaleString()}
                </div>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span>Total Scoped</span>
                  <Database className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                </div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#0F172A] dark:text-white">
                  {inspecting ? '—' : (inspection?.counts.total ?? 0).toLocaleString()}
                </div>
              </div>
            </div>

            {breakdownEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
                  Active Collections:
                </span>
                {breakdownEntries.map(([colName, count]) => (
                  <span
                    key={colName}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300"
                  >
                    <span>{colName}</span>
                    <span className="font-bold text-[#2563EB] dark:text-blue-400">
                      {count}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No registered tenants found. You can still run Platform Database Cleanup below or register a new tenant from the Businesses tab.
          </div>
        )}
      </div>

      {/* 2. Edit Tenant Details */}
      {selectedTenant && (
        <form
          id="maintenance-edit-section"
          onSubmit={(e) => void handleSaveTenantEdit(e)}
          className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-9 h-9 text-indigo-600 dark:text-indigo-400">
                <Pencil className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Edit Tenant & Organization Details
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Synchronizes updates across both <span className="font-mono">tenants/{selectedTenant.tenantId}</span> and <span className="font-mono">organizations/{selectedTenant.organizationId}</span>.
                </p>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingEdit || inspecting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-60 transition-colors"
            >
              {savingEdit ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              Save Tenant Details
            </button>
          </div>

          <div className="p-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Business Name *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={160}
                value={editForm.businessName}
                onChange={(e) =>
                  setEditForm((prev) => ({ ...prev, businessName: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Owner Email *
              </label>
              <input
                type="email"
                required
                maxLength={160}
                value={editForm.ownerEmail}
                onChange={(e) =>
                  setEditForm((prev) => ({ ...prev, ownerEmail: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Contact Phone
              </label>
              <input
                type="text"
                maxLength={40}
                value={editForm.contactPhone}
                onChange={(e) =>
                  setEditForm((prev) => ({ ...prev, contactPhone: e.target.value }))
                }
                placeholder="+233..."
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Registration / TIN Number
              </label>
              <input
                type="text"
                maxLength={80}
                value={editForm.registrationNumber}
                onChange={(e) =>
                  setEditForm((prev) => ({ ...prev, registrationNumber: e.target.value }))
                }
                placeholder="CS-0001234"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Business Address
              </label>
              <input
                type="text"
                maxLength={300}
                value={editForm.address}
                onChange={(e) =>
                  setEditForm((prev) => ({ ...prev, address: e.target.value }))
                }
                placeholder="Street, City, Region"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Country
              </label>
              <input
                type="text"
                maxLength={80}
                value={editForm.country}
                onChange={(e) =>
                  setEditForm((prev) => ({ ...prev, country: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Currency Code
                </label>
                <input
                  type="text"
                  minLength={3}
                  maxLength={8}
                  value={editForm.currency}
                  onChange={(e) =>
                    setEditForm((prev) => ({
                      ...prev,
                      currency: e.target.value.toUpperCase(),
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Symbol
                </label>
                <input
                  type="text"
                  minLength={1}
                  maxLength={8}
                  value={editForm.currencySymbol}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, currencySymbol: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Timezone
              </label>
              <input
                type="text"
                maxLength={80}
                value={editForm.timezone}
                onChange={(e) =>
                  setEditForm((prev) => ({ ...prev, timezone: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Default Tax (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="50"
                  value={editForm.defaultTaxRatePct}
                  onChange={(e) =>
                    setEditForm((prev) => ({
                      ...prev,
                      defaultTaxRatePct: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tax Label
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={editForm.taxLabel}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, taxLabel: e.target.value }))
                  }
                  placeholder="VAT"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Deployment Mode
              </label>
              <select
                value={editForm.deploymentMode}
                onChange={(e) =>
                  setEditForm((prev) => ({
                    ...prev,
                    deploymentMode: e.target.value as 'shared' | 'dedicated',
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="shared">Shared Multi-Tenant</option>
                <option value="dedicated">Dedicated Tenant</option>
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block font-semibold text-slate-700 dark:text-slate-300">
                  Custom Domain
                </label>
                {inspection?.domainMapping && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      inspection.domainMapping.status === 'verified'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <ShieldCheck className="w-3 h-3" />
                    {inspection.domainMapping.status === 'verified' ? 'Verified' : 'Pending DNS'}
                  </span>
                )}
              </div>
              <input
                type="text"
                maxLength={160}
                value={editForm.customDomain}
                onChange={(e) =>
                  setEditForm((prev) => ({ ...prev, customDomain: e.target.value }))
                }
                placeholder="pos.retailer.com"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
              {inspection?.domainMapping && (
                <div className="mt-2 p-2.5 rounded-xl border border-[#DCE4F0] dark:border-slate-700/80 bg-[#F8FAFC] dark:bg-[#0B1320] space-y-2 text-[11px]">
                  <p className="text-slate-600 dark:text-slate-300">
                    {inspection.domainMapping.status === 'verified'
                      ? 'DNS ownership verified. Login branding and host pinning are active for this hostname.'
                      : 'Add this TXT record at the domain registrar, then click Verify DNS.'}
                  </p>
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 dark:text-slate-400 w-10 shrink-0">Host:</span>
                      <code className="flex-1 truncate font-mono text-[#0F172A] dark:text-slate-100 bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-[#E2E8F0] dark:border-slate-700">
                        {inspection.domainMapping.verificationRecordHost}
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(
                            inspection.domainMapping!.verificationRecordHost,
                            'TXT host'
                          )
                        }
                        className="p-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                        title="Copy TXT host"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 dark:text-slate-400 w-10 shrink-0">Value:</span>
                      <code className="flex-1 truncate font-mono text-[#0F172A] dark:text-slate-100 bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-[#E2E8F0] dark:border-slate-700">
                        {inspection.domainMapping.verificationToken}
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(
                            inspection.domainMapping!.verificationToken,
                            'TXT token'
                          )
                        }
                        className="p-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                        title="Copy TXT value"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      Save changes first if you edited the hostname.
                    </span>
                    <button
                      type="button"
                      disabled={verifyingDomain || savingEdit}
                      onClick={() => void handleVerifyDomain()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold disabled:opacity-50"
                    >
                      {verifyingDomain ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-3 h-3" />
                      )}
                      {inspection.domainMapping.status === 'verified' ? 'Re-verify' : 'Verify DNS'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Tenant Status
              </label>
              <select
                value={editForm.status}
                onChange={(e) =>
                  setEditForm((prev) => ({
                    ...prev,
                    status: e.target.value as 'active' | 'suspended',
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Brand Primary Color & Tagline
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={editForm.primaryColor || '#2563EB'}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, primaryColor: e.target.value }))
                  }
                  className="h-9 w-11 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-transparent cursor-pointer shrink-0"
                />
                <input
                  type="text"
                  maxLength={200}
                  value={editForm.receiptTagline}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, receiptTagline: e.target.value }))
                  }
                  placeholder="Receipt tagline..."
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div className="flex items-center pt-4">
              <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={editForm.allowNegativeInventory}
                  onChange={(e) =>
                    setEditForm((prev) => ({
                      ...prev,
                      allowNegativeInventory: e.target.checked,
                    }))
                  }
                  className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                />
                Allow Negative Stock Sales
              </label>
            </div>

            {editForm.status === 'suspended' && (
              <div className="md:col-span-3">
                <label className="block font-semibold text-rose-700 dark:text-rose-400 mb-1">
                  Suspension Reason
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={editForm.suspensionReason}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, suspensionReason: e.target.value }))
                  }
                  placeholder="Reason shown when tenant access is blocked..."
                  className="w-full px-3 py-2 rounded-xl border border-rose-300 dark:border-rose-800/60 bg-rose-50/40 dark:bg-rose-950/20 text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-rose-500"
                />
              </div>
            )}
          </div>
        </form>
      )}

      {/* 3. Clean Particular Tenant Data & Delete Tenant */}
      {selectedTenant && (
        <div
          id="maintenance-danger-section"
          className="grid grid-cols-1 lg:grid-cols-2 gap-6"
        >
          {/* Clean Tenant Data */}
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4 border-l-4 border-l-amber-500">
            <div className="flex items-start gap-3">
              <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-10 h-10 text-amber-600 dark:text-amber-400 shrink-0">
                <Eraser className="w-5 h-5" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Clean Data for &ldquo;{selectedTenant.businessName}&rdquo;
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Purge transactional or catalog data inside this tenant without removing the organization or user logins.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-[#0F172A] dark:text-white">
                    Clean Operational Data Only
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Deletes {inspection?.counts.operational ?? 0} records (sales, purchases, stock movements, batches, cash sessions, accounting, HR, logs). Keeps products &amp; branches.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={runningAction || inspecting}
                  onClick={() => openCleanTenantModal('operational')}
                  className="px-3.5 py-2 rounded-xl border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-xs font-semibold text-amber-800 dark:text-amber-200 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
                >
                  Clean Operational
                </button>
              </div>

              <div className="rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-rose-800 dark:text-rose-200">
                    Clean All Tenant Data (Operational + Catalog)
                  </div>
                  <p className="text-[11px] text-rose-700/80 dark:text-rose-300/80 mt-0.5">
                    Deletes{' '}
                    {(inspection?.counts.operational ?? 0) +
                      (inspection?.counts.catalog ?? 0)}{' '}
                    records including products, categories, branch inventory, BOMs, and storefront config.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={runningAction || inspecting}
                  onClick={() => openCleanTenantModal('all_data')}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
                >
                  Clean All Data
                </button>
              </div>
            </div>
          </div>

          {/* Delete Tenant Permanently */}
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4 border-l-4 border-l-rose-600 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-10 h-10 text-rose-600 dark:text-rose-400 shrink-0">
                  <Trash2 className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Delete Tenant Permanently
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Completely remove <span className="font-semibold">{selectedTenant.businessName}</span> and all{' '}
                    <span className="font-mono font-semibold">{inspection?.counts.total ?? 0}</span> associated records from the platform.
                  </p>
                </div>
              </div>

              <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 bg-[#F8FAFC] dark:bg-[#0B1320] rounded-xl p-3.5 border border-[#E2E8F0] dark:border-slate-800">
                <li className="flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  Deletes tenant, organization, branches, terminals, roles, settings, and subscriptions.
                </li>
                <li className="flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  Deletes all sales, items, stock batches, customers, suppliers, and support tickets.
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                  Multi-tenant users are automatically reassigned to their other active tenant.
                </li>
              </ul>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={runningAction || inspecting}
                onClick={openDeleteTenantModal}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Tenant Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Clean Platform Database */}
      <div
        id="maintenance-database-section"
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden border-l-4 border-l-[#2563EB]"
      >
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-10 h-10 text-blue-600 dark:text-blue-400">
              <Database className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Platform Database Cleanup &amp; Reset
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Remove orphaned tenant records, reset operational data globally, or perform a full platform database clean. Platform Super Admin accounts and billing plans are always preserved.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loadingDbStats}
            onClick={() => void loadDbStats()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-[#0F172A] dark:text-slate-200 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${loadingDbStats ? 'animate-spin' : ''}`} />
            Refresh DB Stats
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Live DB Telemetry */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-center">
            {[
              { label: 'Tenants', value: dbStats?.tenants ?? 0 },
              { label: 'Orgs', value: dbStats?.organizations ?? 0 },
              { label: 'Users', value: dbStats?.users ?? 0 },
              { label: 'Products', value: dbStats?.products ?? 0 },
              { label: 'Sales', value: dbStats?.sales ?? 0 },
              { label: 'Audit Logs', value: dbStats?.auditLogs ?? 0 },
              { label: 'Platform Logs', value: dbStats?.platformAuditLogs ?? 0 },
              {
                label: 'Orphaned',
                value: dbStats?.orphanedDocs ?? 0,
                highlight: (dbStats?.orphanedDocs ?? 0) > 0,
              },
            ].map((stat) => (
              <div
                key={stat.label}
                className={`rounded-xl border px-3 py-2.5 ${
                  stat.highlight
                    ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30'
                    : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]'
                }`}
              >
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {stat.label}
                </div>
                <div
                  className={`mt-0.5 text-base font-bold tabular-nums ${
 stat.highlight
 ? 'text-amber-700 dark:text-amber-300'
 : 'text-[#0F172A] dark:text-white'
 }`}
                >
                  {loadingDbStats ? '—' : stat.value.toLocaleString()}
                </div>
              </div>
            ))}
          </div>

          {activeOrg?.organizationId && (
            <label className="flex items-center gap-2.5 px-4 py-3 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/50 dark:bg-blue-950/20 text-xs text-[#0F172A] dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={preserveActiveWorkspace}
                onChange={(e) => setPreserveActiveWorkspace(e.target.checked)}
                className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
              />
              <span>
                <span className="font-bold">Safety Lock:</span> Preserve my currently active workspace{' '}
                <span className="font-semibold text-[#2563EB] dark:text-blue-400">
                  {activeOrg.businessName}
                </span>{' '}
                (<span className="font-mono text-[11px]">{activeOrg.organizationId}</span>) during global operational clean or full database reset.
              </span>
            </label>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-4 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A] dark:text-white">
                  <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  1. Clean Orphans &amp; Stale Logs
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  Removes orphaned records whose tenant no longer exists, plus transient idempotency keys, notifications, and webhook deliveries.
                </p>
              </div>
              <button
                type="button"
                disabled={runningAction}
                onClick={() => openDatabaseCleanModal('orphans_and_stale')}
                className="w-full py-2 rounded-xl border border-teal-400 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/50 text-xs font-semibold text-teal-800 dark:text-teal-200 disabled:opacity-50 transition-colors"
              >
                Clean Orphans &amp; Logs
              </button>
            </div>

            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20 p-4 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
                  <Server className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  2. Clean Operational Data
                </div>
                <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 mt-1.5 leading-relaxed">
                  Clears all sales, purchases, stock movements, expenses, cash sessions, accounting, and audit logs across tenants (respecting active workspace lock).
                </p>
              </div>
              <button
                type="button"
                disabled={runningAction}
                onClick={() => openDatabaseCleanModal('operational_all_tenants')}
                className="w-full py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                Clean Operational Data
              </button>
            </div>

            <div className="rounded-xl border border-rose-300 dark:border-rose-900/70 bg-rose-50/50 dark:bg-rose-950/20 p-4 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold text-rose-900 dark:text-rose-200">
                  <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                  3. Clean Entire Database
                </div>
                <p className="text-[11px] text-rose-800/80 dark:text-rose-300/80 mt-1.5 leading-relaxed">
                  Factory reset across all tenants, organizations, catalog items, transactions, and users while keeping <span className="font-mono">plans</span> and <span className="font-mono">platformAdmins</span>.
                </p>
              </div>
              <button
                type="button"
                disabled={runningAction}
                onClick={() => openDatabaseCleanModal('full_wipe')}
                className="w-full py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                Clean Entire Database
              </button>
            </div>
          </div>

          {/* Legacy Brand Standardization */}
          <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-blue-950 dark:text-blue-200">
                Standardize Legacy Brand Names to SkymaxPOS
              </p>
              <p className="text-[11px] text-blue-800/80 dark:text-blue-300/80 mt-0.5">
                Scans workspace tenants, organizations, receipt settings, branches, storefronts, webhooks, and custom reports to rename any legacy SellerPro / SellarPro strings to SkymaxPOS.
              </p>
            </div>
            <button
              type="button"
              disabled={migratingBrand || runningAction}
              onClick={async () => {
                setMigratingBrand(true);
                try {
                  const res = await migrateAllPlatformLegacyBrands();
                  notify(
                    'success',
                    'Brand Standardization Complete',
                    res.updatedDocs > 0
                      ? `Updated ${res.updatedDocs} database record(s) across ${res.tenantsScanned} tenant(s) to SkymaxPOS.`
                      : `Scanned ${res.tenantsScanned} tenant(s); all database records already use SkymaxPOS.`
                  );
                  await Promise.all([
                    onAfterMutation(),
                    selectedTenantId ? loadInspection(selectedTenantId) : Promise.resolve(),
                  ]);
                } catch (err) {
                  notify(
                    'error',
                    'Migration Failed',
                    err instanceof Error ? err.message : 'Unable to standardize database records.'
                  );
                } finally {
                  setMigratingBrand(false);
                }
              }}
              className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
            >
              {migratingBrand ? 'Scanning Workspace...' : 'Rename Legacy Brands -> SkymaxPOS'}
            </button>
          </div>
        </div>
      </div>

      {/* Typed Confirmation Modal */}
      {confirmDialog && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111C2E] border-[#DCE4F0] dark:border-slate-800 rounded-xl w-full max-w-lg overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-700">
            <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-slate-800 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span
                  className={`inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-9 h-9 shrink-0 ${
 confirmDialog.severity === 'danger'
 ? 'text-rose-600 dark:text-rose-400'
 : 'text-amber-600 dark:text-amber-400'
 }`}
                >
                  <AlertTriangle className="w-5 h-5" />
                </span>
                <div>
                  <h4 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    {confirmDialog.title}
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    {confirmDialog.subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={runningAction}
                onClick={() => setConfirmDialog(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 bg-[#F8FAFC] dark:bg-[#0B1320] rounded-xl p-3.5 border border-[#E2E8F0] dark:border-slate-800">
                {confirmDialog.consequences.map((line, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="text-rose-500 font-bold">•</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Type{' '}
                  <span className="font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#0F172A] dark:text-white select-all">
                    {confirmDialog.expectedPhrase}
                  </span>{' '}
                  {confirmDialog.alternatePhrase ? (
                    <>
                      or{' '}
                      <span className="font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#0F172A] dark:text-white select-all">
                        {confirmDialog.alternatePhrase}
                      </span>{' '}
                    </>
                  ) : null}
                  to confirm:
                </label>
                <input
                  type="text"
                  autoFocus
                  value={typedPhrase}
                  onChange={(e) => setTypedPhrase(e.target.value)}
                  placeholder={confirmDialog.expectedPhrase}
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={runningAction}
                  onClick={() => setConfirmDialog(null)}
                  className="px-4 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!isPhraseValid || runningAction}
                  onClick={() => void handleConfirmExecute()}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-50 transition-colors ${
                    confirmDialog.severity === 'danger'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  {runningAction && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {confirmDialog.actionLabel}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
