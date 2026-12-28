import React, { memo } from 'react';
import { Link } from 'react-router-dom';
import { BarChart2, Clock, CreditCard, Package } from 'lucide-react';
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CorporateChartCard, CorporateChartTooltip } from '../AnalyticsPrimitives';
import { EmptyState } from '../ui/EnterprisePrimitives';
import { formatMoney } from '../../lib/money';

export interface TopSellingProductItem {
  productId: string;
  name: string;
  sku: string;
  unitsSold: number;
  revenueMinor: number;
  imageUrl?: string | null;
}

export interface PaymentMixItem {
  method: string;
  label: string;
  count: number;
  value: number;
  pct: number;
  hex: string;
}

export interface HourlyTrafficPoint {
  label: string;
  revenue: number;
  txCount: number;
}

export interface DashboardPerformanceBreakdownsProps {
  currencySymbol: string;
  topSellingProducts: TopSellingProductItem[];
  topProductMaxRevenue: number;
  paymentMixData: PaymentMixItem[];
  emptyPieFill: string;
  totalSalesCount: number;
  hourlyTrafficData: HourlyTrafficPoint[];
  peakHourEntry: HourlyTrafficPoint;
  chartGridStroke: string;
  chartAxisTick: Record<string, string | number>;
  compactAxisNumber: (value: number) => string;
}

export const DashboardPerformanceBreakdowns = memo(function DashboardPerformanceBreakdowns({
  currencySymbol: sym,
  topSellingProducts,
  topProductMaxRevenue,
  paymentMixData,
  emptyPieFill,
  totalSalesCount,
  hourlyTrafficData,
  peakHourEntry,
  chartGridStroke,
  chartAxisTick,
  compactAxisNumber,
}: DashboardPerformanceBreakdownsProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* C. Top Selling Products */}
      <CorporateChartCard
        className="lg:col-span-5"
        accentTone="violet"
        kicker="Top Products"
        icon={
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] text-white shadow-sm shadow-violet-600/25 flex items-center justify-center shrink-0">
            <Package className="w-4 h-4" />
          </span>
        }
        title="Top Selling Products"
        subtitle="Top items by units sold"
        rightSlot={
          <Link
            to="/products"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-xs font-semibold text-[#0F172A] dark:text-white"
          >
            <Package className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
            Catalog
          </Link>
        }
      >
        <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 flex-1">
          {topSellingProducts.length === 0 ? (
            <EmptyState
              icon={<Package className="w-5 h-5" />}
              title="No product sales recorded"
              description="Completed POS checkouts in this date range will rank top products automatically."
            />
          ) : (
            topSellingProducts.map((prod, idx) => {
              const shareWidth = Math.max(
                6,
                Math.round((prod.revenueMinor / topProductMaxRevenue) * 100)
              );
              const rankTone =
                idx === 0
                  ? 'bg-gradient-to-br from-amber-500 to-amber-600 text-white shadow-amber-500/20'
                  : idx === 1
                    ? 'bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white shadow-blue-600/20'
                    : idx === 2
                      ? 'bg-gradient-to-br from-[#0D9488] to-[#0F766E] text-white shadow-teal-600/20'
                      : 'bg-slate-100 dark:bg-slate-800 text-[#475569] dark:text-slate-300';
              return (
                <div
                  key={prod.productId}
                  className="px-4 py-2.5 space-y-1.5 hover:bg-[#EFF6FF]/50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-md text-[11px] font-mono font-bold flex items-center justify-center shrink-0 shadow-2xs ${rankTone}`}
                      >
                        {idx + 1}
                      </span>
                      {prod.imageUrl ? (
                        <img
                          src={prod.imageUrl}
                          alt={prod.name}
                          className="w-9 h-9 rounded-lg object-cover border border-[#E2E8F0] dark:border-slate-700 shrink-0 bg-white"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800/60 flex items-center justify-center text-violet-600 dark:text-violet-400 shrink-0">
                          <Package className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[#0F172A] dark:text-white truncate">
                          {prod.name}
                        </p>
                        <p className="text-[11px] font-mono text-[#64748B] dark:text-slate-400 truncate">
                          SKU {prod.sku} · {prod.unitsSold.toLocaleString()} units sold
                        </p>
                      </div>
                    </div>
                    <span className="tabular-nums text-xs font-bold text-[#0F172A] dark:text-white shrink-0">
                      {formatMoney(prod.revenueMinor, sym)}
                    </span>
                  </div>
                  <div className="pl-9">
                    <div className="h-1 w-full rounded-full bg-[#E2E8F0] dark:bg-slate-800 overflow-hidden">
                      <div
                        style={{ width: `${shareWidth}%` }}
                        className="h-full rounded-full bg-gradient-to-r from-[#7C3AED] to-[#2563EB]"
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </CorporateChartCard>

      {/* Payment Method Mix */}
      <CorporateChartCard
        className="lg:col-span-4"
        accentTone="emerald"
        kicker="Payments"
        title="Payment Method Mix"
        subtitle="Sales by payment type"
        icon={
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#16A34A] to-[#15803D] text-white shadow-sm shadow-emerald-600/25 flex items-center justify-center shrink-0">
            <CreditCard className="w-4 h-4" />
          </span>
        }
        rightSlot={
          <Link
            to="/reports"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-xs font-semibold text-[#0F172A] dark:text-white"
          >
            <BarChart2 className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" />
            Reports
          </Link>
        }
      >
        <div className="p-4 flex flex-col sm:flex-row items-center gap-4 flex-1">
          <div className="w-36 h-36 shrink-0 relative">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <PieChart>
                <Pie
                  data={
                    paymentMixData.length > 0
                      ? paymentMixData
                      : [{ label: 'No Sales', value: 1, hex: emptyPieFill }]
                  }
                  dataKey="value"
                  nameKey="label"
                  innerRadius={44}
                  outerRadius={62}
                  paddingAngle={paymentMixData.length > 1 ? 3 : 0}
                >
                  {(paymentMixData.length > 0
                    ? paymentMixData
                    : [{ label: 'No Sales', value: 1, hex: emptyPieFill }]
                  ).map((entry) => (
                    <Cell key={entry.label} fill={entry.hex} stroke="none" />
                  ))}
                </Pie>
                {paymentMixData.length > 0 && (
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                )}
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-white">
                {totalSalesCount}
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                txns
              </span>
            </div>
          </div>

          <div className="flex-1 w-full space-y-2.5">
            {paymentMixData.length === 0 ? (
              <p className="text-xs text-[#64748B] dark:text-slate-400">
                No completed transactions in the selected range yet.
              </p>
            ) : (
              paymentMixData.map((pm) => (
                <div key={pm.method} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#0F172A] dark:text-slate-200 inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: pm.hex }}
                      />
                      {pm.label}
                      <span className="font-normal text-[#64748B]">({pm.count})</span>
                    </span>
                    <span className="font-bold text-[#0F172A] dark:text-white tabular-nums">
                      {pm.pct}%
                    </span>
                  </div>
                  <div className="h-2 w-full bg-[#E2E8F0] dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      style={{ width: `${Math.max(4, pm.pct)}%`, backgroundColor: pm.hex }}
                      className="h-full rounded-full"
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </CorporateChartCard>

      {/* Peak Operating Hours */}
      <CorporateChartCard
        className="lg:col-span-3"
        accentTone="amber"
        kicker="Busiest Hours"
        title="Peak Operating Hours"
        subtitle="Sales by hour"
        icon={
          <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-white shadow-sm shadow-amber-500/25 flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" />
          </span>
        }
        footer={
          <div className="flex items-center justify-between tabular-nums">
            <span className="text-[#475569] dark:text-slate-400">Peak Window</span>
            <span className="font-bold text-[#0F172A] dark:text-white">
              {peakHourEntry.txCount > 0
                ? `${peakHourEntry.label} (${peakHourEntry.txCount} txns)`
                : 'No traffic yet'}
            </span>
          </div>
        }
      >
        <div className="p-4 h-56 flex-1">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <ComposedChart data={hourlyTrafficData}>
              <defs>
                <linearGradient id="hourlyTealGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0D9488" stopOpacity={0.32} />
                  <stop offset="95%" stopColor="#0D9488" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
              <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
              <YAxis
                tick={chartAxisTick}
                tickFormatter={compactAxisNumber}
                axisLine={false}
                tickLine={false}
                width={36}
              />
              <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
              <Area
                type="monotone"
                dataKey="revenue"
                name={`Revenue (${sym})`}
                stroke="#0D9488"
                fill="url(#hourlyTealGrad)"
                strokeWidth={2.25}
              />
              <Bar
                dataKey="txCount"
                name="Receipts"
                fill="#2563EB"
                radius={[3, 3, 0, 0]}
                barSize={8}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </CorporateChartCard>
    </div>
  );
});
