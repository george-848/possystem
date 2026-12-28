import React from 'react';

export function TabPanelFallback({ label = 'Loading section...' }: { label?: string }) {
  return (
    <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 flex items-center justify-center min-h-[220px]">
      <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-xl bg-white/90 dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 shadow-xs text-xs font-medium text-[#64748B] dark:text-slate-300">
        <span className="w-3.5 h-3.5 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
        <span>{label}</span>
      </div>
    </div>
  );
}
