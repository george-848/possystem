import type { ComponentType } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Boxes,
  Briefcase,
  ChartNoAxesCombined,
  CreditCard,
  Crown,
  Factory,
  FileSpreadsheet,
  FileText,
  Gift,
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
  /** Crisp icon color class inside sidebar jewel-toned medallions */
  sidebarIconClass: string;
  /** Jewel-toned gradient medallion surface behind sidebar icon */
  sidebarChipClass: string;
  /** Sidebar section header label tint */
  sidebarSectionClass: string;
  /** Category dot accent class next to sidebar section header */
  sidebarSectionDotClass: string;
  /** Category-harmonized active navigation row surface */
  sidebarActiveBarClass: string;
}

export const CATEGORY_COLOR_MAP: Record<NavCategory, CategoryColorTheme> = {
  Core: {
    tone: 'blue',
    textClass: 'text-blue-600 dark:text-blue-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] border-[#1D4ED8]/60 text-white shadow-sm shadow-blue-600/25 dark:from-blue-600 dark:to-blue-800 dark:border-blue-500/40',
    sidebarIconClass: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]',
    sidebarChipClass:
      'bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] border border-blue-300/35 shadow-sm shadow-blue-950/60 group-hover:brightness-110',
    sidebarSectionClass: 'text-sky-300/95',
    sidebarSectionDotClass: 'bg-blue-400 shadow-[0_0_8px_rgba(96,165,250,0.8)]',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#2563EB]/40 via-[#1E3A5F]/85 to-[#162A47]/90 border border-blue-400/45 shadow-[0_6px_16px_-4px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.16)]',
  },
  'Catalog & Stock': {
    tone: 'teal',
    textClass: 'text-teal-600 dark:text-teal-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#0D9488] to-[#0F766E] border-[#0F766E]/60 text-white shadow-sm shadow-teal-600/25 dark:from-teal-600 dark:to-teal-800 dark:border-teal-500/40',
    sidebarIconClass: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]',
    sidebarChipClass:
      'bg-gradient-to-br from-[#0D9488] to-[#0F766E] border border-teal-300/35 shadow-sm shadow-teal-950/60 group-hover:brightness-110',
    sidebarSectionClass: 'text-teal-300/95',
    sidebarSectionDotClass: 'bg-teal-400 shadow-[0_0_8px_rgba(45,212,191,0.8)]',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#0D9488]/40 via-[#16384B]/85 to-[#13293F]/90 border border-teal-400/45 shadow-[0_6px_16px_-4px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.16)]',
  },
  Transactions: {
    tone: 'emerald',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#16A34A] to-[#15803D] border-[#15803D]/60 text-white shadow-sm shadow-emerald-600/25 dark:from-emerald-600 dark:to-emerald-800 dark:border-emerald-500/40',
    sidebarIconClass: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]',
    sidebarChipClass:
      'bg-gradient-to-br from-[#16A34A] to-[#15803D] border border-emerald-300/35 shadow-sm shadow-emerald-950/60 group-hover:brightness-110',
    sidebarSectionClass: 'text-emerald-300/95',
    sidebarSectionDotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#16A34A]/35 via-[#17393E]/85 to-[#13293D]/90 border border-emerald-400/45 shadow-[0_6px_16px_-4px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.16)]',
  },
  'CRM & Production': {
    tone: 'amber',
    textClass: 'text-amber-600 dark:text-amber-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#F59E0B] to-[#D97706] border-[#D97706]/60 text-white shadow-sm shadow-amber-500/25 dark:from-amber-500 dark:to-amber-700 dark:border-amber-400/40',
    sidebarIconClass: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]',
    sidebarChipClass:
      'bg-gradient-to-br from-[#F59E0B] to-[#D97706] border border-amber-200/40 shadow-sm shadow-amber-950/60 group-hover:brightness-110',
    sidebarSectionClass: 'text-amber-300/95',
    sidebarSectionDotClass: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#D97706]/35 via-[#2C2F46]/85 to-[#152840]/90 border border-amber-400/45 shadow-[0_6px_16px_-4px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.16)]',
  },
  'Enterprise Suite': {
    tone: 'indigo',
    textClass: 'text-indigo-600 dark:text-indigo-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#4F46E5] to-[#4338CA] border-[#4338CA]/60 text-white shadow-sm shadow-indigo-600/25 dark:from-indigo-600 dark:to-indigo-800 dark:border-indigo-500/40',
    sidebarIconClass: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]',
    sidebarChipClass:
      'bg-gradient-to-br from-[#4F46E5] to-[#4338CA] border border-indigo-300/35 shadow-sm shadow-indigo-950/60 group-hover:brightness-110',
    sidebarSectionClass: 'text-indigo-300/95',
    sidebarSectionDotClass: 'bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.8)]',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#4F46E5]/40 via-[#232F5B]/85 to-[#162745]/90 border border-indigo-400/45 shadow-[0_6px_16px_-4px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.16)]',
  },
  Administration: {
    tone: 'violet',
    textClass: 'text-violet-600 dark:text-violet-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] border-[#6D28D9]/60 text-white shadow-sm shadow-violet-600/25 dark:from-violet-600 dark:to-violet-800 dark:border-violet-500/40',
    sidebarIconClass: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]',
    sidebarChipClass:
      'bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] border border-violet-300/35 shadow-sm shadow-violet-950/60 group-hover:brightness-110',
    sidebarSectionClass: 'text-violet-300/95',
    sidebarSectionDotClass: 'bg-violet-400 shadow-[0_0_8px_rgba(167,139,250,0.8)]',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#7C3AED]/38 via-[#292A56]/85 to-[#162643]/90 border border-violet-400/45 shadow-[0_6px_16px_-4px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.16)]',
  },
  'Platform Owner': {
    tone: 'rose',
    textClass: 'text-rose-600 dark:text-rose-400',
    headerBadgeClass:
      'bg-gradient-to-br from-[#DC2626] to-[#BE123C] border-[#BE123C]/60 text-white shadow-sm shadow-rose-600/25 dark:from-rose-600 dark:to-rose-800 dark:border-rose-500/40',
    sidebarIconClass: 'text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]',
    sidebarChipClass:
      'bg-gradient-to-br from-[#DC2626] to-[#BE123C] border border-rose-300/35 shadow-sm shadow-rose-950/60 group-hover:brightness-110',
    sidebarSectionClass: 'text-rose-300/95',
    sidebarSectionDotClass: 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]',
    sidebarActiveBarClass:
      'bg-gradient-to-r from-[#DC2626]/38 via-[#36243E]/85 to-[#172642]/90 border border-rose-400/45 shadow-[0_6px_16px_-4px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.16)]',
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
  { to: '/quotations', label: 'Quotations', icon: FileText, permission: 'sales.create', section: 'Transactions' },
  { to: '/vouchers', label: 'Gift Cards & Promos', icon: Gift, permission: 'sales.view', section: 'Transactions' },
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
  { to: '/documentation', label: 'User Guide & Docs', icon: BookOpen, permission: 'dashboard.view', section: 'Administration' },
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
