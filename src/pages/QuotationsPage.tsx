import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  Download,
  FileText,
  MessageCircle,
  Plus,
  Search,
  Send,
  ShoppingCart,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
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
import { isProductAvailableAtBranch } from '../lib/barcode';
import {
  getSellableUnitsForProduct,
  normalizeProduct,
  resolveUnitConfigForProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import {
  calculateOrderTotals,
  formatDateTime,
  formatMoney,
  getDateKey,
  resolveProductTaxCategory,
  toMinorUnits,
} from '../lib/money';
import {
  buildProformaQuoteWhatsAppMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from '../lib/whatsapp';
import {
  createQuotation,
  downloadQuotationPdf,
  updateQuotationStatus,
} from '../services/vouchersService';
import type { PriceTier, Quotation, QuotationStatus, TaxCategory } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

function addDaysToKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

interface QuoteDraftLine {
  productId: string;
  unitCode: string;
  quantity: number;
  discountStr: string;
}

export default function QuotationsPage() {
  const navigate = useNavigate();
  const { organization, authorizedBranches, activeBranchId, systemSettings, hasPermission, userRole, isSuperAdmin } =
    useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { quotations, customers, products, branchInventory } = useCoreData();
  const { notify } = useToast();

  const canCreate = hasPermission('sales.create');
  const currency = organization?.currencySymbol || 'GH₵';
  const todayKey = getDateKey();
  const defaultCountryCode = systemSettings?.whatsappDefaultCountryCode || '233';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | QuotationStatus>('all');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [createOpen, setCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [quoteBranchId, setQuoteBranchId] = useState(activeBranchId);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [priceTier, setPriceTier] = useState<PriceTier>('retail');
  const [validUntil, setValidUntil] = useState(() => addDaysToKey(getDateKey(), 14));
  const [orderDiscountStr, setOrderDiscountStr] = useState('0.00');
  const [notes, setNotes] = useState('');
  const [draftLines, setDraftLines] = useState<QuoteDraftLine[]>([]);

  const branchById = useMemo(
    () => new Map(authorizedBranches.map((b) => [b.branchId, b])),
    [authorizedBranches]
  );

  const productById = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const sellableBranchProducts = useMemo(() => {
    const targetBranch = quoteBranchId || activeBranchId;
    return products.filter(
      (p) => isProductAvailableAtBranch(p, targetBranch) && normalizeProduct(p).canSell
    );
  }, [products, quoteBranchId, activeBranchId]);

  const branchInvByProductId = useMemo(() => {
    const targetBranch = quoteBranchId || activeBranchId;
    return new Map(
      branchInventory
        .filter((inv) => inv.branchId === targetBranch)
        .map((inv) => [inv.productId, inv])
    );
  }, [branchInventory, quoteBranchId, activeBranchId]);

  const filteredQuotations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return quotations.filter((qt) => {
      if (statusFilter !== 'all' && qt.status !== statusFilter) return false;
      if (!q) return true;
      return (
        qt.quoteNumber.toLowerCase().includes(q) ||
        qt.customerName.toLowerCase().includes(q) ||
        (qt.customerPhone || '').toLowerCase().includes(q)
      );
    });
  }, [quotations, search, statusFilter]);

  const paginatedQuotations = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredQuotations.slice(start, start + pageSize);
  }, [filteredQuotations, page]);

  const kpis = useMemo(() => {
    let activeCount = 0;
    let convertedCount = 0;
    let openValueMinor = 0;
    for (const q of quotations) {
      if (q.status === 'draft' || q.status === 'sent' || q.status === 'accepted') {
        activeCount += 1;
        openValueMinor += q.totalMinor;
      }
      if (q.status === 'converted') convertedCount += 1;
    }
    return {
      total: quotations.length,
      activeCount,
      convertedCount,
      openValueMinor,
    };
  }, [quotations]);

  const openCreateModal = () => {
    const targetBranch = activeBranchId || authorizedBranches[0]?.branchId || '';
    setQuoteBranchId(targetBranch);
    setSelectedCustomerId('');
    setCustomerName('');
    setCustomerPhone('');
    setCustomerEmail('');
    setPriceTier('retail');
    setValidUntil(addDaysToKey(getDateKey(), 14));
    setOrderDiscountStr('0.00');
    setNotes('');
    const branchProds = products.filter(
      (p) => isProductAvailableAtBranch(p, targetBranch) && normalizeProduct(p).canSell
    );
    const first = branchProds[0];
    if (first) {
      const units = getSellableUnitsForProduct(first);
      const defUnit = units[0] || normalizeProduct(first).units[0];
      setDraftLines([
        {
          productId: first.productId,
          unitCode: defUnit?.unitCode || 'PCS',
          quantity: 1,
          discountStr: '0.00',
        },
      ]);
    } else {
      setDraftLines([]);
    }
    setCreateOpen(true);
  };

  const handleSelectCustomer = (custId: string) => {
    setSelectedCustomerId(custId);
    const cust = customers.find((c) => c.customerId === custId);
    if (cust) {
      setCustomerName(cust.fullName);
      setCustomerPhone(cust.phone || '');
      setCustomerEmail(cust.email || '');
      setPriceTier(cust.priceTier === 'wholesale' ? 'wholesale' : 'retail');
    }
  };

  const draftPreview = useMemo(() => {
    const defaultTaxCategory: TaxCategory =
      organization?.defaultTaxCategory === 'exempt' ||
      organization?.defaultTaxCategory === 'zero'
        ? organization.defaultTaxCategory
        : 'standard';

    const calcLines: Array<{
      unitPriceMinor: number;
      costPriceMinor: number;
      quantity: number;
      discountMinor: number;
      taxCategory: TaxCategory;
    }> = [];

    const linePricesMinor: number[] = [];

    for (const line of draftLines) {
      const prod = productById.get(line.productId);
      if (!prod) {
        linePricesMinor.push(0);
        continue;
      }
      const inv = branchInvByProductId.get(prod.productId) || null;
      const uom = resolveUnitConfigForProduct(prod, line.unitCode, quoteBranchId, inv);
      const wholesaleCand = Number(uom.wholesalePriceMinor || 0);
      const wholesaleProd = uom.conversionFactor === 1 ? Number(prod.wholesalePriceMinor || 0) : 0;
      const unitPriceMinor =
        priceTier === 'wholesale' && (wholesaleCand > 0 || wholesaleProd > 0)
          ? wholesaleCand > 0
            ? wholesaleCand
            : wholesaleProd
          : uom.sellingPriceMinor;
      linePricesMinor.push(unitPriceMinor);
      calcLines.push({
        unitPriceMinor,
        costPriceMinor: Math.round(Number(inv?.costPriceMinor ?? prod.costPriceMinor ?? 0) * uom.conversionFactor),
        quantity: Math.max(0, line.quantity),
        discountMinor: Math.max(0, toMinorUnits(line.discountStr)),
        taxCategory: resolveProductTaxCategory(prod, defaultTaxCategory),
      });
    }

    const totals = calculateOrderTotals(
      calcLines,
      Math.max(0, toMinorUnits(orderDiscountStr)),
      Number(organization?.defaultTaxRateBps || 0),
      Boolean(systemSettings?.taxIncludedInPrice)
    );

    return { totals, linePricesMinor };
  }, [
    draftLines,
    productById,
    branchInvByProductId,
    quoteBranchId,
    priceTier,
    orderDiscountStr,
    organization,
    systemSettings?.taxIncludedInPrice,
  ]);

  const handleCreateQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !quoteBranchId) return;
    if (customerName.trim().length < 2) {
      notify('error', 'Customer Name Required', 'Enter a customer or company name for this quote.');
      return;
    }
    if (draftLines.length === 0) {
      notify('error', 'No Items Added', 'Add at least one product line.');
      return;
    }
    for (const line of draftLines) {
      if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
        notify('error', 'Invalid Quantity', 'Each line quantity must be greater than zero.');
        return;
      }
    }

    setSubmitting(true);
    try {
      await createQuotation({
        organization,
        branchId: quoteBranchId,
        taxIncludedInPrice: Boolean(systemSettings?.taxIncludedInPrice),
        customerId: selectedCustomerId || undefined,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim() || undefined,
        customerEmail: customerEmail.trim() || undefined,
        priceTier,
        validUntil,
        orderDiscountMinor: Math.max(0, toMinorUnits(orderDiscountStr)),
        notes: notes.trim() || undefined,
        products,
        branchInventory,
        items: draftLines.map((l) => ({
          productId: l.productId,
          unitCode: l.unitCode,
          quantity: roundStockQty(l.quantity),
          discountMinor: Math.max(0, toMinorUnits(l.discountStr)),
        })),
      });
      notify('success', 'Quotation Created', `Proforma quote created for ${customerName.trim()}.`);
      setCreateOpen(false);
    } catch (err) {
      notify(
        'error',
        'Create Quote Failed',
        err instanceof Error ? err.message : 'Unable to save quotation.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (quote: Quotation, status: QuotationStatus) => {
    if (!organization) return;
    try {
      await updateQuotationStatus({
        quotationId: quote.quotationId,
        organizationId: organization.organizationId,
        branchId: quote.branchId,
        status,
      });
      notify('success', 'Quotation Updated', `${quote.quoteNumber} marked as ${status}.`);
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update status.');
    }
  };

  const handleConvertToPos = (quote: Quotation) => {
    navigate('/pos', {
      state: {
        loadQuotation: quote,
      },
    });
  };

  const buildQuoteShareUrl = (quote: Quotation) => {
    const phoneDigits = sanitizeWhatsAppPhone(quote.customerPhone, defaultCountryCode);
    const msg = buildProformaQuoteWhatsAppMessage({
      businessName: organization?.businessName || 'SkymaxPOS',
      currencySymbol: currency,
      quotation: quote,
      businessPhone: systemSettings?.whatsappBusinessPhone || organization?.phone,
      template: systemSettings?.whatsappQuoteTemplate,
    });
    return buildWhatsAppUrl(phoneDigits, msg);
  };

  const statusTone = (
    status: QuotationStatus
  ): 'success' | 'blue' | 'warning' | 'danger' | 'neutral' => {
    switch (status) {
      case 'converted':
      case 'accepted':
        return 'success';
      case 'sent':
        return 'blue';
      case 'declined':
      case 'expired':
        return 'danger';
      default:
        return 'neutral';
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Sales / Quotations"
        title="Quotations"
        subtitle="Create customer quotes, share PDFs, and convert to sales."
        icon={<FileText className="w-5 h-5" />}
        actions={
          canCreate ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              New Quotation
            </button>
          ) : undefined
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Total Quotations"
          value={kpis.total}
          icon={<FileText className="w-4 h-4" />}
          iconTone="blue"
          subtitle="All saved proforma quotes"
        />
        <KpiCard
          title="Open Quotes"
          value={kpis.activeCount}
          icon={<Send className="w-4 h-4" />}
          iconTone="teal"
          subtitle="Draft, sent, or accepted"
        />
        <KpiCard
          title="Converted to Sales"
          value={kpis.convertedCount}
          icon={<CheckCircle2 className="w-4 h-4" />}
          iconTone="success"
          subtitle="Settled at POS terminal"
        />
        <KpiCard
          title="Open Pipeline Value"
          value={formatMoney(kpis.openValueMinor, currency)}
          icon={<ShoppingCart className="w-4 h-4" />}
          iconTone="warning"
          subtitle="Potential revenue from open quotes"
        />
      </div>
      )}

      {/* Filters */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search quote number, customer name, or phone..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as 'all' | QuotationStatus);
            setPage(1);
          }}
          className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
        >
          <option value="all">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="sent">Sent</option>
          <option value="accepted">Accepted</option>
          <option value="converted">Converted to Sale</option>
          <option value="declined">Declined</option>
          <option value="expired">Expired</option>
        </select>
      </div>

      {/* Quotations Table */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        {filteredQuotations.length === 0 ? (
          <EmptyState
            icon={<FileText className="w-5 h-5" />}
            title="No quotations yet"
            description="Create a customer quotation or proforma invoice to lock pricing without reserving or deducting inventory."
          />
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="py-2.5 px-4">Quote #</th>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Branch</th>
                    <th className="py-2.5 px-4">Valid Until</th>
                    <th className="py-2.5 px-4 text-right">Items</th>
                    <th className="py-2.5 px-4 text-right">Total</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                  {paginatedQuotations.map((qt) => {
                    const branch = branchById.get(qt.branchId);
                    const isExpiredDate = qt.validUntil < todayKey && qt.status !== 'converted';
                    return (
                      <tr
                        key={qt.quotationId}
                        className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-4">
                          <p className="font-mono font-semibold text-[#0F172A] dark:text-white">
                            {qt.quoteNumber}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                            {formatDateTime(qt.createdAt)}
                          </p>
                        </td>
                        <td className="py-2.5 px-4">
                          <p className="font-semibold text-[#0F172A] dark:text-white">
                            {qt.customerName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {qt.customerPhone || qt.customerEmail || 'Walk-in / Custom'}
                            {qt.priceTier === 'wholesale' ? ' · Wholesale' : ''}
                          </p>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-slate-200">
                          {branch ? branch.branchName : 'Branch'}
                        </td>
                        <td
                          className={`py-2.5 px-4 tabular-nums ${
                            isExpiredDate
                              ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                              : 'text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {qt.validUntil}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-200">
                          {qt.items.length}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums font-bold text-[#0F172A] dark:text-white">
                          {formatMoney(qt.totalMinor, currency)}
                        </td>
                        <td className="py-2.5 px-4 capitalize">
                          <StatusBadge tone={statusTone(qt.status)}>{qt.status}</StatusBadge>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                            {organization && (
                              <button
                                type="button"
                                onClick={() =>
                                  downloadQuotationPdf({
                                    organization,
                                    branch: branch || null,
                                    quotation: qt,
                                  })
                                }
                                title="Download Proforma Invoice PDF"
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                              </button>
                            )}
                            <a
                              href={buildQuoteShareUrl(qt)}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Share Quote via WhatsApp"
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 text-emerald-600 dark:text-emerald-400"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </a>
                            {qt.status === 'draft' && canCreate && (
                              <button
                                type="button"
                                onClick={() => void handleStatusChange(qt, 'sent')}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2 py-1 text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 cursor-pointer"
                              >
                                Mark Sent
                              </button>
                            )}
                            {qt.status === 'sent' && canCreate && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleStatusChange(qt, 'accepted')}
                                  title="Accept Quote"
                                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 text-emerald-600 dark:text-emerald-400 cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleStatusChange(qt, 'declined')}
                                  title="Decline Quote"
                                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 text-rose-600 dark:text-rose-400 cursor-pointer"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            {qt.status !== 'converted' &&
                              qt.status !== 'declined' &&
                              qt.status !== 'expired' &&
                              canCreate && (
                                <button
                                  type="button"
                                  onClick={() => handleConvertToPos(qt)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors"
                                >
                                  <ShoppingCart className="w-3 h-3" />
                                  Convert to POS Sale
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {paginatedQuotations.map((qt) => (
                <div key={qt.quotationId} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono font-bold text-[#0F172A] dark:text-white">{qt.quoteNumber}</p>
                      <p className="text-slate-600 dark:text-slate-300">{qt.customerName} · Valid {qt.validUntil}</p>
                    </div>
                    <StatusBadge tone={statusTone(qt.status)}>{qt.status}</StatusBadge>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-sm">{formatMoney(qt.totalMinor, currency)}</span>
                    <div className="flex items-center gap-1.5">
                      <a href={buildQuoteShareUrl(qt)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2 py-1 text-[11px] text-emerald-600 font-semibold">WhatsApp</a>
                      {qt.status !== 'converted' && qt.status !== 'declined' && qt.status !== 'expired' && canCreate && (
                        <button type="button" onClick={() => handleConvertToPos(qt)} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold">
                          To POS
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalItems={filteredQuotations.length}
              onPageChange={setPage}
            />
          </>
        )}
      </div>

      {/* Create Quotation Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4">
          <form
            onSubmit={(e) => void handleCreateQuotation(e)}
            className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-4xl w-full p-6 shadow-2xl max-h-[92vh] overflow-y-auto my-auto space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 shrink-0">
                  <FileText className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                    Create Customer Quotation / Proforma Invoice
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    No inventory is deducted until converted and settled at the POS terminal.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 cursor-pointer"
                aria-label="Close quotation modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Branch *
                </label>
                <select
                  value={quoteBranchId}
                  onChange={(e) => {
                    const nextBranch = e.target.value;
                    setQuoteBranchId(nextBranch);
                    const allowed = new Set(
                      products
                        .filter(
                          (p) =>
                            isProductAvailableAtBranch(p, nextBranch) &&
                            normalizeProduct(p).canSell
                        )
                        .map((p) => p.productId)
                    );
                    setDraftLines((prev) => prev.filter((l) => allowed.has(l.productId)));
                  }}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Existing Customer (Optional)
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => handleSelectCustomer(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="">Walk-in / Custom Customer</option>
                  {customers.map((c) => (
                    <option key={c.customerId} value={c.customerId}>
                      {c.fullName} {c.phone ? `(${c.phone})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Valid Until *
                </label>
                <input
                  type="date"
                  required
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Customer / Company Name *
                </label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. Kofi Mensah Enterprises"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Phone (WhatsApp)
                </label>
                <input
                  type="text"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="024..."
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Price Tier
                </label>
                <select
                  value={priceTier}
                  onChange={(e) => setPriceTier(e.target.value as PriceTier)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="retail">Retail Pricing</option>
                  <option value="wholesale">Wholesale Pricing</option>
                </select>
              </div>
            </div>

            {/* Line Items */}
            <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Quoted Products
                </span>
                <button
                  type="button"
                  disabled={sellableBranchProducts.length === 0}
                  onClick={() => {
                    const first = sellableBranchProducts[0];
                    if (!first) return;
                    const units = getSellableUnitsForProduct(first);
                    const defUnit = units[0] || normalizeProduct(first).units[0];
                    setDraftLines((prev) => [
                      {
                        productId: first.productId,
                        unitCode: defUnit?.unitCode || 'PCS',
                        quantity: 1,
                        discountStr: '0.00',
                      },
                      ...prev,
                    ]);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Item
                </button>
              </div>

              {sellableBranchProducts.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No sellable products available at the selected branch.
                </div>
              ) : (
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {draftLines.map((line, idx) => {
                    const prod = productById.get(line.productId);
                    const units = prod ? getSellableUnitsForProduct(prod) : [];
                    const unitOptions =
                      units.length > 0 ? units : prod ? normalizeProduct(prod).units : [];
                    const unitPriceMinor = draftPreview.linePricesMinor[idx] || 0;
                    const lineTotalMinor = Math.max(
                      0,
                      Math.round(line.quantity * unitPriceMinor) - toMinorUnits(line.discountStr)
                    );

                    return (
                      <div key={idx} className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                        <div className="sm:col-span-4">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Product
                          </label>
                          <select
                            value={line.productId}
                            onChange={(e) => {
                              const nextProd = productById.get(e.target.value);
                              if (!nextProd) return;
                              const nextUnits = getSellableUnitsForProduct(nextProd);
                              const def = nextUnits[0] || normalizeProduct(nextProd).units[0];
                              setDraftLines((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? {
                                        ...item,
                                        productId: nextProd.productId,
                                        unitCode: def?.unitCode || 'PCS',
                                      }
                                    : item
                                )
                              );
                            }}
                            className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          >
                            {sellableBranchProducts.map((p) => (
                              <option key={p.productId} value={p.productId}>
                                {p.name} ({p.sku})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Unit
                          </label>
                          <select
                            value={line.unitCode}
                            onChange={(e) =>
                              setDraftLines((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, unitCode: e.target.value } : item
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          >
                            {unitOptions.map((u) => (
                              <option key={u.unitCode} value={u.unitCode}>
                                {u.unitCode}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Qty
                          </label>
                          <input
                            type="number"
                            min="0.01"
                            step={prod?.allowDecimalQty ? '0.01' : '1'}
                            value={line.quantity || ''}
                            onChange={(e) => {
                              const parsed = Number.parseFloat(e.target.value);
                              setDraftLines((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? {
                                        ...item,
                                        quantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                                      }
                                    : item
                                )
                              );
                            }}
                            className="w-full px-2.5 py-1.5 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Line Disc. ({currency})
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={line.discountStr}
                            onChange={(e) =>
                              setDraftLines((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, discountStr: e.target.value } : item
                                )
                              )
                            }
                            className="w-full px-2.5 py-1.5 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          />
                        </div>
                        <div className="sm:col-span-1 text-right tabular-nums text-xs font-semibold text-[#0F172A] dark:text-white pb-2">
                          {formatMoney(lineTotalMinor, currency)}
                        </div>
                        <div className="sm:col-span-1 flex justify-end pb-1">
                          <button
                            type="button"
                            onClick={() =>
                              setDraftLines((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl cursor-pointer"
                            aria-label="Remove item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Order-Level Discount ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={orderDiscountStr}
                  onChange={(e) => setOrderDiscountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Notes / Payment Instructions
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional delivery or payment terms"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5">
              <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                <span>Subtotal: {formatMoney(draftPreview.totals.subtotalMinor, currency)}</span>
                <span>Discount: -{formatMoney(draftPreview.totals.discountMinor, currency)}</span>
                <span>Tax: {formatMoney(draftPreview.totals.taxMinor, currency)}</span>
              </div>
              <div className="text-sm font-bold text-[#0F172A] dark:text-white tabular-nums">
                Total: {formatMoney(draftPreview.totals.totalMinor, currency)}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitting ? 'Saving...' : 'Save Quotation'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
