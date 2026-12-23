import React, { memo } from 'react';
import { motion } from 'motion/react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AnimatedCounter,
  AnimatedSegmentedControl,
  CORP_EASE,
  CorporateChartTooltip,
  SwingIndicator,
} from '../AnalyticsPrimitives';
import { formatMoney } from '../../lib/money';

export type OverviewChartMode = 'flow' | 'swing' | 'margin';

export interface ReportsOverviewTabProps {
  currency: string;
  currencyCode: string;
  chartGridStroke: string;
  chartAxisTick: any;
  financialSummary: any;
  prevFinancialSummary: any;
  inventoryValuation: any;
  procurementAnalytics: any;
  transferStats: { inTransit: number; total: number };
  overviewChartMode: OverviewChartMode;
  setOverviewChartMode: (mode: OverviewChartMode) => void;
  timelineSeries: any[];
  productSalesVelocityCount: number;
  slowMovingInventoryCount: number;
  filteredCashSessions: any[];
  branchPerformance: any[];
  paymentMethodAnalytics: any[];
  filteredSalesCount: number;
  onSelectTab: (tab: any) => void;
}

export const ReportsOverviewTab = memo(function ReportsOverviewTab({
  currency,
  currencyCode,
  chartGridStroke,
  chartAxisTick,
  financialSummary,
  prevFinancialSummary,
  inventoryValuation,
  procurementAnalytics,
  transferStats,
  overviewChartMode,
  setOverviewChartMode,
  timelineSeries,
  productSalesVelocityCount,
  slowMovingInventoryCount,
  filteredCashSessions,
  branchPerformance,
  paymentMethodAnalytics,
  filteredSalesCount,
  onSelectTab,
}: ReportsOverviewTabProps) {
  return (
    <motion.div
      key="overview"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.18, ease: CORP_EASE }}
      className="space-y-3"
    >
      {/* 5-Column Consolidated Corporate KPI Strip with Period Swings */}
      <div className="api-glass-card grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] dark:divide-slate-800 overflow-hidden">
        <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Net Sales Revenue
          </p>
          <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
            <AnimatedCounter
              value={financialSummary.netRevenueMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <div className="mt-1">
            <SwingIndicator
              current={financialSummary.netRevenueMinor}
              previous={prevFinancialSummary.netRevenueMinor}
              suffix=""
            />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
            {financialSummary.salesCount} receipts · {financialSummary.refundsCount} refund(s)
          </p>
        </div>
        <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Gross Profit
          </p>
          <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-1">
            <AnimatedCounter
              value={financialSummary.grossProfitMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <div className="mt-1">
            <SwingIndicator
              current={financialSummary.grossProfitMinor}
              previous={prevFinancialSummary.grossProfitMinor}
              suffix=""
            />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
            {financialSummary.grossMarginPct}% margin ex-tax
          </p>
        </div>
        <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Net Operating Result
          </p>
          <p
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              financialSummary.netOperatingResultMinor >= 0
                ? 'text-[#172033] dark:text-white'
                : 'text-rose-700 dark:text-rose-400'
            }`}
          >
            <AnimatedCounter
              value={financialSummary.netOperatingResultMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <div className="mt-1">
            <SwingIndicator
              current={financialSummary.netOperatingResultMinor}
              previous={prevFinancialSummary.netOperatingResultMinor}
              suffix=""
            />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
            {formatMoney(financialSummary.expensesMinor, currency)} expenses
          </p>
        </div>
        <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Inventory Asset Value
          </p>
          <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
            <AnimatedCounter
              value={inventoryValuation.costValueMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <p className="text-[11px] text-[#2563EB] dark:text-blue-400 font-semibold mt-1 font-mono tabular-nums">
            {inventoryValuation.avgMarkupPct}% avg markup
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
            Retail {formatMoney(inventoryValuation.retailValueMinor, currency)}
          </p>
        </div>
        <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Operational Attention
          </p>
          <p className="text-xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-1">
            <AnimatedCounter
              value={
                inventoryValuation.lowStockCount +
                procurementAnalytics.pendingCount +
                transferStats.inTransit
              }
              formatter={(v) => Math.round(v).toLocaleString()}
            />
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
            {inventoryValuation.lowStockCount} low stock · {transferStats.inTransit} transfers
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
            {procurementAnalytics.pendingCount} pending PO(s)
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {overviewChartMode === 'flow'
                  ? 'Revenue, Gross Profit & Expense Trajectory'
                  : overviewChartMode === 'swing'
                    ? 'Daily Net Operating Swing (Profit − Expenses)'
                    : 'Revenue Volume vs Gross Margin %'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {overviewChartMode === 'flow'
                  ? `Period cash flow & expense cadence (${currencyCode})`
                  : overviewChartMode === 'swing'
                    ? `Surplus (emerald) vs deficit (rose) swing per period (${currencyCode})`
                    : `Dual-axis top-line scale against margin % efficiency`}
              </p>
            </div>
            <AnimatedSegmentedControl
              layoutId="reportsOverviewChartMode"
              value={overviewChartMode}
              onChange={setOverviewChartMode}
              options={[
                { key: 'flow', label: 'Flow' },
                { key: 'swing', label: 'Net Swing' },
                { key: 'margin', label: 'Margin %' },
              ]}
            />
          </div>
          <div className="h-64">
            {overviewChartMode === 'flow' && (
              <div key="rep-flow" className="w-full h-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <AreaChart data={timelineSeries}>
                    <defs>
                      <linearGradient id="execRevGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#2563EB" stopOpacity={0.34} />
                        <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="execProfitGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#16A34A" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#16A34A" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                    <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                    <Area
                      type="monotone"
                      dataKey="revenue"
                      name={`Revenue (${currency})`}
                      stroke="#2563EB"
                      fill="url(#execRevGrad)"
                      strokeWidth={2.5}
                    />
                    <Area
                      type="monotone"
                      dataKey="grossProfit"
                      name={`Gross Profit (${currency})`}
                      stroke="#10B981"
                      fill="url(#execProfitGrad)"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="expenses"
                      name={`Expenses (${currency})`}
                      stroke="#F59E0B"
                      fillOpacity={0}
                      strokeWidth={1.75}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}

            {overviewChartMode === 'swing' && (
              <div key="rep-swing" className="w-full h-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <BarChart data={timelineSeries}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                    <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <ReferenceLine y={0} stroke={chartGridStroke} strokeDasharray="4 4" />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                    <Bar dataKey="netSwing" name={`Net Swing (${currency})`} radius={[4, 4, 4, 4]}>
                      {timelineSeries.map((entry, idx) => (
                        <Cell
                          key={`${entry.label}_${idx}`}
                          fill={entry.netSwing >= 0 ? '#16A34A' : '#DC2626'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            {overviewChartMode === 'margin' && (
              <div key="rep-margin" className="w-full h-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <ComposedChart data={timelineSeries}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                    <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis yAxisId="left" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      domain={[0, 100]}
                      unit="%"
                      tick={chartAxisTick}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                    <Bar
                      yAxisId="left"
                      dataKey="revenue"
                      name={`Revenue (${currency})`}
                      fill="#2563EB"
                      fillOpacity={0.92}
                      radius={[6, 6, 0, 0]}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="marginPct"
                      name="Margin %"
                      stroke="#16A34A"
                      strokeWidth={2.5}
                      dot={{ r: 3, fill: '#16A34A' }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Cross-Application Module Pulse
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mb-3">
              Click any row to inspect detailed analytics
            </p>
            <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
              {[
                {
                  label: 'POS Sales & Tax',
                  metric: `${financialSummary.salesCount} receipts`,
                  value: formatMoney(financialSummary.grossRevenueMinor, currency),
                  targetTab: 'sales',
                },
                {
                  label: 'Product Velocity',
                  metric: `${productSalesVelocityCount} SKUs sold`,
                  value: `${financialSummary.totalItemsSold} units`,
                  targetTab: 'products',
                },
                {
                  label: 'Slow / Zero-Sale Stock',
                  metric: `${slowMovingInventoryCount} stagnant SKUs`,
                  value: `${inventoryValuation.lowStockCount} low stock`,
                  targetTab: 'products',
                },
                {
                  label: 'Inter-Branch Transfers',
                  metric: `${transferStats.inTransit} active`,
                  value: `${transferStats.total} total`,
                  targetTab: 'inventory',
                },
                {
                  label: 'Cash Register Shifts',
                  metric: `${filteredCashSessions.length} sessions`,
                  value: `${filteredCashSessions.filter((s) => (s.differenceMinor || 0) !== 0).length} variance`,
                  targetTab: 'financial',
                },
                {
                  label: 'Purchase Orders',
                  metric: `${procurementAnalytics.pendingCount} pending`,
                  value: formatMoney(procurementAnalytics.totalPoValueMinor, currency),
                  targetTab: 'operations',
                },
              ].map((row) => (
                <button
                  key={row.label}
                  type="button"
                  onClick={() => onSelectTab(row.targetTab)}
                  className="w-full py-2.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-1.5 -mx-1.5 transition-colors"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{row.label}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {row.metric}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                    {row.value}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Branch Revenue Comparison + Payment Mix */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Branch Revenue, Gross Profit &amp; Margin % ({currencyCode})
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Side-by-side profitability across authorized locations
              </p>
            </div>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <ComposedChart data={branchPerformance}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                <XAxis dataKey="branchCode" tick={chartAxisTick} axisLine={false} tickLine={false} />
                <YAxis yAxisId="left" tick={chartAxisTick} axisLine={false} tickLine={false} />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  domain={[0, 100]}
                  unit="%"
                  tick={chartAxisTick}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                <Bar
                  yAxisId="left"
                  dataKey="netRevenue"
                  name={`Net Revenue (${currency})`}
                  fill="#2563EB"
                  radius={[6, 6, 0, 0]}
                />
                <Bar
                  yAxisId="left"
                  dataKey="grossProfit"
                  name={`Gross Profit (${currency})`}
                  fill="#0D9488"
                  radius={[6, 6, 0, 0]}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="marginPct"
                  name="Margin %"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  dot={{ r: 3, fill: '#F59E0B' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">
            Payment Tender Breakdown
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300 mb-3">
            {filteredSalesCount} receipts matched
          </p>
          <div className="space-y-2.5">
            {paymentMethodAnalytics.length === 0 ? (
              <p className="py-12 text-center text-xs text-slate-600 dark:text-slate-300">
                No receipts match the current filters.
              </p>
            ) : (
              paymentMethodAnalytics.map((pm, idx) => (
                <div key={pm.method} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {pm.label} ·{' '}
                      <span className="text-slate-600 dark:text-slate-300 font-mono">{pm.count}</span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(pm.amountMinor, currency)} ({pm.sharePct}%)
                    </span>
                  </div>
                  <div className="h-2 bg-[#F5F7FB] dark:bg-slate-800 rounded-full overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.45, delay: idx * 0.05, ease: CORP_EASE }}
                      className="h-full rounded-full"
                      style={{
                        transformOrigin: 'left',
                        width: `${Math.max(4, pm.sharePct)}%`,
                        backgroundColor: pm.hex,
                      }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
});
