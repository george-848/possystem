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
  durationMs = 480,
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
      // Cubic ease-out settling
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
    return null; // New baseline activity
  }
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

interface SwingIndicatorProps {
  current: number;
  previous: number;
  inverse?: boolean; // true when lower is better (e.g., expenses/refunds)
  suffix?: string;
  className?: string;
}

export function SwingIndicator({
  current,
  previous,
  inverse = false,
  suffix = 'vs prior period',
  className = '',
}: SwingIndicatorProps) {
  const pct = computeSwingPct(current, previous);
  const delta = current - previous;

  if (pct === null) {
    return (
      <span
        className={`inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 tabular-nums ${className}`}
      >
        <ArrowUpRight className="w-3 h-3 shrink-0" />
        <span>New activity</span>
        {suffix && <span className="text-slate-400 dark:text-slate-500 font-normal">{suffix}</span>}
      </span>
    );
  }

  const isZero = Math.abs(pct) < 0.05 || delta === 0;
  const isUp = delta > 0;
  const isGood = isZero ? null : inverse ? !isUp : isUp;

  const toneClass = isZero
    ? 'text-slate-500 dark:text-slate-400'
    : isGood
      ? 'text-emerald-700 dark:text-emerald-400'
      : 'text-rose-600 dark:text-rose-400';

  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${toneClass} ${className}`}>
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
      {suffix && (
        <span className="text-slate-500 dark:text-slate-400 font-normal">{suffix}</span>
      )}
    </span>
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
  countKeys = ['txCount', 'count', 'units', 'skuCount'],
}: CorporateTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-xl px-3 py-2 text-xs min-w-[168px]">
      {label !== undefined && label !== '' && (
        <p className="font-semibold text-slate-900 dark:text-slate-100 pb-1.5 mb-1.5 border-b border-slate-100 dark:border-slate-800 font-display">
          {label}
        </p>
      )}
      <div className="space-y-1">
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
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 truncate max-w-[140px]">
                <span
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: entry.color || '#4F46E5' }}
                />
                <span className="truncate">{entry.name || keyStr}</span>
              </span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 shrink-0">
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
    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80">
      {options.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            onClick={() => onChange(opt.key)}
            className={`relative px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                className="absolute inset-0 rounded-md bg-white dark:bg-slate-900 shadow-xs border border-slate-200/70 dark:border-slate-700"
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

interface ChartCardProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  delay?: number;
  className?: string;
}

export function CorporateChartCard({
  title,
  subtitle,
  icon,
  rightSlot,
  children,
  delay = 0,
  className = '',
}: ChartCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay, ease: CORP_EASE }}
      className={`bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-none overflow-hidden ${className}`}
    >
      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {icon}
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-display truncate">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {rightSlot && <div className="flex items-center gap-2 shrink-0">{rightSlot}</div>}
      </div>
      {children}
    </motion.div>
  );
}
