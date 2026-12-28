import React, { memo, useEffect } from 'react';
import { X } from 'lucide-react';
import { StatusBadge } from '../ui/EnterprisePrimitives';

export interface LocationCustomTypeModalProps {
  open: boolean;
  customTypes: string[];
  newCustomTypeName: string;
  setNewCustomTypeName: (val: string) => void;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const LocationCustomTypeModal = memo(function LocationCustomTypeModal({
  open,
  customTypes,
  newCustomTypeName,
  setNewCustomTypeName,
  submitting,
  onClose,
  onSubmit,
}: LocationCustomTypeModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form onSubmit={onSubmit} className="w-full max-w-md bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
            Custom Location Types
          </h3>
          <button type="button" onClick={onClose} className="p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
        {customTypes.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {customTypes.map((ct) => (
              <StatusBadge key={ct} tone="teal">
                {ct}
              </StatusBadge>
            ))}
          </div>
        )}
        <div>
          <label className="block text-xs font-semibold mb-1">New Custom Location Type</label>
          <input
            type="text"
            autoFocus
            required
            value={newCustomTypeName}
            onChange={(e) => setNewCustomTypeName(e.target.value)}
            placeholder="e.g., Refrigerated Bay, Packaging Zone"
            className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs"
          >
            Close
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
          >
            Add Type
          </button>
        </div>
      </form>
    </div>
  );
});
