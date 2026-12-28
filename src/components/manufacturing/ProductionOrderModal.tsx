import React, { useEffect } from 'react';
import { Play, Printer, X } from 'lucide-react';
import type { ManufacturingBom, ProductionRunStatus } from '../../types/pos';

type InitialStage = Extract<
  ProductionRunStatus,
  'draft' | 'pending_approval' | 'planned' | 'in_progress'
>;

export interface ProductionOrderModalProps {
  open: boolean;
  runMode: 'order' | 'execute_now';
  initialOrderStatus: InitialStage;
  selectedBomId: string;
  batchesCount: string;
  directWastageQty: string;
  batchNumber: string;
  expiryDate: string;
  orderNotes: string;
  runningProd: boolean;
  manufacturingBoms: ManufacturingBom[];
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onRunModeChange: (mode: 'order' | 'execute_now') => void;
  onSelectedBomIdChange: (bomId: string) => void;
  onBatchesCountChange: (value: string) => void;
  onInitialOrderStatusChange: (stage: InitialStage) => void;
  onDirectWastageQtyChange: (value: string) => void;
  onBatchNumberChange: (value: string) => void;
  onExpiryDateChange: (value: string) => void;
  onOrderNotesChange: (value: string) => void;
  onSetPrintOnCreate: (shouldPrint: boolean) => void;
}

export default function ProductionOrderModal({
  open,
  runMode,
  initialOrderStatus,
  selectedBomId,
  batchesCount,
  directWastageQty,
  batchNumber,
  expiryDate,
  orderNotes,
  runningProd,
  manufacturingBoms,
  onClose,
  onSubmit,
  onRunModeChange,
  onSelectedBomIdChange,
  onBatchesCountChange,
  onInitialOrderStatusChange,
  onDirectWastageQtyChange,
  onBatchNumberChange,
  onExpiryDateChange,
  onOrderNotesChange,
  onSetPrintOnCreate,
}: ProductionOrderModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !runningProd) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, runningProd, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1320]/72 flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => {
        if (!runningProd) onClose();
      }}
    >
      <div
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
              <Play className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            </span>
            <h2 className="font-bold text-sm text-[#0F172A] dark:text-white">
              {runMode === 'execute_now' ? 'Execute Production Batch Now' : 'Create Production Order'}
            </h2>
          </div>
          <button
            type="button"
            disabled={runningProd}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onRunModeChange('order')}
              className={`py-2 px-3 rounded-xl font-semibold border transition-colors cursor-pointer ${
                runMode === 'order'
                  ? 'bg-[#2563EB] text-white border-[#2563EB]'
                  : 'bg-white dark:bg-[#0B1320] text-slate-700 dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700'
              }`}
            >
              Staged Order
            </button>
            <button
              type="button"
              onClick={() => onRunModeChange('execute_now')}
              className={`py-2 px-3 rounded-xl font-semibold border transition-colors cursor-pointer ${
                runMode === 'execute_now'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white dark:bg-[#0B1320] text-slate-700 dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700'
              }`}
            >
              Execute Immediately
            </button>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">BOM Recipe *</label>
            <select
              required
              autoFocus
              value={selectedBomId}
              onChange={(e) => onSelectedBomIdChange(e.target.value)}
              className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              {manufacturingBoms
                .filter((b) => b.status === 'active')
                .map((b) => (
                  <option key={b.bomId} value={b.bomId}>
                    {b.outputProductName} (Yield {b.batchYieldQuantity} {b.outputUnitCode || 'UNIT'}/batch)
                  </option>
                ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Batches Multiplier *
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={batchesCount}
                onChange={(e) => onBatchesCountChange(e.target.value)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            {runMode === 'order' ? (
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Initial Stage
                </label>
                <select
                  value={initialOrderStatus}
                  onChange={(e) => onInitialOrderStatusChange(e.target.value as InitialStage)}
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="draft">Draft</option>
                  <option value="pending_approval">Pending Approval</option>
                  <option value="planned">Planned</option>
                  <option value="in_progress">In Progress</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Wastage Qty
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={directWastageQty}
                  onChange={(e) => onDirectWastageQtyChange(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Lot / Batch # (optional)
              </label>
              <input
                value={batchNumber}
                onChange={(e) => onBatchNumberChange(e.target.value)}
                placeholder="LOT-2026-01"
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Expiry Date (optional)
              </label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => onExpiryDateChange(e.target.value)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          {runMode === 'order' && (
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Order Notes
              </label>
              <input
                value={orderNotes}
                onChange={(e) => onOrderNotesChange(e.target.value)}
                placeholder="Shift instructions or prep notes"
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          )}

          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            {runMode === 'order'
              ? 'Raw materials remain untouched until the production order is marked Completed.'
              : 'Immediately deducts raw materials and registers an active FEFO batch if Batch # & Expiry Date are provided.'}
          </p>
          <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <button
              type="button"
              disabled={runningProd}
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 font-semibold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            {runMode === 'order' && (
              <button
                type="submit"
                disabled={runningProd}
                onClick={() => onSetPrintOnCreate(true)}
                className="rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold text-[#0F172A] dark:text-white disabled:opacity-50 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                Create &amp; Print
              </button>
            )}
            <button
              type="submit"
              disabled={runningProd}
              onClick={() => onSetPrintOnCreate(false)}
              className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              {runningProd
                ? 'Processing...'
                : runMode === 'execute_now'
                  ? 'Complete Production Run'
                  : 'Create Production Order'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
