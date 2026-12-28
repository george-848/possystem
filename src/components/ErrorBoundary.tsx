import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { sanitizeServiceBrandText } from '../lib/authErrors';
import { clearLazyReloadGuard, isDynamicImportError } from '../lib/lazyWithRetry';

interface State {
  hasError: boolean;
  errorMessage: string;
  isStaleModule: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isStaleModule: false };
  }

  static getDerivedStateFromError(error: Error): State {
    if (isDynamicImportError(error)) {
      return {
        hasError: true,
        isStaleModule: true,
        errorMessage: 'A newer version of this page was loaded or the connection briefly dropped. Refresh to open the latest view.',
      };
    }
    let readable = error.message || 'An unexpected application error occurred.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; path?: string };
      if (parsed && parsed.error) {
        readable = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
      }
    } catch {
      // keep raw message
    }
    return {
      hasError: true,
      isStaleModule: false,
      errorMessage: sanitizeServiceBrandText(readable),
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] max-w-lg w-full p-8">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-lg font-bold text-[#0F172A] dark:text-white">
                {this.state.isStaleModule ? 'Page Needs Refresh' : 'Application Error Encountered'}
              </h1>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300 mb-6 break-words">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => {
                clearLazyReloadGuard();
                this.setState({ hasError: false, errorMessage: '', isStaleModule: false });
                window.location.reload();
              }}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold hover:bg-[#1D4ED8] transition-colors shadow-xs cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
