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
          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums border ${
            onDark
              ? 'bg-[#D1FAE5] border-[#6EE7B7] text-[#065F46]'
              : 'bg-[#DCE6FF] border-[#B6CAFF] dark:bg-blue-950/75 dark:border-blue-700/60 text-[#1D3FD1] dark:text-blue-200'
          } ${className}`}
        >
          <span>+ Active</span>
        </span>
      );
    }
    return (
      <span
        className={`inline-flex items-center gap-1 text-[11px] font-semibold text-[#2546D0] dark:text-blue-400 tabular-nums ${className}`}
      >
        <ArrowUpRight className="w-3 h-3 shrink-0 hubnet-icon-swing" />
        <span>New activity</span>
        {suffix && <span className="text-slate-600 dark:text-slate-400 font-normal">{suffix}</span>}
      </span>
    );
  }

  const isZero = Math.abs(pct) < 0.05 || delta === 0;
  const isUp = delta > 0;
  const isGood = isZero ? null : inverse ? !isUp : isUp;

  if (pill) {
    const pillTone = isZero
      ? onDark
        ? 'bg-white/20 border-white/25 text-white'
        : 'bg-slate-200/80 border-slate-300 dark:bg-slate-800 dark:border-slate-700 text-slate-700 dark:text-slate-200'
      : isGood
        ? 'bg-[#D1FAE5] border-[#86EFAC] text-[#065F46] dark:bg-emerald-950/80 dark:border-emerald-700/60 dark:text-emerald-200'
        : 'bg-[#FFE4E6] border-[#FDA4AF] text-[#BE123C] dark:bg-rose-950/80 dark:border-rose-700/60 dark:text-rose-200';

    return (
      <span
        className={`inline-flex items-center gap-0.5 px-2.5 py-0.5 rounded-full border text-[11px] font-bold tabular-nums shrink-0 ${pillTone} ${className}`}
      >
        <span>
          {isZero ? '0.00%' : `${isUp ? '+ ' : '- '}${Math.abs(pct).toFixed(2)}%`}
        </span>
      </span>
    );
  }

  const toneClass = isZero
    ? 'text-slate-600 dark:text-slate-300'
    : isGood
      ? 'text-emerald-700 dark:text-emerald-400'
      : 'text-rose-700 dark:text-rose-400';

  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${toneClass} ${className}`}>
      {isZero ? (
        <Minus className="w-3 h-3 shrink-0" />
      ) : isUp ? (
        <ArrowUpRight className="w-3 h-3 shrink-0 hubnet-icon-swing" />
      ) : (
        <ArrowDownRight className="w-3 h-3 shrink-0 hubnet-icon-swing" />
      )}
      <span>
        {isUp && !isZero ? '+' : ''}
        {pct.toFixed(1)}%
      </span>
      {suffix && (
        <span className="text-slate-600 dark:text-slate-400 font-normal">{suffix}</span>
      )}
    </span>
  );
}

interface RadialArcGaugeProps {
  percentage: number;
  color: string;
  trackColor?: string;
  size?: number;
  strokeWidth?: number;
}

export function RadialArcGauge({
  percentage,
  color,
  trackColor,
  size = 114,
  strokeWidth = 11,
}: RadialArcGaugeProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(percentage)));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  // 270-degree open bottom arc (75% of circle)
  const arcLength = circumference * 0.75;
  const filledLength = (clamped / 100) * arcLength;

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={trackColor || 'currentColor'}
          className={!trackColor ? 'text-slate-300 dark:text-slate-700/80' : undefined}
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
            transition={{ duration: 0.7, ease: CORP_EASE }}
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
        <span className="text-lg font-extrabold text-[#0F172A] dark:text-white font-mono tabular-nums">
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
  countKeys = ['txCount', 'count', 'units', 'skuCount'],
}: CorporateTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-xl border border-[#CBD8EA] dark:border-blue-400/25 bg-white dark:bg-[#111C34] shadow-[0_14px_30px_rgba(15,23,42,0.16)] dark:shadow-[0_16px_36px_rgba(0,0,0,0.5)] overflow-hidden text-xs min-w-[168px]">
      {label !== undefined && label !== '' && (
        <p className="px-3 py-1.5 font-bold text-[#2546D0] dark:text-blue-300 bg-[#EEF3FA] dark:bg-slate-800/90 border-b border-[#DAE4F2] dark:border-slate-700/80 font-display text-[11.5px]">
          {label}
        </p>
      )}
      <div className="px-3 py-2 space-y-1">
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
              <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 truncate max-w-[140px]">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: entry.color || '#2546D0' }}
                />
                <span className="truncate">{entry.name || keyStr}</span>
              </span>
              <span className="font-mono tabular-nums font-semibold text-[#0F172A] dark:text-white shrink-0">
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
    <div className="inline-flex items-center gap-0.5 p-1 rounded-full bg-[#E6EDF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700/80">
      {options.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            onClick={() => onChange(opt.key)}
            className={`relative px-3 py-1 text-[11px] font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'text-[#1D3FD1] dark:text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                className="absolute inset-0 rounded-full bg-white dark:bg-[#1C2B4B] shadow-xs border border-[#C7D5E8] dark:border-blue-400/30"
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
      className={`group api-glass-card overflow-hidden flex flex-col ${className}`}
    >
      <div className="api-glass-header-strip px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {icon}
          <div className="min-w-0">
            {kicker && (
              <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-600 dark:text-slate-300 leading-tight truncate">
                {kicker}
              </p>
            )}
            <h3 className="text-[13.5px] font-bold text-[#0F172A] dark:text-white font-display truncate leading-snug">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate leading-tight">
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
