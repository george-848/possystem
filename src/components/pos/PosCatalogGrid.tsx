import React, { memo, useState } from 'react';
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

const THUMB_TINTS = [
  'bg-gradient-to-br from-blue-50 to-slate-100 text-blue-700 dark:from-blue-950/60 dark:to-slate-900 dark:text-blue-300',
  'bg-gradient-to-br from-teal-50 to-slate-100 text-teal-700 dark:from-teal-950/60 dark:to-slate-900 dark:text-teal-300',
  'bg-gradient-to-br from-indigo-50 to-slate-100 text-indigo-700 dark:from-indigo-950/60 dark:to-slate-900 dark:text-indigo-300',
  'bg-gradient-to-br from-slate-100 to-slate-200/70 text-slate-700 dark:from-slate-800/80 dark:to-slate-900 dark:text-slate-300',
  'bg-gradient-to-br from-emerald-50 to-slate-100 text-emerald-700 dark:from-emerald-950/60 dark:to-slate-900 dark:text-emerald-300',
] as const;

function getThumbTint(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return THUMB_TINTS[Math.abs(hash) % THUMB_TINTS.length];
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'PR';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

const ProductThumb = memo(function ProductThumb({
  name,
  imageUrl,
  seed,
  stockLabel,
  stockTone,
}: {
  name: string;
  imageUrl?: string;
  seed: string;
  stockLabel: string;
  stockTone: 'service' | 'out' | 'low' | 'ok';
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const safeImg = sanitizeImageSrc(imageUrl);
  const showImg = Boolean(safeImg && !imgFailed);

  const toneClass =
    stockTone === 'service'
      ? 'text-indigo-700 dark:text-indigo-300'
      : stockTone === 'out'
        ? 'text-[#DC2626] dark:text-red-400'
        : stockTone === 'low'
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-[#15803D] dark:text-emerald-400';

  return (
    <div
      className={`w-full h-22 rounded-lg overflow-hidden relative flex items-center justify-center shrink-0 border border-[#E2E8F0]/70 dark:border-slate-800 ${
        showImg ? 'bg-slate-100 dark:bg-slate-900' : getThumbTint(seed)
      }`}
    >
      {showImg ? (
        <>
          <img
            src={safeImg!}
            alt={name}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200 ease-out"
          />
          <span
            className={`absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-white/92 dark:bg-slate-950/88 backdrop-blur-xs text-[10px] tabular-nums font-semibold shadow-xs ${toneClass}`}
          >
            {stockLabel}
          </span>
        </>
      ) : (
        <>
          <span className="text-xl font-extrabold tracking-tight opacity-85 select-none group-hover:scale-105 transition-transform duration-200">
            {getInitials(name)}
          </span>
          <span
            className={`absolute bottom-1.5 right-2 text-[10px] tabular-nums font-semibold ${toneClass}`}
          >
            {stockLabel}
          </span>
        </>
      )}
    </div>
  );
});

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
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2.5">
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
          const sellableUnitsCount = getSellableUnitsForProduct(
            p,
            activeBranchId,
            inv || null
          ).length;
          const fefoHint = p.trackExpiryBatch
            ? getEarliestBatchHint(stockBatches, activeBranchId, p.productId)
            : null;
          const stockTone: 'service' | 'out' | 'low' | 'ok' = !avail.trackStock
            ? 'service'
            : outOfStock
              ? 'out'
              : isLow
                ? 'low'
                : 'ok';
          const stockLabel = !avail.trackStock
            ? norm.itemType === 'service'
              ? 'Service'
              : 'Untracked'
            : avail.hasRecord
              ? `${avail.availableBaseQty} ${norm.baseUnit}`
              : '0';

          return (
            <button
              key={p.productId}
              type="button"
              disabled={outOfStock}
              onClick={() => onAddProduct(p, 1, defaultUnit)}
              className="group text-left bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl p-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-[#2563EB] dark:hover:border-blue-400 hover:shadow-[0_8px_20px_-8px_rgba(37,99,235,0.28)] active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 transition-[border-color,box-shadow,transform] duration-150 flex flex-col justify-between gap-2 disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:border-[#DCE4F0] disabled:hover:shadow-none"
            >
              <ProductThumb
                name={p.name}
                imageUrl={p.imageUrl}
                seed={p.sku || p.productId}
                stockLabel={stockLabel}
                stockTone={stockTone}
              />

              <div className="min-w-0 flex-1 px-0.5">
                <p className="text-[12.5px] font-semibold text-[#0F172A] dark:text-slate-100 line-clamp-2 leading-snug tracking-[-0.01em]">
                  {p.name}
                </p>
                <p className="text-[10.5px] font-mono text-[#64748B] dark:text-slate-400 mt-0.5 truncate">
                  {p.sku}
                  {sellableUnitsCount > 1 ? ` · ${sellableUnitsCount}u` : ''}
                  {p.isBundle ? ' · Kit' : avail.sourceType === 'bom' ? ' · Recipe' : ''}
                </p>
                {isAllLocationsMode && avail.trackStock && (
                  <p className="text-[10px] text-[#0D9488] dark:text-teal-400 mt-1 truncate">
                    {getProductLocationOptions(p.productId)
                      .map((opt) => `${opt.location.name} ${opt.availQty}`)
                      .join(' · ')}
                  </p>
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
                    {fefoHint.batchNumber} · {fefoHint.expiryDate}
                  </p>
                )}
              </div>

              <div className="pt-1.5 px-0.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-1.5">
                <div className="min-w-0 truncate">
                  <span className="text-[13.5px] font-bold tabular-nums text-[#0F172A] dark:text-white group-hover:text-[#2563EB] dark:group-hover:text-blue-400 transition-colors">
                    {formatMoney(price, sym)}
                  </span>
                  <span className="ml-0.5 text-[10px] text-[#64748B] dark:text-slate-400">
                    /{defaultUnit.unitCode}
                  </span>
                  {isWholesale && (
                    <span className="ml-1 text-[10px] text-[#0D9488] dark:text-teal-400 font-bold">
                      W
                    </span>
                  )}
                </div>
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300 group-hover:bg-[#2563EB] group-hover:text-white text-sm font-bold leading-none transition-colors shrink-0">
                  +
                </span>
              </div>
            </button>
          );
        })}

        {branchProducts.length === 0 && (
          <div className="col-span-full bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl p-12 flex flex-col items-center justify-center gap-2.5 text-center">
            <span className="w-11 h-11 rounded-full bg-[#F1F5F9] dark:bg-slate-800 flex items-center justify-center text-[#94A3B8]">
              <Package className="w-5 h-5" />
            </span>
            <p className="text-xs font-medium text-[#475569] dark:text-slate-300 max-w-xs">
              {emptyMessage}
            </p>
            {onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode) && (
              <button
                type="button"
                onClick={onShowAllBranchItems}
                className="mt-1 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer"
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
    <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      {branchProducts.length > 0 && (
        <div className="sticky top-0 z-10 px-4 py-2 bg-[#F8FAFC] dark:bg-slate-900/90 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between text-[11px] font-semibold text-[#64748B] dark:text-slate-400">
          <span>Product</span>
          <div className="flex items-center gap-4 shrink-0">
            <span className="w-20 text-right">Stock</span>
            <span className="w-24 text-right">Price</span>
            <span className="w-6" aria-hidden="true" />
          </div>
        </div>
      )}
      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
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
              className="group w-full px-4 py-2.5 text-left hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50 transition-colors flex items-center justify-between gap-3 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <div className="min-w-0 flex-1 flex items-center gap-2.5">
                <span className="text-[13px] font-semibold text-[#0F172A] dark:text-slate-100 truncate group-hover:text-[#2563EB] dark:group-hover:text-blue-400 transition-colors">
                  {p.name}
                </span>
                <span className="text-[11px] font-mono text-[#64748B] dark:text-slate-400 shrink-0">
                  {p.sku} · {defaultUnit.unitCode}
                </span>
                {isAllLocationsMode && avail.trackStock && (
                  <span className="text-[10.5px] font-medium text-[#0D9488] dark:text-teal-400 truncate max-w-[220px]">
                    {getProductLocationOptions(p.productId)
                      .map((o) => `${o.location.name} ${o.availQty}`)
                      .join(' · ')}
                  </span>
                )}
                {fefoHint && (
                  <span
                    className={`text-[10.5px] font-mono shrink-0 ${
                      fefoHint.isExpired
                        ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                        : 'text-[#0D9488] dark:text-teal-400'
                    }`}
                  >
                    {fefoHint.batchNumber} ({fefoHint.expiryDate})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-4 shrink-0">
                <span
                  className={`w-20 text-right text-[11px] tabular-nums ${
                    !avail.trackStock
                      ? 'text-indigo-600 dark:text-indigo-400 font-semibold'
                      : isLow || outOfStock
                        ? 'text-[#DC2626] dark:text-red-400 font-semibold'
                        : 'text-[#15803D] dark:text-emerald-400 font-medium'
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
                <span className="text-[13px] font-bold tabular-nums text-[#0F172A] dark:text-white group-hover:text-[#2563EB] dark:group-hover:text-blue-400 w-24 text-right transition-colors">
                  {formatMoney(price, sym)}
                  {isWholesale && (
                    <span className="ml-1 text-[10px] text-[#0D9488] font-bold">W</span>
                  )}
                </span>
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-[#EFF6FF] dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300 group-hover:bg-[#2563EB] group-hover:text-white text-sm font-bold leading-none transition-colors shrink-0">
                  +
                </span>
              </div>
            </button>
          );
        })}
      </div>
      {branchProducts.length === 0 && (
        <div className="p-12 flex flex-col items-center justify-center gap-2.5 text-center">
          <span className="w-11 h-11 rounded-full bg-[#F1F5F9] dark:bg-slate-800 flex items-center justify-center text-[#94A3B8]">
            <Package className="w-5 h-5" />
          </span>
          <p className="text-xs font-medium text-[#475569] dark:text-slate-300 max-w-xs">
            {emptyMessage}
          </p>
          {onlyStockedAtLocation && (activeSellingLocation || isAllLocationsMode) && (
            <button
              type="button"
              onClick={onShowAllBranchItems}
              className="mt-1 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Show all branch items
            </button>
          )}
        </div>
      )}
    </div>
  );
});

