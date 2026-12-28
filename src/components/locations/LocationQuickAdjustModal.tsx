import React, { memo, useEffect } from 'react';
import { X } from 'lucide-react';

export interface LocationQuickAdjustTarget {
  productId: string;
  productName: string;
  baseUnit: string;
  currentQty: number;
}

export interface LocationQuickAdjustModalProps {
  adjustTarget: LocationQuickAdjustTarget | null;
  locationName: string;
  adjustMode: 'add' | 'reduce' | 'set';
  setAdjustMode: (mode: 'add' | 'reduce' | 'set') => void;
  adjustQty: string;
  setAdjustQty: (qty: string) => void;
  adjustReason: string;
  setAdjustReason: (reason: string) => void;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const LocationQuickAdjustModal = memo(function LocationQuickAdjustModal({
  adjustTarget,
  locationName,
  adjustMode,
  setAdjustMode,
  adjustQty,
  setAdjustQty,
  adjustReason,
  setAdjustReason,
  submitting,
  onClose,
  onSubmit,
}: LocationQuickAdjustModalProps) {
  useEffect(() => {
    if (!adjustTarget) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [adjustTarget, submitting, onClose]);

  if (!adjustTarget) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
              Adjust Location Stock
            </h3>
            <p className="text-xs text-slate-500">
              {adjustTarget.productName} · {locationName} (Current: {adjustTarget.currentQty}{' '}
              {adjustTarget.baseUnit})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[
            { id: 'add', label: 'Add (+)' },
            { id: 'reduce', label: 'Reduce (-)' },
            { id: 'set', label: 'Set Exact' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setAdjustMode(opt.id as 'add' | 'reduce' | 'set')}
              className={`py-2 rounded-lg text-xs font-semibold border ${
                adjustMode === opt.id
                  ? 'bg-[#2563EB] text-white border-[#2563EB]'
                  : 'border-[#E2E8F0] dark:border-slate-700'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">
            Quantity ({adjustTarget.baseUnit})
          </label>
          <input
            type="number"
            autoFocus
            min="0"
            step="any"
            required
            value={adjustQty}
            onChange={(e) => setAdjustQty(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Reason / Reference</label>
          <input
            type="text"
            value={adjustReason}
            onChange={(e) => setAdjustReason(e.target.value)}
            placeholder="Cycle count reconciliation, damage, restock..."
            className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
          >
            {submitting ? 'Saving...' : 'Save Adjustment'}
          </button>
        </div>
      </form>
    </div>
  );
});
