import React from 'react';
import { motion } from 'motion/react';
import { formatMoney } from '../../lib/money';

export interface AgingBuckets {
  current0To30Minor: number;
  days31To60Minor: number;
  days61To90Minor: number;
  days90PlusMinor: number;
  totalMinor: number;
  oldestDays: number;
}

export interface ArAgingRow {
  customerId: string;
  customerName: string;
  branchId: string;
  oldestSaleNumber?: string;
  buckets: AgingBuckets;
}

export interface ApAgingRow {
  supplierId: string;
  supplierName: string;
  openPoCount: number;
  oldestPurchaseNumber?: string;
  nearestDueDate?: string;
  buckets: AgingBuckets;
}

export interface ReportsAgingTabProps {
  currency: string;
  branchMap: Map<string, string>;
  arAgingReport: {
    totals: AgingBuckets;
    rows: ArAgingRow[];
  };
  apAgingReport: {
    totals: AgingBuckets;
    rows: ApAgingRow[];
  };
  ease: readonly [number, number, number, number];
}

export function ReportsAgingTab({
  currency,
  branchMap,
  arAgingReport,
  apAgingReport,
  ease,
}: ReportsAgingTabProps) {
  return (
    <motion.div
      key="aging"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.18, ease }}
      className="space-y-3"
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Accounts Receivable (AR) Aging
            </h3>
            <span className="text-xs font-mono tabular-nums font-bold text-rose-700 dark:text-rose-400">
              {formatMoney(arAgingReport.totals.totalMinor, currency)}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
              <p className="text-[11px] text-slate-600 dark:text-slate-300">0–30 Days</p>
              <p className="font-mono tabular-nums font-bold text-[#172033] dark:text-white mt-0.5">
                {formatMoney(arAgingReport.totals.current0To30Minor, currency)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
              <p className="text-[11px] text-slate-600 dark:text-slate-300">31–60 Days</p>
              <p className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                {formatMoney(arAgingReport.totals.days31To60Minor, currency)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
              <p className="text-[11px] text-slate-600 dark:text-slate-300">61–90 Days</p>
              <p className="font-mono tabular-nums font-bold text-orange-700 dark:text-orange-400 mt-0.5">
                {formatMoney(arAgingReport.totals.days61To90Minor, currency)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/70">
              <p className="text-[11px] text-rose-800 dark:text-rose-200">90+ Days</p>
              <p className="font-mono tabular-nums font-bold text-[#DC2626] dark:text-red-400 mt-0.5">
                {formatMoney(arAgingReport.totals.days90PlusMinor, currency)}
              </p>
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Accounts Payable (AP) Aging
            </h3>
            <span className="text-xs font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
              {formatMoney(apAgingReport.totals.totalMinor, currency)}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
              <p className="text-[11px] text-slate-600 dark:text-slate-300">0–30 Days</p>
              <p className="font-mono tabular-nums font-bold text-[#172033] dark:text-white mt-0.5">
                {formatMoney(apAgingReport.totals.current0To30Minor, currency)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
              <p className="text-[11px] text-slate-600 dark:text-slate-300">31–60 Days</p>
              <p className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                {formatMoney(apAgingReport.totals.days31To60Minor, currency)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
              <p className="text-[11px] text-slate-600 dark:text-slate-300">61–90 Days</p>
              <p className="font-mono tabular-nums font-bold text-orange-700 dark:text-orange-400 mt-0.5">
                {formatMoney(apAgingReport.totals.days61To90Minor, currency)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/70">
              <p className="text-[11px] text-rose-800 dark:text-rose-200">90+ Days</p>
              <p className="font-mono tabular-nums font-bold text-[#DC2626] dark:text-red-400 mt-0.5">
                {formatMoney(apAgingReport.totals.days90PlusMinor, currency)}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-2.5 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between">
          <h4 className="text-xs font-bold text-[#172033] dark:text-white">
            Customer Receivables Breakdown ({arAgingReport.rows.length})
          </h4>
          <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
            FIFO Settlement Aging
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 font-semibold">
              <tr>
                <th className="py-2 px-4">Customer</th>
                <th className="py-2 px-4">Oldest Ref</th>
                <th className="py-2 px-4 text-right">0–30d</th>
                <th className="py-2 px-4 text-right">31–60d</th>
                <th className="py-2 px-4 text-right">61–90d</th>
                <th className="py-2 px-4 text-right">90+d</th>
                <th className="py-2 px-4 text-right">Total Owed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {arAgingReport.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-600 dark:text-slate-300">
                    No open customer credit balances.
                  </td>
                </tr>
              ) : (
                arAgingReport.rows.map((r) => (
                  <tr
                    key={r.customerId}
                    className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-2 px-4 font-semibold text-[#172033] dark:text-white">
                      {r.customerName}
                      <p className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                        {branchMap.get(r.branchId) || r.branchId}
                      </p>
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-600 dark:text-slate-300">
                      {r.oldestSaleNumber || 'Account'} ({r.buckets.oldestDays}d)
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums">
                      {formatMoney(r.buckets.current0To30Minor, currency)}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {formatMoney(r.buckets.days31To60Minor, currency)}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-orange-700 dark:text-orange-400">
                      {formatMoney(r.buckets.days61To90Minor, currency)}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-[#DC2626] dark:text-red-400">
                      {formatMoney(r.buckets.days90PlusMinor, currency)}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums font-bold text-[#172033] dark:text-white">
                      {formatMoney(r.buckets.totalMinor, currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-2.5 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between">
          <h4 className="text-xs font-bold text-[#172033] dark:text-white">
            Supplier Payables Breakdown ({apAgingReport.rows.length})
          </h4>
          <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
            Open Purchase Orders
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 font-semibold">
              <tr>
                <th className="py-2 px-4">Supplier</th>
                <th className="py-2 px-4">Oldest PO / Due</th>
                <th className="py-2 px-4 text-right">0–30d</th>
                <th className="py-2 px-4 text-right">31–60d</th>
                <th className="py-2 px-4 text-right">61–90d</th>
                <th className="py-2 px-4 text-right">90+d</th>
                <th className="py-2 px-4 text-right">Total Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {apAgingReport.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-600 dark:text-slate-300">
                    No open supplier payable balances.
                  </td>
                </tr>
              ) : (
                apAgingReport.rows.map((r) => (
                  <tr
                    key={r.supplierId}
                    className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-2 px-4 font-semibold text-[#172033] dark:text-white">
                      {r.supplierName}
                      <p className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                        {r.openPoCount} open PO(s)
                      </p>
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-600 dark:text-slate-300">
                      {r.oldestPurchaseNumber || 'PO'} ({r.buckets.oldestDays}d)
                      {r.nearestDueDate ? ` · Due ${r.nearestDueDate}` : ''}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums">
                      {formatMoney(r.buckets.current0To30Minor, currency)}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {formatMoney(r.buckets.days31To60Minor, currency)}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-orange-700 dark:text-orange-400">
                      {formatMoney(r.buckets.days61To90Minor, currency)}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-[#DC2626] dark:text-red-400">
                      {formatMoney(r.buckets.days90PlusMinor, currency)}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums font-bold text-[#172033] dark:text-white">
                      {formatMoney(r.buckets.totalMinor, currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </motion.div>
  );
}
