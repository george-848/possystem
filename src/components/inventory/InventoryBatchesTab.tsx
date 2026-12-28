import React, { memo } from 'react';
import { Plus } from 'lucide-react';
import { getBatchExpiryClassification } from '../../lib/batchExpiry';
import { formatMoney } from '../../lib/money';
import type { StockBatch } from '../../types/pos';

export interface BatchExpirySummary {
  expiredCount: number;
  expiringSoonCount: number;
  watchCount: number;
  atRiskCostMinor: number;
  atRiskUnits: number;
}

export interface InventoryBatchesTabProps {
  currencySymbol: string;
  branchBatches: StockBatch[];
  batchExpirySummary: BatchExpirySummary;
  canAdjust: boolean;
  canLogBatch: boolean;
  activeBatchId: string | null;
  writingOffBatchId: string | null;
  onSelectBatch: (batchId: string) => void;
  onOpenLogBatch: () => void;
  onWriteOffBatch: (batchId: string, batchNumber: string) => void;
}

export const InventoryBatchesTab = memo(function InventoryBatchesTab({
  currencySymbol: sym,
  branchBatches,
  batchExpirySummary,
  canAdjust,
  canLogBatch,
  activeBatchId,
  writingOffBatchId,
  onSelectBatch,
  onOpenLogBatch,
  onWriteOffBatch,
}: InventoryBatchesTabProps) {
  return (
    <div className="space-y-3">
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800">
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Expired Batches
          </p>
          <p
            className={`text-lg font-bold tabular-nums mt-0.5 ${
              batchExpirySummary.expiredCount > 0
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-[#2563EB] dark:text-blue-400'
            }`}
          >
            {batchExpirySummary.expiredCount}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">Active expired lots</p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Expiring ≤ 30 Days
          </p>
          <p className="text-lg font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
            {batchExpirySummary.expiringSoonCount}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">FEFO dispatch priority</p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Watch Window (≤ 90d)
          </p>
          <p className="text-lg font-bold text-[#2563EB] dark:text-blue-400 tabular-nums mt-0.5">
            {batchExpirySummary.watchCount}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">Monitor rotation</p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            At-Risk Value (≤ 30d + Exp)
          </p>
          <p className="text-lg font-bold text-[#0F172A] dark:text-white tabular-nums mt-0.5">
            {formatMoney(batchExpirySummary.atRiskCostMinor, sym)}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
            {batchExpirySummary.atRiskUnits} unit(s) at risk
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 flex flex-wrap items-center justify-between gap-2.5">
        <p className="text-xs text-[#64748B] dark:text-slate-400">
          Showing{' '}
          <strong className="tabular-nums text-[#0F172A] dark:text-white">
            {branchBatches.length}
          </strong>{' '}
          expiry-tracked lot(s) sorted FEFO
        </p>
        {canLogBatch && (
          <button
            type="button"
            onClick={onOpenLogBatch}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm transition-all whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Log Batch
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium">Product · SKU</th>
                <th className="text-left px-4 py-2.5 font-medium">Batch #</th>
                <th className="text-left px-4 py-2.5 font-medium">Mfg Date</th>
                <th className="text-left px-4 py-2.5 font-medium">Expiry (FEFO)</th>
                <th className="text-left px-4 py-2.5 font-medium">Health</th>
                <th className="text-right px-4 py-2.5 font-medium">Remaining / Initial</th>
                <th className="text-right px-4 py-2.5 font-medium">Cost Value</th>
                <th className="text-right px-4 py-2.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {branchBatches.map((batch) => {
                const cls = getBatchExpiryClassification(batch.expiryDate);
                const valMinor = batch.quantityRemaining * batch.costPriceMinor;
                const healthClass =
                  batch.status === 'written_off'
                    ? 'text-slate-500 dark:text-slate-400'
                    : cls.health === 'expired'
                      ? 'text-rose-700 dark:text-rose-400 font-semibold'
                      : cls.health === 'expiring_soon'
                        ? 'text-amber-700 dark:text-amber-400 font-semibold'
                        : cls.health === 'watch'
                          ? 'text-indigo-700 dark:text-indigo-400 font-medium'
                          : 'text-emerald-700 dark:text-emerald-400 font-medium';

                const isBatchActive =
                  writingOffBatchId === batch.batchId || activeBatchId === batch.batchId;
                return (
                  <tr
                    key={batch.batchId}
                    data-active={isBatchActive ? 'true' : undefined}
                    aria-selected={isBatchActive}
                    onClick={() => onSelectBatch(batch.batchId)}
                    className="cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {batch.productName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {batch.sku || batch.productId}
                        {batch.supplierName ? ` · ${batch.supplierName}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-800 dark:text-slate-200">
                      {batch.batchNumber}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400">
                      {batch.manufactureDate || '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-800 dark:text-slate-200">
                      {batch.expiryDate}
                    </td>
                    <td className={`px-4 py-2.5 ${healthClass}`}>
                      {batch.status === 'written_off'
                        ? 'Written off'
                        : batch.status === 'depleted'
                          ? 'Depleted'
                          : cls.label}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-800 dark:text-slate-200">
                      {batch.quantityRemaining} / {batch.quantityInitial}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-900 dark:text-slate-100">
                      {formatMoney(valMinor, sym)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {canAdjust && batch.status === 'active' && batch.quantityRemaining > 0 ? (
                        <button
                          type="button"
                          disabled={writingOffBatchId === batch.batchId}
                          onClick={() => onWriteOffBatch(batch.batchId, batch.batchNumber)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 disabled:opacity-50"
                        >
                          {writingOffBatchId === batch.batchId ? 'Writing Off...' : 'Write Off'}
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500 capitalize">
                          {batch.status.replace('_', ' ')}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {branchBatches.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    No tracked expiry batches for this branch yet. Log a batch to track FEFO and
                    pre-expiry alerts.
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
