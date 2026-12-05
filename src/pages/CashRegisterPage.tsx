import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { CashClosingReportModal } from '../components/CashClosingReportModal';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney, fromMinorUnits, getDateKey, toMinorUnits } from '../lib/money';
import { isSuperAdminOrAccountOwner } from '../lib/permissions';
import { getShiftExpenseSummary } from '../lib/shiftExpenses';
import {
  approveCashSession,
  closeCashSession,
  createExpense,
  openCashSession,
  recordCashMovement,
  reopenCashSession,
  updateCashSessionOpeningBalance,
} from '../services/operationsService';
import type { CashSession } from '../types/pos';

const DRAWER_EXPENSE_CATEGORIES = [
  'Utilities & Power',
  'Store Supplies',
  'Transport & Delivery',
  'Maintenance & Repairs',
  'Staff Welfare',
  'Marketing & Signage',
  'Rent & Facility',
  'Miscellaneous',
];

export function CashRegisterPage() {
  const {
    userProfile,
    userRole,
    organization,
    systemSettings,
    activeBranchId,
    activeBranch,
    hasPermission,
  } = useAuth();
  const { cashSessions, sales, refunds, expenses } = useData();
  const { memberships } = useEntitlements();
  const { notify } = useToast();

  const [openingFloatStr, setOpeningFloatStr] = useState('0');
  const [closingCountStr, setClosingCountStr] = useState('');
  const [moveType, setMoveType] = useState<'deposit' | 'withdrawal'>('deposit');
  const [moveAmtStr, setMoveAmtStr] = useState('');
  const [moveNotes, setMoveNotes] = useState('');
  const [recordAsExpense, setRecordAsExpense] = useState(false);
  const [expenseCategory, setExpenseCategory] = useState(DRAWER_EXPENSE_CATEGORIES[1]);
  const [busy, setBusy] = useState(false);
  const [reportSession, setReportSession] = useState<CashSession | null>(null);
  const [selectedOpenSessionId, setSelectedOpenSessionId] = useState<string>('');
  const [editingOpening, setEditingOpening] = useState(false);
  const [editOpeningStr, setEditOpeningStr] = useState('');
  const [reopenTarget, setReopenTarget] = useState<CashSession | null>(null);
  const [reopenReason, setReopenReason] = useState('');

  const sym = organization?.currencySymbol || 'GH₵';
  const canOpen = hasPermission('cashSessions.open');
  const canClose = hasPermission('cashSessions.close');
  const canApprove = hasPermission('cashSessions.approve');
  const canCreateExpense = hasPermission('expenses.create');
  const canApproveExpense = hasPermission('expenses.approve');
  const isOwnerOrSuperAdmin = useMemo(
    () =>
      isSuperAdminOrAccountOwner({
        user: userProfile,
        role: userRole,
        organization,
        memberships,
      }),
    [userProfile, userRole, organization, memberships]
  );

  const branchSessions = useMemo(
    () => cashSessions.filter((c) => c.branchId === activeBranchId),
    [cashSessions, activeBranchId]
  );

  const openBranchSessions = useMemo(
    () => branchSessions.filter((c) => c.status === 'open'),
    [branchSessions]
  );

  const myOpenSession = useMemo(
    () =>
      openBranchSessions.find((c) => c.cashierId === userProfile?.uid) || null,
    [openBranchSessions, userProfile]
  );

  // Regular cashiers manage only their own open shift; Super Admin / Account Owner can also
  // manage any open or reopened cashier shift in the branch to add missing entries and close again.
  const activeManagedSession = useMemo(() => {
    if (!isOwnerOrSuperAdmin) return myOpenSession;
    if (selectedOpenSessionId) {
      const matched = openBranchSessions.find((s) => s.sessionId === selectedOpenSessionId);
      if (matched) return matched;
    }
    return myOpenSession || openBranchSessions[0] || null;
  }, [isOwnerOrSuperAdmin, myOpenSession, openBranchSessions, selectedOpenSessionId]);

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !userProfile || !activeBranchId) return;
    setBusy(true);
    try {
      const newSessionId = await openCashSession({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        cashierName: userProfile.fullName,
        openingBalanceMinor: toMinorUnits(openingFloatStr),
      });
      setSelectedOpenSessionId(newSessionId);
      notify('success', 'Shift Opened', `Cash register opened at ${activeBranch?.branchName}.`);
      setOpeningFloatStr('0');
    } catch (err) {
      notify('error', 'Failed', err instanceof Error ? err.message : 'Unable to open shift');
    } finally {
      setBusy(false);
    }
  };

  const {
    shiftExpenses: activeShiftExpenses,
    totalShiftExpensesMinor: activeShiftExpensesTotalMinor,
  } = useMemo(
    () => getShiftExpenseSummary(activeManagedSession, expenses),
    [activeManagedSession, expenses]
  );

  const handleCashMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId || !activeManagedSession) return;
    const amt = toMinorUnits(moveAmtStr);
    if (amt <= 0) return;
    setBusy(true);
    try {
      if (moveType === 'withdrawal' && recordAsExpense && canCreateExpense) {
        const desc = moveNotes.trim() || `${expenseCategory} cash expense`;
        if (desc.length < 2) {
          notify('error', 'Description Required', 'Enter a short reason for this expense.');
          setBusy(false);
          return;
        }
        const res = await createExpense({
          organizationId: organization.organizationId,
          branchId: activeBranchId,
          category: expenseCategory,
          description: desc,
          amountMinor: amt,
          expenseDate: getDateKey(),
          paymentSource: 'cash_drawer',
          cashSessionId: activeManagedSession.sessionId,
          autoApprove: canApproveExpense,
          deductFromCashNow: true,
        });
        notify(
          'success',
          'Expense Deducted from Register',
          `${formatMoney(amt, sym)} withdrawn and recorded as ${
            res.approvalStatus === 'approved' ? 'approved' : 'pending'
          } branch expense.`
        );
      } else {
        await recordCashMovement({
          sessionId: activeManagedSession.sessionId,
          organizationId: organization.organizationId,
          branchId: activeBranchId,
          type: moveType,
          amountMinor: amt,
          notes: moveNotes,
        });
        notify('success', 'Cash Movement Recorded', `${moveType} of ${formatMoney(amt, sym)} saved.`);
      }
      setMoveAmtStr('');
      setMoveNotes('');
      setRecordAsExpense(false);
    } catch (err) {
      notify('error', 'Failed', err instanceof Error ? err.message : 'Error recording movement');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOpeningFloat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId || !activeManagedSession || !isOwnerOrSuperAdmin) return;
    setBusy(true);
    try {
      const nextOpeningMinor = toMinorUnits(editOpeningStr);
      await updateCashSessionOpeningBalance({
        sessionId: activeManagedSession.sessionId,
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        openingBalanceMinor: nextOpeningMinor,
      });
      setEditingOpening(false);
      notify(
        'success',
        'Opening Float Updated',
        `Opening balance set to ${formatMoney(nextOpeningMinor, sym)}.`
      );
    } catch (err) {
      notify(
        'error',
        'Update Failed',
        err instanceof Error ? err.message : 'Unable to update opening balance'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId || !activeManagedSession) return;
    setBusy(true);
    try {
      const actualMinor = toMinorUnits(closingCountStr);
      const closingSnapshotBase = { ...activeManagedSession };
      const res = await closeCashSession({
        sessionId: activeManagedSession.sessionId,
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        actualClosingBalanceMinor: actualMinor,
      });
      notify(
        res.differenceMinor === 0 ? 'success' : 'info',
        'Shift Closed',
        `Variance: ${formatMoney(res.differenceMinor, sym)}`
      );
      setClosingCountStr('');
      setEditingOpening(false);
      if (selectedOpenSessionId === activeManagedSession.sessionId) {
        setSelectedOpenSessionId('');
      }
      setReportSession({
        ...closingSnapshotBase,
        actualClosingBalanceMinor: actualMinor,
        differenceMinor: res.differenceMinor,
        status: 'closed',
        closedAt: new Date(),
      });
    } catch (err) {
      notify('error', 'Close Failed', err instanceof Error ? err.message : 'Unable to close shift');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReopen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reopenTarget || !isOwnerOrSuperAdmin) return;
    setBusy(true);
    try {
      await reopenCashSession({
        sessionId: reopenTarget.sessionId,
        organizationId: reopenTarget.organizationId,
        branchId: reopenTarget.branchId,
        reason: reopenReason,
      });
      setSelectedOpenSessionId(reopenTarget.sessionId);
      setEditingOpening(false);
      setClosingCountStr('');
      notify(
        'success',
        'Register Reopened',
        `${reopenTarget.cashierName || 'Cashier'}'s shift is open again. You can now edit entries, record missing sales/movements, and close it again.`
      );
      setReopenTarget(null);
      setReopenReason('');
    } catch (err) {
      notify(
        'error',
        'Reopen Failed',
        err instanceof Error ? err.message : 'Unable to reopen closed cash register'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#0F172A] dark:text-white font-display">
            Cash Register &amp; Cashier Shifts
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            Track opening floats, cash sales, refunds, drawer deposits/withdrawals, and shift sign-off
          </p>
        </div>

        {isOwnerOrSuperAdmin && openBranchSessions.length > 1 && (
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Active Shift:
            </label>
            <select
              value={activeManagedSession?.sessionId || ''}
              onChange={(e) => {
                setSelectedOpenSessionId(e.target.value);
                setEditingOpening(false);
              }}
              className="px-3 py-1.5 text-xs border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
            >
              {openBranchSessions.map((s) => (
                <option key={s.sessionId} value={s.sessionId}>
                  {s.cashierName || s.cashierId}
                  {(s.reopenCount || 0) > 0 ? ' (Reopened)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Active / Reopened Shift Card */}
      {activeManagedSession ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 api-glass-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DAE4F2] dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 shrink-0">
                  <Wallet className="w-4 h-4 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing-idle" />
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white font-display">
                  {activeManagedSession.cashierId === userProfile?.uid
                    ? `Active Open Shift — ${activeManagedSession.cashierName || 'Cashier'}`
                    : `Managing Open Shift — ${activeManagedSession.cashierName || activeManagedSession.cashierId}`}
                </h3>
                {(activeManagedSession.reopenCount || 0) > 0 && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    <RotateCcw className="w-3 h-3 hubnet-icon-swing" />
                    Reopened ({activeManagedSession.reopenCount}x)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReportSession(activeManagedSession)}
                  className="api-pill-btn px-3 py-1.5 text-[11px] font-semibold text-[#0F172A] dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                  Shift Report
                </button>
                <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wide">
                  OPEN
                </span>
              </div>
            </div>

            {(activeManagedSession.reopenCount || 0) > 0 && (
              <div className="p-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5 hubnet-icon-swing" />
                <div>
                  <span className="font-semibold">Reopened for adjustment:</span>{' '}
                  {activeManagedSession.reopenReason
                    ? activeManagedSession.reopenReason
                    : 'Add missing cash movements, edit opening balance, or process missed POS sales/refunds, then submit closing count again.'}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 pt-0.5">
              <div>
                <div className="flex items-center gap-1.5">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Opening Balance</p>
                  {isOwnerOrSuperAdmin && !editingOpening && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditOpeningStr(
                          fromMinorUnits(activeManagedSession.openingBalanceMinor).toFixed(2)
                        );
                        setEditingOpening(true);
                      }}
                      className="text-[11px] font-semibold text-[#2546D0] dark:text-blue-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                      title="Edit opening float"
                    >
                      <Edit3 className="w-3 h-3 hubnet-icon-swing" />
                      Edit
                    </button>
                  )}
                </div>
                {editingOpening && isOwnerOrSuperAdmin ? (
                  <form
                    onSubmit={(e) => void handleSaveOpeningFloat(e)}
                    className="mt-1 flex items-center gap-1.5"
                  >
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editOpeningStr}
                      onChange={(e) => setEditOpeningStr(e.target.value)}
                      className="w-24 px-2.5 py-1 text-xs font-mono border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-[#2546D0] hover:bg-[#1C36AD] text-white rounded-xl transition-colors disabled:opacity-50"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingOpening(false)}
                      className="p-1 text-slate-500 hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white cursor-pointer"
                      aria-label="Cancel editing opening float"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <p className="text-sm font-bold font-mono tabular-nums text-[#0F172A] dark:text-white mt-0.5">
                    {formatMoney(activeManagedSession.openingBalanceMinor, sym)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Cash Sales</p>
                <p className="text-sm font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                  +{formatMoney(activeManagedSession.cashSalesMinor, sym)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Cash Refunds</p>
                <p className="text-sm font-bold font-mono tabular-nums text-rose-700 dark:text-rose-400 mt-0.5">
                  -{formatMoney(activeManagedSession.cashRefundsMinor, sym)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Deposits</p>
                <p className="text-sm font-bold font-mono tabular-nums text-[#0F172A] dark:text-white mt-0.5">
                  +{formatMoney(activeManagedSession.cashDepositsMinor, sym)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Withdrawals</p>
                <p className="text-sm font-bold font-mono tabular-nums text-[#0F172A] dark:text-white mt-0.5">
                  -{formatMoney(activeManagedSession.cashWithdrawalsMinor, sym)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Expected Closing</p>
                <p className="text-sm font-bold font-mono tabular-nums text-[#2546D0] dark:text-blue-400 mt-0.5">
                  {formatMoney(activeManagedSession.expectedClosingBalanceMinor, sym)}
                </p>
              </div>
            </div>

            {/* Deposit / Withdrawal / Cash Expense Form */}
            <form
              onSubmit={(e) => void handleCashMovement(e)}
              className="pt-3.5 border-t border-[#DAE4F2] dark:border-slate-800 space-y-2.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <select
                  value={moveType}
                  onChange={(e) => {
                    const nextType = e.target.value as 'deposit' | 'withdrawal';
                    setMoveType(nextType);
                    if (nextType !== 'withdrawal') setRecordAsExpense(false);
                  }}
                  className="sm:col-span-3 px-2.5 py-2 text-xs border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-[#F8FAFE] dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                >
                  <option value="deposit">Cash Deposit (+)</option>
                  <option value="withdrawal">Cash Withdrawal (-)</option>
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={moveAmtStr}
                  onChange={(e) => setMoveAmtStr(e.target.value)}
                  placeholder={`Amount (${sym})`}
                  className="sm:col-span-3 px-2.5 py-2 text-xs font-mono border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-[#F8FAFE] dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#2546D0] focus:bg-white dark:focus:bg-[#0F172A]"
                />
                <input
                  type="text"
                  value={moveNotes}
                  onChange={(e) => setMoveNotes(e.target.value)}
                  required={moveType === 'withdrawal' && recordAsExpense}
                  placeholder={
                    moveType === 'withdrawal' && recordAsExpense
                      ? 'Expense description (e.g. ECG top-up) *'
                      : 'Reason / Voucher ref'
                  }
                  className="sm:col-span-4 px-2.5 py-2 text-xs border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-[#F8FAFE] dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#2546D0] focus:bg-white dark:focus:bg-[#0F172A]"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="sm:col-span-2 px-3 py-2 text-xs font-semibold bg-[#2546D0] hover:bg-[#1C36AD] text-white rounded-xl whitespace-nowrap shrink-0 shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Record
                </button>
              </div>

              {moveType === 'withdrawal' && canCreateExpense && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={recordAsExpense}
                      onChange={(e) => setRecordAsExpense(e.target.checked)}
                      className="rounded border-[#CBD8EA] dark:border-slate-600 accent-[#2546D0]"
                    />
                    <span>Also record as Branch Expense (updates Expenses, Shift Report &amp; Net Profit)</span>
                  </label>

                  {recordAsExpense && (
                    <select
                      value={expenseCategory}
                      onChange={(e) => setExpenseCategory(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-[#F8FAFE] dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                    >
                      {DRAWER_EXPENSE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </form>

            {activeShiftExpenses.length > 0 && (
              <div className="pt-3 border-t border-[#DAE4F2] dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Shift Expenses Recorded ({activeShiftExpenses.length})
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-rose-700 dark:text-rose-400">
                    -{formatMoney(activeShiftExpensesTotalMinor, sym)}
                  </span>
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {activeShiftExpenses.map((ex) => (
                    <div
                      key={ex.expenseId}
                      className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300"
                    >
                      <span className="truncate">
                        {ex.category} — {ex.description}
                        {ex.paymentSource === 'cash_drawer' && ex.cashDeducted
                          ? ' · Till'
                          : ''}
                        {ex.approvalStatus === 'pending' ? ' (Pending)' : ''}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#0F172A] dark:text-slate-100 shrink-0">
                        {formatMoney(ex.amountMinor, sym)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {(canClose || isOwnerOrSuperAdmin) && (
            <form
              onSubmit={(e) => void handleCloseShift(e)}
              className="api-glass-card p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center gap-2.5 pb-2.5 border-b border-[#DAE4F2] dark:border-slate-800">
                <span className="api-medallion w-8 h-8 shrink-0">
                  <Lock className="w-4 h-4 text-rose-600 dark:text-rose-400 hubnet-icon-swing" />
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white font-display">
                  {(activeManagedSession.reopenCount || 0) > 0
                    ? 'Close Reopened Shift'
                    : 'Close Cash Shift'}
                </h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Count physical cash in the drawer. After closing, you can print the End-of-Day report.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Actual Counted Balance ({sym}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={closingCountStr}
                  onChange={(e) => setClosingCountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-[#F8FAFE] dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0] focus:bg-white dark:focus:bg-[#0F172A]"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer"
              >
                {busy ? 'Closing...' : 'Submit Closing Count'}
              </button>
            </form>
          )}
        </div>
      ) : null}

      {!myOpenSession && canOpen && (
        <form
          onSubmit={(e) => void handleOpenShift(e)}
          className="api-glass-card p-4 sm:p-5 max-w-md space-y-3"
        >
          <div className="flex items-center gap-2.5 pb-2 border-b border-[#DAE4F2] dark:border-slate-800">
            <span className="api-medallion w-8 h-8 shrink-0">
              <Plus className="w-4 h-4 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
            </span>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white font-display">
              Open New Cash Register Shift
            </h3>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Opening Cash Float ({sym}) *
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={openingFloatStr}
              onChange={(e) => setOpeningFloatStr(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-[#F8FAFE] dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0] focus:bg-white dark:focus:bg-[#0F172A]"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-xs font-semibold shadow-xs whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer"
          >
            {busy ? 'Opening...' : 'Open Register Shift'}
          </button>
        </form>
      )}

      {/* Session History Table */}
      <div className="api-glass-card overflow-hidden">
        <div className="api-glass-header-strip px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white font-display">
            Branch Cash Session History
          </h3>
          {isOwnerOrSuperAdmin && (
            <span className="text-[11px] text-slate-600 dark:text-slate-300">
              Super Admin / Account Owner can reopen closed registers to adjust or add missing entries.
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="api-glass-header-strip text-xs text-slate-700 dark:text-slate-200">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Cashier</th>
                <th className="text-left px-4 py-2.5 font-semibold">Opened</th>
                <th className="text-right px-4 py-2.5 font-semibold">Opening</th>
                <th className="text-right px-4 py-2.5 font-semibold">Expected</th>
                <th className="text-right px-4 py-2.5 font-semibold">Actual</th>
                <th className="text-right px-4 py-2.5 font-semibold">Variance</th>
                <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                <th className="text-right px-4 py-2.5 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DAE4F2] dark:divide-slate-800">
              {branchSessions.map((cs) => (
                <tr key={cs.sessionId} className="hover:bg-[#E9EFF8]/70 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="px-4 py-2.5 text-xs font-semibold text-[#0F172A] dark:text-white">
                    <div>{cs.cashierName || cs.cashierId}</div>
                    {(cs.reopenCount || 0) > 0 && (
                      <div className="text-[10px] font-normal text-amber-700 dark:text-amber-400">
                        Reopened {cs.reopenCount}x
                        {cs.reopenReason ? ` · ${cs.reopenReason}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                    {formatDateTime(cs.openedAt)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-200">
                    {formatMoney(cs.openingBalanceMinor, sym)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-200">
                    {formatMoney(cs.expectedClosingBalanceMinor, sym)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-200">
                    {cs.actualClosingBalanceMinor !== undefined
                      ? formatMoney(cs.actualClosingBalanceMinor, sym)
                      : '—'}
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right font-mono text-xs tabular-nums font-semibold ${
                      (cs.differenceMinor || 0) === 0
                        ? 'text-slate-600 dark:text-slate-300'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {cs.differenceMinor !== undefined
                      ? formatMoney(cs.differenceMinor, sym)
                      : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize font-semibold text-slate-700 dark:text-slate-200">
                    {cs.status}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {(cs.status === 'closed' || cs.status === 'approved') && (
                        <button
                          type="button"
                          onClick={() => setReportSession(cs)}
                          className="api-pill-btn px-2.5 py-1 text-xs font-medium text-[#0F172A] dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                          Print EOD
                        </button>
                      )}
                      {cs.status === 'closed' && isOwnerOrSuperAdmin && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setReopenTarget(cs);
                            setReopenReason('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900/60 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3 hubnet-icon-swing" />
                          Reopen
                        </button>
                      )}
                      {cs.status === 'closed' && canApprove ? (
                        <button
                          type="button"
                          onClick={() =>
                            void approveCashSession(
                              cs.sessionId,
                              cs.organizationId,
                              cs.branchId
                            ).then(() =>
                              notify('success', 'Shift Approved', 'Cash session signed off.')
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 hubnet-icon-swing" />
                          Approve
                        </button>
                      ) : cs.status === 'approved' ? (
                        <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Approved</span>
                      ) : cs.status === 'open' && isOwnerOrSuperAdmin ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOpenSessionId(cs.sessionId);
                            setEditingOpening(false);
                          }}
                          className="api-pill-btn px-2.5 py-1 text-xs font-semibold text-[#2546D0] dark:text-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Manage
                        </button>
                      ) : cs.status === 'open' ? (
                        <span className="text-xs text-slate-500 dark:text-slate-400">—</span>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
              {branchSessions.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-xs text-slate-600 dark:text-slate-300">
                    No cash register sessions opened for this branch yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Reopen Closed Cash Register Modal (Super Admin / Account Owner only) */}
      {reopenTarget && isOwnerOrSuperAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1B]/72 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleConfirmReopen(e)}
            className="api-glass-card rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#DAE4F2] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 shrink-0">
                  <RotateCcw className="w-4 h-4 text-amber-600 dark:text-amber-400 hubnet-icon-swing" />
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white font-display">
                  Reopen Closed Cash Register
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReopenTarget(null);
                  setReopenReason('');
                }}
                className="p-1.5 rounded-xl text-slate-500 hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close reopen modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
              <p>
                Reopen{' '}
                <strong className="text-[#0F172A] dark:text-white">
                  {reopenTarget.cashierName || reopenTarget.cashierId}
                </strong>
                &apos;s closed cash shift so missing sales, refunds, cash deposits/withdrawals, or
                opening float corrections can be recorded before closing again.
              </p>
              <div className="p-3 rounded-xl bg-[#F8FAFE] dark:bg-[#0A1120] border border-[#DAE4F2] dark:border-slate-800 flex justify-between font-mono tabular-nums text-[#0F172A] dark:text-slate-100">
                <span>Previous Expected:</span>
                <span className="font-semibold">{formatMoney(reopenTarget.expectedClosingBalanceMinor, sym)}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Reason for Reopening (optional)
              </label>
              <input
                type="text"
                maxLength={300}
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="e.g. Missed cash deposit or correction before final close"
                className="w-full px-3 py-2 text-xs border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2546D0]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DAE4F2] dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setReopenTarget(null);
                  setReopenReason('');
                }}
                className="api-pill-btn px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-xl shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
              >
                {busy ? 'Reopening...' : 'Reopen Register'}
              </button>
            </div>
          </form>
        </div>
      )}

      <CashClosingReportModal
        open={Boolean(reportSession)}
        onClose={() => setReportSession(null)}
        session={reportSession}
        organization={organization}
        branch={activeBranch}
        settings={systemSettings}
        sales={sales}
        refunds={refunds}
        expenses={expenses}
      />
    </div>
  );
}
