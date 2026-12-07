import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Banknote,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  PackageCheck,
  Plus,
  Printer,
  Search,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react';
import { PrintOptionsModal } from '../components/PrintOptionsModal';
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
import { isProductAvailableAtBranch } from '../lib/barcode';
import { formatDateTime, formatMoney, toMinorUnits } from '../lib/money';
import {
  createPurchaseOrder,
  createSupplier,
  fetchPurchaseItems,
  updatePurchaseWorkflow,
} from '../services/operationsService';
import type { Purchase, PurchaseItem } from '../types/pos';

interface DraftLine {
  productId: string;
  productName: string;
  quantity: number;
  unitCostStr: string;
  discountStr: string;
  taxStr: string;
}

export default function PurchasesPage() {
  const { organization, authorizedBranches, activeBranchId, hasPermission } = useAuth();
  const { purchases, suppliers, products } = useData();
  const { notify } = useToast();

  const canCreate = hasPermission('purchases.create');
  const canApprove = hasPermission('purchases.approve');
  const canManageSuppliers = hasPermission('suppliers.manage');
  const currency = organization?.currencySymbol || 'GH₵';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [createOpen, setCreateOpen] = useState(false);
  const [poBranchId, setPoBranchId] = useState(activeBranchId);
  const [supplierId, setSupplierId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [showQuickSupplier, setShowQuickSupplier] = useState(false);
  const [quickSupplierName, setQuickSupplierName] = useState('');
  const [quickSupplierPhone, setQuickSupplierPhone] = useState('');
  const [savingSupplier, setSavingSupplier] = useState(false);

  const [selectedPurchaseId, setSelectedPurchaseId] = useState<string | null>(null);
  const [detailPo, setDetailPo] = useState<Purchase | null>(null);
  const [detailItems, setDetailItems] = useState<PurchaseItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [paymentModalPo, setPaymentModalPo] = useState<Purchase | null>(null);
  const [paymentAmountStr, setPaymentAmountStr] = useState('');
  const [printPoOpen, setPrintPoOpen] = useState(false);

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of authorizedBranches) map.set(b.branchId, `${b.branchCode} · ${b.branchName}`);
    return map;
  }, [authorizedBranches]);

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.status === 'active'),
    [suppliers]
  );

  const activeProducts = useMemo(() => {
    const targetBranch = poBranchId || activeBranchId;
    return products.filter((p) => isProductAvailableAtBranch(p, targetBranch));
  }, [products, poBranchId, activeBranchId]);

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchases.filter((po) => {
      if (statusFilter !== 'all' && po.status !== statusFilter) return false;
      if (branchFilter !== 'all' && po.branchId !== branchFilter) return false;
      if (!q) return true;
      return (
        po.purchaseNumber.toLowerCase().includes(q) ||
        (po.supplierName || '').toLowerCase().includes(q) ||
        (po.invoiceNumber || '').toLowerCase().includes(q)
      );
    });
  }, [purchases, search, statusFilter, branchFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, branchFilter]);

  const paginatedPurchases = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredPurchases.slice(start, start + pageSize);
  }, [filteredPurchases, page]);

  const purchaseKpis = useMemo(() => {
    let pendingOrApproved = 0;
    let receivedCount = 0;
    let totalSpendMinor = 0;
    let balanceDueMinor = 0;
    for (const po of filteredPurchases) {
      if (po.status === 'pending_approval' || po.status === 'approved') {
        pendingOrApproved += 1;
      }
      if (po.status === 'received') receivedCount += 1;
      if (po.status !== 'rejected') {
        totalSpendMinor += po.totalMinor;
        balanceDueMinor += Math.max(0, po.totalMinor - po.paidMinor);
      }
    }
    return {
      totalCount: filteredPurchases.length,
      pendingOrApproved,
      receivedCount,
      totalSpendMinor,
      balanceDueMinor,
    };
  }, [filteredPurchases]);

  const openCreateModal = () => {
    const targetBranch = activeBranchId || authorizedBranches[0]?.branchId || '';
    setPoBranchId(targetBranch);
    setSupplierId(activeSuppliers[0]?.supplierId || '');
    setInvoiceNumber('');
    setShowQuickSupplier(activeSuppliers.length === 0 && canManageSuppliers);
    setQuickSupplierName('');
    setQuickSupplierPhone('');
    const branchProds = products.filter((p) => isProductAvailableAtBranch(p, targetBranch));
    const firstProd = branchProds[0];
    setLines(
      firstProd
        ? [
            {
              productId: firstProd.productId,
              productName: firstProd.name,
              quantity: 10,
              unitCostStr: (firstProd.costPriceMinor / 100).toFixed(2),
              discountStr: '0.00',
              taxStr: '0.00',
            },
          ]
        : []
    );
    setCreateOpen(true);
  };

  const handleQuickCreateSupplier = async () => {
    if (!organization) return;
    const cleanName = quickSupplierName.trim();
    if (cleanName.length < 2) {
      notify('error', 'Supplier Name Required', 'Enter at least 2 characters for supplier name.');
      return;
    }
    setSavingSupplier(true);
    try {
      const newId = await createSupplier(organization.organizationId, {
        name: cleanName,
        phone: quickSupplierPhone.trim() || undefined,
      });
      setSupplierId(newId);
      setShowQuickSupplier(false);
      setQuickSupplierName('');
      setQuickSupplierPhone('');
      notify('success', 'Supplier Added', `${cleanName} is ready for this purchase order.`);
    } catch (err) {
      notify('error', 'Add Supplier Failed', err instanceof Error ? err.message : 'Unable to add supplier.');
    } finally {
      setSavingSupplier(false);
    }
  };

  const addDraftLine = () => {
    if (activeProducts.length === 0) return;
    const prod = activeProducts[0];
    setLines((prev) => [
      ...prev,
      {
        productId: prod.productId,
        productName: prod.name,
        quantity: 1,
        unitCostStr: (prod.costPriceMinor / 100).toFixed(2),
        discountStr: '0.00',
        taxStr: '0.00',
      },
    ]);
  };

  const updateLineProduct = (idx: number, prodId: string) => {
    const prod = activeProducts.find((p) => p.productId === prodId);
    if (!prod) return;
    setLines((prev) =>
      prev.map((l, i) =>
        i === idx
          ? {
              ...l,
              productId: prod.productId,
              productName: prod.name,
              unitCostStr: (prod.costPriceMinor / 100).toFixed(2),
            }
          : l
      )
    );
  };

  const draftSummary = useMemo(() => {
    let subtotal = 0;
    let discount = 0;
    let tax = 0;
    for (const l of lines) {
      subtotal += Math.max(1, l.quantity) * Math.max(0, toMinorUnits(l.unitCostStr));
      discount += Math.max(0, toMinorUnits(l.discountStr));
      tax += Math.max(0, toMinorUnits(l.taxStr));
    }
    return {
      subtotal,
      discount,
      tax,
      total: Math.max(0, subtotal - discount + tax),
    };
  }, [lines]);

  const handleCreatePo = async (submitForApproval: boolean) => {
    if (!organization) return;
    if (!poBranchId) {
      notify('error', 'Missing Branch', 'Select a destination branch.');
      return;
    }
    const sup = suppliers.find((s) => s.supplierId === supplierId);
    if (!sup) {
      notify('error', 'Missing Supplier', 'Select a supplier before creating the PO.');
      return;
    }
    if (lines.length === 0) {
      notify('error', 'Empty Order', 'Add at least one line item.');
      return;
    }

    setSubmitting(true);
    try {
      await createPurchaseOrder({
        organizationId: organization.organizationId,
        branchId: poBranchId,
        supplierId: sup.supplierId,
        supplierName: sup.name,
        invoiceNumber: invoiceNumber.trim() || undefined,
        submitForApproval,
        items: lines.map((l) => ({
          productId: l.productId,
          productName: l.productName,
          quantity: Math.max(1, Math.round(l.quantity)),
          unitCostMinor: Math.max(0, toMinorUnits(l.unitCostStr)),
          discountMinor: Math.max(0, toMinorUnits(l.discountStr)),
          taxMinor: Math.max(0, toMinorUnits(l.taxStr)),
        })),
      });
      notify(
        'success',
        submitForApproval ? 'PO Submitted' : 'Draft PO Created',
        `Purchase order for ${sup.name} recorded.`
      );
      setCreateOpen(false);
    } catch (err) {
      notify('error', 'Create PO Failed', err instanceof Error ? err.message : 'Error creating PO.');
    } finally {
      setSubmitting(false);
    }
  };

  const openPoDetail = async (po: Purchase) => {
    if (!organization) return;
    setDetailPo(po);
    setLoadingItems(true);
    try {
      const items = await fetchPurchaseItems(po.purchaseId, organization.organizationId);
      setDetailItems(items);
    } catch (err) {
      notify('error', 'Load Error', err instanceof Error ? err.message : 'Unable to load PO items.');
    } finally {
      setLoadingItems(false);
    }
  };

  const handleWorkflow = async (
    po: Purchase,
    action: 'submit' | 'approve' | 'reject' | 'receive'
  ) => {
    if (!organization) return;
    setSubmitting(true);
    try {
      await updatePurchaseWorkflow({
        purchaseId: po.purchaseId,
        organizationId: organization.organizationId,
        branchId: po.branchId,
        action,
      });
      notify('success', 'Purchase Order Updated', `${po.purchaseNumber} action: ${action}`);
      setDetailPo(null);
    } catch (err) {
      notify('error', 'Action Failed', err instanceof Error ? err.message : 'Failed to update PO.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !paymentModalPo) return;
    const addedMinor = toMinorUnits(paymentAmountStr);
    if (addedMinor <= 0) {
      notify('error', 'Invalid Amount', 'Enter a positive payment amount.');
      return;
    }
    const currentPaid = Math.max(0, Math.round(Number(paymentModalPo.paidMinor || 0)));
    const nextPaid = Math.min(paymentModalPo.totalMinor, currentPaid + addedMinor);
    setSubmitting(true);
    try {
      await updatePurchaseWorkflow({
        purchaseId: paymentModalPo.purchaseId,
        organizationId: organization.organizationId,
        branchId: paymentModalPo.branchId,
        action: 'record_payment',
        paidMinor: nextPaid,
      });
      notify(
        'success',
        'Supplier Payment Recorded',
        `${formatMoney(addedMinor, currency)} applied to ${paymentModalPo.purchaseNumber}.`
      );
      setPaymentModalPo(null);
    } catch (err) {
      notify('error', 'Payment Failed', err instanceof Error ? err.message : 'Failed to save payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const statusTone = (
    status: Purchase['status']
  ): 'success' | 'blue' | 'warning' | 'danger' | 'neutral' => {
    switch (status) {
      case 'received':
        return 'success';
      case 'approved':
        return 'blue';
      case 'pending_approval':
        return 'warning';
      case 'rejected':
        return 'danger';
      default:
        return 'neutral';
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Purchases & Goods Receiving"
        subtitle="Issue branch purchase orders, approve supplier invoices, and atomically receive goods into stock."
        breadcrumb="Procurement / Purchase Orders"
        icon={<ClipboardList className="w-5 h-5" />}
        actions={
          canCreate ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              New Purchase Order
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Purchase Orders"
          value={purchaseKpis.totalCount}
          icon={<ClipboardList className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Filtered procurement orders"
        />
        <KpiCard
          title="In Approval / Transit"
          value={purchaseKpis.pendingOrApproved}
          icon={<Clock className="w-4 h-4" />}
          iconTone={purchaseKpis.pendingOrApproved > 0 ? 'warning' : 'navy'}
          subtitle="Awaiting approval or receipt"
        />
        <KpiCard
          title="Goods Received"
          value={purchaseKpis.receivedCount}
          icon={<PackageCheck className="w-4 h-4" />}
          iconTone="teal"
          subtitle="Posted to branch inventory"
        />
        <KpiCard
          title="Payable Balance Due"
          value={formatMoney(purchaseKpis.balanceDueMinor, currency)}
          icon={<Banknote className="w-4 h-4" />}
          iconTone={purchaseKpis.balanceDueMinor > 0 ? 'warning' : 'navy'}
          subtitle={`of ${formatMoney(purchaseKpis.totalSpendMinor, currency)} ordered`}
        />
      </div>

      {/* Filters */}
      <div className="api-glass-card p-3 flex flex-col md:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search PO number, supplier, or invoice..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
          />
        </div>
        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
        >
          <option value="all">All Authorized Branches</option>
          {authorizedBranches.map((b) => (
            <option key={b.branchId} value={b.branchId}>
              {b.branchCode} — {b.branchName}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
        >
          <option value="all">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="pending_approval">Pending Approval</option>
          <option value="approved">Approved (Awaiting Receipt)</option>
          <option value="received">Received</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>

      {/* PO Table */}
      <div className="api-glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="api-glass-header-strip text-xs font-semibold text-slate-700 dark:text-slate-200">
              <tr>
                <th className="py-2.5 px-4">PO Number</th>
                <th className="py-2.5 px-4">Supplier / Invoice</th>
                <th className="py-2.5 px-4">Branch</th>
                <th className="py-2.5 px-4 text-right">Total</th>
                <th className="py-2.5 px-4 text-right">Paid</th>
                <th className="py-2.5 px-4 text-right">Balance</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
              {filteredPurchases.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 px-4">
                    <EmptyState
                      icon={<ClipboardList className="w-5 h-5" />}
                      title="No purchase orders found"
                      description="No purchase orders match the selected branch, status, or search filter."
                    />
                  </td>
                </tr>
              ) : (
                paginatedPurchases.map((po) => {
                  const balance = Math.max(0, po.totalMinor - po.paidMinor);
                  const isRowActive =
                    detailPo?.purchaseId === po.purchaseId ||
                    paymentModalPo?.purchaseId === po.purchaseId ||
                    selectedPurchaseId === po.purchaseId;
                  return (
                    <tr
                      key={po.purchaseId}
                      data-active={isRowActive ? 'true' : undefined}
                      aria-selected={isRowActive}
                      onClick={() => setSelectedPurchaseId(po.purchaseId)}
                      className="cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <p className="font-mono font-semibold text-[#172033] dark:text-white">
                          {po.purchaseNumber}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                          {formatDateTime(po.createdAt)}
                        </p>
                      </td>
                      <td className="py-2.5 px-4">
                        <p className="font-semibold text-[#172033] dark:text-white">
                          {po.supplierName || po.supplierId}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                          Inv: {po.invoiceNumber || '—'}
                        </p>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 dark:text-slate-200">
                        {branchMap.get(po.branchId) || po.branchId}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-white">
                        {formatMoney(po.totalMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                        {formatMoney(po.paidMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        <span
                          className={
                            balance > 0
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-slate-600 dark:text-slate-300'
                          }
                        >
                          {formatMoney(balance, currency)}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 capitalize">
                        <StatusBadge tone={statusTone(po.status)}>
                          {po.status.replace('_', ' ')}
                        </StatusBadge>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openPoDetail(po)}
                            className="api-pill-btn p-1.5 cursor-pointer"
                            title="Inspect PO"
                          >
                            <Eye className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          </button>
                          {po.status === 'draft' && canCreate && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => void handleWorkflow(po, 'submit')}
                              className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/20 whitespace-nowrap shrink-0 transition-all cursor-pointer"
                            >
                              Submit
                            </button>
                          )}
                          {po.status === 'pending_approval' && canApprove && (
                            <>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleWorkflow(po, 'approve')}
                                className="p-1.5 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white shadow-sm shadow-emerald-600/20 transition-all cursor-pointer"
                                title="Approve PO"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 enterprise-swing" />
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleWorkflow(po, 'reject')}
                                className="p-1.5 rounded-xl bg-gradient-to-br from-rose-600 to-red-600 hover:from-rose-700 hover:to-red-700 text-white shadow-sm shadow-rose-600/20 transition-all cursor-pointer"
                                title="Reject PO"
                              >
                                <XCircle className="w-3.5 h-3.5 enterprise-swing" />
                              </button>
                            </>
                          )}
                          {po.status === 'approved' && canApprove && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => void handleWorkflow(po, 'receive')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-semibold shadow-sm shadow-emerald-600/20 whitespace-nowrap shrink-0 transition-all cursor-pointer"
                            >
                              <PackageCheck className="w-3.5 h-3.5 enterprise-swing" />
                              Receive Goods
                            </button>
                          )}
                          {(po.status === 'approved' || po.status === 'received') &&
                            balance > 0 &&
                            canApprove && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentModalPo(po);
                                  setPaymentAmountStr((balance / 100).toFixed(2));
                                }}
                                className="api-pill-btn p-1.5 cursor-pointer"
                                title="Record supplier payment"
                              >
                                <Wallet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                              </button>
                            )}
                        </div>
                      </td>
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
          totalItems={filteredPurchases.length}
          onPageChange={setPage}
        />
      </div>

      {/* Create PO Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-3xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <span className="api-medallion w-8 h-8 shrink-0">
                <ClipboardList className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
              </span>
              <h3 className="text-base font-bold text-[#172033] dark:text-white">Create Purchase Order</h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Receiving Branch *
                </label>
                <select
                  value={poBranchId}
                  onChange={(e) => {
                    const nextBranch = e.target.value;
                    setPoBranchId(nextBranch);
                    const allowedIds = new Set(
                      products
                        .filter((p) => isProductAvailableAtBranch(p, nextBranch))
                        .map((p) => p.productId)
                    );
                    setLines((prev) => prev.filter((l) => allowedIds.has(l.productId)));
                  }}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.branchCode} — {b.branchName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Supplier *
                  </label>
                  {canManageSuppliers && (
                    <button
                      type="button"
                      onClick={() => setShowQuickSupplier((v) => !v)}
                      className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {showQuickSupplier ? 'Use Existing' : '+ Quick Add'}
                    </button>
                  )}
                </div>
                {activeSuppliers.length === 0 && !showQuickSupplier ? (
                  <div className="px-3 py-2 text-xs bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl text-amber-800 dark:text-amber-300">
                    No active suppliers yet.{' '}
                    <Link to="/suppliers" className="font-semibold underline">
                      Add Supplier
                    </Link>
                  </div>
                ) : (
                  <select
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="">Select supplier...</option>
                    {activeSuppliers.map((s) => (
                      <option key={s.supplierId} value={s.supplierId}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Supplier Invoice #
                </label>
                <input
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  placeholder="Optional reference"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            {showQuickSupplier && canManageSuppliers && (
              <div className="mb-4 p-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex flex-col sm:flex-row items-end gap-2">
                <div className="flex-1 w-full">
                  <label className="block text-[11px] font-semibold text-emerald-900 dark:text-emerald-300 mb-1">
                    New Supplier Name *
                  </label>
                  <input
                    type="text"
                    value={quickSupplierName}
                    onChange={(e) => setQuickSupplierName(e.target.value)}
                    placeholder="e.g. Accra Wholesale Ltd."
                    className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 border border-[#E2E8F0] dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="sm:w-44 w-full">
                  <label className="block text-[11px] font-semibold text-emerald-900 dark:text-emerald-300 mb-1">
                    Phone (Optional)
                  </label>
                  <input
                    type="text"
                    value={quickSupplierPhone}
                    onChange={(e) => setQuickSupplierPhone(e.target.value)}
                    placeholder="+233..."
                    className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 border border-[#E2E8F0] dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <button
                  type="button"
                  disabled={savingSupplier}
                  onClick={() => void handleQuickCreateSupplier()}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  {savingSupplier ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            )}

            <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden mb-4">
              <div className="api-glass-header-strip px-3.5 py-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Order Line Items</span>
                <button
                  type="button"
                  disabled={activeProducts.length === 0}
                  onClick={addDraftLine}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Line
                </button>
              </div>
              {activeProducts.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-600 dark:text-slate-300">
                  No active products in catalog yet.{' '}
                  <Link to="/products" className="font-semibold text-[#2563EB] dark:text-blue-400 underline">
                    Add a product first
                  </Link>{' '}
                  to populate purchase order lines.
                </div>
              ) : (
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {lines.map((line, idx) => (
                    <div key={idx} className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Product</label>
                        <select
                          value={line.productId}
                          onChange={(e) => updateLineProduct(idx, e.target.value)}
                          className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                        >
                          {activeProducts.map((p) => (
                            <option key={p.productId} value={p.productId}>
                              {p.name} ({p.sku})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Qty</label>
                        <input
                          type="number"
                          min={1}
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx ? { ...l, quantity: Number(e.target.value) || 1 } : l
                              )
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Unit Cost</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={line.unitCostStr}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx ? { ...l, unitCostStr: e.target.value } : l
                              )
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                      <div className="sm:col-span-1">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Disc.</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={line.discountStr}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx ? { ...l, discountStr: e.target.value } : l
                              )
                            )
                          }
                          className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Tax</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={line.taxStr}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, taxStr: e.target.value } : l))
                            )
                          }
                          className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl cursor-pointer"
                          aria-label="Remove line"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 mb-5">
              <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                <span>Subtotal: {formatMoney(draftSummary.subtotal, currency)}</span>
                <span>Discount: -{formatMoney(draftSummary.discount, currency)}</span>
                <span>Tax: {formatMoney(draftSummary.tax, currency)}</span>
              </div>
              <div className="text-sm font-bold text-[#172033] dark:text-white font-mono tabular-nums">
                Total: {formatMoney(draftSummary.total, currency)}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCreatePo(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#172033] dark:text-white disabled:opacity-50 cursor-pointer"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCreatePo(true)}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitting ? 'Submitting...' : 'Submit for Approval'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PO Detail Modal */}
      {detailPo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-2xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <div>
                <h3 className="text-base font-bold text-[#172033] dark:text-white font-mono">
                  {detailPo.purchaseNumber}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  {detailPo.supplierName} · {branchMap.get(detailPo.branchId) || detailPo.branchId}
                </p>
              </div>
              <StatusBadge tone={statusTone(detailPo.status)}>
                {detailPo.status.replace('_', ' ')}
              </StatusBadge>
            </div>

            {loadingItems ? (
              <p className="py-8 text-center text-sm text-slate-600 dark:text-slate-300">Loading order items...</p>
            ) : (
              <table className="w-full text-left border-collapse mb-4">
                <thead>
                  <tr className="border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-2">Product</th>
                    <th className="py-2 text-right">Qty</th>
                    <th className="py-2 text-right">Unit Cost</th>
                    <th className="py-2 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-sm">
                  {detailItems.map((it) => (
                    <tr key={it.itemId}>
                      <td className="py-2 font-medium text-[#172033] dark:text-white">{it.productName}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">{it.quantity}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {formatMoney(it.unitCostMinor, currency)}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-white">
                        {formatMoney(it.lineTotalMinor, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3 flex items-center justify-between text-sm mb-5">
              <span className="text-slate-600 dark:text-slate-300">
                Paid: <strong className="font-mono tabular-nums text-[#172033] dark:text-white">{formatMoney(detailPo.paidMinor, currency)}</strong>
              </span>
              <span className="font-bold text-[#172033] dark:text-white font-mono tabular-nums">
                Total: {formatMoney(detailPo.totalMinor, currency)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={loadingItems}
                onClick={() => setPrintPoOpen(true)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#172033] dark:text-slate-200 disabled:opacity-50 cursor-pointer"
              >
                <Printer className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                Print PO
              </button>
              <button
                type="button"
                onClick={() => setDetailPo(null)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Close
              </button>
              {detailPo.status === 'approved' && canApprove && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleWorkflow(detailPo, 'receive')}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                >
                  Confirm & Receive Goods Into Stock
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <PrintOptionsModal
        open={printPoOpen && Boolean(detailPo)}
        onClose={() => setPrintPoOpen(false)}
        document={
          printPoOpen && detailPo
            ? {
                kind: 'purchase_order',
                title: `Purchase Order ${detailPo.purchaseNumber}`,
                subtitle: `Supplier: ${detailPo.supplierName}${detailPo.invoiceNumber ? ` · Invoice: ${detailPo.invoiceNumber}` : ''} · Status: ${detailPo.status.replace('_', ' ').toUpperCase()}`,
                organizationName: organization?.businessName || 'Multi-Branch POS System',
                branchLabel: branchMap.get(detailPo.branchId) || detailPo.branchId,
                summaryItems: [
                  { label: 'PO Number', value: detailPo.purchaseNumber },
                  { label: 'Order Total', value: formatMoney(detailPo.totalMinor, currency) },
                  { label: 'Paid', value: formatMoney(detailPo.paidMinor, currency) },
                  {
                    label: 'Balance Due',
                    value: formatMoney(Math.max(0, detailPo.totalMinor - detailPo.paidMinor), currency),
                  },
                ],
                tableData: {
                  filename: `po_${detailPo.purchaseNumber}`,
                  headers: ['Product', 'Qty', 'Unit Cost', 'Discount', 'Tax', 'Line Total'],
                  rows: detailItems.map((it) => [
                    it.productName,
                    it.quantity,
                    formatMoney(it.unitCostMinor, currency),
                    formatMoney(it.discountMinor, currency),
                    formatMoney(it.taxMinor, currency),
                    formatMoney(it.lineTotalMinor, currency),
                  ]),
                  footerNote: `Created ${formatDateTime(detailPo.createdAt)} · Authorized branch purchase order.`,
                },
              }
            : null
        }
      />

      {/* Supplier Payment Modal */}
      {paymentModalPo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <h3 className="text-base font-bold text-[#172033] dark:text-white mb-1">Record Supplier Payment</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mb-4">
              {paymentModalPo.purchaseNumber} · Balance due:{' '}
              <span className="font-mono font-semibold text-[#172033] dark:text-white">
                {formatMoney(paymentModalPo.totalMinor - paymentModalPo.paidMinor, currency)}
              </span>
            </p>
            <form onSubmit={(e) => void handleRecordPayment(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Payment Amount ({organization?.currency || 'GHS'})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={paymentAmountStr}
                  onChange={(e) => setPaymentAmountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPaymentModalPo(null)}
                  className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                >
                  Save Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
