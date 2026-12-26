const routePrefetchers: Record<string, () => Promise<unknown>> = {
  '/dashboard': () => import('../pages/DashboardPage'),
  '/pos': () => import('../pages/PosTerminalPage'),
  '/cash-register': () => import('../pages/CashRegisterPage'),
  '/products': () => import('../pages/ProductsPage'),
  '/categories': () => import('../pages/CategoriesPage'),
  '/inventory': () => import('../pages/InventoryPage'),
  '/locations': () => import('../pages/LocationsPage'),
  '/transfers': () => import('../pages/TransfersPage'),
  '/sales': () => import('../pages/SalesPage'),
  '/quotations': () => import('../pages/QuotationsPage'),
  '/vouchers': () => import('../pages/GiftCardsPromosPage'),
  '/refunds': () => import('../pages/RefundsPage'),
  '/purchases': () => import('../pages/PurchasesPage'),
  '/suppliers': () => import('../pages/SuppliersPage'),
  '/customers': () => import('../pages/CustomersPage'),
  '/expenses': () => import('../pages/ExpensesPage'),
  '/reports': () => import('../pages/ReportsPage'),
  '/branches': () => import('../pages/BranchesPage'),
  '/users': () => import('../pages/UsersPage'),
  '/roles': () => import('../pages/RolesPermissionsPage'),
  '/audit-logs': () => import('../pages/AuditLogsPage'),
  '/settings': () => import('../pages/SettingsPage'),
  '/crm': () => import('../pages/CrmPage'),
  '/manufacturing': () => import('../pages/ManufacturingPage'),
  '/accounting': () => import('../pages/AccountingPage'),
  '/hr-payroll': () => import('../pages/HrPayrollPage'),
  '/assets': () => import('../pages/AssetsPage'),
  '/storefront': () => import('../pages/StorefrontPage'),
  '/integrations': () => import('../pages/IntegrationsPage'),
  '/billing': () => import('../pages/BillingPage'),
  '/documentation': () => import('../pages/DocumentationPage'),
  '/platform-admin': () => import('../pages/PlatformAdminPage'),
  '/setup': () => import('../pages/OrganizationSetupPage'),
  '/table-map': () => import('../pages/RestaurantTablesPage'),
  '/catalog-extensions': () => import('../pages/CatalogExtensionsPage'),
  '/barcode-labels': () => import('../pages/BarcodeLabelsPage'),
  '/customer-payments': () => import('../pages/CustomerPaymentsPage'),
  '/alerts-center': () => import('../pages/AlertsCenterPage'),
  '/backup-center': () => import('../pages/BackupCenterPage'),
};

const prefetchedPaths = new Set<string>();

export function prefetchRouteModule(path: string): void {
  const normalized = path.split('?')[0];
  if (prefetchedPaths.has(normalized)) return;
  const loader = routePrefetchers[normalized];
  if (!loader) return;
  prefetchedPaths.add(normalized);
  void loader().catch(() => {
    prefetchedPaths.delete(normalized);
  });
}

const CORE_PREFETCH_PATHS = [
  '/pos',
  '/dashboard',
  '/sales',
  '/products',
  '/inventory',
  '/customers',
  '/cash-register',
  '/reports',
];

function isConstrainedConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g';
}

export function scheduleCoreRoutePrefetch(): () => void {
  if (typeof window === 'undefined' || isConstrainedConnection()) return () => {};
  let cancelled = false;
  const timers: number[] = [];
  const run = () => {
    if (cancelled) return;
    CORE_PREFETCH_PATHS.forEach((p, idx) => {
      timers.push(
        window.setTimeout(() => {
          if (!cancelled) prefetchRouteModule(p);
        }, idx * 320)
      );
    });
  };
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof win.requestIdleCallback === 'function') {
    const idleId = win.requestIdleCallback(run, { timeout: 1800 });
    return () => {
      cancelled = true;
      win.cancelIdleCallback?.(idleId);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }
  const timer = window.setTimeout(run, 1200);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
    timers.forEach((t) => window.clearTimeout(t));
  };
}
