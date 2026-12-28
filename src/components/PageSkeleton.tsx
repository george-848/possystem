import React from 'react';
import { WorkspaceBackdrop } from './WorkspaceBackdrop';

export type PageSkeletonMode = 'shell' | 'content';
export type PageSkeletonVariant = 'dashboard' | 'table' | 'pos';

export interface PageSkeletonProps {
  /**
   * 'shell' renders the full application frame (Navy Sidebar, Top Header, and Main Content).
   * 'content' renders only the Main Content workspace skeleton (for use inside AppLayout or sub-views).
   */
  mode?: PageSkeletonMode;
  /**
   * Controls the content layout shape. Defaults automatically from the current pathname.
   */
  variant?: PageSkeletonVariant;
  /**
   * Optional label announced to assistive technology.
   */
  label?: string;
}

function inferVariantFromPath(): PageSkeletonVariant {
  if (typeof window === 'undefined') return 'dashboard';
  const path = window.location.pathname;
  if (path.startsWith('/pos') || path.startsWith('/shop/')) return 'pos';
  if (path === '/' || path.startsWith('/dashboard') || path.startsWith('/reports')) {
    return 'dashboard';
  }
  return 'table';
}

function readSidebarCollapsedPreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem('lb_sidebar_collapsed') === '1';
  } catch {
    return false;
  }
}

function SkeletonBlock({
  className = '',
  tone = 'surface',
}: {
  className?: string;
  tone?: 'surface' | 'navy' | 'soft';
}) {
  const toneClass =
    tone === 'navy'
      ? 'bg-[#1E3352]/85 skeleton-shimmer-navy'
      : tone === 'soft'
        ? 'bg-[#F0F2F4] dark:bg-[#1E222A] skeleton-shimmer'
        : 'bg-[#E5E7EB]/85 dark:bg-[#262B35] skeleton-shimmer';

  return <div aria-hidden="true" className={`rounded-lg ${toneClass} ${className}`} />;
}

const SIDEBAR_GROUPS = [
  { items: 3 },
  { items: 4 },
  { items: 6 },
  { items: 4 },
];

function SidebarSkeleton({ collapsed }: { collapsed: boolean }) {
  return (
    <aside
      aria-hidden="true"
      className={`hidden lg:flex flex-col shrink-0 sticky top-0 h-screen z-20 bg-[#0B1628] dark:bg-[#070E1B] border-r border-white/[0.08] transition-[width] duration-200 select-none ${
 collapsed ? 'w-[74px]' : 'w-[264px]'
 }`}
    >
      {/* Brand Header */}
      <div
        className={`py-4 border-b border-white/[0.09] space-y-3 shrink-0 ${
          collapsed ? 'px-2.5' : 'px-4'
        }`}
      >
        <div className={`flex items-center ${collapsed ? 'justify-center' : 'gap-2.5'}`}>
          <SkeletonBlock
            tone="navy"
            className="w-9 h-9 rounded-xl shrink-0 border border-white/15"
          />
          {!collapsed && (
            <div className="flex-1 min-w-0 space-y-1.5">
              <SkeletonBlock tone="navy" className="h-3.5 w-32 rounded-md" />
              <SkeletonBlock tone="navy" className="h-2.5 w-20 rounded-md opacity-75" />
            </div>
          )}
        </div>
      </div>

      {/* Navigation Sections */}
      <div className={`flex-1 overflow-hidden py-4 space-y-5 ${collapsed ? 'px-2' : 'px-3'}`}>
        {SIDEBAR_GROUPS.map((group, groupIdx) => (
          <div key={groupIdx} className="space-y-1.5">
            {!collapsed && (
              <div className="px-2.5 mb-2 flex items-center gap-2">
                <SkeletonBlock tone="navy" className="h-2.5 w-20 rounded-sm opacity-60" />
                <span className="h-px flex-1 bg-white/[0.06]" />
              </div>
            )}
            {Array.from({ length: group.items }).map((_, itemIdx) => (
              <div
                key={itemIdx}
                className={`flex items-center rounded-xl ${
                  collapsed ? 'justify-center py-2' : 'gap-2.5 px-2.5 py-1.5'
                } ${groupIdx === 0 && itemIdx === 0 ? 'bg-gradient-to-r from-[#2563EB]/25 to-white/[0.04] border border-blue-400/30' : ''}`}
              >
                <SkeletonBlock tone="navy" className="w-[26px] h-[26px] rounded-lg shrink-0" />
                {!collapsed && (
                  <SkeletonBlock
                    tone="navy"
                    className={`h-3 rounded-md ${
                      itemIdx % 3 === 0 ? 'w-28' : itemIdx % 3 === 1 ? 'w-24' : 'w-32'
                    }`}
                  />
                )}
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Bottom Profile & Sign Out */}
      <div
        className={`py-3 border-t border-white/[0.09] space-y-2 shrink-0 ${
          collapsed ? 'px-2' : 'px-3'
        }`}
      >
        {!collapsed && (
          <div className="px-2.5 py-2 rounded-xl bg-white/[0.05] border border-white/10 flex items-center gap-2.5">
            <SkeletonBlock tone="navy" className="w-8 h-8 rounded-lg shrink-0" />
            <div className="flex-1 space-y-1.5">
              <SkeletonBlock tone="navy" className="h-3 w-24 rounded-md" />
              <SkeletonBlock tone="navy" className="h-2.5 w-16 rounded-md opacity-70" />
            </div>
          </div>
        )}
        <div
          className={`flex items-center ${
            collapsed ? 'justify-center py-2' : 'gap-2.5 px-2.5 py-1.5'
          }`}
        >
          <SkeletonBlock tone="navy" className="w-[26px] h-[26px] rounded-lg shrink-0" />
          {!collapsed && <SkeletonBlock tone="navy" className="h-3 w-16 rounded-md" />}
        </div>
      </div>
    </aside>
  );
}

function HeaderSkeleton() {
  return (
    <header
      aria-hidden="true"
      className="sticky top-0 z-30 bg-white/95 dark:bg-[#0B1320]/95 border-b border-[#DCE4F0] dark:border-slate-800 h-16 px-4 lg:px-6 flex items-center justify-between gap-3"
    >
      {/* Left: Toggle + Breadcrumb + Context Date */}
      <div className="flex items-center gap-3 min-w-0">
        <SkeletonBlock className="w-8 h-8 rounded-lg shrink-0" />
        <div className="hidden sm:block space-y-1.5">
          <div className="flex items-center gap-1.5">
            <SkeletonBlock tone="soft" className="h-2.5 w-16 rounded-sm" />
            <SkeletonBlock className="h-2.5 w-24 rounded-sm" />
          </div>
          <SkeletonBlock tone="soft" className="h-2.5 w-44 rounded-sm" />
        </div>
      </div>

      {/* Right: Search, Branch Selector, Utility Buttons, Avatar */}
      <div className="flex items-center gap-2 shrink-0">
        <SkeletonBlock tone="soft" className="hidden md:block w-48 lg:w-64 h-8 rounded-lg border border-[#E2E8F0] dark:border-slate-700" />
        <SkeletonBlock tone="soft" className="hidden sm:block w-36 h-8 rounded-lg border border-[#E2E8F0] dark:border-slate-700" />
        <SkeletonBlock className="hidden xl:block w-24 h-8 rounded-lg" />
        <SkeletonBlock tone="soft" className="w-8 h-8 rounded-lg border border-[#E2E8F0] dark:border-slate-700" />
        <SkeletonBlock tone="soft" className="w-8 h-8 rounded-lg border border-[#E2E8F0] dark:border-slate-700" />
        <SkeletonBlock tone="soft" className="w-8 h-8 rounded-lg border border-[#E2E8F0] dark:border-slate-700" />
        <div className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#16243A]">
          <SkeletonBlock className="w-7 h-7 rounded-md shrink-0" />
          <div className="hidden lg:block space-y-1">
            <SkeletonBlock className="h-2.5 w-16 rounded-sm" />
            <SkeletonBlock tone="soft" className="h-2 w-12 rounded-sm" />
          </div>
        </div>
      </div>
    </header>
  );
}

function PageHeaderSkeleton() {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-1">
      <div className="flex items-start gap-3.5 min-w-0">
        <SkeletonBlock className="w-11 h-11 rounded-xl shrink-0" />
        <div className="space-y-2 pt-0.5">
          <SkeletonBlock className="h-6 w-52 sm:w-64 rounded-lg" />
          <SkeletonBlock tone="soft" className="h-3.5 w-72 sm:w-96 rounded-md max-w-full" />
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <SkeletonBlock tone="soft" className="h-9 w-28 rounded-lg border border-[#E2E8F0] dark:border-slate-700" />
        <SkeletonBlock className="h-9 w-32 rounded-lg" />
      </div>
    </div>
  );
}

function KpiGridSkeleton() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, idx) => (
        <div key={idx} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <SkeletonBlock tone="soft" className="h-3 w-24 rounded-md" />
              <SkeletonBlock className="h-7 w-32 rounded-lg" />
            </div>
            <SkeletonBlock className="w-10 h-10 rounded-xl shrink-0" />
          </div>
          <div className="pt-2 border-t border-[#E2E8F0]/70 dark:border-slate-800 flex items-center justify-between gap-2">
            <SkeletonBlock tone="soft" className="h-3 w-28 rounded-md" />
            <SkeletonBlock tone="soft" className="h-3 w-12 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}

function DashboardContentSkeleton() {
  return (
    <div className="space-y-6">
      <PageHeaderSkeleton />
      <KpiGridSkeleton />

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-5 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <SkeletonBlock className="w-8 h-8 rounded-lg shrink-0" />
              <div className="space-y-1.5">
                <SkeletonBlock className="h-3.5 w-44 rounded-md" />
                <SkeletonBlock tone="soft" className="h-2.5 w-28 rounded-sm" />
              </div>
            </div>
            <SkeletonBlock tone="soft" className="h-7 w-32 rounded-lg" />
          </div>
          <div className="p-5 space-y-4">
            <div className="h-56 rounded-xl bg-[#F7F8F9] dark:bg-[#14161A] border border-[#E5E7EB] dark:border-slate-800 p-4 flex items-end justify-between gap-3">
              {[42, 68, 54, 82, 64, 91, 74, 88].map((pct, idx) => (
                <div key={idx} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                  <div className="w-full" style={{ height: `${pct}%` }}>
                    <SkeletonBlock className="w-full h-full rounded-t-md" />
                  </div>
                  <SkeletonBlock tone="soft" className="h-2 w-8 rounded-sm" />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-5 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <SkeletonBlock className="w-8 h-8 rounded-lg shrink-0" />
              <div className="space-y-1.5">
                <SkeletonBlock className="h-3.5 w-36 rounded-md" />
                <SkeletonBlock tone="soft" className="h-2.5 w-24 rounded-sm" />
              </div>
            </div>
          </div>
          <div className="p-5 space-y-3.5">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <SkeletonBlock className="w-9 h-9 rounded-lg shrink-0" />
                  <div className="space-y-1.5 flex-1">
                    <SkeletonBlock className="h-3 w-36 max-w-full rounded-md" />
                    <SkeletonBlock tone="soft" className="h-2.5 w-20 rounded-sm" />
                  </div>
                </div>
                <SkeletonBlock className="h-3.5 w-16 rounded-md shrink-0" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Table Section */}
      <TableCardSkeleton rows={5} />
    </div>
  );
}

function TableCardSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
      <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <SkeletonBlock className="w-8 h-8 rounded-lg shrink-0" />
          <div className="space-y-1.5">
            <SkeletonBlock className="h-3.5 w-40 rounded-md" />
            <SkeletonBlock tone="soft" className="h-2.5 w-24 rounded-sm" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock tone="soft" className="h-8 w-44 sm:w-56 rounded-lg border border-[#E2E8F0] dark:border-slate-700" />
          <SkeletonBlock tone="soft" className="h-8 w-24 rounded-lg border border-[#E2E8F0] dark:border-slate-700" />
        </div>
      </div>

      <div className="divide-y divide-[#E2E8F0]/80 dark:divide-slate-800/80">
        {/* Table Column Headers */}
        <div className="px-5 py-3 bg-[#F3F4F6] dark:bg-[#1A1D24] grid grid-cols-12 gap-4">
          <SkeletonBlock tone="soft" className="col-span-4 h-3 rounded-sm" />
          <SkeletonBlock tone="soft" className="col-span-3 h-3 rounded-sm" />
          <SkeletonBlock tone="soft" className="col-span-2 h-3 rounded-sm" />
          <SkeletonBlock tone="soft" className="col-span-2 h-3 rounded-sm" />
          <SkeletonBlock tone="soft" className="col-span-1 h-3 rounded-sm" />
        </div>

        {/* Table Rows */}
        {Array.from({ length: rows }).map((_, idx) => (
          <div key={idx} className="px-5 py-3.5 grid grid-cols-12 items-center gap-4">
            <div className="col-span-4 flex items-center gap-2.5 min-w-0">
              <SkeletonBlock className="w-8 h-8 rounded-lg shrink-0" />
              <div className="space-y-1.5 flex-1">
                <SkeletonBlock className="h-3 w-36 max-w-full rounded-md" />
                <SkeletonBlock tone="soft" className="h-2.5 w-20 rounded-sm" />
              </div>
            </div>
            <SkeletonBlock tone="soft" className="col-span-3 h-3 w-24 rounded-md" />
            <SkeletonBlock className="col-span-2 h-3 w-16 rounded-md" />
            <SkeletonBlock tone="soft" className="col-span-2 h-5 w-16 rounded-md" />
            <div className="col-span-1 flex justify-end">
              <SkeletonBlock tone="soft" className="h-7 w-7 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TableContentSkeleton() {
  return (
    <div className="space-y-6">
      <PageHeaderSkeleton />
      <KpiGridSkeleton />
      <TableCardSkeleton rows={6} />
    </div>
  );
}

function PosContentSkeleton() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Catalog & Scanner Controls */}
      <div className="lg:col-span-7 xl:col-span-8 space-y-4">
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SkeletonBlock className="h-7 w-40 rounded-lg" />
            <div className="flex items-center gap-2">
              <SkeletonBlock tone="soft" className="h-7 w-20 rounded-lg" />
              <SkeletonBlock tone="soft" className="h-7 w-24 rounded-lg" />
              <SkeletonBlock tone="soft" className="h-7 w-24 rounded-lg" />
            </div>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
            <SkeletonBlock tone="soft" className="lg:col-span-7 h-9 rounded-lg" />
            <SkeletonBlock tone="soft" className="lg:col-span-5 h-9 rounded-lg" />
          </div>
          <div className="flex items-center gap-2 overflow-hidden">
            {Array.from({ length: 5 }).map((_, idx) => (
              <SkeletonBlock key={idx} tone="soft" className="h-7 w-20 rounded-lg shrink-0" />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 space-y-2.5">
              <SkeletonBlock tone="soft" className="h-24 w-full rounded-lg" />
              <SkeletonBlock className="h-3.5 w-3/4 rounded-md" />
              <div className="pt-2 border-t border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between">
                <SkeletonBlock className="h-4 w-16 rounded-md" />
                <SkeletonBlock tone="soft" className="h-3 w-10 rounded-sm" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Right: Cart Panel */}
      <div className="lg:col-span-5 xl:col-span-4 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-4 py-3 bg-[#14243A] flex items-center gap-2.5">
          <SkeletonBlock tone="navy" className="w-8 h-8 rounded-lg shrink-0" />
          <div className="space-y-1.5 flex-1">
            <SkeletonBlock tone="navy" className="h-3.5 w-28 rounded-md" />
            <SkeletonBlock tone="navy" className="h-2.5 w-20 rounded-sm opacity-75" />
          </div>
        </div>
        <div className="p-4 space-y-3">
          <SkeletonBlock tone="soft" className="h-9 w-full rounded-lg" />
          <SkeletonBlock tone="soft" className="h-9 w-full rounded-lg" />
          <div className="py-6 space-y-2.5 border-y border-[#E2E8F0] dark:border-slate-800">
            <SkeletonBlock className="h-12 w-full rounded-lg" />
            <SkeletonBlock tone="soft" className="h-12 w-full rounded-lg" />
          </div>
          <div className="space-y-2">
            <div className="flex justify-between">
              <SkeletonBlock tone="soft" className="h-3 w-20 rounded-sm" />
              <SkeletonBlock className="h-3 w-16 rounded-sm" />
            </div>
            <div className="flex justify-between">
              <SkeletonBlock className="h-5 w-24 rounded-md" />
              <SkeletonBlock className="h-5 w-24 rounded-md" />
            </div>
          </div>
          <SkeletonBlock className="h-11 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

export function PageSkeleton({
  mode = 'shell',
  variant,
  label = 'Loading workspace data...',
}: PageSkeletonProps) {
  const resolvedVariant = variant ?? inferVariantFromPath();
  const collapsed = readSidebarCollapsedPreference();

  const content = (
    <>
      {resolvedVariant === 'dashboard' && <DashboardContentSkeleton />}
      {resolvedVariant === 'table' && <TableContentSkeleton />}
      {resolvedVariant === 'pos' && <PosContentSkeleton />}
    </>
  );

  if (mode === 'content') {
    return (
      <div role="status" aria-busy="true" aria-label={label}>
        <span className="sr-only">{label}</span>
        {content}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100"
    >
      <span className="sr-only">{label}</span>
      <SidebarSkeleton collapsed={collapsed} />
      <div className="flex-1 flex flex-col min-w-0 relative overflow-x-clip">
        <WorkspaceBackdrop />
        <HeaderSkeleton />
        <main className="relative z-10 flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          {content}
        </main>
      </div>
    </div>
  );
}
