import React from 'react';

/**
 * Clean, lightweight translucent workspace backdrop rendered strictly behind
 * the main content area (never applied to the dark navy sidebar).
 */
export function WorkspaceBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="no-print pointer-events-none absolute inset-0 overflow-hidden select-none"
    >

      {/* Clean neutral canvas with subtle depth */}
      <div
        className="absolute inset-0 bg-[#F8FAFC] dark:bg-[#0B1320]"
      />
      <div
        className="absolute inset-0 bg-gradient-to-b from-white/70 via-transparent to-slate-200/30 dark:from-[#0F1A2E]/40 dark:via-transparent dark:to-black/30"
      />
    </div>
  );
}
