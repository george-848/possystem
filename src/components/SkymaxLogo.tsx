import React, { useState } from 'react';

export const SKYMAX_LOGO_URL = 'https://i.imgur.com/qp4tkqX.png';

interface SkymaxLogoProps {
  /** Tailwind size classes for the logo wrapper (e.g., "w-9 h-9"). */
  className?: string;
  /** Border radius class (e.g., "rounded-xl", "rounded-lg"). */
  roundedClassName?: string;
  /** Optional alt text for accessibility. */
  alt?: string;
}

/**
 * Shared SkymaxPOS brand mark used across auth screens, loading shells,
 * setup headers, and fallback workspace avatars.
 * Falls back cleanly to the geometric mark when offline or blocked.
 */
export function SkymaxLogo({
  className = 'h-11 w-auto max-w-[120px]',
  roundedClassName = 'rounded-xl',
  alt = 'SkymaxPOS',
}: SkymaxLogoProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <span
        className={`${className} aspect-square ${roundedClassName} bg-gradient-to-br from-[#2563EB] to-[#0D9488] flex items-center justify-center shrink-0 shadow-md shadow-[#2563EB]/25`}
      >
        <svg
          viewBox="0 0 24 24"
          className="w-[55%] h-[55%] text-white"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4 16.5L9.5 11L13.5 14.5L20 7.5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M15.5 7.5H20V12"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    );
  }

  return (
    <span
      className={`${className} ${roundedClassName} inline-flex items-center justify-center overflow-hidden shrink-0`}
    >
      <img
        src={SKYMAX_LOGO_URL}
        alt={alt}
        referrerPolicy="no-referrer"
        loading="eager"
        decoding="async"
        onError={() => setFailed(true)}
        className="h-full w-auto max-w-full object-contain"
      />
    </span>
  );
}
