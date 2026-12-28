import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  ExternalLink,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { KpiCard, PageHeader, StatusBadge } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  loadCustomerPaymentConfig,
  loadPaymentVerifications,
  saveCustomerPaymentConfig,
  savePaymentVerifications,
} from '../lib/extensionsStore';
import {
  loadExtensionDocCloud,
  saveExtensionDocCloud,
  subscribeExtensionDocCloud,
} from '../services/extensionsCloudService';
import { formatDateTime, formatMoney, toMinorUnits } from '../lib/money';
import { apiRequest } from '../services/auditService';
import type { CustomerPaymentConfig, PaymentVerificationRecord } from '../types/extensions';
import { isCashierOnlyRole } from '../lib/permissions';

export default function CustomerPaymentsPage() {
  const { organization, activeBranchId, hasPermission, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { notify } = useToast();

  const orgId = organization?.organizationId || '';
  const sym = organization?.currencySymbol || 'GH₵';
  const currency = organization?.currency || 'GHS';
  const canManage = hasPermission('settings.edit') || hasPermission('sales.create');

  const [config, setConfig] = useState<CustomerPaymentConfig>(() => loadCustomerPaymentConfig(orgId));
  const [logs, setLogs] = useState<PaymentVerificationRecord[]>(() => loadPaymentVerifications(orgId));

  useEffect(() => {
    if (!orgId) return;
    let active = true;
    void loadExtensionDocCloud<CustomerPaymentConfig>(
      orgId,
      'customer_payments',
      loadCustomerPaymentConfig(orgId)
    ).then((loaded) => {
      if (active && loaded) setConfig(loaded);
    });
    void loadExtensionDocCloud<PaymentVerificationRecord[]>(
      orgId,
      'payment_verifications',
      loadPaymentVerifications(orgId)
    ).then((loaded) => {
      if (active && Array.isArray(loaded)) setLogs(loaded);
    });
    const unsubLogs = subscribeExtensionDocCloud<PaymentVerificationRecord[]>(
      orgId,
      'payment_verifications',
      (cloud) => {
        if (Array.isArray(cloud)) setLogs(cloud);
      }
    );
    return () => {
      active = false;
      unsubLogs();
    };
  }, [orgId]);

  // Initialize console
  const [amountStr, setAmountStr] = useState('50.00');
  const [source, setSource] = useState<'pos' | 'storefront'>('pos');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [initializing, setInitializing] = useState(false);

  // Verify console
  const [verifyRef, setVerifyRef] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [lastAuthUrl, setLastAuthUrl] = useState<string | null>(null);

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const updated: CustomerPaymentConfig = {
      ...config,
      organizationId: orgId,
      updatedAtIso: new Date().toISOString(),
    };
    setConfig(updated);
    saveCustomerPaymentConfig(orgId, updated);
    void saveExtensionDocCloud(orgId, 'customer_payments', updated).catch(() => {});
    notify('success', 'Payment Settings Saved', 'Customer payment channels synced to cloud for POS and Storefront.');
  };

  const handleInitialize = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountMinor = toMinorUnits(Number(amountStr) || 0);
    if (amountMinor < 100) {
      notify('error', 'Amount Too Low', `Minimum checkout amount is ${formatMoney(100, sym)}.`);
      return;
    }
    setInitializing(true);
    setLastAuthUrl(null);
    try {
      const res = await apiRequest<{
        mode: 'paystack_checkout' | 'manual_verification';
        reference: string;
        provider: 'paystack' | 'manual';
        authorizationUrl?: string;
        configured?: boolean;
      }>('/api/payments/initialize', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: orgId,
          amountMinor,
          currency,
          email: customerEmail.trim() || undefined,
          phone: customerPhone.trim() || undefined,
          source,
        }),
      });
      const rec: PaymentVerificationRecord = {
        verificationId: `pay_${Date.now().toString(36)}`,
        organizationId: orgId,
        branchId: activeBranchId || 'main',
        source,
        reference: res.reference,
        provider: res.provider,
        amountMinor,
        currency,
        customerEmail: customerEmail.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        status: 'pending',
        note: res.mode === 'paystack_checkout' ? 'Paystack checkout link issued' : 'Manual MoMo/Card verification reference',
        createdAtIso: new Date().toISOString(),
      };
      const next = [rec, ...logs];
      setLogs(next);
      savePaymentVerifications(orgId, next);
      void saveExtensionDocCloud(orgId, 'payment_verifications', next).catch(() => {});
      setVerifyRef(res.reference);
      if (res.authorizationUrl) setLastAuthUrl(res.authorizationUrl);
      notify(
        'success',
        'Payment Reference Created',
        res.mode === 'paystack_checkout'
          ? 'Open the Paystack checkout link to complete payment.'
          : `Reference ${res.reference} created (manual verification mode).`
      );
    } catch (err) {
      notify('error', 'Initialize Failed', err instanceof Error ? err.message : 'Unable to start payment.');
    } finally {
      setInitializing(false);
    }
  };

  const handleVerify = async (referenceToVerify: string) => {
    const cleanRef = referenceToVerify.trim();
    if (!cleanRef) return;
    setVerifying(true);
    try {
      const res = await apiRequest<{
        verified: boolean;
        mode: string;
        channel?: string;
        message?: string;
      }>('/api/payments/verify', {
        method: 'POST',
        body: JSON.stringify({ organizationId: orgId, reference: cleanRef }),
      });
      const now = new Date().toISOString();
      const next = logs.map((l) =>
        l.reference === cleanRef
          ? {
              ...l,
              status: res.verified ? ('verified' as const) : ('pending' as const),
              channel: res.channel || l.channel,
              note: res.message || l.note,
              verifiedAtIso: res.verified ? now : l.verifiedAtIso,
            }
          : l
      );
      setLogs(next);
      savePaymentVerifications(orgId, next);
      void saveExtensionDocCloud(orgId, 'payment_verifications', next).catch(() => {});
      notify(res.verified ? 'success' : 'info', res.verified ? 'Payment Confirmed' : 'Verification Status', res.message || 'Checked payment reference.');
    } catch (err) {
      notify('error', 'Verify Failed', err instanceof Error ? err.message : 'Unable to verify reference.');
    } finally {
      setVerifying(false);
    }
  };

  const handleMarkManualVerified = (verificationId: string) => {
    const now = new Date().toISOString();
    const next = logs.map((l) =>
      l.verificationId === verificationId
        ? { ...l, status: 'verified' as const, verifiedAtIso: now, note: 'Manually confirmed via MoMo/Bank receipt' }
        : l
    );
    setLogs(next);
    savePaymentVerifications(orgId, next);
    void saveExtensionDocCloud(orgId, 'payment_verifications', next).catch(() => {});
    notify('success', 'Marked Paid', 'Reference manually confirmed.');
  };

  const verifiedTotal = logs.filter((l) => l.status === 'verified').reduce((s, l) => s + l.amountMinor, 0);
  const pendingCount = logs.filter((l) => l.status === 'pending').length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customer Payments"
        subtitle="Set up MoMo, Card, and Paystack checkout options."
        breadcrumb="Sales / Payments"
        icon={<CreditCard className="w-5 h-5" />}
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard title="Verified Volume" value={formatMoney(verifiedTotal, sym)} icon={<CheckCircle2 className="w-4 h-4" />} iconTone="success" />
        <KpiCard title="Pending References" value={pendingCount} icon={<RefreshCw className="w-4 h-4" />} iconTone={pendingCount > 0 ? 'warning' : 'navy'} />
        <KpiCard title="MoMo Channel" value={config.momoEnabled ? 'Enabled' : 'Off'} icon={<Smartphone className="w-4 h-4" />} iconTone="teal" />
        <KpiCard title="Paystack Checkout" value={config.paystackEnabled ? 'Enabled' : 'Manual Mode'} icon={<ShieldCheck className="w-4 h-4" />} iconTone="blue" />
      </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form onSubmit={handleSaveConfig} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3.5 text-xs">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Payment Channels Configuration</h3>
          <p className="text-slate-500 dark:text-slate-400">
            Live Paystack checkout activates automatically when <code className="font-mono">PAYSTACK_SECRET_KEY</code> is set in the server environment. Never store secret keys in the browser.
          </p>
          <div className="space-y-2.5">
            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700">
              <span className="font-semibold text-[#0F172A] dark:text-white">Enable Mobile Money (MoMo)</span>
              <input
                type="checkbox"
                checked={config.momoEnabled}
                onChange={(e) => setConfig({ ...config, momoEnabled: e.target.checked })}
                className="accent-[#2563EB]"
              />
            </label>
            <input
              value={config.momoMerchantCode || ''}
              onChange={(e) => setConfig({ ...config, momoMerchantCode: e.target.value })}
              placeholder="MoMo Merchant ID / Till Code (optional)"
              className="w-full px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
            />
            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700">
              <span className="font-semibold text-[#0F172A] dark:text-white">Enable Card Payments</span>
              <input
                type="checkbox"
                checked={config.cardEnabled}
                onChange={(e) => setConfig({ ...config, cardEnabled: e.target.checked })}
                className="accent-[#2563EB]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700">
              <span className="font-semibold text-[#0F172A] dark:text-white">Enable Paystack Checkout Links</span>
              <input
                type="checkbox"
                checked={config.paystackEnabled}
                onChange={(e) => setConfig({ ...config, paystackEnabled: e.target.checked })}
                className="accent-[#2563EB]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700">
              <span className="font-semibold text-[#0F172A] dark:text-white">Allow Manual MoMo/Bank Confirmation</span>
              <input
                type="checkbox"
                checked={config.allowManualFallback}
                onChange={(e) => setConfig({ ...config, allowManualFallback: e.target.checked })}
                className="accent-[#2563EB]"
              />
            </label>
          </div>
          {canManage && (
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold"
            >
              <Save className="w-3.5 h-3.5" /> Save Channel Config
            </button>
          )}
        </form>

        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4 text-xs">
          <form onSubmit={handleInitialize} className="space-y-3">
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Initialize Checkout Link / Reference</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold mb-1">Amount ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  min={1}
                  required
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="w-full px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Source</label>
                <select
                  value={source}
                  onChange={(e) => setSource(e.target.value as 'pos' | 'storefront')}
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                >
                  <option value="pos">POS Terminal</option>
                  <option value="storefront">Online Storefront</option>
                </select>
              </div>
              <input
                type="email"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                placeholder="Customer email (for Paystack link)"
                className="px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
              />
              <input
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Customer phone (optional)"
                className="px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
              />
            </div>
            <button
              type="submit"
              disabled={initializing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
            >
              {initializing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CreditCard className="w-3.5 h-3.5" />}
              Create Payment Reference
            </button>
            {lastAuthUrl && (
              <a
                href={lastAuthUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-2 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#2563EB] text-[#2563EB] font-semibold"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open Checkout
              </a>
            )}
          </form>

          <div className="pt-3 border-t border-[#E2E8F0] dark:border-slate-800 space-y-2">
            <h4 className="font-bold text-[#0F172A] dark:text-white">Verify Reference</h4>
            <div className="flex gap-2">
              <input
                value={verifyRef}
                onChange={(e) => setVerifyRef(e.target.value)}
                placeholder="SKY-POS-XXXX"
                className="flex-1 px-3 py-2 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
              />
              <button
                type="button"
                disabled={verifying || !verifyRef.trim()}
                onClick={() => void handleVerify(verifyRef)}
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold disabled:opacity-50"
              >
                {verifying ? 'Checking...' : 'Verify'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Verification History ({logs.length})</h3>
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Reference</th>
                <th className="px-4 py-2.5 font-semibold">Source · Provider</th>
                <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold">Timestamp</th>
                <th className="px-4 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {logs.map((l) => (
                <tr key={l.verificationId}>
                  <td className="px-4 py-2.5 font-mono font-semibold text-[#2563EB]">{l.reference}</td>
                  <td className="px-4 py-2.5 uppercase text-slate-600 dark:text-slate-300">
                    {l.source} · {l.provider}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono font-bold">{formatMoney(l.amountMinor, sym)}</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge tone={l.status === 'verified' ? 'success' : l.status === 'failed' ? 'danger' : 'warning'}>
                      {l.status}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{formatDateTime(l.createdAtIso)}</td>
                  <td className="px-4 py-2.5 text-right">
                    {l.status === 'pending' && (
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleVerify(l.reference)}
                          className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white font-semibold"
                        >
                          Verify
                        </button>
                        {config.allowManualFallback && (
                          <button
                            type="button"
                            onClick={() => handleMarkManualVerified(l.verificationId)}
                            className="px-2.5 py-1 rounded-lg border border-emerald-300 text-emerald-700 dark:text-emerald-300 font-semibold"
                          >
                            Confirm Manual
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No payment references initialized yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
          {logs.map((l) => (
            <div key={l.verificationId} className="p-3.5 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono font-bold text-[#2563EB]">{l.reference}</p>
                  <p className="uppercase text-slate-500">{l.source} · {l.provider}</p>
                </div>
                <StatusBadge tone={l.status === 'verified' ? 'success' : 'warning'}>{l.status}</StatusBadge>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold">{formatMoney(l.amountMinor, sym)}</span>
                {l.status === 'pending' && config.allowManualFallback && (
                  <button
                    type="button"
                    onClick={() => handleMarkManualVerified(l.verificationId)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                  >
                    Confirm Paid
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
