import React, { useEffect } from 'react';
import {
  Camera,
  ClipboardCheck,
  Download,
  Eye,
  EyeOff,
  MapPin,
  Minus,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { roundStockQty } from '../../lib/inventoryEngineMath';
import { formatMoney } from '../../lib/money';
import type { InventoryLocation, Product, StocktakeItem, StocktakeSession } from '../../types/pos';

export interface StocktakeLookupRow {
  product: Product;
}

export interface StocktakeModalStats {
  totalItems: number;
  varianceCount: number;
  shortageCount: number;
  overageCount: number;
  matchedCount: number;
  shortageUnits: number;
  shortageMinor: number;
  overageUnits: number;
  overageMinor: number;
  netUnits: number;
  netMinor: number;
}

export interface StocktakeModalProps {
  open: boolean;
  onClose: () => void;
  editingStocktake: StocktakeSession | null;
  canPerformStocktake: boolean;
  canExport: boolean;
  savingStocktake: boolean;
  activeBranchName?: string;
  currencySymbol: string;
  stocktakeBlindMode: boolean;
  setStocktakeBlindMode: React.Dispatch<React.SetStateAction<boolean>>;
  activeBranchLocations: InventoryLocation[];
  locationById: Map<string, InventoryLocation>;
  stocktakeLocationId: string;
  setStocktakeLocationId: (value: string) => void;
  stocktakeItems: StocktakeItem[];
  setStocktakeItems: React.Dispatch<React.SetStateAction<StocktakeItem[]>>;
  visibleStocktakeItems: StocktakeItem[];
  getScopedLocationQty: (productId: string, locationId: string) => number;
  stocktakeScanInputRef: React.RefObject<HTMLInputElement | null>;
  stocktakeScanCode: string;
  setStocktakeScanCode: (value: string) => void;
  onStocktakeCountScan: (code: string) => boolean;
  onOpenScanner: () => void;
  stocktakeLookupMatches: StocktakeLookupRow[];
  onAddOrIncrementRow: (row: any) => void;
  stocktakeNotes: string;
  setStocktakeNotes: (value: string) => void;
  stocktakeModalStats: StocktakeModalStats;
  stocktakeVarianceFilter: 'all' | 'variance' | 'shortage' | 'overage' | 'matched';
  setStocktakeVarianceFilter: (
    value: 'all' | 'variance' | 'shortage' | 'overage' | 'matched'
  ) => void;
  onApplyBulkCount: (mode: 'match' | 'zero') => void;
  stocktakeSheetQuery: string;
  setStocktakeSheetQuery: (value: string) => void;
  activeStocktakeProductId: string | null;
  setActiveStocktakeProductId: (value: string | null) => void;
  onUpdateItemCount: (productId: string, qty: number) => void;
  onRemoveRow: (productId: string) => void;
  onExportCsv: (items: StocktakeItem[], session: StocktakeSession | null) => void;
  onPrintSheet: (items: StocktakeItem[], session: StocktakeSession | null) => void;
  onSaveStocktake: (submit: boolean) => void;
}

export function StocktakeModal({
  open,
  onClose,
  editingStocktake,
  canPerformStocktake,
  canExport,
  savingStocktake,
  activeBranchName,
  currencySymbol: sym,
  stocktakeBlindMode,
  setStocktakeBlindMode,
  activeBranchLocations,
  locationById,
  stocktakeLocationId,
  setStocktakeLocationId,
  stocktakeItems,
  setStocktakeItems,
  visibleStocktakeItems,
  getScopedLocationQty,
  stocktakeScanInputRef,
  stocktakeScanCode,
  setStocktakeScanCode,
  onStocktakeCountScan,
  onOpenScanner,
  stocktakeLookupMatches,
  onAddOrIncrementRow,
  stocktakeNotes,
  setStocktakeNotes,
  stocktakeModalStats,
  stocktakeVarianceFilter,
  setStocktakeVarianceFilter,
  onApplyBulkCount,
  stocktakeSheetQuery,
  setStocktakeSheetQuery,
  activeStocktakeProductId,
  setActiveStocktakeProductId,
  onUpdateItemCount,
  onRemoveRow,
  onExportCsv,
  onPrintSheet,
  onSaveStocktake,
}: StocktakeModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingStocktake) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose, savingStocktake]);

  if (!open) return null;

  const isModalFinal =
    editingStocktake?.status === 'approved' || editingStocktake?.status === 'rejected';
  const isModalEditable = !isModalFinal && canPerformStocktake;
  const hideExpectedCols = stocktakeBlindMode && !isModalFinal;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/60 p-3 sm:p-4"
      onClick={() => !savingStocktake && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-5xl w-full max-h-[92vh] my-auto flex flex-col shadow-2xl overflow-hidden"
      >
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-[#E2E8F0] dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 text-[#2563EB] dark:text-blue-400 shrink-0">
              <ClipboardCheck className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white truncate">
                {editingStocktake
                  ? `Stocktake ${editingStocktake.stocktakeNumber}`
                  : `New Cycle Count — ${activeBranchName}`}
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                Search by product name, scan barcodes, or enter SKU to count physical shelf stock.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!isModalFinal && (
              <button
                type="button"
                onClick={() => setStocktakeBlindMode((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors ${
                  stocktakeBlindMode
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-slate-700 dark:text-slate-300'
                }`}
              >
                {stocktakeBlindMode ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {stocktakeBlindMode ? 'Blind ON' : 'Blind OFF'}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={savingStocktake}
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-white/10 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!isModalFinal && (
          <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
            {activeBranchLocations.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#2563EB]" /> Count Location:
                </span>
                {editingStocktake ? (
                  <span className="text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                    {editingStocktake.locationName ||
                      (editingStocktake.locationId
                        ? locationById.get(editingStocktake.locationId)?.name
                        : undefined) ||
                      'Branch Consolidated'}
                  </span>
                ) : (
                  <select
                    value={stocktakeLocationId}
                    onChange={(e) => {
                      const nextLocId = e.target.value;
                      setStocktakeLocationId(nextLocId);
                      setStocktakeItems((prev) =>
                        prev.map((it) => {
                          const expected = roundStockQty(
                            getScopedLocationQty(it.productId, nextLocId)
                          );
                          const varianceQty = roundStockQty(it.countedQty - expected);
                          return {
                            ...it,
                            expectedQty: expected,
                            varianceQty,
                            varianceValueMinor: Math.round(varianceQty * it.unitCostMinor),
                          };
                        })
                      );
                    }}
                    className="px-2.5 py-1 text-xs font-semibold border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    <option value="">Branch Consolidated</option>
                    {activeBranchLocations.map((loc) => (
                      <option key={loc.locationId} value={loc.locationId}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (onStocktakeCountScan(stocktakeScanCode)) {
                    setStocktakeScanCode('');
                  }
                }}
                className="relative flex-1 min-w-[230px] flex items-center gap-1.5"
              >
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    ref={stocktakeScanInputRef}
                    type="text"
                    value={stocktakeScanCode}
                    onChange={(e) => setStocktakeScanCode(e.target.value)}
                    placeholder="Search product, scan barcode, or enter SKU..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-indigo-600 text-white whitespace-nowrap shrink-0"
                >
                  +1 Count
                </button>
                <button
                  type="button"
                  onClick={onOpenScanner}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Camera Scan</span>
                </button>

                {stocktakeLookupMatches.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0F172A] shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {stocktakeLookupMatches.map((row) => {
                      const scopedQty = getScopedLocationQty(
                        row.product.productId,
                        stocktakeLocationId
                      );
                      return (
                        <button
                          key={row.product.productId}
                          type="button"
                          onClick={() => {
                            onAddOrIncrementRow(row);
                            setStocktakeScanCode('');
                            stocktakeScanInputRef.current?.focus();
                          }}
                          className="w-full text-left px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">
                              {row.product.name}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                              {row.product.sku}
                              {row.product.barcode ? ` · ${row.product.barcode}` : ''}
                            </p>
                          </div>
                          <span className="text-[11px] font-mono font-semibold text-[#2563EB] dark:text-blue-400 shrink-0">
                            +1{!hideExpectedCols ? ` (On hand: ${scopedQty})` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </form>
              <input
                type="text"
                value={stocktakeNotes}
                onChange={(e) => setStocktakeNotes(e.target.value)}
                placeholder="Session notes (e.g., Aisle B Audit)"
                maxLength={300}
                className="w-full sm:w-52 px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
              />
            </div>

            {stocktakeItems.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {!hideExpectedCols &&
                    (
                      [
                        { id: 'all', label: `All (${stocktakeModalStats.totalItems})` },
                        { id: 'variance', label: `Variances (${stocktakeModalStats.varianceCount})` },
                        { id: 'shortage', label: `Short (${stocktakeModalStats.shortageCount})` },
                        { id: 'overage', label: `Over (${stocktakeModalStats.overageCount})` },
                        { id: 'matched', label: `Matched (${stocktakeModalStats.matchedCount})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setStocktakeVarianceFilter(f.id)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
 stocktakeVarianceFilter === f.id
 ? 'bg-[#2563EB] text-white'
 : 'bg-[#F8FAFC] dark:bg-slate-800 text-slate-600 dark:text-slate-300'
 }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  {isModalEditable && (
                    <div className="flex items-center gap-1 pl-1">
                      {!hideExpectedCols && (
                        <button
                          type="button"
                          onClick={() => onApplyBulkCount('match')}
                          className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Match Expected
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onApplyBulkCount('zero')}
                        className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Reset to 0
                      </button>
                    </div>
                  )}
                </div>
                <div className="relative w-full sm:w-48">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={stocktakeSheetQuery}
                    onChange={(e) => setStocktakeSheetQuery(e.target.value)}
                    placeholder="Filter count sheet..."
                    className="w-full pl-8 pr-2.5 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-slate-800/80"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Desktop Table */}
        <div className="hidden md:block flex-1 min-h-0 overflow-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-10">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium">Product · SKU</th>
                {!hideExpectedCols && (
                  <th className="text-right px-4 py-2.5 font-medium">Expected</th>
                )}
                <th className="text-right px-4 py-2.5 font-medium">Physical Count</th>
                {!hideExpectedCols && (
                  <th className="text-right px-4 py-2.5 font-medium">Variance Qty</th>
                )}
                {!hideExpectedCols && (
                  <th className="text-right px-4 py-2.5 font-medium">Variance Value</th>
                )}
                {isModalEditable && (
                  <th className="text-right px-4 py-2.5 font-medium w-24">Quick</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleStocktakeItems.map((it) => {
                const varianceQty = roundStockQty(it.countedQty - it.expectedQty);
                const varianceVal = Math.round(varianceQty * it.unitCostMinor);
                const isCountRowActive = activeStocktakeProductId === it.productId;
                const rowTint =
                  hideExpectedCols || varianceQty === 0
                    ? ''
                    : varianceQty < 0
                      ? 'bg-rose-50/40 dark:bg-rose-950/15'
                      : 'bg-emerald-50/40 dark:bg-emerald-950/15';
                return (
                  <tr
                    key={it.productId}
                    data-active={isCountRowActive ? 'true' : undefined}
                    aria-selected={isCountRowActive}
                    onClick={() => setActiveStocktakeProductId(it.productId)}
                    onFocusCapture={() => setActiveStocktakeProductId(it.productId)}
                    className={`cursor-pointer transition-colors ${rowTint}`}
                  >
                    <td className="px-4 py-2">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {it.productName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {it.sku}
                        {it.barcode ? ` · ${it.barcode}` : ''}
                        {it.lastScannedAt ? ' · Scanned' : ''}
                      </p>
                    </td>
                    {!hideExpectedCols && (
                      <td className="px-4 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {it.expectedQty}
                      </td>
                    )}
                    <td className="px-4 py-2 text-right">
                      {!isModalEditable ? (
                        <span className="tabular-nums font-semibold">
                          {it.countedQty}
                        </span>
                      ) : (
                        <div className="inline-flex items-center gap-1 justify-end">
                          <button
                            type="button"
                            onClick={() => onUpdateItemCount(it.productId, it.countedQty - 1)}
                            className="w-7 h-7 inline-flex items-center justify-center rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            aria-label={`Decrease count for ${it.productName}`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={it.countedQty}
                            onChange={(e) =>
                              onUpdateItemCount(
                                it.productId,
                                Number.parseFloat(e.target.value || '0') || 0
                              )
                            }
                            className="w-20 px-2 py-1 text-right tabular-nums border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-800"
                          />
                          <button
                            type="button"
                            onClick={() => onUpdateItemCount(it.productId, it.countedQty + 1)}
                            className="w-7 h-7 inline-flex items-center justify-center rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            aria-label={`Increase count for ${it.productName}`}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>
                    {!hideExpectedCols && (
                      <td
                        className={`px-4 py-2 text-right tabular-nums font-semibold ${
                          varianceQty > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : varianceQty < 0
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {varianceQty > 0 ? `+${varianceQty}` : varianceQty}
                      </td>
                    )}
                    {!hideExpectedCols && (
                      <td
                        className={`px-4 py-2 text-right tabular-nums font-semibold ${
                          varianceVal > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : varianceVal < 0
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {formatMoney(varianceVal, sym)}
                      </td>
                    )}
                    {isModalEditable && (
                      <td className="px-4 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          {!hideExpectedCols && varianceQty !== 0 && (
                            <button
                              type="button"
                              onClick={() => onUpdateItemCount(it.productId, it.expectedQty)}
                              title="Match expected quantity"
                              className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              =
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveRow(it.productId)}
                            title="Remove from count sheet"
                            className="p-1.5 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {visibleStocktakeItems.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                    {stocktakeItems.length === 0
                      ? 'Search by product name, scan a barcode, or enter an SKU above to begin counting items.'
                      : 'No items in this count sheet match your filter.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card List inside Modal */}
        <div className="md:hidden flex-1 min-h-0 overflow-auto divide-y divide-slate-100 dark:divide-slate-800">
          {visibleStocktakeItems.map((it) => {
            const varianceQty = roundStockQty(it.countedQty - it.expectedQty);
            return (
              <div key={it.productId} className="p-3.5 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-white truncate">
                      {it.productName}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 truncate">
                      {it.sku}
                      {!hideExpectedCols ? ` · Exp: ${it.expectedQty}` : ''}
                    </p>
                  </div>
                  {isModalEditable && (
                    <button
                      type="button"
                      onClick={() => onRemoveRow(it.productId)}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
                      aria-label={`Remove ${it.productName}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  {!isModalEditable ? (
                    <span className="font-mono font-bold">Counted: {it.countedQty}</span>
                  ) : (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateItemCount(it.productId, it.countedQty - 1)}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={it.countedQty}
                        onChange={(e) =>
                          onUpdateItemCount(
                            it.productId,
                            Number.parseFloat(e.target.value || '0') || 0
                          )
                        }
                        className="w-20 px-2 py-1.5 text-center font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                      />
                      <button
                        type="button"
                        onClick={() => onUpdateItemCount(it.productId, it.countedQty + 1)}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  {!hideExpectedCols && (
                    <span
                      className={`font-mono font-bold ${
                        varianceQty > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : varianceQty < 0
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {varianceQty > 0 ? `+${varianceQty}` : varianceQty}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {visibleStocktakeItems.length === 0 && (
            <div className="px-4 py-8 text-center text-xs text-slate-500">
              {stocktakeItems.length === 0
                ? 'Search or scan a barcode above to start counting.'
                : 'No items match your filter.'}
            </div>
          )}
        </div>

        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 sm:px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="tabular-nums flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Items: <strong>{stocktakeModalStats.totalItems}</strong>
            </span>
            {hideExpectedCols ? (
              <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                Blind count active — expected quantities hidden
              </span>
            ) : (
              <>
                <span>
                  Short:{' '}
                  <strong className="text-rose-700 dark:text-rose-400">
                    {stocktakeModalStats.shortageUnits} (
                    {formatMoney(stocktakeModalStats.shortageMinor, sym)})
                  </strong>
                </span>
                <span>
                  Over:{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    +{stocktakeModalStats.overageUnits} (
                    {formatMoney(stocktakeModalStats.overageMinor, sym)})
                  </strong>
                </span>
                <span>
                  Net:{' '}
                  <strong>
                    {stocktakeModalStats.netUnits > 0
                      ? `+${stocktakeModalStats.netUnits}`
                      : stocktakeModalStats.netUnits}{' '}
                    ({formatMoney(stocktakeModalStats.netMinor, sym)})
                  </strong>
                </span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#1E293B] dark:text-white"
            >
              Close
            </button>
            {canExport && !hideExpectedCols && stocktakeItems.length > 0 && (
              <button
                type="button"
                onClick={() => onExportCsv(stocktakeItems, editingStocktake)}
                className="rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F172A] dark:text-white"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
            )}
            <button
              type="button"
              disabled={visibleStocktakeItems.length === 0}
              onClick={() => onPrintSheet(visibleStocktakeItems, editingStocktake)}
              className="rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-white disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              Print ({visibleStocktakeItems.length})
            </button>
            {!isModalFinal && isModalEditable && (
              <>
                <button
                  type="button"
                  disabled={savingStocktake || stocktakeItems.length === 0}
                  onClick={() => onSaveStocktake(false)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#2563EB] dark:text-blue-400 disabled:opacity-50"
                >
                  Save Progress
                </button>
                <button
                  type="button"
                  disabled={savingStocktake || stocktakeItems.length === 0}
                  onClick={() => onSaveStocktake(true)}
                  className="px-5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl shadow-xs transition-colors disabled:opacity-50"
                >
                  {savingStocktake ? 'Submitting...' : 'Submit for Approval'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
