import React, { memo } from 'react';
import { CreditCard, PauseCircle, ScanBarcode, Search, X } from 'lucide-react';

export interface PosShortcutBarProps {
  hasCartItems: boolean;
  canPay: boolean;
  onSearch: () => void;
  onScan: () => void;
  onHold: () => void;
  onPay: () => void;
  onCloseModal?: () => void;
  anyModalOpen?: boolean;
}

export const PosShortcutBar = memo(function PosShortcutBar({
  hasCartItems,
  canPay,
  onSearch,
  onScan,
  onHold,
  onPay,
  onCloseModal,
  anyModalOpen = false,
}: PosShortcutBarProps) {
  return (
    <div
      className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#64748B] dark:text-slate-400"
      aria-label="Keyboard shortcuts"
    >
      <button
        type="button"
        onClick={onSearch}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:text-[#172033] dark:hover:text-white transition-colors"
      >
        <kbd className="px-1 py-0.2 bg-[#F1F5F9] dark:bg-slate-800 border border-[#CBD5E1] dark:border-slate-600 rounded text-[10px] font-mono font-semibold text-[#172033] dark:text-slate-200">
          F2
        </kbd>
        <Search className="w-3 h-3" />
        <span>Search</span>
      </button>

      <button
        type="button"
        onClick={onHold}
        disabled={!hasCartItems}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-300 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
      >
        <kbd className="px-1 py-0.2 bg-[#F1F5F9] dark:bg-slate-800 border border-[#CBD5E1] dark:border-slate-600 rounded text-[10px] font-mono font-semibold text-[#172033] dark:text-slate-200">
          F4
        </kbd>
        <PauseCircle className="w-3 h-3 text-amber-500" />
        <span>Hold</span>
      </button>

      <button
        type="button"
        onClick={onPay}
        disabled={!hasCartItems || !canPay}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/40 text-[#1D4ED8] dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
      >
        <kbd className="px-1 py-0.2 bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-700 rounded text-[10px] font-mono font-semibold text-[#1D4ED8] dark:text-blue-200">
          F8
        </kbd>
        <CreditCard className="w-3 h-3" />
        <span>Pay</span>
      </button>

      <button
        type="button"
        onClick={onScan}
        className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#0D9488] hover:text-[#172033] dark:hover:text-white transition-colors"
      >
        <kbd className="px-1 py-0.2 bg-[#F1F5F9] dark:bg-slate-800 border border-[#CBD5E1] dark:border-slate-600 rounded text-[10px] font-mono font-semibold text-[#172033] dark:text-slate-200">
          F3
        </kbd>
        <ScanBarcode className="w-3 h-3 text-[#0D9488]" />
        <span>Scan</span>
      </button>

      {anyModalOpen && onCloseModal && (
        <button
          type="button"
          onClick={onCloseModal}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-slate-400 transition-colors"
        >
          <kbd className="px-1 py-0.2 bg-[#F1F5F9] dark:bg-slate-800 border border-[#CBD5E1] dark:border-slate-600 rounded text-[10px] font-mono font-semibold text-[#172033] dark:text-slate-200">
            Esc
          </kbd>
          <X className="w-3 h-3" />
          <span>Close</span>
        </button>
      )}
    </div>
  );
});
