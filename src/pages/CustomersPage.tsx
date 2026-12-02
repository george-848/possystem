import React, { useMemo, useState } from 'react';
import {
  CreditCard,
  Edit2,
  Mail,
  MapPin,
  Phone,
  Plus,
  ReceiptText,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney, fromMinorUnits, toMinorUnits } from '../lib/money';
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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 font-display">
            Customer Directory &amp; Credit Accounts
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage retail &amp; wholesale pricing tiers, loyalty points, store credit wallets, and credit balances.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Register Customer
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
        <div className="relative">
          <Search className="w-4 h-4 text-sky-600 dark:text-sky-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customers by name, phone number, or email..."
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className={selectedCustomer ? 'lg:col-span-7' : 'lg:col-span-12'}>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Contact</th>
                    <th className="py-2.5 px-4 text-right">Points / Credit</th>
                    <th className="py-2.5 px-4 text-right">Balance Owed</th>
                    <th className="py-2.5 px-4 text-right">Lifetime Spend</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500 dark:text-slate-400">
                        <UserCheck className="w-7 h-7 mx-auto text-sky-500 dark:text-sky-400 mb-2" />
                        No customers registered yet.
                      </td>
                    </tr>
                  ) : (
                    filteredCustomers.map((c) => {
                      const isSelected = selectedCustomer?.customerId === c.customerId;
                      const owed = c.creditBalanceMinor || 0;
                      const storeCredit = c.storeCreditMinor || 0;
                      const points = c.loyaltyPoints || 0;
                      return (
                        <tr
                          key={c.customerId}
                          onClick={() => setSelectedCustomerId(c.customerId)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-indigo-50/60 dark:bg-indigo-950/35'
                              : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <td className="py-2.5 px-4">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {c.fullName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {c.priceTier === 'wholesale' ? 'Wholesale' : 'Retail'} ·{' '}
                              {branchMap.get(c.branchId) || c.branchId}
                            </p>
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400 space-y-0.5">
                            {c.phone && (
                              <p className="font-mono flex items-center gap-1">
                                <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />{' '}
                                {c.phone}
                              </p>
                            )}
                            {c.email && (
                              <p className="flex items-center gap-1">
                                <Mail className="w-3 h-3 text-indigo-500 dark:text-indigo-400" />{' '}
                                {c.email}
                              </p>
                            )}
                            {!c.phone && !c.email && <span>—</span>}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                            <p className="text-slate-800 dark:text-slate-200">{points} pts</p>
                            {storeCredit > 0 && (
                              <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                SC: {formatMoney(storeCredit, currency)}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                            {owed > 0 ? (
                              <span className="font-semibold text-rose-700 dark:text-rose-400">
                                {formatMoney(owed, currency)}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            <p>{formatMoney(c.totalPurchasesMinor, currency)}</p>
                            <p className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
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
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Edit customer"
                              >
                                <Edit2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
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
          </div>
        </div>

        {/* Purchase History & Credit Panel */}
        {selectedCustomer && (
          <div className="lg:col-span-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 sticky top-20 space-y-4">
              <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {selectedCustomer.fullName}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {selectedCustomer.priceTier === 'wholesale' ? 'Wholesale Tier' : 'Retail Tier'} ·{' '}
                    {selectedCustomer.phone || 'No phone'} · {selectedCustomer.email || 'No email'}
                  </p>
                  {selectedCustomer.address && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-rose-500 dark:text-rose-400" />{' '}
                      {selectedCustomer.address}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCustomerId(null)}
                  className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Loyalty Points</p>
                  <p className="text-sm font-bold text-indigo-700 dark:text-indigo-400 font-mono tabular-nums">
                    {selectedCustomer.loyaltyPoints || 0} pts
                  </p>
                </div>
                <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Store Credit Wallet</p>
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                    {formatMoney(selectedCustomer.storeCreditMinor || 0, currency)}
                  </p>
                </div>
                <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Credit Balance Owed
                  </p>
                  <p
                    className={`text-sm font-bold font-mono tabular-nums ${
                      (selectedCustomer.creditBalanceMinor || 0) > 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {formatMoney(selectedCustomer.creditBalanceMinor || 0, currency)}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                    Limit: {formatMoney(selectedCustomer.creditLimitMinor || 0, currency)}
                  </p>
                </div>
                <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Lifetime Spend</p>
                  <p className="text-sm font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                    {formatMoney(selectedCustomer.totalPurchasesMinor, currency)}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                    {selectedCustomer.transactionCount} orders
                  </p>
                </div>
              </div>

              {canCollectPayment && (selectedCustomer.creditBalanceMinor || 0) > 0 && (
                <button
                  type="button"
                  onClick={() => openCollectModal(selectedCustomer)}
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Collect Credit Payment
                </button>
              )}

              <div>
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  Purchase History
                </h4>
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {customerHistory.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      <ReceiptText className="w-5 h-5 mx-auto text-emerald-500 dark:text-emerald-400 mb-1" />
                      No sales linked to this customer yet.
                    </div>
                  ) : (
                    customerHistory.map((sale) => (
                      <div key={sale.saleId} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {sale.transactionNumber}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDateTime(sale.createdAt)} · {sale.itemCount} items
                            {(sale.creditBalanceMinor || 0) > 0 && (
                              <span className="text-rose-600 dark:text-rose-400 font-medium">
                                {' '}
                                · Credit: {formatMoney(sale.creditBalanceMinor || 0, currency)}
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {formatMoney(sale.totalMinor, currency)}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                            {sale.paymentStatus}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {selectedCreditPayments.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    Credit Repayments
                  </h4>
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedCreditPayments.map((p) => (
                      <div
                        key={p.creditPaymentId}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-medium text-slate-800 dark:text-slate-200 capitalize">
                            {p.paymentMethod.replace('_', ' ')}
                            {p.reference ? ` · ${p.reference}` : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-md w-full p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-4">
              {editing ? 'Edit Customer' : 'Register Customer'}
            </h3>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Pricing Tier{' '}
                    {!wholesalePlanEnabled ? (
                      <span className="text-[10px] font-normal text-slate-400">(Business+)</span>
                    ) : !canEdit ? (
                      <span className="text-[10px] font-normal text-slate-400">(Supervisor+)</span>
                    ) : null}
                  </label>
                  <select
                    disabled={!canAssignTier}
                    value={canAssignTier ? priceTier : editing?.priceTier || 'retail'}
                    onChange={(e) => setPriceTier(e.target.value as PriceTier)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 disabled:bg-slate-50 dark:disabled:bg-slate-800/50 disabled:text-slate-400"
                  >
                    <option value="retail">Retail</option>
                    <option value="wholesale">Wholesale</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Credit Limit ({currency}){' '}
                    {!loyaltyCreditPlanEnabled ? (
                      <span className="text-[10px] font-normal text-slate-400">(Pro+)</span>
                    ) : !canEdit ? (
                      <span className="text-[10px] font-normal text-slate-400">(Supervisor+)</span>
                    ) : null}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={!canAssignCreditLimit}
                    value={creditLimitStr}
                    onChange={(e) => setCreditLimitStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 disabled:bg-slate-50 dark:disabled:bg-slate-800/50 disabled:text-slate-400"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-50"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4">
          <form
            onSubmit={(e) => void handleCollectCreditPayment(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-md w-full p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Collect Credit Payment · {selectedCustomer.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-300">Current Balance Owed</span>
              <span className="font-mono font-bold text-rose-700 dark:text-rose-400 tabular-nums">
                {formatMoney(selectedCustomer.creditBalanceMinor || 0, currency)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Amount ({currency}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payAmountStr}
                  onChange={(e) => setPayAmountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Method
                </label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as SinglePaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="cash">Cash (Open Shift Drawer)</option>
                  <option value="mobile_money">Mobile Money</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
            </div>

            {payMethod === 'cash' && !activeCashSession && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded p-2">
                No open Cash Register shift found for your user at this branch. Open a shift first or choose Mobile Money / Bank Transfer.
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reference (Optional)
                </label>
                <input
                  type="text"
                  value={payReference}
                  onChange={(e) => setPayReference(e.target.value)}
                  placeholder="MoMo / Bank ref"
                  className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Installment / settlement"
                  className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={payingCredit || (payMethod === 'cash' && !activeCashSession)}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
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
