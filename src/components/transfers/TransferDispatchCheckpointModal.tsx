import React, { useEffect } from 'react';
import { Send, Truck, X } from 'lucide-react';
import type { StockTransfer } from '../../types/pos';

export interface TransferDispatchCheckpointModalProps {
  transfer: StockTransfer | null;
  mode: 'dispatch' | 'update_location';
  onClose: () => void;
  sourceLabel: string;
  destinationLabel: string;
  checkpointPresets: readonly string[];
  locFormSource: string;
  setLocFormSource: (value: string) => void;
  locFormDest: string;
  setLocFormDest: (value: string) => void;
  locFormTransit: string;
  setLocFormTransit: (value: string) => void;
  locFormCarrier: string;
  setLocFormCarrier: (value: string) => void;
  locFormEta: string;
  setLocFormEta: (value: string) => void;
  locFormNotes: string;
  setLocFormNotes: (value: string) => void;
  submitting: boolean;
  onSubmit: (e: React.FormEvent) => void;
}

export function TransferDispatchCheckpointModal({
  transfer,
  mode,
  onClose,
  sourceLabel,
  destinationLabel,
  checkpointPresets,
  locFormSource,
  setLocFormSource,
  locFormDest,
  setLocFormDest,
  locFormTransit,
  setLocFormTransit,
  locFormCarrier,
  setLocFormCarrier,
  locFormEta,
  setLocFormEta,
  locFormNotes,
  setLocFormNotes,
  submitting,
  onSubmit,
}: TransferDispatchCheckpointModalProps) {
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
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4"
      onClick={() => !submitting && onClose()}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto my-auto"
      >
        <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
              <Truck className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {mode === 'dispatch'
                  ? `Confirm Dispatch — ${transfer.transferNumber}`
                  : `Update Transit Location — ${transfer.transferNumber}`}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {sourceLabel} &rarr; {destinationLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode === 'dispatch' && (
          <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 rounded-xl px-3.5 py-2.5 text-xs text-blue-950 dark:text-blue-200">
            Dispatching deducts stock from <strong>{sourceLabel}</strong> and tracks those units as{' '}
            <strong>Inventory In Transit</strong> until received at{' '}
            <strong>{destinationLabel}</strong>.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Origin Pick Zone / Location
            </label>
            <input
              type="text"
              maxLength={120}
              value={locFormSource}
              onChange={(e) => setLocFormSource(e.target.value)}
              disabled={mode === 'update_location'}
              className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 disabled:bg-[#F8FAFC] dark:disabled:bg-slate-800/50 disabled:text-slate-500 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Destination Location / Put-Away
            </label>
            <input
              type="text"
              maxLength={120}
              value={locFormDest}
              onChange={(e) => setLocFormDest(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Current Transit Checkpoint *
          </label>
          <input
            type="text"
            required
            autoFocus
            maxLength={160}
            value={locFormTransit}
            onChange={(e) => setLocFormTransit(e.target.value)}
            placeholder="e.g., En route to Retail Store / Nkawkaw Transit Hub"
            className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
          />
          <div className="flex flex-wrap gap-1.5 mt-2">
            {checkpointPresets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setLocFormTransit(preset)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-[11px]"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Carrier / Handler
            </label>
            <input
              type="text"
              maxLength={120}
              value={locFormCarrier}
              onChange={(e) => setLocFormCarrier(e.target.value)}
              placeholder="Driver / Van / Staff Name"
              className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Estimated Arrival (ETA)
            </label>
            <input
              type="text"
              maxLength={64}
              value={locFormEta}
              onChange={(e) => setLocFormEta(e.target.value)}
              placeholder="e.g., Today 17:00"
              className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Dispatch / Route Notes
          </label>
          <input
            type="text"
            maxLength={400}
            value={locFormNotes}
            onChange={(e) => setLocFormNotes(e.target.value)}
            placeholder="Optional seal number or route remarks"
            className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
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
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {submitting
              ? 'Saving...'
              : mode === 'dispatch'
                ? 'Confirm Dispatch & Deduct Source'
                : 'Save Transit Location'}
          </button>
        </div>
      </form>
    </div>
  );
}
