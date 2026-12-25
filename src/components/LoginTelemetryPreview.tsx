import React, { useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';

type RangeKey = '7d' | '30d';

interface ChartPoint {
  label: string;
  revenue: number;
  orders: number;
}

const SERIES_BY_RANGE: Record<
  RangeKey,
  {
    subtitle: string;
    total: string;
    delta: string;
    ordersTotal: string;
    avgTicket: string;
    grossMargin: string;
    points: ChartPoint[];
  }
> = {
  '7d': {
    subtitle: 'Last 7 days',
    total: 'GH₵ 48,920',
    delta: '+18.4%',
    ordersTotal: '342',
    avgTicket: 'GH₵ 143',
    grossMargin: '36.8%',
    points: [
      { label: 'Mon', revenue: 4800, orders: 36 },
      { label: 'Tue', revenue: 6200, orders: 44 },
      { label: 'Wed', revenue: 5650, orders: 41 },
      { label: 'Thu', revenue: 7450, orders: 52 },
      { label: 'Fri', revenue: 8920, orders: 63 },
      { label: 'Sat', revenue: 9400, orders: 65 },
      { label: 'Sun', revenue: 6500, orders: 41 },
    ],
  },
  '30d': {
    subtitle: 'Last 30 days',
    total: 'GH₵ 194,650',
    delta: '+24.1%',
    ordersTotal: '1,384',
    avgTicket: 'GH₵ 141',
    grossMargin: '38.2%',
    points: [
      { label: 'W1', revenue: 39200, orders: 288 },
      { label: 'W2', revenue: 44800, orders: 319 },
      { label: 'W3', revenue: 41500, orders: 294 },
      { label: 'W4', revenue: 52400, orders: 366 },
      { label: 'W5', revenue: 58900, orders: 412 },
      { label: 'W6', revenue: 61800, orders: 429 },
      { label: 'Now', revenue: 64200, orders: 448 },
    ],
  },
};

const SVG_W = 460;
const SVG_H = 164;
const PAD_LEFT = 42;
const PAD_RIGHT = 14;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;
const PLOT_W = SVG_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;

function formatCompactMoney(val: number): string {
  if (val >= 1000) return `${Math.round(val / 1000)}k`;
  return String(Math.round(val));
}

function buildSmoothPath(coords: Array<{ x: number; y: number }>): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

/**
 * Lightweight, zero-dependency interactive revenue chart preview for the login
 * screen. Mirrors the dashboard's cobalt-and-teal visual language with zero
 * heavy charting imports or continuous GPU loops.
 */
export function LoginTelemetryPreview() {
  const [range, setRange] = useState<RangeKey>('7d');
  const [activeIndex, setActiveIndex] = useState<number>(5);

  const series = SERIES_BY_RANGE[range];

  const chart = useMemo(() => {
    const maxRaw = Math.max(...series.points.map((p) => p.revenue), 1);
    const maxVal = Math.ceil((maxRaw * 1.15) / 1000) * 1000;
    const stepX = PLOT_W / Math.max(series.points.length, 1);
    const barW = Math.min(24, stepX * 0.44);

    const bars = series.points.map((pt, idx) => {
      const cx = PAD_LEFT + stepX * idx + stepX / 2;
      const ratio = pt.revenue / maxVal;
      const h = Math.max(6, ratio * PLOT_H);
      const y = PAD_TOP + PLOT_H - h;
      return {
        ...pt,
        idx,
        cx,
        barX: cx - barW / 2,
        barW,
        barY: y,
        barH: h,
        lineY: Math.max(PAD_TOP + 2, y - 4),
      };
    });

    const lineCoords = bars.map((b) => ({ x: b.cx, y: b.lineY }));
    const linePath = buildSmoothPath(lineCoords);
    const baseY = PAD_TOP + PLOT_H;
    const areaPath =
      lineCoords.length > 0
        ? `${linePath} L ${lineCoords[lineCoords.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L ${lineCoords[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`
        : '';

    const ticks = [0, 0.5, 1].map((t) => ({
      value: maxVal * t,
      y: PAD_TOP + PLOT_H - t * PLOT_H,
    }));

    return { bars, linePath, areaPath, ticks, baseY };
  }, [series]);

  const safeIndex = Math.min(activeIndex, chart.bars.length - 1);
  const selected = chart.bars[safeIndex];

  return (
    <div className="w-full max-w-[490px] rounded-2xl border border-white/12 bg-[#0B1526]/92 shadow-2xl shadow-black/45 overflow-hidden">
      {/* Top KPI Header */}
      <div className="px-5 pt-4 pb-3 flex items-start justify-between gap-4 border-b border-white/[0.07]">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-400">
              Sales Overview
            </span>
            <span className="text-[11px] text-slate-500">· {series.subtitle}</span>
          </div>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-2xl font-bold tracking-tight text-white tabular-nums font-mono">
              {series.total}
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 tabular-nums">
              <TrendingUp className="w-3 h-3" />
              {series.delta}
            </span>
          </div>
        </div>

        {/* Interactive Range Switcher */}
        <div
          role="tablist"
          aria-label="Chart range"
          className="inline-flex items-center rounded-lg bg-white/[0.05] border border-white/[0.08] p-0.5 shrink-0"
        >
          {(['7d', '30d'] as const).map((key) => {
            const isSelected = range === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setRange(key);
                  setActiveIndex(key === '7d' ? 5 : 6);
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold uppercase tracking-wide transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#2563EB] text-white shadow-xs'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {key}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Interactive SVG Bar + Area Trend Chart */}
      <div className="relative px-3 pt-3 pb-1">
        {/* Selected Point Readout Bar */}
        {selected && (
          <div className="px-2 pb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-400">
              <span className="text-slate-200 font-semibold">{selected.label}</span>
              {' · '}
              <span className="font-mono tabular-nums text-sky-300 font-semibold">
                GH₵ {selected.revenue.toLocaleString()}
              </span>
            </span>
            <span className="font-mono tabular-nums text-teal-300">
              {selected.orders} orders
            </span>
          </div>
        )}

        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label={`Interactive sales trend chart for ${series.subtitle}`}
        >
          <defs>
            <linearGradient id="login-area-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#14B8A6" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="login-bar-active" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#2563EB" />
            </linearGradient>
            <linearGradient id="login-bar-idle" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.18" />
            </linearGradient>
            <linearGradient id="login-line-grad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#2DD4BF" />
            </linearGradient>
          </defs>

          {/* Horizontal Gridlines & Y-Axis Ticks */}
          {chart.ticks.map((tick, i) => (
            <g key={i}>
              <line
                x1={PAD_LEFT}
                y1={tick.y}
                x2={SVG_W - PAD_RIGHT}
                y2={tick.y}
                stroke={i === 0 ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.12)'}
                strokeWidth="1"
                strokeDasharray={i === 0 ? undefined : '3 4'}
              />
              <text
                x={PAD_LEFT - 8}
                y={tick.y + 3.5}
                textAnchor="end"
                className="fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {formatCompactMoney(tick.value)}
              </text>
            </g>
          ))}

          {/* Area Fill Under Trend Curve */}
          <path d={chart.areaPath} fill="url(#login-area-grad)" />

          {/* Revenue Columns */}
          {chart.bars.map((bar) => {
            const isActive = bar.idx === safeIndex;
            return (
              <rect
                key={bar.label}
                x={bar.barX}
                y={bar.barY}
                width={bar.barW}
                height={bar.barH}
                rx="4"
                fill={isActive ? 'url(#login-bar-active)' : 'url(#login-bar-idle)'}
                className="transition-opacity duration-150"
              />
            );
          })}

          {/* Smooth Trend Line */}
          <path
            d={chart.linePath}
            fill="none"
            stroke="url(#login-line-grad)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Data Nodes */}
          {chart.bars.map((bar) => {
            const isActive = bar.idx === safeIndex;
            return (
              <g key={`dot-${bar.label}`}>
                {isActive && (
                  <circle
                    cx={bar.cx}
                    cy={bar.lineY}
                    r="8"
                    fill="#38BDF8"
                    fillOpacity="0.22"
                  />
                )}
                <circle
                  cx={bar.cx}
                  cy={bar.lineY}
                  r={isActive ? 4 : 2.5}
                  fill={isActive ? '#FFFFFF' : '#2DD4BF'}
                  stroke={isActive ? '#0EA5E9' : '#0B1526'}
                  strokeWidth={isActive ? 2 : 1.5}
                />
              </g>
            );
          })}

          {/* X-Axis Labels + Full-Height Interactive Hit Targets */}
          {chart.bars.map((bar) => {
            const isActive = bar.idx === safeIndex;
            const hitW = PLOT_W / chart.bars.length;
            return (
              <g
                key={`axis-${bar.label}`}
                className="cursor-pointer"
                onMouseEnter={() => setActiveIndex(bar.idx)}
                onClick={() => setActiveIndex(bar.idx)}
              >
                <rect
                  x={bar.cx - hitW / 2}
                  y={PAD_TOP}
                  width={hitW}
                  height={PLOT_H + PAD_BOTTOM}
                  fill="transparent"
                />
                <text
                  x={bar.cx}
                  y={SVG_H - 8}
                  textAnchor="middle"
                  className={`text-[10.5px] font-medium ${
                    isActive ? 'fill-white' : 'fill-slate-400'
                  }`}
                >
                  {bar.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Compact Bottom Metric Strip */}
      <div className="grid grid-cols-3 divide-x divide-white/[0.07] border-t border-white/[0.07] bg-white/[0.02]">
        <div className="px-4 py-2.5">
          <p className="text-[10.5px] font-medium text-slate-400">Orders</p>
          <p className="text-[13.5px] font-semibold text-white font-mono tabular-nums mt-0.5">
            {series.ordersTotal}
          </p>
        </div>
        <div className="px-4 py-2.5">
          <p className="text-[10.5px] font-medium text-slate-400">Avg. Ticket</p>
          <p className="text-[13.5px] font-semibold text-white font-mono tabular-nums mt-0.5">
            {series.avgTicket}
          </p>
        </div>
        <div className="px-4 py-2.5">
          <p className="text-[10.5px] font-medium text-slate-400">Gross Margin</p>
          <p className="text-[13.5px] font-semibold text-teal-300 font-mono tabular-nums mt-0.5">
            {series.grossMargin}
          </p>
        </div>
      </div>
    </div>
  );
}
