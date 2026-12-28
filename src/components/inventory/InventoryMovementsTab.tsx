import React, { memo } from 'react';
import { formatDateTime } from '../../lib/money';
import { StatusBadge, TablePagination } from '../ui/EnterprisePrimitives';
import type { InventoryLocation, Product, StockMovement } from '../../types/pos';

export interface InventoryMovementsTabProps {
  paginatedMovements: StockMovement[];
  totalMovementsCount: number;
  productMap: Map<string, Product>;
  locationById: Map<string, InventoryLocation>;
  movementsPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
}

export const InventoryMovementsTab = memo(function InventoryMovementsTab({
  paginatedMovements,
  totalMovementsCount,
  productMap,
  locationById,
  movementsPage,
  pageSize,
  onPageChange,
}: InventoryMovementsTabProps) {
  return (
    <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <tr>
              <th className="text-left px-4 py-2.5 font-medium">Timestamp</th>
              <th className="text-left px-4 py-2.5 font-medium">Location</th>
              <th className="text-left px-4 py-2.5 font-medium">Product</th>
              <th className="text-left px-4 py-2.5 font-medium">Type</th>
              <th className="text-right px-4 py-2.5 font-medium">Entered Qty</th>
              <th className="text-right px-4 py-2.5 font-medium">Base Delta</th>
              <th className="text-right px-4 py-2.5 font-medium">Prev → New</th>
              <th className="text-left px-4 py-2.5 font-medium">Ref #</th>
              <th className="text-left px-4 py-2.5 font-medium">Reason</th>
              <th className="text-left px-4 py-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {paginatedMovements.map((m) => {
              const prod = productMap.get(m.productId);
              const baseUnit = m.baseUnit || prod?.baseUnit || prod?.unit || 'PCS';
              const locLabel =
                m.locationName ||
                (m.locationId ? locationById.get(m.locationId)?.name : undefined) ||
                'Branch Consolidated';
              return (
                <tr key={m.movementId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {formatDateTime(m.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {locLabel}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-900 dark:text-slate-100">
                    {prod?.name || m.productId}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize text-slate-600 dark:text-slate-400">
                    {m.movementType.replace(/_/g, ' ')}
                  </td>
                  <td className="px-4 py-2.5 text-right text-xs tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {m.enteredQuantity !== undefined && m.enteredUnit
                      ? `${m.enteredQuantity} ${m.enteredUnit}${
                          m.conversionFactor && m.conversionFactor > 1
                            ? ` (×${m.conversionFactor})`
                            : ''
                        }`
                      : '—'}
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right text-xs font-semibold tabular-nums whitespace-nowrap ${
                      m.quantity >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {m.quantity >= 0 ? `+${m.quantity}` : m.quantity} {baseUnit}
                  </td>
                  <td className="px-4 py-2.5 text-right text-xs tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {m.previousQuantity} → {m.newQuantity}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {m.referenceNumber || m.referenceType || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs truncate">
                    {m.reason || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-xs">
                    <StatusBadge tone={m.status === 'reversed' ? 'warning' : 'success'}>
                      {m.status || 'posted'}
                    </StatusBadge>
                  </td>
                </tr>
              );
            })}
            {totalMovementsCount === 0 && (
              <tr>
                <td
                  colSpan={10}
                  className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                >
                  No stock movements recorded for this branch or location yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <TablePagination
        page={movementsPage}
        pageSize={pageSize}
        totalItems={totalMovementsCount}
        onPageChange={onPageChange}
      />
    </div>
  );
});
