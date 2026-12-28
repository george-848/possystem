import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Clock, Edit2, MapPin, Monitor, Phone, Pin, PinOff, Plus, Store, Warehouse } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { QuotaStatusBar } from '../components/FeatureGate';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import { formatMoney } from '../lib/money';
import {
  DEFAULT_BRANCH_STORAGE_LOCATIONS,
  getBranchStorageLocations,
  parseStorageLocationsInput,
} from '../lib/transferLocations';
import { createBranch, updateBranch } from '../services/orgService';
import { createPosTerminal, updatePosTerminalStatus } from '../services/saasService';
import { KpiCard, PageHeader, StatusBadge } from '../components/ui/EnterprisePrimitives';
import type { Branch } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

export default function BranchesPage() {
  const { organization, branches, hasPermission, isSuperAdmin, devicePin, pinDevice, unpinDevice, userRole } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { sales, branchInventory, products, inventoryLocations } = useCoreData();
  const { terminals, checkQuota, checkFeature } = useEntitlements();
  const { notify } = useToast();

  const canCreate = hasPermission('branches.create');
  const canEdit = hasPermission('branches.edit');
  const canManage = hasPermission('branches.manage');
  const canPinDevice = canManage || isSuperAdmin;
  const currency = organization?.currencySymbol || 'GH₵';

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Branch | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmToggle, setConfirmToggle] = useState<Branch | null>(null);

  const [terminalModalBranch, setTerminalModalBranch] = useState<Branch | null>(null);
  const [terminalName, setTerminalName] = useState('');
  const [terminalDeviceLabel, setTerminalDeviceLabel] = useState('');
  const [terminalLocationId, setTerminalLocationId] = useState('');

  const [branchName, setBranchName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [region, setRegion] = useState('');
  const [country, setCountry] = useState('Ghana');
  const [contactNumber, setContactNumber] = useState('');
  const [email, setEmail] = useState('');
  const [managerName, setManagerName] = useState('');
  const [operatingHours, setOperatingHours] = useState('Mon–Sat 08:00–20:00');
  const [storageLocationsInput, setStorageLocationsInput] = useState(
    DEFAULT_BRANCH_STORAGE_LOCATIONS.join(', ')
  );

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const branchStats = useMemo(() => {
    const map = new Map<
      string,
      { salesCount: number; salesTotal: number; stockValue: number; skuCount: number }
    >();
    for (const b of branches) {
      map.set(b.branchId, {
        salesCount: 0,
        salesTotal: 0,
        stockValue: 0,
        skuCount: products.filter((p) => isProductAvailableAtBranch(p, b.branchId)).length,
      });
    }
    for (const s of sales) {
      if (s.saleStatus === 'cancelled') continue;
      const cur = map.get(s.branchId);
      if (cur) {
        cur.salesCount += 1;
        cur.salesTotal += s.totalMinor;
      }
    }
    for (const inv of branchInventory) {
      const prod = productMap.get(inv.productId);
      if (prod && !isProductAvailableAtBranch(prod, inv.branchId)) continue;
      const cur = map.get(inv.branchId);
      if (cur) {
        cur.stockValue += inv.quantityAvailable * inv.costPriceMinor;
      }
    }
    return map;
  }, [branches, sales, branchInventory, products, productMap]);

  const openCreateModal = () => {
    setEditing(null);
    setBranchName('');
    setAddress('');
    setCity('');
    setRegion('');
    setCountry(organization?.country || 'Ghana');
    setContactNumber('');
    setEmail('');
    setManagerName('');
    setOperatingHours('Mon–Sat 08:00–20:00');
    setStorageLocationsInput(DEFAULT_BRANCH_STORAGE_LOCATIONS.join(', '));
    setModalOpen(true);
  };

  const openEditModal = (b: Branch) => {
    setEditing(b);
    setBranchName(b.branchName);
    setAddress(b.address || '');
    setCity(b.city || '');
    setRegion(b.region || '');
    setCountry(b.country || organization?.country || 'Ghana');
    setContactNumber(b.contactNumber || '');
    setEmail(b.email || '');
    setManagerName(b.managerName || '');
    setOperatingHours(b.operatingHours || '');
    setStorageLocationsInput(getBranchStorageLocations(b).join(', '));
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    if (branchName.trim().length < 2) {
      notify('error', 'Validation Error', 'Branch name must be at least 2 characters.');
      return;
    }

    const parsedLocations = parseStorageLocationsInput(storageLocationsInput);
    setSubmitting(true);
    try {
      if (editing) {
        await updateBranch(editing.branchId, organization.organizationId, {
          branchName: branchName.trim(),
          address: address.trim(),
          city: city.trim(),
          region: region.trim(),
          country: country.trim(),
          contactNumber: contactNumber.trim(),
          email: email.trim(),
          managerName: managerName.trim(),
          operatingHours: operatingHours.trim(),
          storageLocations: parsedLocations,
        });
        notify('success', 'Branch Updated', `${branchName.trim()} updated.`);
      } else {
        await createBranch(organization.organizationId, branches.length, {
          branchName: branchName.trim(),
          address: address.trim() || undefined,
          city: city.trim() || undefined,
          region: region.trim() || undefined,
          country: country.trim() || undefined,
          contactNumber: contactNumber.trim() || undefined,
          email: email.trim() || undefined,
          managerName: managerName.trim() || undefined,
          operatingHours: operatingHours.trim() || undefined,
          storageLocations: parsedLocations.length > 0 ? parsedLocations : undefined,
          status: 'active',
        });
        notify('success', 'Branch Created', `${branchName.trim()} registered.`);
      }
      setModalOpen(false);
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save branch.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!organization || !confirmToggle) return;
    setSubmitting(true);
    try {
      const nextStatus = confirmToggle.status === 'active' ? 'suspended' : 'active';
      await updateBranch(confirmToggle.branchId, organization.organizationId, {
        status: nextStatus,
      });
      notify(
        'info',
        'Branch Status Updated',
        `${confirmToggle.branchName} is now ${nextStatus}.`
      );
      setConfirmToggle(null);
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update status.');
    } finally {
      setSubmitting(false);
    }
  };

  const branchQuota = checkQuota('branches', 1);
  const multiBranchCheck = branches.length >= 1 ? checkFeature('multi_branch') : { allowed: true };
  const branchQuotaAllowed = branchQuota.allowed && multiBranchCheck.allowed;
  const terminalQuotaAllowed = checkQuota('terminals', 1).allowed;

  const handleCreateTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !terminalModalBranch || terminalName.trim().length < 2) return;
    const selectedLoc = inventoryLocations.find((l) => l.locationId === terminalLocationId);
    setSubmitting(true);
    try {
      await createPosTerminal({
        organizationId: organization.organizationId,
        branchId: terminalModalBranch.branchId,
        name: terminalName.trim(),
        deviceLabel: terminalDeviceLabel.trim() || undefined,
        defaultLocationId: selectedLoc?.locationId || undefined,
        defaultLocationName: selectedLoc?.name || undefined,
        existingCount: terminals.length,
      });
      notify('success', 'POS Terminal Added', `${terminalName.trim()} registered on ${terminalModalBranch.branchName}.`);
      setTerminalModalBranch(null);
      setTerminalName('');
      setTerminalDeviceLabel('');
      setTerminalLocationId('');
    } catch (err) {
      notify('error', 'Terminal Registration Failed', err instanceof Error ? err.message : 'Unable to register terminal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleTerminal = async (terminalId: string, currentStatus: 'active' | 'suspended') => {
    if (!organization) return;
    try {
      const nextStatus = currentStatus === 'active' ? 'suspended' : 'active';
      await updatePosTerminalStatus({
        organizationId: organization.organizationId,
        terminalId,
        status: nextStatus,
      });
      notify('info', 'Terminal Updated', `POS terminal marked ${nextStatus}.`);
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update terminal.');
    }
  };

  const handleChangeTerminalLocation = async (
    terminal: { terminalId: string; status: 'active' | 'suspended' },
    nextLocationId: string
  ) => {
    if (!organization) return;
    const loc = inventoryLocations.find((l) => l.locationId === nextLocationId);
    try {
      await updatePosTerminalStatus({
        organizationId: organization.organizationId,
        terminalId: terminal.terminalId,
        status: terminal.status,
        defaultLocationId: loc?.locationId || '',
        defaultLocationName: loc?.name || '',
      });
      notify(
        'success',
        'Terminal Location Updated',
        loc ? `Terminal now sells from ${loc.name}.` : 'Terminal selling location cleared.'
      );
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update terminal location.');
    }
  };

  const networkSummary = useMemo(() => {
    let activeBranchesCount = 0;
    let totalSalesMinor = 0;
    let totalStockMinor = 0;
    for (const b of branches) {
      if (b.status === 'active') activeBranchesCount += 1;
      const st = branchStats.get(b.branchId);
      if (st) {
        totalSalesMinor += st.salesTotal;
        totalStockMinor += st.stockValue;
      }
    }
    const activeTerminalsCount = terminals.filter((t) => t.status === 'active').length;
    return {
      activeBranchesCount,
      totalBranches: branches.length,
      activeTerminalsCount,
      totalSalesMinor,
      totalStockMinor,
    };
  }, [branches, branchStats, terminals]);

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Multi-Branch / Network"
        title="Branches & POS Terminals"
        subtitle="Manage shops, POS counters, storage rooms, and branch status."
        icon={<Store className="w-5 h-5" />}
        actions={
          canCreate ? (
            <button
              type="button"
              disabled={!branchQuotaAllowed}
              onClick={openCreateModal}
              className="group inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:from-[#1E40AF] hover:to-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-sm transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Register Branch
            </button>
          ) : undefined
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          title="Active Branches"
          value={networkSummary.activeBranchesCount}
          icon={<Store className="w-4 h-4" />}
          iconTone="blue"
          subtitle={`${networkSummary.totalBranches} registered outlets`}
        />
        <KpiCard
          title="Active POS Terminals"
          value={networkSummary.activeTerminalsCount}
          icon={<Monitor className="w-4 h-4" />}
          iconTone="teal"
          subtitle={`${terminals.length} total counter registers`}
        />
        <KpiCard
          title="Network Gross Sales"
          value={formatMoney(networkSummary.totalSalesMinor, currency)}
          icon={<Store className="w-4 h-4" />}
          iconTone="success"
          subtitle="Across all branches"
        />
        <KpiCard
          title="Network Stock Value"
          value={formatMoney(networkSummary.totalStockMinor, currency)}
          icon={<Warehouse className="w-4 h-4" />}
          iconTone="navy"
          subtitle="Combined cost valuation"
        />
      </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <QuotaStatusBar resource="branches" label="Active Branches" />
        <QuotaStatusBar resource="terminals" label="POS Terminals" />
      </div>

      {devicePin && (
        <div className="rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/80 dark:bg-blue-950/35 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-start gap-2 text-blue-950 dark:text-blue-100">
            <Pin className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                This device is pinned to {devicePin.branchName} (
                {devicePin.terminalCode} · {devicePin.terminalName})
              </p>
              <p className="text-[11px] text-blue-800/80 dark:text-blue-300/80 mt-0.5">
                Multi-branch cashiers and sales staff signing in on this browser are automatically locked to this branch and terminal.
                {devicePin.pinnedByName ? ` Pinned by ${devicePin.pinnedByName}.` : ''}
              </p>
            </div>
          </div>
          {canPinDevice && (
            <button
              type="button"
              onClick={() => {
                try {
                  unpinDevice();
                  notify('info', 'Device Unpinned', 'This browser is no longer locked to a specific branch or terminal.');
                } catch (err) {
                  notify('error', 'Unpin Failed', err instanceof Error ? err.message : 'Unable to unpin device.');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-semibold hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors shrink-0 self-start sm:self-center"
            >
              <PinOff className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              Unpin This Device
            </button>
          )}
        </div>
      )}

      {canCreate && !branchQuotaAllowed && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-start gap-2 text-amber-950 dark:text-amber-200">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>
              {multiBranchCheck.reason ||
                branchQuota.reason ||
                'Additional branches require an upgraded subscription plan.'}
            </span>
          </div>
          <Link
            to="/billing"
            className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold whitespace-nowrap shrink-0"
          >
            Upgrade Plan
          </Link>
        </div>
      )}

      {/* Branch Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        {branches.map((b) => {
          const stats = branchStats.get(b.branchId) || {
            salesCount: 0,
            salesTotal: 0,
            stockValue: 0,
            skuCount: 0,
          };
          return (
            <div
              key={b.branchId}
              className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 flex flex-col justify-between gap-3 group"
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-2.5">
                  <div>
                    <h3 className="text-base font-bold text-[#0F172A] dark:text-slate-100">{b.branchName}</h3>
                  </div>
                  <StatusBadge tone={b.status === 'active' ? 'success' : 'danger'}>
                    {b.status}
                  </StatusBadge>
                </div>

                <div className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                  <p className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span className="truncate">
                      {[b.address, b.city, b.region].filter(Boolean).join(', ') || 'No address set'}
                    </span>
                  </p>
                  <p className="flex items-center gap-1.5 font-mono">
                    <Phone className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>{b.contactNumber || '—'}</span>
                  </p>
                  <p className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                    <span>{b.operatingHours || 'Hours not set'}</span>
                  </p>
                  <p className="flex items-center gap-1.5">
                    <Store className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
                    <span>Manager: {b.managerName || 'Unassigned'}</span>
                  </p>
                  <p className="flex items-start gap-1.5">
                    <Warehouse className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400 shrink-0 mt-0.5" />
                    <span className="text-slate-700 dark:text-slate-300 leading-snug">
                      Zones: {getBranchStorageLocations(b).join(' · ')}
                    </span>
                  </p>
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <p className="text-slate-600 dark:text-slate-300 font-medium">Catalog SKUs</p>
                  <p className="font-bold text-[#0F172A] dark:text-slate-100 tabular-nums">
                    {stats.skuCount}
                  </p>
                </div>
                <div>
                  <p className="text-slate-600 dark:text-slate-300 font-medium">Gross Sales ({stats.salesCount})</p>
                  <p className="font-bold text-[#0F172A] dark:text-slate-100 tabular-nums">
                    {formatMoney(stats.salesTotal, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-600 dark:text-slate-300 font-medium">Stock Cost Value</p>
                  <p className="font-bold text-[#0F172A] dark:text-slate-100 tabular-nums">
                    {formatMoney(stats.stockValue, currency)}
                  </p>
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#0F172A] dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Monitor className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                    POS Terminals (
                    {terminals.filter((t) => t.branchId === b.branchId && t.status === 'active').length}
                    )
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      disabled={!terminalQuotaAllowed}
                      onClick={() => {
                        setTerminalModalBranch(b);
                        setTerminalName('');
                        setTerminalDeviceLabel('');
                        const branchLocs = inventoryLocations.filter(
                          (l) => l.branchId === b.branchId && l.status === 'active'
                        );
                        const preferred =
                          branchLocs.find((l) => l.isSellableLocation !== false) ||
                          branchLocs.find((l) => l.isDefault) ||
                          branchLocs[0];
                        setTerminalLocationId(preferred?.locationId || '');
                      }}
                      className="text-[#2563EB] dark:text-blue-400 hover:underline font-semibold disabled:opacity-40"
                    >
                      + Add Terminal
                    </button>
                  )}
                </div>
                <div className="space-y-1">
                  {terminals
                    .filter((t) => t.branchId === b.branchId)
                    .map((t) => {
                      const branchLocs = inventoryLocations.filter(
                        (l) => l.branchId === b.branchId && l.status === 'active'
                      );
                      const matchedLoc = t.defaultLocationId
                        ? inventoryLocations.find((l) => l.locationId === t.defaultLocationId)
                        : undefined;
                      const isPinnedHere =
                        devicePin?.branchId === b.branchId &&
                        devicePin?.terminalId === t.terminalId;
                      return (
                        <div
                          key={t.terminalId}
                          className={`flex flex-wrap items-center justify-between gap-2 text-xs rounded-lg px-2.5 py-1.5 border ${
 isPinnedHere
 ? 'bg-blue-50/70 dark:bg-blue-950/35 border-blue-300 dark:border-blue-700'
 : 'bg-[#F8FAFC] dark:bg-slate-800/80 border-[#E2E8F0] dark:border-slate-700'
 }`}
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-[#0F172A] dark:text-slate-100">{t.terminalCode}</span>
                            <span className="text-slate-700 dark:text-slate-300 ml-1.5 truncate">{t.name}</span>
                            {isPinnedHere && (
                              <span className="ml-1.5 inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#2563EB] dark:text-blue-300">
                                <Pin className="w-2.5 h-2.5" />
                                Pinned
                              </span>
                            )}
                            {matchedLoc || t.defaultLocationName ? (
                              <span className="ml-1.5 text-[10px] font-semibold text-[#0D9488] dark:text-teal-400">
                                · {matchedLoc?.name || t.defaultLocationName}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-2 shrink-0 ml-auto">
                            {canPinDevice && (
                              isPinnedHere ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    try {
                                      unpinDevice();
                                      notify('info', 'Device Unpinned', 'This browser is no longer locked to a specific branch or terminal.');
                                    } catch (err) {
                                      notify('error', 'Unpin Failed', err instanceof Error ? err.message : 'Unable to unpin device.');
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border border-rose-200 dark:border-rose-800/70 bg-white dark:bg-[#0B1320] text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                                >
                                  <PinOff className="w-3 h-3" />
                                  Unpin
                                </button>
                              ) : t.status === 'active' ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    try {
                                      pinDevice({ branch: b, terminal: t });
                                      notify(
                                        'success',
                                        'Device Pinned',
                                        `This browser is now locked to ${b.branchName} (${t.terminalCode}).`
                                      );
                                    } catch (err) {
                                      notify('error', 'Pin Failed', err instanceof Error ? err.message : 'Unable to pin device.');
                                    }
                                  }}
                                  title="Pin this browser to this branch and POS terminal"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border border-[#E2E8F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] dark:text-blue-300 hover:border-[#2563EB] dark:hover:border-blue-400 transition-colors"
                                >
                                  <Pin className="w-3 h-3" />
                                  Pin Device
                                </button>
                              ) : null
                            )}
                            {canManage && branchLocs.length > 0 && (
                              <select
                                value={t.defaultLocationId || ''}
                                onChange={(e) => void handleChangeTerminalLocation(t, e.target.value)}
                                title="Selling Inventory Location"
                                className="px-1.5 py-0.5 text-[10px] border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-200"
                              >
                                <option value="">Default Branch Loc</option>
                                {branchLocs.map((loc) => (
                                  <option key={loc.locationId} value={loc.locationId}>
                                    {loc.name}
                                  </option>
                                ))}
                              </select>
                            )}
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => void handleToggleTerminal(t.terminalId, t.status)}
                                className={`text-[11px] font-semibold shrink-0 ${
                                  t.status === 'active'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-700 dark:text-rose-400'
                                }`}
                              >
                                {t.status === 'active' ? 'Active' : 'Suspended'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  {terminals.filter((t) => t.branchId === b.branchId).length === 0 && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">No terminals registered yet.</p>
                  )}
                </div>
              </div>

              {(canEdit || canManage) && (
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openEditModal(b)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" /> Edit
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => setConfirmToggle(b)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                        b.status === 'active'
                          ? 'border-rose-300 dark:border-rose-800/70 text-rose-700 dark:text-rose-400 hover:bg-rose-100/70 dark:hover:bg-rose-950/40'
                          : 'border-emerald-300 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/40'
                      }`}
                    >
                      {b.status === 'active' ? 'Suspend' : 'Activate'}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/70 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <h3 className="text-base font-bold text-[#0F172A] dark:text-white border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              {editing ? `Edit ${editing.branchName}` : 'Register New Branch'}
            </h3>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Branch Name *
                </label>
                <input
                  type="text"
                  required
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  placeholder="e.g. Kumasi Adum Flagship"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">City</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Region</label>
                  <input
                    type="text"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Street Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Contact Number
                  </label>
                  <input
                    type="text"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Branch Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Branch Manager
                  </label>
                  <input
                    type="text"
                    value={managerName}
                    onChange={(e) => setManagerName(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Operating Hours
                  </label>
                  <input
                    type="text"
                    value={operatingHours}
                    onChange={(e) => setOperatingHours(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Storage Zones / Transfer Bins (comma-separated)
                </label>
                <input
                  type="text"
                  value={storageLocationsInput}
                  onChange={(e) => setStorageLocationsInput(e.target.value)}
                  placeholder="e.g. Main Sales Floor, Warehouse Bay A, Cold Room, Receiving Dock"
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                  Text labels for pick-up/put-away bins. To track stock per location and run internal transfers, create locations under Warehouses &amp; Locations.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Save Branch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Register POS Terminal Modal */}
      {terminalModalBranch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/70 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <div className="border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                Register POS Terminal — {terminalModalBranch.branchName}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Bind a counter register to {terminalModalBranch.branchName}. Counts toward your plan terminal limit.
              </p>
            </div>
            <form onSubmit={(e) => void handleCreateTerminal(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Terminal Name *
                </label>
                <input
                  type="text"
                  required
                  value={terminalName}
                  onChange={(e) => setTerminalName(e.target.value)}
                  placeholder="e.g. Counter 2 Express Lane"
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Device / Lane Label
                </label>
                <input
                  type="text"
                  value={terminalDeviceLabel}
                  onChange={(e) => setTerminalDeviceLabel(e.target.value)}
                  placeholder="e.g. Sunmi T2 Counter Desk"
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Selling Inventory Location
                </label>
                <select
                  value={terminalLocationId}
                  onChange={(e) => setTerminalLocationId(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="">Auto-resolve branch default location</option>
                  {inventoryLocations
                    .filter((l) => l.branchId === terminalModalBranch.branchId && l.status === 'active')
                    .map((loc) => (
                      <option key={loc.locationId} value={loc.locationId}>
                        {loc.name}
                      </option>
                    ))}
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Stock sold from this terminal is deducted from this location unless overridden.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setTerminalModalBranch(null)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
                >
                  {submitting ? 'Registering...' : 'Register Terminal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmToggle)}
        title={
          confirmToggle?.status === 'active' ? 'Suspend Branch Operations?' : 'Activate Branch?'
        }
        description={
          confirmToggle?.status === 'active'
            ? `Suspending ${confirmToggle?.branchName} signals staff that operations are paused for this location.`
            : `Reactivate ${confirmToggle?.branchName} for retail POS operations.`
        }
        confirmLabel={confirmToggle?.status === 'active' ? 'Suspend Branch' : 'Activate Branch'}
        destructive={confirmToggle?.status === 'active'}
        loading={submitting}
        onConfirm={() => void handleConfirmToggle()}
        onCancel={() => setConfirmToggle(null)}
      />
    </div>
  );
}
