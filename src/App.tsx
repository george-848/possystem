/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PageSkeleton } from './components/PageSkeleton';
import { WorkspacePrepScreen } from './components/AuthWorkspaceBackdrop';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { lazyWithRetry } from './lib/lazyWithRetry';

const PublicShopPage = lazyWithRetry(() => import('./pages/PublicShopPage'));
const AuthenticatedAppShell = lazyWithRetry(() => import('./AuthenticatedAppShell'));

function MotionRoot({ children }: { children: React.ReactNode }) {
  const { reducedMotion } = useTheme();
  return <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>{children}</MotionConfig>;
}

export default function App() {
  return (
    <ThemeProvider>
      <MotionRoot>
        <ErrorBoundary>
          <ToastProvider>
            <BrowserRouter>
              <Routes>
                <Route
                  path="/shop/:orgId"
                  element={
                    <Suspense
                      fallback={
                        <div className="min-h-screen bg-[#F4F5F6] dark:bg-[#101214] p-4 sm:p-6">
                          <div className="max-w-7xl mx-auto">
                            <PageSkeleton mode="content" variant="pos" label="Loading storefront..." />
                          </div>
                        </div>
                      }
                    >
                      <PublicShopPage />
                    </Suspense>
                  }
                />
                <Route
                  path="*"
                  element={
                    <Suspense
                      fallback={
                        <WorkspacePrepScreen
                          title="Connecting to SkymaxPOS"
                          subtitle="Loading your workspace..."
                        />
                      }
                    >
                      <AuthenticatedAppShell />
                    </Suspense>
                  }
                />
              </Routes>
            </BrowserRouter>
          </ToastProvider>
        </ErrorBoundary>
      </MotionRoot>
    </ThemeProvider>
  );
}
