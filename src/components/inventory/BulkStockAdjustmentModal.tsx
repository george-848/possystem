import React, { useEffect } from 'react';
import { AlertCircle, Layers, Plus, Trash2, X } from 'lucide-react';
import type { InventoryLocation, Product, StockMovementType } from '../../types/pos';

export interface BulkAdjustRowState {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  currentQty: number;
  costPriceMinor: number;
  sellingPriceMinor: number;
  movementType: StockMovementType;
  qtyInput: string;
  reorderInput: string;
  storageLocation: string;
}

export interface BulkCandidateOption {
  product: Product;
  qty: number;
}

export interface BulkStockAdjustmentModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  bulkSaving: boolean;
  branchName?: string;
  activeBranchLocations: InventoryLocation[];
  bulkLocationId: string;
  setBulkLocationId: (value: string) => void;
  getScopedLocationQty: (productId: string, locationId: string) => number;
  bulkRows: BulkAdjustRowState[];
  setBulkRows: React.Dispatch<React.SetStateAction<BulkAdjustRowState[]>>;
  lowCount: number;
  filteredCount: number;
  onLoadSubset: (subset: 'low' | 'filtered') => void;
  bulkGlobalMode: StockMovementType;
  setBulkGlobalMode: (mode: StockMovementType) => void;
  onApplyModeToAll: () => void;
  bulkSearch: string;
  setBulkSearch: (value: string) => void;
  availableBulkCandidates: BulkCandidateOption[];
  bulkAddProductId: string;
  setBulkAddProductId: (value: string) => void;
  onAddSingleProduct: () => void;
  bulkReason: string;
  setBulkReason: (value: string) => void;
  negativeViolationsCount: number;
  computeBulkNextQty: (row: BulkAdjustRowState) => number;
  allowNegativeStock: boolean;
  activeBulkProductId: string | null;
  setActiveBulkProductId: (value: string | null) => void;
}

export function BulkStockAdjustmentModal({
  open,
  onClose,
  onSubmit,
  bulkSaving,
  branchName,
  activeBranchLocations,
  bulkLocationId,
  setBulkLocationId,
  getScopedLocationQty,
  bulkRows,
  setBulkRows,
  lowCount,
  filteredCount,
  onLoadSubset,
  bulkGlobalMode,
  setBulkGlobalMode,
  onApplyModeToAll,
  bulkSearch,
  setBulkSearch,
  availableBulkCandidates,
  bulkAddProductId,
  setBulkAddProductId,
  onAddSingleProduct,
  bulkReason,
  setBulkReason,
  negativeViolationsCount,
  computeBulkNextQty,
  allowNegativeStock,
  activeBulkProductId,
  setActiveBulkProductId,
}: BulkStockAdjustmentModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !bulkSaving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, bulkSaving, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/60 p-4"
      onClick={() => !bulkSaving && onClose()}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-5xl w-full max-h-[92vh] my-auto flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 flex items-center justify-between px-5 py-3.5 border-b border-[#E2E8F0] dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 text-[#2563EB] dark:text-blue-400 shrink-0">
              <Layers className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white truncate">
                Bulk Stock Adjustment — {branchName}
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                Adjust stock levels and reorder thresholds across multiple products in a single
                audit batch
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={bulkSaving}
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-[#0F172A] dark:hover:text-white rounded-xl hover:bg-[#F8FAFC] dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Toolbar & Audit Reason */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] dark:border-slate-800 bg-white/80 dark:bg-[#0D162B]/80 space-y-3">
          {activeBranchLocations.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Target Location:
              </span>
              <select
                value={bulkLocationId}
                onChange={(e) => {
                  const nextLocId = e.target.value;
                  setBulkLocationId(nextLocId);
                  setBulkRows((prev) =>
                    prev.map((row) => {
                      const scopedQty = getScopedLocationQty(row.productId, nextLocId);
                      return {
                        ...row,
                        currentQty: scopedQty,
                        qtyInput:
                          row.movementType === 'stock_count' ? String(scopedQty) : row.qtyInput,
                      };
                    })
                  );
                }}
                className="px-2.5 py-1.5 text-xs font-semibold border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                {activeBranchLocations.map((loc) => (
                  <option key={loc.locationId} value={loc.locationId}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
            <div className="lg:col-span-5 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onLoadSubset('low')}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 transition-colors"
              >
                Add Low-Stock ({lowCount})
              </button>
              <button
                type="button"
                onClick={() => onLoadSubset('filtered')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
              >
                Add Filtered ({filteredCount})
              </button>
              <button
                type="button"
                onClick={() => setBulkRows([])}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Clear List
              </button>
            </div>

            <div className="lg:col-span-7 flex flex-wrap items-center gap-2 lg:justify-end">
              <select
                value={bulkGlobalMode}
                onChange={(e) => setBulkGlobalMode(e.target.value as StockMovementType)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
              >
                <option value="adjustment_add">Add Stock (+)</option>
                <option value="adjustment_reduce">Reduce Stock (-)</option>
                <option value="stock_count">Physical Count (=)</option>
                <option value="damaged">Damaged (-)</option>
                <option value="expired">Expired (-)</option>
              </select>
              <button
                type="button"
                onClick={onApplyModeToAll}
                disabled={bulkRows.length === 0}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
              >
                Apply Mode to All
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
            <div className="lg:col-span-7 flex flex-wrap sm:flex-nowrap items-center gap-2">
              <input
                type="text"
                autoFocus
                value={bulkSearch}
                onChange={(e) => setBulkSearch(e.target.value)}
                placeholder="Filter products to add..."
                className="w-full sm:w-44 px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
              <select
                value={
                  availableBulkCandidates.some((c) => c.product.productId === bulkAddProductId)
                    ? bulkAddProductId
                    : availableBulkCandidates[0]?.product.productId || ''
                }
                onChange={(e) => setBulkAddProductId(e.target.value)}
                disabled={availableBulkCandidates.length === 0}
                className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 disabled:opacity-50"
              >
                {availableBulkCandidates.length === 0 ? (
                  <option value="">All matching branch products added</option>
                ) : (
                  availableBulkCandidates.map((row) => (
                    <option key={row.product.productId} value={row.product.productId}>
                      {row.product.name} ({row.product.sku}) · Qty {row.qty}
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                onClick={onAddSingleProduct}
                disabled={availableBulkCandidates.length === 0}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Item
              </button>
            </div>

            <div className="lg:col-span-5">
              <input
                type="text"
                required
                value={bulkReason}
                onChange={(e) => setBulkReason(e.target.value)}
                placeholder="Shared reason / audit reference * (e.g., Monthly stock count)"
                className="w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
            </div>
          </div>

          {negativeViolationsCount > 0 && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>
                {negativeViolationsCount} item(s) would drop below 0. Negative inventory is
                disabled for this organization.
              </span>
            </div>
          )}
        </div>

        {/* Editable Table */}
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-10">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium">Product &amp; SKU</th>
                <th className="text-right px-3 py-2.5 font-medium">Current</th>
                <th className="text-left px-3 py-2.5 font-medium">Adjustment Mode</th>
                <th className="text-right px-3 py-2.5 font-medium">Qty / Count</th>
                <th className="text-right px-3 py-2.5 font-medium">Reorder Level</th>
                <th className="text-left px-3 py-2.5 font-medium">Zone / Bin</th>
                <th className="text-right px-3 py-2.5 font-medium">Resulting Qty</th>
                <th className="text-right px-4 py-2.5 font-medium">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {bulkRows.map((row) => {
                const nextQty = computeBulkNextQty(row);
                const isInvalidNeg = !allowNegativeStock && nextQty < 0;
                const delta = nextQty - row.currentQty;
                const isRowSelected = activeBulkProductId === row.productId;
                const isRowActive = isRowSelected || isInvalidNeg;

                return (
                  <tr
                    key={row.productId}
                    data-active={isRowActive ? 'true' : undefined}
                    data-active-tone={isInvalidNeg ? 'danger' : undefined}
                    aria-selected={isRowSelected}
                    onClick={() => setActiveBulkProductId(row.productId)}
                    onFocusCapture={() => setActiveBulkProductId(row.productId)}
                    className="cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {row.productName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {row.sku}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      {row.currentQty} {row.unit}
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        value={row.movementType}
                        onChange={(e) => {
                          const nextType = e.target.value as StockMovementType;
                          setBulkRows((prev) =>
                            prev.map((r) =>
                              r.productId === row.productId
                                ? {
                                    ...r,
                                    movementType: nextType,
                                    qtyInput:
                                      nextType === 'stock_count'
                                        ? String(r.currentQty)
                                        : r.qtyInput,
                                  }
                                : r
                            )
                          );
                        }}
                        className="px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      >
                        <option value="adjustment_add">Add (+)</option>
                        <option value="adjustment_reduce">Reduce (-)</option>
                        <option value="stock_count">Exact Count (=)</option>
                        <option value="damaged">Damaged (-)</option>
                        <option value="expired">Expired (-)</option>
                      </select>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <input
                        type="number"
                        min={0}
                        required
                        value={row.qtyInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBulkRows((prev) =>
                            prev.map((r) =>
                              r.productId === row.productId ? { ...r, qtyInput: val } : r
                            )
                          );
                        }}
                        className="w-24 px-2 py-1 text-right tabular-nums border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <input
                        type="number"
                        min={0}
                        required
                        value={row.reorderInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBulkRows((prev) =>
                            prev.map((r) =>
                              r.productId === row.productId ? { ...r, reorderInput: val } : r
                            )
                          );
                        }}
                        className="w-20 px-2 py-1 text-right tabular-nums border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="text"
                        list="branch-storage-zones-adjust"
                        maxLength={80}
                        value={row.storageLocation}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBulkRows((prev) =>
                            prev.map((r) =>
                              r.productId === row.productId
                                ? { ...r, storageLocation: val }
                                : r
                            )
                          );
                        }}
                        placeholder="Bin / Zone"
                        className="w-32 px-2 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                      />
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right tabular-nums font-semibold ${
                        isInvalidNeg
                          ? 'text-rose-700 dark:text-rose-400'
                          : delta > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : delta < 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {row.currentQty} → {nextQty}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setBulkRows((prev) =>
                            prev.filter((r) => r.productId !== row.productId)
                          )
                        }
                        className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50"
                        title="Remove product from bulk batch"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {bulkRows.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    No products queued. Use the quick-load buttons or add products above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-100 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {bulkRows.length} item(s) queued for bulk adjustment
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={bulkSaving}
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#1E293B] dark:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={bulkSaving || bulkRows.length === 0 || negativeViolationsCount > 0}
              className="px-5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl shadow-xs transition-colors disabled:opacity-50"
            >
              {bulkSaving
                ? 'Applying Bulk Adjustment...'
                : `Apply Adjustment (${bulkRows.length})`}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
