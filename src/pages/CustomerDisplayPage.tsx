import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, Monitor, RefreshCw, ShoppingBag, Tag } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  type CustomerDisplayPayload,
  fetchCustomerDisplayStateFromServer,
  readCustomerDisplayState,
  requestCustomerDisplaySync,
  subscribeCustomerDisplayState,
} from '../lib/customerDisplayChannel';
import { formatMoney } from '../lib/money';
import { sanitizeImageSrc } from '../lib/url';

export default function CustomerDisplayPage() {
  const { organization, authorizedBranches, activeBranchId, activeBranch } = useAuth();
  const [searchParams] = useSearchParams();
  const [payload, setPayload] = useState<CustomerDisplayPayload | null>(null);
  const [syncing, setSyncing] = useState(false);

  const requestedOrgId = (searchParams.get('org') || '').trim();
  const requestedBranchId = (searchParams.get('branch') || '').trim();

  // Strictly enforce tenant isolation: ignore any ?org= param that doesn't match the signed-in org
  const targetOrgId = organization?.organizationId || '';
  const orgParamMismatch = Boolean(
    requestedOrgId && targetOrgId && requestedOrgId !== targetOrgId
  );

  const targetBranch = useMemo(() => {
    if (requestedBranchId && !orgParamMismatch) {
      const matched = authorizedBranches.find((b) => b.branchId === requestedBranchId);
      if (matched) return matched;
    }
    return activeBranch || null;
  }, [requestedBranchId, orgParamMismatch, authorizedBranches, activeBranch]);

  const targetBranchId = targetBranch?.branchId || activeBranchId || '';

  useEffect(() => {
    if (!targetOrgId || !targetBranchId) {
      setPayload(null);
      return;
    }
    const localInitial = readCustomerDisplayState(targetOrgId, targetBranchId);
    setPayload(localInitial);

    return subscribeCustomerDisplayState(targetOrgId, targetBranchId, (next) => {
      setPayload(next);
    });
  }, [targetOrgId, targetBranchId]);

  const handleManualSync = useCallback(async () => {
    if (!targetOrgId || !targetBranchId || syncing) return;
    setSyncing(true);
    try {
      requestCustomerDisplaySync(targetOrgId, targetBranchId);
      const local = readCustomerDisplayState(targetOrgId, targetBranchId);
      if (local) setPayload((prev) => (!prev || local.updatedAt >= prev.updatedAt ? local : prev));
      const serverPayload = await fetchCustomerDisplayStateFromServer(targetOrgId, targetBranchId, 0);
      if (serverPayload) {
        setPayload((prev) =>
          !prev || serverPayload.updatedAt >= prev.updatedAt ? serverPayload : prev
        );
      }
    } catch {
      // Ignore transient errors
    } finally {
      setSyncing(false);
    }
  }, [targetOrgId, targetBranchId, syncing]);

  const sym = payload?.currencySymbol || organization?.currencySymbol || 'GH₵';
  const businessName = payload?.organizationName || organization?.businessName || 'SkymaxPOS';
  const branchName = payload?.branchName || targetBranch?.branchName || 'Main Register';
  const logoSrc = sanitizeImageSrc(payload?.logoUrl || organization?.logoUrl);
  const status = payload?.status || 'idle';
  const items = payload?.items || [];

  return (
    <div className="min-h-screen bg-[#0B1320] text-white flex flex-col">
      {/* Top Storefront Bar */}
      <header className="px-6 py-4 bg-[#111C2E] border-b border-slate-800 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          {logoSrc ? (
            <img
              src={logoSrc}
              alt={businessName}
              referrerPolicy="no-referrer"
              className="h-10 w-10 rounded-xl object-contain bg-white p-1 shrink-0"
            />
          ) : (
            <span className="w-10 h-10 rounded-xl bg-[#2563EB] flex items-center justify-center shrink-0">
              <ShoppingBag className="w-5 h-5 text-white" />
            </span>
          )}
          <div className="min-w-0">
            <h1 className="text-lg font-bold tracking-tight truncate">{businessName}</h1>
            <p className="text-xs text-slate-400 truncate">{branchName} · Customer Display</p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={syncing || !targetOrgId || !targetBranchId}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors disabled:opacity-50"
            title="Refresh cart from POS register"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            Re-sync
          </button>

          <div className="flex items-center gap-2 text-xs font-semibold">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                status === 'completed'
                  ? 'bg-emerald-400'
                  : status === 'active_cart'
                    ? 'bg-blue-400 animate-pulse'
                    : 'bg-slate-400'
              }`}
            />
            <span className="text-slate-200">
              {status === 'completed'
                ? 'Sale Completed'
                : status === 'active_cart'
                  ? 'Live Checkout'
                  : 'Ready for Next Customer'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Split Area */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 p-6 max-w-7xl w-full mx-auto">
        {/* Left: Itemized Cart or Standby */}
        <section className="lg:col-span-8 bg-[#111C2E] border border-slate-800 rounded-2xl p-6 flex flex-col min-h-[420px]">
          {status === 'completed' && (
            <div className="mb-5 p-4 rounded-xl bg-emerald-950/60 border border-emerald-700/60 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-7 h-7 text-emerald-400 shrink-0" />
                <div>
                  <p className="text-base font-bold text-emerald-300">
                    Thank you for shopping with us!
                  </p>
                  {payload?.transactionNumber && (
                    <p className="text-xs font-mono text-emerald-200/80">
                      Receipt #{payload.transactionNumber}
                    </p>
                  )}
                </div>
              </div>
              {payload?.changeMinor !== undefined && payload.changeMinor > 0 && (
                <div className="text-right">
                  <p className="text-xs text-emerald-300">Change Due</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-white">
                    {formatMoney(payload.changeMinor, sym)}
                  </p>
                </div>
              )}
            </div>
          )}

          {items.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-12 space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-[#1E293B] border border-slate-700 flex items-center justify-center">
                <Monitor className="w-8 h-8 text-blue-400" />
              </div>
              <h2 className="text-2xl font-bold text-white">Welcome to {businessName}</h2>
              <p className="text-sm text-slate-400 max-w-md">
                Your scanned items, applied promo discounts, taxes, and payment totals will appear
                here in real time as the cashier rings up your order.
              </p>
              <p className="text-xs text-slate-500 pt-2">
                Listening to register: <span className="text-slate-300 font-medium">{branchName}</span>
              </p>
            </div>
          ) : (
            <div className="flex-1 flex flex-col">
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800 text-xs uppercase tracking-wider text-slate-400 font-semibold">
                <span>Item ({items.length})</span>
                <span>Line Total</span>
              </div>
              <div className="flex-1 divide-y divide-slate-800/80 overflow-y-auto pr-1">
                {items.map((item, idx) => (
                  <div
                    key={`${item.productId}-${idx}`}
                    className="py-3.5 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="text-base font-semibold text-white truncate">
                        {item.productName}
                      </p>
                      <p className="text-xs font-mono tabular-nums text-slate-400 mt-0.5">
                        {item.quantity} {item.unitCode || 'PCS'} × {formatMoney(item.unitPriceMinor, sym)}
                        {item.discountMinor > 0
                          ? ` · Disc -${formatMoney(item.discountMinor, sym)}`
                          : ''}
                      </p>
                    </div>
                    <p className="text-lg font-bold font-mono tabular-nums text-white shrink-0">
                      {formatMoney(item.lineTotalMinor, sym)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right: Grand Total & Summary */}
        <aside className="lg:col-span-4 bg-[#111C2E] border border-slate-800 rounded-2xl p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="border-b border-slate-800 pb-3">
              <p className="text-xs uppercase tracking-wider text-slate-400 font-semibold">
                Order Summary
              </p>
              {payload?.customerName && (
                <p className="text-sm font-semibold text-blue-300 mt-1">
                  Customer: {payload.customerName}
                </p>
              )}
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-2 text-slate-300">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(payload?.subtotalMinor || 0, sym)}
                </span>
              </div>
              {(payload?.discountMinor || 0) > 0 && (
                <div className="flex justify-between gap-2 text-emerald-400">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">
                    -{formatMoney(payload?.discountMinor || 0, sym)}
                  </span>
                </div>
              )}
              {(payload?.promoDiscountMinor || 0) > 0 && (
                <div className="flex justify-between gap-2 text-emerald-400">
                  <span className="inline-flex items-center gap-1">
                    <Tag className="w-3.5 h-3.5" />
                    Promo {payload?.promoCode ? `(${payload.promoCode})` : ''}
                  </span>
                  <span className="font-mono tabular-nums">
                    -{formatMoney(payload?.promoDiscountMinor || 0, sym)}
                  </span>
                </div>
              )}
              {(payload?.loyaltyDiscountMinor || 0) > 0 && (
                <div className="flex justify-between gap-2 text-emerald-400">
                  <span>Loyalty Redeemed</span>
                  <span className="font-mono tabular-nums">
                    -{formatMoney(payload?.loyaltyDiscountMinor || 0, sym)}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2 text-slate-300">
                <span>Tax</span>
                <span className="font-mono tabular-nums">
                  {formatMoney(payload?.taxMinor || 0, sym)}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-5 border-t border-slate-800 space-y-4">
            <div>
              <p className="text-xs uppercase tracking-wider text-slate-400 font-semibold">
                {status === 'completed' ? 'Total Paid' : 'Total Due'}
              </p>
              <p className="text-4xl font-extrabold font-mono tabular-nums text-white mt-1">
                {formatMoney(payload?.totalMinor || 0, sym)}
              </p>
            </div>

            {status === 'completed' && payload?.tenderedMinor !== undefined && (
              <div className="pt-3 border-t border-slate-800 space-y-1 text-sm">
                <div className="flex justify-between text-slate-300">
                  <span>Amount Tendered</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(payload.tenderedMinor, sym)}
                  </span>
                </div>
                <div className="flex justify-between text-emerald-400 font-bold">
                  <span>Change</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(payload.changeMinor || 0, sym)}
                  </span>
                </div>
              </div>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
