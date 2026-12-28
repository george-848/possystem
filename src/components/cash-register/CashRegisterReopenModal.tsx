import React, { useEffect } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { formatMoney } from '../../lib/money';
import type { CashSession } from '../../types/pos';

export interface CashRegisterReopenModalProps {
  target: CashSession | null;
  currencySymbol: string;
  reopenReason: string;
  busy: boolean;
  onReasonChange: (value: string) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const CashRegisterReopenModal = React.memo(function CashRegisterReopenModal({
  target,
  currencySymbol,
  reopenReason,
  busy,
  onReasonChange,
  onClose,
  onSubmit,
}: CashRegisterReopenModalProps) {
  useEffect(() => {
    if (!target) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [target, busy, onClose]);

  if (!target) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/70 p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/60 text-[#F59E0B] dark:text-amber-400 flex items-center justify-center shrink-0">
              <RotateCcw className="w-4 h-4" />
            </span>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Reopen Closed Cash Register
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            aria-label="Close reopen modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5 text-xs text-[#64748B] dark:text-slate-300">
          <p>
            Reopen{' '}
            <strong className="text-[#0F172A] dark:text-white">
              {target.cashierName || target.cashierId}
            </strong>
            &apos;s closed cash shift so missing sales, refunds, cash deposits/withdrawals, or
            opening float corrections can be recorded before closing again.
          </p>
          <div className="p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 flex justify-between tabular-nums text-[#0F172A] dark:text-slate-100">
            <span>Previous Expected:</span>
            <span className="font-semibold">
              {formatMoney(target.expectedClosingBalanceMinor, currencySymbol)}
            </span>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200 mb-1">
            Reason for Reopening (optional)
          </label>
          <input
            type="text"
            autoFocus
            maxLength={300}
            value={reopenReason}
            onChange={(e) => onReasonChange(e.target.value)}
            placeholder="e.g. Missed cash deposit or correction before final close"
            className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] focus:outline-none focus:border-[#2563EB]"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 text-xs font-semibold bg-[#F59E0B] hover:bg-amber-600 text-white rounded-lg shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
          >
            {busy ? 'Reopening...' : 'Reopen Register'}
          </button>
        </div>
      </form>
    </div>
  );
});
