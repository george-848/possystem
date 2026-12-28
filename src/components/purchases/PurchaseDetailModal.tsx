import React, { memo, useEffect } from 'react';
import { CalendarClock, Printer, RotateCcw } from 'lucide-react';
import { StatusBadge } from '../ui/EnterprisePrimitives';
import { roundStockQty } from '../../lib/inventoryEngineMath';
import { formatMoney } from '../../lib/money';
import type { Purchase, PurchaseItem } from '../../types/pos';

export interface PurchaseDetailModalProps {
  detailPo: Purchase | null;
  detailItems: PurchaseItem[];
  loadingItems: boolean;
  currency: string;
  branchMap: Map<string, string>;
  canCreate: boolean;
  canApprove: boolean;
  submitting: boolean;
  statusTone: (
    status: Purchase['status']
  ) => 'blue' | 'danger' | 'info' | 'neutral' | 'success' | 'teal' | 'warning';
  onOpenReturn: (po: Purchase, item: PurchaseItem) => void;
  onPrintPo: () => void;
  onOpenReceive: (po: Purchase) => void;
  onClose: () => void;
}

export const PurchaseDetailModal = memo(function PurchaseDetailModal({
  detailPo,
  detailItems,
  loadingItems,
  currency,
  branchMap,
  canCreate,
  canApprove,
  submitting,
  statusTone,
  onOpenReturn,
  onPrintPo,
  onOpenReceive,
  onClose,
}: PurchaseDetailModalProps) {
  useEffect(() => {
    if (!detailPo) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [detailPo, submitting, onClose]);

  if (!detailPo) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-3xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
        <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
          <div>
            <h3 className="text-base font-bold text-[#0F172A] dark:text-white font-mono">
              {detailPo.purchaseNumber}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              {detailPo.supplierName} · {branchMap.get(detailPo.branchId) || detailPo.branchId}
            </p>
          </div>
          <StatusBadge tone={statusTone(detailPo.status)}>
            {detailPo.status.replace('_', ' ')}
          </StatusBadge>
        </div>

        {loadingItems ? (
          <p className="py-8 text-center text-sm text-slate-600 dark:text-slate-300">Loading order items...</p>
        ) : (
          <table className="w-full text-left border-collapse mb-4">
            <thead>
              <tr className="border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <th className="py-2">Product</th>
                <th className="py-2 text-right">Qty / Unit</th>
                <th className="py-2 text-right">Received</th>
                <th className="py-2 text-right">Unit Cost</th>
                <th className="py-2 text-right">Line Total</th>
                {(detailPo.status === 'received' || detailPo.status === 'partially_received') &&
                  canCreate && <th className="py-2 text-right">Return</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-sm">
              {detailItems.map((it) => {
                const factor = it.conversionFactor && it.conversionFactor > 0 ? it.conversionFactor : 1;
                const baseTotal = it.baseQuantity ?? roundStockQty(it.quantity * factor);
                const recQty = roundStockQty(Number(it.receivedQuantity || 0));
                return (
                  <tr key={it.itemId}>
                    <td className="py-2 font-medium text-[#0F172A] dark:text-white">{it.productName}</td>
                    <td className="py-2 text-right tabular-nums text-slate-700 dark:text-slate-200">
                      {it.quantity} {it.unitCode || ''}
                      {factor !== 1 && (
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                          ({baseTotal} base)
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right tabular-nums text-xs text-slate-700 dark:text-slate-200">
                      {recQty} / {it.quantity} {it.unitCode || ''}
                    </td>
                    <td className="py-2 text-right tabular-nums text-slate-700 dark:text-slate-200">
                      {formatMoney(it.unitCostMinor, currency)}
                    </td>
                    <td className="py-2 text-right tabular-nums font-semibold text-[#0F172A] dark:text-white">
                      {formatMoney(it.lineTotalMinor, currency)}
                    </td>
                    {(detailPo.status === 'received' || detailPo.status === 'partially_received') &&
                      canCreate && (
                        <td className="py-2 text-right">
                          {recQty > 0 ? (
                            <button
                              type="button"
                              onClick={() => onOpenReturn(detailPo, it)}
                              className="rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 cursor-pointer"
                              title="Return items to supplier"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Return
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                      )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3 flex flex-wrap items-center justify-between gap-2 text-sm mb-5">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
            <span>
              Paid:{' '}
              <strong className="tabular-nums text-[#0F172A] dark:text-white">
                {formatMoney(detailPo.paidMinor, currency)}
              </strong>
            </span>
            {detailPo.dueDate && (
              <span className="inline-flex items-center gap-1 text-xs font-mono">
                <CalendarClock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                Due: {detailPo.dueDate}
              </span>
            )}
          </div>
          <span className="font-bold text-[#0F172A] dark:text-white tabular-nums">
            Total: {formatMoney(detailPo.totalMinor, currency)}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={loadingItems}
            onClick={onPrintPo}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 disabled:opacity-50 cursor-pointer"
          >
            <Printer className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            Print PO
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Close
          </button>
          {(detailPo.status === 'approved' || detailPo.status === 'partially_received') &&
            canApprove && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => onOpenReceive(detailPo)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
              >
                {detailPo.status === 'partially_received'
                  ? 'Receive Remaining Backorder'
                  : 'Receive Goods Into Stock'}
              </button>
            )}
        </div>
      </div>
    </div>
  );
});
