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
      { label: 'Sat', revenue: 6850 },
      { label: 'Sun', revenue: 9120 },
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
const SVG_H = 128;
const PAD_X = 0;
const PAD_TOP = 18;
const PAD_BOTTOM = 4;
const PLOT_W = SVG_W - PAD_X * 2;
const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;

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

const DONUT_SIZE = 88;
const DONUT_RADIUS = 33;
const DONUT_STROKE = 9;
const DONUT_CIRC = 2 * Math.PI * DONUT_RADIUS;

/**
 * Bento-style live analytics preview for the login side panel.
 * Combines a glowing spline revenue card, payment-split donut, and mini branch
 * leaderboard using pure lightweight SVG (zero extra chart bundle weight).
 */
export function LoginTelemetryPreview() {
  const [range, setRange] = useState<RangeKey>('7d');
  const [activeIndex, setActiveIndex] = useState<number>(4);
  const [hoveredSlice, setHoveredSlice] = useState<number | null>(null);

  const data = BENTO_DATA[range];

  const wave = useMemo(() => {
    const minRaw = Math.min(...data.points.map((p) => p.revenue));
    const maxRaw = Math.max(...data.points.map((p) => p.revenue));
    const floor = Math.max(0, minRaw * 0.65);
    const span = Math.max(1, maxRaw * 1.12 - floor);

    const coords = data.points.map((pt, idx) => {
      const x = PAD_X + (idx / Math.max(data.points.length - 1, 1)) * PLOT_W;
      const ratio = (pt.revenue - floor) / span;
      const y = PAD_TOP + PLOT_H - ratio * PLOT_H;
      return { ...pt, idx, x, y };
    });

    const linePath = buildSmoothPath(coords);
    const baseY = SVG_H;
    const areaPath =
      coords.length > 0
        ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baseY} L ${coords[0].x.toFixed(1)} ${baseY} Z`
        : '';

    return { coords, linePath, areaPath };
  }, [data.points]);

  const donutSegments = useMemo(() => {
    let offset = 0;
    const gap = 3;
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

  const safeIdx = Math.min(activeIndex, wave.coords.length - 1);
  const selected = wave.coords[safeIdx];
  const tooltipLeftPct = selected
    ? Math.min(82, Math.max(18, (selected.x / SVG_W) * 100))
    : 50;
  const activePayment = hoveredSlice !== null ? data.payments[hoveredSlice] : null;

  return (
    <div className="w-full max-w-[492px] space-y-3">
      {/* Top Hero Card: Revenue Spline Wave */}
      <div className="rounded-2xl border border-white/[0.11] bg-[#0B1526]/92 shadow-2xl shadow-black/45 overflow-hidden">
        <div className="px-5 pt-4 pb-1 flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[11.5px] font-medium text-slate-400">Revenue</p>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-[1.75rem] font-bold tracking-tight text-white tabular-nums font-mono leading-none">
                {data.total}
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 tabular-nums">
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
                    setActiveIndex(key === '7d' ? 4 : 5);
                  }}
                  className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold uppercase tracking-wide transition-colors cursor-pointer ${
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

        {/* Interactive Spline Wave Chart */}
        <div className="relative pt-6">
          {selected && (
            <div
              style={{ left: `${tooltipLeftPct}%` }}
              className="pointer-events-none absolute top-1 -translate-x-1/2 z-10 px-2.5 py-1 rounded-lg bg-[#16233B] border border-white/15 shadow-lg shadow-black/45 text-[11px] font-medium text-white whitespace-nowrap tabular-nums"
            >
              <span className="text-slate-300">{selected.label}</span>
              <span className="mx-1.5 text-slate-500">·</span>
              <span className="font-mono font-semibold">
                GH₵ {selected.revenue.toLocaleString()}
              </span>
            </div>
          )}

          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label={`Interactive revenue wave chart for ${range}`}
          >
            <defs>
              <linearGradient id="bento-wave-stroke" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#2563EB" />
                <stop offset="52%" stopColor="#38BDF8" />
                <stop offset="100%" stopColor="#2DD4BF" />
              </linearGradient>
              <linearGradient id="bento-wave-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.34" />
                <stop offset="55%" stopColor="#14B8A6" stopOpacity="0.14" />
                <stop offset="100%" stopColor="#0B1526" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Area Fill */}
            <path d={wave.areaPath} fill="url(#bento-wave-fill)" />

            {/* Subtle Vertical Crosshair */}
            {selected && (
              <line
                x1={selected.x}
                y1={selected.y}
                x2={selected.x}
                y2={SVG_H}
                stroke="rgba(148, 163, 184, 0.28)"
                strokeWidth="1"
              />
            )}

            {/* Smooth Gradient Line */}
            <path
              d={wave.linePath}
              fill="none"
              stroke="url(#bento-wave-stroke)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Active Node Glow */}
            {selected && (
              <g>
                <circle
                  cx={selected.x}
                  cy={selected.y}
                  r="10"
                  fill="#38BDF8"
                  fillOpacity="0.24"
                />
                <circle
                  cx={selected.x}
                  cy={selected.y}
                  r="4.5"
                  fill="#E0F2FE"
                  stroke="#38BDF8"
                  strokeWidth="2"
                />
              </g>
            )}

            {/* Invisible Full-Height Hover/Click Columns */}
            {wave.coords.map((pt) => {
              const colW = PLOT_W / Math.max(wave.coords.length - 1, 1);
              return (
                <rect
                  key={pt.label}
                  x={Math.max(0, pt.x - colW / 2)}
                  y={0}
                  width={colW}
                  height={SVG_H}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setActiveIndex(pt.idx)}
                  onClick={() => setActiveIndex(pt.idx)}
                />
              );
            })}
          </svg>
        </div>
      </div>

      {/* Bottom Asymmetric 2-Card Bento Row */}
      <div className="grid grid-cols-2 gap-3">
        {/* Left: Payment Split Donut */}
        <div className="rounded-2xl border border-white/[0.11] bg-[#0B1526]/92 p-4 shadow-xl shadow-black/35 flex flex-col justify-between gap-3">
          <p className="text-[12px] font-semibold text-slate-200">Payment Split</p>
          <div className="flex items-center gap-3.5">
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
                      strokeWidth={hoveredSlice === seg.idx ? DONUT_STROKE + 1.5 : DONUT_STROKE}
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
                <span className="text-[12px] font-bold font-mono tabular-nums text-white">
                  {activePayment ? `${activePayment.pct}%` : '100%'}
                </span>
                <span className="text-[9.5px] text-slate-400 mt-0.5">
                  {activePayment ? activePayment.label : 'Mix'}
                </span>
              </div>
            </div>

            <div className="space-y-2 min-w-0 flex-1">
              {data.payments.map((slice, idx) => (
                <div
                  key={slice.label}
                  onMouseEnter={() => setHoveredSlice(idx)}
                  onMouseLeave={() => setHoveredSlice(null)}
                  className="flex items-center justify-between gap-1.5 text-[11.5px] cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${slice.dotClass}`} />
                    <span
                      className={`truncate transition-colors ${
                        hoveredSlice === idx ? 'text-white font-semibold' : 'text-slate-300'
                      }`}
                    >
                      {slice.label}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-[10.5px] text-slate-400">
                    {slice.pct}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Branch Performance */}
        <div className="rounded-2xl border border-white/[0.11] bg-[#0B1526]/92 p-4 shadow-xl shadow-black/35 flex flex-col justify-between gap-3">
          <p className="text-[12px] font-semibold text-slate-200">Branch Performance</p>
          <div className="space-y-2.5">
            {data.branches.map((branch) => (
              <div key={branch.name} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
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
