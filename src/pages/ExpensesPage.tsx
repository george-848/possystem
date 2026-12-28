import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Plus,
  Receipt,
  Search,
  Wallet,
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
import { formatDateTime, formatMoney, getDateKey, timestampToDate, toMinorUnits } from '../lib/money';
import { createExpense, decideExpense } from '../services/operationsService';
import type { Expense, ExpensePaymentSource } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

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

type ExpenseStatusChip = 'all' | 'pending' | 'approved' | 'rejected' | 'above_limit';
type ExpenseSortOption = 'newest' | 'oldest' | 'highest_amount' | 'lowest_amount';
type DateFilterPreset = 'allTime' | 'today' | 'last7' | 'last30' | 'thisMonth' | 'thisYear' | 'custom';

const DATE_PRESET_LABELS: Record<DateFilterPreset, string> = {
  allTime: 'All Time',
  today: 'Today',
  last7: 'Last 7 Days',
  last30: 'Last 30 Days',
  thisMonth: 'This Month',
  thisYear: 'This Year',
  custom: 'Custom Range',
};

function getExpenseTimeMs(exp: Expense): number {
  if (exp.expenseDate && /^\d{4}-\d{2}-\d{2}$/.test(exp.expenseDate)) {
    const parsed = new Date(`${exp.expenseDate}T12:00:00`).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return timestampToDate(exp.createdAt).getTime();
}

function matchesDatePreset(
  ms: number,
  preset: DateFilterPreset,
  customStart: string,
  customEnd: string
): boolean {
  if (preset === 'allTime') return true;
  if (!Number.isFinite(ms) || ms <= 0) return false;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (preset === 'today') return ms >= startOfToday.getTime() && ms <= endOfToday.getTime();
  if (preset === 'last7') {
    const start = new Date(startOfToday);
    start.setDate(start.getDate() - 6);
    return ms >= start.getTime() && ms <= endOfToday.getTime();
  }
  if (preset === 'last30') {
    const start = new Date(startOfToday);
    start.setDate(start.getDate() - 29);
    return ms >= start.getTime() && ms <= endOfToday.getTime();
  }
  if (preset === 'thisMonth') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return ms >= start.getTime() && ms <= endOfToday.getTime();
  }
  if (preset === 'thisYear') {
    const start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
    return ms >= start.getTime() && ms <= endOfToday.getTime();
  }
  const startMs = customStart ? new Date(`${customStart}T00:00:00`).getTime() : 0;
  const endMs = customEnd ? new Date(`${customEnd}T23:59:59.999`).getTime() : Number.POSITIVE_INFINITY;
  return ms >= startMs && ms <= endMs;
}

export default function ExpensesPage() {
  const {
    userProfile,
    organization,
    systemSettings,
    authorizedBranches,
    activeBranchId,
    hasPermission,
    userRole,
    isSuperAdmin,
  } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { expenses, cashSessions } = useCoreData();
  const { notify } = useToast();

  const canCreate = hasPermission('expenses.create');
  const canApprove = hasPermission('expenses.approve');
  const currency = organization?.currencySymbol || 'GH₵';
  const approvalLimit = systemSettings?.expenseApprovalLimitMinor ?? 50000;

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [branchFilter, setBranchFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<ExpenseStatusChip>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | ExpensePaymentSource>('all');
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('allTime');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [sortBy, setSortBy] = useState<ExpenseSortOption>('newest');
  const [selectedExpenseId, setSelectedExpenseId] = useState<string | null>(null);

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
    for (const b of authorizedBranches) map.set(b.branchId, b.branchName);
    return map;
  }, [authorizedBranches]);

  const baseScopedExpenses = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return expenses.filter((e) => {
      if (branchFilter !== 'all' && e.branchId !== branchFilter) return false;
      if (sourceFilter !== 'all' && e.paymentSource !== sourceFilter) return false;
      if (!matchesDatePreset(getExpenseTimeMs(e), datePreset, customStart, customEnd)) return false;
      if (!q) return true;
      const branchLabel = (branchMap.get(e.branchId) || '').toLowerCase();
      const sourceLabel = e.paymentSource
        ? (PAYMENT_SOURCE_LABELS[e.paymentSource] || e.paymentSource).toLowerCase()
        : '';
      return (
        e.category.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        (e.attachmentNote || '').toLowerCase().includes(q) ||
        branchLabel.includes(q) ||
        sourceLabel.includes(q)
      );
    });
  }, [expenses, branchFilter, sourceFilter, datePreset, customStart, customEnd, deferredSearch, branchMap]);

  const statusCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let aboveLimit = 0;
    for (const e of baseScopedExpenses) {
      if (e.approvalStatus === 'pending') pending += 1;
      if (e.approvalStatus === 'approved') approved += 1;
      if (e.approvalStatus === 'rejected') rejected += 1;
      if (e.amountMinor > approvalLimit) aboveLimit += 1;
    }
    return {
      all: baseScopedExpenses.length,
      pending,
      approved,
      rejected,
      above_limit: aboveLimit,
    };
  }, [baseScopedExpenses, approvalLimit]);

  const filteredExpenses = useMemo(() => {
    const list = baseScopedExpenses.filter((e) => {
      if (statusFilter === 'pending' && e.approvalStatus !== 'pending') return false;
      if (statusFilter === 'approved' && e.approvalStatus !== 'approved') return false;
      if (statusFilter === 'rejected' && e.approvalStatus !== 'rejected') return false;
      if (statusFilter === 'above_limit' && e.amountMinor <= approvalLimit) return false;
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'oldest') return getExpenseTimeMs(a) - getExpenseTimeMs(b);
      if (sortBy === 'highest_amount') return b.amountMinor - a.amountMinor;
      if (sortBy === 'lowest_amount') return a.amountMinor - b.amountMinor;
      return getExpenseTimeMs(b) - getExpenseTimeMs(a);
    });
    return sorted;
  }, [baseScopedExpenses, statusFilter, sortBy, approvalLimit]);

  useEffect(() => {
    setPage(1);
  }, [deferredSearch, branchFilter, statusFilter, sourceFilter, datePreset, customStart, customEnd, sortBy]);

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

  const selectedExpense = useMemo(
    () => expenses.find((e) => e.expenseId === selectedExpenseId) || null,
    [expenses, selectedExpenseId]
  );

  const selectedLinkedSession = useMemo(() => {
    if (!selectedExpense?.cashSessionId) return null;
    return cashSessions.find((s) => s.sessionId === selectedExpense.cashSessionId) || null;
  }, [selectedExpense, cashSessions]);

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

  const statusChips: Array<{ id: ExpenseStatusChip; label: string; count: number }> = [
    { id: 'all', label: 'All', count: statusCounts.all },
    { id: 'pending', label: 'Pending', count: statusCounts.pending },
    { id: 'approved', label: 'Approved', count: statusCounts.approved },
    { id: 'rejected', label: 'Rejected', count: statusCounts.rejected },
    { id: 'above_limit', label: 'Above Limit', count: statusCounts.above_limit },
  ];

  const hasActiveFilters =
    search.trim() !== '' ||
    branchFilter !== 'all' ||
    statusFilter !== 'all' ||
    sourceFilter !== 'all' ||
    datePreset !== 'allTime' ||
    sortBy !== 'newest';

  const statusTone = (status: Expense['approvalStatus']) =>
    status === 'approved' ? 'success' : status === 'rejected' ? 'danger' : 'warning';

  const statusLabel = (status: Expense['approvalStatus']) =>
    status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Pending';

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Finance / Expenses"
        title="Branch Expenses"
        subtitle={`Record daily expenses and payouts (Approval limit: ${formatMoney(approvalLimit, currency)}).`}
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
              <Plus className="w-4 h-4" />
              Record Expense
            </button>
          ) : undefined
        }
      />

      {/* Summary KPI Cards */}
      {!isCashierOnly && (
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
      )}

      {/* Filters, Date Presets, Payment Source & Sort */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search category, description, voucher ref, or branch..."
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
            value={datePreset}
            onChange={(e) => setDatePreset(e.target.value as DateFilterPreset)}
            aria-label="Filter expenses by date"
            className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            {(Object.keys(DATE_PRESET_LABELS) as DateFilterPreset[]).map((key) => (
              <option key={key} value={key}>
                {DATE_PRESET_LABELS[key]}
              </option>
            ))}
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'all' | ExpensePaymentSource)}
            aria-label="Filter expenses by payment source"
            className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="all">All Sources</option>
            <option value="cash_drawer">Cash Register (Till)</option>
            <option value="petty_cash">Petty Cash / Safe</option>
            <option value="mobile_money">Mobile Money</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="card">Card</option>
          </select>

          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            aria-label="Filter expenses by branch"
            className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="all">All Branches</option>
            {authorizedBranches.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.branchName}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ExpenseSortOption)}
            aria-label="Sort expenses"
            className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="highest_amount">Highest Amount</option>
            <option value="lowest_amount">Lowest Amount</option>
          </select>
        </div>

        {datePreset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
              From
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </label>
            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
              To
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {statusChips.map((chip) => {
              const active = statusFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setStatusFilter(chip.id)}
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
                setBranchFilter('all');
                setStatusFilter('all');
                setSourceFilter('all');
                setDatePreset('allTime');
                setCustomStart('');
                setCustomEnd('');
                setSortBy('newest');
              }}
              className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </div>
      </div>

      {/* Expense List & Sticky Voucher Detail Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div
          className={`bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden ${
 selectedExpense ? 'lg:col-span-7' : 'lg:col-span-12'
 }`}
        >
          {filteredExpenses.length === 0 ? (
            <EmptyState
              icon={<CreditCard className="w-5 h-5" />}
              title="No expenses recorded"
              description="No operating expenses match the active search, date, source, or status filters."
            />
          ) : (
            <>
              {/* Mobile cards */}
              <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {paginatedExpenses.map((exp) => {
                  const isSelected = selectedExpenseId === exp.expenseId;
                  return (
                    <div
                      key={exp.expenseId}
                      onClick={() =>
                        setSelectedExpenseId((prev) =>
                          prev === exp.expenseId ? null : exp.expenseId
                        )
                      }
                      className={`p-3.5 space-y-2 cursor-pointer transition-colors ${
 isSelected
 ? 'bg-blue-50/70 dark:bg-blue-950/30'
 : 'hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50'
 }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#0F172A] dark:text-white truncate">
                            {exp.category}
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                            {exp.description}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs font-bold tabular-nums text-[#0F172A] dark:text-white">
                            {formatMoney(exp.amountMinor, currency)}
                          </p>
                          <StatusBadge tone={statusTone(exp.approvalStatus)}>
                            {statusLabel(exp.approvalStatus)}
                          </StatusBadge>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono">{exp.expenseDate}</span>
                        <span>{branchMap.get(exp.branchId) || 'Branch'}</span>
                      </div>
                      {canApprove && exp.approvalStatus === 'pending' && (
                        <div
                          className="flex items-center justify-end gap-1.5 pt-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleDecision(exp, 'approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#16A34A] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleDecision(exp, 'rejected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#DC2626] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            <XCircle className="w-3 h-3" />
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 text-[11px] uppercase tracking-wider font-semibold text-[#64748B] dark:text-slate-300 border-b border-[#E2E8F0] dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Category &amp; Description</th>
                      {!selectedExpense && <th className="py-3 px-4">Branch</th>}
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4">Status</th>
                      {canApprove && <th className="py-3 px-4 text-right">Decision</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-[13px]">
                    {paginatedExpenses.map((exp) => {
                      const isSelected = selectedExpenseId === exp.expenseId;
                      return (
                        <tr
                          key={exp.expenseId}
                          data-active={isSelected ? 'true' : undefined}
                          aria-selected={isSelected}
                          onClick={() =>
                            setSelectedExpenseId((prev) =>
                              prev === exp.expenseId ? null : exp.expenseId
                            )
                          }
                          className={`cursor-pointer transition-colors ${
 isSelected
 ? 'bg-blue-50/70 dark:bg-blue-950/30'
 : 'hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50'
 }`}
                        >
                          <td className="py-3 px-4">
                            <p className="font-mono text-xs font-medium text-[#0F172A] dark:text-white">
                              {exp.expenseDate}
                            </p>
                            <p className="text-[11px] text-[#64748B] dark:text-slate-400 tabular-nums">
                              {formatDateTime(exp.createdAt)}
                            </p>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-semibold text-xs text-[#0F172A] dark:text-white">
                              {exp.category}
                            </p>
                            <p className="text-xs text-[#64748B] dark:text-slate-300">
                              {exp.description}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
                              {exp.paymentSource && (
                                <span className="inline-flex items-center gap-1 text-[#0F172A] dark:text-slate-200">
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
                                      {exp.cashDeducted ? '(Deducted)' : '(Pending)'}
                                    </span>
                                  )}
                                </span>
                              )}
                              {exp.attachmentNote && <span>Voucher: {exp.attachmentNote}</span>}
                            </div>
                          </td>
                          {!selectedExpense && (
                            <td className="py-3 px-4 text-xs text-[#0F172A] dark:text-slate-200">
                              {branchMap.get(exp.branchId) || exp.branchId}
                            </td>
                          )}
                          <td className="py-3 px-4 text-right text-xs tabular-nums font-semibold text-[#0F172A] dark:text-white">
                            {formatMoney(exp.amountMinor, currency)}
                            {exp.amountMinor > approvalLimit && (
                              <span className="block text-[10px] font-sans text-[#F59E0B] dark:text-amber-400">
                                Above standard limit
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <StatusBadge tone={statusTone(exp.approvalStatus)}>
                              {statusLabel(exp.approvalStatus)}
                            </StatusBadge>
                          </td>
                          {canApprove && (
                            <td
                              className="py-3 px-4 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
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
                                <span className="text-xs text-[#64748B] dark:text-slate-400">
                                  Settled
                                </span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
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

        {/* Sticky Expense Voucher Detail Panel */}
        {selectedExpense && (
          <div className="lg:col-span-5 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3.5 lg:sticky lg:top-20">
            <div className="flex items-start justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                  <h3 className="text-sm font-bold text-[#0F172A] dark:text-white truncate">
                    {selectedExpense.category}
                  </h3>
                  <StatusBadge tone={statusTone(selectedExpense.approvalStatus)}>
                    {statusLabel(selectedExpense.approvalStatus)}
                  </StatusBadge>
                </div>
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedExpense.expenseDate} · {formatDateTime(selectedExpense.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedExpenseId(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close expense details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Voucher Amount
                </p>
                <p className="text-lg font-bold tabular-nums text-[#0F172A] dark:text-white">
                  {formatMoney(selectedExpense.amountMinor, currency)}
                </p>
              </div>
              {selectedExpense.amountMinor > approvalLimit ? (
                <StatusBadge tone="danger">Over Policy Limit</StatusBadge>
              ) : (
                <StatusBadge tone="teal">Within Limit</StatusBadge>
              )}
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Description
                </p>
                <p className="text-slate-800 dark:text-slate-100 mt-0.5">
                  {selectedExpense.description}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Branch
                  </p>
                  <p className="text-slate-800 dark:text-slate-200 mt-0.5">
                    {branchMap.get(selectedExpense.branchId) || selectedExpense.branchId}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Payment Source
                  </p>
                  <p className="text-slate-800 dark:text-slate-200 mt-0.5">
                    {selectedExpense.paymentSource
                      ? PAYMENT_SOURCE_LABELS[selectedExpense.paymentSource] ||
                        selectedExpense.paymentSource
                      : '—'}
                  </p>
                </div>
              </div>

              {selectedExpense.attachmentNote && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Receipt / Voucher Ref
                  </p>
                  <p className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                    {selectedExpense.attachmentNote}
                  </p>
                </div>
              )}

              {selectedExpense.paymentSource === 'cash_drawer' && (
                <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white/70 dark:bg-[#0B1320]/60 p-2.5 text-[11px] space-y-1">
                  <p className="font-semibold text-[#0F172A] dark:text-white">
                    Cash Register Deduction
                  </p>
                  <p
                    className={
                      selectedExpense.cashDeducted
                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                        : 'text-amber-700 dark:text-amber-400 font-medium'
                    }
                  >
                    {selectedExpense.cashDeducted
                      ? 'Deducted from linked shift drawer.'
                      : 'Not yet deducted from a cash shift.'}
                  </p>
                  {selectedLinkedSession && (
                    <p className="text-slate-500 dark:text-slate-400 font-mono">
                      Shift: {selectedLinkedSession.cashierName || selectedLinkedSession.cashierId} (
                      {selectedLinkedSession.status})
                    </p>
                  )}
                </div>
              )}
            </div>

            {canApprove && selectedExpense.approvalStatus === 'pending' && (
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleDecision(selectedExpense, 'rejected')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Reject
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleDecision(selectedExpense, 'approved')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Approve Expense
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Create Expense Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/70 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </span>
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                Record Branch Expense
              </h3>
            </div>
            <form onSubmit={(e) => void handleSubmitExpense(e)} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                    Branch *
                  </label>
                  <select
                    value={expBranchId}
                    onChange={(e) => setExpBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {authorizedBranches.map((b) => (
                      <option key={b.branchId} value={b.branchId}>
                        {b.branchName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                    Amount ({organization?.currency || 'GHS'}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={amountStr}
                    onChange={(e) => setAmountStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] font-mono focus:outline-none focus:border-[#2563EB]"
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                    Category *
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                    Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                  Description *
                </label>
                <input
                  type="text"
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
                  placeholder="e.g. ECG prepaid meter top-up"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                    Paid From (Source) *
                  </label>
                  <select
                    value={paymentSource}
                    onChange={(e) => setPaymentSource(e.target.value as ExpensePaymentSource)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="cash_drawer">Store Cash Register (Deduct from Shift Till)</option>
                    <option value="petty_cash">Petty Cash / Safe</option>
                    <option value="mobile_money">Mobile Money</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="card">Card</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                    Receipt / Voucher Reference
                  </label>
                  <input
                    type="text"
                    value={attachmentNote}
                    onChange={(e) => setAttachmentNote(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
                    placeholder="Optional receipt number"
                  />
                </div>
              </div>
              {paymentSource === 'cash_drawer' && (
                <div>
                  {openSessionsForSelectedBranch.length > 0 ? (
                    <div>
                      <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
                        Open Cash Register Shift *
                      </label>
                      <select
                        value={effectiveCashSessionId}
                        onChange={(e) => setSelectedCashSessionId(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 cursor-pointer"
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
