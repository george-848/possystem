import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  ArrowLeft,
  Bell,
  Building2,
  ChevronDown,
  ChevronRight,
  Crown,
  HelpCircle,
  Keyboard,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  Search,
  Settings,
  ShoppingCart,
  Sun,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import {
  OFFLINE_QUEUE_MANAGER_OPEN_EVENT,
  OfflineQueueModal,
} from './OfflineQueueModal';
import { OfflineConnectivityBadge } from './OfflineStatusIndicator';
import { OfflineSyncBanner, PWAInstallButton } from './PWAControls';
import { WorkspaceBackdrop } from './WorkspaceBackdrop';
import { prefetchRouteModule } from '../lib/routePrefetch';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import {
  CATEGORY_COLOR_MAP,
  PLATFORM_ADMIN_NAV_ITEM,
  STANDARD_NAV_ITEMS,
  type RouteNavConfig,
} from '../lib/routeIcons';
import { sanitizeImageSrc } from '../lib/url';
import { ROUTE_FEATURE_REQUIREMENTS } from '../lib/entitlements';
import { useOfflineQueueState } from '../hooks/useOfflineQueueState';
import { getEffectiveOnlineStatus } from '../hooks/useOnlineStatus';
import { formatDateTime, formatMoney } from '../lib/money';
import {
  clearOfflineTerminalPresence,
  getOfflineSalesQueue,
  isOfflineStorageKeyForOrg,
  OFFLINE_QUEUE_UPDATED_EVENT,
  upsertOfflineTerminalPresence,
} from '../lib/offlineQueue';
import { markNotificationRead } from '../services/auditService';
import {
  containsLegacyBrandName,
  migrateOrganizationLegacyBrand,
} from '../services/brandMigrationService';
import { replayOfflineSalesQueue } from '../services/offlineSyncService';
import {
  retireTerminalPresenceForOrg,
  sendTerminalDisconnectKeepalive,
  syncTerminalHeartbeat,
} from '../services/terminalPresenceService';

export function AppLayout({ children }: { children: React.ReactNode }) {
  const {
    userProfile,
    userRole,
    organization,
    systemSettings,
    authorizedBranches,
    activeBranchId,
    activeBranch,
    setActiveBranchId,
    hasPermission,
    isSuperAdmin,
    logout,
  } = useAuth();
  const {
    notifications,
    categories,
    products,
    sales,
    customers,
    suppliers,
    users,
    cashSessions,
    loadingData,
  } = useData();
  const {
    entitlements,
    entitlementsLoading,
    memberships,
    businessNamesById,
    isPlatformAdmin,
    deploymentMode,
    hasFeature,
    switchTenant,
  } = useEntitlements();
  const { isDark, toggleTheme } = useTheme();
  const { notify } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lb_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem('lb_sidebar_collapsed_sections');
      if (raw) return JSON.parse(raw) as Record<string, boolean>;
    } catch {
      // Ignore storage errors
    }
    return {
      'CRM & Production': true,
      'Enterprise Suite': true,
      Administration: true,
    };
  });
  const [showLockedModules, setShowLockedModules] = useState(false);
  const [navFilter, setNavFilter] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [searchFocused, setSearchFocused] = useState(false);
  const [switchingTenant, setSwitchingTenant] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);
  const syncingOfflineQueueRef = useRef(false);
  const brandMigratedOrgsRef = useRef<Set<string>>(new Set());
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const activeOrgId = organization?.organizationId || userProfile?.organizationId || '';
  const prevPresenceOrgIdRef = useRef<string>('');
  const canViewOrgOfflineTerminals =
    Boolean(activeOrgId) &&
    (isSuperAdmin ||
      isPlatformAdmin ||
      hasPermission('cashSessions.approve') ||
      hasPermission('sales.approve') ||
      hasPermission('reports.view'));
  const {
    isOnline,
    localQueuedCount,
    queuedCount: queuedOfflineCount,
    failedCount: failedOfflineCount,
    offlineTerminalCount,
  } = useOfflineQueueState(activeOrgId || undefined, {
    includeAllOrgs: false,
    includeRemoteTerminals: canViewOrgOfflineTerminals,
  });

  useEffect(() => {
    const orgId = organization?.organizationId;
    if (!orgId || brandMigratedOrgsRef.current.has(orgId)) return;
    if (!hasPermission('settings.manage')) return;

    const needsRename =
      containsLegacyBrandName(organization?.businessName) ||
      containsLegacyBrandName(systemSettings?.receiptHeader) ||
      containsLegacyBrandName(systemSettings?.receiptFooter) ||
      containsLegacyBrandName(systemSettings?.whatsappReceiptFooter) ||
      authorizedBranches.some((b) => containsLegacyBrandName(b.branchName));

    if (!needsRename) return;
    brandMigratedOrgsRef.current.add(orgId);
    void migrateOrganizationLegacyBrand({
      organizationId: orgId,
      canManageSettings: hasPermission('settings.manage'),
      canManageBranches: hasPermission('branches.manage'),
      canManageIntegrations: hasPermission('integrations.manage'),
      isPlatformAdmin,
    });
  }, [organization, systemSettings, authorizedBranches, hasPermission, isPlatformAdmin]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    const handleOpenQueue = () => setQueueModalOpen(true);
    window.addEventListener(OFFLINE_QUEUE_MANAGER_OPEN_EVENT, handleOpenQueue);
    return () => window.removeEventListener(OFFLINE_QUEUE_MANAGER_OPEN_EVENT, handleOpenQueue);
  }, []);

  const handleSyncOfflineQueue = useCallback(async () => {
    const orgId = activeOrgId;
    if (!orgId || syncingOfflineQueueRef.current) return;
    const queueLen = getOfflineSalesQueue(orgId).length;
    if (queueLen === 0) return;

    syncingOfflineQueueRef.current = true;
    setSyncingOfflineQueue(true);
    try {
      const res = await replayOfflineSalesQueue({
        organizationId: orgId,
        settingId: systemSettings?.settingId,
      });
      if (res.syncedCount > 0) {
        notify(
          'success',
          'Offline Sales Synced',
          `Automatically synced ${res.syncedCount} queued checkout(s)${res.failedCount > 0 ? ` (${res.failedCount} failed)` : ''}.`
        );
      } else if (res.failedCount > 0) {
        notify(
          'error',
          'Offline Sync Needs Attention',
          `${res.failedCount} queued checkout(s) could not be synced automatically.`
        );
      }
    } finally {
      syncingOfflineQueueRef.current = false;
      setSyncingOfflineQueue(false);
    }
  }, [activeOrgId, systemSettings?.settingId, notify]);

  // Publish this terminal/shift presence across browser tabs AND to the server for remote Admin visibility
  const myOpenCashSessionId = useMemo(() => {
    if (!userProfile?.uid || !activeBranchId) return undefined;
    return cashSessions.find(
      (c) =>
        c.branchId === activeBranchId &&
        c.cashierId === userProfile.uid &&
        c.status === 'open'
    )?.sessionId;
  }, [cashSessions, activeBranchId, userProfile?.uid]);

  useEffect(() => {
    const prevOrgId = prevPresenceOrgIdRef.current;
    if (prevOrgId && prevOrgId !== activeOrgId) {
      retireTerminalPresenceForOrg(prevOrgId);
    }
    prevPresenceOrgIdRef.current = activeOrgId;

    if (!activeOrgId || !userProfile?.uid) return;
    const myLocalQueuedCount = getOfflineSalesQueue(activeOrgId).filter(
      (q) => q.cashierId === userProfile.uid
    ).length;

    const terminalLabel = location.pathname.startsWith('/pos')
      ? 'POS Terminal'
      : location.pathname.startsWith('/cash-register')
        ? 'Cash Register'
        : myOpenCashSessionId
          ? 'Active Cashier Shift'
          : isSuperAdmin
            ? 'Admin / Branch Terminal'
            : 'Branch Terminal';

    const publishPresence = () => {
      upsertOfflineTerminalPresence({
        organizationId: activeOrgId,
        organizationName: organization?.businessName,
        branchId: activeBranchId || userProfile.defaultBranchId || 'HQ',
        branchCode: activeBranch?.branchCode,
        branchName: activeBranch?.branchName,
        userId: userProfile.uid,
        userName: userProfile.fullName || userProfile.email || 'Staff',
        roleName: userRole?.name,
        cashSessionId: myOpenCashSessionId,
        terminalName: terminalLabel,
        route: location.pathname,
        isOnline,
        queuedCount: myLocalQueuedCount,
      });

      if (isOnline) {
        void syncTerminalHeartbeat({
          organizationId: activeOrgId,
          organizationName: organization?.businessName,
          branchId: activeBranchId || userProfile.defaultBranchId || 'HQ',
          branchCode: activeBranch?.branchCode,
          branchName: activeBranch?.branchName,
          userName: userProfile.fullName || userProfile.email || 'Staff',
          roleName: userRole?.name,
          cashSessionId: myOpenCashSessionId,
          terminalName: terminalLabel,
          route: location.pathname,
          status: 'online',
          queuedCount: myLocalQueuedCount,
        });
      }
    };

    publishPresence();

    const heartbeatIntervalMs = isOnline ? 7000 : 15000;
    const heartbeatId = window.setInterval(publishPresence, heartbeatIntervalMs);

    const handleCleanup = () => {
      if (getEffectiveOnlineStatus()) {
        clearOfflineTerminalPresence(activeOrgId);
        sendTerminalDisconnectKeepalive();
      }
    };
    window.addEventListener('pagehide', handleCleanup);
    window.addEventListener('beforeunload', handleCleanup);

    return () => {
      window.clearInterval(heartbeatId);
      window.removeEventListener('pagehide', handleCleanup);
      window.removeEventListener('beforeunload', handleCleanup);
    };
  }, [
    activeOrgId,
    organization?.businessName,
    activeBranchId,
    activeBranch?.branchCode,
    activeBranch?.branchName,
    userProfile?.uid,
    userProfile?.defaultBranchId,
    userProfile?.fullName,
    userProfile?.email,
    userRole?.name,
    isSuperAdmin,
    myOpenCashSessionId,
    location.pathname,
    isOnline,
    localQueuedCount,
  ]);

  useEffect(() => {
    const orgId = activeOrgId;
    if (!orgId) return;

    let pollInterval: number | null = null;
    let reconnectTimer: number | null = null;

    const stopPolling = () => {
      if (pollInterval !== null) {
        window.clearInterval(pollInterval);
        pollInterval = null;
      }
    };

    const ensurePollingWhileQueued = () => {
      const hasQueued = getOfflineSalesQueue(orgId).length > 0;
      if (!hasQueued) {
        stopPolling();
        return;
      }
      if (pollInterval === null) {
        pollInterval = window.setInterval(() => {
          if (getOfflineSalesQueue(orgId).length === 0) {
            stopPolling();
            return;
          }
          if (getEffectiveOnlineStatus()) {
            void handleSyncOfflineQueue();
          }
        }, 8000);
      }
    };

    const triggerAutoSync = () => {
      ensurePollingWhileQueued();
      if (getEffectiveOnlineStatus() && getOfflineSalesQueue(orgId).length > 0) {
        void handleSyncOfflineQueue();
      }
    };

    const onOnline = () => {
      triggerAutoSync();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(triggerAutoSync, 1500);
    };

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        triggerAutoSync();
      }
    };

    const onQueueEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ organizationId?: string }>).detail;
      if (detail?.organizationId && detail.organizationId !== orgId) return;
      ensurePollingWhileQueued();
    };

    const onStorageEvent = (event: StorageEvent) => {
      if (event.key && !isOfflineStorageKeyForOrg(event.key, orgId)) return;
      ensurePollingWhileQueued();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, onQueueEvent);
    window.addEventListener('storage', onStorageEvent);

    triggerAutoSync();

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, onQueueEvent);
      window.removeEventListener('storage', onStorageEvent);
      stopPolling();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    };
  }, [activeOrgId, handleSyncOfflineQueue]);

  const toggleSidebarCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('lb_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const safeOrgLogo = sanitizeImageSrc(organization?.logoUrl);
  useEffect(() => {
    setLogoError(false);
  }, [organization?.logoUrl]);

  const canCreateBusiness = useMemo(
    () =>
      isSuperAdmin ||
      isPlatformAdmin ||
      memberships.some((m) => m.isOwner && m.status === 'active'),
    [isSuperAdmin, isPlatformAdmin, memberships]
  );

  const toggleSectionCollapsed = useCallback((sectionName: string) => {
    setCollapsedSections((prev) => {
      const next = { ...prev, [sectionName]: !prev[sectionName] };
      try {
        window.localStorage.setItem('lb_sidebar_collapsed_sections', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const { visibleNavItems, lockedModuleCount } = useMemo(() => {
    const kdsActive = Boolean(
      systemSettings?.restaurantModuleEnabled && systemSettings?.restaurantKdsEnabled
    );
    const tableMapActive = Boolean(
      systemSettings?.restaurantModuleEnabled && systemSettings?.restaurantOrderDetailsEnabled
    );
    const permitted = STANDARD_NAV_ITEMS.filter((item) => {
      if (item.to === '/kds' && !kdsActive) return false;
      if (item.to === '/table-map' && !tableMapActive) return false;
      if (item.anyPermissions?.length) {
        return item.anyPermissions.some((perm) => hasPermission(perm));
      }
      return hasPermission(item.permission);
    });

    let lockedCount = 0;
    const base = permitted.filter((item) => {
      const reqFeature = ROUTE_FEATURE_REQUIREMENTS[item.to];
      const isLocked = Boolean(reqFeature && !hasFeature(reqFeature));
      if (isLocked) {
        lockedCount += 1;
        return showLockedModules || isPlatformAdmin || location.pathname.startsWith(item.to);
      }
      return true;
    });

    if (isPlatformAdmin) {
      base.push(PLATFORM_ADMIN_NAV_ITEM);
    }
    return { visibleNavItems: base, lockedModuleCount: lockedCount };
  }, [
    hasPermission,
    hasFeature,
    isPlatformAdmin,
    showLockedModules,
    location.pathname,
    systemSettings?.restaurantModuleEnabled,
    systemSettings?.restaurantKdsEnabled,
    systemSettings?.restaurantOrderDetailsEnabled,
  ]);

  const sections = useMemo(() => {
    const q = navFilter.trim().toLowerCase();
    const map = new Map<RouteNavConfig['section'], RouteNavConfig[]>();
    for (const item of visibleNavItems) {
      if (q && !item.label.toLowerCase().includes(q) && !item.section.toLowerCase().includes(q)) {
        continue;
      }
      const list = map.get(item.section) || [];
      list.push(item);
      map.set(item.section, list);
    }
    return Array.from(map.entries());
  }, [visibleNavItems, navFilter]);

  const unreadCount = useMemo(() => {
    if (!userProfile) return 0;
    return notifications.filter((n) => !n.readBy?.includes(userProfile.uid)).length;
  }, [notifications, userProfile]);

  const globalSearchResults = useMemo(() => {
    const q = deferredSearchTerm.trim().toLowerCase();
    if (q.length < 2) return [];
    const results: Array<{ id: string; type: string; title: string; subtitle: string; to: string }> = [];

    for (const c of categories) {
      if (c.name.toLowerCase().includes(q)) {
        results.push({
          id: c.categoryId,
          type: 'Category',
          title: c.name,
          subtitle: c.status === 'active' ? 'Active product category' : 'Archived category',
          to: '/categories',
        });
      }
      if (results.length >= 6) break;
    }

    for (const p of products) {
      if (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
      ) {
        results.push({
          id: p.productId,
          type: 'Product',
          title: p.name,
          subtitle: `SKU ${p.sku} · ${formatMoney(p.sellingPriceMinor, organization?.currencySymbol)}`,
          to: '/products',
        });
      }
      if (results.length >= 12) break;
    }

    for (const s of sales) {
      if (s.transactionNumber.toLowerCase().includes(q)) {
        results.push({
          id: s.saleId,
          type: 'Sale',
          title: s.transactionNumber,
          subtitle: `${formatMoney(s.totalMinor, organization?.currencySymbol)} · ${s.saleStatus}`,
          to: '/sales',
        });
      }
      if (results.length >= 16) break;
    }

    for (const c of customers) {
      if (
        c.fullName.toLowerCase().includes(q) ||
        (c.phone && c.phone.toLowerCase().includes(q))
      ) {
        results.push({
          id: c.customerId,
          type: 'Customer',
          title: c.fullName,
          subtitle: c.phone || c.email || 'Registered Customer',
          to: '/customers',
        });
      }
      if (results.length >= 20) break;
    }

    for (const sup of suppliers) {
      if (sup.name.toLowerCase().includes(q)) {
        results.push({
          id: sup.supplierId,
          type: 'Supplier',
          title: sup.name,
          subtitle: sup.contactPerson || sup.phone || 'Supplier',
          to: '/suppliers',
        });
      }
    }

    for (const u of users) {
      if (u.fullName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)) {
        results.push({
          id: u.uid,
          type: 'Staff',
          title: u.fullName,
          subtitle: u.email,
          to: '/users',
        });
      }
    }

    for (const b of authorizedBranches) {
      if (
        b.branchName.toLowerCase().includes(q) ||
        b.branchCode.toLowerCase().includes(q)
      ) {
        results.push({
          id: b.branchId,
          type: 'Branch',
          title: `${b.branchName} (${b.branchCode})`,
          subtitle: b.city || b.status,
          to: '/branches',
        });
      }
    }

    return results.slice(0, 10);
  }, [deferredSearchTerm, categories, products, sales, customers, suppliers, users, authorizedBranches, organization]);

  const currentNavItem = visibleNavItems.find((i) => location.pathname.startsWith(i.to));
  const currentPageLabel = currentNavItem?.label || 'Workspace';
  const currentSectionLabel = currentNavItem?.section || 'Operations';

  const todayFormatted = useMemo(
    () =>
      new Date().toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
    []
  );

  const userInitials = useMemo(() => {
    const parts = (userProfile?.fullName || 'U').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }, [userProfile?.fullName]);

  const handleBranchSwitch = async (nextBranchId: string) => {
    try {
      await setActiveBranchId(nextBranchId);
      const target = authorizedBranches.find((b) => b.branchId === nextBranchId);
      notify('info', 'Active Branch Switched', `Now operating in ${target?.branchName || nextBranchId}`);
    } catch (err) {
      notify('error', 'Branch Switch Rejected', err instanceof Error ? err.message : 'Unauthorized');
    }
  };

  const handleTenantSwitch = async (nextTenantId: string) => {
    if (!nextTenantId || nextTenantId === organization?.organizationId) return;
    setSwitchingTenant(true);
    try {
      await switchTenant(nextTenantId);
      const targetName = businessNamesById[nextTenantId] || 'Selected Business';
      notify('info', `Switched to ${targetName}`, 'Loading business data and settings...');
    } catch (err) {
      notify('error', 'Switch Failed', err instanceof Error ? err.message : 'Unable to switch business.');
    } finally {
      setSwitchingTenant(false);
    }
  };

  const renderSidebar = (collapsed: boolean, isMobileDrawer = false) => (
    <div
      className={`api-glass-sidebar flex flex-col h-full text-white transition-[width] duration-150 ${
        isMobileDrawer ? 'w-[272px]' : collapsed ? 'w-[74px]' : 'w-[264px]'
      }`}
    >
      {/* Navy Brand Header */}
      <div
        className={`py-4 border-b border-white/[0.09] shrink-0 space-y-3 bg-gradient-to-b from-white/[0.03] to-transparent ${
          collapsed ? 'px-2.5' : 'px-4'
        }`}
      >
        <div className={`flex items-center ${collapsed ? 'justify-center' : 'gap-3'}`}>
          {isMobileDrawer && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="p-1.5 -ml-1 rounded-lg text-slate-300 hover:bg-white/10 hover:text-white border border-transparent hover:border-white/15 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          {safeOrgLogo && !logoError ? (
            <div
              title={organization?.businessName || 'SkymaxPOS'}
              className="w-10 h-10 rounded-xl border border-white/20 bg-white shadow-sm shadow-black/25 overflow-hidden shrink-0"
            >
              <img
                src={safeOrgLogo}
                alt={organization?.businessName || 'Organization Logo'}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-full h-full object-contain p-1"
              />
            </div>
          ) : (
            <div
              title={organization?.businessName || 'SkymaxPOS'}
              className="group w-10 h-10 rounded-xl bg-gradient-to-br from-[#3B82F6] via-[#2563EB] to-[#0D9488] border border-blue-300/35 shadow-md shadow-blue-950/50 flex items-center justify-center text-white shrink-0"
            >
              <Building2 className="w-[18px] h-[18px] enterprise-swing" />
            </div>
          )}
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="font-display text-[15px] font-bold text-white truncate leading-tight tracking-tight">
                {organization?.businessName || 'SkymaxPOS'}
              </p>
              <p className="text-[11px] font-medium text-sky-200/75 truncate mt-0.5">
                {userRole?.name || 'Operations'}
                {entitlements && ` · ${entitlements.plan.name}`}
              </p>
            </div>
          )}
        </div>

        {!collapsed && (memberships.length > 1 || (deploymentMode === 'shared' && canCreateBusiness)) && (
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white/[0.05] border border-white/[0.09]">
            {memberships.length > 1 && (
              <select
                aria-label="Switch Business Workspace"
                disabled={switchingTenant}
                value={organization?.organizationId || ''}
                onChange={(e) => void handleTenantSwitch(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-medium bg-[#0E1E36] border border-white/[0.12] hover:border-blue-400/50 rounded-lg text-slate-100 truncate focus:outline-none focus:border-blue-400"
              >
                {memberships.map((m, idx) => {
                  const displayName =
                    (m.tenantId === organization?.organizationId
                      ? organization.businessName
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
                onClick={() => {
                  setMobileMenuOpen(false);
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
        )}
      </div>

      {/* Navigation Sections */}
      <nav className={`flex-1 overflow-y-auto py-3.5 space-y-3 ${collapsed ? 'px-2' : 'px-3'}`}>
        {!collapsed && visibleNavItems.length > 12 && (
          <div className="relative px-0.5 mb-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={navFilter}
              onChange={(e) => setNavFilter(e.target.value)}
              placeholder="Filter menu..."
              aria-label="Filter navigation menu"
              className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg bg-white/[0.06] border border-white/[0.1] text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-400/70 focus:bg-white/[0.09]"
            />
            {navFilter && (
              <button
                type="button"
                onClick={() => setNavFilter('')}
                aria-label="Clear menu filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {sections.map(([sectionName, items]) => {
          const categoryTheme = CATEGORY_COLOR_MAP[sectionName];
          const hasActiveRoute = items.some((i) => location.pathname.startsWith(i.to));
          const isFiltering = navFilter.trim().length > 0;
          const isSectionCollapsed =
            !collapsed && !isFiltering && !hasActiveRoute && Boolean(collapsedSections[sectionName]);

          return (
            <div key={sectionName}>
              {!collapsed && (
                <button
                  type="button"
                  onClick={() => toggleSectionCollapsed(sectionName)}
                  className="w-full px-2 mb-1 flex items-center gap-1.5 group cursor-pointer"
                >
                  {isSectionCollapsed ? (
                    <ChevronRight className={`w-3 h-3 shrink-0 ${categoryTheme.sidebarSectionClass}`} />
                  ) : (
                    <ChevronDown className={`w-3 h-3 shrink-0 ${categoryTheme.sidebarSectionClass}`} />
                  )}
                  <p
                    className={`text-[10px] font-semibold uppercase tracking-[0.09em] shrink-0 ${categoryTheme.sidebarSectionClass} group-hover:text-white transition-colors`}
                  >
                    {sectionName}
                  </p>
                  <span aria-hidden="true" className="h-px flex-1 bg-white/[0.07]" />
                  {isSectionCollapsed && (
                    <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                      {items.length}
                    </span>
                  )}
                </button>
              )}
              {!isSectionCollapsed && (
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const reqFeature = ROUTE_FEATURE_REQUIREMENTS[item.to];
                    const isLocked = Boolean(reqFeature && !hasFeature(reqFeature));
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        title={collapsed ? `${item.label}${isLocked ? ' (Locked)' : ''}` : undefined}
                        onMouseEnter={() => prefetchRouteModule(item.to)}
                        onFocus={() => prefetchRouteModule(item.to)}
                        onClick={() => setMobileMenuOpen(false)}
                        className={({ isActive }) =>
                          `group relative flex items-center rounded-xl text-[13px] transition-all whitespace-nowrap ${
                            collapsed ? 'justify-center px-0 py-2' : 'gap-2.5 px-2.5 py-1.5'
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
                                className={`absolute inset-0 rounded-xl ${categoryTheme.sidebarActiveBarClass}`}
                              />
                            )}
                            <span
                              className={`relative z-10 w-[28px] h-[28px] rounded-lg flex items-center justify-center shrink-0 transition-all ${
                                isActive
                                  ? categoryTheme.sidebarActiveChipClass
                                  : categoryTheme.sidebarChipClass
                              }`}
                            >
                              <Icon
                                className={`w-3.5 h-3.5 enterprise-swing ${
                                  isActive ? 'text-white' : categoryTheme.sidebarIconClass
                                }`}
                              />
                            </span>
                            {!collapsed && <span className="relative z-10 truncate flex-1">{item.label}</span>}
                            {isLocked &&
                              (collapsed ? (
                                <Lock className="w-2.5 h-2.5 text-amber-300 absolute top-1 right-1 z-10" />
                              ) : (
                                <span className="relative z-10 inline-flex items-center justify-center w-5 h-5 rounded-md bg-amber-500/15 border border-amber-400/30 shrink-0">
                                  <Lock className="w-3 h-3 text-amber-300" />
                                </span>
                              ))}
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

        {!collapsed && lockedModuleCount > 0 && !isPlatformAdmin && (
          <button
            type="button"
            onClick={() => setShowLockedModules((prev) => !prev)}
            className="w-full px-2.5 py-2 rounded-xl border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] text-[11px] font-medium text-slate-300 flex items-center justify-between gap-2 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3 h-3 text-amber-300/80" />
              {showLockedModules ? 'Hide plan-locked modules' : 'Show plan-locked modules'}
            </span>
            <span className="font-mono tabular-nums text-[10px] text-slate-400">
              {lockedModuleCount}
            </span>
          </button>
        )}

        {/* Honest Offline Queue Indicator (only shown when offline, terminal offline, or queued items exist) */}
        {!collapsed && (!isOnline || queuedOfflineCount > 0 || offlineTerminalCount > 0) && (
          <div className="rounded-xl border border-amber-400/35 bg-gradient-to-br from-amber-500/15 to-[#162844]/90 p-3 text-xs space-y-1.5 shadow-sm">
            <div className="flex items-center gap-2 font-semibold text-amber-300">
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>
                {!isOnline
                  ? 'Offline Mode Active'
                  : offlineTerminalCount > 0
                    ? `${offlineTerminalCount} Shift Terminal Offline`
                    : 'Pending Offline Sync'}
              </span>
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
                  setMobileMenuOpen(false);
                  setQueueModalOpen(true);
                }}
                className="w-full mt-1 py-1 px-2.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/35 text-amber-100 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                Manage &amp; Backup Queue →
              </button>
            )}
          </div>
        )}
      </nav>

      {/* Bottom Profile & Logout Footer */}
      <div
        className={`py-3 border-t border-white/[0.09] space-y-2 shrink-0 bg-gradient-to-t from-black/25 to-transparent ${
          collapsed ? 'px-2' : 'px-3'
        }`}
      >
        {!collapsed ? (
          <div className="px-2.5 py-2 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#3B82F6] to-[#0D9488] border border-white/25 shadow-xs text-white text-xs font-bold flex items-center justify-center shrink-0">
              {userInitials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">
                {userProfile?.fullName || 'User'}
              </p>
              <p className="text-[11px] text-sky-200/70 truncate">
                {userRole?.name || userProfile?.email}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              title="Sign Out"
              aria-label="Sign Out"
              className="p-1.5 rounded-lg text-slate-300 hover:text-rose-200 hover:bg-rose-500/20 border border-transparent hover:border-rose-400/30 transition-colors shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void logout()}
            title="Sign Out"
            aria-label="Sign Out"
            className="group w-full flex items-center justify-center py-2 rounded-xl text-slate-300 hover:bg-rose-500/15 hover:text-rose-200 border border-transparent hover:border-rose-400/25 transition-all"
          >
            <span className="w-[28px] h-[28px] rounded-lg bg-white/[0.06] border border-white/[0.09] text-rose-300 group-hover:bg-rose-600 group-hover:text-white flex items-center justify-center shrink-0 transition-all">
              <LogOut className="w-3.5 h-3.5 enterprise-swing" />
            </span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100">
        {/* Fixed Desktop Navy Sidebar (excluded from faint background scene) */}
        <aside className="no-print hidden lg:block shrink-0 sticky top-0 h-screen z-20">
          {renderSidebar(sidebarCollapsed, false)}
        </aside>

        {/* Responsive Mobile Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <div className="no-print fixed inset-0 z-40 lg:hidden flex">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="fixed inset-0 bg-[#14243A]/60 backdrop-blur-[2px]"
                onClick={() => setMobileMenuOpen(false)}
              />
              <motion.div
                initial={{ x: -272 }}
                animate={{ x: 0 }}
                exit={{ x: -272 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="relative z-10 h-full"
              >
                {renderSidebar(false, true)}
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Main Content Shell (over faint shadowed transparent background scene) */}
        <div className="flex-1 flex flex-col min-w-0 relative overflow-x-clip">
          <WorkspaceBackdrop />
          <header className="no-print sticky top-0 z-30 api-glass-header h-16 px-2.5 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-3">
            {/* Left: Sidebar Toggle + Breadcrumb & Page Title + Date */}
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 rounded-lg text-[#172033] dark:text-slate-100 hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={toggleSidebarCollapse}
                className="hidden lg:inline-flex p-2 rounded-lg text-[#2563EB] dark:text-blue-400 hover:bg-blue-50/80 dark:hover:bg-slate-800 hover:text-[#1D4ED8] dark:hover:text-blue-300 transition-colors"
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4 enterprise-swing" />
                ) : (
                  <PanelLeftClose className="w-4 h-4 enterprise-swing" />
                )}
              </button>

              <div className="hidden sm:block min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                  <span className="truncate">{currentSectionLabel}</span>
                  <span>/</span>
                  <span className="text-[#172033] dark:text-slate-200 font-semibold truncate">
                    {currentPageLabel}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11.5px] text-[#64748B] dark:text-slate-400 truncate">
                  <span>{todayFormatted}</span>
                  {activeBranch && (
                    <>
                      <span>·</span>
                      <span className="font-medium text-[#0D9488] dark:text-teal-400 truncate">
                        {activeBranch.branchCode} — {activeBranch.branchName}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Search, Branch Selector, Notifications, Help, Theme, User Profile */}
            <div className="flex items-center gap-1.5 xl:gap-2 shrink-0">
              {/* Global Search */}
              <div className="relative hidden md:block w-40 lg:w-44 xl:w-56 group">
                <Search className="w-3.5 h-3.5 text-[#64748B] dark:text-slate-400 group-focus-within:text-[#2563EB] dark:group-focus-within:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                  placeholder="Search products, receipts..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setSearchTerm('');
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <AnimatePresence>
                  {searchFocused && globalSearchResults.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute left-0 right-0 mt-1.5 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 rounded-xl shadow-xl z-50 max-h-80 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800"
                    >
                      {globalSearchResults.map((res) => (
                        <button
                          key={`${res.type}_${res.id}`}
                          type="button"
                          onMouseDown={() => {
                            setSearchTerm('');
                            navigate(res.to);
                          }}
                          className="w-full text-left px-3.5 py-2.5 hover:bg-[#EFF6FF]/70 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#172033] dark:text-white truncate">
                              {res.title}
                            </p>
                            <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                              {res.subtitle}
                            </p>
                          </div>
                          <span className="text-[10.5px] font-semibold text-[#2563EB] dark:text-blue-300 shrink-0">
                            {res.type}
                          </span>
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Active Branch Selector */}
              {authorizedBranches.length > 0 && (
                <select
                  aria-label="Active Branch"
                  value={activeBranchId}
                  onChange={(e) => void handleBranchSwitch(e.target.value)}
                  className="hidden sm:block px-2.5 py-1.5 text-xs font-semibold bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] max-w-[128px] xl:max-w-[165px] truncate"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId} className="bg-white dark:bg-slate-900">
                      {b.branchCode} — {b.branchName}
                    </option>
                  ))}
                </select>
              )}

              {/* Quick POS Launch Button */}
              {hasPermission('sales.create') && !location.pathname.startsWith('/pos') && (
                <>
                  <NavLink
                    to="/pos"
                    onMouseEnter={() => prefetchRouteModule('/pos')}
                    onFocus={() => prefetchRouteModule('/pos')}
                    className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap"
                  >
                    <ShoppingCart className="w-3.5 h-3.5 enterprise-swing" />
                    <span>Open POS</span>
                  </NavLink>
                  <NavLink
                    to="/pos"
                    aria-label="Open POS Terminal"
                    title="Open POS Terminal"
                    onMouseEnter={() => prefetchRouteModule('/pos')}
                    onFocus={() => prefetchRouteModule('/pos')}
                    className="inline-flex xl:hidden items-center justify-center p-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-xs transition-colors"
                  >
                    <ShoppingCart className="w-4 h-4" />
                  </NavLink>
                </>
              )}

              {/* Global Offline Connectivity & Pending Queue Badge */}
              <OfflineConnectivityBadge
                isOnline={isOnline}
                queuedCount={queuedOfflineCount}
                failedCount={failedOfflineCount}
                offlineTerminalCount={offlineTerminalCount}
                syncing={syncingOfflineQueue}
                onSyncNow={localQueuedCount > 0 ? () => void handleSyncOfflineQueue() : undefined}
                compact
                showWhenOnline={false}
              />

              {/* Install Offline PWA App */}
              <PWAInstallButton />

              {/* Theme Switcher */}
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                title={isDark ? 'Light Mode' : 'Dark Mode'}
                className="group p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#16243A] text-[#64748B] dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
              >
                {isDark ? (
                  <Sun className="w-4 h-4 text-amber-400 group-hover:rotate-45 transition-transform duration-200" />
                ) : (
                  <Moon className="w-4 h-4 text-indigo-600 group-hover:-rotate-12 transition-transform duration-200" />
                )}
              </button>

              {/* Help / Support */}
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                aria-label="Help & POS Shortcuts"
                title="Help & Keyboard Shortcuts"
                className="hidden sm:inline-flex group p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#16243A] text-sky-600 dark:text-sky-400 hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
              >
                <HelpCircle className="w-4 h-4 enterprise-swing" />
              </button>

              {/* Notification Centre */}
              <div className="relative" ref={notifRef}>
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  className="group relative p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#16243A] text-[#64748B] dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
                  aria-label="Open notifications"
                >
                  <Bell
                    className={`w-4 h-4 enterprise-swing ${
                      unreadCount > 0
                        ? 'text-amber-500 dark:text-amber-400 enterprise-swing-bell'
                        : 'text-amber-600/85 dark:text-amber-400/80'
                    }`}
                  />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>

                <AnimatePresence>
                  {notifOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute right-0 mt-2 w-80 sm:w-96 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 rounded-xl shadow-xl z-50 overflow-hidden"
                    >
                    <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between bg-[#F5F7FB] dark:bg-[#0B1320]">
                      <span className="text-sm font-semibold text-[#172033] dark:text-white">
                        Notifications
                      </span>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white p-1 rounded-md"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="max-h-96 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
                      {notifications.length === 0 ? (
                        <div className="p-6 text-center text-xs text-[#64748B] dark:text-slate-400">
                          No alerts recorded yet.
                        </div>
                      ) : (
                        notifications.slice(0, 20).map((n) => {
                          const isRead = userProfile ? n.readBy?.includes(userProfile.uid) : true;
                          return (
                            <div
                              key={n.notificationId}
                              className={`p-3.5 text-left ${
                                isRead
                                  ? 'bg-transparent'
                                  : 'bg-blue-50/60 dark:bg-blue-950/30'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-xs font-semibold text-[#172033] dark:text-white">
                                  {n.title}
                                </p>
                                {!isRead && userProfile && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void markNotificationRead(n.notificationId, userProfile.uid)
                                    }
                                    className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline shrink-0"
                                  >
                                    Mark read
                                  </button>
                                )}
                              </div>
                              <p className="text-xs text-[#64748B] dark:text-slate-300 mt-1">
                                {n.message}
                              </p>
                              <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1.5 font-mono">
                                {formatDateTime(n.createdAt)}
                              </p>
                            </div>
                          );
                        })
                      )}
                    </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* User Avatar & Profile Dropdown */}
              <div className="relative" ref={profileRef}>
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#16243A] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
                  aria-label="Account menu"
                >
                  <span className="w-7 h-7 rounded-md bg-gradient-to-br from-[#14243A] to-[#2563EB] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                    {userInitials}
                  </span>
                  <span className="hidden lg:block text-left max-w-[120px]">
                    <span className="block text-xs font-semibold text-[#172033] dark:text-white truncate leading-tight">
                      {userProfile?.fullName?.split(' ')[0] || 'Account'}
                    </span>
                    <span className="block text-[10px] text-[#64748B] dark:text-slate-400 truncate leading-tight">
                      {userRole?.name || 'Member'}
                    </span>
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[#64748B] dark:text-slate-400 transition-transform duration-150 ${
                      profileMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <AnimatePresence>
                  {profileMenuOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute right-0 mt-2 w-60 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 rounded-xl shadow-xl z-50 overflow-hidden"
                    >
                    <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320]">
                      <p className="text-xs font-semibold text-[#172033] dark:text-white truncate">
                        {userProfile?.fullName}
                      </p>
                      <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                        {userProfile?.email}
                      </p>
                    </div>
                    <div className="p-1.5 space-y-0.5 text-xs">
                      {hasPermission('cashSessions.view') && (
                        <button
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            navigate('/cash-register');
                          }}
                          className="group w-full text-left px-3 py-2 rounded-lg text-[#172033] dark:text-slate-200 hover:bg-[#F5F7FB] dark:hover:bg-slate-800 flex items-center gap-2"
                        >
                          <Wallet className={`w-3.5 h-3.5 enterprise-swing ${CATEGORY_COLOR_MAP.Core.textClass}`} />
                          <span>Cash Register</span>
                        </button>
                      )}
                      {hasPermission('settings.view') && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              navigate('/settings');
                            }}
                            className="group w-full text-left px-3 py-2 rounded-lg text-[#172033] dark:text-slate-200 hover:bg-[#F5F7FB] dark:hover:bg-slate-800 flex items-center gap-2"
                          >
                            <Settings className={`w-3.5 h-3.5 enterprise-swing ${CATEGORY_COLOR_MAP.Administration.textClass}`} />
                            <span>System Settings</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              navigate('/billing');
                            }}
                            className="group w-full text-left px-3 py-2 rounded-lg text-[#172033] dark:text-slate-200 hover:bg-[#F5F7FB] dark:hover:bg-slate-800 flex items-center gap-2"
                          >
                            <Crown className={`w-3.5 h-3.5 enterprise-swing ${CATEGORY_COLOR_MAP.Administration.textClass}`} />
                            <span>Plan &amp; Billing</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          navigate('/forgot-password');
                        }}
                        className="group w-full text-left px-3 py-2 rounded-lg text-[#172033] dark:text-slate-200 hover:bg-[#F5F7FB] dark:hover:bg-slate-800 flex items-center gap-2"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 enterprise-swing" />
                        <span>Reset Password (OTP)</span>
                      </button>
                      <div className="my-1 border-t border-[#E2E8F0] dark:border-slate-800" />
                      <button
                        type="button"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          void logout();
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg text-[#DC2626] dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2 font-medium"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </header>

          <div className="relative">
            <OfflineSyncBanner syncing={syncingOfflineQueue} />

            {!entitlementsLoading &&
              entitlements &&
              (!entitlements.isOperational ||
                entitlements.effectiveStatus === 'grace_period' ||
                (entitlements.effectiveStatus === 'trial' &&
                  entitlements.daysRemaining !== null &&
                  entitlements.daysRemaining <= 7)) && (
                <div
                  className={`no-print mx-4 lg:mx-6 mt-4 rounded-lg px-4 py-2.5 border text-xs flex flex-wrap items-center justify-between gap-2 shadow-xs ${
                    !entitlements.isOperational
                      ? 'bg-red-50/95 dark:bg-red-950/75 border-red-200 dark:border-red-900 text-[#DC2626] dark:text-red-200'
                      : entitlements.effectiveStatus === 'grace_period'
                        ? 'bg-amber-50/95 dark:bg-amber-950/75 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
                        : 'bg-blue-50/95 dark:bg-blue-950/65 border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-200'
                  }`}
                >
                  <p className="font-medium">
                    {!entitlements.isOperational
                      ? entitlements.blockingReason || 'Subscription is inactive. Renew to restore POS writes.'
                      : entitlements.effectiveStatus === 'grace_period'
                        ? `Payment grace period active (${entitlements.graceDaysRemaining ?? 0} day(s) left before lockout).`
                        : `${entitlements.plan.name} trial: ${entitlements.daysRemaining ?? 0} day(s) remaining.`}
                  </p>
                  <NavLink
                    to="/billing"
                    className="font-semibold underline underline-offset-2 shrink-0"
                  >
                    Manage Plan &amp; Billing →
                  </NavLink>
                </div>
              )}
          </div>

          <main className="relative flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
            {loadingData && (
              <div
                aria-hidden="true"
                className="fixed top-0 left-0 right-0 z-50 h-0.5 bg-transparent overflow-hidden pointer-events-none"
              >
                <div className="auth-progress-sweep h-full w-1/3 bg-gradient-to-r from-[#2563EB] via-[#0D9488] to-[#3B82F6]" />
              </div>
            )}
            <div>{children}</div>
          </main>
        </div>

        {/* Help & Keyboard Shortcuts Modal */}
        <AnimatePresence>
          {helpOpen && (
            <div className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-[#14243A]/60 backdrop-blur-[3px] p-4 overflow-y-auto">
              <div className="api-glass-card enterprise-modal-in max-w-md w-full overflow-hidden shadow-2xl">
              <div className="api-glass-header-strip px-5 py-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Keyboard className="w-4 h-4 text-[#2563EB]" />
                  <h3 className="text-sm font-semibold text-[#172033] dark:text-white">
                    Quick Reference &amp; Support
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setHelpOpen(false)}
                  className="p-1 rounded-md text-[#64748B] hover:text-[#172033] dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 text-xs">
                <div>
                  <p className="font-semibold text-[#172033] dark:text-white mb-2">
                    POS Terminal Keyboard Shortcuts
                  </p>
                  <div className="space-y-1.5 text-[#64748B] dark:text-slate-300">
                    <div className="flex items-center justify-between py-1 border-b border-[#E2E8F0] dark:border-slate-800">
                      <span>Focus Barcode Scanner</span>
                      <kbd className="px-2 py-0.5 rounded bg-[#F5F7FB] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-mono text-[11px] font-semibold text-[#172033] dark:text-white">
                        F2
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between py-1 border-b border-[#E2E8F0] dark:border-slate-800">
                      <span>Focus Product Search</span>
                      <kbd className="px-2 py-0.5 rounded bg-[#F5F7FB] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-mono text-[11px] font-semibold text-[#172033] dark:text-white">
                        F4
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between py-1 border-b border-[#E2E8F0] dark:border-slate-800">
                      <span>Hold / Park Active Cart</span>
                      <kbd className="px-2 py-0.5 rounded bg-[#F5F7FB] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-mono text-[11px] font-semibold text-[#172033] dark:text-white">
                        F8
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between py-1 border-b border-[#E2E8F0] dark:border-slate-800">
                      <span>Proceed to Payment Modal</span>
                      <kbd className="px-2 py-0.5 rounded bg-[#F5F7FB] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-mono text-[11px] font-semibold text-[#172033] dark:text-white">
                        F9
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between py-1 border-b border-[#E2E8F0] dark:border-slate-800">
                      <span>Confirm &amp; Print (in Payment Modal)</span>
                      <kbd className="px-2 py-0.5 rounded bg-[#F5F7FB] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-mono text-[11px] font-semibold text-[#172033] dark:text-white">
                        Ctrl+↵
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between py-1">
                      <span>Quantity Multiplier Scan</span>
                      <kbd className="px-2 py-0.5 rounded bg-[#F5F7FB] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-mono text-[11px] font-semibold text-[#172033] dark:text-white">
                        3*SKU
                      </kbd>
                    </div>
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 space-y-1">
                  <p className="font-semibold text-[#172033] dark:text-white">
                    Workspace Info
                  </p>
                  <p className="text-[#64748B] dark:text-slate-400">
                    Organization: <strong className="text-[#172033] dark:text-slate-200">{organization?.businessName}</strong>
                  </p>
                  <p className="text-[#64748B] dark:text-slate-400">
                    Active Branch: <strong className="text-[#172033] dark:text-slate-200">{activeBranch?.branchName || 'All'}</strong>
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <Link
                    to="/documentation"
                    onClick={() => setHelpOpen(false)}
                    className="px-3.5 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 hover:bg-[#F5F7FB] dark:hover:bg-slate-800 text-[#172033] dark:text-slate-100 text-xs font-semibold transition-colors"
                  >
                    Open Full Guide &amp; Download PPTX / PDF
                  </Link>
                  <button
                    type="button"
                    onClick={() => setHelpOpen(false)}
                    className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
          )}
        </AnimatePresence>

        <OfflineQueueModal
          open={queueModalOpen}
          onClose={() => setQueueModalOpen(false)}
          organizationId={activeOrgId}
          organizationName={organization?.businessName}
          settingId={systemSettings?.settingId}
          currencySymbol={organization?.currencySymbol || 'GH₵'}
          isOnline={isOnline}
          branches={authorizedBranches}
          onNotify={notify}
        />
      </div>
    </MotionConfig>
  );
}
