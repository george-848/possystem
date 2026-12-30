import React, { memo } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import {
  AnimatedCounter,
  CorporateChartTooltip,
  SwingIndicator,
} from '../AnalyticsPrimitives';
import {
  formatPaymentMethodLabel,
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
} from '../../lib/paymentBreakdown';
import { formatDateTime, formatMoney } from '../../lib/money';

export interface ReportsSalesTabProps {
  currency: string;
  currencyCode: string;
  taxLabel: string;
  taxInclusive: boolean;
  chartGridStroke: string;
  chartAxisTick: any;
  emptyPieFill: string;
  financialSummary: any;
  prevFinancialSummary: any;
  hourlyTrafficData: any[];
  paymentMethodAnalytics: any[];
  filteredSales: any[];
  filteredCustomers: any[];
  filteredRefunds: any[];
  branchMap: Map<string, string>;
}

export const ReportsSalesTab = memo(function ReportsSalesTab({
  currency,
  currencyCode,
  taxLabel,
  taxInclusive,
  chartGridStroke,
  chartAxisTick,
  emptyPieFill,
  financialSummary,
  prevFinancialSummary,
  hourlyTrafficData,
  paymentMethodAnalytics,
  filteredSales,
  filteredCustomers,
  filteredRefunds,
  branchMap,
}: ReportsSalesTabProps) {
  return (
    <div key="sales" className="space-y-3 enterprise-fade-up">
      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] dark:divide-slate-800">
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Receipts</p>
          <p className="text-xl font-bold text-[#0F172A] dark:text-white tabular-nums mt-1">
            <AnimatedCounter
              value={financialSummary.salesCount}
              formatter={(v) => Math.round(v).toLocaleString()}
            />
          </p>
          <div className="mt-1">
            <SwingIndicator
              current={financialSummary.salesCount}
              previous={prevFinancialSummary.salesCount}
              suffix=""
            />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            {financialSummary.totalItemsSold} units sold
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Gross Revenue
          </p>
          <p className="text-xl font-bold text-[#0F172A] dark:text-white tabular-nums mt-1">
            <AnimatedCounter
              value={financialSummary.grossRevenueMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <div className="mt-1">
            <SwingIndicator
              current={financialSummary.grossRevenueMinor}
              previous={prevFinancialSummary.grossRevenueMinor}
              suffix=""
            />
          </div>
          <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
            Net {formatMoney(financialSummary.netRevenueMinor, currency)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Avg Order Value
          </p>
          <p className="text-xl font-bold text-[#0F172A] dark:text-white tabular-nums mt-1">
            <AnimatedCounter
              value={financialSummary.aovMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <div className="mt-1">
            <SwingIndicator
              current={financialSummary.aovMinor}
              previous={prevFinancialSummary.aovMinor}
              suffix=""
            />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            {financialSummary.avgItemsPerSale} items / receipt
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Discounts Granted
          </p>
          <p className="text-xl font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-1">
            <AnimatedCounter
              value={financialSummary.discountsMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 tabular-nums">
            {financialSummary.discountRatePct}% of subtotal
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            {taxLabel} ({taxInclusive ? 'Incl.' : 'Excl.'})
          </p>
          <p className="text-xl font-bold text-[#0F172A] dark:text-white tabular-nums mt-1">
            <AnimatedCounter
              value={financialSummary.taxMinor}
              formatter={(v) => formatMoney(Math.round(v), currency)}
            />
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 tabular-nums">
            {financialSummary.refundsCount} refund(s)
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Gross Profit
          </p>
          <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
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
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            {financialSummary.grossMarginPct}% margin
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                Peak Shopping Hours &amp; Revenue Density
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Hourly receipt volume (bars) vs revenue ({currencyCode} line)
              </p>
            </div>
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 text-[#2563EB] dark:text-blue-400">
              <BarChart3 className="w-4 h-4" />
            </span>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <ComposedChart data={hourlyTrafficData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                <YAxis
                  yAxisId="left"
                  allowDecimals={false}
                  tick={chartAxisTick}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={chartAxisTick}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                <Bar
                  yAxisId="left"
                  dataKey="txCount"
                  name="Transactions"
                  fill="#0284C7"
                  fillOpacity={0.85}
                  radius={[4, 4, 0, 0]}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="revenue"
                  name={`Revenue (${currency})`}
                  stroke="#16A34A"
                  strokeWidth={2.25}
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Payment Method Mix</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mb-3">
              Tender share across {filteredSales.length} receipts
            </p>
            <div className="h-44 relative">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <PieChart>
                  <Pie
                    data={
                      paymentMethodAnalytics.length > 0
                        ? paymentMethodAnalytics
                        : [{ label: 'No Sales', amount: 1, hex: emptyPieFill }]
                    }
                    dataKey="amount"
                    nameKey="label"
                    innerRadius={44}
                    outerRadius={66}
                    paddingAngle={paymentMethodAnalytics.length > 1 ? 3 : 0}
                  >
                    {(paymentMethodAnalytics.length > 0
                      ? paymentMethodAnalytics
                      : [{ label: 'No Sales', amount: 1, hex: emptyPieFill }]
                    ).map((entry) => (
                      <Cell key={entry.label} fill={entry.hex} stroke="none" />
                    ))}
                  </Pie>
                  {paymentMethodAnalytics.length > 0 && (
                    <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                  )}
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-sm font-bold text-[#0F172A] dark:text-white tabular-nums">
                  {filteredSales.length}
                </span>
                <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                  receipts
                </span>
              </div>
            </div>
          </div>
          <div className="space-y-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
            {paymentMethodAnalytics.length === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-300 text-center py-2">
                No sales in range.
              </p>
            ) : (
              paymentMethodAnalytics.map((pm) => (
                <div key={pm.method} className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: pm.hex }}
                    />
                    {pm.label} ({pm.count})
                  </span>
                  <span className="tabular-nums font-semibold text-[#0F172A] dark:text-slate-100">
                    {formatMoney(pm.amountMinor, currency)} ({pm.sharePct}%)
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Top Customers */}
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
          <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Top Customers ({filteredCustomers.length})
            </h3>
            <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
              Lifetime branch spend
            </span>
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-64 overflow-y-auto text-xs">
            {filteredCustomers.length === 0 ? (
              <p className="py-8 text-center text-slate-600 dark:text-slate-300">
                No customer profiles match the current filters.
              </p>
            ) : (
              filteredCustomers.slice(0, 12).map((c) => (
                <div
                  key={c.customerId}
                  className="px-5 py-2.5 flex items-center justify-between hover:bg-[#F8FAFC]/60 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div>
                    <p className="font-semibold text-[#0F172A] dark:text-slate-100">{c.fullName}</p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      {c.transactionCount} visit(s)
                      {c.phone ? ` · ${c.phone}` : ''}
                    </p>
                  </div>
                  <span className="tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatMoney(c.totalPurchasesMinor, currency)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Customer Refunds Ledger */}
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
          <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Refunds &amp; Returns ({filteredRefunds.length})
            </h3>
            <span className="text-xs tabular-nums text-rose-700 dark:text-rose-400 font-semibold">
              {formatMoney(financialSummary.refundsMinor, currency)}
            </span>
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-64 overflow-y-auto text-xs">
            {filteredRefunds.length === 0 ? (
              <p className="py-8 text-center text-slate-600 dark:text-slate-300">
                No refunds match the current filters.
              </p>
            ) : (
              filteredRefunds.slice(0, 15).map((r) => (
                <div
                  key={r.refundId}
                  className="px-5 py-2.5 flex items-center justify-between gap-2 hover:bg-[#F8FAFC]/60 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-mono font-semibold text-[#0F172A] dark:text-slate-100 truncate">
                      {r.refundNumber} · {r.transactionNumber || r.saleId}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                      {r.reason} · {r.refundMethod.replace('_', ' ')} · {r.status}
                    </p>
                  </div>
                  <span className="tabular-nums font-semibold text-rose-700 dark:text-rose-400 shrink-0">
                    -{formatMoney(r.refundTotalMinor, currency)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Audited Sales Ledger */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
            Audited Sales Ledger ({filteredSales.length})
          </h3>
          <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
            Showing latest 60 receipts
          </span>
        </div>
        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200 z-10">
              <tr>
                <th className="py-2.5 px-4">Receipt #</th>
                <th className="py-2.5 px-4">Branch</th>
                <th className="py-2.5 px-4">Cashier · Customer</th>
                <th className="py-2.5 px-4">Method · Status</th>
                <th className="py-2.5 px-4 text-right">Items</th>
                <th className="py-2.5 px-4 text-right">Discount</th>
                <th className="py-2.5 px-4 text-right">Tax</th>
                <th className="py-2.5 px-4 text-right">Total</th>
                <th className="py-2.5 px-4 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {filteredSales.slice(0, 60).map((s) => (
                <tr
                  key={s.saleId}
                  className="hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <td className="py-2.5 px-4 font-mono font-semibold text-[#0F172A] dark:text-slate-100">
                    {s.transactionNumber}
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                    {branchMap.get(s.branchId) || s.branchId}
                  </td>
                  <td className="py-2.5 px-4 text-slate-800 dark:text-slate-200">
                    {s.cashierName || 'Staff'} ·{' '}
                    <span className="text-slate-600 dark:text-slate-300">
                      {s.customerName || 'Walk-in'}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                    {(() => {
                      const breakdown = getSalePaymentBreakdown(s);
                      const summary = formatSalePaymentSummary(s);
                      return (
                        <span
                          title={
                            breakdown.length > 1
                              ? breakdown
                                  .map(
                                    (e) =>
                                      `${formatPaymentMethodLabel(e.method)}: ${formatMoney(e.amountMinor, currency)}`
                                  )
                                  .join(' · ')
                              : undefined
                          }
                        >
                          {summary}
                        </span>
                      );
                    })()} ·{' '}
                    <span
                      className={
                        s.saleStatus === 'completed'
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-amber-700 dark:text-amber-400 font-semibold'
                      }
                    >
                      {s.saleStatus.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums text-slate-800 dark:text-slate-200">
                    {s.itemCount}
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums text-amber-700 dark:text-amber-400">
                    {formatMoney(s.discountMinor, currency)}
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                    {formatMoney(s.taxMinor, currency)}
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums font-bold text-[#0F172A] dark:text-slate-100">
                    {formatMoney(s.totalMinor, currency)}
                  </td>
                  <td className="py-2.5 px-4 text-right text-slate-600 dark:text-slate-300 tabular-nums">
                    {formatDateTime(s.createdAt)}
                  </td>
                </tr>
              ))}
              {filteredSales.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-600 dark:text-slate-300">
                    No completed sales match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
});
