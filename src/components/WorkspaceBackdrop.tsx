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
      className="no-print pointer-events-none absolute inset-0 overflow-hidden z-0 select-none"
    >
      {/* Ultra-faint ambient retail & POS scene */}
      {!imageFailed && (
        <img
          src={supermarketPosBackdrop}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
          className="absolute inset-0 w-full h-full object-cover object-center opacity-[0.035] dark:opacity-[0.055] blur-[1.5px] scale-[1.03]"
        />
      )}

      {/* Clean ash/white translucent veil with gentle neutral shadow depth */}
      <div
        className="absolute inset-0 bg-gradient-to-br from-[#FFFFFF]/92 via-[#F4F5F6]/88 to-[#ECEEEF]/92 dark:from-[#101214]/92 dark:via-[#14161A]/88 dark:to-[#0C0D10]/94"
      />

      {/* Subtle neutral edge shadow for surface separation */}
      <div
        className="absolute inset-0 shadow-[inset_0_16px_48px_-20px_rgba(15,23,42,0.08)] dark:shadow-[inset_0_24px_68px_-20px_rgba(0,0,0,0.68)]"
      />
    </div>
  );
}
