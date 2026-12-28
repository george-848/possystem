import React, { useEffect } from 'react';
import { ClipboardCheck, Eye, EyeOff, MapPin, Printer, Search, X } from 'lucide-react';
import { ITEM_CLASSIFICATION_LABELS, type NormalizedProduct } from '../../lib/inventoryEngineMath';
import type { InventoryLocation, Product } from '../../types/pos';

export interface FullCountRow {
  product: Product;
  norm: NormalizedProduct;
  qty: number;
  isLow: boolean;
  isOut: boolean;
  inventory?: { storageLocation?: string };
}

export interface FullCountPickerModalProps {
  open: boolean;
  onClose: () => void;
  activeBranchName?: string;
  activeBranchLocations: InventoryLocation[];
  trackedCount: number;
  filteredRows: FullCountRow[];
  stocktakeLocationId: string;
  setStocktakeLocationId: (value: string) => void;
  stocktakeBlindMode: boolean;
  setStocktakeBlindMode: React.Dispatch<React.SetStateAction<boolean>>;
  fullCountQuery: string;
  setFullCountQuery: (value: string) => void;
  fullCountFilter: 'all' | 'low' | 'out';
  setFullCountFilter: (value: 'all' | 'low' | 'out') => void;
  fullCountSelectedIds: Set<string>;
  setFullCountSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  getScopedLocationQty: (productId: string, locationId: string) => number;
  onPrintSelection: () => void;
  onStartFullBranchCount: () => void;
}

export function FullCountPickerModal({
  open,
  onClose,
  activeBranchName,
  activeBranchLocations,
  trackedCount,
  filteredRows,
  stocktakeLocationId,
  setStocktakeLocationId,
  stocktakeBlindMode,
  setStocktakeBlindMode,
  fullCountQuery,
  setFullCountQuery,
  fullCountFilter,
  setFullCountFilter,
  fullCountSelectedIds,
  setFullCountSelectedIds,
  getScopedLocationQty,
  onPrintSelection,
  onStartFullBranchCount,
}: FullCountPickerModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/60 p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-3xl w-full max-h-[88vh] my-auto flex flex-col shadow-2xl overflow-hidden"
      >
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 flex items-center justify-between px-5 py-3.5 border-b border-[#E2E8F0] dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 text-[#2563EB] dark:text-blue-400">
              <ClipboardCheck className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Full Branch Count — Select Tracked Products
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Only inventory-tracked items ({trackedCount}) are listed. Services and untracked
                items are excluded.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {activeBranchLocations.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#2563EB]" /> Count Location:
                </span>
                <select
                  value={stocktakeLocationId}
                  onChange={(e) => setStocktakeLocationId(e.target.value)}
                  className="px-2.5 py-1 text-xs font-semibold border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Branch Consolidated</option>
                  {activeBranchLocations.map((loc) => (
                    <option key={loc.locationId} value={loc.locationId}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-[#2563EB]" />{' '}
                {activeBranchName || 'Active Branch'}
              </span>
            )}
            <button
              type="button"
              onClick={() => setStocktakeBlindMode((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                stocktakeBlindMode
                  ? 'bg-indigo-600 border-indigo-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {stocktakeBlindMode ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
              {stocktakeBlindMode ? 'Blind Sheet ON' : 'Show Expected Qty'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                autoFocus
                value={fullCountQuery}
                onChange={(e) => setFullCountQuery(e.target.value)}
                placeholder="Filter tracked products by name, SKU, barcode, or zone..."
                className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
              />
            </div>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'all', label: `All Tracked (${trackedCount})` },
                  { id: 'low', label: 'Low Stock' },
                  { id: 'out', label: 'Out of Stock' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFullCountFilter(f.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
 fullCountFilter === f.id
 ? 'bg-[#2563EB] text-white'
 : 'bg-[#F8FAFC] dark:bg-slate-800 text-slate-600 dark:text-slate-300'
 }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="tabular-nums text-slate-600 dark:text-slate-300">
              Selected: <strong>{fullCountSelectedIds.size}</strong> of {trackedCount} tracked
              SKU(s)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setFullCountSelectedIds((prev) => {
                    const next = new Set(prev);
                    for (const r of filteredRows) {
                      next.add(r.product.productId);
                    }
                    return next;
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 text-[#2563EB] dark:text-blue-400 font-semibold hover:bg-blue-50 dark:hover:bg-slate-700"
              >
                Select Visible ({filteredRows.length})
              </button>
              <button
                type="button"
                onClick={() =>
                  setFullCountSelectedIds((prev) => {
                    const next = new Set(prev);
                    for (const r of filteredRows) {
                      next.delete(r.product.productId);
                    }
                    return next;
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Uncheck Visible
              </button>
              <button
                type="button"
                onClick={() => setFullCountSelectedIds(new Set())}
                className="px-2.5 py-1 rounded-lg text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                Clear All
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto divide-y divide-slate-100 dark:divide-slate-800">
          {filteredRows.map((row) => {
            const checked = fullCountSelectedIds.has(row.product.productId);
            return (
              <label
                key={row.product.productId}
                className={`flex items-center justify-between gap-3 px-5 py-2.5 cursor-pointer transition-colors ${
                  checked
                    ? 'bg-blue-50/50 dark:bg-blue-950/20 hover:bg-blue-50 dark:hover:bg-blue-950/30'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setFullCountSelectedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(row.product.productId)) {
                          next.delete(row.product.productId);
                        } else {
                          next.add(row.product.productId);
                        }
                        return next;
                      })
                    }
                    className="w-4 h-4 rounded border-slate-400 dark:border-slate-600 accent-[#2563EB] shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">
                      {row.product.name}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {row.product.sku}
                      {row.product.barcode ? ` · ${row.product.barcode}` : ''}
                      {row.inventory?.storageLocation
                        ? ` · ${row.inventory.storageLocation}`
                        : ''}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  {!stocktakeBlindMode && (
                    <p className="text-xs font-semibold tabular-nums text-[#0F172A] dark:text-slate-200">
                      {stocktakeLocationId
                        ? getScopedLocationQty(row.product.productId, stocktakeLocationId)
                        : row.qty}{' '}
                      {row.norm.baseUnit}
                    </p>
                  )}
                  {row.isOut ? (
                    <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                      Out of stock
                    </span>
                  ) : row.isLow ? (
                    <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                      Low stock
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-400">
                      {ITEM_CLASSIFICATION_LABELS[row.norm.itemType]}
                    </span>
                  )}
                </div>
              </label>
            );
          })}
          {filteredRows.length === 0 && (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No tracked products match your current search or filter.
            </div>
          )}
        </div>

        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Max 300 tracked items per session sheet
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#1E293B] dark:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={fullCountSelectedIds.size === 0 && filteredRows.length === 0}
              onClick={onPrintSelection}
              className="rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-white disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              Print Count Sheet (
              {fullCountSelectedIds.size > 0 ? fullCountSelectedIds.size : filteredRows.length})
            </button>
            <button
              type="button"
              disabled={fullCountSelectedIds.size === 0}
              onClick={onStartFullBranchCount}
              className="px-5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl shadow-xs transition-colors disabled:opacity-50"
            >
              Start Count Sheet ({Math.min(300, fullCountSelectedIds.size)})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
