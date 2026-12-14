import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { computeBranchLowStockAlerts } from '../lib/inventoryAlerts';
import { formatMoney, resolveDateRange, timestampToDate } from '../lib/money';
import { AnimatedCounter } from './AnalyticsPrimitives';

interface QuickStatsWidgetProps {
  /** Scope metrics to current user's cashier shift/branch when on cashier dashboard */
  cashierUid?: string;
}

export function QuickStatsWidget({ cashierUid }: QuickStatsWidgetProps) {
  const {
    organization,
    systemSettings,
    branches,
    authorizedBranches,
    activeBranchId,
    activeBranch,
    isSuperAdmin,
  } = useAuth();
  const { sales, cashSessions, products, branchInventory } = useData();
  const blindCloseEnforced = Boolean(systemSettings?.blindCloseEnabled);

  const sym = organization?.currencySymbol || 'GH₵';

  const stats = useMemo(() => {
    const todayRange = resolveDateRange('today');
    const startMs = todayRange.start.getTime();
    const endMs = todayRange.end.getTime();

    // 1. Today's Total Sales (live from DataContext sales)
    const todaySales = sales.filter((s) => {
      if (s.saleStatus === 'cancelled') return false;
      if (cashierUid) {
        if (s.branchId !== activeBranchId || s.cashierId !== cashierUid) return false;
      } else if (!isSuperAdmin && s.branchId !== activeBranchId) {
        return false;
      }
      const ms = timestampToDate(s.createdAt).getTime();
      return ms >= startMs && ms <= endMs;
    });
    const todaySalesMinor = todaySales.reduce((sum, s) => sum + s.totalMinor, 0);

    // 2. Current Active Cash Session Balance (live from DataContext cashSessions)
    const activeSessions = cashSessions.filter((cs) => {
      if (cs.status !== 'open') return false;
      if (cashierUid) {
        return cs.branchId === activeBranchId && cs.cashierId === cashierUid;
      }
      return isSuperAdmin ? true : cs.branchId === activeBranchId;
    });
    const activeCashBalanceMinor = activeSessions.reduce(
      (sum, cs) => sum + (cs.expectedClosingBalanceMinor || 0),
      0
    );

    // 3. Low-Stock Item Count (live from DataContext products & branchInventory)
    const scopeBranches =
      !cashierUid && isSuperAdmin
        ? branches
        : activeBranch
          ? [activeBranch]
          : authorizedBranches;

    const lowStockAlerts = computeBranchLowStockAlerts({
      products,
      branchInventory,
      branches: scopeBranches,
    });
    const outOfStockCount = lowStockAlerts.filter((a) => a.severity === 'out_of_stock').length;

    return {
      todaySalesMinor,
      todaySalesCount: todaySales.length,
      activeSessionsCount: activeSessions.length,
      activeCashBalanceMinor,
      lowStockCount: lowStockAlerts.length,
      outOfStockCount,
    };
  }, [
    sales,
    cashSessions,
    products,
    branchInventory,
    branches,
    authorizedBranches,
    activeBranch,
    activeBranchId,
    isSuperAdmin,
    cashierUid,
  ]);

  const scopeLabel = cashierUid
    ? activeBranch?.branchCode || 'My Shift'
    : isSuperAdmin
      ? 'All Active Branches'
      : activeBranch?.branchCode || 'Branch';

  return (
    <section
      aria-label="Quick Stats"
      className="api-glass-card overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC]/80 dark:bg-slate-900/50">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#14243A] to-[#2563EB] text-white shadow-sm shadow-blue-600/20 flex items-center justify-center shrink-0">
            <TrendingUp className="w-4 h-4 enterprise-swing" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#172033] dark:text-white leading-tight">
              Quick Stats
            </h2>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
              Live operational snapshot · {scopeLabel}
            </p>
          </div>
        </div>
        <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 font-mono tabular-nums">
          {new Date().toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
          })}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#E2E8F0] dark:divide-slate-800">
        {/* 1. Today's Total Sales */}
        <Link
          to="/sales"
          className="group p-4 sm:p-5 flex items-center justify-between gap-3 hover:bg-[#F8FAFC] dark:hover:bg-white/[0.03] transition-colors"
        >
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white shadow-sm shadow-blue-600/25 flex items-center justify-center shrink-0">
              <Banknote className="w-4 h-4 enterprise-swing" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#64748B] dark:text-slate-400 truncate">
                Today&apos;s Total Sales
              </p>
              <p className="text-xl sm:text-2xl font-bold text-[#172033] dark:text-white font-mono tabular-nums tracking-tight mt-0.5 truncate">
                <AnimatedCounter
                  value={stats.todaySalesMinor}
                  formatter={(v) => formatMoney(Math.round(v), sym)}
                />
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 font-mono tabular-nums mt-0.5">
                {stats.todaySalesCount} completed {stats.todaySalesCount === 1 ? 'sale' : 'sales'} today
              </p>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#2563EB] dark:text-blue-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all shrink-0" />
        </Link>

        {/* 2. Current Active Cash Session Balance */}
        <Link
          to="/cash-register"
          className="group p-4 sm:p-5 flex items-center justify-between gap-3 hover:bg-[#F8FAFC] dark:hover:bg-white/[0.03] transition-colors"
        >
          <div className="flex items-start gap-3 min-w-0">
            <span
              className={`w-10 h-10 rounded-xl text-white shadow-sm flex items-center justify-center shrink-0 ${
                stats.activeSessionsCount > 0
                  ? 'bg-gradient-to-br from-[#0D9488] to-[#0F766E] shadow-teal-600/25'
                  : 'bg-gradient-to-br from-[#475569] to-[#334155] shadow-slate-600/20'
              }`}
            >
              <Wallet className="w-4 h-4 enterprise-swing" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#64748B] dark:text-slate-400 truncate">
                Active Cash Session Balance
              </p>
              <p className="text-xl sm:text-2xl font-bold text-[#172033] dark:text-white font-mono tabular-nums tracking-tight mt-0.5 truncate">
                {stats.activeSessionsCount > 0 ? (
                  blindCloseEnforced ? (
                    'Blind Mode'
                  ) : (
                    <AnimatedCounter
                      value={stats.activeCashBalanceMinor}
                      formatter={(v) => formatMoney(Math.round(v), sym)}
                    />
                  )
                ) : (
                  formatMoney(0, sym)
                )}
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 font-mono tabular-nums mt-0.5">
                {stats.activeSessionsCount > 0
                  ? `${blindCloseEnforced ? 'Balance hidden until close · ' : ''}${stats.activeSessionsCount} open ${stats.activeSessionsCount === 1 ? 'register session' : 'register sessions'}`
                  : 'No active cash session open'}
              </p>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#0D9488] dark:text-teal-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all shrink-0" />
        </Link>

        {/* 3. Low-Stock Item Count */}
        <Link
          to="/inventory"
          className="group p-4 sm:p-5 flex items-center justify-between gap-3 hover:bg-[#F8FAFC] dark:hover:bg-white/[0.03] transition-colors"
        >
          <div className="flex items-start gap-3 min-w-0">
            <span
              className={`w-10 h-10 rounded-xl text-white shadow-sm flex items-center justify-center shrink-0 ${
                stats.outOfStockCount > 0
                  ? 'bg-gradient-to-br from-[#DC2626] to-[#B91C1C] shadow-red-600/25'
                  : stats.lowStockCount > 0
                    ? 'bg-gradient-to-br from-[#F59E0B] to-[#D97706] shadow-amber-500/25'
                    : 'bg-gradient-to-br from-[#16A34A] to-[#15803D] shadow-emerald-600/25'
              }`}
            >
              {stats.lowStockCount > 0 ? (
                <AlertTriangle className="w-4 h-4 enterprise-swing" />
              ) : (
                <CheckCircle2 className="w-4 h-4 enterprise-swing" />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#64748B] dark:text-slate-400 truncate">
                Low-Stock Items
              </p>
              <p
                className={`text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight mt-0.5 ${
                  stats.outOfStockCount > 0
                    ? 'text-[#DC2626] dark:text-rose-400'
                    : stats.lowStockCount > 0
                      ? 'text-[#D97706] dark:text-amber-400'
                      : 'text-[#16A34A] dark:text-emerald-400'
                }`}
              >
                {stats.lowStockCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 font-mono tabular-nums mt-0.5">
                {stats.lowStockCount > 0
                  ? `${stats.outOfStockCount} out of stock · Restock needed`
                  : 'All SKUs above reorder threshold'}
              </p>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#F59E0B] dark:text-amber-400 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all shrink-0" />
        </Link>
      </div>
    </section>
  );
}
