import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronDown,
  Lock,
  LogOut,
  Plus,
  WifiOff,
} from 'lucide-react';
import { SkymaxLogo } from './SkymaxLogo';
import { prefetchRouteModule } from '../lib/routePrefetch';
import {
  getEffectiveSidebarRoute,
  matchRoutePath,
  type RouteNavConfig,
} from '../lib/routeIcons';
import { ROUTE_FEATURE_REQUIREMENTS } from '../lib/entitlements';
import type { FeatureKey, TenantMembership } from '../types/pos';

const EXPANDED_SECTIONS_STORAGE_KEY = 'lb_sidebar_expanded_sections';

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
  showLockedFeatures?: boolean;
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
}

function loadExpandedSections(): Set<string> {
  try {
    const raw = window.localStorage.getItem(EXPANDED_SECTIONS_STORAGE_KEY);
    if (!raw) return new Set(['Core', 'Platform Owner']);
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string'));
    }
    return new Set(['Core', 'Platform Owner']);
  } catch {
    return new Set(['Core', 'Platform Owner']);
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
  showLockedFeatures = true,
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
}: SidebarNavProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [expandedSections, setExpandedSections] = useState<Set<string>>(() => loadExpandedSections());
  const [tooltip, setTooltip] = useState<FloatingTooltipState | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  const isCollapsed = !isMobileDrawer && collapsed;

  const visibleSections = useMemo(() => {
    if (showLockedFeatures) return sections;
    return sections
      .map(
        ([sectionName, items]) =>
          [
            sectionName,
            items.filter((item) => {
              const reqFeature = ROUTE_FEATURE_REQUIREMENTS[item.to];
              return !reqFeature || hasFeature(reqFeature);
            }),
          ] as [RouteNavConfig['section'], RouteNavConfig[]]
      )
      .filter(([, items]) => items.length > 0);
  }, [sections, showLockedFeatures, hasFeature]);

  const effectivePath = useMemo(
    () => getEffectiveSidebarRoute(location.pathname),
    [location.pathname]
  );

  const activeSectionName = useMemo(() => {
    for (const [sectionName, items] of visibleSections) {
      if (items.some((item) => matchRoutePath(effectivePath, item.to))) {
        return sectionName;
      }
    }
    return null;
  }, [visibleSections, effectivePath]);

  useEffect(() => {
    setTooltip(null);
  }, [isCollapsed, location.pathname]);

  const toggleSection = useCallback((sectionName: string) => {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionName)) {
        next.delete(sectionName);
      } else {
        next.add(sectionName);
      }
      try {
        window.localStorage.setItem(
          EXPANDED_SECTIONS_STORAGE_KEY,
          JSON.stringify(Array.from(next))
        );
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const showFloatingTooltip = useCallback(
    (
      e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>,
      label: string,
      locked = false
    ) => {
      if (!isCollapsed) return;
      const rect = e.currentTarget.getBoundingClientRect();
      setTooltip({
        label,
        locked,
        top: rect.top + rect.height / 2,
        left: rect.right + 10,
      });
    },
    [isCollapsed]
  );

  const hideFloatingTooltip = useCallback(() => {
    setTooltip(null);
  }, []);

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

  const hasWorkspaceControls =
    !isCollapsed &&
    (memberships.length > 1 || (deploymentMode === 'shared' && canCreateBusiness));

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className={`sidebar-shell relative bg-[#0B1628] dark:bg-[#070E1B] border-r border-white/[0.08] flex flex-col h-full text-slate-200 ${
        isMobileDrawer ? 'w-[252px]' : isCollapsed ? 'w-[64px]' : 'w-[236px]'
      }`}
    >
      {/* Compact Brand Header (aligned to top bar height) */}
      <div
        className={`h-16 border-b border-white/[0.08] shrink-0 flex items-center gap-2.5 ${
          isCollapsed ? 'justify-center px-2' : 'px-3.5'
        }`}
      >
        {isMobileDrawer && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="p-1.5 -ml-1 rounded-md text-slate-400 hover:bg-white/[0.08] hover:text-white transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}
        {safeOrgLogo && !logoError ? (
          <div
            onMouseEnter={(e) => showFloatingTooltip(e, businessName)}
            onMouseLeave={hideFloatingTooltip}
            className="w-8 h-8 rounded-lg border border-white/15 bg-white overflow-hidden shrink-0"
          >
            <img
              src={safeOrgLogo}
              alt={businessName}
              referrerPolicy="no-referrer"
              onError={onLogoError}
              className="w-full h-full object-contain p-0.5"
            />
          </div>
        ) : (
          <div
            onMouseEnter={(e) => showFloatingTooltip(e, businessName)}
            onMouseLeave={hideFloatingTooltip}
            className="shrink-0 flex items-center justify-center"
          >
            <SkymaxLogo
              className={isCollapsed ? 'h-10 w-auto max-w-[44px]' : 'h-10 w-auto max-w-[52px]'}
              roundedClassName="rounded-lg"
              alt={businessName}
            />
          </div>
        )}
        {!isCollapsed && (
          <div className="min-w-0 flex-1">
            <p className="font-display text-[13.5px] font-semibold text-white truncate leading-tight tracking-tight">
              {businessName}
            </p>
            <p className="text-[11px] text-slate-400 truncate mt-0.5 leading-none">
              {roleLabel}
              {planName ? ` · ${planName}` : ''}
            </p>
          </div>
        )}
      </div>

      {/* Slim Workspace Switcher Bar */}
      {hasWorkspaceControls && (
        <div className="px-3 py-2 border-b border-white/[0.06] shrink-0 flex items-center gap-1.5">
          {memberships.length > 1 && (
            <select
              aria-label="Switch Business Workspace"
              disabled={switchingTenant}
              value={organizationId || ''}
              onChange={(e) => onTenantSwitch(e.target.value)}
              className="flex-1 min-w-0 px-2 py-1 text-[11.5px] font-medium bg-white/[0.05] hover:bg-white/[0.08] border border-white/[0.1] rounded-md text-slate-100 truncate focus:outline-none focus:border-blue-400/70 transition-colors"
            >
              {memberships.map((m, idx) => {
                const displayName =
                  (m.tenantId === organizationId
                    ? businessName
                    : businessNamesById[m.tenantId]) || `Business ${idx + 1}`;
                return (
                  <option
                    key={m.membershipId}
                    value={m.tenantId}
                    className="bg-[#0B1628] text-white"
                  >
                    {displayName}
                  </option>
                );
              })}
            </select>
          )}
          {deploymentMode === 'shared' && canCreateBusiness && (
            <button
              type="button"
              onClick={() => {
                onCloseMobile();
                navigate('/setup');
              }}
              title="Register another retail business"
              className={`inline-flex items-center justify-center gap-1 px-2 py-1 text-[11.5px] font-medium text-sky-200 hover:text-white bg-white/[0.05] hover:bg-[#2563EB]/25 border border-white/[0.1] hover:border-blue-400/40 rounded-md shrink-0 whitespace-nowrap transition-colors cursor-pointer ${
                memberships.length <= 1 ? 'w-full' : ''
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              {memberships.length <= 1 ? 'New Business' : 'New'}
            </button>
          )}
        </div>
      )}

      {/* Navigation Sections */}
      <nav
        onScroll={hideFloatingTooltip}
        className={`flex-1 overflow-y-auto overflow-x-hidden py-2.5 space-y-2 ${
          isCollapsed ? 'px-2' : 'px-2.5'
        }`}
      >
        {visibleSections.map(([sectionName, items], sectionIdx) => {
          const isGroupOpen =
            isCollapsed ||
            expandedSections.has(sectionName) ||
            activeSectionName === sectionName;

          return (
            <div key={sectionName}>
              {isCollapsed ? (
                sectionIdx > 0 ? (
                  <div className="my-1.5 mx-2 h-px bg-white/[0.08]" aria-hidden="true" />
                ) : null
              ) : (
                <button
                  type="button"
                  onClick={() => toggleSection(sectionName)}
                  aria-expanded={isGroupOpen}
                  className="group w-full px-2 py-1 mb-0.5 flex items-center justify-between gap-2 text-left rounded-md hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-slate-400/80 group-hover:text-slate-200 truncate transition-colors">
                      {sectionName}
                    </span>
                    {!isGroupOpen && (
                      <span className="text-[10px] tabular-nums text-slate-500">
                        {items.length}
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-500 group-hover:text-slate-300 shrink-0 transition-transform duration-150 ${
                      isGroupOpen ? 'rotate-0' : '-rotate-90'
                    }`}
                  />
                </button>
              )}

              {isGroupOpen && (
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const reqFeature = ROUTE_FEATURE_REQUIREMENTS[item.to];
                    const isLocked = Boolean(reqFeature && !hasFeature(reqFeature));
                    const isItemActive = matchRoutePath(effectivePath, item.to);
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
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
                        className={() =>
                          `group relative flex items-center rounded-lg text-[13px] transition-colors duration-100 whitespace-nowrap ${
                            isCollapsed
                              ? 'justify-center h-9 w-full'
                              : 'gap-2.5 px-2.5 h-8'
                          } ${
                            isItemActive
                              ? 'bg-[#2563EB]/18 text-white font-semibold'
                              : isLocked
                                ? 'text-slate-400/65 hover:text-slate-200 hover:bg-white/[0.04] font-normal'
                                : 'text-slate-300 hover:text-white hover:bg-white/[0.06] font-medium'
                          }`
                        }
                      >
                        {() => (
                          <>
                            {isItemActive && !isCollapsed && (
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[#3B82F6]"
                              />
                            )}
                            <Icon
                              className={`w-[16px] h-[16px] shrink-0 transition-colors duration-100 ${
                                isItemActive
                                  ? 'text-[#60A5FA]'
                                  : isLocked
                                    ? 'text-slate-500 group-hover:text-slate-300'
                                    : 'text-slate-400 group-hover:text-slate-100'
                              }`}
                            />
                            {!isCollapsed && (
                              <>
                                <span className="truncate flex-1">{item.label}</span>
                                {isLocked && (
                                  <Lock
                                    className="w-3 h-3 text-amber-400/80 shrink-0"
                                    aria-label="Locked feature"
                                  />
                                )}
                              </>
                            )}
                            {isCollapsed && isLocked && (
                              <span
                                aria-hidden="true"
                                className="absolute top-1.5 right-2 w-1.5 h-1.5 rounded-full bg-amber-400"
                              />
                            )}
                          </>
                        )}
                      </NavLink>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* Offline Queue Indicator (only shown when offline or queued items exist) */}
        {!isCollapsed && (!isOnline || queuedOfflineCount > 0) && (
          <div className="mt-2 rounded-lg border border-amber-400/30 bg-amber-500/10 p-2.5 text-xs space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-amber-300">
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>{!isOnline ? 'Offline Mode' : 'Pending Sync'}</span>
            </div>
            <p className="text-[11px] text-slate-300 tabular-nums">
              {syncingOfflineQueue
                ? 'Syncing queued receipts...'
                : `${queuedOfflineCount} queued checkout(s)`}
            </p>
            {localQueuedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onCloseMobile();
                  onOpenQueue();
                }}
                className="w-full mt-1 py-1 px-2 rounded-md bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                Manage Queue
              </button>
            )}
          </div>
        )}
      </nav>

      {/* Consistent Profile & Sign-Out Footer (Expanded & Collapsed) */}
      <div
        className={`border-t border-white/[0.08] shrink-0 ${
          isCollapsed ? 'py-2.5 px-2 flex flex-col items-center gap-2' : 'p-2.5'
        }`}
      >
        {!isCollapsed ? (
          <div className="px-2 py-1.5 rounded-lg flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-[#2563EB]/25 border border-blue-400/30 text-blue-200 text-[11px] font-semibold flex items-center justify-center shrink-0">
              {userInitials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] font-medium text-white truncate leading-tight">
                {userFullName}
              </p>
              <p className="text-[11px] text-slate-400 truncate leading-tight mt-0.5">
                {userRoleOrEmail}
              </p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              aria-label="Sign Out"
              className="p-1.5 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition-colors shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <>
            <div
              onMouseEnter={(e) => showFloatingTooltip(e, userFullName)}
              onMouseLeave={hideFloatingTooltip}
              className="w-8 h-8 rounded-md bg-[#2563EB]/25 border border-blue-400/30 text-blue-200 text-[11px] font-semibold flex items-center justify-center shrink-0"
              aria-label={userFullName}
            >
              {userInitials}
            </div>
            <button
              type="button"
              onClick={onLogout}
              onMouseEnter={(e) => showFloatingTooltip(e, 'Sign Out')}
              onMouseLeave={hideFloatingTooltip}
              onFocus={(e) => showFloatingTooltip(e, 'Sign Out')}
              onBlur={hideFloatingTooltip}
              aria-label="Sign Out"
              className="w-8 h-8 rounded-md flex items-center justify-center text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </>
        )}
      </div>

      {/* Crisp Solid Tooltip Pill for Collapsed Sidebar */}
      {isCollapsed &&
        tooltip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              top: tooltip.top,
              left: tooltip.left,
              transform: 'translateY(-50%)',
            }}
            className="pointer-events-none z-[70] px-2.5 py-1 rounded-md bg-[#0B1628] border border-white/15 shadow-lg shadow-black/45 text-xs font-medium text-white whitespace-nowrap flex items-center gap-1.5"
          >
            <span>{tooltip.label}</span>
            {tooltip.locked && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
          </div>,
          document.body
        )}
    </div>
  );
});
