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
  cartQtyByProduct?: Map<string, number>;
  highlightedProductId?: string | null;
}

const THUMB_TINTS = [
  'bg-gradient-to-br from-[#DBEAFE] via-[#E0EEFF] to-[#BFDBFE]/80 border-[#93C5FD]/60 text-[#1E40AF] dark:from-blue-950/60 dark:via-blue-950/40 dark:to-slate-900 dark:border-slate-800 dark:text-blue-300',
  'bg-gradient-to-br from-[#CCFBF1] via-[#E0FBF6] to-[#99F6E4]/75 border-[#5EEAD4]/60 text-[#0F766E] dark:from-teal-950/60 dark:via-teal-950/40 dark:to-slate-900 dark:border-slate-800 dark:text-teal-300',
  'bg-gradient-to-br from-[#E0E7FF] via-[#EAEFFF] to-[#C7D2FE]/80 border-[#A5B4FC]/60 text-[#3730A3] dark:from-indigo-950/60 dark:via-indigo-950/40 dark:to-slate-900 dark:border-slate-800 dark:text-indigo-300',
  'bg-gradient-to-br from-[#FEF3C7] via-[#FFF8E1] to-[#FDE68A]/75 border-[#FCD34D]/65 text-[#B45309] dark:from-amber-950/50 dark:via-amber-950/35 dark:to-slate-900 dark:border-slate-800 dark:text-amber-300',
  'bg-gradient-to-br from-[#D1FAE5] via-[#E5FCEF] to-[#A7F3D0]/80 border-[#6EE7B7]/65 text-[#047857] dark:from-emerald-950/60 dark:via-emerald-950/40 dark:to-slate-900 dark:border-slate-800 dark:text-emerald-300',
  'bg-gradient-to-br from-[#E0F2FE] via-[#EDF8FF] to-[#BAE6FD]/80 border-[#7DD3FC]/65 text-[#0369A1] dark:from-sky-950/60 dark:via-sky-950/40 dark:to-slate-900 dark:border-slate-800 dark:text-sky-300',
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
  inCartQty = 0,
  disabled = false,
}: {
  name: string;
  imageUrl?: string;
  seed: string;
  stockLabel: string;
  stockTone: 'service' | 'out' | 'low' | 'ok';
  inCartQty?: number;
  disabled?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const safeImg = sanitizeImageSrc(imageUrl);
  const showImg = Boolean(safeImg && !imgFailed);

  const toneClass =
    stockTone === 'service'
      ? 'text-[#3730A3] bg-white/90 dark:bg-slate-950/75 dark:text-indigo-300'
      : stockTone === 'out'
        ? 'text-[#B91C1C] bg-white/90 dark:bg-slate-950/75 dark:text-red-400'
        : stockTone === 'low'
          ? 'text-[#B45309] bg-white/90 dark:bg-slate-950/75 dark:text-amber-400'
          : 'text-[#047857] bg-white/90 dark:bg-slate-950/75 dark:text-emerald-400';

  return (
    <div
      className={`w-full h-22 rounded-lg overflow-hidden relative flex items-center justify-center shrink-0 border ${
        showImg ? 'bg-slate-100 dark:bg-slate-900 border-[#CBD5E1] dark:border-slate-800' : getThumbTint(seed)
      }`}
    >
      {showImg ? (
        <>
          <img
            src={safeImg!}
            alt={name}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className={`w-full h-full object-cover transition-transform duration-200 ease-out ${
              disabled ? '' : 'group-hover:scale-105'
            }`}
          />
          <span
            className={`absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md text-[10px] tabular-nums font-bold shadow-2xs leading-none ${toneClass}`}
          >
            {stockLabel}
          </span>
        </>
      ) : (
        <>
          <span
            className={`text-xl font-extrabold tracking-tight opacity-90 select-none transition-transform duration-200 ${
              disabled ? '' : 'group-hover:scale-105'
            }`}
          >
            {getInitials(name)}
          </span>
          <span
            className={`absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md text-[10px] tabular-nums font-bold shadow-2xs leading-none ${toneClass}`}
          >
            {stockLabel}
          </span>
        </>
      )}
      {inCartQty > 0 && (
        <span
          aria-label={`${inCartQty} in cart`}
          className="absolute top-1.5 right-1.5 min-w-[20px] h-5 px-1.5 rounded-md bg-[#2563EB] text-white text-[10.5px] font-bold tabular-nums leading-none inline-flex items-center justify-center shadow-sm shadow-blue-700/30"
        >
          {inCartQty}
        </span>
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
  cartQtyByProduct,
  highlightedProductId,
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
            : outOfStock
              ? 'Out of stock'
              : avail.hasRecord
                ? `${avail.availableBaseQty} ${norm.baseUnit}`
                : '0';

          const inCartQty = cartQtyByProduct?.get(p.productId) || 0;
          const isJustAdded = highlightedProductId === p.productId;

          return (
            <button
              key={p.productId}
              type="button"
              disabled={outOfStock}
              onClick={() => onAddProduct(p, 1, defaultUnit)}
              className={`group text-left bg-white dark:bg-[#111C2E] border rounded-xl p-2 overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 transition-[border-color,box-shadow,background-color,transform] duration-150 flex flex-col justify-between gap-2 disabled:opacity-55 disabled:cursor-not-allowed disabled:hover:border-[#CBD5E1] dark:disabled:hover:border-slate-800 disabled:hover:shadow-none ${
                outOfStock
                  ? 'border-[#CBD5E1] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#111C2E]'
                  : isJustAdded
                    ? 'active:scale-[0.985] border-[#2563EB] dark:border-blue-400 ring-2 ring-[#2563EB]/25 bg-[#EFF6FF]/85 dark:bg-blue-950/30 shadow-[0_8px_22px_-8px_rgba(37,99,235,0.34)]'
                    : inCartQty > 0
                      ? 'active:scale-[0.985] border-[#3B82F6] dark:border-blue-500/65 ring-1 ring-[#2563EB]/18 dark:ring-blue-500/20 bg-[#F0F7FF] dark:bg-[#111C2E] shadow-xs'
                      : 'active:scale-[0.985] border-[#CBD5E1] dark:border-slate-800 shadow-[0_1px_2px_rgba(15,31,56,0.06)] hover:border-[#2563EB] dark:hover:border-blue-400 hover:shadow-[0_6px_16px_-6px_rgba(37,99,235,0.28)]'
              }`}
            >
              <ProductThumb
                name={p.name}
                imageUrl={p.imageUrl}
                seed={p.sku || p.productId}
                stockLabel={stockLabel}
                stockTone={stockTone}
                inCartQty={inCartQty}
                disabled={outOfStock}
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

              <div className="pt-1.5 pb-2 px-2.5 -mx-2 -mb-2 mt-0.5 bg-[#F1F5FA] dark:bg-slate-900/35 border-t border-[#CFDCEB] dark:border-slate-800/80 flex items-center justify-between gap-1.5">
                <div className="min-w-0 truncate">
                  <span
                    className={`text-[13.5px] font-extrabold tabular-nums text-[#0F1F38] dark:text-white transition-colors ${
                      outOfStock ? '' : 'group-hover:text-[#1D4ED8] dark:group-hover:text-blue-400'
                    }`}
                  >
                    {formatMoney(price, sym)}
                  </span>
                  <span className="ml-0.5 text-[10px] font-medium text-[#526987] dark:text-slate-400">
                    /{defaultUnit.unitCode}
                  </span>
                  {isWholesale && (
                    <span className="ml-1 text-[9.5px] text-[#0D9488] font-bold">
                      W
                    </span>
                  )}
                </div>
                <span
                  className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-sm font-bold leading-none transition-colors shrink-0 border ${
                    outOfStock
                      ? 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                      : 'bg-[#DBEAFE] dark:bg-blue-950/60 border-[#93C5FD]/80 dark:border-blue-800/70 text-[#1D4ED8] dark:text-blue-300 group-hover:bg-[#2563EB] group-hover:border-[#2563EB] group-hover:text-white'
                  }`}
                >
                  +
                </span>
              </div>
            </button>
          );
        })}

        {branchProducts.length === 0 && (
          <div className="col-span-full bg-white dark:bg-[#111C2E] border border-[#CFDCEB] dark:border-slate-800 rounded-xl p-12 flex flex-col items-center justify-center gap-2.5 text-center">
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
    <div className="bg-white dark:bg-[#111C2E] border border-[#CFDCEB] dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
      {branchProducts.length > 0 && (
        <div className="sticky top-0 z-10 px-4 py-2 bg-gradient-to-r from-[#0F1F38] to-[#1E3352] dark:bg-none dark:bg-slate-900/90 border-b border-white/10 dark:border-slate-800 flex items-center justify-between text-[11px] font-semibold text-blue-100 dark:text-slate-400">
          <span>Product</span>
          <div className="flex items-center gap-4 shrink-0">
            <span className="w-20 text-right">Stock</span>
            <span className="w-24 text-right">Price</span>
            <span className="w-6" aria-hidden="true" />
          </div>
        </div>
      )}
      <div className="divide-y divide-[#DCE6F2] dark:divide-slate-800/80">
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
          const inCartQty = cartQtyByProduct?.get(p.productId) || 0;
          const isJustAdded = highlightedProductId === p.productId;
          return (
            <button
              key={p.productId}
              type="button"
              disabled={outOfStock}
              onClick={() => onAddProduct(p, 1, defaultUnit)}
              className={`group w-full px-4 py-2.5 text-left transition-colors flex items-center justify-between gap-3 disabled:opacity-55 disabled:cursor-not-allowed ${
                outOfStock
                  ? 'even:bg-[#F4F8FD] dark:even:bg-transparent'
                  : isJustAdded
                    ? 'bg-blue-100/80 dark:bg-blue-950/45'
                    : inCartQty > 0
                      ? 'bg-[#EFF6FF] dark:bg-blue-950/20 hover:bg-[#DBEAFE]/80 dark:hover:bg-blue-950/35'
                      : 'even:bg-[#F4F8FD] dark:even:bg-transparent hover:bg-[#E6F0FD] dark:hover:bg-slate-800/50'
              }`}
            >
              <div className="min-w-0 flex-1 flex items-center gap-2.5">
                {inCartQty > 0 && (
                  <span
                    aria-label={`${inCartQty} in cart`}
                    className="min-w-[20px] h-5 px-1.5 rounded-md bg-[#2563EB] text-white text-[10.5px] font-bold tabular-nums leading-none inline-flex items-center justify-center shrink-0"
                  >
                    {inCartQty}
                  </span>
                )}
                <span
                  className={`text-[13px] font-semibold text-[#0F172A] dark:text-slate-100 truncate transition-colors ${
                    outOfStock ? '' : 'group-hover:text-[#2563EB] dark:group-hover:text-blue-400'
                  }`}
                >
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
                    : outOfStock
                      ? 'Out of stock'
                      : avail.hasRecord
                        ? `${avail.availableBaseQty} ${norm.baseUnit}`
                        : 'Unstocked'}
                </span>
                <span
                  className={`text-[13px] font-extrabold tabular-nums text-[#0F1F38] dark:text-white w-24 text-right transition-colors ${
                    outOfStock ? '' : 'group-hover:text-[#1D4ED8] dark:group-hover:text-blue-400'
                  }`}
                >
                  {formatMoney(price, sym)}
                  {isWholesale && (
                    <span className="ml-1 text-[10px] text-[#0D9488] font-bold">W</span>
                  )}
                </span>
                <span
                  className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-sm font-bold leading-none transition-colors shrink-0 border ${
                    outOfStock
                      ? 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                      : 'bg-[#DBEAFE] dark:bg-blue-950/60 border-[#93C5FD]/80 dark:border-blue-800/70 text-[#1D4ED8] dark:text-blue-300 group-hover:bg-[#2563EB] group-hover:border-[#2563EB] group-hover:text-white'
                  }`}
                >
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

