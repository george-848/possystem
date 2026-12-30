import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Printer, ReceiptText, Search, TrendingUp, X } from 'lucide-react';
import { PrintOptionsModal } from '../components/PrintOptionsModal';
import { OfflineConnectivityBadge } from '../components/OfflineStatusIndicator';
import { ReceiptModal } from '../components/ReceiptModal';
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
import { useOfflineQueueState } from '../hooks/useOfflineQueueState';
import { formatDateTime, formatMoney, timestampToDate } from '../lib/money';
import {
  formatPaymentMethodLabel,
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
  getSalePaymentSearchText,
  saleMatchesPaymentFilter,
} from '../lib/paymentBreakdown';
import { replayOfflineSalesQueue } from '../services/offlineSyncService';
import { fetchSaleItems } from '../services/posService';
import type { PaymentMethod, Sale, SaleItem } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

type SalesDatePreset = 'allTime' | 'today' | 'last7' | 'last30' | 'thisYear' | 'custom';
type SalesStatusFilter = 'all' | 'completed' | 'credit_partial' | 'refunded' | 'cancelled';
type SalesSortOption = 'newest' | 'oldest' | 'highest_total' | 'lowest_total';

const DATE_PRESET_LABELS: Record<SalesDatePreset, string> = {
  allTime: 'All Time',
  today: 'Today',
  last7: 'Last 7 Days',
  last30: 'Last 30 Days',
  thisYear: 'This Year',
  custom: 'Custom Range',
};

function matchesDatePreset(
  ts: unknown,
  preset: SalesDatePreset,
  customStart: string,
  customEnd: string
): boolean {
  if (preset === 'allTime') return true;
  const date = timestampToDate(ts);
  const ms = date.getTime();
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

function isCreditOrPartialSale(s: Sale): boolean {
  return (s.creditBalanceMinor || 0) > 0 || s.paymentStatus === 'partial' || s.paymentStatus === 'credit';
}

function isRefundedSale(s: Sale): boolean {
  return s.saleStatus === 'refunded' || s.saleStatus === 'partially_refunded';
}

export function SalesPage() {
  const {
    organization,
    branches,
    activeBranchId,
    isSuperAdmin,
    hasPermission,
    systemSettings,
    userRole,
  } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { sales } = useCoreData();
  const { notify } = useToast();
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);
  const canViewOrgOffline =
    isSuperAdmin ||
    hasPermission('cashSessions.approve') ||
    hasPermission('sales.approve') ||
    hasPermission('reports.view');
  const {
    isOnline,
    offlineTerminalCount,
    localQueuedCount,
    queuedCount: queuedOfflineCount,
    failedCount: failedOfflineCount,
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
        notify('success', 'Offline Queue Synced', `${res.syncedCount} queued checkout(s) synced.`);
      } else if (res.failedCount > 0) {
        notify('error', 'Sync Needs Attention', `${res.failedCount} checkout(s) failed auto-sync.`);
      }
    } finally {
      setSyncingOfflineQueue(false);
    }
  };

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [branchFilter, setBranchFilter] = useState('active');
  const [datePreset, setDatePreset] = useState<SalesDatePreset>('allTime');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [statusFilter, setStatusFilter] = useState<SalesStatusFilter>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMethod>('all');
  const [sortBy, setSortBy] = useState<SalesSortOption>('newest');

  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [selectedItems, setSelectedItems] = useState<SaleItem[]>([]);
  const [printTarget, setPrintTarget] = useState<{ sale: Sale; items: SaleItem[] } | null>(null);

  const sym = organization?.currencySymbol || 'GH₵';
  const branchMap = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b])),
    [branches]
  );

  // Branch + date + payment + search scoped sales (before status chip filtering, so chip counts stay accurate)
  const baseScopedSales = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return sales.filter((s) => {
      if (!isSuperAdmin && s.branchId !== activeBranchId) return false;
      if (isSuperAdmin && branchFilter === 'active' && s.branchId !== activeBranchId) return false;
      if (isSuperAdmin && branchFilter !== 'all' && branchFilter !== 'active' && s.branchId !== branchFilter)
        return false;
      if (!saleMatchesPaymentFilter(s, paymentFilter)) return false;
      if (!matchesDatePreset(s.createdAt, datePreset, customStart, customEnd)) return false;
      if (!q) return true;
      return (
        s.transactionNumber.toLowerCase().includes(q) ||
        (s.cashierName && s.cashierName.toLowerCase().includes(q)) ||
        (s.customerName && s.customerName.toLowerCase().includes(q)) ||
        getSalePaymentSearchText(s).includes(q)
      );
    });
  }, [
    sales,
    isSuperAdmin,
    activeBranchId,
    branchFilter,
    paymentFilter,
    datePreset,
    customStart,
    customEnd,
    deferredSearch,
  ]);

  const statusCounts = useMemo(() => {
    let completed = 0;
    let creditPartial = 0;
    let refunded = 0;
    let cancelled = 0;
    for (const s of baseScopedSales) {
      if (s.saleStatus === 'completed') completed += 1;
      if (isCreditOrPartialSale(s)) creditPartial += 1;
      if (isRefundedSale(s)) refunded += 1;
      if (s.saleStatus === 'cancelled') cancelled += 1;
    }
    return {
      all: baseScopedSales.length,
      completed,
      credit_partial: creditPartial,
      refunded,
      cancelled,
    };
  }, [baseScopedSales]);

  const filteredSales = useMemo(() => {
    const list = baseScopedSales.filter((s) => {
      if (statusFilter === 'completed' && s.saleStatus !== 'completed') return false;
      if (statusFilter === 'credit_partial' && !isCreditOrPartialSale(s)) return false;
      if (statusFilter === 'refunded' && !isRefundedSale(s)) return false;
      if (statusFilter === 'cancelled' && s.saleStatus !== 'cancelled') return false;
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'oldest') {
        return timestampToDate(a.createdAt).getTime() - timestampToDate(b.createdAt).getTime();
      }
      if (sortBy === 'highest_total') return b.totalMinor - a.totalMinor;
      if (sortBy === 'lowest_total') return a.totalMinor - b.totalMinor;
      return timestampToDate(b.createdAt).getTime() - timestampToDate(a.createdAt).getTime();
    });
    return sorted;
  }, [baseScopedSales, statusFilter, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [deferredSearch, branchFilter, activeBranchId, datePreset, customStart, customEnd, statusFilter, paymentFilter, sortBy]);

  const paginatedSales = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredSales.slice(start, start + pageSize);
  }, [filteredSales, page]);

  const salesKpis = useMemo(() => {
    const completed = filteredSales.filter((s) => s.saleStatus === 'completed');
    const revenueMinor = completed.reduce((sum, s) => sum + s.totalMinor, 0);
    const pendingCreditMinor = filteredSales.reduce(
      (sum, s) =>
        s.saleStatus !== 'cancelled' && s.saleStatus !== 'refunded'
          ? sum + Math.max(0, s.creditBalanceMinor || 0)
          : sum,
      0
    );
    const avgBasketMinor = completed.length > 0 ? Math.round(revenueMinor / completed.length) : 0;
    return {
      totalReceipts: filteredSales.length,
      completedCount: completed.length,
      revenueMinor,
      pendingCreditMinor,
      avgBasketMinor,
    };
  }, [filteredSales]);

  const handleOpenReceipt = async (sale: Sale) => {
    if (!organization) return;
    try {
      const items = await fetchSaleItems(sale.saleId, organization.organizationId);
      setSelectedItems(items);
      setSelectedSale(sale);
    } catch (err) {
      notify('error', 'Failed to load receipt', err instanceof Error ? err.message : 'Error');
    }
  };

  const handleDirectPrintReceipt = async (sale: Sale) => {
    if (!organization) return;
    try {
      const items = await fetchSaleItems(sale.saleId, organization.organizationId);
      setPrintTarget({ sale, items });
    } catch (err) {
      notify('error', 'Failed to load receipt', err instanceof Error ? err.message : 'Error');
    }
  };

  const statusChips: Array<{ id: SalesStatusFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: statusCounts.all },
    { id: 'completed', label: 'Completed', count: statusCounts.completed },
    { id: 'credit_partial', label: 'Credit / Partial', count: statusCounts.credit_partial },
    { id: 'refunded', label: 'Refunded', count: statusCounts.refunded },
    { id: 'cancelled', label: 'Cancelled', count: statusCounts.cancelled },
  ];

  const hasActiveFilters =
    search.trim() !== '' ||
    datePreset !== 'allTime' ||
    statusFilter !== 'all' ||
    paymentFilter !== 'all' ||
    sortBy !== 'newest';

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales & Receipts"
        subtitle="View completed sales, print receipts, and export PDFs."
        breadcrumb="Operations / Sales"
        icon={<ReceiptText className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <OfflineConnectivityBadge
              isOnline={isOnline}
              queuedCount={queuedOfflineCount}
              failedCount={failedOfflineCount}
              offlineTerminalCount={offlineTerminalCount}
              syncing={syncingOfflineQueue}
              onSyncNow={localQueuedCount > 0 ? () => void handleManualSyncQueue() : undefined}
              showWhenOnline
            />
            <StatusBadge tone="blue">
              <span className="tabular-nums">
                {filteredSales.length} receipt{filteredSales.length === 1 ? '' : 's'}
              </span>
            </StatusBadge>
          </div>
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <KpiCard
          title="Filtered Sales Revenue"
          value={formatMoney(salesKpis.revenueMinor, sym)}
          icon={<Banknote className="w-4 h-4" />}
          iconTone="blue"
          subtitle={
            salesKpis.pendingCreditMinor > 0
              ? `${formatMoney(salesKpis.pendingCreditMinor, sym)} pending credit`
              : 'Completed receipts total'
          }
        />
        <KpiCard
          title="Completed Transactions"
          value={salesKpis.completedCount}
          icon={<CheckCircle2 className="w-4 h-4" />}
          iconTone="teal"
          subtitle={`of ${salesKpis.totalReceipts} total receipts`}
        />
        <KpiCard
          title="Average Basket Value"
          value={formatMoney(salesKpis.avgBasketMinor, sym)}
          icon={<TrendingUp className="w-4 h-4" />}
          iconTone="navy"
          subtitle="Mean completed sale"
        />
      </div>
      )}

      {/* Filters, Date Presets, Payment Method & Sorting */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search receipt number, cashier, or customer..."
              className="w-full pl-10 pr-8 py-2 text-xs rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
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
            onChange={(e) => setDatePreset(e.target.value as SalesDatePreset)}
            aria-label="Filter by date range"
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
          >
            {(Object.keys(DATE_PRESET_LABELS) as SalesDatePreset[]).map((key) => (
              <option key={key} value={key}>
                {DATE_PRESET_LABELS[key]}
              </option>
            ))}
          </select>

          <select
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value as 'all' | PaymentMethod)}
            aria-label="Filter by payment method"
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
          >
            <option value="all">All Payments</option>
            <option value="cash">Cash</option>
            <option value="mobile_money">Mobile Money</option>
            <option value="card">Card</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="split">Split</option>
            <option value="credit">Credit</option>
            <option value="store_credit">Store Credit</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SalesSortOption)}
            aria-label="Sort sales"
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="highest_total">Highest Total</option>
            <option value="lowest_total">Lowest Total</option>
          </select>

          {isSuperAdmin && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="px-3 py-2 text-xs font-semibold rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
            >
              <option value="active">Active Branch Only</option>
              <option value="all">All Branches</option>
              {branches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.branchName}
                </option>
              ))}
            </select>
          )}
        </div>

        {datePreset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
              From
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
              />
            </label>
            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
              To
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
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
                      : 'bg-[#F8FAFC] dark:bg-[#0B1320] text-slate-700 dark:text-slate-300 border-[#DCE4F0] dark:border-slate-700 hover:border-[#2563EB]/50'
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
                setDatePreset('allTime');
                setCustomStart('');
                setCustomEnd('');
                setStatusFilter('all');
                setPaymentFilter('all');
                setSortBy('newest');
              }}
              className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/70 border-b border-[#E2E8F0] dark:border-slate-800 text-[11px] uppercase tracking-wider text-[#64748B] dark:text-slate-400">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Receipt No.</th>
                <th className="text-left px-4 py-3 font-semibold">Date</th>
                <th className="text-left px-4 py-3 font-semibold">Branch</th>
                <th className="text-left px-4 py-3 font-semibold">Cashier</th>
                <th className="text-left px-4 py-3 font-semibold">Customer</th>
                <th className="text-left px-4 py-3 font-semibold">Payment</th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
                <th className="text-right px-4 py-3 font-semibold">Total</th>
                <th className="text-right px-4 py-3 font-semibold">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {paginatedSales.map((s) => {
                const isRowActive =
                  selectedSale?.saleId === s.saleId ||
                  printTarget?.sale.saleId === s.saleId ||
                  selectedSaleId === s.saleId;
                return (
                <tr
                  key={s.saleId}
                  data-active={isRowActive ? 'true' : undefined}
                  aria-selected={isRowActive}
                  onClick={() => setSelectedSaleId(s.saleId)}
                  className="cursor-pointer transition-colors"
                >
                  <td className="px-4 py-2.5 font-mono text-xs font-bold text-[#0F172A] dark:text-white">
                    {s.transactionNumber}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                    {formatDateTime(s.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                    {branchMap.get(s.branchId)?.branchName || 'Branch'}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                    {s.cashierName || 'Staff'}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                    {s.customerName || 'Walk-in'}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                    {(() => {
                      const breakdown = getSalePaymentBreakdown(s);
                      const summary = formatSalePaymentSummary(s);
                      return (
                        <div>
                          <div className="font-medium text-slate-700 dark:text-slate-200">
                            {summary}
                          </div>
                          {breakdown.length > 1 && (
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {breakdown
                                .map(
                                  (e) =>
                                    `${formatPaymentMethodLabel(e.method)}: ${formatMoney(e.amountMinor, sym)}`
                                )
                                .join(' · ')}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize">
                    <StatusBadge
                      tone={
                        s.saleStatus === 'completed'
                          ? 'success'
                          : s.saleStatus === 'cancelled'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {s.saleStatus.replace('_', ' ')}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-2.5 text-right text-xs font-bold tabular-nums text-[#0F172A] dark:text-white">
                    <div>{formatMoney(s.totalMinor, sym)}</div>
                    {(s.creditBalanceMinor || 0) > 0 && s.saleStatus !== 'cancelled' && s.saleStatus !== 'refunded' && (
                      <div className="text-[10px] font-medium text-amber-700 dark:text-amber-400">
                        Due {formatMoney(s.creditBalanceMinor || 0, sym)}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleOpenReceipt(s)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-semibold text-[#0F172A] dark:text-slate-200 transition-colors cursor-pointer"
                      >
                        <ReceiptText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDirectPrintReceipt(s)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-xs font-semibold text-white shadow-sm shadow-blue-700/20 transition-colors cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Print
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })}
              {filteredSales.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10">
                    <EmptyState
                      icon={<ReceiptText className="w-5 h-5" />}
                      title="No sales records found"
                      description="No completed or pending sales match the current search, date, status, or payment filters."
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
          {paginatedSales.map((s) => (
            <div key={s.saleId} className="p-3.5 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono font-bold text-[#0F172A] dark:text-white">{s.transactionNumber}</p>
                  <p className="text-[11px] text-slate-500">{s.customerName || 'Walk-in'} · {formatDateTime(s.createdAt)}</p>
                </div>
                <StatusBadge tone={s.saleStatus === 'completed' ? 'success' : s.saleStatus === 'cancelled' ? 'danger' : 'warning'}>
                  {s.saleStatus.replace('_', ' ')}
                </StatusBadge>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-mono font-bold text-sm text-[#0F172A] dark:text-white">{formatMoney(s.totalMinor, sym)}</p>
                  <p className="text-[11px] text-slate-500">
                    {formatSalePaymentSummary(s)} · {branchMap.get(s.branchId)?.branchName || 'Branch'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleOpenReceipt(s)}
                    className="px-2.5 py-1 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors"
                  >
                    View
                  </button>
                  <button type="button" onClick={() => void handleDirectPrintReceipt(s)} className="px-2.5 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors">Print</button>
                </div>
              </div>
            </div>
          ))}
          {filteredSales.length === 0 && (
            <div className="p-6 text-center text-xs text-slate-500">No sales records found.</div>
          )}
        </div>
        <TablePagination
          page={page}
          pageSize={pageSize}
          totalItems={filteredSales.length}
          onPageChange={setPage}
        />
      </div>

      <ReceiptModal
        open={Boolean(selectedSale)}
        onClose={() => setSelectedSale(null)}
        organization={organization}
        branch={selectedSale ? branchMap.get(selectedSale.branchId) || null : null}
        settings={systemSettings}
        sale={selectedSale}
        items={selectedItems}
      />

      <PrintOptionsModal
        open={Boolean(printTarget && organization)}
        onClose={() => setPrintTarget(null)}
        document={
          printTarget && organization
            ? {
                kind: 'receipt',
                title: `Receipt ${printTarget.sale.transactionNumber}`,
                organizationName: organization.businessName,
                branchLabel: branchMap.get(printTarget.sale.branchId)?.branchName,
                receiptData: {
                  organization,
                  branch: branchMap.get(printTarget.sale.branchId) || null,
                  settings: systemSettings,
                  sale: printTarget.sale,
                  items: printTarget.items,
                },
              }
            : null
        }
      />
    </div>
  );
}
