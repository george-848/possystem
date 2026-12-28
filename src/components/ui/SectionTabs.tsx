import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { ROUTE_FEATURE_REQUIREMENTS } from '../../lib/entitlements';
import { getTabGroupForPath, matchRoutePath } from '../../lib/routeIcons';
import { prefetchRouteModule } from '../../lib/routePrefetch';
import type { FeatureKey } from '../../types/pos';

interface SectionTabsProps {
  hasPermission: (permission: string) => boolean;
  hasFeature: (feature: FeatureKey) => boolean;
  showLockedFeatures?: boolean;
}

/**
 * Unified horizontal navigation bar rendered across parent pages and their
 * consolidated sub-pages (Products & Catalog, Sales & Receipts, Staff & Access,
 * System Settings).
 */
export function SectionTabs({
  hasPermission,
  hasFeature,
  showLockedFeatures = true,
}: SectionTabsProps) {
  const location = useLocation();
  const group = getTabGroupForPath(location.pathname);

  if (!group) return null;

  const visibleTabs = group.tabs.filter((tab) => {
    const allowed = tab.anyPermissions?.length
      ? tab.anyPermissions.some((perm) => hasPermission(perm))
      : hasPermission(tab.permission);
    if (!allowed) return false;
    if (!showLockedFeatures) {
      const reqFeature = ROUTE_FEATURE_REQUIREMENTS[tab.to];
      if (reqFeature && !hasFeature(reqFeature)) return false;
    }
    return true;
  });

  if (visibleTabs.length <= 1) return null;

  return (
    <nav
      aria-label={`${group.parent.label} sections`}
      className="no-print mb-4 border-b border-[#E2E8F0] dark:border-slate-800 overflow-x-auto"
    >
      <div className="flex items-center gap-1 min-w-max">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = matchRoutePath(location.pathname, tab.to);
          const reqFeature = ROUTE_FEATURE_REQUIREMENTS[tab.to];
          const isLocked = Boolean(reqFeature && !hasFeature(reqFeature));

          return (
            <Link
              key={tab.to}
              to={tab.to}
              aria-current={isActive ? 'page' : undefined}
              onMouseEnter={() => prefetchRouteModule(tab.to)}
              onFocus={() => prefetchRouteModule(tab.to)}
              onTouchStart={() => prefetchRouteModule(tab.to)}
              className={`relative inline-flex items-center gap-1.5 px-3 py-2.5 text-xs sm:text-[13px] whitespace-nowrap transition-colors border-b-2 -mb-px ${
                isActive
                  ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400 font-semibold'
                  : isLocked
                    ? 'border-transparent text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 font-medium'
                    : 'border-transparent text-[#64748B] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 font-medium'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.tabLabel || tab.label}</span>
              {isLocked && (
                <Lock
                  className="w-3 h-3 text-amber-500 dark:text-amber-400 shrink-0"
                  aria-label="Locked feature"
                />
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
