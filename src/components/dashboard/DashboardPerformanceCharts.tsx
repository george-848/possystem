import React, { memo } from 'react';
import { Link } from 'react-router-dom';
import { Building2, TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AnimatedSegmentedControl,
  CorporateChartCard,
  CorporateChartTooltip,
} from '../AnalyticsPrimitives';
import { formatMoney } from '../../lib/money';

type PerfGranularity = 'daily' | 'weekly' | 'monthly' | 'yearly';
type PerfMetricView = 'rev_tx' | 'profit_exp' | 'margin';

const CHART_PALETTE = ['#2563EB', '#0D9488', '#3B82F6', '#16A34A', '#F59E0B', '#0EA5E9'];

export interface DashboardBranchChartRow {
  branchId: string;
  name: string;
  fullName: string;
  revenue: number;
  grossProfit: number;
  revenueMinor: number;
  grossProfitMinor: number;
  salesCount: number;
}

export interface DashboardSecondaryBarRow {
  name: string;
  revenue: number;
  salesCount: number;
  branchId?: string;
}

export interface DashboardCashierLeaderRow {
  name: string;
  count: number;
  totalMinor: number;
}

export interface DashboardPerformanceChartsProps {
  currencySymbol: string;
  currencyCode: string;
  chartGridStroke: string;
  chartAxisTick: { fill: string; fontSize: number };
  compactAxisNumber: (value: number) => string;
  perfGranularity: PerfGranularity;
  onGranularityChange: (next: PerfGranularity) => void;
  perfMetricView: PerfMetricView;
  onMetricViewChange: (next: PerfMetricView) => void;
  performanceSeries: Array<Record<string, string | number>>;
  revenueMinor: number;
  grossProfitMinor: number;
  netProfitMinor: number;
  isSuperAdmin: boolean;
  activeBranchId: string;
  onSelectBranch: (branchId: string) => void;
  secondaryBarData: DashboardSecondaryBarRow[];
  branchChartData: DashboardBranchChartRow[];
  cashierLeaderboard: DashboardCashierLeaderRow[];
}

export const DashboardPerformanceCharts = memo(function DashboardPerformanceCharts({
  currencySymbol: sym,
  currencyCode,
  chartGridStroke,
  chartAxisTick,
  compactAxisNumber,
  perfGranularity,
  onGranularityChange,
  perfMetricView,
  onMetricViewChange,
  performanceSeries,
  revenueMinor,
  grossProfitMinor,
  netProfitMinor,
  isSuperAdmin,
  activeBranchId,
  onSelectBranch,
  secondaryBarData,
  branchChartData,
  cashierLeaderboard,
}: DashboardPerformanceChartsProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      <CorporateChartCard
        className="lg:col-span-8"
        accentTone="blue"
        kicker="Sales Overview"
        icon={
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white shadow-sm shadow-blue-600/25 flex items-center justify-center shrink-0">
            <TrendingUp className="w-4 h-4" />
          </span>
        }
        title="Sales & Revenue"
        subtitle={`${perfGranularity} sales and profit (${currencyCode})`}
        rightSlot={
          <div className="flex flex-wrap items-center gap-2">
            <AnimatedSegmentedControl
              layoutId="dashPerfGranularity"
              value={perfGranularity}
              onChange={onGranularityChange}
              options={[
                { key: 'daily', label: 'Daily' },
                { key: 'weekly', label: 'Weekly' },
                { key: 'monthly', label: 'Monthly' },
                { key: 'yearly', label: 'Yearly' },
              ]}
            />
            <AnimatedSegmentedControl
              layoutId="dashPerfMetric"
              value={perfMetricView}
              onChange={onMetricViewChange}
              options={[
                { key: 'rev_tx', label: 'Revenue & Orders' },
                { key: 'profit_exp', label: 'Profit & Expenses' },
                { key: 'margin', label: 'Margin %' },
              ]}
            />
          </div>
        }
      >
        <div className="px-4 pt-3 pb-2 border-b border-[#E2E8F0] dark:border-slate-800/80 bg-[#F8FAFC]/70 dark:bg-slate-900/35 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4 font-medium text-[#475569] dark:text-slate-300">
            {perfMetricView === 'rev_tx' && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#2563EB]" />
                  Revenue ({sym})
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#0D9488]" />
                  Sales Transactions
                </span>
              </>
            )}
            {perfMetricView === 'profit_exp' && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#16A34A]" />
                  Gross Profit
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#F59E0B]" />
                  Expenses
                </span>
              </>
            )}
            {perfMetricView === 'margin' && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#2563EB]" />
                  Revenue ({sym})
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#16A34A]" />
                  Gross Margin %
                </span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 tabular-nums text-[11.5px]">
            <span className="text-[#475569] dark:text-slate-400">
              Gross Profit:{' '}
              <strong className="text-[#16A34A] dark:text-emerald-400">
                {formatMoney(grossProfitMinor, sym)}
              </strong>
            </span>
            <span className="text-[#475569] dark:text-slate-400">
              Net Operating:{' '}
              <strong className="text-[#0F172A] dark:text-white">
                {formatMoney(netProfitMinor, sym)}
              </strong>
            </span>
          </div>
        </div>

        <div className="p-4 h-72 flex-1">
          <div key={`${perfGranularity}_${perfMetricView}`} className="w-full h-full">
            {perfMetricView === 'rev_tx' && (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <ComposedChart data={performanceSeries}>
                  <defs>
                    <linearGradient id="perfRevGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="perfTxBarGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#14B8A6" stopOpacity={0.95} />
                      <stop offset="100%" stopColor="#0F766E" stopOpacity={0.8} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                  <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                  <YAxis
                    yAxisId="left"
                    tick={chartAxisTick}
                    tickFormatter={compactAxisNumber}
                    axisLine={false}
                    tickLine={false}
                    width={46}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={chartAxisTick}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                    width={34}
                  />
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey="revenue"
                    name={`Revenue (${sym})`}
                    stroke="#2563EB"
                    fill="url(#perfRevGrad)"
                    strokeWidth={2.5}
                    activeDot={{ r: 5, fill: '#2563EB', stroke: '#FFFFFF', strokeWidth: 2 }}
                  />
                  <Bar
                    yAxisId="right"
                    dataKey="txCount"
                    name="Transactions"
                    fill="url(#perfTxBarGrad)"
                    radius={[5, 5, 0, 0]}
                    barSize={14}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}

            {perfMetricView === 'profit_exp' && (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <AreaChart data={performanceSeries}>
                  <defs>
                    <linearGradient id="perfProfGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#16A34A" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#16A34A" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="perfExpGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                  <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={chartAxisTick}
                    tickFormatter={compactAxisNumber}
                    axisLine={false}
                    tickLine={false}
                    width={46}
                  />
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Area
                    type="monotone"
                    dataKey="grossProfit"
                    name={`Gross Profit (${sym})`}
                    stroke="#16A34A"
                    fill="url(#perfProfGrad)"
                    strokeWidth={2.5}
                    activeDot={{ r: 5, fill: '#16A34A', stroke: '#FFFFFF', strokeWidth: 2 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="expenses"
                    name={`Expenses (${sym})`}
                    stroke="#F59E0B"
                    fill="url(#perfExpGrad)"
                    strokeWidth={2}
                    activeDot={{ r: 5, fill: '#F59E0B', stroke: '#FFFFFF', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}

            {perfMetricView === 'margin' && (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <ComposedChart data={performanceSeries}>
                  <defs>
                    <linearGradient id="perfMarginRevBar" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#3B82F6" stopOpacity={0.95} />
                      <stop offset="100%" stopColor="#1D4ED8" stopOpacity={0.82} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                  <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                  <YAxis
                    yAxisId="left"
                    tick={chartAxisTick}
                    tickFormatter={compactAxisNumber}
                    axisLine={false}
                    tickLine={false}
                    width={46}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    domain={[0, 100]}
                    tick={chartAxisTick}
                    axisLine={false}
                    tickLine={false}
                    unit="%"
                    width={40}
                  />
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Bar
                    yAxisId="left"
                    dataKey="revenue"
                    name={`Revenue (${sym})`}
                    fill="url(#perfMarginRevBar)"
                    radius={[5, 5, 0, 0]}
                    barSize={18}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="marginPct"
                    name="Gross Margin %"
                    stroke="#16A34A"
                    strokeWidth={2.5}
                    dot={{ r: 3, fill: '#16A34A' }}
                    activeDot={{ r: 5, fill: '#16A34A', stroke: '#FFFFFF', strokeWidth: 2 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </CorporateChartCard>

      {/* B. Branch Performance */}
      <CorporateChartCard
        className="lg:col-span-4"
        accentTone="teal"
        kicker={isSuperAdmin ? 'Branches' : 'Cashiers'}
        icon={
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0D9488] to-[#0F766E] text-white shadow-sm shadow-teal-600/25 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4" />
          </span>
        }
        title={isSuperAdmin ? 'Branch Performance' : 'Cashier Performance'}
        subtitle={
          isSuperAdmin
            ? 'Revenue & transaction volume by branch'
            : 'Sales volume by cashier in active branch'
        }
        rightSlot={
          isSuperAdmin && (
            <Link
              to="/branches"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-xs font-semibold text-[#0F172A] dark:text-white"
            >
              <Building2 className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
              Branches
            </Link>
          )
        }
      >
        <div className="p-4 flex-1 flex flex-col justify-between gap-3">
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <BarChart data={secondaryBarData}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                <XAxis dataKey="name" tick={chartAxisTick} axisLine={false} tickLine={false} />
                <YAxis
                  tick={chartAxisTick}
                  tickFormatter={compactAxisNumber}
                  axisLine={false}
                  tickLine={false}
                  width={42}
                />
                <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                <Bar
                  dataKey="revenue"
                  name={`Revenue (${sym})`}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={32}
                >
                  {secondaryBarData.map((entry, idx) => {
                    const isSelectedBranch =
                      isSuperAdmin && entry.branchId === activeBranchId;
                    return (
                      <Cell
                        key={entry.name}
                        fill={
                          isSelectedBranch
                            ? '#0D9488'
                            : CHART_PALETTE[idx % CHART_PALETTE.length]
                        }
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {isSuperAdmin && branchChartData.length > 0 && (
            <div className="space-y-2 border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
              {branchChartData.slice(0, 4).map((b) => {
                const isCurrent = b.branchId === activeBranchId;
                const sharePct =
                  revenueMinor > 0 ? Math.round((b.revenueMinor / revenueMinor) * 100) : 0;
                return (
                  <button
                    key={b.branchId}
                    type="button"
                    onClick={() => onSelectBranch(b.branchId)}
                    className={`w-full text-left px-3 py-2 rounded-lg border transition-all space-y-1.5 ${
 isCurrent
 ? 'bg-teal-50/80 dark:bg-teal-950/45 text-[#0F172A] dark:text-white border-teal-300 dark:border-teal-700 shadow-2xs'
 : 'bg-[#F8FAFC] dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-800 text-[#0F172A] dark:text-slate-200 hover:border-[#94A3B8]'
 }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold truncate inline-flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isCurrent ? 'bg-[#0D9488]' : 'bg-[#2563EB]'
                          }`}
                        />
                        {b.fullName} ({b.name}) · {b.salesCount} txns
                      </span>
                      <span className="font-bold tabular-nums shrink-0 text-[#0F172A] dark:text-white">
                        {formatMoney(b.revenueMinor, sym)} ({sharePct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#E2E8F0] dark:bg-slate-800 overflow-hidden">
                      <div
                        style={{ width: `${Math.max(4, sharePct)}%` }}
                        className={`h-full rounded-full ${
                          isCurrent
                            ? 'bg-gradient-to-r from-[#0D9488] to-[#14B8A6]'
                            : 'bg-gradient-to-r from-[#2563EB] to-[#3B82F6]'
                        }`}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {!isSuperAdmin && cashierLeaderboard.length > 0 && (
            <div className="space-y-2 border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
              {cashierLeaderboard.slice(0, 4).map((c) => {
                const sharePct =
                  revenueMinor > 0 ? Math.round((c.totalMinor / revenueMinor) * 100) : 0;
                return (
                  <div key={c.name} className="space-y-1 px-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#0F172A] dark:text-slate-200 truncate">
                        {c.name} · {c.count} sales
                      </span>
                      <span className="font-bold text-[#2563EB] dark:text-blue-400 tabular-nums shrink-0">
                        {formatMoney(c.totalMinor, sym)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#E2E8F0] dark:bg-slate-800 overflow-hidden">
                      <div
                        style={{ width: `${Math.max(4, sharePct)}%` }}
                        className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#0D9488]"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </CorporateChartCard>
    </div>
  );
});
