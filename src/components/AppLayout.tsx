import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { MotionConfig, motion } from 'motion/react';
import {
  Activity,
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  Bell,
  Boxes,
  Briefcase,
  Building2,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Crown,
  Factory,
  FileSpreadsheet,
  Globe,
  HardDrive,
  Hourglass,
  Landmark,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  ReceiptText,
  RotateCcw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Store,
  Sun,
  Tags,
  Truck,
  User,
  UserCheck,
  UserCog,
  Users,
  Wallet,
  Webhook,
  X,
} from 'lucide-react';
import { OfflineSyncBanner, PWAInstallButton } from './PWAControls';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { sanitizeImageSrc } from '../lib/url';
import { ROUTE_FEATURE_REQUIREMENTS } from '../lib/entitlements';
import { formatDateTime, formatMoney } from '../lib/money';
import { getOfflineSalesQueue, OFFLINE_QUEUE_UPDATED_EVENT } from '../lib/offlineQueue';
import { markNotificationRead } from '../services/auditService';
import { replayOfflineSalesQueue } from '../services/offlineSyncService';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  permission: string;
  section: string;
  isPlatform?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, iconColor: 'text-[#2546D0] dark:text-blue-400', permission: 'dashboard.view', section: 'Core' },
  { to: '/pos', label: 'POS Terminal', icon: ShoppingCart, iconColor: 'text-[#0E8692] dark:text-cyan-400', permission: 'sales.create', section: 'Core' },
  { to: '/cash-register', label: 'Cash Register', icon: Wallet, iconColor: 'text-amber-700 dark:text-amber-400', permission: 'cashSessions.view', section: 'Core' },

  { to: '/products', label: 'Products & Catalog', icon: Package, iconColor: 'text-[#2546D0] dark:text-blue-400', permission: 'products.view', section: 'Catalog & Stock' },
  { to: '/categories', label: 'Categories', icon: Tags, iconColor: 'text-[#0E8692] dark:text-cyan-400', permission: 'products.view', section: 'Catalog & Stock' },
  { to: '/inventory', label: 'Branch Inventory', icon: Boxes, iconColor: 'text-emerald-700 dark:text-emerald-400', permission: 'inventory.view', section: 'Catalog & Stock' },
  { to: '/transfers', label: 'Stock Transfers', icon: ArrowLeftRight, iconColor: 'text-blue-700 dark:text-blue-400', permission: 'inventory.transfer', section: 'Catalog & Stock' },

  { to: '/sales', label: 'Sales & Receipts', icon: ReceiptText, iconColor: 'text-[#2546D0] dark:text-blue-400', permission: 'sales.view', section: 'Transactions' },
  { to: '/refunds', label: 'Returns & Refunds', icon: RotateCcw, iconColor: 'text-rose-700 dark:text-rose-400', permission: 'sales.view', section: 'Transactions' },
  { to: '/purchases', label: 'Purchases', icon: ClipboardList, iconColor: 'text-[#0E8692] dark:text-cyan-400', permission: 'purchases.view', section: 'Transactions' },
  { to: '/suppliers', label: 'Suppliers', icon: Truck, iconColor: 'text-blue-700 dark:text-blue-400', permission: 'suppliers.view', section: 'Transactions' },
  { to: '/customers', label: 'Customers', icon: UserCheck, iconColor: 'text-emerald-700 dark:text-emerald-400', permission: 'customers.view', section: 'Transactions' },
  { to: '/expenses', label: 'Expenses', icon: CreditCard, iconColor: 'text-rose-700 dark:text-rose-400', permission: 'expenses.view', section: 'Transactions' },

  { to: '/crm', label: 'CRM & Pipeline', icon: Briefcase, iconColor: 'text-[#2546D0] dark:text-blue-400', permission: 'crm.view', section: 'CRM & Production' },
  { to: '/manufacturing', label: 'Manufacturing (BOM)', icon: Factory, iconColor: 'text-[#0E8692] dark:text-cyan-400', permission: 'manufacturing.view', section: 'CRM & Production' },

  { to: '/accounting', label: 'Accounting', icon: Landmark, iconColor: 'text-[#2546D0] dark:text-blue-400', permission: 'accounting.view', section: 'Enterprise Suite' },
  { to: '/hr-payroll', label: 'HR & Payroll', icon: UserCog, iconColor: 'text-blue-700 dark:text-blue-400', permission: 'hr.view', section: 'Enterprise Suite' },
  { to: '/assets', label: 'Fixed Assets', icon: HardDrive, iconColor: 'text-amber-700 dark:text-amber-400', permission: 'assets.view', section: 'Enterprise Suite' },
  { to: '/storefront', label: 'Online Storefront', icon: Globe, iconColor: 'text-[#0E8692] dark:text-cyan-400', permission: 'storefront.view', section: 'Enterprise Suite' },
  { to: '/integrations', label: 'Webhooks & ERP', icon: Webhook, iconColor: 'text-emerald-700 dark:text-emerald-400', permission: 'integrations.view', section: 'Enterprise Suite' },

  { to: '/reports', label: 'Reports & Analytics', icon: BarChart3, iconColor: 'text-[#2546D0] dark:text-blue-400', permission: 'reports.view', section: 'Administration' },
  { to: '/branches', label: 'Branches', icon: Store, iconColor: 'text-[#0E8692] dark:text-cyan-400', permission: 'branches.view', section: 'Administration' },
  { to: '/users', label: 'Staff & Access', icon: Users, iconColor: 'text-blue-700 dark:text-blue-400', permission: 'users.view', section: 'Administration' },
  { to: '/roles', label: 'Roles & Permissions', icon: ShieldCheck, iconColor: 'text-emerald-700 dark:text-emerald-400', permission: 'roles.view', section: 'Administration' },
  { to: '/audit-logs', label: 'Audit Logs', icon: FileSpreadsheet, iconColor: 'text-amber-700 dark:text-amber-400', permission: 'auditLogs.view', section: 'Administration' },
  { to: '/settings', label: 'System Settings', icon: Settings, iconColor: 'text-slate-700 dark:text-slate-300', permission: 'settings.view', section: 'Administration' },
  { to: '/billing', label: 'Plan & Billing', icon: Crown, iconColor: 'text-amber-700 dark:text-amber-400', permission: 'settings.view', section: 'Administration' },
];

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
  } = useData();
  const {
    entitlements,
    entitlementsLoading,
    memberships,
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
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [switchingTenant, setSwitchingTenant] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);
  const [queuedOfflineCount, setQueuedOfflineCount] = useState<number>(() =>
    organization?.organizationId ? getOfflineSalesQueue(organization.organizationId).length : 0
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string>(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const syncingOfflineQueueRef = useRef(false);

  const handleSyncOfflineQueue = useCallback(async () => {
    const orgId = organization?.organizationId;
    if (!orgId || syncingOfflineQueueRef.current) return;
    const queueLen = getOfflineSalesQueue(orgId).length;
    setQueuedOfflineCount(queueLen);
    if (queueLen === 0) return;

    syncingOfflineQueueRef.current = true;
    setSyncingOfflineQueue(true);
    try {
      const res = await replayOfflineSalesQueue({
        organizationId: orgId,
        settingId: systemSettings?.settingId,
      });
      setQueuedOfflineCount(getOfflineSalesQueue(orgId).length);
      setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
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
  }, [organization?.organizationId, systemSettings?.settingId, notify]);

  useEffect(() => {
    const orgId = organization?.organizationId;
    if (!orgId) {
      setQueuedOfflineCount(0);
      return;
    }

    let pollInterval: number | null = null;
    let reconnectTimer: number | null = null;

    const refreshQueueBadge = () => {
      setQueuedOfflineCount(getOfflineSalesQueue(orgId).length);
      setIsOnline(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
    };

    const stopPolling = () => {
      if (pollInterval !== null) {
        window.clearInterval(pollInterval);
        pollInterval = null;
      }
    };

    const ensurePollingWhileQueued = () => {
      refreshQueueBadge();
      const hasQueued = getOfflineSalesQueue(orgId).length > 0;
      if (!hasQueued) {
        stopPolling();
        return;
      }
      if (pollInterval === null) {
        pollInterval = window.setInterval(() => {
          refreshQueueBadge();
          if (getOfflineSalesQueue(orgId).length === 0) {
            stopPolling();
            return;
          }
          if (navigator.onLine !== false) {
            void handleSyncOfflineQueue();
          }
        }, 8000);
      }
    };

    const triggerAutoSync = () => {
      ensurePollingWhileQueued();
      if (navigator.onLine !== false && getOfflineSalesQueue(orgId).length > 0) {
        void handleSyncOfflineQueue();
      }
    };

    const onOnline = () => {
      setIsOnline(true);
      triggerAutoSync();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(triggerAutoSync, 1500);
    };

    const onOffline = () => {
      setIsOnline(false);
      refreshQueueBadge();
    };

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        triggerAutoSync();
      }
    };

    const onQueueUpdated = () => {
      ensurePollingWhileQueued();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, onQueueUpdated);
    window.addEventListener('storage', onQueueUpdated);

    triggerAutoSync();

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, onQueueUpdated);
      window.removeEventListener('storage', onQueueUpdated);
      stopPolling();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    };
  }, [organization?.organizationId, handleSyncOfflineQueue]);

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

  const visibleNavItems = useMemo(() => {
    const base = NAV_ITEMS.filter((item) => hasPermission(item.permission));
    if (isPlatformAdmin) {
      base.push({
        to: '/platform-admin',
        label: 'Platform Super Admin',
        icon: ShieldAlert,
        iconColor: 'text-rose-500',
        permission: 'dashboard.view',
        section: 'Platform Owner',
        isPlatform: true,
      });
    }
    return base;
  }, [hasPermission, isPlatformAdmin]);

  const sections = useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const item of visibleNavItems) {
      const list = map.get(item.section) || [];
      list.push(item);
      map.set(item.section, list);
    }
    return Array.from(map.entries());
  }, [visibleNavItems]);

  const unreadCount = useMemo(() => {
    if (!userProfile) return 0;
    return notifications.filter((n) => !n.readBy?.includes(userProfile.uid)).length;
  }, [notifications, userProfile]);

  const globalSearchResults = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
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
  }, [searchTerm, categories, products, sales, customers, suppliers, users, authorizedBranches, organization]);

  const currentPageLabel =
    visibleNavItems.find((i) => location.pathname.startsWith(i.to))?.label || 'Workspace';

  // Quick metric for the Hubnet-style teal action capsule on top right
  const todaySalesTotalMinor = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const startMs = startOfDay.getTime();
    return sales
      .filter((s) => {
        if (s.saleStatus === 'cancelled') return false;
        if (!isSuperAdmin && s.branchId !== activeBranchId) return false;
        const raw = s.createdAt as { toDate?: () => Date } | string | number | undefined;
        const ms =
          raw && typeof raw === 'object' && typeof raw.toDate === 'function'
            ? raw.toDate().getTime()
            : raw
              ? new Date(raw as string | number).getTime()
              : 0;
        return ms >= startMs;
      })
      .reduce((sum, s) => sum + s.totalMinor, 0);
  }, [sales, isSuperAdmin, activeBranchId]);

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
      notify('info', 'Business Workspace Switched', 'Reloading tenant data and entitlements...');
    } catch (err) {
      notify('error', 'Switch Failed', err instanceof Error ? err.message : 'Unable to switch business.');
    } finally {
      setSwitchingTenant(false);
    }
  };

  const renderSidebar = (collapsed: boolean, isMobileDrawer = false) => (
    <div
      className={`api-glass-sidebar flex flex-col h-full text-[#0F172A] dark:text-[#F8FAFC] transition-[width] duration-150 ${
        isMobileDrawer ? 'w-[268px] rounded-r-3xl' : collapsed ? 'w-[68px]' : 'w-[248px]'
      }`}
    >
      {/* Sidebar Brand Lockup */}
      <div
        className={`py-3.5 border-b border-[#CBD8EA] dark:border-slate-800 shrink-0 space-y-2.5 ${
          collapsed ? 'px-2' : 'px-4'
        }`}
      >
        <div className={`group flex items-center ${collapsed ? 'justify-center' : 'gap-2.5'}`}>
          {isMobileDrawer && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="p-1.5 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4 hubnet-icon-swing" />
            </button>
          )}
          {safeOrgLogo && !logoError ? (
            <div
              title={organization?.businessName || 'Organization Logo'}
              className="w-9 h-9 rounded-xl border border-[#CBD8EA] dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden shrink-0 shadow-xs"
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
              title={organization?.businessName || 'Multi-Branch POS'}
              className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#3B66F5] to-[#1C36AD] flex items-center justify-center text-white shrink-0 shadow-[0_6px_16px_rgba(28,54,173,0.34)]"
            >
              <Building2 className="w-4 h-4 hubnet-icon-swing hubnet-icon-swing-idle" />
            </div>
          )}
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-bold text-[#0F172A] dark:text-white truncate font-display leading-tight">
                {organization?.businessName || 'Multi-Branch POS'}
              </p>
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
                {userRole?.name || 'Operations'}
                {entitlements && ` · ${entitlements.plan.name}`}
              </p>
            </div>
          )}
        </div>

        {!collapsed && (memberships.length > 1 || (deploymentMode === 'shared' && canCreateBusiness)) && (
          <div className="flex items-center gap-1.5">
            {memberships.length > 1 && (
              <select
                aria-label="Switch Business Workspace"
                disabled={switchingTenant}
                value={organization?.organizationId || ''}
                onChange={(e) => void handleTenantSwitch(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-medium bg-[#EEF3FA] dark:bg-slate-800 border border-[#CBD8EA] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 truncate focus:outline-none focus:border-[#2546D0]"
              >
                {memberships.map((m) => (
                  <option key={m.membershipId} value={m.tenantId} className="bg-white dark:bg-slate-900">
                    {m.tenantId === organization?.organizationId
                      ? organization.businessName
                      : m.tenantId}
                  </option>
                ))}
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
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#1D3FD1] dark:text-blue-200 bg-[#DCE6FF] dark:bg-blue-950/70 border border-[#B2C7FF] dark:border-blue-700/60 hover:bg-[#CBD8FF] dark:hover:bg-blue-900/60 rounded-lg shrink-0 whitespace-nowrap transition-colors"
              >
                <PlusCircle className="w-3 h-3 hubnet-icon-swing" />
                {memberships.length <= 1 ? 'New Business' : 'Add'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Navigation Sections */}
      <nav className={`flex-1 overflow-y-auto py-3 space-y-3.5 ${collapsed ? 'px-2' : 'px-3'}`}>
        {sections.map(([sectionName, items]) => (
          <div key={sectionName}>
            {!collapsed && (
              <p className="px-3 mb-1.5 text-[10px] font-bold uppercase tracking-[0.11em] text-slate-500 dark:text-slate-400">
                {sectionName}
              </p>
            )}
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
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `hubnet-nav-item group relative flex items-center rounded-xl text-[13px] transition-colors whitespace-nowrap ${
                        collapsed ? 'justify-center px-0 py-2' : 'gap-2.5 px-3 py-2'
                      } ${
                        isActive
                          ? item.isPlatform
                            ? 'text-white font-semibold'
                            : 'text-[#1C36AD] dark:text-blue-200 font-semibold'
                          : 'font-medium text-slate-700 dark:text-slate-300 hover:bg-[#E8EFF9] dark:hover:bg-slate-800/80 hover:text-[#0F172A] dark:hover:text-white'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <motion.span
                            layoutId="sidebarActiveNav"
                            transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                            className={`absolute inset-0 rounded-xl ${
                              item.isPlatform
                                ? 'bg-[#2546D0] shadow-[0_6px_16px_rgba(37,70,208,0.34)]'
                                : 'bg-[#DCE6FF] dark:bg-blue-600/20 border border-[#B0C5FF] dark:border-blue-500/40'
                            }`}
                          />
                        )}
                        <Icon
                          className={`hubnet-icon-swing ${
                            isActive ? 'hubnet-icon-swing-idle' : ''
                          } relative z-10 w-4 h-4 shrink-0 ${
                            isActive && item.isPlatform
                              ? 'text-white'
                              : isActive
                                ? 'text-[#1C36AD] dark:text-blue-300'
                                : item.iconColor
                          }`}
                        />
                        {!collapsed && <span className="relative z-10 truncate flex-1">{item.label}</span>}
                        {isLocked &&
                          (collapsed ? (
                            <Lock className="w-2.5 h-2.5 text-rose-600 dark:text-rose-400 absolute top-1 right-1 z-10" />
                          ) : (
                            <Lock className="relative z-10 w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                          ))}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}

        {/* Live Branch Sync Status Widget (expanded sidebar) */}
        {!collapsed && (
          <div className="pt-1">
            <div className="rounded-2xl border border-[#BACBE6] dark:border-blue-700/50 bg-[#ECF2FB] dark:bg-[#13203B] p-3 space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      !isOnline
                        ? 'bg-rose-600'
                        : syncingOfflineQueue || queuedOfflineCount > 0
                          ? 'bg-amber-500 animate-pulse'
                          : 'bg-emerald-600'
                    }`}
                  />
                  <span className="text-[12px] font-bold text-[#0F172A] dark:text-white truncate">
                    Branch Sync Progress
                  </span>
                </div>
                <div className="flex items-center gap-0.5 shrink-0 text-[#2546D0] dark:text-blue-300">
                  <Truck className="w-3.5 h-3.5 hubnet-icon-swing hubnet-icon-swing-idle" />
                  <MapPin className="w-3 h-3 text-rose-600 dark:text-rose-400 hubnet-icon-swing" />
                </div>
              </div>

              <div className="rounded-xl border border-emerald-400/80 dark:border-emerald-700/70 bg-emerald-100/75 dark:bg-emerald-950/45 px-2.5 py-1.5 flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-white dark:bg-emerald-900/70 border border-emerald-300 dark:border-emerald-700 flex items-center justify-center shrink-0 text-emerald-700 dark:text-emerald-300">
                  <Activity className="w-3.5 h-3.5 hubnet-icon-swing" />
                </span>
                <span className="text-[11px] font-semibold text-emerald-900 dark:text-emerald-200 truncate">
                  {!isOnline
                    ? 'Offline mode active'
                    : syncingOfflineQueue
                      ? 'Syncing queued POS...'
                      : 'Real-time POS ledger'}
                </span>
              </div>

              {/* Deep Emerald-to-Teal Progress Track */}
              <div className="h-1.5 w-full rounded-full bg-slate-300/80 dark:bg-slate-700/90 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 transition-all duration-500"
                  style={{
                    width:
                      queuedOfflineCount === 0
                        ? '96%'
                        : syncingOfflineQueue
                          ? '68%'
                          : '42%',
                  }}
                />
              </div>

              <div className="space-y-1.5">
                <div className="rounded-xl bg-white dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700/80 p-2 flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-emerald-100 dark:bg-emerald-950/70 border border-emerald-300 dark:border-emerald-800/70 flex items-center justify-center shrink-0 text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5 hubnet-icon-swing" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[9.5px] font-bold uppercase tracking-[0.08em] text-slate-600 dark:text-slate-400">
                      Active Branch
                    </p>
                    <p className="text-[11px] font-semibold text-[#0F172A] dark:text-slate-100 truncate">
                      {activeBranch ? `${activeBranch.branchCode} · ${activeBranch.branchName}` : 'All branches live'}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl bg-white dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700/80 p-2 flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-amber-100 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-800/70 flex items-center justify-center shrink-0 text-amber-700 dark:text-amber-300">
                    <Hourglass className="w-3.5 h-3.5 hubnet-icon-swing" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[9.5px] font-bold uppercase tracking-[0.08em] text-slate-600 dark:text-slate-400">
                      Offline Queue
                    </p>
                    <p className="text-[11px] font-semibold text-[#0F172A] dark:text-slate-100 truncate">
                      {queuedOfflineCount === 0
                        ? 'All POS receipts synced.'
                        : `${queuedOfflineCount} queued checkout(s)`}
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-[10px] text-right text-slate-600 dark:text-slate-400 font-mono">
                Updated at {lastSyncedAt}
              </p>
            </div>
          </div>
        )}
      </nav>

      {/* Footer User + Sign Out */}
      <div
        className={`py-2.5 border-t border-[#CBD8EA] dark:border-slate-800 space-y-1.5 shrink-0 ${
          collapsed ? 'px-2' : 'px-3'
        }`}
      >
        {!collapsed && (
          <div className="px-2.5 py-0.5">
            <p className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">
              {userProfile?.fullName}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
              {userProfile?.email}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={() => void logout()}
          title={collapsed ? 'Sign Out' : undefined}
          className={`group w-full flex items-center rounded-xl text-[12.5px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-rose-100/80 dark:hover:bg-rose-950/60 hover:text-rose-800 dark:hover:text-rose-300 transition-colors ${
            collapsed ? 'justify-center py-2 px-0' : 'gap-2 px-3 py-2'
          }`}
        >
          <LogOut className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 hubnet-icon-swing" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex bg-transparent text-[#0F172A] dark:text-[#F8FAFC]">
        {/* Crisp White Attached Desktop Sidebar */}
        <aside className="no-print hidden lg:block shrink-0 sticky top-0 h-screen">
          {renderSidebar(sidebarCollapsed, false)}
        </aside>

        {/* Mobile Sidebar Overlay */}
        {mobileMenuOpen && (
          <div className="no-print fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px]"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="relative z-10 h-full">{renderSidebar(false, true)}</div>
          </div>
        )}

        {/* Main Content Shell */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="no-print sticky top-0 z-30 api-glass-header h-[58px] px-3 sm:px-5 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="group lg:hidden p-2 rounded-xl text-slate-800 dark:text-slate-100 hover:bg-[#E6EDF8] dark:hover:bg-slate-800 transition-colors"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5 hubnet-icon-swing" />
              </button>
              <button
                type="button"
                onClick={toggleSidebarCollapse}
                className="group hidden lg:inline-flex p-2 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-[#E6EDF8] dark:hover:bg-slate-800 transition-colors"
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse to mini icon rail'}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4 hubnet-icon-swing" />
                ) : (
                  <PanelLeftClose className="w-4 h-4 hubnet-icon-swing" />
                )}
              </button>
              <div className="hidden sm:flex items-baseline gap-1.5 min-w-0">
                <h1 className="text-[14px] font-bold text-[#0F172A] dark:text-white truncate font-display">
                  {currentPageLabel}
                </h1>
                {activeBranch && (
                  <span className="text-xs text-slate-600 dark:text-slate-400 hidden xl:inline truncate">
                    · {activeBranch.branchName} ({activeBranch.branchCode})
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Global Search */}
              <div className="relative hidden md:block w-48 lg:w-60">
                <Search className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                  placeholder="Search SKU, receipt..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#C7D5E8] dark:border-slate-700 rounded-xl text-[#0F172A] dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#2546D0] focus:bg-white dark:focus:bg-[#111C34]"
                />
                {searchFocused && globalSearchResults.length > 0 && (
                  <div className="absolute left-0 right-0 mt-2 bg-white dark:bg-[#111C34] border border-[#CBD8EA] dark:border-blue-400/25 rounded-2xl shadow-[0_18px_40px_rgba(15,23,42,0.16)] z-50 max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                    {globalSearchResults.map((res) => (
                      <button
                        key={`${res.type}_${res.id}`}
                        type="button"
                        onMouseDown={() => {
                          setSearchTerm('');
                          navigate(res.to);
                        }}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-[#E9EFF8] dark:hover:bg-slate-800/80 flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#0F172A] dark:text-white truncate">
                            {res.title}
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                            {res.subtitle}
                          </p>
                        </div>
                        <span className="text-[11px] font-bold text-[#2546D0] dark:text-blue-400 shrink-0">
                          {res.type}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Active Branch Selector */}
              {authorizedBranches.length > 0 && (
                <select
                  aria-label="Active Branch"
                  value={activeBranchId}
                  onChange={(e) => void handleBranchSwitch(e.target.value)}
                  className="hidden sm:block px-2.5 py-1.5 text-xs font-semibold bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#C7D5E8] dark:border-slate-700 rounded-xl text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0] max-w-[148px] truncate"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId} className="bg-white dark:bg-slate-900">
                      {b.branchCode} — {b.branchName}
                    </option>
                  ))}
                </select>
              )}

              {/* Install Offline PWA App */}
              <PWAInstallButton />

              {/* Pill Segmented Light/Dark Switcher */}
              <div
                className="inline-flex items-center p-1 rounded-full bg-[#E6EDF8] dark:bg-[#0A1120] border border-[#C7D5E8] dark:border-slate-700/80"
                role="group"
                aria-label="Color theme switcher"
              >
                <button
                  type="button"
                  onClick={() => isDark && toggleTheme()}
                  aria-label="Switch to light mode"
                  title="Light Mode"
                  className={`group p-1.5 rounded-full transition-all ${
                    !isDark
                      ? 'bg-white text-amber-600 shadow-xs border border-[#CBD8EA]'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5 hubnet-icon-swing" />
                </button>
                <button
                  type="button"
                  onClick={() => !isDark && toggleTheme()}
                  aria-label="Switch to dark mode"
                  title="Dark Mode"
                  className={`group p-1.5 rounded-full transition-all ${
                    isDark
                      ? 'bg-[#1D2D4E] text-amber-300 shadow-xs border border-blue-400/30'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5 hubnet-icon-swing" />
                </button>
              </div>

              {/* Notification Centre */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  className="group relative p-2 rounded-xl border border-[#C7D5E8] dark:border-slate-700 bg-[#E9EFF8] dark:bg-[#0A1120] text-slate-800 dark:text-slate-100 hover:bg-[#DCE6F5] dark:hover:bg-slate-800 transition-colors"
                  aria-label="Open notifications"
                >
                  <Bell
                    className={`w-4 h-4 text-[#1E293B] dark:text-slate-200 hubnet-icon-swing ${
                      unreadCount > 0 ? 'hubnet-icon-swing-idle text-[#2546D0] dark:text-blue-400' : ''
                    }`}
                  />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#2546D0] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white dark:bg-[#111C34] border border-[#CBD8EA] dark:border-blue-400/25 rounded-2xl shadow-[0_20px_44px_rgba(15,23,42,0.2)] z-50 overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-[#F3F7FC] dark:bg-[#0D1629]">
                      <span className="text-sm font-bold text-[#0F172A] dark:text-white">
                        Notifications
                      </span>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white p-1 rounded-lg"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="max-h-96 overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800">
                      {notifications.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-600 dark:text-slate-300">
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
                                  : 'bg-[#E8EEFF]/80 dark:bg-blue-950/40'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-xs font-semibold text-[#0F172A] dark:text-white">
                                  {n.title}
                                </p>
                                {!isRead && userProfile && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void markNotificationRead(n.notificationId, userProfile.uid)
                                    }
                                    className="text-[11px] font-semibold text-[#2546D0] dark:text-blue-400 hover:underline shrink-0"
                                  >
                                    Mark read
                                  </button>
                                )}
                              </div>
                              <p className="text-xs text-slate-700 dark:text-slate-200 mt-1">
                                {n.message}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 font-mono">
                                {formatDateTime(n.createdAt)}
                              </p>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Grouped User + Deep Teal-Cyan Action Pill */}
              <div className="flex items-center gap-1.5 p-1 pl-2 rounded-xl bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#C7D5E8] dark:border-slate-700/80">
                <NavLink
                  to="/settings"
                  title={userProfile?.fullName || 'Account Settings'}
                  className="p-1 text-slate-700 dark:text-slate-200 hover:text-[#2546D0] dark:hover:text-blue-400 transition-colors"
                >
                  <User className="w-4 h-4 hubnet-icon-swing" />
                </NavLink>
                {hasPermission('sales.create') && !location.pathname.startsWith('/pos') ? (
                  <NavLink
                    to="/pos"
                    className="group inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E8692] hover:bg-[#0A6B75] text-white text-xs font-bold whitespace-nowrap shadow-xs transition-colors"
                  >
                    <ShoppingCart className="w-3.5 h-3.5 hubnet-icon-swing hubnet-icon-swing-idle" />
                    <span className="font-mono tabular-nums">
                      {formatMoney(todaySalesTotalMinor, organization?.currencySymbol || 'GH₵')}
                    </span>
                  </NavLink>
                ) : (
                  <NavLink
                    to="/dashboard"
                    className="group inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E8692] hover:bg-[#0A6B75] text-white text-xs font-bold whitespace-nowrap shadow-xs transition-colors"
                  >
                    <span className="font-mono tabular-nums">
                      {formatMoney(todaySalesTotalMinor, organization?.currencySymbol || 'GH₵')}
                    </span>
                  </NavLink>
                )}
              </div>
            </div>
          </header>

          <OfflineSyncBanner syncing={syncingOfflineQueue} />

          {!entitlementsLoading &&
            entitlements &&
            (!entitlements.isOperational ||
              entitlements.effectiveStatus === 'grace_period' ||
              (entitlements.effectiveStatus === 'trial' &&
                entitlements.daysRemaining !== null &&
                entitlements.daysRemaining <= 7)) && (
              <div
                className={`no-print mx-3 lg:mx-5 mt-3 rounded-xl px-4 py-2 border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  !entitlements.isOperational
                    ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200'
                    : entitlements.effectiveStatus === 'grace_period'
                      ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-950 dark:text-amber-200'
                      : 'bg-[#EEF2FF] dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-[#2742B5] dark:text-blue-200'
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

          <main className="flex-1 p-3 lg:p-5 max-w-[1600px] w-full mx-auto">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            >
              {children}
            </motion.div>
          </main>
        </div>
      </div>
    </MotionConfig>
  );
}
