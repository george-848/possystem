import React, { useEffect, useMemo, useState } from 'react';
import { Banknote, Check, CheckCircle2, Clock, Plus, RotateCcw, Search, X } from 'lucide-react';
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
import { formatDateTime, formatMoney } from '../lib/money';
import {
  createRefundRequest,
  fetchRefundItems,
  fetchSaleItems,
  processRefundDecision,
} from '../services/posService';
import {
  isRestaurantKdsActive,
  isRestaurantPrinterRoutingActive,
} from '../lib/restaurantRouting';
import { dispatchStationTicketsAfterSale } from '../services/restaurantService';
import type { RefundMethod, Sale, SaleItem } from '../types/pos';

export function RefundsPage() {
  const { userProfile, organization, activeBranchId, activeBranch, systemSettings, hasPermission } = useAuth();
  const { sales, refunds, cashSessions, inventoryLocations, products, printers } = useData();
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

  useEffect(() => {
    setPage(1);
  }, [activeBranchId, branchRefunds.length]);

  const paginatedRefunds = useMemo(() => {
    const start = (page - 1) * pageSize;
    return branchRefunds.slice(start, start + pageSize);
  }, [branchRefunds, page]);

  const refundKpis = useMemo(() => {
    let pending = 0;
    let processed = 0;
    let processedMinor = 0;
    for (const r of branchRefunds) {
      if (r.status === 'pending') pending += 1;
      if (r.status === 'processed') {
        processed += 1;
        processedMinor += r.refundTotalMinor;
      }
    }
    return { pending, processed, processedMinor, total: branchRefunds.length };
  }, [branchRefunds]);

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

  return (
    <div className="space-y-4">
      <PageHeader
        title="Returns & Refunds Management"
        subtitle="Process item returns with supervisor approval, restocking, and damaged-goods tracking."
        breadcrumb="Operations / Refunds"
        icon={<RotateCcw className="w-5 h-5" />}
        actions={
          canRequest ? (
            <button
              type="button"
              onClick={() => setShowNew(true)}
              className="group inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:from-[#1E40AF] hover:to-[#1D4ED8] text-white text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 transition-all cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 enterprise-swing" />
              New Refund Request
            </button>
          ) : undefined
        }
      />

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
          subtitle={`of ${refundKpis.total} total requests`}
        />
        <KpiCard
          title="Total Refunded Value"
          value={formatMoney(refundKpis.processedMinor, sym)}
          icon={<Banknote className="w-4 h-4" />}
          iconTone="navy"
          subtitle="Approved branch returns"
        />
      </div>

      <div className="api-glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="api-glass-header-strip text-xs text-slate-700 dark:text-slate-200">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Refund No.</th>
                <th className="text-left px-4 py-2.5 font-semibold">Original Sale</th>
                <th className="text-left px-4 py-2.5 font-semibold">Reason</th>
                <th className="text-left px-4 py-2.5 font-semibold">Method</th>
                <th className="text-right px-4 py-2.5 font-semibold">Amount</th>
                <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                <th className="text-left px-4 py-2.5 font-semibold">Date</th>
                <th className="text-right px-4 py-2.5 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {paginatedRefunds.map((r) => (
                <tr key={r.refundId} className="hover:bg-[#F5F7FB]/80 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold text-[#172033] dark:text-white">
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
                  <td className="px-4 py-2.5 text-xs capitalize text-slate-600 dark:text-slate-300">
                    {r.refundMethod.replace('_', ' ')}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums text-[#172033] dark:text-white">
                    {formatMoney(r.refundTotalMinor, sym)}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize">
                    <StatusBadge
                      tone={
                        r.status === 'processed'
                          ? 'success'
                          : r.status === 'rejected'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {r.status}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                    {formatDateTime(r.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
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
                            className="px-2 py-1 text-[11px] border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-200"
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
                          className="api-pill-btn px-2.5 py-1 text-xs font-semibold text-rose-700 dark:text-rose-400 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-500 dark:text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {branchRefunds.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10">
                    <EmptyState
                      icon={<RotateCcw className="w-5 h-5" />}
                      title="No refund requests yet"
                      description="No return or refund requests have been recorded for the active branch."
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
          totalItems={branchRefunds.length}
          onPageChange={setPage}
        />
      </div>

      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 shrink-0">
                  <RotateCcw className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Submit Return &amp; Refund Request
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="p-1.5 rounded-xl text-slate-500 hover:text-[#172033] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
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
                  className="w-full pl-9 pr-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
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
                <div className="p-3 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 text-xs flex justify-between text-slate-700 dark:text-slate-200">
                  <span>
                    Sale:{' '}
                    <strong className="font-mono text-[#172033] dark:text-white">
                      {foundSale.transactionNumber}
                    </strong>
                  </span>
                  <span className="font-mono tabular-nums font-bold text-[#172033] dark:text-white">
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
                          <p className="font-semibold text-[#172033] dark:text-white">
                            {it.productName}
                          </p>
                          <p className="text-slate-600 dark:text-slate-300 font-mono tabular-nums">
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
                            className="w-16 px-2 py-1.5 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          />
                          <select
                            value={returnConditions[it.itemId] || 'restock'}
                            onChange={(e) =>
                              setReturnConditions((prev) => ({
                                ...prev,
                                [it.itemId]: e.target.value as 'restock' | 'damaged',
                              }))
                            }
                            className="px-2.5 py-1.5 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                      className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="">Default Branch Location</option>
                      {activeBranchLocations.map((loc) => (
                        <option key={loc.locationId} value={loc.locationId}>
                          {loc.code} — {loc.name}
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
                      className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                      className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowNew(false)}
                    className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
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
