import React, { useMemo, useState } from 'react';

type RangeKey = '7d' | '30d';

interface RevenuePoint {
  label: string;
  revenue: number;
}

interface PaymentSlice {
  label: string;
  pct: number;
  color: string;
  dotClass: string;
}

interface BranchRow {
  name: string;
  amount: string;
  ratio: number;
  barClass: string;
}

const BENTO_DATA: Record<
  RangeKey,
  {
    total: string;
    delta: string;
    points: RevenuePoint[];
    payments: PaymentSlice[];
    branches: BranchRow[];
  }
> = {
  '7d': {
    total: 'GH₵ 48,920',
    delta: '+18.4%',
    points: [
      { label: 'Mon', revenue: 4600 },
      { label: 'Tue', revenue: 6450 },
      { label: 'Wed', revenue: 5400 },
      { label: 'Thu', revenue: 8150 },
      { label: 'Fri', revenue: 7350 },
      { label: 'Sat', revenue: 9120 },
      { label: 'Sun', revenue: 6850 },
    ],
    payments: [
      { label: 'Card', pct: 46, color: '#3B82F6', dotClass: 'bg-[#3B82F6]' },
      { label: 'Cash', pct: 31, color: '#14B8A6', dotClass: 'bg-[#14B8A6]' },
      { label: 'MoMo', pct: 23, color: '#38BDF8', dotClass: 'bg-[#38BDF8]' },
    ],
    branches: [
      { name: 'Main Branch', amount: '21.4k', ratio: 0.92, barClass: 'bg-[#3B82F6]' },
      { name: 'West Gate', amount: '16.2k', ratio: 0.72, barClass: 'bg-[#14B8A6]' },
      { name: 'East Mall', amount: '11.3k', ratio: 0.51, barClass: 'bg-[#38BDF8]' },
    ],
  },
  '30d': {
    total: 'GH₵ 194,650',
    delta: '+24.1%',
    points: [
      { label: 'W1', revenue: 21400 },
      { label: 'W2', revenue: 27800 },
      { label: 'W3', revenue: 24900 },
      { label: 'W4', revenue: 31600 },
      { label: 'W5', revenue: 29400 },
      { label: 'W6', revenue: 34200 },
      { label: 'Now', revenue: 38900 },
    ],
    payments: [
      { label: 'Card', pct: 49, color: '#3B82F6', dotClass: 'bg-[#3B82F6]' },
      { label: 'Cash', pct: 28, color: '#14B8A6', dotClass: 'bg-[#14B8A6]' },
      { label: 'MoMo', pct: 23, color: '#38BDF8', dotClass: 'bg-[#38BDF8]' },
    ],
    branches: [
      { name: 'Main Branch', amount: '86.2k', ratio: 0.95, barClass: 'bg-[#3B82F6]' },
      { name: 'West Gate', amount: '63.8k', ratio: 0.71, barClass: 'bg-[#14B8A6]' },
      { name: 'East Mall', amount: '44.7k', ratio: 0.5, barClass: 'bg-[#38BDF8]' },
    ],
  },
};

const SVG_W = 460;
const SVG_H = 92;
const PAD_X = 12;
const PAD_TOP = 10;
const PAD_BOTTOM = 20;
const PLOT_W = SVG_W - PAD_X * 2;
const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;

const DONUT_SIZE = 70;
const DONUT_RADIUS = 26;
const DONUT_STROKE = 7.5;
const DONUT_CIRC = 2 * Math.PI * DONUT_RADIUS;

/**
 * Compact Bento-style analytics preview for the login side panel.
 * Pairs a crisp vertical column revenue chart with an interactive payment-split
 * donut and mini branch leaderboard—sized to fit comfortably above the fold.
 */
export function LoginTelemetryPreview() {
  const [range, setRange] = useState<RangeKey>('7d');
  const [activeIndex, setActiveIndex] = useState<number>(5);
  const [hoveredSlice, setHoveredSlice] = useState<number | null>(null);

  const data = BENTO_DATA[range];

  const bars = useMemo(() => {
    const maxRaw = Math.max(...data.points.map((p) => p.revenue), 1);
    const maxVal = maxRaw * 1.12;
    const stepX = PLOT_W / Math.max(data.points.length, 1);
    const barW = Math.min(34, stepX * 0.56);

    return data.points.map((pt, idx) => {
      const cx = PAD_X + stepX * idx + stepX / 2;
      const ratio = pt.revenue / maxVal;
      const h = Math.max(8, ratio * PLOT_H);
      const y = PAD_TOP + PLOT_H - h;
      return {
        ...pt,
        idx,
        cx,
        x: cx - barW / 2,
        w: barW,
        y,
        h,
      };
    });
  }, [data.points]);

  const donutSegments = useMemo(() => {
    let offset = 0;
    const gap = 2.5;
    return data.payments.map((slice, idx) => {
      const rawLen = (slice.pct / 100) * DONUT_CIRC;
      const segLen = Math.max(0, rawLen - gap);
      const seg = {
        ...slice,
        idx,
        dashArray: `${segLen.toFixed(2)} ${(DONUT_CIRC - segLen).toFixed(2)}`,
        dashOffset: -offset,
      };
      offset += rawLen;
      return seg;
    });
  }, [data.payments]);

  const safeIdx = Math.min(activeIndex, bars.length - 1);
  const selected = bars[safeIdx];
  const activePayment = hoveredSlice !== null ? data.payments[hoveredSlice] : null;

  return (
    <div className="w-full max-w-[476px] space-y-2.5">
      {/* Top Hero Card: Compact Column Revenue Chart */}
      <div className="rounded-2xl border border-white/[0.11] bg-[#0B1526]/92 shadow-xl shadow-black/40 overflow-hidden">
        <div className="px-4 pt-3 pb-1.5 flex items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 text-[11px]">
              <span className="font-medium text-slate-400">Revenue</span>
              {selected && (
                <span className="text-slate-500">
                  ·{' '}
                  <span className="text-sky-300 font-mono tabular-nums font-medium">
                    {selected.label}: GH₵ {selected.revenue.toLocaleString()}
                  </span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[1.45rem] font-bold tracking-tight text-white tabular-nums font-mono leading-tight">
                {data.total}
              </span>
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 tabular-nums">
                {data.delta}
              </span>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Revenue range"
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
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#2563EB] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {key}
                </button>
              );
            })}
          </div>
        </div>

        {/* Crisp Vertical Column Chart */}
        <div className="px-2 pb-2">
          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label={`Interactive revenue column chart for ${range}`}
          >
            <defs>
              <linearGradient id="bento-col-active" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2DD4BF" />
                <stop offset="55%" stopColor="#38BDF8" />
                <stop offset="100%" stopColor="#2563EB" />
              </linearGradient>
              <linearGradient id="bento-col-idle" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.52" />
                <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.18" />
              </linearGradient>
            </defs>

            {/* Subtle horizontal guide lines */}
            <line
              x1={PAD_X}
              y1={PAD_TOP + PLOT_H * 0.5}
              x2={SVG_W - PAD_X}
              y2={PAD_TOP + PLOT_H * 0.5}
              stroke="rgba(148,163,184,0.1)"
              strokeWidth="1"
              strokeDasharray="3 4"
            />
            <line
              x1={PAD_X}
              y1={PAD_TOP + PLOT_H}
              x2={SVG_W - PAD_X}
              y2={PAD_TOP + PLOT_H}
              stroke="rgba(148,163,184,0.2)"
              strokeWidth="1"
            />

            {bars.map((bar) => {
              const isActive = bar.idx === safeIdx;
              const hitW = PLOT_W / bars.length;
              return (
                <g
                  key={bar.label}
                  className="cursor-pointer"
                  onMouseEnter={() => setActiveIndex(bar.idx)}
                  onClick={() => setActiveIndex(bar.idx)}
                >
                  <rect
                    x={bar.cx - hitW / 2}
                    y={0}
                    width={hitW}
                    height={SVG_H}
                    fill="transparent"
                  />
                  {/* Soft track slot behind column */}
                  <rect
                    x={bar.x}
                    y={PAD_TOP}
                    width={bar.w}
                    height={PLOT_H}
                    rx="5"
                    fill="rgba(255,255,255,0.03)"
                  />
                  {/* Active / idle column */}
                  <rect
                    x={bar.x}
                    y={bar.y}
                    width={bar.w}
                    height={bar.h}
                    rx="5"
                    fill={isActive ? 'url(#bento-col-active)' : 'url(#bento-col-idle)'}
                  />
                  {isActive && (
                    <circle
                      cx={bar.cx}
                      cy={Math.max(5, bar.y - 5)}
                      r="2.5"
                      fill="#2DD4BF"
                    />
                  )}
                  <text
                    x={bar.cx}
                    y={SVG_H - 5}
                    textAnchor="middle"
                    className={`text-[10px] font-medium ${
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
      </div>

      {/* Bottom Asymmetric 2-Card Bento Row */}
      <div className="grid grid-cols-2 gap-2.5">
        {/* Left: Payment Split Donut */}
        <div className="rounded-2xl border border-white/[0.11] bg-[#0B1526]/92 p-3.5 shadow-lg shadow-black/30 flex flex-col justify-between gap-2.5">
          <p className="text-[11.5px] font-semibold text-slate-200">Payment Split</p>
          <div className="flex items-center gap-3">
            <div className="relative shrink-0" style={{ width: DONUT_SIZE, height: DONUT_SIZE }}>
              <svg
                viewBox={`0 0 ${DONUT_SIZE} ${DONUT_SIZE}`}
                className="w-full h-full -rotate-90"
                aria-label="Payment split donut chart"
              >
                <circle
                  cx={DONUT_SIZE / 2}
                  cy={DONUT_SIZE / 2}
                  r={DONUT_RADIUS}
                  fill="none"
                  stroke="rgba(148,163,184,0.1)"
                  strokeWidth={DONUT_STROKE}
                />
                {donutSegments.map((seg) => {
                  const isDimmed = hoveredSlice !== null && hoveredSlice !== seg.idx;
                  return (
                    <circle
                      key={seg.label}
                      cx={DONUT_SIZE / 2}
                      cy={DONUT_SIZE / 2}
                      r={DONUT_RADIUS}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth={hoveredSlice === seg.idx ? DONUT_STROKE + 1.2 : DONUT_STROKE}
                      strokeLinecap="round"
                      strokeDasharray={seg.dashArray}
                      strokeDashoffset={seg.dashOffset}
                      opacity={isDimmed ? 0.35 : 1}
                      className="cursor-pointer transition-opacity duration-150"
                      onMouseEnter={() => setHoveredSlice(seg.idx)}
                      onMouseLeave={() => setHoveredSlice(null)}
                    />
                  );
                })}
              </svg>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center leading-none">
                <span className="text-[11px] font-bold font-mono tabular-nums text-white">
                  {activePayment ? `${activePayment.pct}%` : '100%'}
                </span>
                <span className="text-[9px] text-slate-400 mt-0.5">
                  {activePayment ? activePayment.label : 'Mix'}
                </span>
              </div>
            </div>

            <div className="space-y-1.5 min-w-0 flex-1">
              {data.payments.map((slice, idx) => (
                <div
                  key={slice.label}
                  onMouseEnter={() => setHoveredSlice(idx)}
                  onMouseLeave={() => setHoveredSlice(null)}
                  className="flex items-center justify-between gap-1 text-[11px] cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${slice.dotClass}`} />
                    <span
                      className={`truncate transition-colors ${
                        hoveredSlice === idx ? 'text-white font-semibold' : 'text-slate-300'
                      }`}
                    >
                      {slice.label}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-[10px] text-slate-400">
                    {slice.pct}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Branch Performance */}
        <div className="rounded-2xl border border-white/[0.11] bg-[#0B1526]/92 p-3.5 shadow-lg shadow-black/30 flex flex-col justify-between gap-2.5">
          <p className="text-[11.5px] font-semibold text-slate-200">Branch Performance</p>
          <div className="space-y-2">
            {data.branches.map((branch) => (
              <div key={branch.name} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-slate-300 truncate">{branch.name}</span>
                  <span className="font-mono tabular-nums text-slate-200 font-medium shrink-0">
                    GH₵ {branch.amount}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${branch.barClass}`}
                    style={{ width: `${Math.round(branch.ratio * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
