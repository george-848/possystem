import React, { useEffect } from 'react';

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
      className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#0B1320]/70 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="api-glass-card rounded-xl max-w-sm w-full p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto my-auto"
      >
        <h3 className="text-sm font-bold text-[#172033] dark:text-white">
          Quick Register Customer
        </h3>
        <div>
          <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
            Full Name *
          </label>
          <input
            type="text"
            required
            autoFocus
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-white rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">
            Phone
          </label>
          <input
            type="text"
            value={phone}
            onChange={(e) => onPhoneChange(e.target.value)}
            className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-white rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="api-pill-btn px-4 py-1.5 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors"
          >
            Save Customer
          </button>
        </div>
      </form>
    </div>
  );
}
