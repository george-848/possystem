import React, { memo } from 'react';
import { motion } from 'motion/react';
import { TrendingUp } from 'lucide-react';
import { CORP_EASE } from '../AnalyticsPrimitives';
import { formatMoney } from '../../lib/money';

export interface ReportsProductsTabProps {
  currency: string;
  categorySalesBreakdown: any[];
  slowMovingInventory: any[];
  productSalesVelocity: any[];
}

export const ReportsProductsTab = memo(function ReportsProductsTab({
  currency,
  categorySalesBreakdown,
  slowMovingInventory,
  productSalesVelocity,
}: ReportsProductsTabProps) {
  return (
    <motion.div
      key="products"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.18, ease: CORP_EASE }}
      className="space-y-3"
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Category Sales Velocity
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Estimated category revenue share from POS stock movements
              </p>
            </div>
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 text-emerald-600 dark:text-emerald-400">
              <TrendingUp className="w-4 h-4" />
            </span>
          </div>
          {categorySalesBreakdown.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-600 dark:text-slate-300">
              No product sale movements recorded in this date range.
            </p>
          ) : (
            <div className="space-y-3">
              {categorySalesBreakdown.slice(0, 8).map((cat, idx) => (
                <div key={cat.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {cat.name} ·{' '}
                      <span className="font-normal text-slate-600 dark:text-slate-300 font-mono">
                        {cat.units} units
                      </span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(cat.revenueMinor, currency)} ({cat.sharePct}%)
                    </span>
                  </div>
                  <div className="h-2 bg-[#F5F7FB] dark:bg-slate-800 rounded-full overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.45, delay: idx * 0.04, ease: CORP_EASE }}
                      className="h-full rounded-full"
                      style={{
                        transformOrigin: 'left',
                        width: `${Math.max(4, cat.sharePct)}%`,
                        backgroundColor: cat.hex,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Slow-Moving / Zero-Sale Stocked SKUs ({slowMovingInventory.length})
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Stocked items with zero POS sales in the selected window
              </p>
            </div>
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-64 overflow-y-auto text-xs">
            {slowMovingInventory.length === 0 ? (
              <p className="py-10 text-center text-slate-600 dark:text-slate-300">
                Every filtered stocked SKU recorded sales in this window.
              </p>
            ) : (
              slowMovingInventory.map((item) => (
                <div key={item.inventoryId} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#172033] dark:text-slate-100 truncate">
                      {item.name}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono truncate">
                      {item.sku} · {item.branchLabel} · {item.quantityAvailable} on hand
                    </p>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <p className="font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(item.tiedCapitalMinor, currency)}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">cost tied</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">
            Top-Selling Products ({productSalesVelocity.length} SKUs sold)
          </h3>
          <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
            Ranked by estimated product revenue
          </span>
        </div>
        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200 z-10">
              <tr>
                <th className="py-2.5 px-4">Product</th>
                <th className="py-2.5 px-4">Category</th>
                <th className="py-2.5 px-4 text-right">Units Sold</th>
                <th className="py-2.5 px-4 text-right">Est. Revenue</th>
                <th className="py-2.5 px-4 text-right">Est. COGS</th>
                <th className="py-2.5 px-4 text-right">Est. Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {productSalesVelocity.slice(0, 40).map((p) => {
                const marginPct =
                  p.estRevenueMinor > 0
                    ? Math.round((p.estProfitMinor / p.estRevenueMinor) * 1000) / 10
                    : 0;
                return (
                  <tr
                    key={p.productId}
                    className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <p className="font-semibold text-[#172033] dark:text-slate-100">{p.name}</p>
                      <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                        {p.sku}
                      </p>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                      {p.categoryName}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {p.unitsSold}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {formatMoney(p.estRevenueMinor, currency)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatMoney(p.estCogsMinor, currency)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatMoney(p.estProfitMinor, currency)} ({marginPct}%)
                    </td>
                  </tr>
                );
              })}
              {productSalesVelocity.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-600 dark:text-slate-300">
                    No product sales movements found for the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </motion.div>
  );
});
