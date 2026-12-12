import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Building,
  CheckCircle2,
  Clock,
  Edit2,
  Mail,
  Phone,
  Plus,
  Search,
  Trash2,
  Truck,
  Wallet,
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
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { computeApAgingReport } from '../lib/agingReports';
import { formatDateTime, formatMoney } from '../lib/money';
import {
  createSupplier,
  deleteInactiveSupplier,
  updateSupplier,
} from '../services/operationsService';
import type { Supplier } from '../types/pos';

export default function SuppliersPage() {
  const { organization, hasPermission } = useAuth();
  const { suppliers, purchases } = useData();
  const { notify } = useToast();

  const canManage = hasPermission('suppliers.manage');
  const currency = organization?.currencySymbol || 'GH₵';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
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
    const map = new Map<string, { orderCount: number; totalMinor: number; paidMinor: number }>();
    for (const po of purchases) {
      const current = map.get(po.supplierId) || { orderCount: 0, totalMinor: 0, paidMinor: 0 };
      if (po.status !== 'rejected') {
        current.orderCount += 1;
        current.totalMinor += po.totalMinor;
        current.paidMinor += po.paidMinor;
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

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.contactPerson || '').toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q)
      );
    });
  }, [suppliers, search, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  const paginatedSuppliers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredSuppliers.slice(start, start + pageSize);
  }, [filteredSuppliers, page]);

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

  return (
    <div className="space-y-4">
      <PageHeader
        title="Suppliers Directory"
        subtitle="Manage wholesale vendors, tax references, and purchase payable balances."
        breadcrumb="Procurement / Suppliers"
        icon={<Truck className="w-5 h-5" />}
        actions={
          canManage ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="group inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:from-[#1E40AF] hover:to-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 enterprise-swing" />
              Add Supplier
            </button>
          ) : undefined
        }
      />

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
          subtitle="Outstanding vendor balance"
        />
      </div>

      {/* AP Aging 4-Bucket Strip (only shown when open payables exist) */}
      {apAging.totals.totalMinor > 0 && (
        <div className="api-glass-card p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#172033] dark:text-white">
              <Clock className="w-4 h-4 text-[#F59E0B]" />
              <span>Accounts Payable Aging</span>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {apAging.rows.length} vendor(s) with open balance · Oldest: {apAging.totals.oldestDays}d
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] px-3 py-2">
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">0–30 Days</p>
              <p className="text-sm font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                {formatMoney(apAging.totals.current0To30Minor, currency)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] px-3 py-2">
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">31–60 Days</p>
              <p className="text-sm font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                {formatMoney(apAging.totals.days31To60Minor, currency)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] px-3 py-2">
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">61–90 Days</p>
              <p className="text-sm font-bold font-mono tabular-nums text-orange-700 dark:text-orange-400 mt-0.5">
                {formatMoney(apAging.totals.days61To90Minor, currency)}
              </p>
            </div>
            <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-2">
              <p className="text-[11px] font-medium text-rose-800 dark:text-rose-200">90+ Days</p>
              <p className="text-sm font-bold font-mono tabular-nums text-[#DC2626] dark:text-red-400 mt-0.5">
                {formatMoney(apAging.totals.days90PlusMinor, currency)}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="api-glass-card p-3.5 flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by vendor name, contact person, phone, or email..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
          className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active Only</option>
          <option value="inactive">Inactive Only</option>
        </select>
      </div>

      {/* Directory Table */}
      <div className="api-glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="api-glass-header-strip text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold">
                <th className="py-2.5 px-4">Supplier</th>
                <th className="py-2.5 px-4">Contact</th>
                <th className="py-2.5 px-4">Tax ID / Address</th>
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
                  <td colSpan={canManage ? 8 : 7} className="py-10 px-4">
                    <EmptyState
                      icon={<Truck className="w-5 h-5" />}
                      title="No suppliers found"
                      description="No vendors match your current search or status filter."
                    />
                  </td>
                </tr>
              ) : (
                paginatedSuppliers.map((sup) => {
                  const m = supplierMetrics.get(sup.supplierId) || {
                    orderCount: 0,
                    totalMinor: 0,
                    paidMinor: 0,
                  };
                  const balanceDue = Math.max(0, m.totalMinor - m.paidMinor);
                  return (
                    <tr key={sup.supplierId} className="hover:bg-[#F5F7FB]/80 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="py-2.5 px-4">
                        <p className="font-semibold text-[#172033] dark:text-white">{sup.name}</p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
                          Added {formatDateTime(sup.createdAt)}
                        </p>
                      </td>
                      <td className="py-2.5 px-4">
                        <p className="text-slate-800 dark:text-slate-200">{sup.contactPerson || '—'}</p>
                        <div className="flex flex-col text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 space-y-0.5">
                          {sup.phone && (
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" /> {sup.phone}
                            </span>
                          )}
                          {sup.email && (
                            <span className="inline-flex items-center gap-1">
                              <Mail className="w-3 h-3 text-[#2563EB] dark:text-blue-400" /> {sup.email}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400">
                        <p className="font-mono text-slate-800 dark:text-slate-200">{sup.taxId || '—'}</p>
                        <p className="truncate max-w-[200px]">{sup.address || '—'}</p>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {m.orderCount}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#172033] dark:text-white font-medium">
                        {formatMoney(m.totalMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        <span
                          className={
                            balanceDue > 0
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          {formatMoney(balanceDue, currency)}
                        </span>
                        {balanceDue > 0 && apBySupplierId.get(sup.supplierId) && (
                          <p className="text-[10px] text-rose-700 dark:text-rose-400 mt-0.5">
                            Oldest {apBySupplierId.get(sup.supplierId)!.buckets.oldestDays}d
                            {apBySupplierId.get(sup.supplierId)!.nearestDueDate
                              ? ` · Due ${apBySupplierId.get(sup.supplierId)!.nearestDueDate}`
                              : ''}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        <StatusBadge tone={sup.status === 'active' ? 'success' : 'neutral'}>
                          {sup.status}
                        </StatusBadge>
                      </td>
                      {canManage && (
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditModal(sup)}
                              className="api-pill-btn p-1.5 cursor-pointer"
                              title="Edit supplier"
                            >
                              <Edit2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void toggleStatus(sup)}
                              className="api-pill-btn px-2.5 py-1 text-xs cursor-pointer"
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
                                className="api-pill-btn p-1.5 border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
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
        <TablePagination
          page={page}
          pageSize={pageSize}
          totalItems={filteredSuppliers.length}
          onPageChange={setPage}
        />
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-lg w-full p-6 shadow-2xl">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <span className="api-medallion w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                <Building className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
              </span>
              <h3 className="text-base font-bold text-[#172033] dark:text-white">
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
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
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
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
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
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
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
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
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
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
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
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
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
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                  className="api-pill-btn px-4 py-2 text-sm cursor-pointer"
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
