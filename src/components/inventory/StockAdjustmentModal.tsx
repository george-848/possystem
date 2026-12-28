import React, { useEffect } from 'react';
import { Boxes, X } from 'lucide-react';
import {
  normalizeProduct,
  roundStockQty,
  type NormalizedProduct,
} from '../../lib/inventoryEngineMath';
import type { InventoryLocation, Product, StockMovementType } from '../../types/pos';

export interface StockAdjustmentOption {
  product: Product;
  norm: NormalizedProduct;
  reorder: number;
  inventory?: { storageLocation?: string };
}

export interface StockAdjustmentModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  saving: boolean;
  activeBranchLocations: InventoryLocation[];
  allBranchStockRows: StockAdjustmentOption[];
  selectedProduct?: Product;
  branchStorageZones: string[];
  adjLocationId: string;
  setAdjLocationId: (value: string) => void;
  adjProductId: string;
  setAdjProductId: (value: string) => void;
  adjType: StockMovementType;
  setAdjType: (value: StockMovementType) => void;
  adjUnitCode: string;
  setAdjUnitCode: (value: string) => void;
  adjQty: string;
  setAdjQty: (value: string) => void;
  adjReorder: string;
  setAdjReorder: (value: string) => void;
  adjStorageLocation: string;
  setAdjStorageLocation: (value: string) => void;
  adjReason: string;
  setAdjReason: (value: string) => void;
}

export function StockAdjustmentModal({
  open,
  onClose,
  onSubmit,
  saving,
  activeBranchLocations,
  allBranchStockRows,
  selectedProduct,
  branchStorageZones,
  adjLocationId,
  setAdjLocationId,
  adjProductId,
  setAdjProductId,
  adjType,
  setAdjType,
  adjUnitCode,
  setAdjUnitCode,
  adjQty,
  setAdjQty,
  adjReorder,
  setAdjReorder,
  adjStorageLocation,
  setAdjStorageLocation,
  adjReason,
  setAdjReason,
}: StockAdjustmentModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const adjNorm = selectedProduct ? normalizeProduct(selectedProduct) : null;
  const adjUnits = adjNorm?.units || [];
  const activeUnitCfg = adjUnits.find((u) => u.unitCode === adjUnitCode) || adjUnits[0];
  const qtyNum = Math.max(0, Number.parseFloat(adjQty || '0') || 0);
  const basePreview =
    adjNorm && activeUnitCfg && qtyNum > 0
      ? roundStockQty(qtyNum * activeUnitCfg.conversionFactor, 4)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/60 p-4"
      onClick={() => !saving && onClose()}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto my-auto"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 text-[#2563EB] dark:text-blue-400">
              <Boxes className="w-4 h-4" />
            </span>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Adjust Branch Inventory
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {activeBranchLocations.length > 0 && (
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Warehouse / Inventory Location
            </label>
            <select
              value={adjLocationId}
              onChange={(e) => setAdjLocationId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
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
            Product
          </label>
          <select
            value={adjProductId}
            onChange={(e) => {
              const nextId = e.target.value;
              setAdjProductId(nextId);
              const match = allBranchStockRows.find((r) => r.product.productId === nextId);
              if (match) {
                setAdjUnitCode(match.norm.baseUnit);
                setAdjReorder(String(match.reorder));
                setAdjStorageLocation(match.inventory?.storageLocation || '');
              }
            }}
            className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
          >
            {allBranchStockRows
              .filter((row) => row.norm.trackInventory)
              .map((row) => (
                <option key={row.product.productId} value={row.product.productId}>
                  {row.product.name} ({row.product.sku})
                </option>
              ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Adjustment Type
          </label>
          <select
            value={adjType}
            onChange={(e) => setAdjType(e.target.value as StockMovementType)}
            className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
          >
            <option value="adjustment_add">Add Stock (+)</option>
            <option value="adjustment_reduce">Reduce Stock (-)</option>
            <option value="stock_count">Physical Stock Count (Set Exact)</option>
            <option value="damaged">Damaged Write-Off (-)</option>
            <option value="expired">Expired Write-Off (-)</option>
          </select>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Unit
            </label>
            <select
              value={activeUnitCfg?.unitCode || adjUnitCode}
              onChange={(e) => setAdjUnitCode(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
            >
              {adjUnits.map((u) => (
                <option key={u.unitCode} value={u.unitCode}>
                  {u.unitCode} (×{u.conversionFactor})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {adjType === 'stock_count' ? 'Counted' : 'Quantity'}
            </label>
            <input
              type="number"
              autoFocus
              min="0"
              step={adjNorm?.allowDecimalQty ? '0.01' : '1'}
              required
              value={adjQty}
              onChange={(e) => setAdjQty(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Reorder Level
            </label>
            <input
              type="number"
              min="0"
              step={adjNorm?.allowDecimalQty ? '0.01' : '1'}
              required
              value={adjReorder}
              onChange={(e) => setAdjReorder(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>
        {adjNorm && (
          <p className="text-[11px] font-mono text-[#0D9488] dark:text-teal-400">
            Base ledger delta: {basePreview} {adjNorm.baseUnit}
          </p>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Storage Zone / Bin Location
          </label>
          <input
            type="text"
            list="branch-storage-zones-adjust"
            maxLength={80}
            value={adjStorageLocation}
            onChange={(e) => setAdjStorageLocation(e.target.value)}
            placeholder="e.g., Main Warehouse · Shelf A2"
            className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
          />
          <datalist id="branch-storage-zones-adjust">
            {branchStorageZones.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Reason / Audit Reference *
          </label>
          <input
            type="text"
            required
            value={adjReason}
            onChange={(e) => setAdjReason(e.target.value)}
            placeholder="e.g., Weekly physical stock count variance"
            className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#1E293B] dark:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl shadow-xs transition-colors disabled:opacity-50"
          >
            {saving ? 'Recording...' : 'Record Movement'}
          </button>
        </div>
      </form>
    </div>
  );
}
