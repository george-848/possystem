import React, { useEffect } from 'react';
import { CalendarClock, X } from 'lucide-react';
import type { InventoryLocation, Product } from '../../types/pos';

export interface LogBatchProductOption {
  product: Product;
  costMinor: number;
}

export interface LogBatchModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  savingBatch: boolean;
  currencySymbol: string;
  allBranchStockRows: LogBatchProductOption[];
  activeBranchLocations: InventoryLocation[];
  batchProductId: string;
  setBatchProductId: (value: string) => void;
  batchNumber: string;
  setBatchNumber: (value: string) => void;
  batchSupplierName: string;
  setBatchSupplierName: (value: string) => void;
  batchMfgDate: string;
  setBatchMfgDate: (value: string) => void;
  batchExpiryDate: string;
  setBatchExpiryDate: (value: string) => void;
  batchQty: string;
  setBatchQty: (value: string) => void;
  batchCostStr: string;
  setBatchCostStr: (value: string) => void;
  batchAlsoReceive: boolean;
  setBatchAlsoReceive: (value: boolean) => void;
  batchLocationId: string;
  setBatchLocationId: (value: string) => void;
  batchNotes: string;
  setBatchNotes: (value: string) => void;
}

export function LogBatchModal({
  open,
  onClose,
  onSubmit,
  savingBatch,
  currencySymbol: sym,
  allBranchStockRows,
  activeBranchLocations,
  batchProductId,
  setBatchProductId,
  batchNumber,
  setBatchNumber,
  batchSupplierName,
  setBatchSupplierName,
  batchMfgDate,
  setBatchMfgDate,
  batchExpiryDate,
  setBatchExpiryDate,
  batchQty,
  setBatchQty,
  batchCostStr,
  setBatchCostStr,
  batchAlsoReceive,
  setBatchAlsoReceive,
  batchLocationId,
  setBatchLocationId,
  batchNotes,
  setBatchNotes,
}: LogBatchModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingBatch) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose, savingBatch]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/60 p-4"
      onClick={() => !savingBatch && onClose()}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-3.5 shadow-2xl max-h-[90vh] overflow-y-auto my-auto"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 text-amber-600 dark:text-amber-400">
              <CalendarClock className="w-4 h-4" />
            </span>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Log Product Batch &amp; Expiry
            </h3>
          </div>
          <button
            type="button"
            disabled={savingBatch}
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Product *
          </label>
          <select
            value={batchProductId}
            onChange={(e) => {
              const id = e.target.value;
              setBatchProductId(id);
              const row = allBranchStockRows.find((r) => r.product.productId === id);
              if (row) setBatchCostStr((row.costMinor / 100).toFixed(2));
            }}
            className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
          >
            {allBranchStockRows.map((row) => (
              <option key={row.product.productId} value={row.product.productId}>
                {row.product.name} ({row.product.sku})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Batch / Lot Number *
            </label>
            <input
              type="text"
              required
              autoFocus
              value={batchNumber}
              onChange={(e) => setBatchNumber(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Supplier
            </label>
            <input
              type="text"
              value={batchSupplierName}
              onChange={(e) => setBatchSupplierName(e.target.value)}
              placeholder="Optional"
              className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Manufacture Date
            </label>
            <input
              type="date"
              value={batchMfgDate}
              onChange={(e) => setBatchMfgDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Expiry Date *
            </label>
            <input
              type="date"
              required
              value={batchExpiryDate}
              onChange={(e) => setBatchExpiryDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Quantity *
            </label>
            <input
              type="number"
              min={1}
              required
              value={batchQty}
              onChange={(e) => setBatchQty(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Unit Cost ({sym}) *
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              required
              value={batchCostStr}
              onChange={(e) => setBatchCostStr(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={batchAlsoReceive}
            onChange={(e) => setBatchAlsoReceive(e.target.checked)}
            className="rounded border-slate-300 dark:border-slate-600 accent-emerald-600"
          />
          Also add batch quantity into active branch sellable stock
        </label>

        {batchAlsoReceive && activeBranchLocations.length > 0 && (
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Receiving Warehouse / Location
            </label>
            <select
              value={batchLocationId}
              onChange={(e) => setBatchLocationId(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            >
              {activeBranchLocations.map((loc) => (
                <option key={loc.locationId} value={loc.locationId}>
                  {loc.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Notes
          </label>
          <input
            type="text"
            value={batchNotes}
            onChange={(e) => setBatchNotes(e.target.value)}
            placeholder="Storage condition or delivery note"
            className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={savingBatch}
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#1E293B] dark:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={savingBatch}
            className="px-5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl shadow-xs transition-colors disabled:opacity-50"
          >
            {savingBatch ? 'Saving Batch...' : 'Save Batch'}
          </button>
        </div>
      </form>
    </div>
  );
}
