import React, { useState } from 'react';
import supermarketPosBackdrop from '../assets/images/supermarket_pos_warehouse_1796215878412.jpg';

/**
 * Faint, softly shadowed translucent workspace backdrop rendered strictly behind
 * the main content area (never applied to the dark navy sidebar).
 */
export function WorkspaceBackdrop() {
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <div
      aria-hidden="true"
      className="no-print pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      {/* Ultra-faint ambient retail & POS scene */}
      {!imageFailed && (
        <img
          src={supermarketPosBackdrop}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
          className="absolute inset-0 w-full h-full object-cover object-center opacity-[0.03] dark:opacity-[0.05]"
        />
      )}

      {/* Clean slate/white veil with gentle neutral depth */}
      <div
        className="absolute inset-0 bg-gradient-to-br from-[#FFFFFF]/92 via-[#F5F7FB]/88 to-[#EDF2F7]/92 dark:from-[#0B1320]/94 dark:via-[#111C2E]/90 dark:to-[#09101C]/95"
      />

      {/* Subtle ambient depth */}
      <div
        className="absolute inset-0 shadow-[inset_0_16px_48px_-24px_rgba(15,23,42,0.06)] dark:shadow-[inset_0_24px_68px_-24px_rgba(0,0,0,0.65)]"
      />
    </div>
  );
}
