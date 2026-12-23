import React, { memo } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { ArrowLeftRight, CreditCard, RotateCcw, ShoppingBag } from 'lucide-react';
import {
  AnimatedCounter,
  CORP_EASE,
  RadialArcGauge,
  SwingIndicator,
} from '../AnalyticsPrimitives';
import { formatMoney } from '../../lib/money';

export interface DashboardFinancialCommandCardProps {
  currencySymbol: string;
  isSuperAdmin: boolean;
  activeBranchCode?: string;
  netProfitMinor: number;
  prevNetProfitMinor: number;
  todayRevMinor: number;
  cogsMinor: number;
  expensesMinor: number;
  grossMarginPct: number;
  aovMinor: number;
  refundsMinor: number;
  isOnline: boolean;
  queuedOfflineCount: number;
  pendingTotal: number;
  pendingApprovals: {
    purchases: number;
    transfers: number;
    expenses: number;
    refunds: number;
  };
}

export const DashboardFinancialCommandCard = memo(function DashboardFinancialCommandCard({
  currencySymbol: sym,
  isSuperAdmin,
  activeBranchCode,
  netProfitMinor,
  prevNetProfitMinor,
  todayRevMinor,
  cogsMinor,
  expensesMinor,
  grossMarginPct,
  aovMinor,
  refundsMinor,
  isOnline,
  queuedOfflineCount,
  pendingTotal,
  pendingApprovals,
}: DashboardFinancialCommandCardProps) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: CORP_EASE }}
      aria-label="Executive Financial Summary"
      className="api-hero-card relative overflow-hidden p-5 sm:p-6"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(56,189,248,0.18),transparent_48%),radial-gradient(circle_at_bottom_left,rgba(13,148,136,0.16),transparent_45%)]"
      />
      <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        {/* Left: Net Operating Profit & Cost Structure */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-[11px] font-semibold text-sky-200 uppercase tracking-wider">
              {isSuperAdmin
                ? 'Executive Consolidated Ledger'
                : `${activeBranchCode || 'Branch'} Command`}
            </span>
            <SwingIndicator current={netProfitMinor} previous={prevNetProfitMinor} pill onDark />
          </div>

          <div>
            <p className="text-xs font-medium text-slate-300">Net Operating Profit</p>
            <div className="text-[28px] sm:text-[34px] font-bold tracking-tight tabular-nums text-white leading-tight mt-0.5">
              <AnimatedCounter
                value={netProfitMinor}
                formatter={(v) => formatMoney(Math.round(v), sym)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-300 font-mono tabular-nums pt-1">
            <span>
              Today: <strong className="text-white">{formatMoney(todayRevMinor, sym)}</strong>
            </span>
            <span>
              COGS: <strong className="text-slate-100">{formatMoney(cogsMinor, sym)}</strong>
            </span>
            <span>
              Expenses:{' '}
              <strong className="text-amber-300">{formatMoney(expensesMinor, sym)}</strong>
            </span>
          </div>
        </div>

        {/* Center: Gross Margin Gauge & Order Economics */}
        <div className="lg:col-span-3 flex items-center gap-4 border-y lg:border-y-0 lg:border-x border-white/10 py-4 lg:py-0 lg:px-5">
          <RadialArcGauge
            percentage={grossMarginPct}
            color="#14B8A6"
            trackColor="rgba(255,255,255,0.14)"
            size={88}
            strokeWidth={8}
            onDark
          />
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-semibold text-teal-200 uppercase tracking-wider">
              Gross Margin
            </p>
            <p className="text-xs text-slate-300 font-mono tabular-nums truncate">
              Avg Ticket: <strong className="text-white">{formatMoney(aovMinor, sym)}</strong>
            </p>
            <p className="text-xs text-slate-300 font-mono tabular-nums truncate">
              Refunds: <strong className="text-rose-300">{formatMoney(refundsMinor, sym)}</strong>
            </p>
          </div>
        </div>

        {/* Right: Operational Approvals & Quick Action Links */}
        <div className="lg:col-span-4 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-200">Operational Queue</span>
            <span
              className={`font-mono text-[11px] ${
                !isOnline || queuedOfflineCount > 0 ? 'text-amber-300 font-semibold' : 'text-sky-200'
              }`}
            >
              {!isOnline
                ? `Offline · ${queuedOfflineCount} queued`
                : queuedOfflineCount > 0
                  ? `${queuedOfflineCount} receipt(s) syncing`
                  : pendingTotal > 0
                    ? `${pendingTotal} awaiting action`
                    : 'All queues clear'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Link
              to="/purchases"
              className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-500/12 hover:bg-sky-500/22 border border-sky-400/25 transition-colors"
            >
              <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-100 truncate">
                <ShoppingBag className="w-3.5 h-3.5 text-sky-300 enterprise-swing shrink-0" />
                Purchases
              </span>
              <span
                className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                  pendingApprovals.purchases > 0 ? 'bg-sky-400/25 text-sky-100' : 'text-slate-200'
                }`}
              >
                {pendingApprovals.purchases}
              </span>
            </Link>
            <Link
              to="/transfers"
              className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-teal-500/12 hover:bg-teal-500/22 border border-teal-400/25 transition-colors"
            >
              <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-100 truncate">
                <ArrowLeftRight className="w-3.5 h-3.5 text-teal-300 enterprise-swing shrink-0" />
                Transfers
              </span>
              <span
                className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                  pendingApprovals.transfers > 0
                    ? 'bg-teal-400/25 text-teal-100'
                    : 'text-slate-200'
                }`}
              >
                {pendingApprovals.transfers}
              </span>
            </Link>
            <Link
              to="/expenses"
              className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-rose-500/12 hover:bg-rose-500/22 border border-rose-400/25 transition-colors"
            >
              <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-100 truncate">
                <CreditCard className="w-3.5 h-3.5 text-rose-300 enterprise-swing shrink-0" />
                Expenses
              </span>
              <span
                className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                  pendingApprovals.expenses > 0 ? 'bg-rose-400/25 text-rose-100' : 'text-slate-200'
                }`}
              >
                {pendingApprovals.expenses}
              </span>
            </Link>
            <Link
              to="/refunds"
              className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/12 hover:bg-amber-500/22 border border-amber-400/25 transition-colors"
            >
              <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-100 truncate">
                <RotateCcw className="w-3.5 h-3.5 text-amber-300 enterprise-swing shrink-0" />
                Refunds
              </span>
              <span
                className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                  pendingApprovals.refunds > 0 ? 'bg-amber-400/25 text-amber-100' : 'text-slate-200'
                }`}
              >
                {pendingApprovals.refunds}
              </span>
            </Link>
          </div>
        </div>
      </div>
    </motion.section>
  );
});
