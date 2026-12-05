import React, { useMemo, useState } from 'react';
import { Check, Plus, RotateCcw, Search, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney } from '../lib/money';
import {
  createRefundRequest,
  fetchSaleItems,
  processRefundDecision,
} from '../services/posService';
import type { RefundMethod, Sale, SaleItem } from '../types/pos';

export function RefundsPage() {
  const { userProfile, organization, activeBranchId, hasPermission } = useAuth();
  const { sales, refunds, cashSessions } = useData();
  const { notify } = useToast();

  const [showNew, setShowNew] = useState(false);
  const [txnSearch, setTxnSearch] = useState('');
  const [foundSale, setFoundSale] = useState<Sale | null>(null);
  const [saleItems, setSaleItems] = useState<SaleItem[]>([]);
  const [returnQuantities, setReturnQuantities] = useState<Record<string, number>>({});
  const [returnConditions, setReturnConditions] = useState<
    Record<string, 'restock' | 'damaged'>
  >({});
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('cash');
  const [submitting, setSubmitting] = useState(false);

  const sym = organization?.currencySymbol || 'GH₵';
  const canRequest = hasPermission('sales.refund');
  const canApprove = hasPermission('sales.approve');

  const branchRefunds = useMemo(
    () => refunds.filter((r) => r.branchId === activeBranchId),
    [refunds, activeBranchId]
  );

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

    setSubmitting(true);
    try {
      await createRefundRequest({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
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

  const handleDecision = async (refundId: string, decision: 'approve' | 'reject') => {
    if (!organization || !activeBranchId) return;
    try {
      await processRefundDecision({
        refundId,
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        decision,
        activeCashSessionId: openSession?.sessionId,
      });
      notify(
        'success',
        decision === 'approve' ? 'Refund Processed' : 'Refund Rejected',
        decision === 'approve' ? 'Inventory and cash totals updated atomically.' : undefined
      );
    } catch (err) {
      notify('error', 'Approval Failed', err instanceof Error ? err.message : 'Failed');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#0F172A] dark:text-white font-display">
            Returns &amp; Refunds Management
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            Process item returns with supervisor approval, restocking, and damaged-goods tracking
          </p>
        </div>
        {canRequest && (
          <button
            type="button"
            onClick={() => setShowNew(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 hubnet-icon-swing" />
            New Refund Request
          </button>
        )}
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
            <tbody className="divide-y divide-[#DAE4F2] dark:divide-slate-800">
              {branchRefunds.map((r) => (
                <tr key={r.refundId} className="hover:bg-[#E9EFF8]/70 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold text-[#0F172A] dark:text-white">
                    {r.refundNumber}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                    {r.transactionNumber || r.saleId}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 max-w-xs truncate">
                    {r.reason}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize text-slate-600 dark:text-slate-300">
                    {r.refundMethod.replace('_', ' ')}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums text-[#0F172A] dark:text-white">
                    {formatMoney(r.refundTotalMinor, sym)}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize">
                    <span
                      className={
                        r.status === 'processed'
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : r.status === 'rejected'
                            ? 'text-rose-700 dark:text-rose-400 font-semibold'
                            : 'text-amber-700 dark:text-amber-400 font-semibold'
                      }
                    >
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                    {formatDateTime(r.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {r.status === 'pending' && canApprove ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDecision(r.refundId, 'approve')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5 hubnet-icon-swing" />
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision(r.refundId, 'reject')}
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
                  <td colSpan={8} className="px-4 py-10 text-center text-xs text-slate-600 dark:text-slate-300">
                    No refund requests recorded for this branch.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B1B]/72 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#DAE4F2] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 shrink-0">
                  <RotateCcw className="w-4 h-4 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white font-display">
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
                <Search className="w-4 h-4 text-[#2546D0] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={txnSearch}
                  onChange={(e) => setTxnSearch(e.target.value)}
                  placeholder="Enter exact receipt number (e.g., TXN-20261121-XXXXXX)"
                  className="w-full pl-9 pr-3 py-2 text-xs font-mono border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2546D0]"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleFindSale()}
                className="px-4 py-2 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                Lookup Sale
              </button>
            </div>

            {foundSale && (
              <form onSubmit={(e) => void handleSubmitRefund(e)} className="space-y-4">
                <div className="p-3 rounded-xl bg-[#F8FAFE] dark:bg-[#0A1120] border border-[#DAE4F2] dark:border-slate-800 text-xs flex justify-between text-slate-700 dark:text-slate-200">
                  <span>
                    Sale:{' '}
                    <strong className="font-mono text-[#0F172A] dark:text-white">
                      {foundSale.transactionNumber}
                    </strong>
                  </span>
                  <span className="font-mono tabular-nums font-bold text-[#0F172A] dark:text-white">
                    Total: {formatMoney(foundSale.totalMinor, sym)}
                  </span>
                </div>

                <div className="border border-[#DAE4F2] dark:border-slate-800 rounded-xl divide-y divide-[#DAE4F2] dark:divide-slate-800 overflow-hidden">
                  {saleItems.map((it) => {
                    const remaining = it.quantity - (it.returnedQuantity || 0);
                    return (
                      <div
                        key={it.itemId}
                        className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs bg-white dark:bg-[#111C34]"
                      >
                        <div>
                          <p className="font-semibold text-[#0F172A] dark:text-white">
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
                            className="w-16 px-2 py-1.5 font-mono border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                          />
                          <select
                            value={returnConditions[it.itemId] || 'restock'}
                            onChange={(e) =>
                              setReturnConditions((prev) => ({
                                ...prev,
                                [it.itemId]: e.target.value as 'restock' | 'damaged',
                              }))
                            }
                            className="px-2.5 py-1.5 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                          >
                            <option value="restock">Restock (Good)</option>
                            <option value="damaged">Damaged (Do Not Restock)</option>
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Refund Method
                    </label>
                    <select
                      value={refundMethod}
                      onChange={(e) => setRefundMethod(e.target.value as RefundMethod)}
                      className="w-full px-3 py-2 text-xs border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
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
                      className="w-full px-3 py-2 text-xs border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2546D0]"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-[#DAE4F2] dark:border-slate-800">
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
                    className="px-4 py-2 text-xs font-semibold bg-[#2546D0] hover:bg-[#1C36AD] text-white rounded-xl shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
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
