import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { StockTransfer } from '../../types/pos';

export type DiscrepancyResolutionAction = 'accept_variance' | 'return_to_source' | 'write_off';

export interface TransferResolveDiscrepancyModalProps {
  transfer: StockTransfer | null;
  onClose: () => void;
  sourceLabel: string;
  destinationLabel: string;
  action: DiscrepancyResolutionAction;
  setAction: (action: DiscrepancyResolutionAction) => void;
  notes: string;
  setNotes: (value: string) => void;
  submitting: boolean;
  onSubmit: (e: React.FormEvent) => void;
}

export function TransferResolveDiscrepancyModal({
  transfer,
  onClose,
  sourceLabel,
  destinationLabel,
  action,
  setAction,
  notes,
  setNotes,
  submitting,
  onSubmit,
}: TransferResolveDiscrepancyModalProps) {
  useEffect(() => {
    if (!transfer) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [transfer, onClose, submitting]);

  if (!transfer) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 p-4"
      onClick={() => !submitting && onClose()}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Resolve Discrepancy — {transfer.transferNumber}
            </h3>
            <p className="text-xs text-slate-500">
              {sourceLabel} &rarr; {destinationLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Resolution Action *
          </label>
          {(
            [
              {
                value: 'accept_variance',
                title: 'Accept Variance & Complete Transfer',
                desc: 'Close out transfer with received quantities recorded and variance logged.',
              },
              {
                value: 'return_to_source',
                title: 'Return Unreceived Variance to Source Location',
                desc: 'Restore unreceived units back into the origin warehouse/location on-hand balance.',
              },
              {
                value: 'write_off',
                title: 'Write Off Missing / Damaged Variance',
                desc: 'Record shrinkage / transit loss movement and mark transfer completed.',
              },
            ] as const
          ).map((opt) => (
            <label
              key={opt.value}
              className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${
 action === opt.value
 ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/30'
 : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]'
 }`}
            >
              <input
                type="radio"
                name="discrepancyAction"
                checked={action === opt.value}
                onChange={() => setAction(opt.value)}
                className="mt-0.5"
              />
              <div>
                <p className="text-xs font-semibold text-[#0F172A] dark:text-white">{opt.title}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{opt.desc}</p>
              </div>
            </label>
          ))}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Resolution Notes
          </label>
          <input
            type="text"
            maxLength={300}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Investigation outcome, claim reference, or supervisor sign-off"
            className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            {submitting ? 'Resolving...' : 'Confirm Resolution'}
          </button>
        </div>
      </form>
    </div>
  );
}
