import React, { memo, useEffect } from 'react';
import { convertToBaseQty, normalizeProduct } from '../../lib/inventoryEngineMath';
import type { Product, Purchase, PurchaseItem } from '../../types/pos';

export interface PurchaseReturnModalProps {
  returnTarget: { po: Purchase; item: PurchaseItem } | null;
  productById: Map<string, Product>;
  returnUnitCode: string;
  setReturnUnitCode: (val: string) => void;
  returnQtyStr: string;
  setReturnQtyStr: (val: string) => void;
  returnReason: string;
  setReturnReason: (val: string) => void;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const PurchaseReturnModal = memo(function PurchaseReturnModal({
  returnTarget,
  productById,
  returnUnitCode,
  setReturnUnitCode,
  returnQtyStr,
  setReturnQtyStr,
  returnReason,
  setReturnReason,
  submitting,
  onClose,
  onSubmit,
}: PurchaseReturnModalProps) {
  useEffect(() => {
    if (!returnTarget) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [returnTarget, submitting, onClose]);

  if (!returnTarget) return null;

  const prod = productById.get(returnTarget.item.productId);
  const norm = prod ? normalizeProduct(prod) : null;
  const unitList = norm?.units || [];
  const matched = unitList.find((u) => u.unitCode === returnUnitCode);
  const factor = matched?.conversionFactor || returnTarget.item.conversionFactor || 1;
  const qtyNum = Number(returnQtyStr);
  const baseDeduct =
    Number.isFinite(qtyNum) && qtyNum > 0 ? convertToBaseQty(qtyNum, factor, true) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
        <h3 className="text-base font-bold text-[#0F172A] dark:text-white mb-1">
          Return Stock to Supplier
        </h3>
        <p className="text-xs text-slate-600 dark:text-slate-300 mb-4">
          {returnTarget.po.purchaseNumber} · <strong>{returnTarget.item.productName}</strong>
        </p>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Return Unit
              </label>
              <select
                value={returnUnitCode}
                onChange={(e) => setReturnUnitCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                {unitList.length === 0 ? (
                  <option value={returnTarget.item.unitCode || 'PCS'}>
                    {returnTarget.item.unitCode || 'PCS'}
                  </option>
                ) : (
                  unitList.map((u) => (
                    <option key={u.unitCode} value={u.unitCode}>
                      {u.unitCode} (×{u.conversionFactor})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Return Quantity *
              </label>
              <input
                type="number"
                autoFocus
                step="0.01"
                min="0.01"
                required
                value={returnQtyStr}
                onChange={(e) => setReturnQtyStr(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>
          {baseDeduct !== null && (
            <p className="text-[11px] font-mono text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl px-3 py-2">
              Deducts {baseDeduct} {norm?.baseUnit || 'base units'} from branch stock.
            </p>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Reason *
            </label>
            <input
              type="text"
              required
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="Damaged on arrival, wrong batch, expired..."
              className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              {submitting ? 'Posting...' : 'Confirm Return'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
});
