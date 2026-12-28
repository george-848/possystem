import React, { memo } from 'react';
import { PackageCheck, Truck } from 'lucide-react';
import { StatusBadge } from '../ui/EnterprisePrimitives';
import type { StockTransfer } from '../../types/pos';
import type { InTransitTransferItemView } from '../../lib/multiLocationInventory';

export interface TransfersInTransitTabProps {
  loadingTransitItems: boolean;
  inTransitRows: InTransitTransferItemView[];
  stockTransfers: StockTransfer[];
  canTransfer: boolean;
  canAccessBranch: (branchId: string) => boolean;
  statusBadgeTone: (
    status: StockTransfer['status']
  ) => 'blue' | 'danger' | 'info' | 'neutral' | 'success' | 'teal' | 'warning';
  onOpenReceive: (transfer: StockTransfer) => void;
}

export const TransfersInTransitTab = memo(function TransfersInTransitTab({
  loadingTransitItems,
  inTransitRows,
  stockTransfers,
  canTransfer,
  canAccessBranch,
  statusBadgeTone,
  onOpenReceive,
}: TransfersInTransitTabProps) {
  return (
    <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <th className="py-3 px-4">Transfer # &amp; Type</th>
              <th className="py-3 px-4">Product</th>
              <th className="py-3 px-4">Source &rarr; Destination</th>
              <th className="py-3 px-4 text-right">Dispatched</th>
              <th className="py-3 px-4 text-right">Received</th>
              <th className="py-3 px-4 text-right">In Transit</th>
              <th className="py-3 px-4">ETA &amp; Status</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
            {loadingTransitItems && inTransitRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-12 text-center text-slate-500 dark:text-slate-400">
                  Loading in-transit inventory ledger...
                </td>
              </tr>
            ) : inTransitRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-12 text-center text-slate-500 dark:text-slate-400">
                  <Truck className="w-8 h-8 mx-auto text-[#2563EB] dark:text-blue-400 mb-2" />
                  No stock is currently in transit for the selected filters.
                </td>
              </tr>
            ) : (
              inTransitRows.map((row) => {
                const trf = stockTransfers.find((t) => t.transferId === row.transferId);
                return (
                  <tr key={`${row.transferId}_${row.productId}`} className="align-middle">
                    <td className="py-3 px-4">
                      <p className="font-mono font-semibold text-[#0F172A] dark:text-slate-100">
                        {row.transferNumber}
                      </p>
                      <StatusBadge
                        tone={row.transferType === 'intra_branch' ? 'teal' : 'blue'}
                        className="mt-1"
                      >
                        {row.transferType === 'intra_branch' ? 'Internal' : 'Inter-Branch'}
                      </StatusBadge>
                    </td>
                    <td className="py-3 px-4 font-semibold text-[#0F172A] dark:text-slate-100">
                      {row.productName}
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-slate-700 dark:text-slate-200 font-medium">
                        {row.sourceLocationName} &rarr; {row.destinationLocationName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {row.branchName}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300">
                      {row.dispatchedEnteredQty} {row.unitCode}
                      <span className="block text-[10px] text-slate-500">
                        ({row.dispatchedBaseQty} base)
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-emerald-700 dark:text-emerald-400">
                      {row.receivedBaseQty}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-[#2563EB] dark:text-blue-400">
                      {row.inTransitBaseQty}
                      {(row.damagedQty > 0 || row.missingQty > 0) && (
                        <span className="block text-[10px] text-amber-600 dark:text-amber-400 font-normal">
                          dmg {row.damagedQty} / miss {row.missingQty}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge tone={statusBadgeTone(row.status)} className="capitalize">
                        {row.status.replace('_', ' ')}
                      </StatusBadge>
                      {row.expectedArrivalDate && (
                        <p className="text-[11px] text-slate-500 font-mono mt-1">
                          ETA: {row.expectedArrivalDate}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {trf && canTransfer && canAccessBranch(trf.destinationBranchId) && (
                        <button
                          type="button"
                          onClick={() => onOpenReceive(trf)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                        >
                          <PackageCheck className="w-3.5 h-3.5" />
                          Receive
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
      <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
        {inTransitRows.map((row) => {
          const trf = stockTransfers.find((t) => t.transferId === row.transferId);
          return (
            <div key={`${row.transferId}_${row.productId}`} className="p-3.5 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono font-bold text-[#0F172A] dark:text-white">{row.transferNumber}</p>
                  <p className="font-semibold text-slate-600 dark:text-slate-300 truncate">{row.productName}</p>
                </div>
                <StatusBadge tone={statusBadgeTone(row.status)} className="capitalize">
                  {row.status.replace('_', ' ')}
                </StatusBadge>
              </div>
              <p className="text-[11px] text-slate-500">
                {row.sourceLocationName} &rarr; {row.destinationLocationName}
              </p>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-[#2563EB]">{row.inTransitBaseQty} in transit</span>
                {trf && canTransfer && canAccessBranch(trf.destinationBranchId) && (
                  <button
                    type="button"
                    onClick={() => onOpenReceive(trf)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold"
                  >
                    Receive
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
