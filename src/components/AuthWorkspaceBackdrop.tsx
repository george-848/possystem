import React from 'react';
import {
  BarChart3,
  Package,
  Receipt,
  ShoppingCart,
} from 'lucide-react';
import { SkymaxLogo } from './SkymaxLogo';

export type AuthBackdropMode = 'ambient' | 'preparing';

interface AuthWorkspaceBackdropProps {
  mode?: AuthBackdropMode;
}

/**
 * Compositor-only (transform + opacity) animated backdrop for authentication
 * and post-login workspace preparation. Avoids expensive CSS filter blurs so
 * animations hold 60fps across desktop and mobile POS hardware.
 */
export function AuthWorkspaceBackdrop({ mode = 'ambient' }: AuthWorkspaceBackdropProps) {
  const isPreparing = mode === 'preparing';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none bg-[#0A1526]"
    >
      {/* Deep Navy Gradient Veil */}
      <div
        className={`absolute inset-0 transition-opacity duration-500 ${
          isPreparing
            ? 'bg-gradient-to-br from-[#091324]/90 via-[#102038]/84 to-[#07101E]/95'
            : 'bg-gradient-to-br from-[#14243A]/85 via-[#102038]/76 to-[#091220]/90'
        }`}
      />

      {/* Luminous Cobalt & Teal Radial Fields (GPU transform-only, zero blur filter) */}
      <div
        className={`auth-orb-a absolute -top-[22%] -left-[12%] w-[65vw] max-w-[820px] aspect-square rounded-full transition-opacity duration-500 ${
          isPreparing ? 'opacity-90' : 'opacity-65'
        }`}
        style={{
          background:
            'radial-gradient(circle at center, rgba(37, 99, 235, 0.34) 0%, rgba(37, 99, 235, 0.1) 42%, transparent 72%)',
        }}
      />
      <div
        className={`auth-orb-b absolute -bottom-[26%] -right-[10%] w-[62vw] max-w-[780px] aspect-square rounded-full transition-opacity duration-500 ${
          isPreparing ? 'opacity-90' : 'opacity-65'
        }`}
        style={{
          background:
            'radial-gradient(circle at center, rgba(13, 148, 136, 0.28) 0%, rgba(13, 148, 136, 0.08) 44%, transparent 72%)',
        }}
      />
      <div
        className={`auth-orb-c absolute top-[18%] left-[30%] w-[46vw] max-w-[600px] aspect-square rounded-full transition-opacity duration-500 ${
          isPreparing ? 'opacity-80' : 'opacity-45'
        }`}
        style={{
          background:
            'radial-gradient(circle at center, rgba(59, 130, 246, 0.22) 0%, rgba(59, 130, 246, 0.05) 45%, transparent 72%)',
        }}
      />

      {/* Subtle Architectural Grid */}
      <svg
        className={`absolute inset-0 w-full h-full ${
          isPreparing ? 'opacity-[0.1]' : 'opacity-[0.07]'
        } text-sky-300`}
      >
        <defs>
          <pattern id="auth-grid-pattern" width="44" height="44" patternUnits="userSpaceOnUse">
            <path d="M 44 0 L 0 0 0 44" fill="none" stroke="currentColor" strokeWidth="0.75" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#auth-grid-pattern)" />
      </svg>

      {/* Subtle Corner Vignette */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse at center, transparent 48%, rgba(6, 12, 24, 0.58) 100%)',
        }}
      />
    </div>
  );
}

interface WorkspacePrepScreenProps {
  title?: string;
  subtitle?: string;
}

/**
 * Full-screen animated workspace preparation stage shown seamlessly after
 * login while profile, branch permissions, and organization context hydrate.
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

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-white/15 bg-[#0F1E34]/88 shadow-2xl px-7 py-9 text-center">
        {/* Animated Orbital Emblem & Conic Ring */}
        <div className="relative mx-auto mb-6 w-24 h-24 flex items-center justify-center">
          {/* Outer breathing halo */}
          <div
            aria-hidden="true"
            className="auth-halo-breathe absolute inset-0 rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(59,130,246,0.28) 0%, rgba(13,148,136,0.14) 55%, transparent 75%)',
            }}
          />

          {/* Orbiting POS mini-icons ring */}
          <div
            aria-hidden="true"
            className="auth-orbit-spin absolute inset-0 rounded-full border border-dashed border-sky-300/25"
          >
            <span className="auth-orbit-counter absolute -top-2 left-1/2 -translate-x-1/2 w-5 h-5 rounded-md bg-[#142946] border border-blue-400/45 flex items-center justify-center text-blue-300 shadow-xs">
              <ShoppingCart className="w-2.5 h-2.5" />
            </span>
            <span className="auth-orbit-counter absolute -bottom-2 left-1/2 -translate-x-1/2 w-5 h-5 rounded-md bg-[#142946] border border-teal-400/45 flex items-center justify-center text-teal-300 shadow-xs">
              <Package className="w-2.5 h-2.5" />
            </span>
            <span className="auth-orbit-counter absolute top-1/2 -right-2 -translate-y-1/2 w-5 h-5 rounded-md bg-[#142946] border border-sky-400/45 flex items-center justify-center text-sky-300 shadow-xs">
              <BarChart3 className="w-2.5 h-2.5" />
            </span>
            <span className="auth-orbit-counter absolute top-1/2 -left-2 -translate-y-1/2 w-5 h-5 rounded-md bg-[#142946] border border-teal-400/45 flex items-center justify-center text-teal-300 shadow-xs">
              <Receipt className="w-2.5 h-2.5" />
            </span>
          </div>

          {/* Inner conic spinner & brand emblem */}
          <div className="relative w-[68px] h-[68px] flex items-center justify-center">
            <div
              aria-hidden="true"
              className="auth-ring-spin absolute inset-0 rounded-2xl"
              style={{
                background:
                  'conic-gradient(from 0deg, rgba(59,130,246,0.95), rgba(20,184,166,0.9), rgba(59,130,246,0.12) 65%, rgba(59,130,246,0.95))',
                padding: '2px',
              }}
            >
              <div className="w-full h-full rounded-[14px] bg-[#0F1E34]" />
            </div>
            <div className="relative flex items-center justify-center shadow-lg shadow-blue-950/50 rounded-xl">
              <SkymaxLogo className="w-[56px] h-[56px]" roundedClassName="rounded-xl" />
            </div>
          </div>
        </div>

        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-sky-300/90">
          SkymaxPOS
        </p>
        <h1 className="mt-1.5 text-xl font-bold tracking-tight text-white">
          {title}
        </h1>
        <p className="mt-2 text-xs text-slate-300 leading-relaxed">
          {subtitle}
        </p>

        {/* Smooth Compositor Progress Track */}
        <div className="mt-6 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
          <div className="auth-progress-sweep h-full w-1/2 rounded-full bg-gradient-to-r from-[#3B82F6] via-[#2DD4BF] to-[#2563EB]" />
        </div>
      </div>
    </div>
  );
}
