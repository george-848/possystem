import React, { memo } from 'react';
import { Minus, Package, Plus, Search } from 'lucide-react';
import { formatMoney } from '../../lib/money';
import type { StorefrontCatalogItem } from '../../types/pos';

export interface ShopProductGridProps {
  categories: string[];
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  filteredCatalog: StorefrontCatalogItem[];
  cartQuantities: Record<string, number>;
  onUpdateQty: (item: StorefrontCatalogItem, delta: number) => void;
  currencySymbol: string;
}

export const ShopProductGrid = memo(function ShopProductGrid({
  categories,
  selectedCategory,
  onSelectCategory,
  searchTerm,
  onSearchTermChange,
  filteredCatalog,
  cartQuantities,
  onUpdateQty,
  currencySymbol,
}: ShopProductGridProps) {
  return (
    <div className="lg:col-span-8 space-y-4">
      <div className="text-center sm:text-left">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
          CHOOSE YOUR ITEMS
        </p>
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
          Select products below to add them to your order bag
        </p>
      </div>

      <div className="api-glass-card p-3 flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => onSearchTermChange(e.target.value)}
            placeholder="Search products by name or SKU..."
            className="w-full pl-10 pr-4 py-2 text-sm rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
          />
        </div>
        <select
          value={selectedCategory}
          onChange={(e) => onSelectCategory(e.target.value)}
          className="px-4 py-2 text-sm font-medium rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat === 'all' ? 'All Categories' : cat}
            </option>
          ))}
        </select>
      </div>

      {filteredCatalog.length === 0 ? (
        <div className="api-glass-card p-10 text-center text-sm text-slate-600 dark:text-slate-400">
          No products match your search criteria.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredCatalog.map((item) => {
            const inCart = cartQuantities[item.productId] || 0;
            const isTracked = item.trackInventory !== false;
            const outOfStock = isTracked && item.availableQty <= 0;
            return (
              <div
                key={item.productId}
                className="api-glass-card corp-card-hover group p-4 flex flex-col justify-between gap-3.5 relative text-center"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[11px] font-mono font-semibold tabular-nums px-2.5 py-0.5 rounded-full ${
                      !isTracked
                        ? 'bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                        : outOfStock
                          ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                          : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    {!isTracked
                      ? 'Available'
                      : outOfStock
                        ? 'Out of stock'
                        : `${item.availableQty} in stock`}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#E2E8F0] dark:bg-slate-800 text-slate-800 dark:text-slate-300 max-w-[120px] truncate">
                    {item.categoryName || 'Catalog'}
                  </span>
                </div>

                <div className="flex flex-col items-center">
                  <div className="api-medallion w-14 h-14 mb-2.5 text-[#2563EB] dark:text-blue-400">
                    <Package className="w-6 h-6" />
                  </div>
                  <h2 className="font-bold text-[#172033] dark:text-white text-sm leading-snug">
                    {item.name}
                  </h2>
                  {item.sku && (
                    <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5">
                      SKU: {item.sku}
                    </p>
                  )}
                  <p className="text-base font-extrabold font-mono tabular-nums text-[#2563EB] dark:text-blue-400 mt-2">
                    {formatMoney(item.sellingPriceMinor, currencySymbol)}
                  </p>
                </div>

                <div className="pt-1 flex items-center justify-center">
                  {inCart > 0 ? (
                    <div className="inline-flex items-center gap-2 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-700 rounded-xl p-1 shadow-xs">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item, -1)}
                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:bg-[#EFF6FF] dark:hover:bg-slate-800 cursor-pointer"
                        aria-label={`Decrease quantity for ${item.name}`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-2 text-xs font-mono font-bold tabular-nums">
                        {inCart}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item, 1)}
                        disabled={isTracked && inCart >= item.availableQty}
                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:bg-[#EFF6FF] dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                        aria-label={`Increase quantity for ${item.name}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={outOfStock}
                      onClick={() => onUpdateQty(item, 1)}
                      className="api-pill-btn w-full py-2 px-4 text-xs font-semibold text-[#172033] dark:text-white disabled:opacity-40 cursor-pointer"
                    >
                      <span>Add to Bag</span>
                      <span>→</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
