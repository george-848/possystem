import React, { memo } from 'react';
import { motion } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Layers } from 'lucide-react';
import { AnimatedCounter, CORP_EASE, CorporateChartTooltip } from '../AnalyticsPrimitives';
import { InventoryReportsSuite } from '../InventoryReportsSuite';
import { normalizeProduct } from '../../lib/inventoryEngineMath';
import { formatMoney } from '../../lib/money';

export interface ReportsInventoryTabProps {
  currency: string;
  currencyCode: string;
  canExport: boolean;
  range: any;
  branchFilter: string;
  categoryFilter: string;
  cashierFilter: string;
  searchQuery: string;
  authorizedBranches: any[];
  products: any[];
  categories: any[];
  branchInventory: any[];
  inventoryLocations: any[];
  locationInventory: any[];
  stockMovements: any[];
  stockConsumptions: any[];
  stockConversions: any[];
  stockBatches: any[];
  stockTransfers: any[];
  manufacturingBoms: any[];
  productionRuns: any[];
  stocktakes: any[];
  users: any[];
  productSalesVelocity: any[];
  slowMovingInventory: any[];
  organizationName: string;
  onPrintSuiteDoc: (doc: any) => void;
  chartGridStroke: string;
  chartAxisTick: any;
  inventoryValuation: any;
  inventoryByCategoryChart: any[];
  filteredMovementsCount: number;
  stockMovementSummary: any[];
  filteredInventory: any[];
  productMap: Map<string, any>;
  branchMap: Map<string, string>;
}

export const ReportsInventoryTab = memo(function ReportsInventoryTab({
  currency,
  currencyCode,
  canExport,
  range,
  branchFilter,
  categoryFilter,
  cashierFilter,
  searchQuery,
  authorizedBranches,
  products,
  categories,
  branchInventory,
  inventoryLocations,
  locationInventory,
  stockMovements,
  stockConsumptions,
  stockConversions,
  stockBatches,
  stockTransfers,
  manufacturingBoms,
  productionRuns,
  stocktakes,
  users,
  productSalesVelocity,
  slowMovingInventory,
  organizationName,
  onPrintSuiteDoc,
  chartGridStroke,
  chartAxisTick,
  inventoryValuation,
  inventoryByCategoryChart,
  filteredMovementsCount,
  stockMovementSummary,
  filteredInventory,
  productMap,
  branchMap,
}: ReportsInventoryTabProps) {
  return (
    <motion.div
      key="inventory"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.18, ease: CORP_EASE }}
      className="space-y-3"
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] dark:divide-slate-800">
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Units On Hand
          </p>
          <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
            <AnimatedCounter
              value={inventoryValuation.totalUnits}
              formatter={(v) => Math.round(v).toLocaleString()}
            />
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
            {inventoryValuation.totalSkus} SKU record(s)
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Cost Valuation
          </p>
          <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
            <AnimatedCounter
              value={inventoryValuation.costValueMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
            Capital tied in stock
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Retail Valuation
          </p>
          <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-1">
            <AnimatedCounter
              value={inventoryValuation.retailValueMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
            Gross selling potential
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Projected Retail Margin
          </p>
          <p className="text-xl font-bold text-[#2563EB] dark:text-blue-400 font-mono tabular-nums mt-1">
            <AnimatedCounter
              value={inventoryValuation.projectedProfitMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
            {inventoryValuation.avgMarkupPct}% avg markup
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Low / Out Alerts
          </p>
          <p className="text-xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-1">
            <AnimatedCounter
              value={inventoryValuation.lowStockCount}
              formatter={(v) => Math.round(v).toLocaleString()}
            />
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
            {inventoryValuation.outOfStockCount} out · {inventoryValuation.healthyCount} healthy
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Stock Valuation by Category ({currencyCode})
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Cost value vs retail selling value
              </p>
            </div>
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 text-[#2563EB] dark:text-blue-400">
              <Layers className="w-4 h-4" />
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <BarChart data={inventoryByCategoryChart}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                <XAxis dataKey="name" tick={chartAxisTick} axisLine={false} tickLine={false} />
                <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                <Bar
                  dataKey="costValue"
                  name={`Cost (${currency})`}
                  fill="#0D9488"
                  radius={[6, 6, 0, 0]}
                />
                <Bar
                  dataKey="retailValue"
                  name={`Retail (${currency})`}
                  fill="#2563EB"
                  radius={[6, 6, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Period Stock Movement Summary
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                {filteredMovementsCount} event(s) in date range
              </p>
            </div>
          </div>
          {stockMovementSummary.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-600 dark:text-slate-300">
              No stock movements recorded in the selected date range.
            </p>
          ) : (
            <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs max-h-60 overflow-y-auto">
              {stockMovementSummary.map((row) => (
                <div key={row.type} className="py-2.5 flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-[#172033] dark:text-slate-100">{row.label}</p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      {row.events} event(s)
                    </p>
                  </div>
                  <span
                    className={`font-mono tabular-nums font-bold ${
                      row.netUnits >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {row.netUnits >= 0 ? `+${row.netUnits}` : row.netUnits} units
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <InventoryReportsSuite
        currency={currency}
        currencyCode={currencyCode}
        canExport={canExport}
        range={range}
        branchFilter={branchFilter}
        categoryFilter={categoryFilter}
        staffFilter={cashierFilter}
        searchQuery={searchQuery}
        authorizedBranches={authorizedBranches}
        products={products}
        categories={categories}
        branchInventory={branchInventory}
        inventoryLocations={inventoryLocations}
        locationInventory={locationInventory}
        stockMovements={stockMovements}
        stockConsumptions={stockConsumptions}
        stockConversions={stockConversions}
        stockBatches={stockBatches}
        stockTransfers={stockTransfers}
        manufacturingBoms={manufacturingBoms}
        productionRuns={productionRuns}
        stocktakes={stocktakes}
        users={users}
        productSalesVelocity={productSalesVelocity}
        slowMovingInventory={slowMovingInventory}
        onPrintReport={(doc) =>
          onPrintSuiteDoc({
            ...doc,
            organizationName: organizationName || 'SkymaxPOS',
          })
        }
      />

      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">
            Branch Inventory Valuation &amp; Margin Ledger ({filteredInventory.length} SKUs)
          </h3>
          <span className="text-xs text-slate-600 dark:text-slate-300">
            Use the status filter above to isolate low or out-of-stock SKUs
          </span>
        </div>
        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 z-10">
              <tr>
                <th className="py-2.5 px-4">Product</th>
                <th className="py-2.5 px-4">Branch</th>
                <th className="py-2.5 px-4 text-right">Available / Min</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Cost Value</th>
                <th className="py-2.5 px-4 text-right">Retail Value</th>
                <th className="py-2.5 px-4 text-right">Potential Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
              {filteredInventory.slice(0, 120).map((inv) => {
                const prod = productMap.get(inv.productId);
                const isTracked = prod ? normalizeProduct(prod).trackInventory : true;
                const costVal = Math.max(0, inv.quantityAvailable) * inv.costPriceMinor;
                const retailVal = Math.max(0, inv.quantityAvailable) * inv.sellingPriceMinor;
                const profitVal = retailVal - costVal;
                const isOut = isTracked && inv.quantityAvailable <= 0;
                const isLow = isTracked && inv.quantityAvailable <= inv.reorderLevel;

                return (
                  <tr
                    key={inv.inventoryId}
                    className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <p className="font-semibold text-[#172033] dark:text-slate-100">
                        {prod?.name || inv.productId}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                        {prod?.sku}
                      </p>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                      <p>{branchMap.get(inv.branchId) || inv.branchId}</p>
                      {inv.storageLocation && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          Bin: {inv.storageLocation}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {isTracked ? `${inv.quantityAvailable} / ${inv.reorderLevel}` : 'Untracked'}
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`font-semibold ${
                          !isTracked
                            ? 'text-slate-600 dark:text-slate-300'
                            : isOut
                              ? 'text-rose-700 dark:text-rose-400'
                              : isLow
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {!isTracked
                          ? 'Untracked'
                          : isOut
                            ? 'Out of Stock'
                            : isLow
                              ? 'Low Stock'
                              : 'Healthy'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {formatMoney(costVal, currency)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(retailVal, currency)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                      {formatMoney(profitVal, currency)}
                    </td>
                  </tr>
                );
              })}
              {filteredInventory.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-600 dark:text-slate-300">
                    No inventory records match the current filters.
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
