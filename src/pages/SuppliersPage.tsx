import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Building,
  CheckCircle2,
  Clock,
  Edit2,
  FileText,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { computeApAgingReport, computeDaysAge } from '../lib/agingReports';
import { formatDateTime, formatMoney, timestampToDate } from '../lib/money';
import {
  createSupplier,
  deleteInactiveSupplier,
  updateSupplier,
} from '../services/operationsService';
import type { Supplier } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

type SupplierSegmentFilter = 'all' | 'owes_balance' | 'overdue_30' | 'active' | 'inactive';
type SupplierSortOption = 'balance_desc' | 'name_asc' | 'purchased_desc' | 'recent_po_desc';
type StatementRangePreset = 'last30' | 'last90' | 'thisYear' | 'allTime';

const STATEMENT_RANGE_LABELS: Record<StatementRangePreset, string> = {
  last30: 'Last 30 Days',
  last90: 'Last 90 Days',
  thisYear: 'This Year',
  allTime: 'All Time',
};

function resolveStatementStartDate(preset: StatementRangePreset): Date | null {
  const now = new Date();
  if (preset === 'allTime') return null;
  if (preset === 'thisYear') return new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
  const days = preset === 'last30' ? 30 : 90;
  return new Date(now.getTime() - days * 86_400_000);
}

export default function SuppliersPage() {
  const { organization, hasPermission, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { suppliers, purchases } = useCoreData();
  const { notify } = useToast();

  const canManage = hasPermission('suppliers.manage');
  const currency = organization?.currencySymbol || 'GH₵';

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [segmentFilter, setSegmentFilter] = useState<SupplierSegmentFilter>('all');
  const [sortBy, setSortBy] = useState<SupplierSortOption>('balance_desc');
  const [statementRange, setStatementRange] = useState<StatementRangePreset>('last90');
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Supplier | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [name, setName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [taxId, setTaxId] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');

  const supplierMetrics = useMemo(() => {
    const map = new Map<
      string,
      { orderCount: number; totalMinor: number; paidMinor: number; latestPoMs: number }
    >();
    for (const po of purchases) {
      const current = map.get(po.supplierId) || {
        orderCount: 0,
        totalMinor: 0,
        paidMinor: 0,
        latestPoMs: 0,
      };
      if (po.status !== 'rejected') {
        current.orderCount += 1;
        current.totalMinor += po.totalMinor;
        current.paidMinor += po.paidMinor;
        const ms = timestampToDate(po.createdAt).getTime();
        if (ms > current.latestPoMs) current.latestPoMs = ms;
      }
      map.set(po.supplierId, current);
    }
    return map;
  }, [purchases]);

  const supplierKpis = useMemo(() => {
    let activeCount = 0;
    let totalPurchasedMinor = 0;
    let totalBalanceDueMinor = 0;
    for (const sup of suppliers) {
      if (sup.status === 'active') activeCount += 1;
      const m = supplierMetrics.get(sup.supplierId);
      if (m) {
        totalPurchasedMinor += m.totalMinor;
        totalBalanceDueMinor += Math.max(0, m.totalMinor - m.paidMinor);
      }
    }
    return {
      total: suppliers.length,
      activeCount,
      totalPurchasedMinor,
      totalBalanceDueMinor,
    };
  }, [suppliers, supplierMetrics]);

  const apAging = useMemo(
    () => computeApAgingReport({ purchases, suppliers }),
    [purchases, suppliers]
  );

  const apBySupplierId = useMemo(
    () => new Map(apAging.rows.map((r) => [r.supplierId, r])),
    [apAging.rows]
  );

  const segmentCounts = useMemo(() => {
    let owes = 0;
    let overdue30 = 0;
    let active = 0;
    let inactive = 0;
    for (const s of suppliers) {
      const m = supplierMetrics.get(s.supplierId);
      const balance = m ? Math.max(0, m.totalMinor - m.paidMinor) : 0;
      const oldest = apBySupplierId.get(s.supplierId)?.buckets.oldestDays || 0;
      if (balance > 0) owes += 1;
      if (balance > 0 && oldest > 30) overdue30 += 1;
      if (s.status === 'active') active += 1;
      else inactive += 1;
    }
    return {
      all: suppliers.length,
      owes_balance: owes,
      overdue_30: overdue30,
      active,
      inactive,
    };
  }, [suppliers, supplierMetrics, apBySupplierId]);

  const filteredSuppliers = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const list = suppliers.filter((s) => {
      const m = supplierMetrics.get(s.supplierId);
      const balance = m ? Math.max(0, m.totalMinor - m.paidMinor) : 0;
      const oldest = apBySupplierId.get(s.supplierId)?.buckets.oldestDays || 0;

      if (segmentFilter === 'owes_balance' && balance <= 0) return false;
      if (segmentFilter === 'overdue_30' && !(balance > 0 && oldest > 30)) return false;
      if (segmentFilter === 'active' && s.status !== 'active') return false;
      if (segmentFilter === 'inactive' && s.status !== 'inactive') return false;

      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.contactPerson || '').toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q) ||
        (s.taxId || '').toLowerCase().includes(q) ||
        (s.address || '').toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      const ma = supplierMetrics.get(a.supplierId) || {
        orderCount: 0,
        totalMinor: 0,
        paidMinor: 0,
        latestPoMs: 0,
      };
      const mb = supplierMetrics.get(b.supplierId) || {
        orderCount: 0,
        totalMinor: 0,
        paidMinor: 0,
        latestPoMs: 0,
      };
      const balA = Math.max(0, ma.totalMinor - ma.paidMinor);
      const balB = Math.max(0, mb.totalMinor - mb.paidMinor);

      if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
      if (sortBy === 'purchased_desc') {
        return mb.totalMinor - ma.totalMinor || a.name.localeCompare(b.name);
      }
      if (sortBy === 'recent_po_desc') {
        return mb.latestPoMs - ma.latestPoMs || a.name.localeCompare(b.name);
      }
      return balB - balA || mb.totalMinor - ma.totalMinor || a.name.localeCompare(b.name);
    });
    return sorted;
  }, [suppliers, deferredSearch, segmentFilter, sortBy, supplierMetrics, apBySupplierId]);

  useEffect(() => {
    setPage(1);
  }, [deferredSearch, segmentFilter, sortBy]);

  const paginatedSuppliers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredSuppliers.slice(start, start + pageSize);
  }, [filteredSuppliers, page]);

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.supplierId === selectedSupplierId) || null,
    [suppliers, selectedSupplierId]
  );

  const selectedSupplierPurchases = useMemo(() => {
    if (!selectedSupplier) return [];
    const startDate = resolveStatementStartDate(statementRange);
    const startMs = startDate ? startDate.getTime() : 0;
    return purchases
      .filter((po) => {
        if (po.supplierId !== selectedSupplier.supplierId) return false;
        if (startDate && timestampToDate(po.createdAt).getTime() < startMs) return false;
        return true;
      })
      .sort(
        (a, b) => timestampToDate(b.createdAt).getTime() - timestampToDate(a.createdAt).getTime()
      );
  }, [purchases, selectedSupplier, statementRange]);

  const selectedSummary = useMemo(() => {
    if (!selectedSupplier) return null;
    const m = supplierMetrics.get(selectedSupplier.supplierId) || {
      orderCount: 0,
      totalMinor: 0,
      paidMinor: 0,
      latestPoMs: 0,
    };
    const balanceDueMinor = Math.max(0, m.totalMinor - m.paidMinor);
    const aging = apBySupplierId.get(selectedSupplier.supplierId) || null;
    return { ...m, balanceDueMinor, aging };
  }, [selectedSupplier, supplierMetrics, apBySupplierId]);

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setTaxId('');
    setStatus('active');
    setModalOpen(true);
  };

  const openEditModal = (sup: Supplier) => {
    setEditing(sup);
    setName(sup.name);
    setContactPerson(sup.contactPerson || '');
    setPhone(sup.phone || '');
    setEmail(sup.email || '');
    setAddress(sup.address || '');
    setTaxId(sup.taxId || '');
    setStatus(sup.status);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    if (name.trim().length < 2) {
      notify('error', 'Validation Error', 'Supplier name must be at least 2 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (editing) {
        await updateSupplier(editing.supplierId, organization.organizationId, {
          name: name.trim(),
          contactPerson: contactPerson.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          taxId: taxId.trim(),
          status,
        });
        notify('success', 'Supplier Updated', `${name.trim()} saved.`);
      } else {
        await createSupplier(organization.organizationId, {
          name: name.trim(),
          contactPerson: contactPerson.trim() || undefined,
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          address: address.trim() || undefined,
          taxId: taxId.trim() || undefined,
        });
        notify('success', 'Supplier Created', `${name.trim()} added to supplier directory.`);
      }
      setModalOpen(false);
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save supplier.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleStatus = async (sup: Supplier) => {
    if (!organization || !canManage) return;
    try {
      const nextStatus = sup.status === 'active' ? 'inactive' : 'active';
      await updateSupplier(sup.supplierId, organization.organizationId, { status: nextStatus });
      notify('info', 'Supplier Status Updated', `${sup.name} is now ${nextStatus}.`);
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to change status.');
    }
  };

  const handleConfirmDeleteSupplier = async () => {
    if (!organization || !deleteTarget) return;
    setDeleting(true);
    try {
      await deleteInactiveSupplier({
        supplierId: deleteTarget.supplierId,
        organizationId: organization.organizationId,
      });
      if (selectedSupplierId === deleteTarget.supplierId) {
        setSelectedSupplierId(null);
      }
      notify('success', 'Supplier Deleted', `"${deleteTarget.name}" permanently removed.`);
      setDeleteTarget(null);
    } catch (err) {
      notify(
        'error',
        'Delete Failed',
        err instanceof Error ? err.message : 'Unable to permanently delete supplier.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const segmentChips: Array<{ id: SupplierSegmentFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: segmentCounts.all },
    { id: 'owes_balance', label: 'Owes Balance', count: segmentCounts.owes_balance },
    { id: 'overdue_30', label: 'Overdue 30d+', count: segmentCounts.overdue_30 },
    { id: 'active', label: 'Active', count: segmentCounts.active },
    { id: 'inactive', label: 'Inactive', count: segmentCounts.inactive },
  ];

  const hasActiveFilters = search.trim() !== '' || segmentFilter !== 'all' || sortBy !== 'balance_desc';

  return (
    <div className="space-y-4">
      <PageHeader
        title="Suppliers"
        subtitle="Manage suppliers, statements, and amounts owed."
        breadcrumb="Purchases / Suppliers"
        icon={<Truck className="w-5 h-5" />}
        actions={
          canManage ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="group inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:from-[#1E40AF] hover:to-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Supplier
            </button>
          ) : undefined
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Registered Suppliers"
          value={supplierKpis.total}
          icon={<Truck className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Organization vendor directory"
        />
        <KpiCard
          title="Active Vendors"
          value={supplierKpis.activeCount}
          icon={<CheckCircle2 className="w-4 h-4" />}
          iconTone="teal"
          subtitle="Available on purchase orders"
        />
        <KpiCard
          title="Total Purchased"
          value={formatMoney(supplierKpis.totalPurchasedMinor, currency)}
          icon={<Banknote className="w-4 h-4" />}
          iconTone="navy"
          subtitle="Cumulative approved POs"
        />
        <KpiCard
          title="Payable Balance Due"
          value={formatMoney(supplierKpis.totalBalanceDueMinor, currency)}
          icon={<Wallet className="w-4 h-4" />}
          iconTone={supplierKpis.totalBalanceDueMinor > 0 ? 'warning' : 'success'}
          subtitle={`${segmentCounts.owes_balance} vendor(s) with open balance`}
        />
      </div>
      )}

      {/* AP Aging 4-Bucket Strip (clickable filter cards) */}
      {apAging.totals.totalMinor > 0 && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A] dark:text-white">
              <Clock className="w-4 h-4 text-[#F59E0B]" />
              <span>Accounts Payable Aging</span>
            </div>
            <span className="text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
              {apAging.rows.length} vendor(s) with open balance · Oldest: {apAging.totals.oldestDays}d
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <button
              type="button"
              onClick={() =>
                setSegmentFilter((prev) => (prev === 'owes_balance' ? 'all' : 'owes_balance'))
              }
              className={`text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${
 segmentFilter === 'owes_balance'
 ? 'border-[#2563EB] ring-1 ring-[#2563EB]/40 bg-blue-50/70 dark:bg-blue-950/30'
 : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] hover:border-[#2563EB]/50'
 }`}
            >
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">0–30 Days</p>
              <p className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-white mt-0.5">
                {formatMoney(apAging.totals.current0To30Minor, currency)}
              </p>
            </button>
            <button
              type="button"
              onClick={() =>
                setSegmentFilter((prev) => (prev === 'overdue_30' ? 'all' : 'overdue_30'))
              }
              className={`text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${
 segmentFilter === 'overdue_30'
 ? 'border-amber-500 ring-1 ring-amber-500/40 bg-amber-50/80 dark:bg-amber-950/30'
 : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] hover:border-amber-400/60'
 }`}
            >
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">31–60 Days</p>
              <p className="text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                {formatMoney(apAging.totals.days31To60Minor, currency)}
              </p>
            </button>
            <button
              type="button"
              onClick={() =>
                setSegmentFilter((prev) => (prev === 'overdue_30' ? 'all' : 'overdue_30'))
              }
              className={`text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${
 segmentFilter === 'overdue_30'
 ? 'border-orange-500 ring-1 ring-orange-500/40 bg-orange-50/80 dark:bg-orange-950/30'
 : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] hover:border-orange-400/60'
 }`}
            >
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">61–90 Days</p>
              <p className="text-sm font-bold tabular-nums text-orange-700 dark:text-orange-400 mt-0.5">
                {formatMoney(apAging.totals.days61To90Minor, currency)}
              </p>
            </button>
            <button
              type="button"
              onClick={() =>
                setSegmentFilter((prev) => (prev === 'overdue_30' ? 'all' : 'overdue_30'))
              }
              className={`text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${
                segmentFilter === 'overdue_30'
                  ? 'border-rose-500 ring-1 ring-rose-500/40 bg-rose-100/80 dark:bg-rose-950/50'
                  : 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 hover:border-rose-400'
              }`}
            >
              <p className="text-[11px] font-medium text-rose-800 dark:text-rose-200">90+ Days</p>
              <p className="text-sm font-bold tabular-nums text-[#DC2626] dark:text-red-400 mt-0.5">
                {formatMoney(apAging.totals.days90PlusMinor, currency)}
              </p>
            </button>
          </div>
        </div>
      )}

      {/* Search, Segment Chips & Sort */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by vendor name, contact, phone, email, tax ID, or address..."
              className="w-full pl-9 pr-8 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SupplierSortOption)}
            aria-label="Sort suppliers"
            className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="balance_desc">Balance Due (High–Low)</option>
            <option value="name_asc">Name (A–Z)</option>
            <option value="purchased_desc">Total Purchased (High–Low)</option>
            <option value="recent_po_desc">Most Recent PO</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {segmentChips.map((chip) => {
              const active = segmentFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setSegmentFilter(chip.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
 active
 ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
 : 'bg-[#F8FAFC] dark:bg-[#0B1320] text-slate-700 dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700 hover:border-[#2563EB]/50'
 }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`tabular-nums text-[10px] px-1 rounded ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {chip.count}
                  </span>
                </button>
              );
            })}
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSegmentFilter('all');
                setSortBy('balance_desc');
              }}
              className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </div>
      </div>

      {/* Directory & Statement Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div
          className={`bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden ${
 selectedSupplier ? 'lg:col-span-7' : 'lg:col-span-12'
 }`}
        >
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold">
                  <th className="py-2.5 px-4">Supplier</th>
                  <th className="py-2.5 px-4">Contact</th>
                  {!selectedSupplier && <th className="py-2.5 px-4">Tax ID / Address</th>}
                  <th className="py-2.5 px-4 text-right">Orders</th>
                  <th className="py-2.5 px-4 text-right">Purchased</th>
                  <th className="py-2.5 px-4 text-right">Balance Due</th>
                  <th className="py-2.5 px-4">Status</th>
                  {canManage && <th className="py-2.5 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                {filteredSuppliers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={(canManage ? 8 : 7) - (selectedSupplier ? 1 : 0)}
                      className="py-10 px-4"
                    >
                      <EmptyState
                        icon={<Truck className="w-5 h-5" />}
                        title="No suppliers found"
                        description="No vendors match your current search or filter."
                      />
                    </td>
                  </tr>
                ) : (
                  paginatedSuppliers.map((sup) => {
                    const m = supplierMetrics.get(sup.supplierId) || {
                      orderCount: 0,
                      totalMinor: 0,
                      paidMinor: 0,
                      latestPoMs: 0,
                    };
                    const balanceDue = Math.max(0, m.totalMinor - m.paidMinor);
                    const aging = apBySupplierId.get(sup.supplierId);
                    const isSelected = selectedSupplierId === sup.supplierId;
                    return (
                      <tr
                        key={sup.supplierId}
                        data-active={isSelected ? 'true' : undefined}
                        aria-selected={isSelected}
                        onClick={() =>
                          setSelectedSupplierId((prev) =>
                            prev === sup.supplierId ? null : sup.supplierId
                          )
                        }
                        className={`cursor-pointer transition-colors ${
 isSelected
 ? 'bg-blue-50/70 dark:bg-blue-950/30'
 : 'hover:bg-[#F8FAFC]/80 dark:hover:bg-slate-800/50'
 }`}
                      >
                        <td className="py-2.5 px-4">
                          <p className="font-semibold text-[#0F172A] dark:text-white">{sup.name}</p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
                            {m.latestPoMs > 0
                              ? `Last PO ${formatDateTime(m.latestPoMs)}`
                              : `Added ${formatDateTime(sup.createdAt)}`}
                          </p>
                        </td>
                        <td className="py-2.5 px-4">
                          <p className="text-slate-800 dark:text-slate-200">
                            {sup.contactPerson || '—'}
                          </p>
                          <div className="flex flex-col text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 space-y-0.5">
                            {sup.phone && (
                              <span className="inline-flex items-center gap-1 font-mono">
                                <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />{' '}
                                {sup.phone}
                              </span>
                            )}
                            {sup.email && (
                              <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                                <Mail className="w-3 h-3 text-[#2563EB] dark:text-blue-400 shrink-0" />{' '}
                                {sup.email}
                              </span>
                            )}
                          </div>
                        </td>
                        {!selectedSupplier && (
                          <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400">
                            <p className="font-mono text-slate-800 dark:text-slate-200">
                              {sup.taxId || '—'}
                            </p>
                            <p className="truncate max-w-[200px]">{sup.address || '—'}</p>
                          </td>
                        )}
                        <td className="py-2.5 px-4 text-right tabular-nums text-slate-800 dark:text-slate-200">
                          {m.orderCount}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[#0F172A] dark:text-white font-medium">
                          {formatMoney(m.totalMinor, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">
                          <span
                            className={
                              balanceDue > 0
                                ? aging && aging.buckets.oldestDays > 30
                                  ? 'text-rose-700 dark:text-rose-400 font-semibold'
                                  : 'text-amber-700 dark:text-amber-400 font-semibold'
                                : 'text-slate-500 dark:text-slate-400'
                            }
                          >
                            {formatMoney(balanceDue, currency)}
                          </span>
                          {balanceDue > 0 && aging && (
                            <p className="text-[10px] text-rose-700 dark:text-rose-400 mt-0.5">
                              Oldest {aging.buckets.oldestDays}d
                              {aging.nearestDueDate ? ` · Due ${aging.nearestDueDate}` : ''}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <StatusBadge tone={sup.status === 'active' ? 'success' : 'neutral'}>
                            {sup.status}
                          </StatusBadge>
                        </td>
                        {canManage && (
                          <td
                            className="py-2.5 px-4 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditModal(sup)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 cursor-pointer"
                                title="Edit supplier"
                              >
                                <Edit2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void toggleStatus(sup)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2 py-1 text-[11px] cursor-pointer"
                              >
                                {sup.status === 'active' ? 'Deactivate' : 'Activate'}
                              </button>
                              {sup.status === 'inactive' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (balanceDue > 0) {
                                      notify(
                                        'error',
                                        'Unpaid Balance',
                                        `Settle ${formatMoney(balanceDue, currency)} payable balance before deleting "${sup.name}".`
                                      );
                                      return;
                                    }
                                    setDeleteTarget(sup);
                                  }}
                                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                                  title="Delete Supplier Permanently"
                                  aria-label={`Delete supplier ${sup.name} permanently`}
                                >
                                  <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {paginatedSuppliers.map((sup) => {
              const m = supplierMetrics.get(sup.supplierId) || { orderCount: 0, totalMinor: 0, paidMinor: 0, latestPoMs: 0 };
              const balanceDue = Math.max(0, m.totalMinor - m.paidMinor);
              return (
                <div key={sup.supplierId} onClick={() => setSelectedSupplierId((prev) => (prev === sup.supplierId ? null : sup.supplierId))} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-[#0F172A] dark:text-white truncate">{sup.name}</p>
                      <p className="text-[11px] text-slate-500">{sup.contactPerson || sup.phone || '—'}</p>
                    </div>
                    <StatusBadge tone={sup.status === 'active' ? 'success' : 'neutral'}>{sup.status}</StatusBadge>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-slate-600 dark:text-slate-300">
                      Due: <strong className={balanceDue > 0 ? 'text-amber-600' : ''}>{formatMoney(balanceDue, currency)}</strong> · {m.orderCount} POs
                    </span>
                    {canManage && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); openEditModal(sup); }} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-[11px] font-semibold">Edit</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <TablePagination
            page={page}
            pageSize={pageSize}
            totalItems={filteredSuppliers.length}
            onPageChange={setPage}
          />
        </div>

        {/* Sticky Vendor Payable Statement Panel */}
        {selectedSupplier && selectedSummary && (
          <div className="lg:col-span-5 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3.5 lg:sticky lg:top-20">
            <div className="flex items-start justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-white truncate">
                    {selectedSupplier.name}
                  </h3>
                  <StatusBadge tone={selectedSupplier.status === 'active' ? 'success' : 'neutral'}>
                    {selectedSupplier.status}
                  </StatusBadge>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedSupplier.contactPerson || 'No contact person'}
                  {selectedSupplier.taxId ? ` · TIN ${selectedSupplier.taxId}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSupplierId(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close supplier statement"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
              {selectedSupplier.phone && (
                <span className="inline-flex items-center gap-1 font-mono">
                  <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  {selectedSupplier.phone}
                </span>
              )}
              {selectedSupplier.email && (
                <span className="inline-flex items-center gap-1">
                  <Mail className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />
                  {selectedSupplier.email}
                </span>
              )}
              {selectedSupplier.address && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-slate-400" />
                  {selectedSupplier.address}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-2.5">
                <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  Total Purchased
                </p>
                <p className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-white mt-0.5">
                  {formatMoney(selectedSummary.totalMinor, currency)}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                  {selectedSummary.orderCount} PO(s)
                </p>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-2.5">
                <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  Total Paid
                </p>
                <p className="text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {formatMoney(selectedSummary.paidMinor, currency)}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                  Settled to date
                </p>
              </div>
              <div
                className={`rounded-xl border p-2.5 ${
 selectedSummary.balanceDueMinor > 0
 ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30'
 : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]'
 }`}
              >
                <p className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                  Balance Due
                </p>
                <p
                  className={`text-sm font-bold tabular-nums mt-0.5 ${
 selectedSummary.balanceDueMinor > 0
 ? 'text-amber-700 dark:text-amber-400'
 : 'text-[#0F172A] dark:text-white'
 }`}
                >
                  {formatMoney(selectedSummary.balanceDueMinor, currency)}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                  {selectedSummary.aging
                    ? `${selectedSummary.aging.openPoCount} open PO(s)`
                    : 'All settled'}
                </p>
              </div>
              <div
                className={`rounded-xl border p-2.5 ${
 selectedSummary.aging && selectedSummary.aging.buckets.oldestDays > 30
 ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30'
 : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]'
 }`}
              >
                <p className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                  Oldest Open Payable
                </p>
                <p
                  className={`text-sm font-bold tabular-nums mt-0.5 ${
 selectedSummary.aging && selectedSummary.aging.buckets.oldestDays > 30
 ? 'text-rose-700 dark:text-rose-400'
 : 'text-[#0F172A] dark:text-white'
 }`}
                >
                  {selectedSummary.aging ? `${selectedSummary.aging.buckets.oldestDays}d` : '—'}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                  {selectedSummary.aging?.nearestDueDate
                    ? `Due ${selectedSummary.aging.nearestDueDate}`
                    : selectedSummary.aging?.oldestPurchaseNumber || 'No overdue PO'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] font-bold text-[#0F172A] dark:text-white">
                Purchase &amp; Payable History
              </span>
              <select
                value={statementRange}
                onChange={(e) => setStatementRange(e.target.value as StatementRangePreset)}
                aria-label="Statement date range"
                className="px-2.5 py-1 text-[11px] font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                {(Object.keys(STATEMENT_RANGE_LABELS) as StatementRangePreset[]).map((key) => (
                  <option key={key} value={key}>
                    {STATEMENT_RANGE_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white/70 dark:bg-[#0B1320]/60">
              {selectedSupplierPurchases.length === 0 ? (
                <p className="p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                  No purchase orders recorded in {STATEMENT_RANGE_LABELS[statementRange].toLowerCase()}.
                </p>
              ) : (
                selectedSupplierPurchases.map((po) => {
                  const poBalance =
                    po.status === 'rejected' ? 0 : Math.max(0, po.totalMinor - po.paidMinor);
                  const baseDate =
                    po.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(po.dueDate.slice(0, 10))
                      ? new Date(`${po.dueDate.slice(0, 10)}T00:00:00Z`)
                      : timestampToDate(po.createdAt);
                  const ageDays =
                    poBalance > 0 && po.status !== 'draft' ? computeDaysAge(baseDate, new Date()) : 0;
                  const isOverdue = poBalance > 0 && ageDays > 30;
                  return (
                    <div key={po.purchaseId} className="p-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#0F172A] dark:text-white">
                          {po.purchaseNumber}
                        </span>
                        <StatusBadge
                          tone={
                            po.status === 'received'
                              ? 'success'
                              : po.status === 'rejected'
                                ? 'danger'
                                : po.status === 'draft'
                                  ? 'neutral'
                                  : 'warning'
                          }
                        >
                          {po.status.replace('_', ' ')}
                        </StatusBadge>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        <span>{formatDateTime(po.createdAt)}</span>
                        {po.dueDate && <span>Due {po.dueDate}</span>}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums pt-0.5">
                        <span className="text-slate-600 dark:text-slate-300">
                          Total {formatMoney(po.totalMinor, currency)} · Paid{' '}
                          {formatMoney(po.paidMinor, currency)}
                        </span>
                        <span
                          className={
                            poBalance > 0
                              ? isOverdue
                                ? 'font-bold text-rose-700 dark:text-rose-400'
                                : 'font-bold text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400 font-medium'
                          }
                        >
                          {poBalance > 0
                            ? `Due ${formatMoney(poBalance, currency)}${ageDays > 0 ? ` (${ageDays}d)` : ''}`
                            : 'Settled'}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {canManage && (
              <div className="flex items-center justify-end gap-2 pt-1 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => openEditModal(selectedSupplier)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                  Edit Profile
                </button>
                <button
                  type="button"
                  onClick={() => void toggleStatus(selectedSupplier)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  {selectedSupplier.status === 'active' ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/70 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                <Building className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
              </span>
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                {editing ? 'Edit Supplier Profile' : 'Register New Supplier'}
              </h3>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Supplier / Company Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                  placeholder="e.g. Accra Wholesale Distributors Ltd."
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Contact Person
                  </label>
                  <input
                    type="text"
                    value={contactPerson}
                    onChange={(e) => setContactPerson(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                    placeholder="Account Rep Name"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                    placeholder="+233 ..."
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                    placeholder="orders@supplier.com"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tax ID / TIN
                  </label>
                  <input
                    type="text"
                    value={taxId}
                    onChange={(e) => setTaxId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                    placeholder="C00..."
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Warehouse / Office Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                  placeholder="Street, city, region"
                />
              </div>

              {editing && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Saving...' : editing ? 'Save Changes' : 'Create Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        destructive
        loading={deleting}
        confirmLabel="Delete Permanently"
        title={deleteTarget ? `Permanently Delete "${deleteTarget.name}"?` : 'Delete Supplier?'}
        description={
          deleteTarget
            ? (() => {
                const orderCount = supplierMetrics.get(deleteTarget.supplierId)?.orderCount || 0;
                return `This will permanently remove "${deleteTarget.name}" from your supplier directory${
                  orderCount > 0
                    ? ` (its ${orderCount} historical purchase order(s) remain preserved)`
                    : ''
                }. This action cannot be undone.`;
              })()
            : ''
        }
        onConfirm={() => void handleConfirmDeleteSupplier()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
