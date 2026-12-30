import React, { memo } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  Eye,
  Package,
  PlusCircle,
  ReceiptText,
  ShoppingCart,
  UserCheck,
} from 'lucide-react';
import { EmptyState, StatusBadge } from '../ui/EnterprisePrimitives';
import { formatDateTime, formatMoney } from '../../lib/money';
import { formatSalePaymentSummary, getSalePaymentBreakdown } from '../../lib/paymentBreakdown';
import type { Branch, Sale } from '../../types/pos';

export interface DashboardActivityItem {
  id: string;
  type: 'sale' | 'transfer' | 'product' | 'employee' | 'inventory' | string;
  title: string;
  detail: string;
  createdAt: unknown;
  badge: string;
  badgeTone: 'blue' | 'danger' | 'info' | 'neutral' | 'success' | 'teal' | 'warning';
}

export interface DashboardRecentActivityPanelProps {
  isSuperAdmin: boolean;
  activeBranchCode?: string;
  currencySymbol: string;
  recentSales: Sale[];
  branchById: Map<string, Branch>;
  selectedSaleId: string | null;
  onSelectSale: (saleId: string) => void;
  paymentStyles: Record<string, { label: string; bar: string; hex: string }>;
  getSaleStatusTone: (status: string) => 'success' | 'danger' | 'warning' | 'neutral';
  canViewAuditLogs: boolean;
  recentActivities: DashboardActivityItem[];
}

export const DashboardRecentActivityPanel = memo(function DashboardRecentActivityPanel({
  isSuperAdmin,
  activeBranchCode,
  currencySymbol: sym,
  recentSales,
  branchById,
  selectedSaleId,
  onSelectSale,
  paymentStyles,
  getSaleStatusTone,
  canViewAuditLogs,
  recentActivities,
}: DashboardRecentActivityPanelProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* D. Recent Transactions Table */}
      <div className="lg:col-span-7 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col">
        <div className="h-[3px] w-full bg-gradient-to-r from-[#4F46E5] via-[#2563EB] to-[#3B82F6]" />
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#4338CA] text-white shadow-sm shadow-indigo-600/25 flex items-center justify-center shrink-0">
              <ReceiptText className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[15px] font-bold text-[#0F172A] dark:text-white truncate">
                Recent Transactions
              </h3>
              <p className="text-[12px] text-[#64748B] dark:text-slate-400 truncate">
                Latest point-of-sale orders across{' '}
                {isSuperAdmin ? 'all branches' : activeBranchCode || 'branch'}
              </p>
            </div>
          </div>
          <Link
            to="/sales"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-white shrink-0"
          >
            <Eye className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            View All
            <ArrowRight className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
          </Link>
        </div>
        <div className="overflow-x-auto flex-1">
          <table className="w-full text-[13px]">
            <thead className="text-xs border-b border-[#E2E8F0] dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Transaction ID</th>
                <th className="text-left px-4 py-2.5 font-semibold">Branch</th>
                <th className="text-left px-4 py-2.5 font-semibold">Cashier</th>
                <th className="text-right px-4 py-2.5 font-semibold">Amount</th>
                <th className="text-left px-4 py-2.5 font-semibold">Payment</th>
                <th className="text-left px-4 py-2.5 font-semibold">Date</th>
                <th className="text-left px-4 py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {recentSales.map((s) => {
                const br = branchById.get(s.branchId);
                const breakdown = getSalePaymentBreakdown(s);
                const primaryMethod = breakdown[0]?.method || s.paymentMethod;
                const pmStyle = paymentStyles[primaryMethod] || paymentStyles[s.paymentMethod];
                const isRowActive = selectedSaleId === s.saleId;
                return (
                  <tr
                    key={s.saleId}
                    data-active={isRowActive ? 'true' : undefined}
                    aria-selected={isRowActive}
                    onClick={() => onSelectSale(s.saleId)}
                    className="cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-2.5 font-mono text-xs font-bold text-[#0F172A] dark:text-white whitespace-nowrap">
                      {s.transactionNumber}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-medium text-[#475569] dark:text-slate-300 whitespace-nowrap">
                      {br?.branchName || 'Main Branch'}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-medium text-[#0F172A] dark:text-slate-200 truncate max-w-[120px]">
                      {s.cashierName || 'Staff'}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-xs font-bold text-[#0F172A] dark:text-white whitespace-nowrap">
                      {formatMoney(s.totalMinor, sym)}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-[#475569] dark:text-slate-300 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: pmStyle?.hex || '#64748B' }}
                        />
                        {formatSalePaymentSummary(s)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-xs font-mono text-[#64748B] dark:text-slate-400 whitespace-nowrap">
                      {formatDateTime(s.createdAt)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StatusBadge tone={getSaleStatusTone(s.saleStatus)}>
                        {s.saleStatus.replace('_', ' ')}
                      </StatusBadge>
                    </td>
                  </tr>
                );
              })}
              {recentSales.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <EmptyState
                      title="No transactions recorded yet"
                      description="Completed checkouts from the POS terminal will appear here."
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* F. Recent Activities Chronological Feed */}
      <div className="lg:col-span-5 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col">
        <div className="h-[3px] w-full bg-gradient-to-r from-[#0891B2] via-[#0D9488] to-[#14B8A6]" />
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0891B2] to-[#0E7490] text-white shadow-sm shadow-cyan-600/25 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[15px] font-bold text-[#0F172A] dark:text-white truncate">
                Recent Activities
              </h3>
              <p className="text-[12px] text-[#64748B] dark:text-slate-400 truncate">
                Stock adjustments, transfers, new products &amp; sales
              </p>
            </div>
          </div>
          {canViewAuditLogs && (
            <Link
              to="/audit-logs"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-xs font-semibold text-[#0F172A] dark:text-white shrink-0"
            >
              <Activity className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              Audit Trail
            </Link>
          )}
        </div>
        <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 flex-1">
          {recentActivities.length === 0 ? (
            <EmptyState
              icon={<Activity className="w-5 h-5" />}
              title="No recent operational activity"
              description="Stock movements, new catalog items, branch transfers, and sales will appear here."
            />
          ) : (
            recentActivities.map((act) => {
              const Icon =
                act.type === 'sale'
                  ? ShoppingCart
                  : act.type === 'transfer'
                    ? ArrowLeftRight
                    : act.type === 'product'
                      ? PlusCircle
                      : act.type === 'employee'
                        ? UserCheck
                        : Package;
              const activityBadgeColor =
                act.type === 'sale'
                  ? 'bg-gradient-to-br from-[#16A34A] to-[#15803D] text-white shadow-sm shadow-emerald-600/20'
                  : act.type === 'transfer'
                    ? 'bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-white shadow-sm shadow-amber-500/20'
                    : act.type === 'product'
                      ? 'bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] text-white shadow-sm shadow-violet-600/20'
                      : act.type === 'employee'
                        ? 'bg-gradient-to-br from-[#4F46E5] to-[#4338CA] text-white shadow-sm shadow-indigo-600/20'
                        : 'bg-gradient-to-br from-[#0891B2] to-[#0E7490] text-white shadow-sm shadow-cyan-600/20';
              return (
                <div
                  key={act.id}
                  className="group px-4 py-2.5 flex items-start justify-between gap-3 hover:bg-[#EFF6FF]/60 dark:hover:bg-[#192842]/70 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${activityBadgeColor}`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-[#0F172A] dark:text-white truncate">
                        {act.title}
                      </p>
                      <p className="text-[11.5px] text-[#475569] dark:text-slate-400 truncate">
                        {act.detail}
                      </p>
                      <p className="text-[11px] font-mono text-[#64748B] dark:text-slate-500 mt-0.5">
                        {formatDateTime(act.createdAt)}
                      </p>
                    </div>
                  </div>
                  <StatusBadge tone={act.badgeTone} className="shrink-0 mt-0.5 capitalize">
                    {act.badge}
                  </StatusBadge>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});
