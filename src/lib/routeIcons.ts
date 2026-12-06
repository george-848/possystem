import type { ComponentType } from 'react';
import {
  ArrowLeftRight,
  Boxes,
  Briefcase,
  ChartNoAxesCombined,
  CreditCard,
  Crown,
  Factory,
  FileSpreadsheet,
  Globe,
  HardDrive,
  Landmark,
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
  Tags,
  Truck,
  UserCheck,
  UserRound,
  Users,
  Wallet,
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
  /** Vibrant icon color class on dark navy sidebar */
  sidebarIconClass: string;
  /** Category-tinted chip surface behind sidebar icon */
  sidebarChipClass: string;
  /** Sidebar section header label tint */
  sidebarSectionClass: string;
}

export const CATEGORY_COLOR_MAP: Record<NavCategory, CategoryColorTheme> = {
  Core: {
    tone: 'blue',
    textClass: 'text-blue-600 dark:text-blue-400',
    headerBadgeClass:
      'bg-gradient-to-br from-blue-50 to-blue-100 border-blue-200 text-blue-600 dark:from-blue-950/80 dark:to-blue-900/50 dark:border-blue-700/60 dark:text-blue-400',
    sidebarIconClass: 'text-blue-400',
    sidebarChipClass: 'bg-blue-500/15 group-hover:bg-blue-500/25 border border-blue-400/15',
    sidebarSectionClass: 'text-blue-300/80',
  },
  'Catalog & Stock': {
    tone: 'teal',
    textClass: 'text-teal-600 dark:text-teal-400',
    headerBadgeClass:
      'bg-gradient-to-br from-teal-50 to-teal-100 border-teal-200 text-teal-600 dark:from-teal-950/80 dark:to-teal-900/50 dark:border-teal-700/60 dark:text-teal-400',
    sidebarIconClass: 'text-teal-400',
    sidebarChipClass: 'bg-teal-500/15 group-hover:bg-teal-500/25 border border-teal-400/15',
    sidebarSectionClass: 'text-teal-300/80',
  },
  Transactions: {
    tone: 'emerald',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    headerBadgeClass:
      'bg-gradient-to-br from-emerald-50 to-emerald-100 border-emerald-200 text-emerald-600 dark:from-emerald-950/80 dark:to-emerald-900/50 dark:border-emerald-700/60 dark:text-emerald-400',
    sidebarIconClass: 'text-emerald-400',
    sidebarChipClass:
      'bg-emerald-500/15 group-hover:bg-emerald-500/25 border border-emerald-400/15',
    sidebarSectionClass: 'text-emerald-300/80',
  },
  'CRM & Production': {
    tone: 'amber',
    textClass: 'text-amber-600 dark:text-amber-400',
    headerBadgeClass:
      'bg-gradient-to-br from-amber-50 to-amber-100 border-amber-200 text-amber-600 dark:from-amber-950/80 dark:to-amber-900/50 dark:border-amber-700/60 dark:text-amber-400',
    sidebarIconClass: 'text-amber-400',
    sidebarChipClass: 'bg-amber-500/15 group-hover:bg-amber-500/25 border border-amber-400/15',
    sidebarSectionClass: 'text-amber-300/80',
  },
  'Enterprise Suite': {
    tone: 'indigo',
    textClass: 'text-indigo-600 dark:text-indigo-400',
    headerBadgeClass:
      'bg-gradient-to-br from-indigo-50 to-indigo-100 border-indigo-200 text-indigo-600 dark:from-indigo-950/80 dark:to-indigo-900/50 dark:border-indigo-700/60 dark:text-indigo-400',
    sidebarIconClass: 'text-indigo-400',
    sidebarChipClass: 'bg-indigo-500/15 group-hover:bg-indigo-500/25 border border-indigo-400/15',
    sidebarSectionClass: 'text-indigo-300/80',
  },
  Administration: {
    tone: 'violet',
    textClass: 'text-violet-600 dark:text-violet-400',
    headerBadgeClass:
      'bg-gradient-to-br from-violet-50 to-violet-100 border-violet-200 text-violet-600 dark:from-violet-950/80 dark:to-violet-900/50 dark:border-violet-700/60 dark:text-violet-400',
    sidebarIconClass: 'text-violet-400',
    sidebarChipClass: 'bg-violet-500/15 group-hover:bg-violet-500/25 border border-violet-400/15',
    sidebarSectionClass: 'text-violet-300/80',
  },
  'Platform Owner': {
    tone: 'rose',
    textClass: 'text-rose-600 dark:text-rose-400',
    headerBadgeClass:
      'bg-gradient-to-br from-rose-50 to-rose-100 border-rose-200 text-rose-600 dark:from-rose-950/80 dark:to-rose-900/50 dark:border-rose-700/60 dark:text-rose-400',
    sidebarIconClass: 'text-rose-400',
    sidebarChipClass: 'bg-rose-500/15 group-hover:bg-rose-500/25 border border-rose-400/15',
    sidebarSectionClass: 'text-rose-300/80',
  },
};

export interface RouteNavConfig {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  permission: string;
  section: NavCategory;
  isPlatform?: boolean;
}

export const STANDARD_NAV_ITEMS: RouteNavConfig[] = [
  // Core
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.view', section: 'Core' },
  { to: '/pos', label: 'POS Terminal', icon: ShoppingCart, permission: 'sales.create', section: 'Core' },
  { to: '/cash-register', label: 'Cash Register', icon: Wallet, permission: 'cashSessions.view', section: 'Core' },

  // Catalog & Stock
  { to: '/products', label: 'Products & Catalog', icon: Package, permission: 'products.view', section: 'Catalog & Stock' },
  { to: '/categories', label: 'Categories', icon: Tags, permission: 'products.view', section: 'Catalog & Stock' },
  { to: '/inventory', label: 'Branch Inventory', icon: Boxes, permission: 'inventory.view', section: 'Catalog & Stock' },
  { to: '/transfers', label: 'Stock Transfers', icon: ArrowLeftRight, permission: 'inventory.transfer', section: 'Catalog & Stock' },

  // Transactions
  { to: '/sales', label: 'Sales & Receipts', icon: ReceiptText, permission: 'sales.view', section: 'Transactions' },
  { to: '/refunds', label: 'Returns & Refunds', icon: RotateCcw, permission: 'sales.view', section: 'Transactions' },
  { to: '/purchases', label: 'Purchases', icon: ShoppingBag, permission: 'purchases.view', section: 'Transactions' },
  { to: '/suppliers', label: 'Suppliers', icon: Truck, permission: 'suppliers.view', section: 'Transactions' },
  { to: '/customers', label: 'Customers', icon: Users, permission: 'customers.view', section: 'Transactions' },
  { to: '/expenses', label: 'Expenses', icon: CreditCard, permission: 'expenses.view', section: 'Transactions' },

  // CRM & Production
  { to: '/crm', label: 'CRM & Pipeline', icon: Briefcase, permission: 'crm.view', section: 'CRM & Production' },
  { to: '/manufacturing', label: 'Manufacturing (BOM)', icon: Factory, permission: 'manufacturing.view', section: 'CRM & Production' },

  // Enterprise Suite
  { to: '/accounting', label: 'Accounting', icon: Landmark, permission: 'accounting.view', section: 'Enterprise Suite' },
  { to: '/hr-payroll', label: 'Employees & Payroll', icon: UserRound, permission: 'hr.view', section: 'Enterprise Suite' },
  { to: '/assets', label: 'Fixed Assets', icon: HardDrive, permission: 'assets.view', section: 'Enterprise Suite' },
  { to: '/storefront', label: 'Online Storefront', icon: Globe, permission: 'storefront.view', section: 'Enterprise Suite' },
  { to: '/integrations', label: 'Webhooks & ERP', icon: Webhook, permission: 'integrations.view', section: 'Enterprise Suite' },

  // Administration
  { to: '/reports', label: 'Reports & Analytics', icon: ChartNoAxesCombined, permission: 'reports.view', section: 'Administration' },
  { to: '/branches', label: 'Branches', icon: Store, permission: 'branches.view', section: 'Administration' },
  { to: '/users', label: 'Staff & Access', icon: UserCheck, permission: 'users.view', section: 'Administration' },
  { to: '/roles', label: 'Roles & Permissions', icon: ShieldCheck, permission: 'roles.view', section: 'Administration' },
  { to: '/audit-logs', label: 'Audit Logs', icon: FileSpreadsheet, permission: 'auditLogs.view', section: 'Administration' },
  { to: '/settings', label: 'System Settings', icon: Settings, permission: 'settings.view', section: 'Administration' },
  { to: '/billing', label: 'Plan & Billing', icon: Crown, permission: 'settings.view', section: 'Administration' },
];

export const PLATFORM_ADMIN_NAV_ITEM: RouteNavConfig = {
  to: '/platform-admin',
  label: 'Platform Super Admin',
  icon: ShieldAlert,
  permission: 'dashboard.view',
  section: 'Platform Owner',
  isPlatform: true,
};

const ALL_ROUTE_ITEMS: RouteNavConfig[] = [...STANDARD_NAV_ITEMS, PLATFORM_ADMIN_NAV_ITEM];

export interface ResolvedRouteIconMeta {
  route: RouteNavConfig;
  theme: CategoryColorTheme;
}

export function getRouteIconMeta(pathname: string): ResolvedRouteIconMeta {
  const matched =
    ALL_ROUTE_ITEMS.find((item) => pathname.startsWith(item.to)) || STANDARD_NAV_ITEMS[0];
  return {
    route: matched,
    theme: CATEGORY_COLOR_MAP[matched.section],
  };
}
