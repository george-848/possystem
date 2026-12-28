import React, { memo, useEffect } from 'react';
import { PackageCheck, X } from 'lucide-react';
import type { InventoryLocation, Purchase } from '../../types/pos';
import type { ProductLocationAssignmentCheck } from '../../lib/multiLocationInventory';

export interface PurchaseReceiveLineDraft {
  itemId: string;
  productId: string;
  productName: string;
  unitCode: string;
  ordered: number;
  alreadyReceived: number;
  remaining: number;
  receiveNowStr: string;
  allowDecimal: boolean;
}

export interface PurchaseReceiveModalProps {
  receiveModalPo: Purchase | null;
  loadingReceiveItems: boolean;
  receiveLines: PurchaseReceiveLineDraft[];
  setReceiveLines: React.Dispatch<React.SetStateAction<PurchaseReceiveLineDraft[]>>;
  receiveLocationId: string;
  setReceiveLocationId: (id: string) => void;
  inventoryLocations: InventoryLocation[];
  currency: string;
  landedCostStr: string;
  setLandedCostStr: (val: string) => void;
  submitting: boolean;
  checkProductForLocation: (params: {
    branchId: string;
    locationId: string;
    productId: string;
    productName: string;
  }) => ProductLocationAssignmentCheck;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const PurchaseReceiveModal = memo(function PurchaseReceiveModal({
  receiveModalPo,
  loadingReceiveItems,
  receiveLines,
  setReceiveLines,
  receiveLocationId,
  setReceiveLocationId,
  inventoryLocations,
  currency,
  landedCostStr,
  setLandedCostStr,
  submitting,
  checkProductForLocation,
  onClose,
  onSubmit,
}: PurchaseReceiveModalProps) {
  useEffect(() => {
    if (!receiveModalPo) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [receiveModalPo, submitting, onClose]);

  if (!receiveModalPo) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={onSubmit}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-3xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto space-y-4"
      >
        <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Receive Purchase Order Items
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              {receiveModalPo.purchaseNumber} · {receiveModalPo.supplierName} · Enter partial or full quantities received now.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 cursor-pointer"
            aria-label="Close receiving modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loadingReceiveItems ? (
          <p className="py-8 text-center text-sm text-slate-600 dark:text-slate-300">
            Loading purchase order lines...
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-300">
                Unreceived items stay on <strong className="text-[#0F172A] dark:text-white">Backorder (Partially Received)</strong> until delivered.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setReceiveLines((prev) =>
                      prev.map((r) => ({ ...r, receiveNowStr: String(r.remaining) }))
                    )
                  }
                  className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Fill All Remaining
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setReceiveLines((prev) => prev.map((r) => ({ ...r, receiveNowStr: '0' })))
                  }
                  className="text-xs font-semibold text-slate-500 hover:underline cursor-pointer"
                >
                  Zero All
                </button>
              </div>
            </div>

            <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3 text-right">Ordered</th>
                    <th className="py-2.5 px-3 text-right">Already Received</th>
                    <th className="py-2.5 px-3 text-right">Remaining</th>
                    <th className="py-2.5 px-3 text-right">Receive Now</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {receiveLines.map((row, idx) => {
                    const qtyNow = Math.max(0, Number.parseFloat(row.receiveNowStr) || 0);
                    const recLocCheck =
                      receiveLocationId && qtyNow > 0
                        ? checkProductForLocation({
                            branchId: receiveModalPo.branchId,
                            locationId: receiveLocationId,
                            productId: row.productId,
                            productName: row.productName,
                          })
                        : null;
                    return (
                      <tr key={row.itemId}>
                        <td className="py-2.5 px-3 font-medium text-[#0F172A] dark:text-white">
                          {row.productName}
                          <span className="block text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            Unit: {row.unitCode}
                          </span>
                          {recLocCheck && !recLocCheck.allowed && (
                            <span className="block mt-1 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                              {recLocCheck.message}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">
                          {row.ordered}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-emerald-700 dark:text-emerald-400">
                          {row.alreadyReceived}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-amber-700 dark:text-amber-300">
                          {row.remaining}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <input
                            type="number"
                            autoFocus={idx === 0}
                            min="0"
                            max={row.remaining}
                            step={row.allowDecimal ? '0.01' : '1'}
                            disabled={row.remaining <= 0}
                            value={row.receiveNowStr}
                            onChange={(e) => {
                              const val = e.target.value;
                              setReceiveLines((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, receiveNowStr: val } : item
                                )
                              );
                            }}
                            className="w-24 px-2.5 py-1.5 text-right text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 disabled:opacity-50 focus:outline-none focus:border-[#2563EB]"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Receiving Warehouse / Location *
                </label>
                <select
                  value={receiveLocationId}
                  onChange={(e) => setReceiveLocationId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  {inventoryLocations.filter(
                    (l) => l.branchId === receiveModalPo.branchId && l.status === 'active'
                  ).length === 0 ? (
                    <option value="">Default Branch Location</option>
                  ) : (
                    inventoryLocations
                      .filter(
                        (l) => l.branchId === receiveModalPo.branchId && l.status === 'active'
                      )
                      .map((loc) => (
                        <option key={loc.locationId} value={loc.locationId}>
                          {loc.name}
                          {loc.isDefault ? ' (Default)' : ''}
                        </option>
                      ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Freight / Landed Cost for This Receipt ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={landedCostStr}
                  onChange={(e) => setLandedCostStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
          </>
        )}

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
            disabled={submitting || loadingReceiveItems}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
          >
            {submitting ? 'Posting Receipt...' : 'Post Receipt Into Stock'}
          </button>
        </div>
      </form>
    </div>
  );
});
