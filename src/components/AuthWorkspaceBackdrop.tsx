import React from 'react';
import { SkymaxLogo } from './SkymaxLogo';

export type AuthBackdropMode = 'ambient' | 'preparing';

interface AuthWorkspaceBackdropProps {
  mode?: AuthBackdropMode;
}

/**
 * Calm, high-contrast navy backdrop for authentication and workspace loading.
 * Avoids heavy orbs, floating icons, and CSS blurs for crisp rendering across
 * desktop and mobile POS hardware.
 */
export function AuthWorkspaceBackdrop({ mode = 'ambient' }: AuthWorkspaceBackdropProps) {
  const isPreparing = mode === 'preparing';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none bg-[#0A1526]"
    >
      <div
        className={`absolute inset-0 ${
          isPreparing
            ? 'bg-gradient-to-br from-[#091324] via-[#0F1F38] to-[#07101E]'
            : 'bg-gradient-to-br from-[#0B1628] via-[#102038] to-[#081221]'
        }`}
      />

      {/* Subtle architectural dot/line grid */}
      <svg
        className={`absolute inset-0 w-full h-full ${
          isPreparing ? 'opacity-[0.07]' : 'opacity-[0.05]'
        } text-sky-200`}
      >
        <defs>
          <pattern id="auth-grid-pattern" width="44" height="44" patternUnits="userSpaceOnUse">
            <path d="M 44 0 L 0 0 0 44" fill="none" stroke="currentColor" strokeWidth="0.75" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#auth-grid-pattern)" />
      </svg>

      {/* Soft top-left brand accent glow (static, GPU-cheap) */}
      <div className="absolute -top-32 -left-32 w-[520px] h-[520px] rounded-full bg-[#2563EB]/15" />
      <div className="absolute -bottom-40 -right-40 w-[520px] h-[520px] rounded-full bg-[#0D9488]/10" />
    </div>
  );
}

interface WorkspacePrepScreenProps {
  title?: string;
  subtitle?: string;
}

/**
 * Clean workspace preparation screen shown briefly after login while profile,
 * branch permissions, and organization context load.
 */
export function WorkspacePrepScreen({
  title = 'Preparing your workspace',
  subtitle = 'Loading your organization, branch permissions, and register controls...',
}: WorkspacePrepScreenProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="relative min-h-screen flex items-center justify-center p-6 overflow-hidden bg-[#0A1526] text-white"
    >
      <AuthWorkspaceBackdrop mode="preparing" />

      <div className="relative z-10 w-full max-w-sm rounded-2xl border border-white/12 bg-[#0F1F38]/95 shadow-2xl px-7 py-9 text-center">
        <div className="mx-auto mb-5 w-14 h-14 rounded-xl border border-white/15 bg-[#0B1628] flex items-center justify-center shadow-lg">
          <SkymaxLogo className="w-11 h-11" roundedClassName="rounded-lg" />
        </div>

        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-sky-300/90">
          SkymaxPOS
        </p>
        <h1 className="mt-1.5 text-lg font-bold tracking-tight text-white">
          {title}
        </h1>
        <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
          {subtitle}
        </p>

        <div className="mt-6 h-1 w-full rounded-full bg-white/10 overflow-hidden">
          <div className="auth-progress-sweep h-full w-1/2 rounded-full bg-gradient-to-r from-[#3B82F6] via-[#2DD4BF] to-[#2563EB]" />
        </div>
      </div>
    </div>
  );
}
