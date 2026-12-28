import React, { memo, useEffect } from 'react';
import {
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  Lock,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import {
  convertToBaseQty,
  normalizeProduct,
  roundStockQty,
} from '../../lib/inventoryEngineMath';
import {
  formatBranchAddressSummary,
  resolveDestinationBranchProduct,
} from '../../lib/transferLocations';
import type {
  Branch,
  BranchInventory,
  InventoryLocation,
  Product,
  TransferType,
} from '../../types/pos';

export interface DraftTransferLine {
  productId: string;
  productName: string;
  unitCode: string;
  unitName: string;
  conversionFactor: number;
  baseUnit: string;
  allowDecimalQty: boolean;
  requestedQuantity: number;
}

export interface TransferCreateModalProps {
  open: boolean;
  transferType: TransferType;
  hasIntraLocations: boolean;
  canInterTransfer: boolean;
  interBranchAllowed: boolean;
  hasTwoActiveBranches: boolean;
  authorizedBranches: Branch[];
  branches: Branch[];
  sourceBranchId: string;
  sourceLocationId: string;
  sourceBranchObj: Branch | undefined;
  activeSourceLocations: InventoryLocation[];
  destinationBranchId: string;
  destinationLocationId: string;
  destinationBranchObj: Branch | undefined;
  activeDestinationLocations: InventoryLocation[];
  locationsById: Map<string, InventoryLocation>;
  transferDate: string;
  setTransferDate: (val: string) => void;
  expectedArrivalDate: string;
  setExpectedArrivalDate: (val: string) => void;
  dispatchCarrier: string;
  setDispatchCarrier: (val: string) => void;
  notes: string;
  setNotes: (val: string) => void;
  clientValidation: { valid: boolean; errors: string[] };
  lines: DraftTransferLine[];
  setLines: React.Dispatch<React.SetStateAction<DraftTransferLine[]>>;
  productSearch: string;
  setProductSearch: (val: string) => void;
  searchedProducts: Product[];
  activeProducts: Product[];
  productById: Map<string, Product>;
  products: Product[];
  branchInventory: BranchInventory[];
  submitting: boolean;
  buildDraftLine: (prod: Product, defaultQty?: number) => DraftTransferLine;
  getSourceAvailableQty: (branchId: string, locationId: string, productId: string) => number;
  onTransferTypeChange: (next: TransferType) => void;
  onSourceBranchChange: (nextId: string) => void;
  onDestinationBranchChange: (nextId: string) => void;
  setSourceLocationId: (nextId: string) => void;
  setSourceLocation: (name: string) => void;
  setDestinationLocationId: (nextId: string) => void;
  setDestinationLocation: (name: string) => void;
  onClose: () => void;
  onSubmit: (submitNow: boolean, completeNow: boolean) => void;
}

export const TransferCreateModal = memo(function TransferCreateModal({
  open,
  transferType,
  hasIntraLocations,
  canInterTransfer,
  interBranchAllowed,
  hasTwoActiveBranches,
  authorizedBranches,
  branches,
  sourceBranchId,
  sourceLocationId,
  sourceBranchObj,
  activeSourceLocations,
  destinationBranchId,
  destinationLocationId,
  destinationBranchObj,
  activeDestinationLocations,
  locationsById,
  transferDate,
  setTransferDate,
  expectedArrivalDate,
  setExpectedArrivalDate,
  dispatchCarrier,
  setDispatchCarrier,
  notes,
  setNotes,
  clientValidation,
  lines,
  setLines,
  productSearch,
  setProductSearch,
  searchedProducts,
  activeProducts,
  productById,
  products,
  branchInventory,
  submitting,
  buildDraftLine,
  getSourceAvailableQty,
  onTransferTypeChange,
  onSourceBranchChange,
  onDestinationBranchChange,
  setSourceLocationId,
  setSourceLocation,
  setDestinationLocationId,
  setDestinationLocation,
  onClose,
  onSubmit,
}: TransferCreateModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-4xl w-full p-6 shadow-2xl max-h-[92vh] overflow-y-auto my-auto">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3.5 mb-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
              <ArrowLeftRight className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            </span>
            <div>
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                {transferType === 'intra_branch'
                  ? 'Create Internal Location Transfer (Intra-Branch)'
                  : 'Create Inter-Branch Stock Transfer'}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {transferType === 'intra_branch'
                  ? 'Move inventory between warehouses, cold rooms, or retail stores inside the same branch.'
                  : 'Transfer stock from a location in one branch to a receiving location in another branch.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Transfer Type Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4">
          <button
            type="button"
            disabled={!hasIntraLocations}
            onClick={() => onTransferTypeChange('intra_branch')}
            className={`p-3 rounded-xl border text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
 transferType === 'intra_branch'
 ? 'border-[#0D9488] bg-teal-50/70 dark:bg-teal-950/30 ring-1 ring-[#0D9488]'
 : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]'
 }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A] dark:text-white">
              <Warehouse className="w-4 h-4 text-[#0D9488] dark:text-teal-400" />
              Intra-Branch (Internal Location Transfer)
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
              {hasIntraLocations
                ? 'Same branch — moves stock directly without transit or carrier tracking.'
                : 'Add at least two active locations in a branch to enable internal transfers.'}
            </p>
          </button>

          <button
            type="button"
            disabled={!canInterTransfer || !interBranchAllowed || !hasTwoActiveBranches}
            onClick={() => onTransferTypeChange('inter_branch')}
            className={`p-3 rounded-xl border text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
 transferType === 'inter_branch'
 ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-[#2563EB]'
 : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]'
 }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#0F172A] dark:text-white">
              <span className="inline-flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                Inter-Branch Transfer
              </span>
              {!interBranchAllowed && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  <Lock className="w-3 h-3" />
                  Professional+
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
              {!interBranchAllowed
                ? 'Upgrade to Professional or higher to transfer stock between different branches.'
                : !hasTwoActiveBranches
                  ? 'Add at least two active branches to transfer stock between branches.'
                  : 'Between two distinct branches — tracked via warehouse & transit checkpoints.'}
            </p>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          {/* Origin Card */}
          <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 bg-[#F8FAFC] dark:bg-[#0B1320] space-y-2.5">
            <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-200">
              Origin (Source Branch &amp; Location)
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {transferType === 'intra_branch' ? 'Branch *' : 'Source Branch *'}
              </label>
              <select
                value={sourceBranchId}
                onChange={(e) => onSourceBranchChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                {authorizedBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.branchName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Source Warehouse / Location *
              </label>
              <select
                value={sourceLocationId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSourceLocationId(nextId);
                  const locObj = locationsById.get(nextId);
                  setSourceLocation(locObj?.name || '');
                  if (transferType === 'intra_branch' && destinationLocationId === nextId) {
                    const alt = activeSourceLocations.find((l) => l.locationId !== nextId);
                    setDestinationLocationId(alt?.locationId || '');
                    setDestinationLocation(alt?.name || '');
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                {activeSourceLocations.length === 0 ? (
                  <option value="">No active locations in this branch</option>
                ) : (
                  activeSourceLocations.map((loc) => (
                    <option key={loc.locationId} value={loc.locationId}>
                      {loc.name} ({loc.locationType.replace(/_/g, ' ')})
                    </option>
                  ))
                )}
              </select>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                {formatBranchAddressSummary(sourceBranchObj) || 'Branch address not configured'}
              </p>
            </div>
          </div>

          {/* Destination Card */}
          <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 bg-[#F8FAFC] dark:bg-[#0B1320] space-y-2.5">
            <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-200">
              Destination (Receiving Branch &amp; Location)
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Destination Branch *
              </label>
              <select
                value={transferType === 'intra_branch' ? sourceBranchId : destinationBranchId}
                disabled={transferType === 'intra_branch'}
                onChange={(e) => onDestinationBranchChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-slate-100 disabled:opacity-65 focus:outline-none focus:border-[#2563EB]"
              >
                {(transferType === 'intra_branch'
                  ? branches.filter((b) => b.branchId === sourceBranchId)
                  : branches.filter((b) => b.branchId !== sourceBranchId && b.status !== 'suspended')
                ).map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.branchName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Destination Warehouse / Location *
              </label>
              <select
                value={destinationLocationId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setDestinationLocationId(nextId);
                  setDestinationLocation(locationsById.get(nextId)?.name || '');
                }}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                {activeDestinationLocations.length === 0 ? (
                  <option value="">No eligible destination location</option>
                ) : (
                  activeDestinationLocations.map((loc) => (
                    <option key={loc.locationId} value={loc.locationId}>
                      {loc.name} ({loc.locationType.replace(/_/g, ' ')})
                    </option>
                  ))
                )}
              </select>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                {transferType === 'intra_branch'
                  ? 'Same-branch transfer (source and destination cannot match)'
                  : formatBranchAddressSummary(destinationBranchObj) ||
                    'Branch address not configured'}
              </p>
            </div>
          </div>
        </div>

        <div
          className={`grid grid-cols-1 gap-3 mb-4 ${
            transferType === 'intra_branch' ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-4'
          }`}
        >
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Transfer Date
            </label>
            <input
              type="date"
              value={transferDate}
              onChange={(e) => setTransferDate(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          {transferType !== 'intra_branch' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Expected Arrival Date
                </label>
                <input
                  type="date"
                  value={expectedArrivalDate}
                  onChange={(e) => setExpectedArrivalDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Carrier / Handler
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={dispatchCarrier}
                  onChange={(e) => setDispatchCarrier(e.target.value)}
                  placeholder="e.g., Forklift / Van #2"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Notes / Reason *
            </label>
            <input
              type="text"
              autoFocus
              maxLength={400}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Replenishment or shelf restock"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 rounded-xl focus:outline-none focus:border-[#2563EB]"
            />
          </div>
        </div>

        {!clientValidation.valid && (
          <div className="mb-4 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs text-rose-800 dark:text-rose-300 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              Transfer Validation Checks:
            </div>
            <ul className="list-disc pl-5 space-y-0.5">
              {clientValidation.errors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden mb-5">
          <div className="bg-[#F8FAFC] dark:bg-slate-900/60 px-3.5 py-2.5 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#0F172A] dark:text-slate-200">
              Transfer Items ({lines.length})
            </span>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Filter product list..."
                  className="pl-7 pr-2.5 py-1 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const usedIds = new Set(lines.map((l) => l.productId));
                  const p =
                    searchedProducts.find((sp) => !usedIds.has(sp.productId)) ||
                    searchedProducts[0] ||
                    activeProducts[0];
                  if (p) {
                    setLines((prev) => [buildDraftLine(p, 1), ...prev]);
                  }
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" /> Add Item
              </button>
            </div>
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 bg-white dark:bg-[#111C2E]">
            {lines.map((line, idx) => {
              const avail = getSourceAvailableQty(
                sourceBranchId,
                sourceLocationId,
                line.productId
              );
              const lineProd = productById.get(line.productId);
              const lineUnits = lineProd
                ? normalizeProduct(lineProd).units.filter((u) => u.isActive)
                : [];
              const baseTransferQty =
                line.requestedQuantity > 0
                  ? convertToBaseQty(
                      line.requestedQuantity,
                      line.conversionFactor,
                      line.allowDecimalQty
                    )
                  : 0;
              const remainingAfter = roundStockQty(avail - baseTransferQty, 4);
              const effectiveDestBranchId =
                transferType === 'intra_branch' ? sourceBranchId : destinationBranchId;
              const destQty = destinationLocationId
                ? getSourceAvailableQty(
                    effectiveDestBranchId,
                    destinationLocationId,
                    line.productId
                  )
                : 0;
              const destMatch =
                transferType === 'inter_branch' && destinationBranchId
                  ? resolveDestinationBranchProduct({
                      sourceProductId: line.productId,
                      sourceProductName: line.productName,
                      destinationBranchId,
                      products,
                      branchInventory,
                    })
                  : null;

              return (
                <div key={idx} className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Product (Available at source:{' '}
                      <span className="font-mono font-semibold text-[#0F172A] dark:text-slate-200">
                        {avail} {line.baseUnit}
                      </span>
                      )
                    </label>
                    <select
                      value={line.productId}
                      onChange={(e) => {
                        const prod = activeProducts.find((p) => p.productId === e.target.value);
                        if (!prod) return;
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? buildDraftLine(prod, 1) : l))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    >
                      {line.productId &&
                        !searchedProducts.some((p) => p.productId === line.productId) && (
                          <option value={line.productId}>
                            {line.productName}
                          </option>
                        )}
                      {searchedProducts.map((p) => (
                        <option key={p.productId} value={p.productId}>
                          {p.name} ({p.sku})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Unit of Measure
                    </label>
                    <select
                      value={line.unitCode}
                      onChange={(e) => {
                        const selected = lineUnits.find((u) => u.unitCode === e.target.value);
                        if (!selected) return;
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx
                              ? {
                                  ...l,
                                  unitCode: selected.unitCode,
                                  unitName: selected.unitName,
                                  conversionFactor: selected.conversionFactor,
                                }
                              : l
                          )
                        );
                      }}
                      className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    >
                      {lineUnits.map((u) => (
                        <option key={u.unitCode} value={u.unitCode}>
                          {u.unitCode} (&times;{u.conversionFactor} {line.baseUnit})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Qty ({line.unitCode})
                    </label>
                    <input
                      type="number"
                      min={line.allowDecimalQty ? '0.01' : '1'}
                      step={line.allowDecimalQty ? '0.01' : '1'}
                      value={line.requestedQuantity || ''}
                      onChange={(e) => {
                        const parsed = Number.parseFloat(e.target.value);
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx
                              ? {
                                  ...l,
                                  requestedQuantity: Number.isFinite(parsed)
                                    ? Math.max(0, parsed)
                                    : 0,
                                }
                              : l
                          )
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl font-mono focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors"
                      title="Remove item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="sm:col-span-12 text-[11px] text-slate-600 dark:text-slate-400">
                    Equivalent base qty:{' '}
                    <strong className="font-mono">
                      {baseTransferQty} {line.baseUnit}
                    </strong>
                    {' · '}
                    Remaining source stock after transfer:{' '}
                    <strong
                      className={`font-mono ${
                        remainingAfter < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {remainingAfter} {line.baseUnit}
                    </strong>
                    {destinationLocationId && (
                      <>
                        {' · '}
                        Destination current stock:{' '}
                        <strong className="font-mono">
                          {destQty} {line.baseUnit}
                        </strong>
                        {destMatch?.matchType === 'new_to_branch'
                          ? ' (auto-registers in destination branch on receipt)'
                          : ''}
                      </>
                    )}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || !clientValidation.valid}
            onClick={() => onSubmit(false, false)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-100 disabled:opacity-50"
          >
            Save Draft
          </button>
          {transferType === 'intra_branch' ? (
            <button
              type="button"
              disabled={submitting || !clientValidation.valid}
              onClick={() => onSubmit(false, true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {submitting ? 'Moving Stock...' : 'Complete Internal Transfer'}
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || !clientValidation.valid}
              onClick={() => onSubmit(true, false)}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
            >
              Submit for Approval
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
