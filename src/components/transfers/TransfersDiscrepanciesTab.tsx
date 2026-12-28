import React, { memo } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { StatusBadge } from '../ui/EnterprisePrimitives';
import { formatDateTime } from '../../lib/money';
import type { StockTransfer, TransferItem } from '../../types/pos';

export interface TransfersDiscrepanciesTabProps {
  discrepancyTransfers: StockTransfer[];
  transferItemsByTransferId: Record<string, TransferItem[]>;
  branchNameMap: Map<string, string>;
  canApprove: boolean;
  canTransfer: boolean;
  resolveSourceLocationLabel: (trf: StockTransfer) => string;
  resolveDestinationLocationLabel: (trf: StockTransfer) => string;
  onInspect: (trf: StockTransfer) => void;
  onResolveVariance: (trf: StockTransfer) => void;
}

export const TransfersDiscrepanciesTab = memo(function TransfersDiscrepanciesTab({
  discrepancyTransfers,
  transferItemsByTransferId,
  branchNameMap,
  canApprove,
  canTransfer,
  resolveSourceLocationLabel,
  resolveDestinationLocationLabel,
  onInspect,
  onResolveVariance,
}: TransfersDiscrepanciesTabProps) {
  return (
    <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <th className="py-3 px-4">Transfer #</th>
              <th className="py-3 px-4">Route</th>
              <th className="py-3 px-4">Discrepancy Notes</th>
              <th className="py-3 px-4">Item Variances</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
            {discrepancyTransfers.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-slate-500 dark:text-slate-400">
                  <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-600 dark:text-emerald-400 mb-2" />
                  All transfers are reconciled with no open stock discrepancies.
                </td>
              </tr>
            ) : (
              discrepancyTransfers.map((trf) => {
                const items = transferItemsByTransferId[trf.transferId] || [];
                const variances = items.filter(
                  (it) =>
                    (it.damagedQuantity || 0) > 0 ||
                    (it.missingQuantity || 0) > 0 ||
                    it.requestedQuantity - (it.receivedQuantity || 0) > 0.0001
                );
                return (
                  <tr key={trf.transferId} className="align-top">
                    <td className="py-3 px-4">
                      <p className="font-mono font-semibold text-[#0F172A] dark:text-slate-100">
                        {trf.transferNumber}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {formatDateTime(trf.createdAt)}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                        {resolveSourceLocationLabel(trf)} &rarr;{' '}
                        {resolveDestinationLocationLabel(trf)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {branchNameMap.get(trf.sourceBranchId)}
                        {trf.sourceBranchId !== trf.destinationBranchId
                          ? ` → ${branchNameMap.get(trf.destinationBranchId)}`
                          : ' (Intra-Branch)'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300 max-w-xs">
                      {trf.discrepancyNotes || trf.notes || 'Short / damaged delivery reported'}
                    </td>
                    <td className="py-3 px-4">
                      {variances.length === 0 ? (
                        <span className="text-slate-400">Open transfer inspect to view</span>
                      ) : (
                        <ul className="space-y-0.5">
                          {variances.map((it) => (
                            <li key={it.itemId} className="font-mono text-[11px]">
                              {it.productName}: req {it.requestedQuantity}, rec{' '}
                              {it.receivedQuantity}
                              {it.damagedQuantity ? `, dmg ${it.damagedQuantity}` : ''}
                              {it.missingQuantity ? `, miss ${it.missingQuantity}` : ''}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge tone="warning" className="capitalize">
                        {trf.status.replace('_', ' ')}
                      </StatusBadge>
                    </td>
                    <td className="py-3 px-4 text-right space-x-1.5">
                      <button
                        type="button"
                        onClick={() => onInspect(trf)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-xs font-semibold"
                      >
                        Inspect
                      </button>
                      {(canApprove || canTransfer) && (
                        <button
                          type="button"
                          onClick={() => onResolveVariance(trf)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                        >
                          <AlertTriangle className="w-3 h-3" />
                          Resolve Variance
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
});
