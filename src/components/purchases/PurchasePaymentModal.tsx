import React, { memo, useEffect } from 'react';
import { formatMoney } from '../../lib/money';
import type { Purchase } from '../../types/pos';

export interface PurchasePaymentModalProps {
  paymentModalPo: Purchase | null;
  currency: string;
  paymentAmountStr: string;
  setPaymentAmountStr: (val: string) => void;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const PurchasePaymentModal = memo(function PurchasePaymentModal({
  paymentModalPo,
  currency,
  paymentAmountStr,
  setPaymentAmountStr,
  submitting,
  onClose,
  onSubmit,
}: PurchasePaymentModalProps) {
  useEffect(() => {
    if (!paymentModalPo) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [paymentModalPo, submitting, onClose]);

  if (!paymentModalPo) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
        <h3 className="text-base font-bold text-[#0F172A] dark:text-white mb-1">
          Record Supplier Payment
        </h3>
        <p className="text-xs text-slate-600 dark:text-slate-300 mb-4">
          {paymentModalPo.purchaseNumber} · Balance due:{' '}
          <span className="font-mono font-semibold text-[#0F172A] dark:text-white">
            {formatMoney(paymentModalPo.totalMinor - paymentModalPo.paidMinor, currency)}
          </span>
        </p>
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Payment Amount ({currency || 'GHS'})
            </label>
            <input
              type="number"
              autoFocus
              step="0.01"
              min="0.01"
              required
              value={paymentAmountStr}
              onChange={(e) => setPaymentAmountStr(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              Save Payment
            </button>
          </div>
        </form>
      </div>
    </div>
  );
});
