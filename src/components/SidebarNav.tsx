import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  Building2,
  ChevronDown,
  ChevronLeft,
  Lock,
  LogOut,
  PlusCircle,
  WifiOff,
} from 'lucide-react';
import { prefetchRouteModule } from '../lib/routePrefetch';
import { CATEGORY_COLOR_MAP, type RouteNavConfig } from '../lib/routeIcons';
import { ROUTE_FEATURE_REQUIREMENTS } from '../lib/entitlements';
import type { FeatureKey, TenantMembership } from '../types/pos';

const COLLAPSED_SECTIONS_STORAGE_KEY = 'lb_sidebar_collapsed_sections';

interface FloatingTooltipState {
  label: string;
  locked: boolean;
  top: number;
  left: number;
}

export interface SidebarNavProps {
  collapsed: boolean;
  isMobileDrawer?: boolean;
  sections: Array<[RouteNavConfig['section'], RouteNavConfig[]]>;
  organizationId?: string;
  businessName: string;
  safeOrgLogo: string | null;
  logoError: boolean;
  onLogoError: () => void;
  roleLabel: string;
  planName?: string;
  memberships: TenantMembership[];
  businessNamesById: Record<string, string>;
  deploymentMode: 'shared' | 'dedicated';
  canCreateBusiness: boolean;
  switchingTenant: boolean;
  onTenantSwitch: (nextTenantId: string) => void;
  hasFeature: (feature: FeatureKey) => boolean;
  isOnline: boolean;
  queuedOfflineCount: number;
  localQueuedCount: number;
  syncingOfflineQueue: boolean;
  userInitials: string;
  userFullName: string;
  userRoleOrEmail: string;
  onCloseMobile: () => void;
  onOpenQueue: () => void;
  onLogout: () => void;
  onToggleCollapse?: () => void;
}

function loadCollapsedSections(): Set<string> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_SECTIONS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export const SidebarNav = React.memo(function SidebarNav({
  collapsed,
  isMobileDrawer = false,
  sections,
  organizationId,
  businessName,
  safeOrgLogo,
  logoError,
  onLogoError,
  roleLabel,
  planName,
  memberships,
  businessNamesById,
  deploymentMode,
  canCreateBusiness,
  switchingTenant,
  onTenantSwitch,
  hasFeature,
  isOnline,
  queuedOfflineCount,
  localQueuedCount,
  syncingOfflineQueue,
  userInitials,
  userFullName,
  userRoleOrEmail,
  onCloseMobile,
  onOpenQueue,
  onLogout,
  onToggleCollapse,
}: SidebarNavProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => loadCollapsedSections());
  const [tooltip, setTooltip] = useState<FloatingTooltipState | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  const isCollapsed = !isMobileDrawer && collapsed;

  const activeSectionName = useMemo(() => {
    for (const [sectionName, items] of sections) {
      if (items.some((item) => location.pathname.startsWith(item.to))) {
        return sectionName;
      }
    }
    return null;
  }, [sections, location.pathname]);

  // Clear floating tooltip whenever sidebar expands or route changes
  useEffect(() => {
    setTooltip(null);
  }, [isCollapsed, location.pathname]);

  const toggleSection = useCallback((sectionName: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionName)) {
        next.delete(sectionName);
      } else {
        next.add(sectionName);
      }
      try {
        window.localStorage.setItem(COLLAPSED_SECTIONS_STORAGE_KEY, JSON.stringify(Array.from(next)));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  }, []);

  const showFloatingTooltip = useCallback(
    (e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>, label: string, locked = false) => {
      if (!isCollapsed) return;
      const rect = e.currentTarget.getBoundingClientRect();
      setTooltip({
        label,
        locked,
        top: rect.top + rect.height / 2,
        left: rect.right + 12,
      });
    },
    [isCollapsed]
  );

  const hideFloatingTooltip = useCallback(() => {
    setTooltip(null);
  }, []);

  // Subtle swipe-left gesture to close mobile drawer
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!isMobileDrawer) return;
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!isMobileDrawer || touchStartXRef.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    if (touchStartXRef.current - endX > 64) {
      onCloseMobile();
    }
    touchStartXRef.current = null;
  };

  const textFadeClass = isCollapsed
    ? 'opacity-0 -translate-x-2 pointer-events-none select-none w-0 overflow-hidden'
    : 'opacity-100 translate-x-0';

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className={`sidebar-shell relative api-glass-sidebar flex flex-col h-full text-white ${
        isMobileDrawer ? 'w-[272px]' : isCollapsed ? 'w-[74px]' : 'w-[264px]'
      }`}
    >
      {/* Floating Border Toggle Handle (Desktop only) */}
      {!isMobileDrawer && onToggleCollapse && (
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={isCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
          title={isCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
          className="hidden lg:flex items-center justify-center w-6 h-6 rounded-full bg-[#0F213B] hover:bg-[#2563EB] text-slate-300 hover:text-white border border-white/20 hover:border-blue-300/60 shadow-md shadow-black/30 absolute top-[54px] -right-3 z-30 transition-all duration-200 hover:scale-105 cursor-pointer"
        >
          <ChevronLeft
            className={`w-3.5 h-3.5 transition-transform duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isCollapsed ? 'rotate-180' : 'rotate-0'
            }`}
          />
        </button>
      )}

      {/* Navy Brand Header */}
      <div className="py-4 px-4 border-b border-white/[0.09] shrink-0 space-y-3 bg-gradient-to-b from-white/[0.04] to-transparent overflow-hidden">
        <div className={`flex items-center min-w-0 ${isCollapsed ? 'gap-0' : 'gap-3'}`}>
          {isMobileDrawer && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="p-1.5 -ml-1 rounded-lg text-slate-300 hover:bg-white/10 hover:text-white border border-transparent hover:border-white/15 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          {safeOrgLogo && !logoError ? (
            <div
              onMouseEnter={(e) => showFloatingTooltip(e, businessName)}
              onMouseLeave={hideFloatingTooltip}
              className="w-10 h-10 rounded-xl border border-white/20 bg-white shadow-sm shadow-black/25 overflow-hidden shrink-0 transition-transform duration-200"
            >
              <img
                src={safeOrgLogo}
                alt={businessName}
                referrerPolicy="no-referrer"
                onError={onLogoError}
                className="w-full h-full object-contain p-1"
              />
            </div>
          ) : (
            <div
              onMouseEnter={(e) => showFloatingTooltip(e, businessName)}
              onMouseLeave={hideFloatingTooltip}
              className="group w-10 h-10 rounded-xl bg-gradient-to-br from-[#3B82F6] via-[#2563EB] to-[#0D9488] border border-blue-300/35 shadow-md shadow-blue-950/50 flex items-center justify-center text-white shrink-0 transition-transform duration-200"
            >
              <Building2 className="w-[18px] h-[18px] enterprise-swing" />
            </div>
          )}
          <div
            className={`min-w-0 flex-1 whitespace-nowrap transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${textFadeClass}`}
          >
            <p className="font-display text-[15px] font-bold text-white truncate leading-tight tracking-tight">
              {businessName}
            </p>
            <p className="text-[11px] font-medium text-sky-200/75 truncate mt-0.5">
              {roleLabel}
              {planName && ` · ${planName}`}
            </p>
          </div>
        </div>

        {(memberships.length > 1 || (deploymentMode === 'shared' && canCreateBusiness)) && (
          <div
            className={`grid transition-[grid-template-rows,opacity] duration-[200ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isCollapsed ? 'grid-rows-[0fr] opacity-0 pointer-events-none' : 'grid-rows-[1fr] opacity-100'
            }`}
          >
            <div className="overflow-hidden">
              <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white/[0.05] border border-white/[0.09]">
                {memberships.length > 1 && (
                  <select
                    aria-label="Switch Business Workspace"
                    disabled={switchingTenant}
                    tabIndex={isCollapsed ? -1 : undefined}
                    value={organizationId || ''}
                    onChange={(e) => onTenantSwitch(e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-medium bg-[#0E1E36] border border-white/[0.12] hover:border-blue-400/50 rounded-lg text-slate-100 truncate focus:outline-none focus:border-blue-400"
                  >
                    {memberships.map((m, idx) => {
                      const displayName =
                        (m.tenantId === organizationId
                          ? businessName
                          : businessNamesById[m.tenantId]) || `Business ${idx + 1}`;
                      return (
                        <option key={m.membershipId} value={m.tenantId} className="bg-[#0B1628] text-white">
                          {displayName}
                        </option>
                      );
                    })}
                  </select>
                )}
                {deploymentMode === 'shared' && canCreateBusiness && (
                  <button
                    type="button"
                    tabIndex={isCollapsed ? -1 : undefined}
                    onClick={() => {
                      onCloseMobile();
                      navigate('/setup');
                    }}
                    title="Register another retail business"
                    className={`group inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-gradient-to-r from-[#2563EB] to-[#0D9488] hover:from-[#1D4ED8] hover:to-[#0F766E] border border-white/20 rounded-lg shadow-xs shrink-0 whitespace-nowrap transition-all ${
                      memberships.length <= 1 ? 'w-full' : ''
                    }`}
                  >
                    <PlusCircle className="w-3.5 h-3.5 text-white enterprise-swing" />
                    {memberships.length <= 1 ? 'New Business' : 'Add'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Navigation Sections */}
      <nav
        onScroll={hideFloatingTooltip}
        className={`flex-1 overflow-y-auto overflow-x-hidden py-3.5 space-y-3 ${
          isCollapsed ? 'px-[15px]' : 'px-3'
        } transition-[padding] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]`}
      >
        {sections.map(([sectionName, items], sectionIdx) => {
          const categoryTheme = CATEGORY_COLOR_MAP[sectionName];
          const isGroupCollapsed =
            !isCollapsed &&
            collapsedSections.has(sectionName) &&
            activeSectionName !== sectionName;

          return (
            <div key={sectionName}>
              {/* Expanded Collapsible Section Header vs Collapsed Divider Dot */}
              {isCollapsed ? (
                sectionIdx > 0 ? (
                  <div className="flex items-center justify-center my-2" aria-hidden="true">
                    <span className="w-5 h-px rounded-full bg-white/[0.14]" />
                  </div>
                ) : null
              ) : (
                <button
                  type="button"
                  onClick={() => toggleSection(sectionName)}
                  className="group w-full px-2.5 mb-1.5 flex items-center gap-2 text-left rounded-md py-0.5 hover:bg-white/[0.04] transition-colors cursor-pointer"
                  aria-expanded={!isGroupCollapsed}
                >
                  <span
                    className={`text-[10px] font-semibold uppercase tracking-[0.09em] shrink-0 whitespace-nowrap ${categoryTheme.sidebarSectionClass}`}
                  >
                    {sectionName}
                  </span>
                  <span aria-hidden="true" className="h-px flex-1 bg-white/[0.07]" />
                  <ChevronDown
                    className={`w-3 h-3 text-slate-400/80 group-hover:text-slate-200 transition-transform duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] shrink-0 ${
                      isGroupCollapsed ? '-rotate-90' : 'rotate-0'
                    }`}
                  />
                </button>
              )}

              {/* Smooth Accordion Grid Wrapper (zero JS layout measurement) */}
              <div
                className={`grid transition-[grid-template-rows,opacity] duration-[200ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isGroupCollapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'
                }`}
              >
                <div className="overflow-hidden space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const reqFeature = ROUTE_FEATURE_REQUIREMENTS[item.to];
                    const isLocked = Boolean(reqFeature && !hasFeature(reqFeature));
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        tabIndex={isGroupCollapsed ? -1 : undefined}
                        onMouseEnter={(e) => {
                          prefetchRouteModule(item.to);
                          showFloatingTooltip(e, item.label, isLocked);
                        }}
                        onMouseLeave={hideFloatingTooltip}
                        onFocus={(e) => {
                          prefetchRouteModule(item.to);
                          showFloatingTooltip(e, item.label, isLocked);
                        }}
                        onBlur={hideFloatingTooltip}
                        onTouchStart={() => prefetchRouteModule(item.to)}
                        onClick={() => {
                          hideFloatingTooltip();
                          onCloseMobile();
                        }}
                        className={({ isActive }) =>
                          `group relative flex items-center rounded-xl text-[13px] transition-colors whitespace-nowrap ${
                            isCollapsed ? 'px-[8px] py-1.5 gap-0' : 'gap-2.5 px-2.5 py-1.5'
                          } ${
                            isActive
                              ? 'text-white font-semibold'
                              : 'font-medium text-slate-300/90 hover:bg-white/[0.07] hover:text-white'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            {isActive && (
                              <motion.span
                                layoutId={isMobileDrawer ? 'navMobileActive' : 'navDesktopActive'}
                                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                                className={`absolute inset-0 rounded-xl ring-1 ring-white/15 shadow-xs ${categoryTheme.sidebarActiveBarClass}`}
                              />
                            )}
                            <span
                              className={`relative z-10 w-[28px] h-[28px] rounded-lg flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 ${
                                isActive
                                  ? `${categoryTheme.sidebarActiveChipClass} shadow-sm`
                                  : categoryTheme.sidebarChipClass
                              }`}
                            >
                              <Icon
                                className={`w-3.5 h-3.5 enterprise-swing ${
                                  isActive ? 'text-white' : categoryTheme.sidebarIconClass
                                }`}
                              />
                            </span>
                            <span
                              className={`relative z-10 truncate flex-1 transition-[opacity,transform] duration-[170ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${textFadeClass}`}
                            >
                              {item.label}
                            </span>
                            {isLocked &&
                              (isCollapsed ? (
                                <Lock className="w-2.5 h-2.5 text-amber-300 absolute top-1 right-1 z-10" />
                              ) : (
                                <span
                                  className={`relative z-10 inline-flex items-center justify-center w-5 h-5 rounded-md bg-amber-500/15 border border-amber-400/30 shrink-0 transition-opacity duration-150 ${
                                    isCollapsed ? 'opacity-0' : 'opacity-100'
                                  }`}
                                >
                                  <Lock className="w-3 h-3 text-amber-300" />
                                </span>
                              ))}
                          </>
                        )}
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}

        {/* Offline Queue Indicator (only shown when this device is offline or has queued items) */}
        {(!isOnline || queuedOfflineCount > 0) && (
          <div
            className={`grid transition-[grid-template-rows,opacity] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isCollapsed ? 'grid-rows-[0fr] opacity-0 pointer-events-none' : 'grid-rows-[1fr] opacity-100'
            }`}
          >
            <div className="overflow-hidden">
              <div className="rounded-xl border border-amber-400/35 bg-gradient-to-br from-amber-500/15 to-[#162844]/90 p-3 text-xs space-y-1.5 shadow-sm">
                <div className="flex items-center gap-2 font-semibold text-amber-300">
                  <WifiOff className="w-3.5 h-3.5 shrink-0" />
                  <span>{!isOnline ? 'Offline Mode Active' : 'Pending Offline Sync'}</span>
                </div>
                <p className="text-[11px] text-slate-200/85 tabular-nums">
                  {syncingOfflineQueue
                    ? 'Syncing queued receipts...'
                    : `${queuedOfflineCount} queued checkout(s) awaiting sync`}
                </p>
                {localQueuedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMobile();
                      onOpenQueue();
                    }}
                    className="w-full mt-1 py-1 px-2.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/35 text-amber-100 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    Manage &amp; Backup Queue →
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </nav>

      {/* Bottom Profile & Logout Footer */}
      <div className="py-3 px-3 border-t border-white/[0.09] shrink-0 bg-gradient-to-t from-black/25 to-transparent overflow-hidden">
        {!isCollapsed ? (
          <div className="px-2.5 py-2 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center gap-2.5 whitespace-nowrap transition-opacity duration-150">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#3B82F6] to-[#0D9488] border border-white/25 shadow-xs text-white text-xs font-bold flex items-center justify-center shrink-0">
              {userInitials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">{userFullName}</p>
              <p className="text-[11px] text-sky-200/70 truncate">{userRoleOrEmail}</p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              aria-label="Sign Out"
              className="p-1.5 rounded-lg text-slate-300 hover:text-rose-200 hover:bg-rose-500/20 border border-transparent hover:border-rose-400/30 transition-colors shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onLogout}
            onMouseEnter={(e) => showFloatingTooltip(e, 'Sign Out')}
            onMouseLeave={hideFloatingTooltip}
            onFocus={(e) => showFloatingTooltip(e, 'Sign Out')}
            onBlur={hideFloatingTooltip}
            aria-label="Sign Out"
            className="group w-full flex items-center justify-center py-2 rounded-xl text-slate-300 hover:bg-rose-500/15 hover:text-rose-200 border border-transparent hover:border-rose-400/25 transition-all cursor-pointer"
          >
            <span className="w-[28px] h-[28px] rounded-lg bg-white/[0.06] border border-white/[0.09] text-rose-300 group-hover:bg-rose-600 group-hover:text-white flex items-center justify-center shrink-0 transition-all">
              <LogOut className="w-3.5 h-3.5 enterprise-swing" />
            </span>
          </button>
        )}
      </div>

      {/* Instant Floating Tooltip Pill for Collapsed Sidebar (portaled so never clipped) */}
      {isCollapsed && tooltip && typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              top: tooltip.top,
              left: tooltip.left,
              transform: 'translateY(-50%)',
            }}
            className="pointer-events-none z-[70] px-2.5 py-1.5 rounded-lg bg-[#0B1628]/95 backdrop-blur-md border border-white/15 shadow-xl shadow-black/40 text-xs font-medium text-white whitespace-nowrap flex items-center gap-1.5 animate-[tooltipIn_90ms_cubic-bezier(0.22,1,0.36,1)]"
          >
            <span>{tooltip.label}</span>
            {tooltip.locked && <Lock className="w-3 h-3 text-amber-300 shrink-0" />}
          </div>,
          document.body
        )}
    </div>
  );
});
