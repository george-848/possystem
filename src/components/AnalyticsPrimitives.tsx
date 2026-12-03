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
    <div className="rounded-[10px] border border-[#b9cdf0] dark:border-[#304667] bg-white/95 dark:bg-[#10193a]/95 backdrop-blur-md shadow-[0_10px_24px_rgba(45,70,150,0.18)] dark:shadow-none overflow-hidden text-xs min-w-[168px]">
      {label !== undefined && label !== '' && (
        <p className="px-2.5 py-1.5 font-semibold text-[#3449a0] dark:text-[#b8c7ff] bg-[#eef3ff] dark:bg-[#182544] border-b border-[#d9e5ff] dark:border-[#263257] font-display text-[11.5px]">
          {label}
        </p>
      )}
      <div className="px-2.5 py-1.5 space-y-1">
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
              <span className="inline-flex items-center gap-1.5 text-[#5a6c85] dark:text-[#cbd5e1] truncate max-w-[140px]">
                <span
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: entry.color || '#3454D1' }}
                />
                <span className="truncate">{entry.name || keyStr}</span>
              </span>
              <span className="font-mono tabular-nums font-semibold text-[#19324f] dark:text-[#e7eaf3] shrink-0">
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
    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#eef1ff]/80 dark:bg-[#10193a] border border-[#dce4f5] dark:border-[#304667]">
      {options.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            onClick={() => onChange(opt.key)}
            className={`relative px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'text-[#3454d1] dark:text-white'
                : 'text-[#7587a7] dark:text-[#aebbd0] hover:text-[#283c50] dark:hover:text-white'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                className="absolute inset-0 rounded-md bg-white dark:bg-[#1e2d52] shadow-xs border border-[#cbd4ff]/70 dark:border-[#5274ad]/50"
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
  kicker?: string;
  icon?: React.ReactNode;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  delay?: number;
  className?: string;
}

export function CorporateChartCard({
  title,
  subtitle,
  kicker,
  icon,
  rightSlot,
  children,
  delay = 0,
  className = '',
}: ChartCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, delay, ease: CORP_EASE }}
      className={`group hubnet-card overflow-hidden flex flex-col ${className}`}
    >
      <div className="hubnet-card-header px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <div className="min-w-0">
            {kicker && (
              <p className="text-[10.5px] font-semibold text-[#8795a7] dark:text-[#94a3b8] leading-tight truncate">
                {kicker}
              </p>
            )}
            <h3 className="text-[13px] font-bold text-[#19324f] dark:text-[#e7eaf3] font-display truncate leading-snug">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[11px] text-[#7587a7] dark:text-[#aebbd0] truncate leading-tight">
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
