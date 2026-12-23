import React, { memo } from 'react';
import { motion } from 'motion/react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AnimatedCounter,
  CORP_EASE,
  CorporateChartTooltip,
  SwingIndicator,
} from '../AnalyticsPrimitives';
import { formatMoney } from '../../lib/money';

export interface ReportsFinancialTabProps {
  currency: string;
  taxLabel: string;
  taxInclusive: boolean;
  chartGridStroke: string;
  chartAxisTick: any;
  financialSummary: any;
  prevFinancialSummary: any;
  timelineSeries: any[];
  filteredExpensesCount: number;
  expenseByCategory: any[];
  filteredCashSessions: any[];
  branchMap: Map<string, string>;
}

export const ReportsFinancialTab = memo(function ReportsFinancialTab({
  currency,
  taxLabel,
  taxInclusive,
  chartGridStroke,
  chartAxisTick,
  financialSummary,
  prevFinancialSummary,
  timelineSeries,
  filteredExpensesCount,
  expenseByCategory,
  filteredCashSessions,
  branchMap,
}: ReportsFinancialTabProps) {
  return (
    <motion.div
      key="financial"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.18, ease: CORP_EASE }}
      className="space-y-3"
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] dark:divide-slate-800">
        <div className="p-4">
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
            />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
            After customer refunds
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Gross Margin
          </p>
          <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-1">
            {financialSummary.grossMarginPct}%
          </p>
          <div className="mt-1">
            <SwingIndicator
              current={financialSummary.grossProfitMinor}
              previous={prevFinancialSummary.grossProfitMinor}
            />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
            {formatMoney(financialSummary.grossProfitMinor, currency)} profit ex-tax
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Expense Ratio
          </p>
          <p className="text-xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-1">
            {financialSummary.expenseRatioPct}%
          </p>
          <div className="mt-1">
            <SwingIndicator
              current={financialSummary.expensesMinor}
              previous={prevFinancialSummary.expensesMinor}
              inverse
            />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
            {formatMoney(financialSummary.expensesMinor, currency)} spend
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Net Operating Result
          </p>
          <p
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              financialSummary.netOperatingResultMinor >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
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
            />
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
            {financialSummary.netMarginPct}% net operating margin
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white mb-1">
            Revenue vs COGS &amp; Operating Expenses
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300 mb-4">
            Period profitability comparison
          </p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <AreaChart data={timelineSeries}>
                <defs>
                  <linearGradient id="finRevGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563EB" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="finCogsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0D9488" stopOpacity={0.26} />
                    <stop offset="95%" stopColor="#0D9488" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="finExpGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.02} />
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
                  fill="url(#finRevGrad)"
                  strokeWidth={2.5}
                />
                <Area
                  type="monotone"
                  dataKey="cogs"
                  name={`COGS (${currency})`}
                  stroke="#0D9488"
                  fill="url(#finCogsGrad)"
                  strokeWidth={2.25}
                />
                <Area
                  type="monotone"
                  dataKey="expenses"
                  name={`Expenses (${currency})`}
                  stroke="#F59E0B"
                  fill="url(#finExpGrad)"
                  strokeWidth={1.75}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white mb-1">
            Expenses by Category
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300 mb-4 font-mono">
            {filteredExpensesCount} voucher(s) matched
          </p>
          {expenseByCategory.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-600 dark:text-slate-300">
              No expenses match the current filters.
            </p>
          ) : (
            <div className="space-y-3">
              {expenseByCategory.map((ex, idx) => (
                <div key={ex.category} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {ex.category} ({ex.count})
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(ex.amountMinor, currency)} ({ex.sharePct}%)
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
                        width: `${Math.max(4, ex.sharePct)}%`,
                        backgroundColor: ex.hex,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-2.5">
          <div className="border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Income, Cost &amp; Net Operating Statement
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Separates Gross Revenue, Refunds, {taxLabel} (
              {taxInclusive ? 'extracted from selling price' : 'added at checkout'}), COGS, and
              Expenses.
            </p>
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
            {[
              [
                'Gross Sales Revenue',
                financialSummary.grossRevenueMinor,
                'text-[#172033] dark:text-slate-100',
              ],
              [
                'Less: Customer Refunds Processed',
                -financialSummary.refundsMinor,
                'text-rose-700 dark:text-rose-400',
              ],
              [
                'Net Sales Revenue',
                financialSummary.netRevenueMinor,
                'text-[#172033] dark:text-slate-100 font-semibold',
              ],
              [
                `Less: Tax Liability (${taxLabel})`,
                -financialSummary.taxMinor,
                'text-slate-600 dark:text-slate-300',
              ],
              [
                'Less: Cost of Goods Sold (COGS)',
                -financialSummary.cogsMinor,
                'text-slate-600 dark:text-slate-300',
              ],
              [
                'Gross Profit (Net Revenue − Tax − COGS)',
                financialSummary.grossProfitMinor,
                'text-emerald-700 dark:text-emerald-400 font-bold',
              ],
              [
                'Less: Operating Expenses',
                -financialSummary.expensesMinor,
                'text-rose-700 dark:text-rose-400',
              ],
              [
                'Net Operating Result',
                financialSummary.netOperatingResultMinor,
                'text-[#172033] dark:text-white font-bold text-sm',
              ],
            ].map(([label, val, cls]) => (
              <div key={String(label)} className="py-2.5 flex items-center justify-between">
                <span className="text-slate-700 dark:text-slate-200">{label}</span>
                <span className={`font-mono tabular-nums ${cls}`}>
                  {formatMoney(Number(val), currency)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
          <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Cash Register Shift Reconciliation ({filteredCashSessions.length})
            </h3>
            <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
              Expected vs actual close
            </span>
          </div>
          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200 z-10">
                <tr>
                  <th className="py-2 px-4">Cashier · Branch</th>
                  <th className="py-2 px-4">Status</th>
                  <th className="py-2 px-4 text-right">Expected</th>
                  <th className="py-2 px-4 text-right">Actual</th>
                  <th className="py-2 px-4 text-right">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {filteredCashSessions.slice(0, 25).map((cs) => {
                  const diff = cs.differenceMinor || 0;
                  return (
                    <tr
                      key={cs.sessionId}
                      className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <p className="font-semibold text-[#172033] dark:text-slate-100">
                          {cs.cashierName || cs.cashierId}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          {branchMap.get(cs.branchId) || cs.branchId}
                        </p>
                      </td>
                      <td className="py-2.5 px-4 capitalize text-slate-700 dark:text-slate-200">
                        {cs.status}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        <div>{formatMoney(cs.expectedClosingBalanceMinor, currency)}</div>
                        {cs.cashWithdrawalsMinor > 0 && (
                          <div className="text-[10px] text-rose-600 dark:text-rose-400">
                            Withdrawals/Exp: -{formatMoney(cs.cashWithdrawalsMinor, currency)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {cs.actualClosingBalanceMinor !== undefined
                          ? formatMoney(cs.actualClosingBalanceMinor, currency)
                          : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${
                          diff === 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {cs.status === 'open'
                          ? 'Open'
                          : `${diff > 0 ? '+' : ''}${formatMoney(diff, currency)}`}
                      </td>
                    </tr>
                  );
                })}
                {filteredCashSessions.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-600 dark:text-slate-300">
                      No cash shifts match the current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </motion.div>
  );
});
