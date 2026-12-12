import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  Plus,
  Receipt,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
  TableToolbar,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney, getDateKey, toMinorUnits } from '../lib/money';
import { createExpense, decideExpense } from '../services/operationsService';
import type { Expense, ExpensePaymentSource } from '../types/pos';

const EXPENSE_CATEGORIES = [
  'Utilities & Power',
  'Store Supplies',
  'Transport & Delivery',
  'Maintenance & Repairs',
  'Staff Welfare',
  'Marketing & Signage',
  'Rent & Facility',
  'Miscellaneous',
];

const PAYMENT_SOURCE_LABELS: Record<ExpensePaymentSource, string> = {
  cash_drawer: 'Store Cash Register (Till)',
  petty_cash: 'Petty Cash / Safe',
  mobile_money: 'Mobile Money',
  bank_transfer: 'Bank Transfer',
  card: 'Card',
};

export default function ExpensesPage() {
  const {
    userProfile,
    organization,
    systemSettings,
    authorizedBranches,
    activeBranchId,
    hasPermission,
  } = useAuth();
  const { expenses, cashSessions } = useData();
  const { notify } = useToast();

  const canCreate = hasPermission('expenses.create');
  const canApprove = hasPermission('expenses.approve');
  const currency = organization?.currencySymbol || 'GH₵';
  const approvalLimit = systemSettings?.expenseApprovalLimitMinor ?? 50000;

  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [expBranchId, setExpBranchId] = useState(activeBranchId);
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [expenseDate, setExpenseDate] = useState(getDateKey());
  const [attachmentNote, setAttachmentNote] = useState('');
  const [paymentSource, setPaymentSource] = useState<ExpensePaymentSource>('cash_drawer');
  const [selectedCashSessionId, setSelectedCashSessionId] = useState('');

  const openSessionsForSelectedBranch = useMemo(() => {
    const targetBranch = expBranchId || activeBranchId;
    return cashSessions.filter((cs) => cs.branchId === targetBranch && cs.status === 'open');
  }, [cashSessions, expBranchId, activeBranchId]);

  const effectiveCashSessionId = useMemo(() => {
    if (paymentSource !== 'cash_drawer') return '';
    if (
      selectedCashSessionId &&
      openSessionsForSelectedBranch.some((s) => s.sessionId === selectedCashSessionId)
    ) {
      return selectedCashSessionId;
    }
    const mine = openSessionsForSelectedBranch.find((s) => s.cashierId === userProfile?.uid);
    return mine?.sessionId || openSessionsForSelectedBranch[0]?.sessionId || '';
  }, [paymentSource, selectedCashSessionId, openSessionsForSelectedBranch, userProfile?.uid]);

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of authorizedBranches) map.set(b.branchId, `${b.branchCode} · ${b.branchName}`);
    return map;
  }, [authorizedBranches]);

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (branchFilter !== 'all' && e.branchId !== branchFilter) return false;
      if (statusFilter !== 'all' && e.approvalStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        e.category.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q)
      );
    });
  }, [expenses, search, branchFilter, statusFilter]);

  const paginatedExpenses = useMemo(() => {
    const safePage = Math.min(page, Math.max(1, Math.ceil(filteredExpenses.length / pageSize)));
    const start = (safePage - 1) * pageSize;
    return filteredExpenses.slice(start, start + pageSize);
  }, [filteredExpenses, page]);

  const totals = useMemo(() => {
    let approved = 0;
    let pending = 0;
    let overLimit = 0;
    for (const e of filteredExpenses) {
      if (e.approvalStatus === 'approved') approved += e.amountMinor;
      if (e.approvalStatus === 'pending') pending += e.amountMinor;
      if (e.amountMinor > approvalLimit) overLimit += 1;
    }
    return { approved, pending, overLimit };
  }, [filteredExpenses, approvalLimit]);

  const handleSubmitExpense = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!organization) return;
    const amountMinor = toMinorUnits(amountStr);
    if (amountMinor <= 0) {
      notify('error', 'Invalid Amount', 'Expense amount must be greater than zero.');
      return;
    }
    if (description.trim().length < 2) {
      notify('error', 'Invalid Description', 'Provide a clear expense description.');
      return;
    }

    if (paymentSource === 'cash_drawer' && !effectiveCashSessionId) {
      notify(
        'error',
        'No Open Cash Register',
        'Open a Cash Register shift first to deduct from the till, or choose another payment source.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const result = await createExpense({
        organizationId: organization.organizationId,
        branchId: expBranchId || activeBranchId,
        category,
        description: description.trim(),
        amountMinor,
        expenseDate,
        attachmentNote: attachmentNote.trim() || undefined,
        paymentSource,
        cashSessionId: paymentSource === 'cash_drawer' ? effectiveCashSessionId : undefined,
        autoApprove: canApprove,
        deductFromCashNow: paymentSource === 'cash_drawer' && Boolean(effectiveCashSessionId),
      });
      notify(
        'success',
        result.approvalStatus === 'approved' ? 'Expense Recorded & Approved' : 'Expense Submitted',
        result.cashDeducted
          ? 'Saved to expenses and deducted from the open Cash Register shift.'
          : result.approvalStatus === 'approved'
            ? 'Expense approved and included in branch reports.'
            : 'Expense recorded and queued for approval.'
      );
      setModalOpen(false);
      setDescription('');
      setAmountStr('');
      setAttachmentNote('');
    } catch (err) {
      notify('error', 'Submit Failed', err instanceof Error ? err.message : 'Unable to record expense.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (exp: Expense, decision: 'approved' | 'rejected') => {
    if (!organization) return;
    setSubmitting(true);
    try {
      const res = await decideExpense({
        expenseId: exp.expenseId,
        organizationId: organization.organizationId,
        branchId: exp.branchId,
        decision,
        amountMinor: exp.amountMinor,
      });
      if (decision === 'approved' && res.cashSessionClosed) {
        notify(
          'info',
          'Expense Approved (Shift Already Closed)',
          `${exp.description} (${formatMoney(exp.amountMinor, currency)}) approved, but its linked cash register was already closed.`
        );
      } else {
        notify(
          decision === 'approved' ? 'success' : 'info',
          `Expense ${decision === 'approved' ? 'Approved' : 'Rejected'}`,
          res.cashDeductedNow
            ? `${exp.description} (${formatMoney(exp.amountMinor, currency)}) approved and deducted from Cash Register.`
            : `${exp.description} (${formatMoney(exp.amountMinor, currency)})`
        );
      }
    } catch (err) {
      notify('error', 'Decision Failed', err instanceof Error ? err.message : 'Failed to update expense.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumb="Financial Operations"
        title="Branch Expenses"
        subtitle={`Track operating costs, deduct till expenses from active Cash Register shifts, and enforce approval thresholds (Policy limit: ${formatMoney(approvalLimit, currency)}).`}
        icon={<Wallet className="w-5 h-5" />}
        actions={
          canCreate ? (
            <button
              type="button"
              onClick={() => {
                const targetBranch = activeBranchId || authorizedBranches[0]?.branchId || '';
                const hasOpen = cashSessions.some(
                  (cs) => cs.branchId === targetBranch && cs.status === 'open'
                );
                setExpBranchId(targetBranch);
                setPaymentSource(hasOpen ? 'cash_drawer' : 'petty_cash');
                setSelectedCashSessionId('');
                setModalOpen(true);
              }}
              className="group inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:from-[#1E40AF] hover:to-[#1D4ED8] text-white text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4 enterprise-swing" />
              Record Expense
            </button>
          ) : undefined
        }
      />

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Approved Expenses"
          value={formatMoney(totals.approved, currency)}
          icon={<CheckCircle2 className="w-4 h-4" />}
          iconTone="success"
          subtitle="Included in P&L reports"
        />
        <KpiCard
          title="Pending Approval"
          value={formatMoney(totals.pending, currency)}
          icon={<Clock className="w-4 h-4" />}
          iconTone="warning"
          subtitle="Awaiting manager sign-off"
        />
        <KpiCard
          title="Recorded Vouchers"
          value={filteredExpenses.length}
          icon={<Receipt className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Matching active filters"
        />
        <KpiCard
          title="Above Policy Limit"
          value={totals.overLimit}
          icon={<AlertTriangle className="w-4 h-4" />}
          iconTone={totals.overLimit > 0 ? 'danger' : 'teal'}
          subtitle={`Over ${formatMoney(approvalLimit, currency)}`}
        />
      </div>

      {/* Filters */}
      <TableToolbar
        search={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        searchPlaceholder="Search expense category or description..."
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Branches</option>
              {authorizedBranches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.branchCode} — {b.branchName}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        }
      />

      {/* Table */}
      <div className="api-glass-card overflow-hidden">
        {filteredExpenses.length === 0 ? (
          <EmptyState
            icon={<CreditCard className="w-5 h-5" />}
            title="No expenses recorded"
            description="No operating expenses match the active branch, status, or search filters."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="api-glass-header-strip text-[11px] uppercase tracking-wider font-semibold text-[#64748B] dark:text-slate-300 border-b border-[#E2E8F0] dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Category &amp; Description</th>
                    <th className="py-3 px-4">Branch</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    {canApprove && <th className="py-3 px-4 text-right">Decision</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-[13px]">
                  {paginatedExpenses.map((exp) => (
                    <tr key={exp.expenseId} className="hover:bg-[#F5F7FB] dark:hover:bg-slate-800/50 transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-mono font-medium text-[#172033] dark:text-white">{exp.expenseDate}</p>
                        <p className="text-[11px] text-[#64748B] dark:text-slate-400 font-mono tabular-nums">
                          {formatDateTime(exp.createdAt)}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[#172033] dark:text-white">{exp.category}</p>
                        <p className="text-xs text-[#64748B] dark:text-slate-300">{exp.description}</p>
                        <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                          {exp.paymentSource && (
                            <span className="inline-flex items-center gap-1 text-[#172033] dark:text-slate-200">
                              <Wallet className="w-3 h-3 text-[#F59E0B] dark:text-amber-400" />
                              {PAYMENT_SOURCE_LABELS[exp.paymentSource] || exp.paymentSource}
                              {exp.paymentSource === 'cash_drawer' && (
                                <span
                                  className={
                                    exp.cashDeducted
                                      ? 'text-[#16A34A] dark:text-emerald-400 font-medium'
                                      : 'text-[#F59E0B] dark:text-amber-400'
                                  }
                                >
                                  {exp.cashDeducted ? '(Deducted from shift)' : '(Not yet deducted)'}
                                </span>
                              )}
                            </span>
                          )}
                          {exp.attachmentNote && <span>Voucher: {exp.attachmentNote}</span>}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#172033] dark:text-slate-200">
                        {branchMap.get(exp.branchId) || exp.branchId}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-white">
                        {formatMoney(exp.amountMinor, currency)}
                        {exp.amountMinor > approvalLimit && (
                          <span className="block text-[11px] font-sans text-[#F59E0B] dark:text-amber-400">
                            Above standard limit
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge
                          tone={
                            exp.approvalStatus === 'approved'
                              ? 'success'
                              : exp.approvalStatus === 'rejected'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {exp.approvalStatus === 'approved'
                            ? 'Approved'
                            : exp.approvalStatus === 'rejected'
                              ? 'Rejected'
                              : 'Pending'}
                        </StatusBadge>
                      </td>
                      {canApprove && (
                        <td className="py-3 px-4 text-right">
                          {exp.approvalStatus === 'pending' ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleDecision(exp, 'approved')}
                                className="p-1.5 rounded-lg bg-[#16A34A] text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                                title="Approve expense"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleDecision(exp, 'rejected')}
                                className="p-1.5 rounded-lg bg-[#DC2626] text-white hover:bg-red-700 transition-colors cursor-pointer"
                                title="Reject expense"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-[#64748B] dark:text-slate-400">Settled</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalItems={filteredExpenses.length}
              onPageChange={setPage}
            />
          </>
        )}
      </div>

      {/* Create Expense Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/70 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-md w-full p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </span>
              <h3 className="text-base font-bold text-[#172033] dark:text-white">
                Record Branch Expense
              </h3>
            </div>
            <form onSubmit={(e) => void handleSubmitExpense(e)} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                    Branch *
                  </label>
                  <select
                    value={expBranchId}
                    onChange={(e) => setExpBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {authorizedBranches.map((b) => (
                      <option key={b.branchId} value={b.branchId}>
                        {b.branchCode} — {b.branchName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                    Amount ({organization?.currency || 'GHS'}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={amountStr}
                    onChange={(e) => setAmountStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] font-mono focus:outline-none focus:border-[#2563EB]"
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                    Category *
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                    Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                  Description *
                </label>
                <input
                  type="text"
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
                  placeholder="e.g. ECG prepaid meter top-up"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                    Paid From (Source) *
                  </label>
                  <select
                    value={paymentSource}
                    onChange={(e) => setPaymentSource(e.target.value as ExpensePaymentSource)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="cash_drawer">Store Cash Register (Deduct from Shift Till)</option>
                    <option value="petty_cash">Petty Cash / Safe</option>
                    <option value="mobile_money">Mobile Money</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="card">Card</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                    Receipt / Voucher Reference
                  </label>
                  <input
                    type="text"
                    value={attachmentNote}
                    onChange={(e) => setAttachmentNote(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
                    placeholder="Optional receipt number"
                  />
                </div>
              </div>
              {paymentSource === 'cash_drawer' && (
                <div>
                  {openSessionsForSelectedBranch.length > 0 ? (
                    <div>
                      <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                        Open Cash Register Shift *
                      </label>
                      <select
                        value={effectiveCashSessionId}
                        onChange={(e) => setSelectedCashSessionId(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      >
                        {openSessionsForSelectedBranch.map((s) => (
                          <option key={s.sessionId} value={s.sessionId}>
                            {s.cashierName || s.cashierId} — Expected:{' '}
                            {formatMoney(s.expectedClosingBalanceMinor, currency)}
                          </option>
                        ))}
                      </select>
                      <p className="mt-1 text-[11px] text-[#16A34A] dark:text-emerald-400">
                        Amount will be recorded as a cash withdrawal on this shift and shown on the End-of-Day Closing Report.
                      </p>
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200">
                      No cash register shift is currently open for this branch. Open a shift in Cash Register first, or select Petty Cash / Mobile Money / Bank Transfer.
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#172033] dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {submitting ? 'Submitting...' : 'Submit Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
