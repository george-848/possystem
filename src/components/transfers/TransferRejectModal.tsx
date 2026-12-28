import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { StockTransfer } from '../../types/pos';

export interface TransferRejectModalProps {
  transfer: StockTransfer | null;
  onClose: () => void;
  reason: string;
  setReason: (value: string) => void;
  submitting: boolean;
  onConfirm: (transfer: StockTransfer, reason: string) => void;
}

export function TransferRejectModal({
  transfer,
  onClose,
  reason,
  setReason,
  submitting,
  onConfirm,
}: TransferRejectModalProps) {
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
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(transfer, reason);
        }}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
            Reject Transfer — {transfer.transferNumber}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Mandatory Rejection Reason *
          </label>
          <textarea
            rows={3}
            required
            autoFocus
            maxLength={400}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why this transfer request is being rejected..."
            className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-rose-500"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !reason.trim()}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            Confirm Rejection
          </button>
        </div>
      </form>
    </div>
  );
}
