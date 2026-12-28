import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Plus,
  RotateCcw,
  Search,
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
import { useCoreData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney, timestampToDate } from '../lib/money';
import {
  createRefundRequest,
  fetchRefundItems,
  fetchSaleItems,
  processRefundDecision,
} from '../services/posService';
import { triggerBusinessWebhook } from '../services/webhookClient';
import {
  loadExtensionDocCloud,
  saveExtensionDocCloud,
} from '../services/extensionsCloudService';
import { loadSerialUnits, saveSerialUnits } from '../lib/extensionsStore';
import type { SerialUnitRecord } from '../types/extensions';
import {
  isRestaurantKdsActive,
  isRestaurantPrinterRoutingActive,
} from '../lib/restaurantRouting';
import { dispatchStationTicketsAfterSale } from '../services/restaurantService';
import type { Refund, RefundItem, RefundMethod, Sale, SaleItem } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

type RefundStatusChip = 'all' | 'pending' | 'processed' | 'rejected';
type RefundSortOption = 'newest' | 'oldest' | 'highest_amount' | 'lowest_amount';
type DateFilterPreset = 'allTime' | 'today' | 'last7' | 'last30' | 'thisYear' | 'custom';

const DATE_PRESET_LABELS: Record<DateFilterPreset, string> = {
  allTime: 'All Time',
  today: 'Today',
  last7: 'Last 7 Days',
  last30: 'Last 30 Days',
  thisYear: 'This Year',
  custom: 'Custom Range',
};

function matchesDatePreset(
  ts: unknown,
  preset: DateFilterPreset,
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

export function RefundsPage() {
  const { userProfile, organization, activeBranchId, activeBranch, systemSettings, hasPermission , userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { sales, refunds, cashSessions, inventoryLocations, products, printers } = useCoreData();
  const { notify } = useToast();

  const [showNew, setShowNew] = useState(false);
  const [txnSearch, setTxnSearch] = useState('');
  const [foundSale, setFoundSale] = useState<Sale | null>(null);
  const [saleItems, setSaleItems] = useState<SaleItem[]>([]);
  const [returnQuantities, setReturnQuantities] = useState<Record<string, number>>({});
  const [returnConditions, setReturnConditions] = useState<
    Record<string, 'restock' | 'damaged'>
  >({});
  const [restockLocationId, setRestockLocationId] = useState('');
  const [approveLocations, setApproveLocations] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('cash');
  const [submitting, setSubmitting] = useState(false);

  // List filters, sorting & detail panel
  const [listSearch, setListSearch] = useState('');
  const deferredListSearch = useDeferredValue(listSearch);
  const [statusFilter, setStatusFilter] = useState<RefundStatusChip>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | RefundMethod>('all');
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('allTime');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [sortBy, setSortBy] = useState<RefundSortOption>('newest');
  const [selectedRefundId, setSelectedRefundId] = useState<string | null>(null);
  const [selectedRefundItems, setSelectedRefundItems] = useState<RefundItem[]>([]);
  const [loadingRefundItems, setLoadingRefundItems] = useState(false);

  const [page, setPage] = useState(1);
  const pageSize = 20;

  const activeBranchLocations = useMemo(
    () => inventoryLocations.filter((l) => l.branchId === activeBranchId && l.status === 'active'),
    [inventoryLocations, activeBranchId]
  );

  const defaultBranchLocation = useMemo(
    () =>
      activeBranchLocations.find((l) => l.isSellableLocation !== false) ||
      activeBranchLocations.find((l) => l.isDefault) ||
      activeBranchLocations[0] ||
      null,
    [activeBranchLocations]
  );

  const sym = organization?.currencySymbol || 'GH₵';
  const canRequest = hasPermission('sales.refund');
  const canApprove = hasPermission('sales.approve');

  const branchRefunds = useMemo(
    () => refunds.filter((r) => r.branchId === activeBranchId),
    [refunds, activeBranchId]
  );

  const baseScopedRefunds = useMemo(() => {
    const q = deferredListSearch.trim().toLowerCase();
    return branchRefunds.filter((r) => {
      if (methodFilter !== 'all' && r.refundMethod !== methodFilter) return false;
      if (!matchesDatePreset(r.createdAt, datePreset, customStart, customEnd)) return false;
      if (!q) return true;
      return (
        r.refundNumber.toLowerCase().includes(q) ||
        (r.transactionNumber || r.saleId).toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        (r.restockLocationName || '').toLowerCase().includes(q) ||
        r.refundMethod.replace('_', ' ').toLowerCase().includes(q)
      );
    });
  }, [branchRefunds, methodFilter, datePreset, customStart, customEnd, deferredListSearch]);

  const statusCounts = useMemo(() => {
    let pending = 0;
    let processed = 0;
    let rejected = 0;
    for (const r of baseScopedRefunds) {
      if (r.status === 'pending') pending += 1;
      if (r.status === 'processed') processed += 1;
      if (r.status === 'rejected') rejected += 1;
    }
    return { all: baseScopedRefunds.length, pending, processed, rejected };
  }, [baseScopedRefunds]);

  const filteredRefunds = useMemo(() => {
    const list = baseScopedRefunds.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      return true;
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'oldest') {
        return timestampToDate(a.createdAt).getTime() - timestampToDate(b.createdAt).getTime();
      }
      if (sortBy === 'highest_amount') return b.refundTotalMinor - a.refundTotalMinor;
      if (sortBy === 'lowest_amount') return a.refundTotalMinor - b.refundTotalMinor;
      return timestampToDate(b.createdAt).getTime() - timestampToDate(a.createdAt).getTime();
    });
    return sorted;
  }, [baseScopedRefunds, statusFilter, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [activeBranchId, deferredListSearch, statusFilter, methodFilter, datePreset, customStart, customEnd, sortBy]);

  const paginatedRefunds = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredRefunds.slice(start, start + pageSize);
  }, [filteredRefunds, page]);

  const refundKpis = useMemo(() => {
    let pending = 0;
    let processed = 0;
    let processedMinor = 0;
    for (const r of filteredRefunds) {
      if (r.status === 'pending') pending += 1;
      if (r.status === 'processed') {
        processed += 1;
        processedMinor += r.refundTotalMinor;
      }
    }
    return { pending, processed, processedMinor, total: filteredRefunds.length };
  }, [filteredRefunds]);

  const selectedRefund = useMemo(
    () => branchRefunds.find((r) => r.refundId === selectedRefundId) || null,
    [branchRefunds, selectedRefundId]
  );

  useEffect(() => {
    if (!selectedRefund || !organization) {
      setSelectedRefundItems([]);
      return;
    }
    let cancelled = false;
    setLoadingRefundItems(true);
    fetchRefundItems(selectedRefund.refundId, organization.organizationId)
      .then((items) => {
        if (!cancelled) setSelectedRefundItems(items);
      })
      .catch(() => {
        if (!cancelled) setSelectedRefundItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingRefundItems(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRefund, organization]);

  const openSession = useMemo(
    () =>
      cashSessions.find(
        (c) =>
          c.branchId === activeBranchId &&
          c.cashierId === userProfile?.uid &&
          c.status === 'open'
      ) || null,
    [cashSessions, activeBranchId, userProfile]
  );

  const handleFindSale = async () => {
    if (!organization) return;
    const q = txnSearch.trim().toLowerCase();
    const sale = sales.find(
      (s) =>
        s.branchId === activeBranchId &&
        s.transactionNumber.toLowerCase() === q
    );
    if (!sale) {
      notify('error', 'Sale Not Found', 'No transaction with that receipt number in this branch.');
      return;
    }
    const items = await fetchSaleItems(sale.saleId, organization.organizationId);
    setFoundSale(sale);
    setSaleItems(items);
    setRestockLocationId(sale.locationId || defaultBranchLocation?.locationId || '');
    const qtyInit: Record<string, number> = {};
    const condInit: Record<string, 'restock' | 'damaged'> = {};
    for (const it of items) {
      qtyInit[it.itemId] = 0;
      condInit[it.itemId] = 'restock';
    }
    setReturnQuantities(qtyInit);
    setReturnConditions(condInit);
  };

  const handleSubmitRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId || !foundSale) return;
    const selected = saleItems
      .filter((it) => (returnQuantities[it.itemId] || 0) > 0)
      .map((it) => ({
        saleItem: it,
        returnQuantity: returnQuantities[it.itemId],
        condition: returnConditions[it.itemId] || 'restock',
      }));

    if (selected.length === 0) {
      notify('error', 'No Items Selected', 'Enter a return quantity for at least one product.');
      return;
    }

    const selectedRestockLoc = activeBranchLocations.find(
      (l) => l.locationId === restockLocationId
    );
    setSubmitting(true);
    try {
      await createRefundRequest({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        restockLocationId: selectedRestockLoc?.locationId || undefined,
        restockLocationName: selectedRestockLoc?.name || undefined,
        sale: foundSale,
        reason,
        refundMethod,
        items: selected,
      });
      notify('success', 'Refund Submitted', 'Awaiting supervisor approval.');
      setShowNew(false);
      setFoundSale(null);
      setTxnSearch('');
      setReason('');
    } catch (err) {
      notify('error', 'Refund Error', err instanceof Error ? err.message : 'Failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (
    refundId: string,
    decision: 'approve' | 'reject',
    fallbackLocId?: string
  ) => {
    if (!organization || !activeBranchId) return;
    const chosenLocId =
      approveLocations[refundId] || fallbackLocId || defaultBranchLocation?.locationId;
    const chosenLoc = activeBranchLocations.find((l) => l.locationId === chosenLocId);
    try {
      await processRefundDecision({
        refundId,
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        decision,
        restockLocationId: chosenLoc?.locationId || undefined,
        restockLocationName: chosenLoc?.name || undefined,
        activeCashSessionId: openSession?.sessionId,
      });

      triggerBusinessWebhook({
        organizationId: organization.organizationId,
        event: 'refund.processed',
        payload: {
          refundId,
          branchId: activeBranchId,
          decision,
        },
      });

      if (decision === 'approve') {
        const refRecord = refunds.find((r) => r.refundId === refundId);
        if (refRecord) {
          void (async () => {
            try {
              const [refItems, allSerials] = await Promise.all([
                fetchRefundItems(refundId, organization.organizationId),
                loadExtensionDocCloud<SerialUnitRecord[]>(
                  organization.organizationId,
                  'serial_units',
                  loadSerialUnits(organization.organizationId)
                ),
              ]);
              if (!Array.isArray(allSerials) || allSerials.length === 0) return;

              const origItemsForMatch = await fetchSaleItems(
                refRecord.saleId,
                organization.organizationId
              ).catch(() => [] as SaleItem[]);
              const origById = new Map(origItemsForMatch.map((si) => [si.itemId, si]));

              const remainingQtyByProduct = new Map<string, number>();
              const explicitSerialNumbers = new Set<string>();
              for (const ri of refItems) {
                const qty = Math.max(0, Math.round(ri.quantity || 0));
                if (qty <= 0) continue;
                remainingQtyByProduct.set(
                  ri.productId,
                  (remainingQtyByProduct.get(ri.productId) || 0) + qty
                );
                const note = origById.get(ri.saleItemId)?.itemNote || '';
                const snMatch = /S\/N:\s*([^·]+)/i.exec(note);
                if (snMatch && snMatch[1]) {
                  snMatch[1]
                    .split(',')
                    .map((s) => s.trim().toUpperCase())
                    .filter(Boolean)
                    .forEach((s) => explicitSerialNumbers.add(s));
                }
              }

              const nowIso = new Date().toISOString();
              let updatedCount = 0;
              const nextSerials = allSerials.map((unit) => {
                if (unit.status !== 'sold' || unit.saleId !== refRecord.saleId) {
                  return unit;
                }
                const remaining = remainingQtyByProduct.get(unit.productId) || 0;
                if (remaining <= 0) return unit;
                const serialUpper = unit.serialNumber.trim().toUpperCase();
                if (explicitSerialNumbers.size > 0 && !explicitSerialNumbers.has(serialUpper)) {
                  return unit;
                }
                remainingQtyByProduct.set(unit.productId, remaining - 1);
                updatedCount += 1;
                const returnNote = `Returned via refund ${refRecord.refundNumber}`;
                return {
                  ...unit,
                  status: 'returned' as const,
                  notes: unit.notes ? `${unit.notes} | ${returnNote}` : returnNote,
                  updatedAtIso: nowIso,
                };
              });

              if (updatedCount > 0) {
                saveSerialUnits(organization.organizationId, nextSerials);
                await saveExtensionDocCloud(
                  organization.organizationId,
                  'serial_units',
                  nextSerials
                );
              }
            } catch (err) {
              console.warn('Serial unit return sync warning:', err);
            }
          })();
        }
      }

      if (
        decision === 'approve' &&
        (isRestaurantKdsActive(systemSettings) || isRestaurantPrinterRoutingActive(systemSettings))
      ) {
        const refRecord = refunds.find((r) => r.refundId === refundId);
        const origSale = refRecord ? sales.find((s) => s.saleId === refRecord.saleId) : undefined;
        if (refRecord && origSale) {
          void Promise.all([
            fetchRefundItems(refundId, organization.organizationId),
            fetchSaleItems(origSale.saleId, organization.organizationId),
          ])
            .then(([refItems, origItems]) => {
              const origById = new Map(origItems.map((si) => [si.itemId, si]));
              return dispatchStationTicketsAfterSale({
                organizationId: organization.organizationId,
                businessName: organization.businessName,
                branchId: activeBranchId,
                branchName: activeBranch?.branchName,
                currencySymbol: organization.currencySymbol || 'GH₵',
                settings: systemSettings,
                sale: origSale,
                items: refItems.map((ri) => {
                  const orig = origById.get(ri.saleItemId);
                  return {
                    productId: ri.productId,
                    productName: ri.productName,
                    quantity: ri.quantity,
                    unitCode: orig?.unitCode,
                    locationId: orig?.locationId || chosenLoc?.locationId,
                    prepLocationId: orig?.prepLocationId,
                    itemNote: refRecord.reason ? `REFUND: ${refRecord.reason}` : 'REFUNDED',
                    lineTotalMinor: ri.refundAmountMinor,
                  };
                }),
                products,
                locations: inventoryLocations,
                printers,
                ticketType: 'void',
                includeFullReceiptPrinters: false,
              });
            })
            .catch((err) => console.warn('Void ticket dispatch warning:', err));
        }
      }

      notify(
        'success',
        decision === 'approve' ? 'Refund Processed' : 'Refund Rejected',
        decision === 'approve'
          ? `Inventory (${chosenLoc?.name || 'branch'}) and cash totals updated atomically.`
          : undefined
      );
    } catch (err) {
      notify('error', 'Approval Failed', err instanceof Error ? err.message : 'Failed');
    }
  };

  const statusChips: Array<{ id: RefundStatusChip; label: string; count: number }> = [
    { id: 'all', label: 'All', count: statusCounts.all },
    { id: 'pending', label: 'Pending', count: statusCounts.pending },
    { id: 'processed', label: 'Processed', count: statusCounts.processed },
    { id: 'rejected', label: 'Rejected', count: statusCounts.rejected },
  ];

  const hasActiveFilters =
    listSearch.trim() !== '' ||
    statusFilter !== 'all' ||
    methodFilter !== 'all' ||
    datePreset !== 'allTime' ||
    sortBy !== 'newest';

  const statusTone = (status: Refund['status']) =>
    status === 'processed' ? 'success' : status === 'rejected' ? 'danger' : 'warning';

  return (
    <div className="space-y-4">
      <PageHeader
        title="Returns & Refunds"
        subtitle="Process returns, approve refunds, and restock items."
        breadcrumb="Operations / Refunds"
        icon={<RotateCcw className="w-5 h-5" />}
        actions={
          canRequest ? (
            <button
              type="button"
              onClick={() => setShowNew(true)}
              className="group inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:from-[#1E40AF] hover:to-[#1D4ED8] text-white text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 transition-all cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Refund Request
            </button>
          ) : undefined
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <KpiCard
          title="Pending Approval"
          value={refundKpis.pending}
          icon={<Clock className="w-4 h-4" />}
          iconTone={refundKpis.pending > 0 ? 'warning' : 'navy'}
          subtitle="Awaiting supervisor sign-off"
        />
        <KpiCard
          title="Processed Refunds"
          value={refundKpis.processed}
          icon={<CheckCircle2 className="w-4 h-4" />}
          iconTone="teal"
          subtitle={`of ${refundKpis.total} matching requests`}
        />
        <KpiCard
          title="Total Refunded Value"
          value={formatMoney(refundKpis.processedMinor, sym)}
          icon={<Banknote className="w-4 h-4" />}
          iconTone="navy"
          subtitle="Approved branch returns"
        />
      </div>
      )}

      {/* Filters, Date Presets, Method & Sort */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={listSearch}
              onChange={(e) => setListSearch(e.target.value)}
              placeholder="Search refund no., receipt no., reason, or restock location..."
              className="w-full pl-9 pr-8 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
            />
            {listSearch && (
              <button
                type="button"
                onClick={() => setListSearch('')}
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
            aria-label="Filter refunds by date"
            className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            {(Object.keys(DATE_PRESET_LABELS) as DateFilterPreset[]).map((key) => (
              <option key={key} value={key}>
                {DATE_PRESET_LABELS[key]}
              </option>
            ))}
          </select>

          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as 'all' | RefundMethod)}
            aria-label="Filter refunds by method"
            className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="all">All Methods</option>
            <option value="cash">Cash</option>
            <option value="mobile_money">Mobile Money</option>
            <option value="card">Card</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="store_credit">Store Credit</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as RefundSortOption)}
            aria-label="Sort refunds"
            className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="highest_amount">Highest Refund</option>
            <option value="lowest_amount">Lowest Refund</option>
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
                setListSearch('');
                setStatusFilter('all');
                setMethodFilter('all');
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

      {/* Refund List & Sticky Detail Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div
          className={`bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden ${
 selectedRefund ? 'lg:col-span-7' : 'lg:col-span-12'
 }`}
        >
          {/* Mobile cards */}
          <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {paginatedRefunds.map((r) => {
              const isSelected = selectedRefundId === r.refundId;
              return (
                <div
                  key={r.refundId}
                  onClick={() =>
                    setSelectedRefundId((prev) => (prev === r.refundId ? null : r.refundId))
                  }
                  className={`p-3.5 space-y-2 cursor-pointer transition-colors ${
 isSelected
 ? 'bg-blue-50/70 dark:bg-blue-950/30'
 : 'hover:bg-[#F8FAFC]/80 dark:hover:bg-slate-800/50'
 }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-bold text-[#0F172A] dark:text-white">
                        {r.refundNumber}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        Sale: {r.transactionNumber || r.saleId}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-bold tabular-nums text-[#0F172A] dark:text-white">
                        {formatMoney(r.refundTotalMinor, sym)}
                      </p>
                      <StatusBadge tone={statusTone(r.status)}>{r.status}</StatusBadge>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{r.reason}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="capitalize">{r.refundMethod.replace('_', ' ')}</span>
                    <span className="font-mono">{formatDateTime(r.createdAt)}</span>
                  </div>
                  {r.status === 'pending' && canApprove && (
                    <div
                      className="flex flex-wrap items-center justify-end gap-1.5 pt-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          void handleDecision(r.refundId, 'approve', r.restockLocationId)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleDecision(r.refundId, 'reject', r.restockLocationId)
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-400 cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {filteredRefunds.length === 0 && (
              <div className="p-8">
                <EmptyState
                  icon={<RotateCcw className="w-5 h-5" />}
                  title="No refund requests found"
                  description="No return or refund requests match the active filters."
                />
              </div>
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold">Refund No.</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Original Sale</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Reason</th>
                  {!selectedRefund && <th className="text-left px-4 py-2.5 font-semibold">Method</th>}
                  <th className="text-right px-4 py-2.5 font-semibold">Amount</th>
                  <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                  {!selectedRefund && <th className="text-left px-4 py-2.5 font-semibold">Date</th>}
                  <th className="text-right px-4 py-2.5 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {paginatedRefunds.map((r) => {
                  const isSelected = selectedRefundId === r.refundId;
                  return (
                    <tr
                      key={r.refundId}
                      data-active={isSelected ? 'true' : undefined}
                      aria-selected={isSelected}
                      onClick={() =>
                        setSelectedRefundId((prev) => (prev === r.refundId ? null : r.refundId))
                      }
                      className={`cursor-pointer transition-colors ${
 isSelected
 ? 'bg-blue-50/70 dark:bg-blue-950/30'
 : 'hover:bg-[#F8FAFC]/80 dark:hover:bg-slate-800/50'
 }`}
                    >
                      <td className="px-4 py-2.5 font-mono text-xs font-semibold text-[#0F172A] dark:text-white">
                        {r.refundNumber}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                        {r.transactionNumber || r.saleId}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                        <div className="truncate">{r.reason}</div>
                        {r.restockLocationName && (
                          <div className="text-[11px] text-[#0D9488] dark:text-teal-400">
                            Restock: {r.restockLocationName}
                          </div>
                        )}
                      </td>
                      {!selectedRefund && (
                        <td className="px-4 py-2.5 text-xs capitalize text-slate-600 dark:text-slate-300">
                          {r.refundMethod.replace('_', ' ')}
                        </td>
                      )}
                      <td className="px-4 py-2.5 text-right text-xs font-semibold tabular-nums text-[#0F172A] dark:text-white">
                        {formatMoney(r.refundTotalMinor, sym)}
                      </td>
                      <td className="px-4 py-2.5 text-xs capitalize">
                        <StatusBadge tone={statusTone(r.status)}>{r.status}</StatusBadge>
                      </td>
                      {!selectedRefund && (
                        <td className="px-4 py-2.5 tabular-nums text-xs text-slate-600 dark:text-slate-300">
                          {formatDateTime(r.createdAt)}
                        </td>
                      )}
                      <td
                        className="px-4 py-2.5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {r.status === 'pending' && canApprove ? (
                          <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                            {activeBranchLocations.length > 0 && (
                              <select
                                value={
                                  approveLocations[r.refundId] ||
                                  r.restockLocationId ||
                                  defaultBranchLocation?.locationId ||
                                  ''
                                }
                                onChange={(e) =>
                                  setApproveLocations((prev) => ({
                                    ...prev,
                                    [r.refundId]: e.target.value,
                                  }))
                                }
                                title="Restock inventory location"
                                className="px-2 py-1 text-[11px] border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-200"
                              >
                                {activeBranchLocations.map((loc) => (
                                  <option key={loc.locationId} value={loc.locationId}>
                                    {loc.name}
                                  </option>
                                ))}
                              </select>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void handleDecision(r.refundId, 'approve', r.restockLocationId)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleDecision(r.refundId, 'reject', r.restockLocationId)
                              }
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-xs font-semibold text-rose-700 dark:text-rose-400 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500 dark:text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredRefunds.length === 0 && (
                  <tr>
                    <td colSpan={selectedRefund ? 6 : 8} className="px-4 py-10">
                      <EmptyState
                        icon={<RotateCcw className="w-5 h-5" />}
                        title="No refund requests found"
                        description="No return or refund requests match the active search, date, method, or status filters."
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
            totalItems={filteredRefunds.length}
            onPageChange={setPage}
          />
        </div>

        {/* Sticky Refund Detail Panel */}
        {selectedRefund && (
          <div className="lg:col-span-5 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3.5 lg:sticky lg:top-20">
            <div className="flex items-start justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                  <h3 className="text-sm font-bold font-mono text-[#0F172A] dark:text-white truncate">
                    {selectedRefund.refundNumber}
                  </h3>
                  <StatusBadge tone={statusTone(selectedRefund.status)}>
                    {selectedRefund.status}
                  </StatusBadge>
                </div>
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                  Sale: {selectedRefund.transactionNumber || selectedRefund.saleId} ·{' '}
                  {formatDateTime(selectedRefund.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRefundId(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close refund details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-2.5">
                <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  Refund Total
                </p>
                <p className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-white mt-0.5">
                  {formatMoney(selectedRefund.refundTotalMinor, sym)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-2.5">
                <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Method</p>
                <p className="text-sm font-semibold capitalize text-[#0F172A] dark:text-white mt-0.5">
                  {selectedRefund.refundMethod.replace('_', ' ')}
                </p>
              </div>
            </div>

            <div className="text-xs space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Return Reason
              </p>
              <p className="text-slate-800 dark:text-slate-100">{selectedRefund.reason}</p>
              {selectedRefund.restockLocationName && (
                <p className="text-[11px] text-[#0D9488] dark:text-teal-400">
                  Restock Location: {selectedRefund.restockLocationName}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-[#0F172A] dark:text-white">
                Returned Items
              </p>
              <div className="max-h-56 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white/70 dark:bg-[#0B1320]/60">
                {loadingRefundItems ? (
                  <p className="p-3 text-xs text-slate-500 dark:text-slate-400 text-center">
                    Loading returned items...
                  </p>
                ) : selectedRefundItems.length === 0 ? (
                  <p className="p-3 text-xs text-slate-500 dark:text-slate-400 text-center">
                    No item breakdown recorded.
                  </p>
                ) : (
                  selectedRefundItems.map((ri) => (
                    <div key={ri.itemId} className="p-2.5 text-xs flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#0F172A] dark:text-white truncate">
                          {ri.productName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          Qty: {ri.quantity} ·{' '}
                          <span className={ri.condition === 'damaged' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}>
                            {ri.condition === 'damaged' ? 'Damaged' : 'Restock'}
                          </span>
                        </p>
                      </div>
                      <span className="font-bold tabular-nums text-[#0F172A] dark:text-white shrink-0">
                        {formatMoney(ri.refundAmountMinor, sym)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {selectedRefund.status === 'pending' && canApprove && (
              <div className="space-y-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                {activeBranchLocations.length > 0 && (
                  <select
                    value={
                      approveLocations[selectedRefund.refundId] ||
                      selectedRefund.restockLocationId ||
                      defaultBranchLocation?.locationId ||
                      ''
                    }
                    onChange={(e) =>
                      setApproveLocations((prev) => ({
                        ...prev,
                        [selectedRefund.refundId]: e.target.value,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-200"
                  >
                    {activeBranchLocations.map((loc) => (
                      <option key={loc.locationId} value={loc.locationId}>
                        Restock to: {loc.name}
                      </option>
                    ))}
                  </select>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleDecision(
                        selectedRefund.refundId,
                        'reject',
                        selectedRefund.restockLocationId
                      )
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400 cursor-pointer"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleDecision(
                        selectedRefund.refundId,
                        'approve',
                        selectedRefund.restockLocationId
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve Refund
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 shrink-0">
                  <RotateCcw className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Submit Return &amp; Refund Request
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="p-1.5 rounded-xl text-slate-500 hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={txnSearch}
                  onChange={(e) => setTxnSearch(e.target.value)}
                  placeholder="Enter exact receipt number (e.g., TXN-20261121-XXXXXX)"
                  className="w-full pl-9 pr-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleFindSale()}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                Lookup Sale
              </button>
            </div>

            {foundSale && (
              <form onSubmit={(e) => void handleSubmitRefund(e)} className="space-y-4">
                <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 text-xs flex justify-between text-slate-700 dark:text-slate-200">
                  <span>
                    Sale:{' '}
                    <strong className="font-mono text-[#0F172A] dark:text-white">
                      {foundSale.transactionNumber}
                    </strong>
                  </span>
                  <span className="tabular-nums font-bold text-[#0F172A] dark:text-white">
                    Total: {formatMoney(foundSale.totalMinor, sym)}
                  </span>
                </div>

                <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl divide-y divide-[#E2E8F0] dark:divide-slate-800 overflow-hidden">
                  {saleItems.map((it) => {
                    const remaining = it.quantity - (it.returnedQuantity || 0);
                    return (
                      <div
                        key={it.itemId}
                        className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs bg-white dark:bg-[#111C2E]"
                      >
                        <div>
                          <p className="font-semibold text-[#0F172A] dark:text-white">
                            {it.productName}
                          </p>
                          <p className="text-slate-600 dark:text-slate-300 tabular-nums">
                            Purchased: {it.quantity} · Returnable: {remaining}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min="0"
                            max={remaining}
                            value={returnQuantities[it.itemId] ?? 0}
                            onChange={(e) =>
                              setReturnQuantities((prev) => ({
                                ...prev,
                                [it.itemId]: Math.min(
                                  remaining,
                                  Math.max(0, Number.parseInt(e.target.value || '0', 10))
                                ),
                              }))
                            }
                            className="w-16 px-2 py-1.5 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          />
                          <select
                            value={returnConditions[it.itemId] || 'restock'}
                            onChange={(e) =>
                              setReturnConditions((prev) => ({
                                ...prev,
                                [it.itemId]: e.target.value as 'restock' | 'damaged',
                              }))
                            }
                            className="px-2.5 py-1.5 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          >
                            <option value="restock">Restock (Good)</option>
                            <option value="damaged">Damaged (Do Not Restock)</option>
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Restock Location
                    </label>
                    <select
                      value={restockLocationId}
                      onChange={(e) => setRestockLocationId(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="">Default Branch Location</option>
                      {activeBranchLocations.map((loc) => (
                        <option key={loc.locationId} value={loc.locationId}>
                          {loc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Refund Method
                    </label>
                    <select
                      value={refundMethod}
                      onChange={(e) => setRefundMethod(e.target.value as RefundMethod)}
                      className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="cash">Cash</option>
                      <option value="mobile_money">Mobile Money</option>
                      <option value="card">Card</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="store_credit" disabled={!foundSale.customerId}>
                        Store Credit {foundSale.customerId ? '(Add to Customer Wallet)' : '(Requires Customer)'}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Return Reason *
                    </label>
                    <input
                      type="text"
                      required
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Defective item, wrong size, etc."
                      className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowNew(false)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {submitting ? 'Submitting...' : 'Submit Refund Request'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
