import React, { Suspense, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { WorkspacePrepScreen } from './components/AuthWorkspaceBackdrop';
import { FeatureGate } from './components/FeatureGate';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { DataProvider } from './contexts/DataContext';
import { EntitlementProvider, useEntitlements } from './contexts/EntitlementContext';
import { getActiveCustomHostname } from './lib/customDomains';
import { lazyWithRetry } from './lib/lazyWithRetry';
import { scheduleCoreRoutePrefetch } from './lib/routePrefetch';
import { verifyCustomHostAccess } from './services/domainClient';

import { LoginPage } from './pages/LoginPage';
const AppLayout = lazyWithRetry(() =>
  import('./components/AppLayout').then((m) => ({ default: m.AppLayout }))
);
const DashboardPage = lazyWithRetry(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const PosTerminalPage = lazyWithRetry(() =>
  import('./pages/PosTerminalPage').then((m) => ({ default: m.PosTerminalPage }))
);
const ForgotPasswordPage = lazyWithRetry(() =>
  import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))
);
const OrganizationSetupPage = lazyWithRetry(() =>
  import('./pages/OrganizationSetupPage').then((m) => ({ default: m.OrganizationSetupPage }))
);
const CashRegisterPage = lazyWithRetry(() =>
  import('./pages/CashRegisterPage').then((m) => ({ default: m.CashRegisterPage }))
);
const ProductsPage = lazyWithRetry(() =>
  import('./pages/ProductsPage').then((m) => ({ default: m.ProductsPage }))
);
const CategoriesPage = lazyWithRetry(() => import('./pages/CategoriesPage'));
const InventoryPage = lazyWithRetry(() =>
  import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage }))
);
const LocationsPage = lazyWithRetry(() => import('./pages/LocationsPage'));
const SalesPage = lazyWithRetry(() =>
  import('./pages/SalesPage').then((m) => ({ default: m.SalesPage }))
);
const RefundsPage = lazyWithRetry(() =>
  import('./pages/RefundsPage').then((m) => ({ default: m.RefundsPage }))
);
const PurchasesPage = lazyWithRetry(() => import('./pages/PurchasesPage'));
const SuppliersPage = lazyWithRetry(() => import('./pages/SuppliersPage'));
const CustomersPage = lazyWithRetry(() => import('./pages/CustomersPage'));
const TransfersPage = lazyWithRetry(() => import('./pages/TransfersPage'));
const ExpensesPage = lazyWithRetry(() => import('./pages/ExpensesPage'));
const ReportsPage = lazyWithRetry(() => import('./pages/ReportsPage'));
const BranchesPage = lazyWithRetry(() => import('./pages/BranchesPage'));
const UsersPage = lazyWithRetry(() => import('./pages/UsersPage'));
const RolesPermissionsPage = lazyWithRetry(() => import('./pages/RolesPermissionsPage'));
const AuditLogsPage = lazyWithRetry(() => import('./pages/AuditLogsPage'));
const SettingsPage = lazyWithRetry(() => import('./pages/SettingsPage'));
const BillingPage = lazyWithRetry(() => import('./pages/BillingPage'));
const PlatformAdminPage = lazyWithRetry(() => import('./pages/PlatformAdminPage'));
const AccountingPage = lazyWithRetry(() => import('./pages/AccountingPage'));
const HrPayrollPage = lazyWithRetry(() => import('./pages/HrPayrollPage'));
const AssetsPage = lazyWithRetry(() => import('./pages/AssetsPage'));
const StorefrontPage = lazyWithRetry(() => import('./pages/StorefrontPage'));
const CrmPage = lazyWithRetry(() => import('./pages/CrmPage'));
const ManufacturingPage = lazyWithRetry(() => import('./pages/ManufacturingPage'));
const IntegrationsPage = lazyWithRetry(() => import('./pages/IntegrationsPage'));
const DocumentationPage = lazyWithRetry(() =>
  import('./pages/DocumentationPage').then((m) => ({ default: m.DocumentationPage }))
);
const QuotationsPage = lazyWithRetry(() => import('./pages/QuotationsPage'));
const GiftCardsPromosPage = lazyWithRetry(() => import('./pages/GiftCardsPromosPage'));
const CustomerDisplayPage = lazyWithRetry(() => import('./pages/CustomerDisplayPage'));
const KitchenDisplayPage = lazyWithRetry(() => import('./pages/KitchenDisplayPage'));
const CatalogExtensionsPage = lazyWithRetry(() => import('./pages/CatalogExtensionsPage'));
const CustomerPaymentsPage = lazyWithRetry(() => import('./pages/CustomerPaymentsPage'));
const BarcodeLabelsPage = lazyWithRetry(() => import('./pages/BarcodeLabelsPage'));
const AlertsCenterPage = lazyWithRetry(() => import('./pages/AlertsCenterPage'));
const BackupCenterPage = lazyWithRetry(() => import('./pages/BackupCenterPage'));
const RestaurantTablesPage = lazyWithRetry(() => import('./pages/RestaurantTablesPage'));

function PlatformAdminRoute({ children }: { children: React.ReactNode }) {
  const { isPlatformAdmin } = useEntitlements();
  if (!isPlatformAdmin) {
    return (
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 max-w-lg mx-auto mt-10 text-center">
        <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto mb-3" />
        <h2 className="text-base font-bold text-[#0F172A] dark:text-white">Platform Admin Access Required</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Only authorized platform administrators may access the SaaS control plane.
        </p>
      </div>
    );
  }
  return <>{children}</>;
}

function BusinessCreatorRoute({ children }: { children: React.ReactNode }) {
  const { isSuperAdmin } = useAuth();
  const { isPlatformAdmin, memberships } = useEntitlements();
  const isOwner =
    isSuperAdmin ||
    isPlatformAdmin ||
    memberships.some((m) => m.isOwner && m.status === 'active');

  if (!isOwner) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 max-w-lg w-full text-center">
          <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto mb-3" />
          <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
            Business Owner Access Required
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
            Only Business Owners (Super Admins) or Platform Administrators can create a new business.
          </p>
          <Link
            to="/dashboard"
            className="inline-flex items-center justify-center mt-5 px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors shadow-xs"
          >
            Return to Dashboard
          </Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

function PermissionRoute({
  permission,
  anyPermissions,
  children,
}: {
  permission: string;
  anyPermissions?: string[];
  children: React.ReactNode;
}) {
  const { hasPermission } = useAuth();
  const allowed = anyPermissions?.length
    ? anyPermissions.some((perm) => hasPermission(perm))
    : hasPermission(permission);
  if (!allowed) {
    return (
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-8 max-w-lg mx-auto mt-10 text-center">
        <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto mb-3" />
        <h2 className="text-base font-bold text-[#0F172A] dark:text-white">Access Restricted</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Your role or permission overrides do not grant access to this module (
          <code className="font-mono text-xs">{anyPermissions?.join(' / ') || permission}</code>).
        </p>
      </div>
    );
  }
  return <>{children}</>;
}

function HostAccessGate({ children }: { children: React.ReactNode }) {
  const { userProfile, logout } = useAuth();
  const customHost = getActiveCustomHostname();
  const orgId = userProfile?.organizationId || '';
  const [state, setState] = useState<{
    checkedKey: string;
    allowed: boolean;
    reason?: string;
  }>(() => ({
    checkedKey: customHost ? '' : 'default',
    allowed: true,
  }));

  useEffect(() => {
    if (!customHost || !orgId) return;
    const key = `${customHost}::${orgId}`;
    let active = true;
    void verifyCustomHostAccess(orgId).then((res) => {
      if (!active) return;
      setState({
        checkedKey: key,
        allowed: res.allowed,
        reason: res.reason,
      });
    });
    return () => {
      active = false;
    };
  }, [customHost, orgId]);

  if (!customHost) return <>{children}</>;

  const currentKey = `${customHost}::${orgId}`;
  if (state.checkedKey !== currentKey) {
    return (
      <WorkspacePrepScreen
        title="Verifying workspace domain"
        subtitle="Confirming your account belongs to this domain..."
      />
    );
  }

  if (!state.allowed) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#0B1320]">
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl shadow-xl p-8 max-w-md w-full text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto" />
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
              Wrong Workspace Domain
            </h2>
            <p className="text-xs text-[#64748B] dark:text-slate-300 leading-relaxed">
              {state.reason ||
                'Your signed-in account does not belong to the business assigned to this custom domain.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

function RedirectToLoginWithSearch() {
  const location = useLocation();
  return <Navigate to={{ pathname: '/login', search: location.search }} replace />;
}

function DelayedRouteFallback() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 180);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;
  return (
    <div className="flex items-center justify-center min-h-[260px]">
      <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-xl bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 shadow-xs text-xs font-medium text-[#64748B] dark:text-slate-300">
        <span className="w-3.5 h-3.5 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
        <span>Opening view...</span>
      </div>
    </div>
  );
}

function AppRoutes() {
  const {
    authReady,
    loadingProfile,
    loadingRole,
    firebaseUser,
    userProfile,
    userRole,
    pendingInvitation,
    isBootstrapEmail,
    googleOtpChecking,
    googleOtpRequired,
  } = useAuth();
  const { deploymentMode } = useEntitlements();

  const shouldPrefetchCoreRoutes = Boolean(
    authReady &&
      firebaseUser &&
      !googleOtpRequired &&
      (!userProfile || userProfile.accountStatus === 'active')
  );

  useEffect(() => {
    if (!shouldPrefetchCoreRoutes) return;
    return scheduleCoreRoutePrefetch();
  }, [shouldPrefetchCoreRoutes]);

  if (!authReady || (firebaseUser && (googleOtpChecking || loadingProfile || loadingRole))) {
    const prepTitle = !authReady
      ? 'Connecting to SkymaxPOS'
      : googleOtpChecking
        ? 'Verifying trusted device'
        : loadingProfile
          ? 'Signing in to workspace'
          : 'Preparing your workspace';
    const prepSubtitle = !authReady
      ? 'Restoring your active session...'
      : googleOtpChecking
        ? 'Checking 3-day trusted device verification status...'
        : loadingProfile
          ? 'Verifying account profile and organization membership...'
          : 'Loading branch permissions, register controls, and ledger setup...';
    return <WorkspacePrepScreen title={prepTitle} subtitle={prepSubtitle} />;
  }

  // Unauthenticated routes OR Google OTP verification pending
  if (!firebaseUser || googleOtpRequired) {
    return (
      <Suspense fallback={<WorkspacePrepScreen title="Loading page" subtitle="Preparing sign-in screen..." />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="*" element={<RedirectToLoginWithSearch />} />
        </Routes>
      </Suspense>
    );
  }

  // Invited / Uninvited / Suspended / New-owner setup guard
  if (!userProfile || userProfile.accountStatus !== 'active' || !userRole) {
    const canAccessSetup =
      !userProfile &&
      !pendingInvitation &&
      (deploymentMode === 'shared' || isBootstrapEmail);

    return (
      <Suspense fallback={<WorkspacePrepScreen title="Preparing setup" subtitle="Opening business registration..." />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          {canAccessSetup && <Route path="/setup" element={<OrganizationSetupPage />} />}
          <Route path="*" element={<RedirectToLoginWithSearch />} />
        </Routes>
      </Suspense>
    );
  }

  // Active authenticated workspace
  return (
    <HostAccessGate>
    <Suspense fallback={<WorkspacePrepScreen title="Preparing your workspace" subtitle="Finalizing layout..." />}>
      <Routes>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route
          path="/setup"
          element={
            <BusinessCreatorRoute>
              <OrganizationSetupPage />
            </BusinessCreatorRoute>
          }
        />
        <Route
          path="/customer-display"
          element={
            <PermissionRoute permission="sales.create">
              <CustomerDisplayPage />
            </PermissionRoute>
          }
        />
        <Route
          path="*"
          element={
            <AppLayout>
              <Suspense fallback={<DelayedRouteFallback />}>
                <Routes>
                  <Route path="/" element={<Navigate to="/dashboard" replace />} />
                  <Route
                    path="/dashboard"
                    element={
                      <PermissionRoute permission="dashboard.view">
                        <DashboardPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/pos"
                    element={
                      <PermissionRoute permission="sales.create">
                        <PosTerminalPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/kds"
                    element={
                      <PermissionRoute permission="sales.view">
                        <KitchenDisplayPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/table-map"
                    element={
                      <PermissionRoute permission="sales.view">
                        <RestaurantTablesPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/cash-register"
                    element={
                      <PermissionRoute permission="cashSessions.view">
                        <CashRegisterPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/products"
                    element={
                      <PermissionRoute permission="products.view">
                        <ProductsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/categories"
                    element={
                      <PermissionRoute permission="products.view">
                        <CategoriesPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/inventory"
                    element={
                      <PermissionRoute permission="inventory.view">
                        <InventoryPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/catalog-extensions"
                    element={
                      <PermissionRoute permission="products.view">
                        <CatalogExtensionsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/barcode-labels"
                    element={
                      <PermissionRoute permission="products.view">
                        <BarcodeLabelsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/stocktake"
                    element={<Navigate to="/inventory?tab=stocktakes" replace />}
                  />
                  <Route
                    path="/customer-payments"
                    element={
                      <PermissionRoute permission="sales.view">
                        <CustomerPaymentsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/alerts-center"
                    element={
                      <PermissionRoute permission="reports.view">
                        <AlertsCenterPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/backup-center"
                    element={
                      <PermissionRoute permission="settings.view">
                        <BackupCenterPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/locations"
                    element={
                      <PermissionRoute permission="locations.view">
                        <LocationsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/locations/:locationId"
                    element={
                      <PermissionRoute permission="locations.view">
                        <LocationsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/transfers"
                    element={
                      <PermissionRoute
                        permission="inventory.transfer"
                        anyPermissions={['inventory.transfer', 'inventory.transfer.intra']}
                      >
                        <TransfersPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/sales"
                    element={
                      <PermissionRoute permission="sales.view">
                        <SalesPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/quotations"
                    element={
                      <PermissionRoute permission="sales.create">
                        <QuotationsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/vouchers"
                    element={
                      <PermissionRoute permission="sales.view">
                        <GiftCardsPromosPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/refunds"
                    element={
                      <PermissionRoute permission="sales.view">
                        <RefundsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/purchases"
                    element={
                      <PermissionRoute permission="purchases.view">
                        <FeatureGate feature="purchasing">
                          <PurchasesPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/suppliers"
                    element={
                      <PermissionRoute permission="suppliers.view">
                        <FeatureGate feature="purchasing">
                          <SuppliersPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/customers"
                    element={
                      <PermissionRoute permission="customers.view">
                        <CustomersPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/expenses"
                    element={
                      <PermissionRoute permission="expenses.view">
                        <ExpensesPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/reports"
                    element={
                      <PermissionRoute permission="reports.view">
                        <ReportsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/branches"
                    element={
                      <PermissionRoute permission="branches.view">
                        <BranchesPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/users"
                    element={
                      <PermissionRoute permission="users.view">
                        <UsersPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/roles"
                    element={
                      <PermissionRoute permission="roles.view">
                        <FeatureGate feature="advanced_permissions">
                          <RolesPermissionsPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/audit-logs"
                    element={
                      <PermissionRoute permission="auditLogs.view">
                        <FeatureGate feature="audit_logs">
                          <AuditLogsPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/settings"
                    element={
                      <PermissionRoute permission="settings.view">
                        <SettingsPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/crm"
                    element={
                      <PermissionRoute permission="crm.view">
                        <FeatureGate feature="crm_manufacturing">
                          <CrmPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/manufacturing"
                    element={
                      <PermissionRoute permission="manufacturing.view">
                        <FeatureGate feature="bom_manufacturing">
                          <ManufacturingPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/accounting"
                    element={
                      <PermissionRoute permission="accounting.view">
                        <FeatureGate feature="accounting_hr_assets">
                          <AccountingPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/hr-payroll"
                    element={
                      <PermissionRoute permission="hr.view">
                        <FeatureGate feature="accounting_hr_assets">
                          <HrPayrollPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/assets"
                    element={
                      <PermissionRoute permission="assets.view">
                        <FeatureGate feature="accounting_hr_assets">
                          <AssetsPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/storefront"
                    element={
                      <PermissionRoute permission="storefront.view">
                        <FeatureGate feature="online_storefront">
                          <StorefrontPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/integrations"
                    element={
                      <PermissionRoute permission="integrations.view">
                        <FeatureGate feature="custom_integrations">
                          <IntegrationsPage />
                        </FeatureGate>
                      </PermissionRoute>
                    }
                  />
                  <Route path="/billing" element={<BillingPage />} />
                  <Route
                    path="/documentation"
                    element={
                      <PermissionRoute permission="dashboard.view">
                        <DocumentationPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="/platform-admin"
                    element={
                      <PlatformAdminRoute>
                        <PlatformAdminPage />
                      </PlatformAdminRoute>
                    }
                  />
                  <Route path="*" element={<Navigate to="/dashboard" replace />} />
                </Routes>
              </Suspense>
            </AppLayout>
          }
        />
      </Routes>
    </Suspense>
    </HostAccessGate>
  );
}

export default function AuthenticatedAppShell() {
  return (
    <AuthProvider>
      <DataProvider>
        <EntitlementProvider>
          <AppRoutes />
        </EntitlementProvider>
      </DataProvider>
    </AuthProvider>
  );
}
