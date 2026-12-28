import React, { memo, useEffect } from 'react';
import { ArrowRight, CheckCircle2, Navigation, Printer } from 'lucide-react';
import { StatusBadge } from '../ui/EnterprisePrimitives';
import { roundStockQty } from '../../lib/inventoryEngineMath';
import { formatDateTime } from '../../lib/money';
import {
  getBranchStorageLocations,
  resolveDestinationBranchProduct,
  type TransferRouteSummary,
} from '../../lib/transferLocations';
import type {
  Branch,
  BranchInventory,
  InventoryLocation,
  Product,
  StockTransfer,
  TransferItem,
  TransferType,
} from '../../types/pos';

export interface ReceiptInputRow {
  receivedQuantity: number;
  damagedQuantity: number;
  missingQuantity: number;
  destinationLocation: string;
}

export interface TransferInspectReceiveModalProps {
  activeTransfer: StockTransfer | null;
  activeRouteSummary: TransferRouteSummary | null;
  transferItems: TransferItem[];
  receiveMode: boolean;
  receiveDestLocationId: string;
  setReceiveDestLocationId: (id: string) => void;
  setReceiveDestLocation: (loc: string) => void;
  discrepancyNotes: string;
  setDiscrepancyNotes: (notes: string) => void;
  receiptInputs: Record<string, ReceiptInputRow>;
  setReceiptInputs: React.Dispatch<React.SetStateAction<Record<string, ReceiptInputRow>>>;
  activeTransferItemId: string | null;
  setActiveTransferItemId: (id: string | null) => void;
  activeInventoryLocations: InventoryLocation[];
  locationsById: Map<string, InventoryLocation>;
  branchesById: Map<string, Branch>;
  products: Product[];
  branchInventory: BranchInventory[];
  canTransfer: boolean;
  canAccessBranch: (branchId: string) => boolean;
  submitting: boolean;
  resolveTransferType: (trf: StockTransfer) => TransferType;
  resolveSourceLocationLabel: (trf: StockTransfer) => string;
  resolveDestinationLocationLabel: (trf: StockTransfer) => string;
  statusBadgeTone: (
    status: StockTransfer['status']
  ) => 'blue' | 'danger' | 'info' | 'neutral' | 'success' | 'teal' | 'warning';
  onClose: () => void;
  onOpenWaybill: (trf: StockTransfer, items: TransferItem[]) => void;
  onConfirmReceive: (e: React.FormEvent) => void;
  onTransition: (trf: StockTransfer, action: 'cancel' | 'complete_intra') => void;
  onUpdateTransitLocation: (trf: StockTransfer) => void;
}

export const TransferInspectReceiveModal = memo(function TransferInspectReceiveModal({
  activeTransfer,
  activeRouteSummary,
  transferItems,
  receiveMode,
  receiveDestLocationId,
  setReceiveDestLocationId,
  setReceiveDestLocation,
  discrepancyNotes,
  setDiscrepancyNotes,
  receiptInputs,
  setReceiptInputs,
  activeTransferItemId,
  setActiveTransferItemId,
  activeInventoryLocations,
  locationsById,
  branchesById,
  products,
  branchInventory,
  canTransfer,
  canAccessBranch,
  submitting,
  resolveTransferType,
  resolveSourceLocationLabel,
  resolveDestinationLocationLabel,
  statusBadgeTone,
  onClose,
  onOpenWaybill,
  onConfirmReceive,
  onTransition,
  onUpdateTransitLocation,
}: TransferInspectReceiveModalProps) {
  useEffect(() => {
    if (!activeTransfer) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [activeTransfer, submitting, onClose]);

  if (!activeTransfer || !activeRouteSummary) return null;

  const tType = resolveTransferType(activeTransfer);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-4xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
        <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3.5 mb-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white font-mono">
                {activeTransfer.transferNumber}
              </h3>
              <StatusBadge tone={tType === 'intra_branch' ? 'teal' : 'blue'}>
                {tType === 'intra_branch' ? 'Internal Location Transfer' : 'Inter-Branch Transfer'}
              </StatusBadge>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Created {formatDateTime(activeTransfer.createdAt)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge tone={statusBadgeTone(activeTransfer.status)} className="capitalize">
              {activeTransfer.status.replace('_', ' ')}
            </StatusBadge>
            <button
              type="button"
              onClick={() => onOpenWaybill(activeTransfer, transferItems)}
              className="rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold"
            >
              <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              Waybill
            </button>
          </div>
        </div>

        {/* Route Banner */}
        {tType === 'intra_branch' &&
        !['dispatched', 'in_transit', 'partially_received'].includes(activeTransfer.status) ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4 bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 text-xs">
            <div>
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                1. Origin Location
              </p>
              <p className="font-semibold text-[#0F172A] dark:text-slate-100 mt-0.5">
                {resolveSourceLocationLabel(activeTransfer)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeRouteSummary.originBranchLabel}
              </p>
            </div>
            <div className="md:border-l border-[#E2E8F0] dark:border-slate-800 md:pl-3">
              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <ArrowRight className="w-3 h-3" />
                2. Destination Location (Direct Internal Move)
              </p>
              <p className="font-semibold text-[#0F172A] dark:text-slate-100 mt-0.5">
                {resolveDestinationLocationLabel(activeTransfer)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeRouteSummary.destinationBranchLabel}
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4 bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 text-xs">
            <div>
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                1. Origin Location
              </p>
              <p className="font-semibold text-[#0F172A] dark:text-slate-100 mt-0.5">
                {resolveSourceLocationLabel(activeTransfer)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeRouteSummary.originBranchLabel}
              </p>
            </div>

            <div className="md:border-l md:border-r border-[#E2E8F0] dark:border-slate-800 md:px-3">
              <p className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 flex items-center gap-1">
                <ArrowRight className="w-3 h-3" />
                2. Transit Checkpoint
              </p>
              <p className="font-semibold text-[#0F172A] dark:text-slate-100 mt-0.5">
                {activeRouteSummary.transitCheckpoint}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 font-mono">
                Carrier: {activeRouteSummary.carrier} · ETA:{' '}
                {activeTransfer.expectedArrivalDate || activeRouteSummary.eta}
              </p>
            </div>

            <div>
              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                3. Destination Location
              </p>
              <p className="font-semibold text-[#0F172A] dark:text-slate-100 mt-0.5">
                {resolveDestinationLocationLabel(activeTransfer)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeRouteSummary.destinationBranchLabel}
              </p>
            </div>
          </div>
        )}

        <form onSubmit={onConfirmReceive}>
          {receiveMode && (
            <div className="mb-4 p-3 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-emerald-950 dark:text-emerald-300 mb-1">
                  Receiving Warehouse / Location
                </label>
                <select
                  value={receiveDestLocationId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setReceiveDestLocationId(nextId);
                    const locName = locationsById.get(nextId)?.name || '';
                    if (locName) {
                      setReceiveDestLocation(locName);
                      setReceiptInputs((prev) => {
                        const updated = { ...prev };
                        for (const id of Object.keys(updated)) {
                          updated[id] = { ...updated[id], destinationLocation: locName };
                        }
                        return updated;
                      });
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-emerald-300 dark:border-emerald-800 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-emerald-600"
                >
                  {activeInventoryLocations
                    .filter((l) => l.branchId === activeTransfer.destinationBranchId)
                    .map((loc) => (
                      <option key={loc.locationId} value={loc.locationId}>
                        {loc.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-emerald-950 dark:text-emerald-300 mb-1">
                  Discrepancy / Receiving Notes
                </label>
                <input
                  type="text"
                  autoFocus
                  maxLength={300}
                  value={discrepancyNotes}
                  onChange={(e) => setDiscrepancyNotes(e.target.value)}
                  placeholder="Optional note on shortages or damaged cartons"
                  className="w-full px-3 py-2 text-sm border border-emerald-300 dark:border-emerald-800 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-emerald-600"
                />
              </div>
            </div>
          )}

          <div className="overflow-x-auto border border-[#E2E8F0] dark:border-slate-800 rounded-xl mb-5">
            <table className="w-full text-left border-collapse">
              <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800 text-xs">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Product</th>
                  <th className="py-2.5 px-3 font-semibold">Put-Away Bin</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Dispatched</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Received Good</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Damaged</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Missing / Short</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs bg-white dark:bg-[#111C2E]">
                {transferItems.map((it) => {
                  const remaining = Math.max(
                    0,
                    roundStockQty(
                      it.requestedQuantity -
                        (it.receivedQuantity || 0) -
                        (it.damagedQuantity || 0) -
                        (it.missingQuantity || 0)
                    )
                  );
                  const input = receiptInputs[it.itemId] || {
                    receivedQuantity: it.receivedQuantity,
                    damagedQuantity: it.damagedQuantity,
                    missingQuantity: it.missingQuantity || 0,
                    destinationLocation:
                      it.destinationLocation || activeRouteSummary.destinationZone,
                  };
                  const isIntra = tType === 'intra_branch';
                  const destMatch = isIntra
                    ? null
                    : resolveDestinationBranchProduct({
                        sourceProductId: it.productId,
                        sourceProductName: it.productName,
                        destinationBranchId: activeTransfer.destinationBranchId,
                        products,
                        branchInventory,
                      });
                  const isItemActive = activeTransferItemId === it.itemId;
                  return (
                    <tr
                      key={it.itemId}
                      data-active={isItemActive ? 'true' : undefined}
                      data-active-tone={isItemActive && receiveMode ? 'teal' : undefined}
                      aria-selected={isItemActive}
                      onClick={() => setActiveTransferItemId(it.itemId)}
                      onFocusCapture={() => setActiveTransferItemId(it.itemId)}
                      className="cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3 font-medium text-[#0F172A] dark:text-slate-100">
                        <div>{it.productName}</div>
                        {destMatch?.matchType === 'new_to_branch' && (
                          <div className="text-[10px] font-normal text-blue-600 dark:text-blue-400">
                            Will register product in receiving branch on receipt
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                        {receiveMode ? (
                          <input
                            type="text"
                            list="receive-dest-zones"
                            maxLength={80}
                            value={input.destinationLocation}
                            onChange={(e) =>
                              setReceiptInputs((prev) => ({
                                ...prev,
                                [it.itemId]: {
                                  ...input,
                                  destinationLocation: e.target.value,
                                },
                              }))
                            }
                            className="w-28 px-2 py-1 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          />
                        ) : (
                          it.destinationLocation || activeRouteSummary.destinationZone
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                        {it.requestedQuantity} {it.unitCode || ''}
                        {(it.conversionFactor || 1) !== 1 && (
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                            ({roundStockQty(it.requestedQuantity * (it.conversionFactor || 1))} base)
                          </span>
                        )}
                        {receiveMode && remaining < it.requestedQuantity && (
                          <span className="block text-[10px] text-amber-600 dark:text-amber-400">
                            rem: {remaining}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#0F172A] dark:text-slate-100">
                        {receiveMode ? (
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            max={remaining}
                            value={input.receivedQuantity}
                            onChange={(e) => {
                              const parsed = Number.parseFloat(e.target.value);
                              setReceiptInputs((prev) => ({
                                ...prev,
                                [it.itemId]: {
                                  ...input,
                                  receivedQuantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                                },
                              }));
                            }}
                            className="w-20 px-2 py-1 text-right border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          />
                        ) : (
                          `${it.receivedQuantity} ${it.unitCode || ''}`.trim()
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#0F172A] dark:text-slate-100">
                        {receiveMode ? (
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            max={remaining}
                            value={input.damagedQuantity}
                            onChange={(e) => {
                              const parsed = Number.parseFloat(e.target.value);
                              setReceiptInputs((prev) => ({
                                ...prev,
                                [it.itemId]: {
                                  ...input,
                                  damagedQuantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                                },
                              }));
                            }}
                            className="w-20 px-2 py-1 text-right border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          />
                        ) : (
                          `${it.damagedQuantity} ${it.unitCode || ''}`.trim()
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#0F172A] dark:text-slate-100">
                        {receiveMode ? (
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            max={remaining}
                            value={input.missingQuantity}
                            onChange={(e) => {
                              const parsed = Number.parseFloat(e.target.value);
                              setReceiptInputs((prev) => ({
                                ...prev,
                                [it.itemId]: {
                                  ...input,
                                  missingQuantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                                },
                              }));
                            }}
                            className="w-20 px-2 py-1 text-right border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          />
                        ) : (
                          `${it.missingQuantity || 0} ${it.unitCode || ''}`.trim()
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <datalist id="receive-dest-zones">
              {getBranchStorageLocations(
                branchesById.get(activeTransfer.destinationBranchId)
              ).map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold"
            >
              Close
            </button>
            {(activeTransfer.status === 'draft' ||
              activeTransfer.status === 'pending_approval' ||
              activeTransfer.status === 'approved') &&
              canTransfer && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => onTransition(activeTransfer, 'cancel')}
                  className="px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-400 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  Cancel Transfer
                </button>
              )}
            {(activeTransfer.status === 'draft' ||
              activeTransfer.status === 'pending_approval' ||
              activeTransfer.status === 'approved') &&
              tType === 'intra_branch' &&
              canTransfer &&
              canAccessBranch(activeTransfer.sourceBranchId) && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => onTransition(activeTransfer, 'complete_intra')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {submitting ? 'Completing...' : 'Complete Internal Transfer'}
                </button>
              )}
            {(activeTransfer.status === 'dispatched' ||
              activeTransfer.status === 'in_transit' ||
              activeTransfer.status === 'partially_received') &&
              !receiveMode &&
              tType !== 'intra_branch' &&
              canTransfer && (
                <button
                  type="button"
                  onClick={() => onUpdateTransitLocation(activeTransfer)}
                  className="rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#2563EB] dark:text-blue-400"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Update Transit Location
                </button>
              )}
            {receiveMode && (
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
              >
                {submitting ? 'Receiving...' : 'Confirm Receipt & Reconcile Stock'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
});
