import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { MotionConfig, motion } from 'motion/react';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  Boxes,
  Briefcase,
  Building2,
  ClipboardList,
  CreditCard,
  Crown,
  Factory,
  FileSpreadsheet,
  Globe,
  HardDrive,
  Landmark,
  LayoutDashboard,
  Lock,
  LogOut,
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
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, iconColor: 'text-[#168579] dark:text-[#3dc7be]', permission: 'dashboard.view', section: 'Core' },
  { to: '/pos', label: 'POS Terminal', icon: ShoppingCart, iconColor: 'text-[#3454d1] dark:text-[#7f9cff]', permission: 'sales.create', section: 'Core' },
  { to: '/cash-register', label: 'Cash Register', icon: Wallet, iconColor: 'text-[#d97706] dark:text-[#ffa21d]', permission: 'cashSessions.view', section: 'Core' },

  { to: '/products', label: 'Products & Catalog', icon: Package, iconColor: 'text-[#2d6cdf] dark:text-[#7f9cff]', permission: 'products.view', section: 'Catalog & Stock' },
  { to: '/categories', label: 'Categories', icon: Tags, iconColor: 'text-[#6610f2] dark:text-[#b8c7ff]', permission: 'products.view', section: 'Catalog & Stock' },
  { to: '/inventory', label: 'Branch Inventory', icon: Boxes, iconColor: 'text-[#41b2c4] dark:text-[#3dc7be]', permission: 'inventory.view', section: 'Catalog & Stock' },
  { to: '/transfers', label: 'Stock Transfers', icon: ArrowLeftRight, iconColor: 'text-[#3454d1] dark:text-[#7f9cff]', permission: 'inventory.transfer', section: 'Catalog & Stock' },

  { to: '/sales', label: 'Sales & Receipts', icon: ReceiptText, iconColor: 'text-[#168579] dark:text-[#17c666]', permission: 'sales.view', section: 'Transactions' },
  { to: '/refunds', label: 'Returns & Refunds', icon: RotateCcw, iconColor: 'text-[#ea4d4d] dark:text-[#ffb8bf]', permission: 'sales.view', section: 'Transactions' },
  { to: '/purchases', label: 'Purchases', icon: ClipboardList, iconColor: 'text-[#41b2c4] dark:text-[#3dc7be]', permission: 'purchases.view', section: 'Transactions' },
  { to: '/suppliers', label: 'Suppliers', icon: Truck, iconColor: 'text-[#2d6cdf] dark:text-[#7f9cff]', permission: 'suppliers.view', section: 'Transactions' },
  { to: '/customers', label: 'Customers', icon: UserCheck, iconColor: 'text-[#3454d1] dark:text-[#7f9cff]', permission: 'customers.view', section: 'Transactions' },
  { to: '/expenses', label: 'Expenses', icon: CreditCard, iconColor: 'text-[#ea4d4d] dark:text-[#ffb8bf]', permission: 'expenses.view', section: 'Transactions' },

  { to: '/crm', label: 'CRM & Pipeline', icon: Briefcase, iconColor: 'text-[#2d6cdf] dark:text-[#7f9cff]', permission: 'crm.view', section: 'CRM & Production' },
  { to: '/manufacturing', label: 'Manufacturing (BOM)', icon: Factory, iconColor: 'text-[#168579] dark:text-[#3dc7be]', permission: 'manufacturing.view', section: 'CRM & Production' },

  { to: '/accounting', label: 'Accounting', icon: Landmark, iconColor: 'text-[#168579] dark:text-[#17c666]', permission: 'accounting.view', section: 'Enterprise Suite' },
  { to: '/hr-payroll', label: 'HR & Payroll', icon: UserCog, iconColor: 'text-[#3454d1] dark:text-[#7f9cff]', permission: 'hr.view', section: 'Enterprise Suite' },
  { to: '/assets', label: 'Fixed Assets', icon: HardDrive, iconColor: 'text-[#d97706] dark:text-[#ffa21d]', permission: 'assets.view', section: 'Enterprise Suite' },
  { to: '/storefront', label: 'Online Storefront', icon: Globe, iconColor: 'text-[#41b2c4] dark:text-[#3dc7be]', permission: 'storefront.view', section: 'Enterprise Suite' },
  { to: '/integrations', label: 'Webhooks & ERP', icon: Webhook, iconColor: 'text-[#6610f2] dark:text-[#b8c7ff]', permission: 'integrations.view', section: 'Enterprise Suite' },

  { to: '/reports', label: 'Reports & Analytics', icon: BarChart3, iconColor: 'text-[#3454d1] dark:text-[#7f9cff]', permission: 'reports.view', section: 'Administration' },
  { to: '/branches', label: 'Branches', icon: Store, iconColor: 'text-[#41b2c4] dark:text-[#3dc7be]', permission: 'branches.view', section: 'Administration' },
  { to: '/users', label: 'Staff & Access', icon: Users, iconColor: 'text-[#2d6cdf] dark:text-[#7f9cff]', permission: 'users.view', section: 'Administration' },
  { to: '/roles', label: 'Roles & Permissions', icon: ShieldCheck, iconColor: 'text-[#168579] dark:text-[#17c666]', permission: 'roles.view', section: 'Administration' },
  { to: '/audit-logs', label: 'Audit Logs', icon: FileSpreadsheet, iconColor: 'text-[#d97706] dark:text-[#ffa21d]', permission: 'auditLogs.view', section: 'Administration' },
  { to: '/settings', label: 'System Settings', icon: Settings, iconColor: 'text-[#283c50] dark:text-[#aebbd0]', permission: 'settings.view', section: 'Administration' },
  { to: '/billing', label: 'Plan & Billing', icon: Crown, iconColor: 'text-[#d97706] dark:text-[#ffa21d]', permission: 'settings.view', section: 'Administration' },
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
  const syncingOfflineQueueRef = useRef(false);

  const handleSyncOfflineQueue = useCallback(async () => {
    const orgId = organization?.organizationId;
    if (!orgId || syncingOfflineQueueRef.current) return;
    if (getOfflineSalesQueue(orgId).length === 0) return;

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
  }, [organization?.organizationId, systemSettings?.settingId, notify]);

  useEffect(() => {
    const orgId = organization?.organizationId;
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
      triggerAutoSync();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(triggerAutoSync, 1500);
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
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, onQueueUpdated);
    window.addEventListener('storage', onQueueUpdated);

    triggerAutoSync();

    return () => {
      window.removeEventListener('online', onOnline);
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
        iconColor: 'text-rose-400',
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

  const renderSidebar = (collapsed: boolean) => (
    <div
      className={`flex flex-col h-full bg-white dark:bg-[#0f172a] text-[#283c50] dark:text-[#c4d0e2] border-r border-[#e5e7eb] dark:border-[#1b2436] transition-[width] duration-150 ${
        collapsed ? 'w-[58px]' : 'w-56'
      }`}
    >
      <div
        className={`py-2.5 border-b border-[#e5e7eb] dark:border-[#1b2436] shrink-0 space-y-2 ${
          collapsed ? 'px-1.5' : 'px-3'
        }`}
      >
        <div className={`group flex items-center ${collapsed ? 'justify-center' : 'gap-2.5'}`}>
          {safeOrgLogo && !logoError ? (
            <div
              title={organization?.businessName || 'Organization Logo'}
              className="w-8 h-8 rounded-lg border border-[#dcdee4] dark:border-[#304667] bg-white dark:bg-[#182544] flex items-center justify-center overflow-hidden shrink-0"
            >
              <img
                src={safeOrgLogo}
                alt={organization?.businessName || 'Organization Logo'}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-full h-full object-contain p-0.5"
              />
            </div>
          ) : (
            <div
              title={organization?.businessName || 'Multi-Branch POS'}
              className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#2d6cdf] to-[#5fa8ff] flex items-center justify-center text-white shrink-0 shadow-[0_4px_10px_rgba(45,108,223,0.28)]"
            >
              <Building2 className="w-4 h-4 hubnet-icon-swing" />
            </div>
          )}
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-bold text-[#19324f] dark:text-[#e7eaf3] truncate font-display leading-tight">
                {organization?.businessName || 'Multi-Branch POS'}
              </p>
              <p className="text-[11px] text-[#7587a7] dark:text-[#aebbd0] truncate">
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
                className="flex-1 min-w-0 px-2 py-1 text-xs font-medium bg-[#eff0f6] dark:bg-[#182544] border border-[#dcdee4] dark:border-[#304667] rounded-md text-[#283c50] dark:text-[#e7eaf3] truncate focus:outline-none focus:border-[#3454d1]"
              >
                {memberships.map((m) => (
                  <option key={m.membershipId} value={m.tenantId} className="bg-white dark:bg-[#182544] text-[#283c50] dark:text-[#e7eaf3]">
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
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#3454d1] dark:text-[#dce8ff] bg-[#eef1ff] dark:bg-[#273765] border border-[#cbd4ff] dark:border-[#5274ad] hover:bg-[#dce8ff] dark:hover:bg-[#2d6cdf]/40 rounded-md shrink-0 whitespace-nowrap transition-colors"
              >
                <PlusCircle className="w-3 h-3 hubnet-icon-swing" />
                {memberships.length <= 1 ? 'New Business' : 'Add'}
              </button>
            )}
          </div>
        )}
      </div>

      <nav className={`flex-1 overflow-y-auto py-2 space-y-2.5 ${collapsed ? 'px-1.5' : 'px-2'}`}>
        {sections.map(([sectionName, items]) => (
          <div key={sectionName}>
            {!collapsed && (
              <p className="px-2.5 mb-1 text-[10.5px] font-semibold tracking-wide text-[#7587a7] dark:text-[#aebbd0]">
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
                      `hubnet-nav-item group relative flex items-center rounded-lg text-[12.5px] transition-colors whitespace-nowrap ${
                        collapsed ? 'justify-center px-0 py-1.5' : 'gap-2.5 px-2.5 py-1.5'
                      } ${
                        isActive
                          ? item.isPlatform
                            ? 'text-white font-semibold'
                            : 'text-[#2742b5] dark:text-white font-semibold'
                          : 'font-medium text-[#283c50] dark:text-[#c4d0e2] hover:bg-[#f4f6fb] dark:hover:bg-[#182544] hover:text-[#19324f] dark:hover:text-white'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <motion.span
                            layoutId="sidebarActiveNav"
                            transition={{ type: 'spring', stiffness: 460, damping: 38 }}
                            className={`absolute inset-0 rounded-lg ${
                              item.isPlatform
                                ? 'bg-[#3454d1] dark:bg-[#3454d1]'
                                : 'bg-[#eef1ff] dark:bg-[#1e2d52] border border-[#cbd4ff]/70 dark:border-[#364d7a]'
                            }`}
                          />
                        )}
                        <Icon
                          className={`hubnet-icon-swing relative z-10 w-4 h-4 shrink-0 ${
                            isActive && item.isPlatform
                              ? 'text-white'
                              : isActive
                                ? 'text-[#3454d1] dark:text-[#7f9cff]'
                                : item.iconColor
                          }`}
                        />
                        {!collapsed && <span className="relative z-10 truncate flex-1">{item.label}</span>}
                        {isLocked &&
                          (collapsed ? (
                            <Lock className="w-2.5 h-2.5 text-[#ea4d4d] absolute top-1 right-1 z-10" />
                          ) : (
                            <Lock className="relative z-10 w-3.5 h-3.5 text-[#ea4d4d] shrink-0" />
                          ))}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div
        className={`py-2 border-t border-[#e5e7eb] dark:border-[#1b2436] space-y-1 shrink-0 ${
          collapsed ? 'px-1.5' : 'px-2.5'
        }`}
      >
        {!collapsed && (
          <div className="px-2 py-0.5">
            <p className="text-xs font-semibold text-[#283c50] dark:text-[#e7eaf3] truncate">
              {userProfile?.fullName}
            </p>
            <p className="text-[11px] text-[#7587a7] dark:text-[#aebbd0] truncate">
              {userProfile?.email}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={() => void logout()}
          title={collapsed ? 'Sign Out' : undefined}
          className={`group w-full flex items-center rounded-lg text-[12.5px] font-semibold text-[#283c50] dark:text-[#c4d0e2] hover:bg-[#fdeded] dark:hover:bg-[#4a2633] hover:text-[#ea4d4d] dark:hover:text-[#ffb8bf] transition-colors ${
            collapsed ? 'justify-center py-1.5 px-0' : 'gap-2 px-2 py-1.5'
          }`}
        >
          <LogOut className="w-4 h-4 text-[#ea4d4d] dark:text-[#ffb8bf] shrink-0 hubnet-icon-swing" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen flex bg-[#f3f4f6] dark:bg-[#121a2d] text-[#283c50] dark:text-[#e7eaf3]">
      {/* Desktop Sidebar (Collapsible Mini Icon Rail) */}
      <aside className="no-print hidden lg:block shrink-0 sticky top-0 h-screen">
        {renderSidebar(sidebarCollapsed)}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#001327]/55 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 h-full">{renderSidebar(false)}</div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print h-[52px] bg-white dark:bg-[#10193a] border-b border-[#e5e7eb] dark:border-[#263257] px-3 lg:px-4 flex items-center justify-between gap-2.5 sticky top-0 z-30">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="group lg:hidden p-1.5 rounded-lg border border-[#dcdee4] dark:border-[#304667] text-[#3454d1] dark:text-[#7f9cff] hover:bg-[#eef1ff] dark:hover:bg-[#182544]"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4 hubnet-icon-swing" />
            </button>
            <button
              type="button"
              onClick={toggleSidebarCollapse}
              className="group hidden lg:inline-flex p-1.5 rounded-lg border border-[#dcdee4] dark:border-[#304667] text-[#283c50] dark:text-[#c4d0e2] hover:bg-[#eef1ff] dark:hover:bg-[#182544] transition-colors"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse to mini icon rail'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4 text-[#3454d1] dark:text-[#7f9cff] hubnet-icon-swing" />
              ) : (
                <PanelLeftClose className="w-4 h-4 text-[#3454d1] dark:text-[#7f9cff] hubnet-icon-swing" />
              )}
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="hidden sm:inline-flex hubnet-breadcrumb-home">
                <span className="hubnet-3d-scene">
                  <LayoutDashboard className="w-3.5 h-3.5 hubnet-3d-icon" />
                </span>
              </span>
              <div className="flex items-baseline gap-1.5 min-w-0">
                <h1 className="text-[13.5px] font-bold text-[#19324f] dark:text-[#e7eaf3] truncate font-display hubnet-breadcrumb-title">
                  {currentPageLabel}
                </h1>
                <span className="text-xs text-[#7587a7] dark:text-[#aebbd0] hidden sm:inline truncate">
                  {activeBranch
                    ? `· ${activeBranch.branchName} (${activeBranch.branchCode})`
                    : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Global Search */}
            <div className="relative hidden md:block w-56 lg:w-68">
              <Search className="w-4 h-4 text-[#3454d1] dark:text-[#7f9cff] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                placeholder="Search SKU, receipt, customer..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#eff0f6] dark:bg-[#182544] border border-[#dcdee4] dark:border-[#304667] rounded-lg text-[#283c50] dark:text-[#e7eaf3] placeholder:text-[#7587a7] dark:placeholder:text-[#aebbd0] focus:outline-none focus:border-[#3454d1] focus:bg-white dark:focus:bg-[#202f50]"
              />
              {searchFocused && globalSearchResults.length > 0 && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white dark:bg-[#182544] border border-[#e2e8f0] dark:border-[#304667] rounded-xl shadow-[0_12px_32px_rgba(31,60,93,0.14)] z-50 max-h-80 overflow-y-auto divide-y divide-[#eaebef] dark:divide-[#263257]">
                  {globalSearchResults.map((res) => (
                    <button
                      key={`${res.type}_${res.id}`}
                      type="button"
                      onMouseDown={() => {
                        setSearchTerm('');
                        navigate(res.to);
                      }}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-[#eff0f6] dark:hover:bg-[#202f50] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#283c50] dark:text-[#e7eaf3] truncate">
                          {res.title}
                        </p>
                        <p className="text-xs text-[#64748b] dark:text-[#aebbd0] truncate">
                          {res.subtitle}
                        </p>
                      </div>
                      <span className="text-[11px] font-semibold text-[#3454d1] dark:text-[#7f9cff] shrink-0">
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
                className="px-2.5 py-1.5 text-xs font-semibold bg-white dark:bg-[#182544] border border-[#dcdee4] dark:border-[#304667] rounded-lg text-[#283c50] dark:text-[#e7eaf3] focus:outline-none focus:border-[#3454d1] max-w-[180px] truncate"
              >
                {authorizedBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId} className="bg-white dark:bg-[#182544] text-[#283c50] dark:text-[#e7eaf3]">
                    {b.branchCode} — {b.branchName}
                  </option>
                ))}
              </select>
            )}

            {/* Install Offline PWA App */}
            <PWAInstallButton />

            {/* Light / Dark Terminal Mode Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark terminal mode'}
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Terminal Mode'}
              className="group p-1.5 rounded-lg border border-[#dcdee4] dark:border-[#304667] bg-white dark:bg-[#182544] hover:bg-[#eef1ff] dark:hover:bg-[#202f50] transition-colors"
            >
              {isDark ? (
                <Sun className="w-4 h-4 text-[#ffa21d] hubnet-icon-swing" />
              ) : (
                <Moon className="w-4 h-4 text-[#3454d1] hubnet-icon-swing" />
              )}
            </button>

            {/* Notification Centre */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="group relative p-1.5 rounded-lg border border-[#dcdee4] dark:border-[#304667] bg-white dark:bg-[#182544] text-[#283c50] dark:text-[#e7eaf3] hover:bg-[#eef1ff] dark:hover:bg-[#202f50] transition-colors"
                aria-label="Open notifications"
              >
                <Bell className="w-4 h-4 text-[#3454d1] dark:text-[#7f9cff] hubnet-icon-swing" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#17c666] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white dark:bg-[#182544] border border-[#e2e8f0] dark:border-[#304667] rounded-xl shadow-[0_12px_32px_rgba(31,60,93,0.16)] z-50">
                  <div className="px-4 py-3 border-b border-[#e5e7eb] dark:border-[#263257] flex items-center justify-between">
                    <span className="text-sm font-bold text-[#283c50] dark:text-[#e7eaf3]">
                      Notifications
                    </span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-[#7587a7] hover:text-[#283c50] dark:hover:text-[#e7eaf3] p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="max-h-96 overflow-y-auto divide-y divide-[#eaebef] dark:divide-[#263257]">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#7587a7] dark:text-[#aebbd0]">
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
                                ? 'bg-white dark:bg-[#182544]'
                                : 'bg-[#ebeefa]/70 dark:bg-[#202f50]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {n.title}
                              </p>
                              {!isRead && userProfile && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void markNotificationRead(n.notificationId, userProfile.uid)
                                  }
                                  className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
                                >
                                  Mark read
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                              {n.message}
                            </p>
                            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1.5 font-mono">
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
              className={`no-print px-4 lg:px-6 py-2 border-b text-xs flex flex-wrap items-center justify-between gap-2 ${
                !entitlements.isOperational
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200'
                  : entitlements.effectiveStatus === 'grace_period'
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-950 dark:text-amber-200'
                    : 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-900 text-indigo-950 dark:text-indigo-200'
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

        <main className="flex-1 p-2.5 lg:p-3.5 max-w-[1640px] w-full mx-auto">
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
