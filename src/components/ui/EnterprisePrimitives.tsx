import React from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Inbox, Search, X } from 'lucide-react';
import { CATEGORY_COLOR_MAP, getRouteIconMeta, type CategoryColorTone } from '../../lib/routeIcons';

const ENTERPRISE_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

export type PageIconTone =
  | CategoryColorTone
  | 'cyan'
  | 'orange'
  | 'sky';

const PAGE_ICON_TONES: Record<PageIconTone, string> = {
  blue: CATEGORY_COLOR_MAP.Core.headerBadgeClass,
  teal: CATEGORY_COLOR_MAP['Catalog & Stock'].headerBadgeClass,
  emerald: CATEGORY_COLOR_MAP.Transactions.headerBadgeClass,
  amber: CATEGORY_COLOR_MAP['CRM & Production'].headerBadgeClass,
  indigo: CATEGORY_COLOR_MAP['Enterprise Suite'].headerBadgeClass,
  violet: CATEGORY_COLOR_MAP.Administration.headerBadgeClass,
  rose: CATEGORY_COLOR_MAP['Platform Owner'].headerBadgeClass,
  cyan: 'bg-gradient-to-br from-[#0891B2] to-[#0E7490] border-[#0E7490]/60 text-white shadow-sm shadow-cyan-600/25 dark:from-cyan-600 dark:to-cyan-800 dark:border-cyan-500/40',
  orange:
    'bg-gradient-to-br from-[#EA580C] to-[#C2410C] border-[#C2410C]/60 text-white shadow-sm shadow-orange-600/25 dark:from-orange-600 dark:to-orange-800 dark:border-orange-500/40',
  sky: 'bg-gradient-to-br from-[#0284C7] to-[#0369A1] border-[#0369A1]/60 text-white shadow-sm shadow-sky-600/25 dark:from-sky-500 dark:to-sky-700 dark:border-sky-400/40',
};

const TONE_BREADCRUMB_CLASS: Record<PageIconTone, string> = {
  blue: CATEGORY_COLOR_MAP.Core.textClass,
  teal: CATEGORY_COLOR_MAP['Catalog & Stock'].textClass,
  emerald: CATEGORY_COLOR_MAP.Transactions.textClass,
  amber: CATEGORY_COLOR_MAP['CRM & Production'].textClass,
  indigo: CATEGORY_COLOR_MAP['Enterprise Suite'].textClass,
  violet: CATEGORY_COLOR_MAP.Administration.textClass,
  rose: CATEGORY_COLOR_MAP['Platform Owner'].textClass,
  cyan: 'text-cyan-600 dark:text-cyan-400',
  orange: 'text-orange-600 dark:text-orange-400',
  sky: 'text-sky-600 dark:text-sky-400',
};

function RouterAwarePageIcon({
  icon,
  explicitTone,
}: {
  icon?: React.ReactNode;
  explicitTone?: PageIconTone;
}) {
  const { pathname } = useLocation();
  const { route, theme } = getRouteIconMeta(pathname);
  const DefaultRouteIcon = route.icon;
  const badgeClass = explicitTone ? PAGE_ICON_TONES[explicitTone] : theme.headerBadgeClass;
  return (
    <div
      className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${badgeClass}`}
    >
      <span className="enterprise-swing inline-flex items-center justify-center">
        {icon || <DefaultRouteIcon className="w-5 h-5" />}
      </span>
    </div>
  );
}

function RouterAwareBreadcrumb({
  breadcrumb,
  explicitTone,
}: {
  breadcrumb: string;
  explicitTone?: PageIconTone;
}) {
  const { pathname } = useLocation();
  const { theme } = getRouteIconMeta(pathname);
  const colorClass = explicitTone ? TONE_BREADCRUMB_CLASS[explicitTone] : theme.textClass;
  return (
    <p className={`text-[11px] font-semibold uppercase tracking-[0.08em] mb-0.5 ${colorClass}`}>
      {breadcrumb}
    </p>
  );
}

export type BadgeTone =
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'neutral'
  | 'navy'
  | 'teal'
  | 'blue';

const BADGE_STYLES: Record<BadgeTone, string> = {
  success:
    'bg-emerald-50 text-[#16A34A] border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70',
  warning:
    'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
  danger:
    'bg-red-50 text-[#DC2626] border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800/70',
  info:
    'bg-sky-50 text-[#0284C7] border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70',
  teal:
    'bg-teal-50 text-[#0D9488] border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800/70',
  blue:
    'bg-blue-50 text-[#2563EB] border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/70',
  navy:
    'bg-[#14243A] text-white border-[#1E3352] dark:bg-[#1E3352] dark:text-slate-100 dark:border-slate-700',
  neutral:
    'bg-slate-100 text-[#64748B] border-[#E2E8F0] dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

export function StatusBadge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap transition-colors ${BADGE_STYLES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  breadcrumb?: string;
  icon?: React.ReactNode;
  iconTone?: PageIconTone;
  actions?: React.ReactNode;
}

export function PageHeader({
  title,
  subtitle,
  breadcrumb,
  icon,
  iconTone,
  actions,
}: PageHeaderProps) {
  const inRouter = useInRouterContext();
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: ENTERPRISE_EASE }}
      className="group flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-1"
    >
      <div className="flex items-start sm:items-center gap-3.5 min-w-0">
        {inRouter ? (
          <RouterAwarePageIcon icon={icon} explicitTone={iconTone} />
        ) : icon ? (
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 shadow-xs ${
              PAGE_ICON_TONES[iconTone || 'blue']
            }`}
          >
            <span className="enterprise-swing inline-flex items-center justify-center">
              {icon}
            </span>
          </div>
        ) : null}
        <div className="min-w-0">
          {breadcrumb &&
            (inRouter ? (
              <RouterAwareBreadcrumb breadcrumb={breadcrumb} explicitTone={iconTone} />
            ) : (
              <p
                className={`text-[11px] font-semibold uppercase tracking-[0.08em] mb-0.5 ${
                  TONE_BREADCRUMB_CLASS[iconTone || 'blue']
                }`}
              >
                {breadcrumb}
              </p>
            ))}
          <h1 className="text-xl sm:text-2xl font-bold text-[#172033] dark:text-white tracking-tight leading-tight truncate">
            {title}
          </h1>
          {subtitle && (
            <p className="text-xs sm:text-[13px] text-[#64748B] dark:text-slate-400 mt-0.5 leading-snug">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </motion.div>
  );
}

interface KpiCardProps {
  title: string;
  value: React.ReactNode;
  icon: React.ReactNode;
  iconTone?: 'blue' | 'teal' | 'success' | 'warning' | 'danger' | 'info' | 'navy' | 'violet' | 'indigo';
  badge?: React.ReactNode;
  subtitle?: React.ReactNode;
  sparkline?: React.ReactNode;
  className?: string;
}

type KpiTone = NonNullable<KpiCardProps['iconTone']>;

const KPI_MEDALLION_TONES: Record<KpiTone, string> = {
  blue: 'bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white shadow-sm shadow-blue-600/25 border-blue-500/40',
  teal: 'bg-gradient-to-br from-[#0D9488] to-[#0F766E] text-white shadow-sm shadow-teal-600/25 border-teal-500/40',
  success:
    'bg-gradient-to-br from-[#16A34A] to-[#15803D] text-white shadow-sm shadow-emerald-600/25 border-emerald-500/40',
  warning:
    'bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-white shadow-sm shadow-amber-500/25 border-amber-400/40',
  danger:
    'bg-gradient-to-br from-[#DC2626] to-[#B91C1C] text-white shadow-sm shadow-red-600/25 border-red-500/40',
  info: 'bg-gradient-to-br from-[#0284C7] to-[#0369A1] text-white shadow-sm shadow-sky-600/25 border-sky-400/40',
  navy: 'bg-gradient-to-br from-[#1E3352] to-[#14243A] text-white shadow-sm shadow-slate-900/25 border-slate-600/40',
  violet:
    'bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] text-white shadow-sm shadow-violet-600/25 border-violet-500/40',
  indigo:
    'bg-gradient-to-br from-[#4F46E5] to-[#4338CA] text-white shadow-sm shadow-indigo-600/25 border-indigo-500/40',
};

const KPI_TOP_BAR_TONES: Record<KpiTone, string> = {
  blue: 'from-[#2563EB] via-[#3B82F6] to-[#38BDF8]',
  teal: 'from-[#0D9488] via-[#14B8A6] to-[#2DD4BF]',
  success: 'from-[#16A34A] via-[#22C55E] to-[#10B981]',
  warning: 'from-[#D97706] via-[#F59E0B] to-[#FBBF24]',
  danger: 'from-[#DC2626] via-[#EF4444] to-[#FB7185]',
  info: 'from-[#0284C7] via-[#0EA5E9] to-[#38BDF8]',
  navy: 'from-[#14243A] via-[#1E3352] to-[#2563EB]',
  violet: 'from-[#7C3AED] via-[#8B5CF6] to-[#6366F1]',
  indigo: 'from-[#4F46E5] via-[#6366F1] to-[#3B82F6]',
};

const KPI_SURFACE_TONES: Record<KpiTone, string> = {
  blue: 'bg-gradient-to-br from-white via-white to-blue-50/75 dark:from-[#111C2E] dark:via-[#111C2E] dark:to-blue-950/30',
  teal: 'bg-gradient-to-br from-white via-white to-teal-50/75 dark:from-[#111C2E] dark:via-[#111C2E] dark:to-teal-950/30',
  success:
    'bg-gradient-to-br from-white via-white to-emerald-50/75 dark:from-[#111C2E] dark:via-[#111C2E] dark:to-emerald-950/30',
  warning:
    'bg-gradient-to-br from-white via-white to-amber-50/75 dark:from-[#111C2E] dark:via-[#111C2E] dark:to-amber-950/25',
  danger:
    'bg-gradient-to-br from-white via-white to-rose-50/75 dark:from-[#111C2E] dark:via-[#111C2E] dark:to-rose-950/30',
  info: 'bg-gradient-to-br from-white via-white to-sky-50/75 dark:from-[#111C2E] dark:via-[#111C2E] dark:to-sky-950/30',
  navy: 'bg-gradient-to-br from-white via-white to-slate-100/80 dark:from-[#111C2E] dark:via-[#111C2E] dark:to-slate-900/50',
  violet:
    'bg-gradient-to-br from-white via-white to-violet-50/75 dark:from-[#111C2E] dark:via-[#111C2E] dark:to-violet-950/30',
  indigo:
    'bg-gradient-to-br from-white via-white to-indigo-50/75 dark:from-[#111C2E] dark:via-[#111C2E] dark:to-indigo-950/30',
};

const KPI_ORB_TONES: Record<KpiTone, string> = {
  blue: 'bg-blue-500/12 dark:bg-blue-400/12',
  teal: 'bg-teal-500/12 dark:bg-teal-400/12',
  success: 'bg-emerald-500/12 dark:bg-emerald-400/12',
  warning: 'bg-amber-500/12 dark:bg-amber-400/12',
  danger: 'bg-red-500/12 dark:bg-red-400/12',
  info: 'bg-sky-500/12 dark:bg-sky-400/12',
  navy: 'bg-slate-500/12 dark:bg-slate-400/12',
  violet: 'bg-violet-500/12 dark:bg-violet-400/12',
  indigo: 'bg-indigo-500/12 dark:bg-indigo-400/12',
};

export function KpiCard({
  title,
  value,
  icon,
  iconTone = 'blue',
  badge,
  subtitle,
  sparkline,
  className = '',
}: KpiCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: ENTERPRISE_EASE }}
      className={`group relative overflow-hidden api-glass-card corp-card-hover ${KPI_SURFACE_TONES[iconTone]} flex flex-col justify-between ${className}`}
    >
      <div className={`h-[3px] w-full bg-gradient-to-r ${KPI_TOP_BAR_TONES[iconTone]}`} />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -right-7 -bottom-7 w-24 h-24 rounded-full blur-2xl opacity-70 transition-opacity duration-200 group-hover:opacity-100 ${KPI_ORB_TONES[iconTone]}`}
      />
      <div className="relative z-10 p-4 flex flex-col justify-between gap-2.5 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-[1.04] ${KPI_MEDALLION_TONES[iconTone]}`}
            >
              <span className="enterprise-swing inline-flex items-center justify-center">
                {icon}
              </span>
            </span>
            <span className="text-xs font-semibold text-[#475569] dark:text-slate-300 truncate">
              {title}
            </span>
          </div>
          {badge && <div className="shrink-0">{badge}</div>}
        </div>

        <div className="flex items-end justify-between gap-3 pt-0.5">
          <div className="min-w-0">
            <div className="text-xl sm:text-2xl font-bold text-[#172033] dark:text-white tracking-tight tabular-nums leading-tight truncate">
              {value}
            </div>
            {subtitle && (
              <div className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 mt-0.5 truncate">
                {subtitle}
              </div>
            )}
          </div>
          {sparkline && <div className="w-22 h-10 shrink-0">{sparkline}</div>}
        </div>
      </div>
    </motion.div>
  );
}

interface TableToolbarProps {
  search: string;
  onSearchChange: (val: string) => void;
  searchPlaceholder?: string;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
}

export function TableToolbar({
  search,
  onSearchChange,
  searchPlaceholder = 'Search records...',
  filters,
  actions,
}: TableToolbarProps) {
  return (
    <div className="api-glass-card bg-gradient-to-r from-white via-[#F8FAFF] to-white dark:from-[#111C2E] dark:via-[#142238] dark:to-[#111C2E] p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div className="flex flex-1 flex-wrap items-center gap-2.5 min-w-0">
        <div className="relative flex-1 min-w-[200px] max-w-md group">
          <Search className="w-4 h-4 text-[#64748B] dark:text-slate-400 group-focus-within:text-[#2563EB] dark:group-focus-within:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full pl-9 pr-8 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {filters}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}

interface TablePaginationProps {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
}

export function TablePagination({
  page,
  pageSize,
  totalItems,
  onPageChange,
}: TablePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startItem = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endItem = Math.min(totalItems, safePage * pageSize);

  if (totalItems === 0) return null;

  return (
    <div className="px-4 py-3 border-t border-[#DCE4F0] dark:border-slate-800 bg-gradient-to-r from-[#F8FAFF] to-[#EEF3FB] dark:from-[#0E1829] dark:to-[#111C2E] flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B] dark:text-slate-300">
      <span className="tabular-nums">
        Showing <strong className="text-[#172033] dark:text-white">{startItem}</strong>–
        <strong className="text-[#172033] dark:text-white">{endItem}</strong> of{' '}
        <strong className="text-[#172033] dark:text-white">{totalItems}</strong>
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="api-pill-btn group px-2.5 py-1 text-xs font-medium disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 group-hover:-translate-x-0.5 transition-transform" />
          Prev
        </button>
        <span className="px-2 font-mono tabular-nums text-[11px] font-semibold text-[#172033] dark:text-slate-200">
          {safePage} / {totalPages}
        </span>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="api-pill-btn group px-2.5 py-1 text-xs font-medium disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Next
          <ChevronRight className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 group-hover:translate-x-0.5 transition-transform" />
        </button>
      </div>
    </div>
  );
}

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.22, ease: ENTERPRISE_EASE }}
      className="py-10 px-4 text-center flex flex-col items-center justify-center"
    >
      <div className="enterprise-float w-12 h-12 rounded-xl bg-gradient-to-br from-blue-50 via-indigo-50 to-blue-100/90 dark:from-blue-950/80 dark:to-[#16243A] border border-blue-200 dark:border-blue-800/70 text-[#2563EB] dark:text-blue-400 flex items-center justify-center mb-3 shadow-sm shadow-blue-600/10">
        {icon || <Inbox className="w-5 h-5" />}
      </div>
      <p className="text-sm font-semibold text-[#172033] dark:text-white">{title}</p>
      {description && (
        <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 max-w-sm">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </motion.div>
  );
}

export function LoadingSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2.5 p-4" role="status" aria-busy="true" aria-label="Loading records...">
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="h-10 rounded-lg bg-[#EFF3F9] dark:bg-slate-800/75 border border-[#E2E8F0]/60 dark:border-slate-800 skeleton-shimmer"
        />
      ))}
    </div>
  );
}
