import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { formatMoney } from '../lib/money';

export const CORP_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

interface AnimatedCounterProps {
  value: number;
  formatter?: (val: number) => string;
  durationMs?: number;
  className?: string;
}

export function AnimatedCounter({
  value,
  formatter = (v) => String(Math.round(v)),
  durationMs = 200,
  className = '',
}: AnimatedCounterProps) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const startVal = prevRef.current;
    if (startVal === value) {
      setDisplay(value);
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      prevRef.current = value;
      setDisplay(value);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = startVal + (value - startVal) * eased;
      setDisplay(next);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevRef.current = value;
        setDisplay(value);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      prevRef.current = value;
    };
  }, [value, durationMs]);

  return <span className={className}>{formatter(display)}</span>;
}

export function computeSwingPct(current: number, previous: number): number | null {
  if (previous === 0) {
    if (current === 0) return 0;
    return null;
  }
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

interface SwingIndicatorProps {
  current: number;
  previous: number;
  inverse?: boolean;
  suffix?: string;
  className?: string;
  pill?: boolean;
  onDark?: boolean;
}

export function SwingIndicator({
  current,
  previous,
  inverse = false,
  suffix = 'vs prior period',
  className = '',
  pill = false,
  onDark = false,
}: SwingIndicatorProps) {
  const pct = computeSwingPct(current, previous);
  const delta = current - previous;

  if (pct === null) {
    if (pill) {
      return (
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold tabular-nums border ${
            onDark
              ? 'bg-[#0D9488]/25 border-teal-400/35 text-teal-200'
              : 'bg-blue-50 border-blue-200 dark:bg-blue-950/70 dark:border-blue-800 text-[#2563EB] dark:text-blue-300'
          } ${className}`}
        >
          <span>New</span>
        </span>
      );
    }
    return (
      <span
        className={`inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 tabular-nums ${className}`}
      >
        <ArrowUpRight className="w-3 h-3 shrink-0" />
        <span>New activity</span>
        {suffix && <span className="text-[#64748B] dark:text-slate-400 font-normal">{suffix}</span>}
      </span>
    );
  }

  const isZero = Math.abs(pct) < 0.05 || delta === 0;
  const isUp = delta > 0;
  const isGood = isZero ? null : inverse ? !isUp : isUp;

  if (pill) {
    const pillTone = isZero
      ? onDark
        ? 'bg-white/15 border-white/20 text-slate-200'
        : 'bg-slate-100 border-[#E2E8F0] dark:bg-slate-800 dark:border-slate-700 text-[#64748B] dark:text-slate-300'
      : isGood
        ? onDark
          ? 'bg-emerald-500/20 border-emerald-400/35 text-emerald-200'
          : 'bg-emerald-50 border-emerald-200 text-[#16A34A] dark:bg-emerald-950/70 dark:border-emerald-800 dark:text-emerald-300'
        : onDark
          ? 'bg-red-500/20 border-red-400/35 text-red-200'
          : 'bg-red-50 border-red-200 text-[#DC2626] dark:bg-red-950/70 dark:border-red-800 dark:text-red-300';

    return (
      <span
        className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md border text-[11px] font-semibold tabular-nums shrink-0 ${pillTone} ${className}`}
      >
        {!isZero && (isUp ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />)}
        <span>{isZero ? '0.0%' : `${isUp ? '+' : '-'}${Math.abs(pct).toFixed(1)}%`}</span>
      </span>
    );
  }

  const toneClass = isZero
    ? 'text-[#64748B] dark:text-slate-400'
    : isGood
      ? 'text-[#16A34A] dark:text-emerald-400'
      : 'text-[#DC2626] dark:text-red-400';

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${toneClass} ${className}`}
    >
      {isZero ? (
        <Minus className="w-3 h-3 shrink-0" />
      ) : isUp ? (
        <ArrowUpRight className="w-3 h-3 shrink-0" />
      ) : (
        <ArrowDownRight className="w-3 h-3 shrink-0" />
      )}
      <span>
        {isUp && !isZero ? '+' : ''}
        {pct.toFixed(1)}%
      </span>
      {suffix && <span className="text-[#64748B] dark:text-slate-400 font-normal">{suffix}</span>}
    </span>
  );
}

interface RadialArcGaugeProps {
  percentage: number;
  color: string;
  trackColor?: string;
  size?: number;
  strokeWidth?: number;
  onDark?: boolean;
}

export function RadialArcGauge({
  percentage,
  color,
  trackColor,
  size = 110,
  strokeWidth = 10,
  onDark = false,
}: RadialArcGaugeProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(percentage)));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const arcLength = circumference * 0.75;
  const filledLength = (clamped / 100) * arcLength;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={trackColor || 'currentColor'}
          className={!trackColor ? 'text-[#E2E8F0] dark:text-slate-700/80' : undefined}
          strokeWidth={strokeWidth}
          strokeDasharray={`${arcLength} ${circumference}`}
          strokeLinecap="round"
          transform={`rotate(135 ${size / 2} ${size / 2})`}
        />
        {clamped > 0 ? (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            initial={{ strokeDasharray: `0 ${circumference}` }}
            animate={{ strokeDasharray: `${filledLength} ${circumference}` }}
            transition={{ duration: 0.6, ease: CORP_EASE }}
            transform={`rotate(135 ${size / 2} ${size / 2})`}
          />
        ) : (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`1 ${circumference}`}
            transform={`rotate(135 ${size / 2} ${size / 2})`}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span
          className={`${size < 96 ? 'text-sm' : 'text-lg'} font-bold font-mono tabular-nums ${
            onDark ? 'text-white' : 'text-[#172033] dark:text-white'
          }`}
        >
          {clamped}%
        </span>
      </div>
    </div>
  );
}

interface TooltipPayloadEntry {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
}

interface CorporateTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadEntry[];
  label?: string | number;
  currencySymbol?: string;
  percentKeys?: string[];
  countKeys?: string[];
}

export function CorporateChartTooltip({
  active,
  payload,
  label,
  currencySymbol = 'GH₵',
  percentKeys = ['marginPct', 'sharePct'],
  countKeys = ['txCount', 'count', 'units', 'skuCount', 'salesCount'],
}: CorporateTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] shadow-xl overflow-hidden text-xs min-w-[180px]">
      {label !== undefined && label !== '' && (
        <div className="px-3 py-1.5 font-semibold text-white bg-gradient-to-r from-[#14243A] via-[#1E3352] to-[#1D4ED8] border-b border-slate-700/60 text-[11px]">
          <span>{label}</span>
        </div>
      )}
      <div className="px-3 py-2 space-y-1.5">
        {payload.map((entry, idx) => {
          const rawVal = Number(entry.value ?? 0);
          const keyStr = String(entry.dataKey || '');
          const isPercent = percentKeys.includes(keyStr);
          const isCount = countKeys.includes(keyStr);
          const formatted = isPercent
            ? `${rawVal.toFixed(1)}%`
            : isCount
              ? rawVal.toLocaleString()
              : formatMoney(Math.round(rawVal * 100), currencySymbol);

          return (
            <div key={`${keyStr}_${idx}`} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-2 text-[#64748B] dark:text-slate-300 truncate max-w-[145px]">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0 shadow-2xs"
                  style={{ backgroundColor: entry.color || '#2563EB' }}
                />
                <span className="truncate font-medium">{entry.name || keyStr}</span>
              </span>
              <span className="font-mono tabular-nums font-bold text-[#172033] dark:text-white shrink-0">
                {formatted}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface SegmentedOption<T extends string> {
  key: T;
  label: string;
}

interface AnimatedSegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  layoutId: string;
}

export function AnimatedSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  layoutId,
}: AnimatedSegmentedControlProps<T>) {
  return (
    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 shadow-2xs">
      {options.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            onClick={() => onChange(opt.key)}
            className={`relative px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'text-white'
                : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                className="absolute inset-0 rounded-md bg-gradient-to-r from-[#14243A] to-[#2563EB] shadow-xs"
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export type ChartAccentTone =
  | 'blue'
  | 'teal'
  | 'emerald'
  | 'amber'
  | 'indigo'
  | 'violet'
  | 'cyan'
  | 'rose';

const CHART_ACCENT_BARS: Record<ChartAccentTone, string> = {
  blue: 'from-[#2563EB] via-[#3B82F6] to-[#38BDF8]',
  teal: 'from-[#0D9488] via-[#14B8A6] to-[#2DD4BF]',
  emerald: 'from-[#16A34A] via-[#22C55E] to-[#10B981]',
  amber: 'from-[#D97706] via-[#F59E0B] to-[#FBBF24]',
  indigo: 'from-[#4F46E5] via-[#6366F1] to-[#3B82F6]',
  violet: 'from-[#7C3AED] via-[#8B5CF6] to-[#6366F1]',
  cyan: 'from-[#0891B2] via-[#06B6D4] to-[#14B8A6]',
  rose: 'from-[#DC2626] via-[#E11D48] to-[#F43F5E]',
};

const CHART_KICKER_TONES: Record<ChartAccentTone, string> = {
  blue: 'text-[#2563EB] dark:text-blue-400',
  teal: 'text-[#0D9488] dark:text-teal-400',
  emerald: 'text-[#16A34A] dark:text-emerald-400',
  amber: 'text-[#D97706] dark:text-amber-400',
  indigo: 'text-[#4F46E5] dark:text-indigo-400',
  violet: 'text-[#7C3AED] dark:text-violet-400',
  cyan: 'text-[#0891B2] dark:text-cyan-400',
  rose: 'text-[#DC2626] dark:text-rose-400',
};

interface ChartCardProps {
  title: string;
  subtitle?: string;
  kicker?: string;
  icon?: React.ReactNode;
  accentTone?: ChartAccentTone;
  rightSlot?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  delay?: number;
  className?: string;
}

export function CorporateChartCard({
  title,
  subtitle,
  kicker,
  icon,
  accentTone = 'blue',
  rightSlot,
  footer,
  children,
  className = '',
}: ChartCardProps) {
  return (
    <div
      className={`group api-glass-card corp-card-hover overflow-hidden flex flex-col h-full ${className}`}
    >
      <div className={`h-[3px] w-full bg-gradient-to-r ${CHART_ACCENT_BARS[accentTone]}`} />
      <div className="api-glass-header-strip px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {icon}
          <div className="min-w-0">
            {kicker && (
              <p className={`text-[10px] font-bold uppercase tracking-[0.08em] leading-tight truncate ${CHART_KICKER_TONES[accentTone]}`}>
                {kicker}
              </p>
            )}
            <h3 className="text-sm font-semibold text-[#172033] dark:text-white truncate leading-snug">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate leading-tight mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {rightSlot && <div className="flex items-center gap-2 shrink-0">{rightSlot}</div>}
      </div>
      <div className="flex-1 flex flex-col min-h-0">{children}</div>
      {footer && (
        <div className="px-4 py-2.5 border-t border-[#DCE4F0] dark:border-slate-800 bg-gradient-to-r from-[#F8FAFF] to-[#EEF3FB] dark:from-[#0E1829] dark:to-[#111C2E] text-xs">
          {footer}
        </div>
      )}
    </div>
  );
}
