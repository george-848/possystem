import type { ComponentType } from 'react';
import {
  ArrowLeftRight,
  Banknote,
  Barcode,
  BellRing,
  BookOpen,
  Boxes,
  Briefcase,
  ChartNoAxesCombined,
  CreditCard,
  Crown,
  DatabaseBackup,
  Factory,
  FileSpreadsheet,
  FileText,
  Gift,
  Globe,
  HardDrive,
  Landmark,
  Layers,
  LayoutDashboard,
  Package,
  ReceiptText,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  Table2,
  Tags,
  Truck,
  UserCheck,
  UserRound,
  Users,
  UtensilsCrossed,
  Wallet,
  Warehouse,
  Webhook,
} from 'lucide-react';

export type NavCategory =
  | 'Core'
  | 'Catalog & Stock'
  | 'Transactions'
  | 'CRM & Production'
  | 'Enterprise Suite'
  | 'Administration'
  | 'Platform Owner';

export type CategoryColorTone =
  | 'blue'
  | 'teal'
  | 'emerald'
  | 'amber'
  | 'indigo'
  | 'violet'
  | 'rose';

export interface CategoryColorTheme {
  tone: CategoryColorTone;
  /** Light/Dark semantic text color class for headers, breadcrumbs, and dropdown menus */
  textClass: string;
  /** Soft gradient + border + color class for primary PageHeader icon badges */
  headerBadgeClass: string;
  /** Subtle category-tinted icon color when nav row is inactive */
  sidebarIconClass: string;
  /** Sleek translucent dark-glass container behind inactive sidebar icon */
  sidebarChipClass: string;
  /** Luminous category medallion behind active sidebar icon */
  sidebarActiveChipClass: string;
  /** Sidebar section header label tint */
  sidebarSectionClass: string;
  /** Category-harmonized active navigation row surface */
  sidebarActiveBarClass: string;
}

export const CATEGORY_COLOR_MAP: Record<NavCategory, CategoryColorTheme> = {
  Core: {
    tone: 'blue',
    textClass: 'text-blue-600 dark:text-blue-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] border-[#1D4ED8]/60 text-white shadow-sm shadow-blue-600/20 dark:from-blue-600 dark:to-blue-800 dark:border-blue-500/40',
    sidebarIconClass: 'text-sky-300/90 group-hover:text-sky-200',
    sidebarChipClass:
      'bg-white/[0.06] border border-white/[0.09] group-hover:bg-white/[0.11] group-hover:border-white/[0.16]',
    sidebarActiveChipClass:
      'bg-gradient-to-br from-[#3B82F6] to-[#1D4ED8] border border-blue-300/45 text-white shadow-sm shadow-blue-950/60',
    sidebarSectionClass: 'text-sky-300/80',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#2563EB]/28 via-[#1D3B6E]/75 to-white/[0.04] border border-blue-400/35 shadow-[0_6px_18px_-6px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.14)]',
  },
  'Catalog & Stock': {
    tone: 'teal',
    textClass: 'text-teal-600 dark:text-teal-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#0D9488] to-[#0F766E] border-[#0F766E]/60 text-white shadow-sm shadow-teal-600/20 dark:from-teal-600 dark:to-teal-800 dark:border-teal-500/40',
    sidebarIconClass: 'text-teal-300/90 group-hover:text-teal-200',
    sidebarChipClass:
      'bg-white/[0.06] border border-white/[0.09] group-hover:bg-white/[0.11] group-hover:border-white/[0.16]',
    sidebarActiveChipClass:
      'bg-gradient-to-br from-[#14B8A6] to-[#0F766E] border border-teal-300/45 text-white shadow-sm shadow-teal-950/60',
    sidebarSectionClass: 'text-teal-300/80',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#0D9488]/28 via-[#163B4D]/75 to-white/[0.04] border border-teal-400/35 shadow-[0_6px_18px_-6px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.14)]',
  },
  Transactions: {
    tone: 'emerald',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#16A34A] to-[#15803D] border-[#15803D]/60 text-white shadow-sm shadow-emerald-600/20 dark:from-emerald-600 dark:to-emerald-800 dark:border-emerald-500/40',
    sidebarIconClass: 'text-emerald-300/90 group-hover:text-emerald-200',
    sidebarChipClass:
      'bg-white/[0.06] border border-white/[0.09] group-hover:bg-white/[0.11] group-hover:border-white/[0.16]',
    sidebarActiveChipClass:
      'bg-gradient-to-br from-[#22C55E] to-[#15803D] border border-emerald-300/45 text-white shadow-sm shadow-emerald-950/60',
    sidebarSectionClass: 'text-emerald-300/80',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#16A34A]/26 via-[#163B40]/75 to-white/[0.04] border border-emerald-400/35 shadow-[0_6px_18px_-6px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.14)]',
  },
  'CRM & Production': {
    tone: 'amber',
    textClass: 'text-amber-600 dark:text-amber-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#F59E0B] to-[#D97706] border-[#D97706]/60 text-white shadow-sm shadow-amber-500/20 dark:from-amber-500 dark:to-amber-700 dark:border-amber-400/40',
    sidebarIconClass: 'text-amber-300/90 group-hover:text-amber-200',
    sidebarChipClass:
      'bg-white/[0.06] border border-white/[0.09] group-hover:bg-white/[0.11] group-hover:border-white/[0.16]',
    sidebarActiveChipClass:
      'bg-gradient-to-br from-[#F59E0B] to-[#D97706] border border-amber-200/45 text-white shadow-sm shadow-amber-950/60',
    sidebarSectionClass: 'text-amber-300/80',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#D97706]/26 via-[#2E304A]/75 to-white/[0.04] border border-amber-400/35 shadow-[0_6px_18px_-6px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.14)]',
  },
  'Enterprise Suite': {
    tone: 'indigo',
    textClass: 'text-indigo-600 dark:text-indigo-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#4F46E5] to-[#4338CA] border-[#4338CA]/60 text-white shadow-sm shadow-indigo-600/20 dark:from-indigo-600 dark:to-indigo-800 dark:border-indigo-500/40',
    sidebarIconClass: 'text-indigo-300/90 group-hover:text-indigo-200',
    sidebarChipClass:
      'bg-white/[0.06] border border-white/[0.09] group-hover:bg-white/[0.11] group-hover:border-white/[0.16]',
    sidebarActiveChipClass:
      'bg-gradient-to-br from-[#6366F1] to-[#4338CA] border border-indigo-300/45 text-white shadow-sm shadow-indigo-950/60',
    sidebarSectionClass: 'text-indigo-300/80',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#4F46E5]/28 via-[#242F5C]/75 to-white/[0.04] border border-indigo-400/35 shadow-[0_6px_18px_-6px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.14)]',
  },
  Administration: {
    tone: 'violet',
    textClass: 'text-violet-600 dark:text-violet-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] border-[#6D28D9]/60 text-white shadow-sm shadow-violet-600/20 dark:from-violet-600 dark:to-violet-800 dark:border-violet-500/40',
    sidebarIconClass: 'text-violet-300/90 group-hover:text-violet-200',
    sidebarChipClass:
      'bg-white/[0.06] border border-white/[0.09] group-hover:bg-white/[0.11] group-hover:border-white/[0.16]',
    sidebarActiveChipClass:
      'bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] border border-violet-300/45 text-white shadow-sm shadow-violet-950/60',
    sidebarSectionClass: 'text-violet-300/80',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#7C3AED]/28 via-[#292A56]/75 to-white/[0.04] border border-violet-400/35 shadow-[0_6px_18px_-6px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.14)]',
  },
  'Platform Owner': {
    tone: 'rose',
    textClass: 'text-rose-600 dark:text-rose-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#DC2626] to-[#BE123C] border-[#BE123C]/60 text-white shadow-sm shadow-rose-600/20 dark:from-rose-600 dark:to-rose-800 dark:border-rose-500/40',
    sidebarIconClass: 'text-rose-300/90 group-hover:text-rose-200',
    sidebarChipClass:
      'bg-white/[0.06] border border-white/[0.09] group-hover:bg-white/[0.11] group-hover:border-white/[0.16]',
    sidebarActiveChipClass:
      'bg-gradient-to-br from-[#EF4444] to-[#BE123C] border border-rose-300/45 text-white shadow-sm shadow-rose-950/60',
    sidebarSectionClass: 'text-rose-300/80',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#DC2626]/28 via-[#36243E]/75 to-white/[0.04] border border-rose-400/35 shadow-[0_6px_18px_-6px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.14)]',
  },
};

export interface RouteNavConfig {
  to: string;
  label: string;
  tabLabel?: string;
  icon: ComponentType<{ className?: string }>;
  permission: string;
  anyPermissions?: string[];
  section: NavCategory;
  isPlatform?: boolean;
  /** Keep route metadata/search/breadcrumbs active while hiding from the main sidebar when parent is accessible. */
  hiddenInSidebar?: boolean;
  /** Parent sidebar route that hosts this sub-page as an in-page navigation tab. */
  parentTo?: string;
}

export const STANDARD_NAV_ITEMS: RouteNavConfig[] = [
  // Core (daily workspace + live reporting)
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.view', section: 'Core' },
  { to: '/pos', label: 'POS Terminal', icon: ShoppingCart, permission: 'sales.create', section: 'Core' },
  { to: '/cash-register', label: 'Cash Register', icon: Wallet, permission: 'cashSessions.view', section: 'Core' },
  { to: '/reports', label: 'Reports & Analytics', icon: ChartNoAxesCombined, permission: 'reports.view', section: 'Core' },
  { to: '/kds', label: 'Kitchen & Bar Display', icon: UtensilsCrossed, permission: 'sales.view', section: 'Core' },
  { to: '/table-map', label: 'Table Map & Tips', icon: Table2, permission: 'sales.view', section: 'Core' },

  // Catalog & Stock (sub-pages accessed via tabs inside Products & Catalog)
  { to: '/products', label: 'Products & Catalog', tabLabel: 'Catalog', icon: Package, permission: 'products.view', section: 'Catalog & Stock' },
  { to: '/categories', label: 'Categories', tabLabel: 'Categories', icon: Tags, permission: 'products.view', section: 'Catalog & Stock', hiddenInSidebar: true, parentTo: '/products' },
  { to: '/catalog-extensions', label: 'Variants & IMEI', tabLabel: 'Variants & IMEI', icon: Layers, permission: 'products.view', section: 'Catalog & Stock', hiddenInSidebar: true, parentTo: '/products' },
  { to: '/barcode-labels', label: 'Barcode Labels', tabLabel: 'Barcode Labels', icon: Barcode, permission: 'products.view', section: 'Catalog & Stock', hiddenInSidebar: true, parentTo: '/products' },
  { to: '/inventory', label: 'Branch Inventory', icon: Boxes, permission: 'inventory.view', section: 'Catalog & Stock' },
  { to: '/locations', label: 'Warehouses & Locations', icon: Warehouse, permission: 'locations.view', section: 'Catalog & Stock' },
  {
    to: '/transfers',
    label: 'Stock Transfers',
    icon: ArrowLeftRight,
    permission: 'inventory.transfer',
    anyPermissions: ['inventory.transfer', 'inventory.transfer.intra'],
    section: 'Catalog & Stock',
  },

  // Transactions (sales sub-pages accessed via tabs inside Sales & Receipts)
  { to: '/sales', label: 'Sales & Receipts', tabLabel: 'Sales & Receipts', icon: ReceiptText, permission: 'sales.view', section: 'Transactions' },
  { to: '/customer-payments', label: 'Customer Payments', tabLabel: 'Payments', icon: CreditCard, permission: 'sales.view', section: 'Transactions', hiddenInSidebar: true, parentTo: '/sales' },
  { to: '/quotations', label: 'Quotations', tabLabel: 'Quotations', icon: FileText, permission: 'sales.create', section: 'Transactions', hiddenInSidebar: true, parentTo: '/sales' },
  { to: '/refunds', label: 'Returns & Refunds', tabLabel: 'Refunds', icon: RotateCcw, permission: 'sales.view', section: 'Transactions', hiddenInSidebar: true, parentTo: '/sales' },
  { to: '/vouchers', label: 'Gift Cards & Promos', tabLabel: 'Gift Cards & Promos', icon: Gift, permission: 'sales.view', section: 'Transactions', hiddenInSidebar: true, parentTo: '/sales' },
  { to: '/customers', label: 'Customers', icon: Users, permission: 'customers.view', section: 'Transactions' },
  { to: '/purchases', label: 'Purchases', icon: ShoppingBag, permission: 'purchases.view', section: 'Transactions' },
  { to: '/suppliers', label: 'Suppliers', icon: Truck, permission: 'suppliers.view', section: 'Transactions' },
  { to: '/expenses', label: 'Expenses', icon: Banknote, permission: 'expenses.view', section: 'Transactions' },

  // Enterprise Suite (includes CRM & Manufacturing to avoid fragmented mini-sections)
  { to: '/crm', label: 'CRM & Pipeline', icon: Briefcase, permission: 'crm.view', section: 'Enterprise Suite' },
  { to: '/manufacturing', label: 'Manufacturing (BOM)', icon: Factory, permission: 'manufacturing.view', section: 'Enterprise Suite' },
  { to: '/accounting', label: 'Accounting', icon: Landmark, permission: 'accounting.view', section: 'Enterprise Suite' },
  { to: '/hr-payroll', label: 'Employees & Payroll', icon: UserRound, permission: 'hr.view', section: 'Enterprise Suite' },
  { to: '/assets', label: 'Fixed Assets', icon: HardDrive, permission: 'assets.view', section: 'Enterprise Suite' },
  { to: '/storefront', label: 'Online Storefront', icon: Globe, permission: 'storefront.view', section: 'Enterprise Suite' },
  { to: '/integrations', label: 'Webhooks & ERP', icon: Webhook, permission: 'integrations.view', section: 'Enterprise Suite' },

  // Administration (Roles inside Staff & Access; utilities inside System Settings)
  { to: '/branches', label: 'Branches', icon: Store, permission: 'branches.view', section: 'Administration' },
  { to: '/users', label: 'Staff & Access', tabLabel: 'Staff', icon: UserCheck, permission: 'users.view', section: 'Administration' },
  { to: '/roles', label: 'Roles & Permissions', tabLabel: 'Roles & Permissions', icon: ShieldCheck, permission: 'roles.view', section: 'Administration', hiddenInSidebar: true, parentTo: '/users' },
  { to: '/settings', label: 'System Settings', tabLabel: 'Settings', icon: Settings, permission: 'settings.view', section: 'Administration' },
  { to: '/billing', label: 'Plan & Billing', tabLabel: 'Plan & Billing', icon: Crown, permission: 'settings.view', section: 'Administration', hiddenInSidebar: true, parentTo: '/settings' },
  { to: '/alerts-center', label: 'Alerts & Digests', tabLabel: 'Alerts', icon: BellRing, permission: 'reports.view', section: 'Administration', hiddenInSidebar: true, parentTo: '/settings' },
  { to: '/audit-logs', label: 'Audit Logs', tabLabel: 'Audit Logs', icon: FileSpreadsheet, permission: 'auditLogs.view', section: 'Administration', hiddenInSidebar: true, parentTo: '/settings' },
  { to: '/backup-center', label: 'Backup & Export', tabLabel: 'Backup & Export', icon: DatabaseBackup, permission: 'settings.view', section: 'Administration', hiddenInSidebar: true, parentTo: '/settings' },
  { to: '/documentation', label: 'User Guide & Docs', tabLabel: 'User Guide', icon: BookOpen, permission: 'dashboard.view', section: 'Administration', hiddenInSidebar: true, parentTo: '/settings' },
];

export const PLATFORM_ADMIN_NAV_ITEM: RouteNavConfig = {
  to: '/platform-admin',
  label: 'Platform Super Admin',
  icon: ShieldAlert,
  permission: 'dashboard.view',
  section: 'Platform Owner',
  isPlatform: true,
};

export const ALL_ROUTE_ITEMS: RouteNavConfig[] = [...STANDARD_NAV_ITEMS, PLATFORM_ADMIN_NAV_ITEM];

export interface ResolvedRouteIconMeta {
  route: RouteNavConfig;
  theme: CategoryColorTheme;
}

export function matchRoutePath(pathname: string, to: string): boolean {
  return pathname === to || pathname.startsWith(`${to}/`);
}

export function getRouteIconMeta(pathname: string): ResolvedRouteIconMeta {
  const matched =
    ALL_ROUTE_ITEMS.find((item) => matchRoutePath(pathname, item.to)) || STANDARD_NAV_ITEMS[0];
  return {
    route: matched,
    theme: CATEGORY_COLOR_MAP[matched.section],
  };
}

export function getEffectiveSidebarRoute(pathname: string): string {
  const matched = ALL_ROUTE_ITEMS.find((item) => matchRoutePath(pathname, item.to));
  return matched?.parentTo || matched?.to || pathname;
}

export function getTabGroupForPath(
  pathname: string
): { parent: RouteNavConfig; tabs: RouteNavConfig[] } | null {
  const matched = STANDARD_NAV_ITEMS.find((item) => matchRoutePath(pathname, item.to));
  if (!matched) return null;
  const parentPath = matched.parentTo || matched.to;
  const parent = STANDARD_NAV_ITEMS.find((item) => item.to === parentPath);
  if (!parent) return null;
  const children = STANDARD_NAV_ITEMS.filter((item) => item.parentTo === parentPath);
  if (children.length === 0) return null;
  return { parent, tabs: [parent, ...children] };
}
