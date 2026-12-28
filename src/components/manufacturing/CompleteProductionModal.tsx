import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { ProductionRun } from '../../types/pos';

export interface CompleteProductionModalProps {
  target: ProductionRun | null;
  actualOutputStr: string;
  wastageStr: string;
  completeBatchNum: string;
  completeExpiry: string;
  completeNotes: string;
  transitioningId: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onActualOutputStrChange: (value: string) => void;
  onWastageStrChange: (value: string) => void;
  onCompleteBatchNumChange: (value: string) => void;
  onCompleteExpiryChange: (value: string) => void;
  onCompleteNotesChange: (value: string) => void;
}

export default function CompleteProductionModal({
  target,
  actualOutputStr,
  wastageStr,
  completeBatchNum,
  completeExpiry,
  completeNotes,
  transitioningId,
  onClose,
  onSubmit,
  onActualOutputStrChange,
  onWastageStrChange,
  onCompleteBatchNumChange,
  onCompleteExpiryChange,
  onCompleteNotesChange,
}: CompleteProductionModalProps) {
  const isBusy = Boolean(target && transitioningId === target.runId);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, isBusy, onClose]);

  if (!target) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1320]/72 flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div>
            <h2 className="font-bold text-sm text-[#0F172A] dark:text-white">
              Complete Production Order — {target.runNumber}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {target.outputProductName} (Planned: {target.plannedQuantity ?? 0}{' '}
              {target.unitCode || 'UNIT'})
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Actual Good Output *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                autoFocus
                value={actualOutputStr}
                onChange={(e) => onActualOutputStrChange(e.target.value)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Wastage / Scrap Qty
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={wastageStr}
                onChange={(e) => onWastageStrChange(e.target.value)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Lot / Batch #
              </label>
              <input
                value={completeBatchNum}
                onChange={(e) => onCompleteBatchNumChange(e.target.value)}
                placeholder="LOT-..."
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Expiry Date
              </label>
              <input
                type="date"
                value={completeExpiry}
                onChange={(e) => onCompleteExpiryChange(e.target.value)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Completion Notes
            </label>
            <input
              value={completeNotes}
              onChange={(e) => onCompleteNotesChange(e.target.value)}
              className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
            Completing deducts recipe components proportionally (output + wastage) and credits finished stock with weighted average cost.
          </p>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 font-semibold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isBusy}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isBusy ? 'Completing...' : 'Post Output & Deduct Materials'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
