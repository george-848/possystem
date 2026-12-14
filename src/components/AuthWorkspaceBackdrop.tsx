import React, { useState } from 'react';
import {
  BarChart3,
  Boxes,
  Building2,
  Calculator,
  CreditCard,
  Layers,
  Package,
  Receipt,
  ScanBarcode,
  ShieldCheck,
  ShoppingCart,
  Store,
  Wallet,
} from 'lucide-react';
import supermarketPosBackdrop from '../assets/images/supermarket_pos_warehouse_1796215878412.jpg';

export type AuthBackdropMode = 'ambient' | 'preparing';

interface AuthWorkspaceBackdropProps {
  mode?: AuthBackdropMode;
}

const PREP_BACKGROUND_ICONS = [
  {
    Icon: ShoppingCart,
    posClass: 'top-[10%] left-[8%] sm:left-[12%]',
    sizeClass: 'w-12 h-12 sm:w-14 sm:h-14',
    iconSize: 'w-5 h-5 sm:w-6 sm:h-6',
    toneClass: 'border-blue-400/25 bg-blue-500/10 text-blue-300',
    animClass: 'auth-icon-float-a',
    delay: '0s',
  },
  {
    Icon: ScanBarcode,
    posClass: 'top-[14%] right-[9%] sm:right-[14%]',
    sizeClass: 'w-12 h-12 sm:w-14 sm:h-14',
    iconSize: 'w-5 h-5 sm:w-6 sm:h-6',
    toneClass: 'border-teal-400/25 bg-teal-500/10 text-teal-300',
    animClass: 'auth-icon-float-b',
    delay: '-1.4s',
  },
  {
    Icon: Package,
    posClass: 'top-[36%] left-[5%] sm:left-[9%] hidden sm:flex',
    sizeClass: 'w-13 h-13',
    iconSize: 'w-5 h-5',
    toneClass: 'border-sky-400/20 bg-sky-500/10 text-sky-300',
    animClass: 'auth-icon-float-c',
    delay: '-2.6s',
  },
  {
    Icon: BarChart3,
    posClass: 'top-[38%] right-[6%] sm:right-[10%] hidden sm:flex',
    sizeClass: 'w-13 h-13',
    iconSize: 'w-5 h-5',
    toneClass: 'border-blue-300/20 bg-blue-500/10 text-blue-200',
    animClass: 'auth-icon-float-a',
    delay: '-3.1s',
  },
  {
    Icon: Receipt,
    posClass: 'bottom-[16%] left-[8%] sm:left-[15%]',
    sizeClass: 'w-12 h-12 sm:w-14 sm:h-14',
    iconSize: 'w-5 h-5 sm:w-6 sm:h-6',
    toneClass: 'border-teal-400/25 bg-teal-500/10 text-teal-200',
    animClass: 'auth-icon-float-b',
    delay: '-0.8s',
  },
  {
    Icon: Store,
    posClass: 'bottom-[14%] right-[9%] sm:right-[15%]',
    sizeClass: 'w-12 h-12 sm:w-14 sm:h-14',
    iconSize: 'w-5 h-5 sm:w-6 sm:h-6',
    toneClass: 'border-blue-400/25 bg-blue-500/10 text-blue-300',
    animClass: 'auth-icon-float-c',
    delay: '-2.1s',
  },
  {
    Icon: CreditCard,
    posClass: 'top-[62%] left-[14%] hidden lg:flex',
    sizeClass: 'w-11 h-11',
    iconSize: 'w-5 h-5',
    toneClass: 'border-sky-300/20 bg-sky-400/10 text-sky-200',
    animClass: 'auth-icon-float-a',
    delay: '-4.2s',
  },
  {
    Icon: Boxes,
    posClass: 'top-[60%] right-[14%] hidden lg:flex',
    sizeClass: 'w-11 h-11',
    iconSize: 'w-5 h-5',
    toneClass: 'border-teal-300/20 bg-teal-400/10 text-teal-200',
    animClass: 'auth-icon-float-b',
    delay: '-3.7s',
  },
  {
    Icon: Wallet,
    posClass: 'top-[8%] left-[34%] hidden md:flex',
    sizeClass: 'w-10 h-10',
    iconSize: 'w-4 h-4',
    toneClass: 'border-blue-400/20 bg-blue-500/10 text-blue-200',
    animClass: 'auth-icon-float-c',
    delay: '-1.9s',
  },
  {
    Icon: ShieldCheck,
    posClass: 'top-[8%] right-[34%] hidden md:flex',
    sizeClass: 'w-10 h-10',
    iconSize: 'w-4 h-4',
    toneClass: 'border-teal-400/20 bg-teal-500/10 text-teal-200',
    animClass: 'auth-icon-float-a',
    delay: '-2.9s',
  },
  {
    Icon: Layers,
    posClass: 'bottom-[9%] left-[36%] hidden md:flex',
    sizeClass: 'w-10 h-10',
    iconSize: 'w-4 h-4',
    toneClass: 'border-sky-400/20 bg-sky-500/10 text-sky-200',
    animClass: 'auth-icon-float-b',
    delay: '-4.6s',
  },
  {
    Icon: Calculator,
    posClass: 'bottom-[9%] right-[36%] hidden md:flex',
    sizeClass: 'w-10 h-10',
    iconSize: 'w-4 h-4',
    toneClass: 'border-blue-400/20 bg-blue-500/10 text-blue-200',
    animClass: 'auth-icon-float-c',
    delay: '-0.5s',
  },
];

/**
 * Compositor-only (transform + opacity) animated backdrop for authentication
 * and post-login workspace preparation. Avoids expensive CSS filter blurs so
 * animations hold 60fps across desktop and mobile POS hardware.
 */
export function AuthWorkspaceBackdrop({ mode = 'ambient' }: AuthWorkspaceBackdropProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const isPreparing = mode === 'preparing';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none bg-[#0A1526]"
    >
      {/* Subtle drifting retail environment layer */}
      {!imageFailed && (
        <img
          src={supermarketPosBackdrop}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
          className={`auth-kenburns absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
            isPreparing ? 'opacity-20' : 'opacity-25'
          }`}
        />
      )}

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

      {/* Precision Architectural Grid */}
      <svg
        className={`absolute inset-0 w-full h-full transition-opacity duration-500 ${
          isPreparing ? 'opacity-[0.12]' : 'opacity-[0.08]'
        } text-sky-300`}
      >
        <defs>
          <pattern id="auth-grid-pattern" width="44" height="44" patternUnits="userSpaceOnUse">
            <path d="M 44 0 L 0 0 0 44" fill="none" stroke="currentColor" strokeWidth="0.75" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#auth-grid-pattern)" />
      </svg>

      {/* Animated Retail & POS Icon Constellation Background during workspace preparation */}
      {isPreparing && (
        <div className="absolute inset-0 overflow-hidden">
          {PREP_BACKGROUND_ICONS.map((item, idx) => {
            const IconComp = item.Icon;
            return (
              <div
                key={idx}
                style={{ animationDelay: item.delay }}
                className={`absolute ${item.posClass} ${item.sizeClass} ${item.animClass} rounded-2xl border ${item.toneClass} flex items-center justify-center shadow-lg shadow-slate-950/35`}
              >
                <IconComp className={item.iconSize} strokeWidth={1.75} />
              </div>
            );
          })}
        </div>
      )}

      {/* Diagonal Light Sweep */}
      <div
        className={`auth-beam-sweep absolute -inset-y-1/2 -left-1/3 w-2/3 transition-opacity duration-500 ${
          isPreparing ? 'opacity-60' : 'opacity-30'
        }`}
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, rgba(96, 165, 250, 0.14) 45%, rgba(45, 212, 191, 0.12) 55%, transparent 100%)',
        }}
      />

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
          <div className="relative w-14 h-14 flex items-center justify-center">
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
            <div className="relative w-11 h-11 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#0D9488] flex items-center justify-center shadow-lg shadow-blue-950/50">
              <Building2 className="w-5 h-5 text-white" />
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
