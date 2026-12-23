import React, { memo } from 'react';
import { Clock, Package } from 'lucide-react';
import { getEarliestBatchHint } from '../../lib/batchFefo';
import {
  getSellableUnitsForProduct,
  normalizeProduct,
  resolveUnitConfigForProduct,
} from '../../lib/inventoryEngineMath';
import { formatMoney } from '../../lib/money';
import { sanitizeImageSrc } from '../../lib/url';
import type {
  BranchInventory,
  InventoryLocation,
  PriceTier,
  Product,
  ProductUnitConfig,
  StockBatch,
} from '../../types/pos';

export interface PosProductAvailability {
  hasRecord: boolean;
  trackStock: boolean;
  availableBaseQty: number;
  reorderLevel: number;
  unitCostBaseMinor: number;
  sourceType: 'standard' | 'bundle' | 'bom' | 'service';
  detailLabel?: string;
}

export interface PosProductLocationOption {
  location: InventoryLocation;
  availQty: number;
}

export interface PosCatalogGridProps {
  menuView: 'compact' | 'list';
  branchProducts: Product[];
  inventoryByProduct: Map<string, BranchInventory>;
  activeBranchId: string;
  priceTier: PriceTier;
  allowNegative: boolean;
  currencySymbol: string;
  stockBatches: StockBatch[];
  isAllLocationsMode: boolean;
  onlyStockedAtLocation: boolean;
  activeSellingLocation: InventoryLocation | null;
  getProductAvailability: (product: Product) => PosProductAvailability;
  getUnitPriceForTier: (
    product: Product,
    inv: BranchInventory | undefined,
    tier: PriceTier,
    unit: ProductUnitConfig
  ) => number;
  getProductLocationOptions: (productId: string) => PosProductLocationOption[];
  onAddProduct: (product: Product, qty: number, unit: ProductUnitConfig) => void;
  onShowAllBranchItems: () => void;
}

export const PosCatalogGrid = memo(function PosCatalogGrid({
  menuView,
  branchProducts,
  inventoryByProduct,
  activeBranchId,
  priceTier,
  allowNegative,
  currencySymbol: sym,
  stockBatches,
  isAllLocationsMode,
  onlyStockedAtLocation,
  activeSellingLocation,
  getProductAvailability,
  getUnitPriceForTier,
  getProductLocationOptions,
  onAddProduct,
  onShowAllBranchItems,
}: PosCatalogGridProps) {
  const emptyMessage =
    onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode)
      ? isAllLocationsMode
        ? 'No active sellable products are currently in stock across your allowed locations.'
        : `No active sellable products are currently in stock at ${activeSellingLocation?.name}.`
      : 'No active sellable products match your search or branch availability.';

  if (menuView === 'compact') {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
        {branchProducts.map((p) => {
          const inv = inventoryByProduct.get(p.productId);
          const norm = normalizeProduct(p);
          const avail = getProductAvailability(p);
          const defaultUnit = resolveUnitConfigForProduct(p, undefined, activeBranchId, inv || null);
          const price = getUnitPriceForTier(p, inv, priceTier, defaultUnit);
          const isWholesale =
            priceTier === 'wholesale' &&
            Boolean(
              (defaultUnit.wholesalePriceMinor && defaultUnit.wholesalePriceMinor > 0) ||
                (defaultUnit.conversionFactor === 1 &&
                  p.wholesalePriceMinor &&
                  p.wholesalePriceMinor > 0)
            );
          const outOfStock =
            avail.trackStock &&
            (!avail.hasRecord || (!allowNegative && avail.availableBaseQty <= 0));
          const isLow =
            avail.trackStock && avail.hasRecord && avail.availableBaseQty <= avail.reorderLevel;
          const safeImg = sanitizeImageSrc(p.imageUrl);
          const sellableUnitsCount = getSellableUnitsForProduct(
            p,
            activeBranchId,
            inv || null
          ).length;
          const fefoHint = p.trackExpiryBatch
            ? getEarliestBatchHint(stockBatches, activeBranchId, p.productId)
            : null;
          return (
            <button
              key={p.productId}
              type="button"
              disabled={outOfStock}
              onClick={() => onAddProduct(p, 1, defaultUnit)}
              className="group text-left api-glass-card corp-card-hover p-2.5 hover:!border-[#2563EB] dark:hover:!border-blue-400 flex flex-col justify-between gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <div className="w-full h-22 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 overflow-hidden flex items-center justify-center shrink-0 relative">
                {safeImg ? (
                  <img
                    src={safeImg}
                    alt={p.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  />
                ) : (
                  <Package className="w-6 h-6 text-[#64748B] dark:text-slate-500" />
                )}
                <span
                  className={`absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold border backdrop-blur-xs ${
                    !avail.trackStock
                      ? 'bg-indigo-50/95 text-indigo-700 border-indigo-200 dark:bg-indigo-950/90 dark:text-indigo-300 dark:border-indigo-800'
                      : outOfStock
                        ? 'bg-red-50/95 text-[#DC2626] border-red-200 dark:bg-red-950/90 dark:text-red-300 dark:border-red-800'
                        : isLow
                          ? 'bg-amber-50/95 text-amber-700 border-amber-200 dark:bg-amber-950/90 dark:text-amber-300 dark:border-amber-800'
                          : 'bg-white/95 text-[#16A34A] border-[#E2E8F0] dark:bg-slate-900/90 dark:text-emerald-400 dark:border-slate-700'
                  }`}
                >
                  {!avail.trackStock
                    ? norm.itemType === 'service'
                      ? 'Service'
                      : 'Untracked'
                    : avail.hasRecord
                      ? `${avail.availableBaseQty} ${norm.baseUnit}`
                      : '0'}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-semibold text-[#172033] dark:text-white line-clamp-2 leading-snug">
                  {p.name}
                </p>
                <p className="text-[10.5px] font-mono text-[#64748B] dark:text-slate-400 mt-0.5 truncate">
                  {p.sku}
                  {sellableUnitsCount > 1 ? ` · ${sellableUnitsCount}u` : ''}
                  {p.isBundle ? ' · Kit' : avail.sourceType === 'bom' ? ' · Recipe' : ''}
                </p>
                {isAllLocationsMode && avail.trackStock && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {getProductLocationOptions(p.productId).map((opt) => (
                      <span
                        key={opt.location.locationId}
                        className={`px-1 py-0.5 rounded text-[9.5px] font-medium leading-none border ${
                          opt.availQty > 0
                            ? 'bg-teal-50/80 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300'
                            : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        {opt.location.name}: {opt.availQty}
                      </span>
                    ))}
                  </div>
                )}
                {fefoHint && (
                  <p
                    className={`text-[10px] font-mono mt-0.5 truncate flex items-center gap-1 ${
                      fefoHint.isExpired
                        ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                        : fefoHint.daysToExpiry <= 30
                          ? 'text-amber-700 dark:text-amber-400 font-semibold'
                          : 'text-[#0D9488] dark:text-teal-400'
                    }`}
                  >
                    <Clock className="w-2.5 h-2.5 shrink-0" />
                    FEFO {fefoHint.batchNumber} · {fefoHint.expiryDate}
                  </p>
                )}
              </div>
              <div className="pt-1.5 border-t border-[#E2E8F0]/80 dark:border-slate-800 flex items-center justify-between gap-1">
                <span className="text-[13px] font-bold font-mono tabular-nums text-[#2563EB] dark:text-blue-400 truncate">
                  {formatMoney(price, sym)}
                  <span className="ml-0.5 text-[10px] font-sans text-[#64748B] dark:text-slate-400 font-normal">
                    /{defaultUnit.unitCode}
                  </span>
                  {isWholesale && (
                    <span className="ml-1 text-[10px] text-[#0D9488] dark:text-teal-400 font-sans font-bold">
                      W
                    </span>
                  )}
                </span>
                <span className="text-[10.5px] font-semibold text-[#64748B] group-hover:text-[#2563EB] transition-colors shrink-0">
                  + Add
                </span>
              </div>
            </button>
          );
        })}
        {branchProducts.length === 0 && (
          <div className="col-span-full api-glass-card p-10 text-center space-y-2 text-xs font-medium text-[#64748B] dark:text-slate-400">
            <p>{emptyMessage}</p>
            {onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode) && (
              <button
                type="button"
                onClick={onShowAllBranchItems}
                className="api-pill-btn px-3 py-1 text-[11px] font-semibold text-[#172033] dark:text-slate-200 cursor-pointer"
              >
                Show all branch items
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="api-glass-card overflow-hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
      {branchProducts.map((p) => {
        const inv = inventoryByProduct.get(p.productId);
        const norm = normalizeProduct(p);
        const avail = getProductAvailability(p);
        const defaultUnit = resolveUnitConfigForProduct(p, undefined, activeBranchId, inv || null);
        const price = getUnitPriceForTier(p, inv, priceTier, defaultUnit);
        const isWholesale =
          priceTier === 'wholesale' &&
          Boolean(
            (defaultUnit.wholesalePriceMinor && defaultUnit.wholesalePriceMinor > 0) ||
              (defaultUnit.conversionFactor === 1 &&
                p.wholesalePriceMinor &&
                p.wholesalePriceMinor > 0)
          );
        const outOfStock =
          avail.trackStock && (!avail.hasRecord || (!allowNegative && avail.availableBaseQty <= 0));
        const isLow =
          avail.trackStock && avail.hasRecord && avail.availableBaseQty <= avail.reorderLevel;
        const fefoHint = p.trackExpiryBatch
          ? getEarliestBatchHint(stockBatches, activeBranchId, p.productId)
          : null;
        return (
          <button
            key={p.productId}
            type="button"
            disabled={outOfStock}
            onClick={() => onAddProduct(p, 1, defaultUnit)}
            className="w-full px-4 py-2.5 text-left hover:bg-[#F5F7FB] dark:hover:bg-slate-800/50 transition-colors flex items-center justify-between gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <div className="min-w-0 flex-1 flex items-center gap-2.5">
              <span className="text-[13px] font-semibold text-[#172033] dark:text-white truncate">
                {p.name}
              </span>
              <span className="text-[11px] font-mono text-[#64748B] dark:text-slate-400 shrink-0">
                {p.sku} · {defaultUnit.unitCode}
              </span>
              {isAllLocationsMode && avail.trackStock && (
                <span className="text-[10px] font-medium text-teal-700 dark:text-teal-300 truncate max-w-[220px]">
                  {getProductLocationOptions(p.productId)
                    .map((o) => `${o.location.name}: ${o.availQty}`)
                    .join(' · ')}
                </span>
              )}
              {fefoHint && (
                <span
                  className={`text-[10px] font-mono shrink-0 ${
                    fefoHint.isExpired
                      ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                      : 'text-[#0D9488] dark:text-teal-400'
                  }`}
                >
                  FEFO {fefoHint.batchNumber} ({fefoHint.expiryDate})
                </span>
              )}
            </div>
            <div className="flex items-center gap-4 shrink-0">
              <span
                className={`text-[11px] font-mono tabular-nums ${
                  !avail.trackStock
                    ? 'text-indigo-600 dark:text-indigo-400 font-semibold'
                    : isLow || outOfStock
                      ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                      : 'text-[#16A34A] dark:text-emerald-400 font-medium'
                }`}
              >
                {!avail.trackStock
                  ? norm.itemType === 'service'
                    ? 'Service'
                    : 'Untracked'
                  : avail.hasRecord
                    ? `${avail.availableBaseQty} ${norm.baseUnit}`
                    : 'Unstocked'}
              </span>
              <span className="text-[13px] font-bold font-mono tabular-nums text-[#2563EB] dark:text-blue-400 w-24 text-right">
                {formatMoney(price, sym)}
                {isWholesale && (
                  <span className="ml-1 text-[10px] text-[#0D9488] font-sans font-bold">W</span>
                )}
              </span>
            </div>
          </button>
        );
      })}
      {branchProducts.length === 0 && (
        <div className="p-10 text-center space-y-2 text-xs font-medium text-[#64748B] dark:text-slate-400">
          <p>{emptyMessage}</p>
          {onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode) && (
            <button
              type="button"
              onClick={onShowAllBranchItems}
              className="api-pill-btn px-3 py-1 text-[11px] font-semibold text-[#172033] dark:text-slate-200 cursor-pointer"
            >
              Show all branch items
            </button>
          )}
        </div>
      )}
    </div>
  );
});
