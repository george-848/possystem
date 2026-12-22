import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Clock,
  Coins,
  Edit3,
  EyeOff,
  FileText,
  History,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { CashClosingReportModal, type ShiftReportViewMode } from '../components/CashClosingReportModal';
import {
  OfflineConnectivityBadge,
  ShiftSyncVisibilityPanel,
} from '../components/OfflineStatusIndicator';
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
import { useOfflineQueueState } from '../hooks/useOfflineQueueState';
import { formatDateTime, formatMoney, fromMinorUnits, getDateKey, timestampToDate, toMinorUnits } from '../lib/money';
import { isSuperAdminOrAccountOwner } from '../lib/permissions';
import { getShiftExpenseSummary } from '../lib/shiftExpenses';
import { replayOfflineSalesQueue } from '../services/offlineSyncService';
import {
  approveCashSession,
  closeCashSession,
  createExpense,
  openCashSession,
  recordCashMovement,
  reopenCashSession,
  updateCashSessionOpeningBalance,
} from '../services/operationsService';
import type { CashDenominationEntry, CashSession } from '../types/pos';

const DEFAULT_DENOMINATION_MINOR_VALUES = [
  20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10,
];

function buildDenominationSlots(currencySymbol: string) {
  return DEFAULT_DENOMINATION_MINOR_VALUES.map((unitValueMinor) => {
    const major = unitValueMinor / 100;
    const label =
      major >= 1
        ? `${currencySymbol} ${major.toFixed(0)}`
        : `${currencySymbol} ${major.toFixed(2)}`;
    return { label, unitValueMinor };
  });
}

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

type SessionStatusChip = 'all' | 'open' | 'closed' | 'approved' | 'variance';
type SessionSortOption = 'newest' | 'oldest' | 'largest_variance' | 'highest_expected';
type SessionDatePreset = 'allTime' | 'today' | 'last7' | 'last30' | 'thisYear' | 'custom';

const SESSION_DATE_LABELS: Record<SessionDatePreset, string> = {
  allTime: 'All Time',
  today: 'Today',
  last7: 'Last 7 Days',
  last30: 'Last 30 Days',
  thisYear: 'This Year',
  custom: 'Custom Range',
};

function matchesSessionDatePreset(
  ts: unknown,
  preset: SessionDatePreset,
  customStart: string,
  customEnd: string
): boolean {
  if (preset === 'allTime') return true;
  const ms = timestampToDate(ts).getTime();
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
  if (preset === 'thisYear') {
    const start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
    return ms >= start.getTime() && ms <= endOfToday.getTime();
  }
  const startMs = customStart ? new Date(`${customStart}T00:00:00`).getTime() : 0;
  const endMs = customEnd ? new Date(`${customEnd}T23:59:59.999`).getTime() : Number.POSITIVE_INFINITY;
  return ms >= startMs && ms <= endMs;
}

export function CashRegisterPage() {
  const {
    userProfile,
    userRole,
    organization,
    systemSettings,
    branches,
    authorizedBranches,
    activeBranchId,
    activeBranch,
    hasPermission,
  } = useAuth();
  const { cashSessions, sales, refunds, expenses } = useData();
  const { memberships } = useEntitlements();
  const { notify } = useToast();
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);
  const canApprove = hasPermission('cashSessions.approve');
  const canViewOrgOffline =
    canApprove || hasPermission('sales.approve') || hasPermission('reports.view');
  const {
    isOnline,
    queuedSales,
    offlineTerminals,
    offlineTerminalCount,
    localQueuedCount,
    queuedCount,
    failedCount,
    getShiftPendingCount,
  } = useOfflineQueueState(organization?.organizationId, {
    includeRemoteTerminals: canViewOrgOffline,
  });

  const handleManualSyncQueue = async () => {
    const orgId = organization?.organizationId;
    if (!orgId || syncingOfflineQueue) return;
    setSyncingOfflineQueue(true);
    try {
      const res = await replayOfflineSalesQueue({
        organizationId: orgId,
        settingId: systemSettings?.settingId,
      });
      if (res.syncedCount > 0) {
        notify('success', 'Offline Sales Synced', `${res.syncedCount} queued checkout(s) synced.`);
      } else if (res.failedCount > 0) {
        notify('error', 'Sync Needs Attention', `${res.failedCount} checkout(s) failed auto-sync.`);
      }
    } finally {
      setSyncingOfflineQueue(false);
    }
  };

  const [openingFloatStr, setOpeningFloatStr] = useState('0');
  const [closingCountStr, setClosingCountStr] = useState('');
  const [blindClose, setBlindClose] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<number, number>>({});
  const [showDenomTally, setShowDenomTally] = useState(true);
  const [moveType, setMoveType] = useState<'deposit' | 'withdrawal'>('deposit');
  const [moveAmtStr, setMoveAmtStr] = useState('');
  const [moveNotes, setMoveNotes] = useState('');
  const [recordAsExpense, setRecordAsExpense] = useState(false);
  const [expenseCategory, setExpenseCategory] = useState(DRAWER_EXPENSE_CATEGORIES[1]);
  const [busy, setBusy] = useState(false);
  const [reportSession, setReportSession] = useState<CashSession | null>(null);
  const [reportTab, setReportTab] = useState<ShiftReportViewMode>('eod');
  const [selectedOpenSessionId, setSelectedOpenSessionId] = useState<string>('');
  const [editingOpening, setEditingOpening] = useState(false);
  const [editOpeningStr, setEditOpeningStr] = useState('');
  const [reopenTarget, setReopenTarget] = useState<CashSession | null>(null);
  const [reopenReason, setReopenReason] = useState('');
  const [sessionSearch, setSessionSearch] = useState('');
  const deferredSessionSearch = useDeferredValue(sessionSearch);
  const [sessionStatusFilter, setSessionStatusFilter] = useState<SessionStatusChip>('all');
  const [sessionDatePreset, setSessionDatePreset] = useState<SessionDatePreset>('allTime');
  const [sessionCustomStart, setSessionCustomStart] = useState('');
  const [sessionCustomEnd, setSessionCustomEnd] = useState('');
  const [sessionSortBy, setSessionSortBy] = useState<SessionSortOption>('newest');
  const [selectedSessionDetailId, setSelectedSessionDetailId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const orgBlindCloseEnforced = Boolean(systemSettings?.blindCloseEnabled);
  const effectiveBlindClose = orgBlindCloseEnforced || blindClose;

  const sym = organization?.currencySymbol || 'GH₵';
  const denominationSlots = useMemo(() => buildDenominationSlots(sym), [sym]);
  const denominationEntries: CashDenominationEntry[] = useMemo(
    () =>
      denominationSlots
        .map((slot) => {
          const count = Math.max(0, Math.round(denomCounts[slot.unitValueMinor] || 0));
          return {
            label: slot.label,
            unitValueMinor: slot.unitValueMinor,
            count,
            totalMinor: count * slot.unitValueMinor,
          };
        })
        .filter((d) => d.count > 0),
    [denominationSlots, denomCounts]
  );
  const denominationTotalMinor = useMemo(
    () => denominationEntries.reduce((sum, entry) => sum + entry.totalMinor, 0),
    [denominationEntries]
  );

  const handleDenomCountChange = (unitValueMinor: number, rawVal: string) => {
    const parsed = Math.max(0, Math.floor(Number(rawVal) || 0));
    const nextCounts = { ...denomCounts, [unitValueMinor]: parsed };
    setDenomCounts(nextCounts);
    const nextTotalMinor = denominationSlots.reduce(
      (sum, slot) => sum + Math.max(0, Math.round(nextCounts[slot.unitValueMinor] || 0)) * slot.unitValueMinor,
      0
    );
    setClosingCountStr((nextTotalMinor / 100).toFixed(2));
  };
  const canOpen = hasPermission('cashSessions.open');
  const canClose = hasPermission('cashSessions.close');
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

  const baseScopedSessions = useMemo(() => {
    const q = deferredSessionSearch.trim().toLowerCase();
    return branchSessions.filter((cs) => {
      if (
        !matchesSessionDatePreset(
          cs.openedAt,
          sessionDatePreset,
          sessionCustomStart,
          sessionCustomEnd
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        (cs.cashierName || '').toLowerCase().includes(q) ||
        cs.cashierId.toLowerCase().includes(q) ||
        cs.sessionId.toLowerCase().includes(q) ||
        (cs.reopenReason || '').toLowerCase().includes(q)
      );
    });
  }, [
    branchSessions,
    deferredSessionSearch,
    sessionDatePreset,
    sessionCustomStart,
    sessionCustomEnd,
  ]);

  const sessionStatusCounts = useMemo(() => {
    let open = 0;
    let closed = 0;
    let approved = 0;
    let variance = 0;
    for (const cs of baseScopedSessions) {
      if (cs.status === 'open') open += 1;
      if (cs.status === 'closed') closed += 1;
      if (cs.status === 'approved') approved += 1;
      if ((cs.differenceMinor || 0) !== 0) variance += 1;
    }
    return {
      all: baseScopedSessions.length,
      open,
      closed,
      approved,
      variance,
    };
  }, [baseScopedSessions]);

  const filteredSessions = useMemo(() => {
    const list = baseScopedSessions.filter((cs) => {
      if (sessionStatusFilter === 'open' && cs.status !== 'open') return false;
      if (sessionStatusFilter === 'closed' && cs.status !== 'closed') return false;
      if (sessionStatusFilter === 'approved' && cs.status !== 'approved') return false;
      if (sessionStatusFilter === 'variance' && (cs.differenceMinor || 0) === 0) return false;
      return true;
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sessionSortBy === 'oldest') {
        return timestampToDate(a.openedAt).getTime() - timestampToDate(b.openedAt).getTime();
      }
      if (sessionSortBy === 'largest_variance') {
        return Math.abs(b.differenceMinor || 0) - Math.abs(a.differenceMinor || 0);
      }
      if (sessionSortBy === 'highest_expected') {
        return b.expectedClosingBalanceMinor - a.expectedClosingBalanceMinor;
      }
      return timestampToDate(b.openedAt).getTime() - timestampToDate(a.openedAt).getTime();
    });
    return sorted;
  }, [baseScopedSessions, sessionStatusFilter, sessionSortBy]);

  useEffect(() => {
    setPage(1);
  }, [
    activeBranchId,
    deferredSessionSearch,
    sessionStatusFilter,
    sessionDatePreset,
    sessionCustomStart,
    sessionCustomEnd,
    sessionSortBy,
  ]);

  const paginatedSessions = useMemo(() => {
    const safePage = Math.min(page, Math.max(1, Math.ceil(filteredSessions.length / pageSize)));
    const start = (safePage - 1) * pageSize;
    return filteredSessions.slice(start, start + pageSize);
  }, [filteredSessions, page]);

  const selectedSessionDetail = useMemo(
    () => branchSessions.find((s) => s.sessionId === selectedSessionDetailId) || null,
    [branchSessions, selectedSessionDetailId]
  );

  const selectedSessionExpenses = useMemo(
    () => getShiftExpenseSummary(selectedSessionDetail, expenses),
    [selectedSessionDetail, expenses]
  );

  const openBranchSessions = useMemo(
    () => branchSessions.filter((c) => c.status === 'open'),
    [branchSessions]
  );

  const pendingApprovalSessions = useMemo(
    () => branchSessions.filter((c) => c.status === 'closed').length,
    [branchSessions]
  );

  const netVarianceMinor = useMemo(
    () => branchSessions.reduce((sum, c) => sum + (c.differenceMinor || 0), 0),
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
      const activeDenoms = denominationEntries.length > 0 ? denominationEntries : undefined;
      const res = await closeCashSession({
        sessionId: activeManagedSession.sessionId,
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        actualClosingBalanceMinor: actualMinor,
        blindClose: effectiveBlindClose,
        closingDenominations: activeDenoms,
      });
      notify(
        res.differenceMinor === 0 ? 'success' : 'info',
        effectiveBlindClose ? 'Blind Shift Closed' : 'Shift Closed',
        `Variance: ${formatMoney(res.differenceMinor, sym)} — EOD & Sales Reports ready.`
      );
      setClosingCountStr('');
      setDenomCounts({});
      setBlindClose(false);
      setEditingOpening(false);
      if (selectedOpenSessionId === activeManagedSession.sessionId) {
        setSelectedOpenSessionId('');
      }
      setReportTab('combined');
      setReportSession({
        ...closingSnapshotBase,
        actualClosingBalanceMinor: actualMinor,
        differenceMinor: res.differenceMinor,
        blindClose: effectiveBlindClose,
        closingDenominations: activeDenoms,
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
    <div className="space-y-5">
      <PageHeader
        breadcrumb="Treasury & POS Shifts"
        title="Cash Register & Cashier Shifts"
        subtitle="Track opening floats, cash sales, refunds, drawer deposits/withdrawals, and shift sign-off."
        icon={<Wallet className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <OfflineConnectivityBadge
              isOnline={isOnline}
              queuedCount={queuedCount}
              failedCount={failedCount}
              offlineTerminalCount={offlineTerminalCount}
              syncing={syncingOfflineQueue}
              onSyncNow={localQueuedCount > 0 ? () => void handleManualSyncQueue() : undefined}
              showWhenOnline
            />
            {isOwnerOrSuperAdmin && openBranchSessions.length > 1 && (
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-[#172033] dark:text-slate-200">
                  Active Shift:
                </label>
                <select
                  value={activeManagedSession?.sessionId || ''}
                  onChange={(e) => {
                    setSelectedOpenSessionId(e.target.value);
                    setEditingOpening(false);
                  }}
                  className="px-3 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
        }
      />

      <ShiftSyncVisibilityPanel
        mode={isOwnerOrSuperAdmin ? 'admin' : 'cashier'}
        organizationId={organization?.organizationId}
        isOnline={isOnline}
        queuedSales={queuedSales}
        offlineTerminals={offlineTerminals}
        cashSessions={isOwnerOrSuperAdmin ? cashSessions : branchSessions}
        branches={
          authorizedBranches.length > 0
            ? authorizedBranches
            : branches.length > 0
              ? branches
              : activeBranch
                ? [activeBranch]
                : []
        }
        activeBranchId={activeBranchId}
        currencySymbol={sym}
        currentUserId={userProfile?.uid}
        syncing={syncingOfflineQueue}
        onSyncNow={() => void handleManualSyncQueue()}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Open Shifts"
          value={openBranchSessions.length}
          icon={<Wallet className="w-4 h-4" />}
          iconTone="teal"
          subtitle="Active cash drawers"
        />
        <KpiCard
          title="Pending Sign-off"
          value={pendingApprovalSessions}
          icon={<Clock className="w-4 h-4" />}
          iconTone="warning"
          subtitle="Closed shifts awaiting approval"
        />
        <KpiCard
          title="Total Branch Shifts"
          value={branchSessions.length}
          icon={<History className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Recorded session history"
        />
        <KpiCard
          title="Cumulative Variance"
          value={formatMoney(netVarianceMinor, sym)}
          icon={<ShieldCheck className="w-4 h-4" />}
          iconTone={netVarianceMinor === 0 ? 'success' : 'danger'}
          subtitle="Across closed/approved shifts"
        />
      </div>

      {/* Active / Reopened Shift Card */}
      {activeManagedSession ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 api-glass-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E2E8F0] dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4" />
                </span>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  {activeManagedSession.cashierId === userProfile?.uid
                    ? `Active Open Shift — ${activeManagedSession.cashierName || 'Cashier'}`
                    : `Managing Open Shift — ${activeManagedSession.cashierName || activeManagedSession.cashierId}`}
                </h3>
                {(activeManagedSession.reopenCount || 0) > 0 && (
                  <StatusBadge tone="warning">
                    <RotateCcw className="w-3 h-3" />
                    Reopened ({activeManagedSession.reopenCount}x)
                  </StatusBadge>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setReportTab('sales');
                    setReportSession(activeManagedSession);
                  }}
                  className="api-pill-btn px-3 py-1.5 text-[11px] font-semibold text-[#172033] dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                  Sales Report
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReportTab('eod');
                    setReportSession(activeManagedSession);
                  }}
                  className="api-pill-btn px-3 py-1.5 text-[11px] font-semibold text-[#172033] dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                  Shift Report
                </button>
                {getShiftPendingCount(activeManagedSession) > 0 ? (
                  <StatusBadge tone="warning">
                    <span className="font-mono tabular-nums">
                      {getShiftPendingCount(activeManagedSession)} Pending Sync
                    </span>
                  </StatusBadge>
                ) : !isOnline ||
                  offlineTerminals.some(
                    (t) =>
                      !t.isOnline &&
                      (t.cashSessionId === activeManagedSession.sessionId ||
                        (t.branchId === activeManagedSession.branchId &&
                          t.userId === activeManagedSession.cashierId))
                  ) ? (
                  <StatusBadge tone="warning">Offline · Not Up to Date</StatusBadge>
                ) : (
                  <StatusBadge tone="success">OPEN · LIVE</StatusBadge>
                )}
              </div>
            </div>

            {(activeManagedSession.reopenCount || 0) > 0 && (
              <div className="p-3 rounded-lg bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 text-[#F59E0B] dark:text-amber-400 mt-0.5" />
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
                  <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-300">Opening Balance</p>
                  {isOwnerOrSuperAdmin && !editingOpening && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditOpeningStr(
                          fromMinorUnits(activeManagedSession.openingBalanceMinor).toFixed(2)
                        );
                        setEditingOpening(true);
                      }}
                      className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                      title="Edit opening float"
                    >
                      <Edit3 className="w-3 h-3" />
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
                      className="w-24 px-2.5 py-1 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingOpening(false)}
                      className="p-1 text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white cursor-pointer"
                      aria-label="Cancel editing opening float"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <p className="text-sm font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                    {formatMoney(activeManagedSession.openingBalanceMinor, sym)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-300">Cash Sales</p>
                {effectiveBlindClose ? (
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mt-1 inline-flex items-center gap-1">
                    <EyeOff className="w-3.5 h-3.5" />
                    Hidden (Blind)
                  </p>
                ) : (
                  <p className="text-sm font-bold font-mono tabular-nums text-[#16A34A] dark:text-emerald-400 mt-0.5">
                    +{formatMoney(activeManagedSession.cashSalesMinor, sym)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-300">Cash Refunds</p>
                {effectiveBlindClose ? (
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mt-1 inline-flex items-center gap-1">
                    <EyeOff className="w-3.5 h-3.5" />
                    Hidden (Blind)
                  </p>
                ) : (
                  <p className="text-sm font-bold font-mono tabular-nums text-[#DC2626] dark:text-red-400 mt-0.5">
                    -{formatMoney(activeManagedSession.cashRefundsMinor, sym)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-300">Deposits</p>
                {effectiveBlindClose ? (
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mt-1 inline-flex items-center gap-1">
                    <EyeOff className="w-3.5 h-3.5" />
                    Hidden (Blind)
                  </p>
                ) : (
                  <p className="text-sm font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                    +{formatMoney(activeManagedSession.cashDepositsMinor, sym)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-300">Withdrawals</p>
                {effectiveBlindClose ? (
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mt-1 inline-flex items-center gap-1">
                    <EyeOff className="w-3.5 h-3.5" />
                    Hidden (Blind)
                  </p>
                ) : (
                  <p className="text-sm font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                    -{formatMoney(activeManagedSession.cashWithdrawalsMinor, sym)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-[11px] font-medium text-[#64748B] dark:text-slate-300">Expected Closing</p>
                {effectiveBlindClose ? (
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mt-1 inline-flex items-center gap-1">
                    <EyeOff className="w-3.5 h-3.5" />
                    Hidden (Blind Close)
                  </p>
                ) : (
                  <p className="text-sm font-bold font-mono tabular-nums text-[#2563EB] dark:text-blue-400 mt-0.5">
                    {formatMoney(activeManagedSession.expectedClosingBalanceMinor, sym)}
                  </p>
                )}
              </div>
            </div>

            {/* Deposit / Withdrawal / Cash Expense Form */}
            <form
              onSubmit={(e) => void handleCashMovement(e)}
              className="pt-3.5 border-t border-[#E2E8F0] dark:border-slate-800 space-y-2.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <select
                  value={moveType}
                  onChange={(e) => {
                    const nextType = e.target.value as 'deposit' | 'withdrawal';
                    setMoveType(nextType);
                    if (nextType !== 'withdrawal') setRecordAsExpense(false);
                  }}
                  className="sm:col-span-3 px-2.5 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                  className="sm:col-span-3 px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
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
                  className="sm:col-span-4 px-2.5 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="sm:col-span-2 px-3 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg whitespace-nowrap shrink-0 shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Record
                </button>
              </div>

              {moveType === 'withdrawal' && canCreateExpense && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-[#172033] dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={recordAsExpense}
                      onChange={(e) => setRecordAsExpense(e.target.checked)}
                      className="rounded border-[#E2E8F0] dark:border-slate-600 accent-[#2563EB]"
                    />
                    <span>Also record as Branch Expense (updates Expenses, Shift Report &amp; Net Profit)</span>
                  </label>

                  {recordAsExpense && (
                    <select
                      value={expenseCategory}
                      onChange={(e) => setExpenseCategory(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
              <div className="pt-3 border-t border-[#E2E8F0] dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#172033] dark:text-slate-200">
                    Shift Expenses Recorded ({activeShiftExpenses.length})
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#DC2626] dark:text-red-400">
                    -{formatMoney(activeShiftExpensesTotalMinor, sym)}
                  </span>
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {activeShiftExpenses.map((ex) => (
                    <div
                      key={ex.expenseId}
                      className="flex items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-slate-300"
                    >
                      <span className="truncate">
                        {ex.category} — {ex.description}
                        {ex.paymentSource === 'cash_drawer' && ex.cashDeducted
                          ? ' · Till'
                          : ''}
                        {ex.approvalStatus === 'pending' ? ' (Pending)' : ''}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100 shrink-0">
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
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0] dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/60 text-[#DC2626] dark:text-red-400 flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </span>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    {(activeManagedSession.reopenCount || 0) > 0
                      ? 'Close Reopened Shift'
                      : 'Close Cash Shift'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDenomTally((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <Coins className="w-3.5 h-3.5" />
                  {showDenomTally ? 'Hide Tally' : 'Denomination Tally'}
                </button>
              </div>

              <label
                className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border select-none ${
                  orgBlindCloseEnforced
                    ? 'bg-amber-50/80 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800/60 cursor-not-allowed'
                    : 'bg-[#F5F7FB] dark:bg-[#0B1320] border-[#E2E8F0] dark:border-slate-700 cursor-pointer'
                }`}
              >
                <div className="flex items-center gap-2 text-xs text-[#172033] dark:text-slate-200">
                  <EyeOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <div>
                    <span className="font-semibold inline-flex items-center gap-1.5">
                      Blind Close Mode
                      {orgBlindCloseEnforced && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-200/70 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200">
                          System Policy
                        </span>
                      )}
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                      {orgBlindCloseEnforced
                        ? 'Enforced across all counters by System Settings'
                        : 'Hide expected cash & variance until count is submitted'}
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  disabled={orgBlindCloseEnforced}
                  checked={effectiveBlindClose}
                  onChange={(e) => setBlindClose(e.target.checked)}
                  className="rounded border-[#E2E8F0] dark:border-slate-600 accent-[#2563EB] disabled:opacity-75"
                />
              </label>

              {showDenomTally && (
                <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-700 overflow-hidden bg-white dark:bg-[#0B1320]">
                  <div className="px-3 py-2 bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[#172033] dark:text-slate-200">
                      Notes &amp; Coins Tally
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums font-bold text-[#2563EB] dark:text-blue-400">
                        {formatMoney(denominationTotalMinor, sym)}
                      </span>
                      {denominationTotalMinor > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setDenomCounts({});
                            setClosingCountStr('');
                          }}
                          className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="max-h-52 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
                    {denominationSlots.map((slot) => {
                      const cnt = denomCounts[slot.unitValueMinor] || 0;
                      const sub = cnt * slot.unitValueMinor;
                      return (
                        <div
                          key={slot.unitValueMinor}
                          className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-mono font-semibold text-[#172033] dark:text-slate-200 w-20 shrink-0">
                            {slot.label}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] text-[#64748B]">×</span>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={cnt || ''}
                              placeholder="0"
                              onChange={(e) =>
                                handleDenomCountChange(slot.unitValueMinor, e.target.value)
                              }
                              className="w-16 px-2 py-1 text-right text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#111C2E] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                            />
                          </div>
                          <span className="font-mono tabular-nums text-right text-[11px] font-semibold text-[#64748B] dark:text-slate-300 w-24 shrink-0">
                            {formatMoney(sub, sym)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                  Actual Counted Balance ({sym}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={closingCountStr}
                  onChange={(e) => setClosingCountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
                />
                {!effectiveBlindClose && closingCountStr !== '' && (
                  <p className="mt-1 text-[11px] font-mono tabular-nums text-[#64748B] dark:text-slate-300">
                    Estimated variance:{' '}
                    <strong
                      className={
                        toMinorUnits(closingCountStr) -
                          activeManagedSession.expectedClosingBalanceMinor ===
                        0
                          ? 'text-[#16A34A] dark:text-emerald-400'
                          : 'text-[#DC2626] dark:text-red-400'
                      }
                    >
                      {formatMoney(
                        toMinorUnits(closingCountStr) -
                          activeManagedSession.expectedClosingBalanceMinor,
                        sym
                      )}
                    </strong>
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 px-4 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer"
              >
                {busy ? 'Closing...' : effectiveBlindClose ? 'Submit Blind Closing Count' : 'Submit Closing Count'}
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
          <div className="flex items-center gap-2.5 pb-2 border-b border-[#E2E8F0] dark:border-slate-800">
            <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
              <Plus className="w-4 h-4" />
            </span>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Open New Cash Register Shift
            </h3>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
              Opening Cash Float ({sym}) *
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={openingFloatStr}
              onChange={(e) => setOpeningFloatStr(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer"
          >
            {busy ? 'Opening...' : 'Open Register Shift'}
          </button>
        </form>
      )}

      {/* Session History Filters, Cards, Table & Sticky Summary Panel */}
      <div className="space-y-3">
        <div className="api-glass-card p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Branch Cash Session History
            </h3>
            {isOwnerOrSuperAdmin && (
              <span className="text-[11px] text-[#64748B] dark:text-slate-300">
                Super Admin / Account Owner can reopen closed registers to adjust entries.
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={sessionSearch}
                onChange={(e) => setSessionSearch(e.target.value)}
                placeholder="Search cashier, shift ID, or reopen reason..."
                className="w-full pl-9 pr-8 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
              />
              {sessionSearch && (
                <button
                  type="button"
                  onClick={() => setSessionSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  aria-label="Clear shift search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={sessionDatePreset}
              onChange={(e) => setSessionDatePreset(e.target.value as SessionDatePreset)}
              aria-label="Filter shifts by date"
              className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              {(Object.keys(SESSION_DATE_LABELS) as SessionDatePreset[]).map((key) => (
                <option key={key} value={key}>
                  {SESSION_DATE_LABELS[key]}
                </option>
              ))}
            </select>

            <select
              value={sessionSortBy}
              onChange={(e) => setSessionSortBy(e.target.value as SessionSortOption)}
              aria-label="Sort shifts"
              className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="largest_variance">Largest Variance</option>
              <option value="highest_expected">Highest Expected</option>
            </select>
          </div>

          {sessionDatePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
                From
                <input
                  type="date"
                  value={sessionCustomStart}
                  onChange={(e) => setSessionCustomStart(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </label>
              <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
                To
                <input
                  type="date"
                  value={sessionCustomEnd}
                  onChange={(e) => setSessionCustomEnd(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All', count: sessionStatusCounts.all },
                  { id: 'open', label: 'Open', count: sessionStatusCounts.open },
                  { id: 'closed', label: 'Pending Approval', count: sessionStatusCounts.closed },
                  { id: 'approved', label: 'Approved', count: sessionStatusCounts.approved },
                  { id: 'variance', label: 'Has Variance', count: sessionStatusCounts.variance },
                ] as Array<{ id: SessionStatusChip; label: string; count: number }>
              ).map((chip) => {
                const active = sessionStatusFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setSessionStatusFilter(chip.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                        : 'bg-[#F5F7FB] dark:bg-[#0B1320] text-slate-700 dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700 hover:border-[#2563EB]/50'
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span
                      className={`font-mono tabular-nums text-[10px] px-1 rounded ${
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
            {(sessionSearch.trim() !== '' ||
              sessionStatusFilter !== 'all' ||
              sessionDatePreset !== 'allTime' ||
              sessionSortBy !== 'newest') && (
              <button
                type="button"
                onClick={() => {
                  setSessionSearch('');
                  setSessionStatusFilter('all');
                  setSessionDatePreset('allTime');
                  setSessionCustomStart('');
                  setSessionCustomEnd('');
                  setSessionSortBy('newest');
                }}
                className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div
            className={`api-glass-card overflow-hidden ${
              selectedSessionDetail ? 'lg:col-span-7' : 'lg:col-span-12'
            }`}
          >
            {filteredSessions.length === 0 ? (
              <EmptyState
                icon={<Wallet className="w-5 h-5" />}
                title={branchSessions.length === 0 ? 'No cash register sessions yet' : 'No shifts match filters'}
                description={
                  branchSessions.length === 0
                    ? 'Open a new shift above to start tracking drawer floats, cash sales, and end-of-day variance.'
                    : 'Adjust the search, date range, or status chips to see other shifts.'
                }
              />
            ) : (
              <>
                {/* Mobile cards */}
                <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {paginatedSessions.map((cs) => {
                    const isSelected = selectedSessionDetailId === cs.sessionId;
                    return (
                      <div
                        key={cs.sessionId}
                        onClick={() =>
                          setSelectedSessionDetailId((prev) =>
                            prev === cs.sessionId ? null : cs.sessionId
                          )
                        }
                        className={`p-3.5 space-y-2 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-blue-50/70 dark:bg-blue-950/30'
                            : 'hover:bg-[#F5F7FB] dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#172033] dark:text-white truncate">
                              {cs.cashierName || cs.cashierId}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {formatDateTime(cs.openedAt)}
                            </p>
                          </div>
                          <StatusBadge
                            tone={
                              cs.status === 'approved'
                                ? 'success'
                                : cs.status === 'closed'
                                  ? 'warning'
                                  : 'teal'
                            }
                          >
                            {cs.status === 'approved'
                              ? 'Approved'
                              : cs.status === 'closed'
                                ? 'Closed'
                                : 'Open'}
                          </StatusBadge>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums pt-0.5">
                          <div>
                            <span className="block text-[10px] font-sans text-slate-500">Opening</span>
                            <span className="font-semibold text-[#172033] dark:text-slate-200">
                              {formatMoney(cs.openingBalanceMinor, sym)}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[10px] font-sans text-slate-500">Expected</span>
                            <span className="font-semibold text-[#172033] dark:text-slate-200">
                              {cs.status === 'open' && orgBlindCloseEnforced
                                ? 'Hidden'
                                : formatMoney(cs.expectedClosingBalanceMinor, sym)}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="block text-[10px] font-sans text-slate-500">Variance</span>
                            <span
                              className={`font-semibold ${
                                (cs.differenceMinor || 0) === 0
                                  ? 'text-slate-600 dark:text-slate-300'
                                  : 'text-[#DC2626] dark:text-red-400'
                              }`}
                            >
                              {cs.differenceMinor !== undefined
                                ? formatMoney(cs.differenceMinor, sym)
                                : '—'}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="api-glass-header-strip text-[11px] uppercase tracking-wider text-[#64748B] dark:text-slate-300 border-b border-[#E2E8F0] dark:border-slate-800">
                      <tr>
                        <th className="text-left px-4 py-3 font-semibold">Cashier</th>
                        <th className="text-left px-4 py-3 font-semibold">Opened</th>
                        {!selectedSessionDetail && (
                          <th className="text-right px-4 py-3 font-semibold">Opening</th>
                        )}
                        <th className="text-right px-4 py-3 font-semibold">Expected</th>
                        {!selectedSessionDetail && (
                          <th className="text-right px-4 py-3 font-semibold">Actual</th>
                        )}
                        <th className="text-right px-4 py-3 font-semibold">Variance</th>
                        <th className="text-left px-4 py-3 font-semibold">Status</th>
                        <th className="text-right px-4 py-3 font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-[13px]">
                      {paginatedSessions.map((cs) => {
                        const isSelected = selectedSessionDetailId === cs.sessionId;
                        return (
                          <tr
                            key={cs.sessionId}
                            data-active={isSelected ? 'true' : undefined}
                            aria-selected={isSelected}
                            onClick={() =>
                              setSelectedSessionDetailId((prev) =>
                                prev === cs.sessionId ? null : cs.sessionId
                              )
                            }
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-blue-50/70 dark:bg-blue-950/30'
                                : 'hover:bg-[#F5F7FB] dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <td className="px-4 py-3 text-xs font-semibold text-[#172033] dark:text-white">
                              <div>{cs.cashierName || cs.cashierId}</div>
                              {(cs.blindClose || (cs.closingDenominations?.length || 0) > 0) && (
                                <div className="text-[10px] font-normal text-[#64748B] dark:text-slate-400">
                                  {cs.blindClose ? 'Blind Count' : ''}
                                  {cs.blindClose && (cs.closingDenominations?.length || 0) > 0
                                    ? ' · '
                                    : ''}
                                  {(cs.closingDenominations?.length || 0) > 0
                                    ? `${cs.closingDenominations!.length} denoms tallied`
                                    : ''}
                                </div>
                              )}
                              {(cs.reopenCount || 0) > 0 && (
                                <div className="text-[10px] font-normal text-[#F59E0B] dark:text-amber-400">
                                  Reopened {cs.reopenCount}x
                                  {cs.reopenReason ? ` · ${cs.reopenReason}` : ''}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-xs text-[#64748B] dark:text-slate-300">
                              {formatDateTime(cs.openedAt)}
                            </td>
                            {!selectedSessionDetail && (
                              <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#172033] dark:text-slate-200">
                                {formatMoney(cs.openingBalanceMinor, sym)}
                              </td>
                            )}
                            <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#172033] dark:text-slate-200">
                              {cs.status === 'open' && orgBlindCloseEnforced ? (
                                <span className="text-[11px] font-sans font-semibold text-amber-700 dark:text-amber-300">
                                  Hidden (Blind)
                                </span>
                              ) : (
                                formatMoney(cs.expectedClosingBalanceMinor, sym)
                              )}
                            </td>
                            {!selectedSessionDetail && (
                              <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#172033] dark:text-slate-200">
                                {cs.actualClosingBalanceMinor !== undefined
                                  ? formatMoney(cs.actualClosingBalanceMinor, sym)
                                  : '—'}
                              </td>
                            )}
                            <td
                              className={`px-4 py-3 text-right font-mono text-xs tabular-nums font-semibold ${
                                (cs.differenceMinor || 0) === 0
                                  ? 'text-[#64748B] dark:text-slate-300'
                                  : 'text-[#DC2626] dark:text-red-400'
                              }`}
                            >
                              {cs.differenceMinor !== undefined
                                ? formatMoney(cs.differenceMinor, sym)
                                : '—'}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <StatusBadge
                                  tone={
                                    cs.status === 'approved'
                                      ? 'success'
                                      : cs.status === 'closed'
                                        ? 'warning'
                                        : 'teal'
                                  }
                                >
                                  {cs.status === 'approved'
                                    ? 'Approved'
                                    : cs.status === 'closed'
                                      ? 'Closed'
                                      : 'Open'}
                                </StatusBadge>
                                {getShiftPendingCount(cs) > 0 ? (
                                  <StatusBadge tone="warning">
                                    <span className="font-mono tabular-nums">
                                      {getShiftPendingCount(cs)} Waiting Sync
                                    </span>
                                  </StatusBadge>
                                ) : cs.status === 'open' && !isOnline ? (
                                  <StatusBadge tone="warning">Offline</StatusBadge>
                                ) : null}
                              </div>
                            </td>
                            <td
                              className="px-4 py-3 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {(cs.status === 'closed' || cs.status === 'approved') && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReportTab('eod');
                                        setReportSession(cs);
                                      }}
                                      className="api-pill-btn px-2.5 py-1 text-xs font-medium text-[#172033] dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                                      {selectedSessionDetail ? 'EOD' : 'Print EOD'}
                                    </button>
                                    {!selectedSessionDetail && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setReportTab('sales');
                                          setReportSession(cs);
                                        }}
                                        className="api-pill-btn px-2.5 py-1 text-xs font-medium text-[#172033] dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                                      >
                                        <BarChart3 className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                                        Sales Report
                                      </button>
                                    )}
                                  </>
                                )}
                                {cs.status === 'closed' && isOwnerOrSuperAdmin && !selectedSessionDetail && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setReopenTarget(cs);
                                      setReopenReason('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900/60 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" />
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
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Approve
                                  </button>
                                ) : cs.status === 'approved' ? (
                                  <span className="text-xs font-medium text-[#16A34A] dark:text-emerald-400">
                                    Approved
                                  </span>
                                ) : cs.status === 'open' && isOwnerOrSuperAdmin ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedOpenSessionId(cs.sessionId);
                                      setEditingOpening(false);
                                    }}
                                    className="api-pill-btn px-2.5 py-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
                                  >
                                    Manage
                                  </button>
                                ) : cs.status === 'open' ? (
                                  <span className="text-xs text-[#64748B] dark:text-slate-400">—</span>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  page={page}
                  pageSize={pageSize}
                  totalItems={filteredSessions.length}
                  onPageChange={setPage}
                />
              </>
            )}
          </div>

          {/* Sticky Shift Summary Panel */}
          {selectedSessionDetail && (
            <div className="lg:col-span-5 api-glass-card p-4 space-y-3.5 lg:sticky lg:top-20">
              <div className="flex items-start justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileText className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                    <h3 className="text-sm font-bold text-[#172033] dark:text-white truncate">
                      {selectedSessionDetail.cashierName || selectedSessionDetail.cashierId}
                    </h3>
                    <StatusBadge
                      tone={
                        selectedSessionDetail.status === 'approved'
                          ? 'success'
                          : selectedSessionDetail.status === 'closed'
                            ? 'warning'
                            : 'teal'
                      }
                    >
                      {selectedSessionDetail.status === 'approved'
                        ? 'Approved'
                        : selectedSessionDetail.status === 'closed'
                          ? 'Closed'
                          : 'Open'}
                    </StatusBadge>
                  </div>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    Opened {formatDateTime(selectedSessionDetail.openedAt)}
                    {selectedSessionDetail.closedAt
                      ? ` · Closed ${formatDateTime(selectedSessionDetail.closedAt)}`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSessionDetailId(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Close shift details"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] p-2.5">
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    Opening Float
                  </p>
                  <p className="text-sm font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                    {formatMoney(selectedSessionDetail.openingBalanceMinor, sym)}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] p-2.5">
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    Expected Balance
                  </p>
                  <p className="text-sm font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                    {selectedSessionDetail.status === 'open' && orgBlindCloseEnforced
                      ? 'Hidden (Blind)'
                      : formatMoney(selectedSessionDetail.expectedClosingBalanceMinor, sym)}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] p-2.5">
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    Actual Counted
                  </p>
                  <p className="text-sm font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                    {selectedSessionDetail.actualClosingBalanceMinor !== undefined
                      ? formatMoney(selectedSessionDetail.actualClosingBalanceMinor, sym)
                      : '—'}
                  </p>
                </div>
                <div
                  className={`rounded-xl border p-2.5 ${
                    (selectedSessionDetail.differenceMinor || 0) !== 0
                      ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30'
                      : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320]'
                  }`}
                >
                  <p className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                    Variance
                  </p>
                  <p
                    className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                      (selectedSessionDetail.differenceMinor || 0) !== 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-[#172033] dark:text-white'
                    }`}
                  >
                    {selectedSessionDetail.differenceMinor !== undefined
                      ? formatMoney(selectedSessionDetail.differenceMinor, sym)
                      : '—'}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white/70 dark:bg-[#0B1320]/60 p-2.5 text-xs space-y-1">
                <p className="font-semibold text-[#172033] dark:text-white">
                  Shift Expenses ({selectedSessionExpenses.shiftExpenses.length})
                </p>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>Deducted from Till</span>
                  <span>{formatMoney(selectedSessionExpenses.cashDrawerExpensesMinor, sym)}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>Total Shift Expenses</span>
                  <span>{formatMoney(selectedSessionExpenses.totalShiftExpensesMinor, sym)}</span>
                </div>
              </div>

              {(selectedSessionDetail.reopenCount || 0) > 0 && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
                  Reopened {selectedSessionDetail.reopenCount}x
                  {selectedSessionDetail.reopenReason
                    ? ` · Reason: ${selectedSessionDetail.reopenReason}`
                    : ''}
                </div>
              )}

              {(selectedSessionDetail.closingDenominations?.length || 0) > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-bold text-[#172033] dark:text-white">
                    Denomination Tally ({selectedSessionDetail.closingDenominations!.length})
                  </p>
                  <div className="max-h-36 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white/70 dark:bg-[#0B1320]/60">
                    {selectedSessionDetail.closingDenominations!.map((d) => (
                      <div
                        key={d.unitValueMinor}
                        className="px-2.5 py-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums"
                      >
                        <span className="text-slate-600 dark:text-slate-300">
                          {d.label} × {d.count}
                        </span>
                        <span className="font-semibold text-[#172033] dark:text-white">
                          {formatMoney(d.totalMinor, sym)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                {(selectedSessionDetail.status === 'closed' ||
                  selectedSessionDetail.status === 'approved') && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setReportTab('eod');
                        setReportSession(selectedSessionDetail);
                      }}
                      className="api-pill-btn px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                      Print EOD
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReportTab('sales');
                        setReportSession(selectedSessionDetail);
                      }}
                      className="api-pill-btn px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      <BarChart3 className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                      Sales Report
                    </button>
                  </>
                )}
                {selectedSessionDetail.status === 'closed' && isOwnerOrSuperAdmin && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setReopenTarget(selectedSessionDetail);
                      setReopenReason('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 text-xs font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reopen
                  </button>
                )}
                {selectedSessionDetail.status === 'closed' && canApprove && (
                  <button
                    type="button"
                    onClick={() =>
                      void approveCashSession(
                        selectedSessionDetail.sessionId,
                        selectedSessionDetail.organizationId,
                        selectedSessionDetail.branchId
                      ).then(() => notify('success', 'Shift Approved', 'Cash session signed off.'))
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Reopen Closed Cash Register Modal (Super Admin / Account Owner only) */}
      {reopenTarget && isOwnerOrSuperAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/70 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleConfirmReopen(e)}
            className="api-glass-card rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/60 text-[#F59E0B] dark:text-amber-400 flex items-center justify-center shrink-0">
                  <RotateCcw className="w-4 h-4" />
                </span>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Reopen Closed Cash Register
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReopenTarget(null);
                  setReopenReason('');
                }}
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close reopen modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-[#64748B] dark:text-slate-300">
              <p>
                Reopen{' '}
                <strong className="text-[#172033] dark:text-white">
                  {reopenTarget.cashierName || reopenTarget.cashierId}
                </strong>
                &apos;s closed cash shift so missing sales, refunds, cash deposits/withdrawals, or
                opening float corrections can be recorded before closing again.
              </p>
              <div className="p-3 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 flex justify-between font-mono tabular-nums text-[#172033] dark:text-slate-100">
                <span>Previous Expected:</span>
                <span className="font-semibold">{formatMoney(reopenTarget.expectedClosingBalanceMinor, sym)}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
                Reason for Reopening (optional)
              </label>
              <input
                type="text"
                maxLength={300}
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="e.g. Missed cash deposit or correction before final close"
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setReopenTarget(null);
                  setReopenReason('');
                }}
                className="api-pill-btn px-3.5 py-2 text-xs font-semibold text-[#172033] dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold bg-[#F59E0B] hover:bg-amber-600 text-white rounded-lg shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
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
        initialReportTab={reportTab}
      />
    </div>
  );
}
