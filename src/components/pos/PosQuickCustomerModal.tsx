import React, { useEffect } from 'react';
import { UserPlus, X } from 'lucide-react';

export interface PosQuickCustomerModalProps {
  open: boolean;
  onClose: () => void;
  name: string;
  onNameChange: (value: string) => void;
  phone: string;
  onPhoneChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function PosQuickCustomerModal({
  open,
  onClose,
  name,
  onNameChange,
  phone,
  onPhoneChange,
  onSubmit,
}: PosQuickCustomerModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#0B1320]/70 p-4"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-quick-customer-title"
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 shadow-[0_24px_64px_-20px_rgba(15,23,42,0.45)] overflow-hidden my-auto"
      >
        <div className="px-4 py-3 bg-gradient-to-r from-[#0F1F38] to-[#1E3352] text-white flex items-center justify-between gap-2 border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#2563EB] shadow-sm shadow-blue-900/40 text-white flex items-center justify-center shrink-0">
              <UserPlus className="w-4 h-4" />
            </span>
            <h3
              id="pos-quick-customer-title"
              className="text-[13.5px] font-bold tracking-tight text-white truncate"
            >
              Quick Register Customer
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customer dialog"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
              Full Name <span className="text-[#DC2626]">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder="e.g. Ama Mensah"
              className="w-full h-10 px-3.5 text-sm bg-white dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-white rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
              Phone
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => onPhoneChange(e.target.value)}
              placeholder="Optional mobile number"
              className="w-full h-10 px-3.5 text-sm bg-white dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-white rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0E1729] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="h-9 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-xs font-bold text-white shadow-sm shadow-blue-700/25 transition-colors"
          >
            Save Customer
          </button>
        </div>
      </form>
    </div>
  );
}
