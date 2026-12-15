import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Printer, ReceiptText, Search, TrendingUp } from 'lucide-react';
import { PrintOptionsModal } from '../components/PrintOptionsModal';
import { OfflineConnectivityBadge, ShiftSyncVisibilityPanel } from '../components/OfflineStatusIndicator';
import { ReceiptModal } from '../components/ReceiptModal';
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
import { useOfflineQueueState } from '../hooks/useOfflineQueueState';
import { formatDateTime, formatMoney } from '../lib/money';
import { replayOfflineSalesQueue } from '../services/offlineSyncService';
import { fetchSaleItems } from '../services/posService';
import type { Sale, SaleItem } from '../types/pos';

export function SalesPage() {
  const {
    userProfile,
    organization,
    branches,
    activeBranchId,
    isSuperAdmin,
    hasPermission,
    systemSettings,
  } = useAuth();
  const { sales, cashSessions } = useData();
  const { notify } = useToast();
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);
  const canViewOrgOffline =
    isSuperAdmin ||
    hasPermission('cashSessions.approve') ||
    hasPermission('sales.approve') ||
    hasPermission('reports.view');
  const {
    isOnline,
    queuedSales,
    offlineTerminals,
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

  const filteredSales = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return sales.filter((s) => {
      if (!isSuperAdmin && s.branchId !== activeBranchId) return false;
      if (isSuperAdmin && branchFilter === 'active' && s.branchId !== activeBranchId) return false;
      if (isSuperAdmin && branchFilter !== 'all' && branchFilter !== 'active' && s.branchId !== branchFilter)
        return false;
      if (!q) return true;
      return (
        s.transactionNumber.toLowerCase().includes(q) ||
        (s.cashierName && s.cashierName.toLowerCase().includes(q)) ||
        (s.customerName && s.customerName.toLowerCase().includes(q))
      );
    });
  }, [sales, isSuperAdmin, activeBranchId, branchFilter, deferredSearch]);

  useEffect(() => {
    setPage(1);
  }, [search, branchFilter, activeBranchId]);

  const paginatedSales = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredSales.slice(start, start + pageSize);
  }, [filteredSales, page]);

  const salesKpis = useMemo(() => {
    const completed = filteredSales.filter((s) => s.saleStatus === 'completed');
    const revenueMinor = completed.reduce((sum, s) => sum + s.totalMinor, 0);
    const avgBasketMinor = completed.length > 0 ? Math.round(revenueMinor / completed.length) : 0;
    return {
      totalReceipts: filteredSales.length,
      completedCount: completed.length,
      revenueMinor,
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

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales & Receipt Ledger"
        subtitle="Inspect completed transactions, print thermal receipts, and export PDF copies."
        breadcrumb="Operations / Sales Ledger"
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
              <span className="font-mono tabular-nums">
                {filteredSales.length} receipt{filteredSales.length === 1 ? '' : 's'}
              </span>
            </StatusBadge>
          </div>
        }
      />

      <ShiftSyncVisibilityPanel
        mode={canViewOrgOffline ? 'admin' : 'cashier'}
        isOnline={isOnline}
        queuedSales={queuedSales}
        offlineTerminals={offlineTerminals}
        cashSessions={cashSessions}
        branches={branches}
        activeBranchId={activeBranchId}
        currencySymbol={sym}
        currentUserId={userProfile?.uid}
        syncing={syncingOfflineQueue}
        onSyncNow={() => void handleManualSyncQueue()}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <KpiCard
          title="Filtered Sales Revenue"
          value={formatMoney(salesKpis.revenueMinor, sym)}
          icon={<Banknote className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Completed receipts total"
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

      <div className="api-glass-card p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt number, cashier, or customer..."
            className="w-full pl-10 pr-4 py-2 text-xs rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
          />
        </div>
        {isSuperAdmin && (
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="px-3.5 py-2 text-xs font-semibold rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="active">Active Branch Only</option>
            <option value="all">All Branches</option>
            {branches.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.branchCode} — {b.branchName}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="api-glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="api-glass-header-strip text-xs text-slate-700 dark:text-slate-200">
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
                  <td className="px-4 py-2.5 font-mono text-xs font-bold text-[#172033] dark:text-white">
                    {s.transactionNumber}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                    {formatDateTime(s.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                    {branchMap.get(s.branchId)?.branchCode || s.branchId}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                    {s.cashierName || 'Staff'}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                    {s.customerName || 'Walk-in'}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize text-slate-600 dark:text-slate-300">
                    {s.paymentMethod.replace('_', ' ')}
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
                  <td className="px-4 py-2.5 text-right font-mono text-xs font-bold tabular-nums text-[#172033] dark:text-white">
                    {formatMoney(s.totalMinor, sym)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleOpenReceipt(s)}
                        className="api-pill-btn px-3 py-1 text-xs font-semibold text-[#0F172A] dark:text-slate-200 cursor-pointer"
                      >
                        <ReceiptText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDirectPrintReceipt(s)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-xs font-semibold text-white shadow-sm shadow-blue-600/20 transition-all cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5 enterprise-swing" />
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
                      description="No completed or pending sales match the current search and branch filters."
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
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
