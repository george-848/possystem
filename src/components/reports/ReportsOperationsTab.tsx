import React, { memo } from 'react';
import { motion } from 'motion/react';
import { ShieldCheck } from 'lucide-react';
import { CORP_EASE } from '../AnalyticsPrimitives';
import { FeatureGate } from '../FeatureGate';
import { formatDateTime, formatMoney } from '../../lib/money';

export interface ReportsOperationsTabProps {
  currency: string;
  branchPerformance: any[];
  cashierPerformance: any[];
  suppliersCount: number;
  procurementAnalytics: any;
  filteredAuditLogs: any[];
}

export const ReportsOperationsTab = memo(function ReportsOperationsTab({
  currency,
  branchPerformance,
  cashierPerformance,
  suppliersCount,
  procurementAnalytics,
  filteredAuditLogs,
}: ReportsOperationsTabProps) {
  return (
    <motion.div
      key="operations"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.18, ease: CORP_EASE }}
    >
      <FeatureGate feature="advanced_analytics">
        <div className="space-y-3">
          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Branch Performance Comparison
              </h3>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                {branchPerformance.length} authorized branch(es)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200">
                    <th className="py-2.5 px-4">Branch</th>
                    <th className="py-2.5 px-4 text-right">Sales</th>
                    <th className="py-2.5 px-4 text-right">Avg Basket</th>
                    <th className="py-2.5 px-4 text-right">Net Revenue</th>
                    <th className="py-2.5 px-4 text-right">Gross Profit</th>
                    <th className="py-2.5 px-4 text-right">Margin %</th>
                    <th className="py-2.5 px-4 text-right">Expenses</th>
                    <th className="py-2.5 px-4 text-right">Net Operating</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {branchPerformance.map((bp) => (
                    <tr
                      key={bp.branchId}
                      className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-2.5 px-4 font-semibold text-[#172033] dark:text-slate-100">
                        {bp.branchName}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {bp.txCount}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatMoney(bp.avgBasketMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatMoney(bp.netRevenueMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                        {formatMoney(bp.grossProfitMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {bp.marginPct}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">
                        {formatMoney(bp.expensesMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-[#172033] dark:text-slate-100">
                        {formatMoney(bp.netOperatingMinor, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white mb-3">
                Cashier Productivity &amp; Shift Variance
              </h3>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs max-h-72 overflow-y-auto">
                {cashierPerformance.length === 0 ? (
                  <p className="py-6 text-center text-slate-600 dark:text-slate-300">
                    No cashier sales or shift activity in range.
                  </p>
                ) : (
                  cashierPerformance.map((c) => {
                    const avgTicket = c.count > 0 ? Math.round(c.totalMinor / c.count) : 0;
                    return (
                      <div key={c.uid} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-[#172033] dark:text-slate-100">
                            {c.name}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                            {c.count} txns · Avg {formatMoney(avgTicket, currency)} ·{' '}
                            {c.shiftsClosed} closed shift(s)
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <p className="font-semibold text-[#172033] dark:text-slate-100">
                            {formatMoney(c.totalMinor, currency)}
                          </p>
                          {c.shiftsClosed > 0 && (
                            <p
                              className={`text-[11px] ${
                                c.varianceMinor === 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              Variance: {c.varianceMinor > 0 ? '+' : ''}
                              {formatMoney(c.varianceMinor, currency)}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Procurement &amp; Supplier Spend
                </h3>
                <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                  {suppliersCount} suppliers
                </span>
              </div>
              <div className="grid grid-cols-3 divide-x divide-[#E2E8F0] dark:divide-slate-800 border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] rounded-xl text-xs">
                <div className="p-3">
                  <p className="text-slate-600 dark:text-slate-300">POs in Range</p>
                  <p className="text-base font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                    {procurementAnalytics.totalCount}
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-slate-600 dark:text-slate-300">Total Spend</p>
                  <p className="text-base font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                    {formatMoney(procurementAnalytics.totalPoValueMinor, currency)}
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-slate-600 dark:text-slate-300">Pending POs</p>
                  <p className="text-base font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                    {procurementAnalytics.pendingCount}
                  </p>
                </div>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                {procurementAnalytics.topSuppliers.length === 0 ? (
                  <p className="py-4 text-center text-slate-600 dark:text-slate-300">
                    No purchase orders match the current filters.
                  </p>
                ) : (
                  procurementAnalytics.topSuppliers.map((sup: any) => (
                    <div key={sup.name} className="py-2 flex items-center justify-between">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {sup.name} ({sup.count} POs)
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                        {formatMoney(sup.totalMinor, currency)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#16A34A]/10 dark:bg-emerald-950/50 w-7 h-7 text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="w-4 h-4" />
                </span>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Recent Security &amp; Operations Audit Trail ({filteredAuditLogs.length})
                </h3>
              </div>
            </div>
            <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs max-h-64 overflow-y-auto">
              {filteredAuditLogs.length === 0 ? (
                <p className="py-6 text-center text-slate-600 dark:text-slate-300">
                  No audit events match the current filters.
                </p>
              ) : (
                filteredAuditLogs.slice(0, 20).map((log) => (
                  <div key={log.logId} className="py-2 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#172033] dark:text-slate-100">
                        {log.action} · {log.resourceType}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                      {log.details || `${log.resourceType}:${log.resourceId}`}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </FeatureGate>
    </motion.div>
  );
});
