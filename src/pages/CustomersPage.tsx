import React, { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  CreditCard,
  Edit2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  ReceiptText,
  Search,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { computeArAgingReport } from '../lib/agingReports';
import { formatDateTime, formatMoney, fromMinorUnits, toMinorUnits } from '../lib/money';
import { buildWhatsAppUrl, sanitizeWhatsAppPhone } from '../lib/whatsapp';
import {
  createCustomer,
  recordCustomerCreditPayment,
  updateCustomer,
} from '../services/operationsService';
import type { Customer, PriceTier, SinglePaymentMethod } from '../types/pos';

export default function CustomersPage() {
  const { userProfile, organization, authorizedBranches, activeBranchId, hasPermission } =
    useAuth();
  const { customers, sales, cashSessions, customerCreditPayments } = useData();
  const { hasFeature } = useEntitlements();
  const { notify } = useToast();

  const canCreate = hasPermission('customers.create');
  const canEdit = hasPermission('customers.edit');
  const canCollectPayment = hasPermission('sales.create');
  const wholesalePlanEnabled = hasFeature('wholesale_pricing');
  const loyaltyCreditPlanEnabled = hasFeature('loyalty_credit');
  const canAssignTier = canEdit && wholesalePlanEnabled;
  const canAssignCreditLimit = canEdit && loyaltyCreditPlanEnabled;
  const currency = organization?.currencySymbol || 'GH₵';

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [priceTier, setPriceTier] = useState<PriceTier>('retail');
  const [creditLimitStr, setCreditLimitStr] = useState('0.00');

  // Collect credit payment modal
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [payAmountStr, setPayAmountStr] = useState('');
  const [payMethod, setPayMethod] = useState<SinglePaymentMethod>('cash');
  const [payReference, setPayReference] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payingCredit, setPayingCredit] = useState(false);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.customerId === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const activeCashSession = useMemo(
    () =>
      cashSessions.find(
        (c) =>
          c.branchId === activeBranchId &&
          c.cashierId === userProfile?.uid &&
          c.status === 'open'
      ) || null,
    [cashSessions, activeBranchId, userProfile?.uid]
  );

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of authorizedBranches) map.set(b.branchId, b.branchName);
    return map;
  }, [authorizedBranches]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q)
      );
    });
  }, [customers, search]);

  useEffect(() => {
    setPage(1);
  }, [search]);

  const paginatedCustomers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredCustomers.slice(start, start + pageSize);
  }, [filteredCustomers, page]);

  const customerKpis = useMemo(() => {
    let creditOwedMinor = 0;
    let storeCreditMinor = 0;
    let lifetimeSpendMinor = 0;
    let wholesaleCount = 0;
    for (const c of customers) {
      creditOwedMinor += c.creditBalanceMinor || 0;
      storeCreditMinor += c.storeCreditMinor || 0;
      lifetimeSpendMinor += c.totalPurchasesMinor || 0;
      if (c.priceTier === 'wholesale') wholesaleCount += 1;
    }
    return {
      total: customers.length,
      wholesaleCount,
      creditOwedMinor,
      storeCreditMinor,
      lifetimeSpendMinor,
    };
  }, [customers]);

  const arAging = useMemo(
    () => computeArAgingReport({ customers, sales }),
    [customers, sales]
  );

  const arByCustomerId = useMemo(
    () => new Map(arAging.rows.map((r) => [r.customerId, r])),
    [arAging.rows]
  );

  const customerHistory = useMemo(() => {
    if (!selectedCustomer) return [];
    return sales.filter((s) => s.customerId === selectedCustomer.customerId);
  }, [sales, selectedCustomer]);

  const selectedCreditPayments = useMemo(() => {
    if (!selectedCustomer) return [];
    return customerCreditPayments.filter((p) => p.customerId === selectedCustomer.customerId);
  }, [customerCreditPayments, selectedCustomer]);

  const openCreateModal = () => {
    setEditing(null);
    setFullName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setPriceTier('retail');
    setCreditLimitStr('0.00');
    setModalOpen(true);
  };

  const openEditModal = (c: Customer) => {
    setEditing(c);
    setFullName(c.fullName);
    setPhone(c.phone || '');
    setEmail(c.email || '');
    setAddress(c.address || '');
    setPriceTier(c.priceTier === 'wholesale' ? 'wholesale' : 'retail');
    setCreditLimitStr(fromMinorUnits(c.creditLimitMinor || 0).toFixed(2));
    setModalOpen(true);
  };

  const openCollectModal = (c: Customer) => {
    setPayAmountStr(fromMinorUnits(c.creditBalanceMinor || 0).toFixed(2));
    setPayMethod('cash');
    setPayReference('');
    setPayNotes('');
    setPaymentModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    if (fullName.trim().length < 2) {
      notify('error', 'Validation Error', 'Customer name must be at least 2 characters.');
      return;
    }

    const effectivePriceTier: PriceTier = canAssignTier
      ? priceTier
      : editing
        ? editing.priceTier === 'wholesale'
          ? 'wholesale'
          : 'retail'
        : 'retail';
    const effectiveCreditLimitMinor = canAssignCreditLimit
      ? Math.max(0, toMinorUnits(creditLimitStr || '0'))
      : editing
        ? Math.max(0, editing.creditLimitMinor || 0)
        : 0;

    setSubmitting(true);
    try {
      if (editing) {
        await updateCustomer(editing.customerId, organization.organizationId, {
          fullName: fullName.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          priceTier: effectivePriceTier,
          creditLimitMinor: effectiveCreditLimitMinor,
        });
        notify('success', 'Customer Updated', `${fullName.trim()} updated.`);
      } else {
        await createCustomer(
          organization.organizationId,
          activeBranchId || authorizedBranches[0]?.branchId || '',
          {
            fullName: fullName.trim(),
            phone: phone.trim() || undefined,
            email: email.trim() || undefined,
            address: address.trim() || undefined,
            priceTier: effectivePriceTier,
            creditLimitMinor: effectiveCreditLimitMinor,
          }
        );
        notify('success', 'Customer Registered', `${fullName.trim()} added.`);
      }
      setModalOpen(false);
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save customer.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCollectCreditPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !selectedCustomer) return;
    const amountMinor = Math.max(0, toMinorUnits(payAmountStr || '0'));
    if (amountMinor <= 0) {
      notify('error', 'Invalid Amount', 'Enter a payment amount greater than zero.');
      return;
    }
    if (payMethod === 'cash' && !activeCashSession) {
      notify(
        'error',
        'Open Cash Register Required',
        'Open a cash register shift to collect cash credit repayments into the drawer.'
      );
      return;
    }

    setPayingCredit(true);
    try {
      await recordCustomerCreditPayment({
        organizationId: organization.organizationId,
        branchId: activeBranchId || selectedCustomer.branchId,
        customerId: selectedCustomer.customerId,
        customerName: selectedCustomer.fullName,
        amountMinor,
        paymentMethod: payMethod,
        reference: payReference.trim() || undefined,
        notes: payNotes.trim() || undefined,
        cashSessionId: payMethod === 'cash' ? activeCashSession?.sessionId : undefined,
      });
      notify(
        'success',
        'Credit Payment Recorded',
        `${formatMoney(amountMinor, currency)} applied to ${selectedCustomer.fullName}'s balance.`
      );
      setPaymentModalOpen(false);
    } catch (err) {
      notify(
        'error',
        'Collection Failed',
        err instanceof Error ? err.message : 'Unable to collect credit payment.'
      );
    } finally {
      setPayingCredit(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customer Directory & Credit Accounts"
        subtitle="Manage retail & wholesale pricing tiers, loyalty points, store credit wallets, and credit balances."
        breadcrumb="Relations / Customers"
        icon={<Users className="w-5 h-5" />}
        actions={
          canCreate ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="group inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:from-[#1E40AF] hover:to-[#1D4ED8] text-white text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4 enterprise-swing" />
              Register Customer
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Registered Customers"
          value={customerKpis.total}
          icon={<Users className="w-4 h-4" />}
          iconTone="blue"
          subtitle={`${customerKpis.wholesaleCount} wholesale accounts`}
        />
        <KpiCard
          title="Credit Receivable Owed"
          value={formatMoney(customerKpis.creditOwedMinor, currency)}
          icon={<CreditCard className="w-4 h-4" />}
          iconTone={customerKpis.creditOwedMinor > 0 ? 'warning' : 'success'}
          subtitle="Outstanding credit balances"
        />
        <KpiCard
          title="Store Credit Wallets"
          value={formatMoney(customerKpis.storeCreditMinor, currency)}
          icon={<Wallet className="w-4 h-4" />}
          iconTone="teal"
          subtitle="Active customer wallet balance"
        />
        <KpiCard
          title="Lifetime Customer Spend"
          value={formatMoney(customerKpis.lifetimeSpendMinor, currency)}
          icon={<UserCheck className="w-4 h-4" />}
          iconTone="navy"
          subtitle="Cumulative tracked orders"
        />
      </div>

      {/* AR Aging 4-Bucket Strip (only shown when open receivables exist) */}
      {arAging.totals.totalMinor > 0 && (
        <div className="api-glass-card p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#172033] dark:text-white">
              <Clock className="w-4 h-4 text-[#F59E0B]" />
              <span>Accounts Receivable Aging</span>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {arAging.rows.length} customer account(s) with open balance · Oldest: {arAging.totals.oldestDays}d
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] px-3 py-2">
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">0–30 Days</p>
              <p className="text-sm font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                {formatMoney(arAging.totals.current0To30Minor, currency)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] px-3 py-2">
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">31–60 Days</p>
              <p className="text-sm font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                {formatMoney(arAging.totals.days31To60Minor, currency)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] px-3 py-2">
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">61–90 Days</p>
              <p className="text-sm font-bold font-mono tabular-nums text-orange-700 dark:text-orange-400 mt-0.5">
                {formatMoney(arAging.totals.days61To90Minor, currency)}
              </p>
            </div>
            <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-2">
              <p className="text-[11px] font-medium text-rose-800 dark:text-rose-200">90+ Days</p>
              <p className="text-sm font-bold font-mono tabular-nums text-[#DC2626] dark:text-red-400 mt-0.5">
                {formatMoney(arAging.totals.days90PlusMinor, currency)}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="api-glass-card p-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customers by name, phone number, or email..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className={selectedCustomer ? 'lg:col-span-7' : 'lg:col-span-12'}>
          <div className="api-glass-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="api-glass-header-strip text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Contact</th>
                    <th className="py-2.5 px-4 text-right">Points / Credit</th>
                    <th className="py-2.5 px-4 text-right">Balance Owed</th>
                    <th className="py-2.5 px-4 text-right">Lifetime Spend</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-sm">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 px-4">
                        <EmptyState
                          icon={<UserCheck className="w-5 h-5" />}
                          title="No customers found"
                          description="Register a customer profile or refine your directory search."
                        />
                      </td>
                    </tr>
                  ) : (
                    paginatedCustomers.map((c) => {
                      const isSelected = selectedCustomer?.customerId === c.customerId;
                      const owed = c.creditBalanceMinor || 0;
                      const storeCredit = c.storeCreditMinor || 0;
                      const points = c.loyaltyPoints || 0;
                      return (
                        <tr
                          key={c.customerId}
                          data-active={isSelected ? 'true' : undefined}
                          aria-selected={isSelected}
                          onClick={() => setSelectedCustomerId(c.customerId)}
                          className="cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <p className="text-xs font-semibold text-[#172033] dark:text-white">
                                {c.fullName}
                              </p>
                              {c.priceTier === 'wholesale' && (
                                <StatusBadge tone="teal">Wholesale</StatusBadge>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                              {c.priceTier === 'wholesale' ? 'Wholesale Tier' : 'Retail Tier'} ·{' '}
                              {branchMap.get(c.branchId) || c.branchId}
                            </p>
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                            {c.phone && (
                              <p className="font-mono flex items-center gap-1">
                                <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />{' '}
                                {c.phone}
                              </p>
                            )}
                            {c.email && (
                              <p className="flex items-center gap-1">
                                <Mail className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />{' '}
                                {c.email}
                              </p>
                            )}
                            {!c.phone && !c.email && <span>—</span>}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                            <p className="text-[#172033] dark:text-slate-200">{points} pts</p>
                            {storeCredit > 0 && (
                              <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                SC: {formatMoney(storeCredit, currency)}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                            {owed > 0 ? (
                              <div className="space-y-0.5">
                                <span className="font-semibold text-rose-700 dark:text-rose-400">
                                  {formatMoney(owed, currency)}
                                </span>
                                {arByCustomerId.get(c.customerId) && (
                                  <p className="text-[10px] text-amber-700 dark:text-amber-400">
                                    Oldest {arByCustomerId.get(c.customerId)!.buckets.oldestDays}d
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-500 dark:text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums font-semibold text-[#172033] dark:text-white">
                            <p>{formatMoney(c.totalPurchasesMinor, currency)}</p>
                            <p className="text-[11px] font-normal text-slate-600 dark:text-slate-300">
                              {c.transactionCount} orders
                            </p>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditModal(c);
                                }}
                                className="api-pill-btn p-1.5 text-slate-700 dark:text-slate-200 cursor-pointer"
                                title="Edit customer"
                              >
                                <Edit2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                              </button>
                            )}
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
              totalItems={filteredCustomers.length}
              onPageChange={setPage}
            />
          </div>
        </div>

        {/* Purchase History & Credit Panel */}
        {selectedCustomer && (
          <div className="lg:col-span-5">
            <div className="api-glass-card p-4 sm:p-5 sticky top-20 space-y-4">
              <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-bold text-[#172033] dark:text-white">
                    {selectedCustomer.fullName}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    {selectedCustomer.priceTier === 'wholesale' ? 'Wholesale Tier' : 'Retail Tier'} ·{' '}
                    {selectedCustomer.phone || 'No phone'} · {selectedCustomer.email || 'No email'}
                  </p>
                  {selectedCustomer.address && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-rose-500 dark:text-rose-400" />{' '}
                      {selectedCustomer.address}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCustomerId(null)}
                  className="api-pill-btn px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-2 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] divide-x divide-y divide-[#E2E8F0] dark:divide-slate-800 overflow-hidden">
                <div className="p-3">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Loyalty Points</p>
                  <p className="text-sm font-bold text-[#2563EB] dark:text-blue-400 font-mono tabular-nums mt-0.5">
                    {selectedCustomer.loyaltyPoints || 0} pts
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Store Credit Wallet</p>
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-0.5">
                    {formatMoney(selectedCustomer.storeCreditMinor || 0, currency)}
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    Credit Balance Owed
                  </p>
                  <p
                    className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                      (selectedCustomer.creditBalanceMinor || 0) > 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-[#172033] dark:text-white'
                    }`}
                  >
                    {formatMoney(selectedCustomer.creditBalanceMinor || 0, currency)}
                  </p>
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                    Limit: {formatMoney(selectedCustomer.creditLimitMinor || 0, currency)}
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Lifetime Spend</p>
                  <p className="text-sm font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-0.5">
                    {formatMoney(selectedCustomer.totalPurchasesMinor, currency)}
                  </p>
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                    {selectedCustomer.transactionCount} orders
                  </p>
                </div>
              </div>

              {canCollectPayment && (selectedCustomer.creditBalanceMinor || 0) > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openCollectModal(selectedCustomer)}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs whitespace-nowrap cursor-pointer transition-colors"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    Collect Credit Payment
                  </button>
                  {sanitizeWhatsAppPhone(selectedCustomer.phone) && (
                    <a
                      href={buildWhatsAppUrl(
                        sanitizeWhatsAppPhone(selectedCustomer.phone),
                        `Hello ${selectedCustomer.fullName}, friendly reminder from ${organization?.businessName || 'SkymaxPOS'} regarding your outstanding credit balance of ${formatMoney(selectedCustomer.creditBalanceMinor || 0, currency)}. Thank you.`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-[#16A34A] dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 whitespace-nowrap transition-colors"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp Remind
                    </a>
                  )}
                </div>
              )}

              <div>
                <h4 className="text-xs font-bold text-[#172033] dark:text-white mb-2">
                  Purchase History
                </h4>
                <div className="max-h-56 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {customerHistory.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-600 dark:text-slate-300">
                      <ReceiptText className="w-5 h-5 mx-auto text-[#2563EB] dark:text-blue-400 mb-1" />
                      No sales linked to this customer yet.
                    </div>
                  ) : (
                    customerHistory.map((sale) => (
                      <div key={sale.saleId} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-mono font-semibold text-[#172033] dark:text-white">
                            {sale.transactionNumber}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            {formatDateTime(sale.createdAt)} · {sale.itemCount} items
                            {(sale.creditBalanceMinor || 0) > 0 && (
                              <span className="text-rose-700 dark:text-rose-400 font-medium">
                                {' '}
                                · Credit: {formatMoney(sale.creditBalanceMinor || 0, currency)}
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-xs font-mono tabular-nums font-semibold text-[#172033] dark:text-white">
                            {formatMoney(sale.totalMinor, currency)}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 capitalize">
                            {sale.paymentStatus}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {selectedCreditPayments.length > 0 && (
                <div className="pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                  <h4 className="text-xs font-bold text-[#172033] dark:text-white mb-2">
                    Credit Repayments
                  </h4>
                  <div className="max-h-40 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
                    {selectedCreditPayments.map((p) => (
                      <div
                        key={p.creditPaymentId}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-[#172033] dark:text-slate-200 capitalize">
                            {p.paymentMethod.replace('_', ' ')}
                            {p.reference ? ` · ${p.reference}` : ''}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                            {formatDateTime(p.createdAt)}
                          </p>
                        </div>
                        <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          +{formatMoney(p.amountMinor, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 shrink-0">
                  <UserCheck className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h3 className="text-base font-bold text-[#172033] dark:text-white">
                  {editing ? 'Edit Customer' : 'Register Customer'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-xl text-slate-500 hover:text-[#172033] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Pricing Tier{' '}
                    {!wholesalePlanEnabled ? (
                      <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">(Business+)</span>
                    ) : !canEdit ? (
                      <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">(Supervisor+)</span>
                    ) : null}
                  </label>
                  <select
                    disabled={!canAssignTier}
                    value={canAssignTier ? priceTier : editing?.priceTier || 'retail'}
                    onChange={(e) => setPriceTier(e.target.value as PriceTier)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-100 dark:disabled:bg-slate-800/50 disabled:text-slate-400"
                  >
                    <option value="retail">Retail</option>
                    <option value="wholesale">Wholesale</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Credit Limit ({currency}){' '}
                    {!loyaltyCreditPlanEnabled ? (
                      <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">(Pro+)</span>
                    ) : !canEdit ? (
                      <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">(Supervisor+)</span>
                    ) : null}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={!canAssignCreditLimit}
                    value={creditLimitStr}
                    onChange={(e) => setCreditLimitStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-100 dark:disabled:bg-slate-800/50 disabled:text-slate-400"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Collect Credit Payment Modal */}
      {paymentModalOpen && selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleCollectCreditPayment(e)}
            className="api-glass-card rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 shrink-0">
                  <CreditCard className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Collect Credit Payment · {selectedCustomer.fullName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="p-1.5 rounded-xl text-slate-500 hover:text-[#172033] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-300">Current Balance Owed</span>
              <span className="font-mono font-bold text-rose-700 dark:text-rose-400 tabular-nums">
                {formatMoney(selectedCustomer.creditBalanceMinor || 0, currency)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Amount ({currency}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payAmountStr}
                  onChange={(e) => setPayAmountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Payment Method
                </label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as SinglePaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="cash">Cash (Open Shift Drawer)</option>
                  <option value="mobile_money">Mobile Money</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
            </div>

            {payMethod === 'cash' && !activeCashSession && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl p-2.5">
                No open Cash Register shift found for your user at this branch. Open a shift first or choose Mobile Money / Bank Transfer.
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Reference (Optional)
                </label>
                <input
                  type="text"
                  value={payReference}
                  onChange={(e) => setPayReference(e.target.value)}
                  placeholder="MoMo / Bank ref"
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Installment / settlement"
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={payingCredit || (payMethod === 'cash' && !activeCashSession)}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
              >
                {payingCredit ? 'Recording...' : 'Record Payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
