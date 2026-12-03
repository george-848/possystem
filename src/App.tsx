/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { ShieldAlert } from 'lucide-react';
import { AppLayout } from './components/AppLayout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeatureGate } from './components/FeatureGate';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { DataProvider } from './contexts/DataContext';
import { EntitlementProvider, useEntitlements } from './contexts/EntitlementContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';

import { LoginPage } from './pages/LoginPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { OrganizationSetupPage } from './pages/OrganizationSetupPage';
import { DashboardPage } from './pages/DashboardPage';
import { PosTerminalPage } from './pages/PosTerminalPage';
import { CashRegisterPage } from './pages/CashRegisterPage';
import { ProductsPage } from './pages/ProductsPage';
import CategoriesPage from './pages/CategoriesPage';
import { InventoryPage } from './pages/InventoryPage';
import { SalesPage } from './pages/SalesPage';
import { RefundsPage } from './pages/RefundsPage';
import PurchasesPage from './pages/PurchasesPage';
import SuppliersPage from './pages/SuppliersPage';
import CustomersPage from './pages/CustomersPage';
import TransfersPage from './pages/TransfersPage';
import ExpensesPage from './pages/ExpensesPage';
import ReportsPage from './pages/ReportsPage';
import BranchesPage from './pages/BranchesPage';
import UsersPage from './pages/UsersPage';
import RolesPermissionsPage from './pages/RolesPermissionsPage';
import AuditLogsPage from './pages/AuditLogsPage';
import SettingsPage from './pages/SettingsPage';
import BillingPage from './pages/BillingPage';
import PlatformAdminPage from './pages/PlatformAdminPage';
import AccountingPage from './pages/AccountingPage';
import HrPayrollPage from './pages/HrPayrollPage';
import AssetsPage from './pages/AssetsPage';
import StorefrontPage from './pages/StorefrontPage';
import PublicShopPage from './pages/PublicShopPage';
import CrmPage from './pages/CrmPage';
import ManufacturingPage from './pages/ManufacturingPage';
import IntegrationsPage from './pages/IntegrationsPage';

function PlatformAdminRoute({ children }: { children: React.ReactNode }) {
  const { isPlatformAdmin } = useEntitlements();
  if (!isPlatformAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-8 max-w-lg mx-auto mt-10 text-center">
        <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto mb-3" />
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Platform Admin Access Required</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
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
      <div className="min-h-screen bg-[#f3f4f6] dark:bg-[#121a2d] flex items-center justify-center p-6">
        <div className="bg-white dark:bg-[#182544] border border-[#e2e8f0] dark:border-[#304667] rounded-xl p-8 max-w-lg w-full text-center shadow-[0_6px_16px_rgba(31,60,93,0.05)] dark:shadow-none">
          <ShieldAlert className="w-10 h-10 text-[#ea4d4d] mx-auto mb-3" />
          <h2 className="text-base font-bold text-[#283c50] dark:text-[#e7eaf3]">
            Business Owner Access Required
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
            Only Business Owners (Super Admins) or Platform Administrators can create a new business.
          </p>
          <Link
            to="/dashboard"
            className="inline-flex items-center justify-center mt-5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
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
  children,
}: {
  permission: string;
  children: React.ReactNode;
}) {
  const { hasPermission } = useAuth();
  if (!hasPermission(permission)) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-8 max-w-lg mx-auto mt-10 text-center">
        <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto mb-3" />
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Access Restricted</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Your role or permission overrides do not grant access to this module (
          <code className="font-mono text-xs">{permission}</code>).
        </p>
      </div>
    );
  }
  return <>{children}</>;
}

function RedirectToLoginWithSearch() {
  const location = useLocation();
  return <Navigate to={{ pathname: '/login', search: location.search }} replace />;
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
    isEmailVerified,
    isBootstrapEmail,
  } = useAuth();
  const { deploymentMode } = useEntitlements();

  if (!authReady || (firebaseUser && (loadingProfile || loadingRole))) {
    return (
      <div className="min-h-screen bg-[#f3f4f6] dark:bg-[#121a2d] flex items-center justify-center p-6">
        <div className="bg-white dark:bg-[#182544] border border-[#e2e8f0] dark:border-[#304667] rounded-xl px-6 py-5 text-sm font-medium text-[#283c50] dark:text-[#e7eaf3] shadow-[0_6px_16px_rgba(31,60,93,0.05)] dark:shadow-none">
          Verifying session and branch access policies...
        </div>
      </div>
    );
  }

  // Unauthenticated or email-unverified routes
  if (!firebaseUser || !isEmailVerified) {
    return (
      <Routes>
        <Route path="/shop/:orgId" element={<PublicShopPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/auth/action" element={<LoginPage />} />
        <Route path="/verify-email" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="*" element={<RedirectToLoginWithSearch />} />
      </Routes>
    );
  }

  // Invited / Uninvited / Suspended / Verified new-owner setup guard
  if (!userProfile || userProfile.accountStatus !== 'active' || !userRole) {
    const canAccessSetup =
      !userProfile &&
      !pendingInvitation &&
      isEmailVerified &&
      (deploymentMode === 'shared' || isBootstrapEmail);

    return (
      <Routes>
        <Route path="/shop/:orgId" element={<PublicShopPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/auth/action" element={<LoginPage />} />
        <Route path="/verify-email" element={<LoginPage />} />
        {canAccessSetup && <Route path="/setup" element={<OrganizationSetupPage />} />}
        <Route path="*" element={<RedirectToLoginWithSearch />} />
      </Routes>
    );
  }

  // Active authenticated workspace
  return (
    <Routes>
      <Route path="/shop/:orgId" element={<PublicShopPage />} />
      <Route
        path="/setup"
        element={
          <BusinessCreatorRoute>
            <OrganizationSetupPage />
          </BusinessCreatorRoute>
        }
      />
      <Route
        path="*"
        element={
          <AppLayout>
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
                path="/transfers"
                element={
                  <PermissionRoute permission="inventory.transfer">
                    <FeatureGate feature="stock_transfers">
                      <TransfersPage />
                    </FeatureGate>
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
                    <FeatureGate feature="crm_manufacturing">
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
                path="/platform-admin"
                element={
                  <PlatformAdminRoute>
                    <PlatformAdminPage />
                  </PlatformAdminRoute>
                }
              />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </AppLayout>
        }
      />
    </Routes>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <ErrorBoundary>
          <ToastProvider>
            <AuthProvider>
              <DataProvider>
                <EntitlementProvider>
                  <BrowserRouter>
                    <AppRoutes />
                  </BrowserRouter>
                </EntitlementProvider>
              </DataProvider>
            </AuthProvider>
          </ToastProvider>
        </ErrorBoundary>
      </ThemeProvider>
    </MotionConfig>
  );
}
