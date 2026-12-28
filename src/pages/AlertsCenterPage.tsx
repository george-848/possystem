import React, { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Clock,
  Mail,
  MessageCircle,
  MessageSquare,
  Save,
  Send,
  TriangleAlert,
} from 'lucide-react';
import { KpiCard, PageHeader, StatusBadge } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import {
  appendAlertExecutionLog,
  loadAlertExecutionLogs,
  loadAlertScheduleConfig,
  loadMessagingConfig,
  saveAlertScheduleConfig,
} from '../lib/extensionsStore';
import {
  loadExtensionDocCloud,
  saveExtensionDocCloud,
} from '../services/extensionsCloudService';
import { formatDateTime, formatMoney } from '../lib/money';
import { buildOwnerDailyDigest, formatOwnerDigestWhatsAppText } from '../lib/ownerDigest';
import {
  buildDebtReminderWhatsAppMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from '../lib/whatsapp';
import { apiRequest } from '../services/auditService';
import type { AlertExecutionLog, AlertScheduleConfig, MessagingProviderConfig } from '../types/extensions';
import { isCashierOnlyRole } from '../lib/permissions';

export default function AlertsCenterPage() {
  const { organization, activeBranchId, systemSettings, authorizedBranches, hasPermission, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { sales, expenses, refunds, branchInventory, products, cashSessions, stockBatches, customers } = useCoreData();
  const { notify } = useToast();

  const orgId = organization?.organizationId || '';
  const sym = organization?.currencySymbol || 'GH₵';
  const branchName =
    authorizedBranches.find((b) => b.branchId === activeBranchId)?.branchName || 'All Branches';
  const canManage = hasPermission('reports.view');

  const [cfg, setCfg] = useState<AlertScheduleConfig>(() => loadAlertScheduleConfig(orgId));
  const [logs, setLogs] = useState<AlertExecutionLog[]>(() => loadAlertExecutionLogs(orgId));
  const [messagingCfg, setMessagingCfg] = useState<MessagingProviderConfig>(() =>
    loadMessagingConfig(orgId)
  );
  const [sending, setSending] = useState<string | null>(null);

  useEffect(() => {
    if (!orgId) return;
    let active = true;
    void loadExtensionDocCloud<AlertScheduleConfig>(
      orgId,
      'alert_schedule',
      loadAlertScheduleConfig(orgId)
    ).then((loaded) => {
      if (active && loaded) setCfg(loaded);
    });
    void loadExtensionDocCloud<AlertExecutionLog[]>(
      orgId,
      'alert_logs',
      loadAlertExecutionLogs(orgId)
    ).then((loaded) => {
      if (active && Array.isArray(loaded)) setLogs(loaded);
    });
    void loadExtensionDocCloud<MessagingProviderConfig>(
      orgId,
      'messaging_config',
      loadMessagingConfig(orgId)
    ).then((loaded) => {
      if (active && loaded) setMessagingCfg(loaded);
    });
    return () => {
      active = false;
    };
  }, [orgId]);

  const digest = useMemo(
    () =>
      buildOwnerDailyDigest({
        organizationName: organization?.businessName || 'SkymaxPOS',
        branchName,
        branchId: activeBranchId || 'all',
        currencySymbol: sym,
        sales,
        expenses,
        refunds,
        branchInventory,
        products,
        cashSessions,
      }),
    [organization?.businessName, branchName, activeBranchId, sym, sales, expenses, refunds, branchInventory, products, cashSessions]
  );

  const digestText = useMemo(() => formatOwnerDigestWhatsAppText(digest), [digest]);

  const expiringBatches = useMemo(() => {
    const horizon = Date.now() + Math.max(1, cfg.expiryWarningDays) * 86400_000;
    return stockBatches.filter((b) => {
      if (b.quantityRemaining <= 0 || !b.expiryDate) return false;
      const ms = Date.parse(`${b.expiryDate}T23:59:59Z`);
      return Number.isFinite(ms) && ms <= horizon;
    });
  }, [stockBatches, cfg.expiryWarningDays]);

  const indebtedCustomers = useMemo(
    () => customers.filter((c) => (c.creditBalanceMinor || 0) >= cfg.debtReminderMinMinor),
    [customers, cfg.debtReminderMinMinor]
  );

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const updated: AlertScheduleConfig = {
      ...cfg,
      organizationId: orgId,
      updatedAtIso: new Date().toISOString(),
    };
    setCfg(updated);
    saveAlertScheduleConfig(orgId, updated);
    void saveExtensionDocCloud(orgId, 'alert_schedule', updated).catch(() => {});
    notify('success', 'Alert Schedules Saved', 'Daily digest, expiry, and debt reminder settings synced to cloud.');
  };

  const handleSendDigestSms = async () => {
    const phone = organization?.phone || systemSettings?.whatsappBusinessPhone || '';
    if (!phone.trim()) {
      notify('error', 'Phone Required', 'Add your business phone number in Organization settings to send SMS digests.');
      return;
    }
    setSending('sms_digest');
    try {
      const res = await apiRequest<{ sent: boolean; mode: string; message?: string }>(
        '/api/integrations/sms/send',
        {
          method: 'POST',
          body: JSON.stringify({
            organizationId: orgId,
            provider: messagingCfg.smsProvider,
            senderId: messagingCfg.smsSenderId || 'SkymaxPOS',
            recipients: [phone],
            message: digestText.slice(0, 460),
          }),
        }
      );
      const updatedLogs = appendAlertExecutionLog(orgId, {
        alertType: 'eod_report',
        channel: 'sms',
        recipientSummary: phone,
        subject: `SMS EOD Digest (${digest.dateKey})`,
        status: res.sent ? 'sent' : 'preview',
        detail: res.message || `Mode: ${res.mode}`,
      });
      setLogs(updatedLogs);
      void saveExtensionDocCloud(orgId, 'alert_logs', updatedLogs).catch(() => {});
      notify(res.sent ? 'success' : 'info', res.sent ? 'SMS Digest Sent' : 'SMS Status', res.message || res.mode);
    } catch (err) {
      notify('error', 'SMS Failed', err instanceof Error ? err.message : 'Unable to send SMS digest.');
    } finally {
      setSending(null);
    }
  };

  const handleSendDigestEmail = async (alertType: AlertExecutionLog['alertType'], subject: string, bodyText: string, rawRecipients: string) => {
    const recipients = rawRecipients
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));
    if (recipients.length === 0) {
      notify('error', 'Recipient Required', 'Enter at least one valid email address.');
      return;
    }
    setSending(alertType);
    try {
      const res = await apiRequest<{ sent: boolean; mode: string; message?: string }>('/api/alerts/send-digest', {
        method: 'POST',
        body: JSON.stringify({ organizationId: orgId, recipients, subject, bodyText }),
      });
      const updatedLogs = appendAlertExecutionLog(orgId, {
        alertType,
        channel: 'email',
        recipientSummary: recipients.join(', '),
        subject,
        status: res.sent ? 'sent' : 'preview',
        detail: res.message || `Dispatched via ${res.mode}`,
      });
      setLogs(updatedLogs);
      void saveExtensionDocCloud(orgId, 'alert_logs', updatedLogs).catch(() => {});
      notify(res.sent ? 'success' : 'info', res.sent ? 'Digest Email Sent' : 'Saved as Preview', res.message || `Sent to ${recipients.length} recipient(s).`);
    } catch (err) {
      notify('error', 'Dispatch Failed', err instanceof Error ? err.message : 'Unable to send alert digest.');
    } finally {
      setSending(null);
    }
  };

  const waOwnerHref = buildWhatsAppUrl(
    sanitizeWhatsAppPhone(organization?.phone, systemSettings?.whatsappDefaultCountryCode || '233'),
    digestText
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Alerts & Reports"
        subtitle="Set up daily summaries, low-stock, expiry, and debt reminders."
        breadcrumb="Admin / Alerts"
        icon={<BellRing className="w-5 h-5" />}
        actions={
          <a
            href={waOwnerHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
          >
            <MessageCircle className="w-3.5 h-3.5" /> Share Digest via WhatsApp
          </a>
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard title="Today Sales" value={formatMoney(digest.grossSalesMinor, sym)} icon={<BellRing className="w-4 h-4" />} iconTone="blue" />
        <KpiCard title="Low / Out of Stock" value={`${digest.lowStockCount} / ${digest.outOfStockCount}`} icon={<TriangleAlert className="w-4 h-4" />} iconTone={digest.outOfStockCount > 0 ? 'danger' : 'warning'} />
        <KpiCard title={`Expiring ≤ ${cfg.expiryWarningDays}d`} value={expiringBatches.length} icon={<Clock className="w-4 h-4" />} iconTone={expiringBatches.length > 0 ? 'warning' : 'success'} />
        <KpiCard title="Debtors Eligible" value={indebtedCustomers.length} icon={<Mail className="w-4 h-4" />} iconTone="indigo" />
      </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form onSubmit={handleSave} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4 text-xs">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Schedule Rules & Thresholds</h3>
          <div className="space-y-3">
            <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-2 font-semibold text-[#0F172A] dark:text-white">
                  <input type="checkbox" checked={cfg.eodReportEnabled} onChange={(e) => setCfg({ ...cfg, eodReportEnabled: e.target.checked })} className="accent-[#2563EB]" />
                  End-of-Day (Z-Report) Digest
                </label>
                <input type="time" value={cfg.eodReportTime} onChange={(e) => setCfg({ ...cfg, eodReportTime: e.target.value })} className="px-2 py-1 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320]" />
              </div>
              <input value={cfg.eodRecipients} onChange={(e) => setCfg({ ...cfg, eodRecipients: e.target.value })} placeholder="owner@store.com, manager@store.com" className="w-full px-3 py-1.5 border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320]" />
            </div>

            <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-2 font-semibold text-[#0F172A] dark:text-white">
                  <input type="checkbox" checked={cfg.lowStockDigestEnabled} onChange={(e) => setCfg({ ...cfg, lowStockDigestEnabled: e.target.checked })} className="accent-[#2563EB]" />
                  Low-Stock & Expiry Digest
                </label>
                <input type="time" value={cfg.lowStockDigestTime} onChange={(e) => setCfg({ ...cfg, lowStockDigestTime: e.target.value })} className="px-2 py-1 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320]" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input value={cfg.lowStockRecipients} onChange={(e) => setCfg({ ...cfg, lowStockRecipients: e.target.value })} placeholder="stock@store.com" className="sm:col-span-2 px-3 py-1.5 border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320]" />
                <input type="number" min={1} max={180} value={cfg.expiryWarningDays} onChange={(e) => setCfg({ ...cfg, expiryWarningDays: Math.max(1, Number(e.target.value) || 30) })} placeholder="Days" className="px-3 py-1.5 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320]" />
              </div>
            </div>

            <div className="p-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 space-y-2">
              <label className="inline-flex items-center gap-2 font-semibold text-[#0F172A] dark:text-white">
                <input type="checkbox" checked={cfg.debtReminderEnabled} onChange={(e) => setCfg({ ...cfg, debtReminderEnabled: e.target.checked })} className="accent-[#2563EB]" />
                Customer Credit / Debt Reminders
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-slate-500">
                  Min balance ({sym})
                  <input type="number" min={0} value={Math.round(cfg.debtReminderMinMinor / 100)} onChange={(e) => setCfg({ ...cfg, debtReminderMinMinor: Math.max(0, Number(e.target.value) || 0) * 100 })} className="mt-1 w-full px-3 py-1.5 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320]" />
                </label>
                <label className="text-slate-500">
                  Overdue days
                  <input type="number" min={1} value={cfg.debtReminderDaysOverdue} onChange={(e) => setCfg({ ...cfg, debtReminderDaysOverdue: Math.max(1, Number(e.target.value) || 7) })} className="mt-1 w-full px-3 py-1.5 font-mono border border-[#E2E8F0] dark:border-slate-700 rounded bg-white dark:bg-[#0B1320]" />
                </label>
              </div>
            </div>
          </div>

          {canManage && (
            <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold">
              <Save className="w-3.5 h-3.5" /> Save Alert Config
            </button>
          )}
        </form>

        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Live EOD Digest Preview</h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={sending === 'sms_digest' || messagingCfg.smsProvider === 'disabled'}
                onClick={() => void handleSendDigestSms()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[#0F172A] dark:text-white font-semibold disabled:opacity-50"
              >
                <MessageSquare className="w-3.5 h-3.5" /> SMS Now
              </button>
              <button
                type="button"
                disabled={sending === 'eod_report'}
                onClick={() =>
                  void handleSendDigestEmail(
                    'eod_report',
                    `${organization?.businessName || 'SkymaxPOS'} — Daily Digest (${digest.dateKey})`,
                    digestText,
                    cfg.eodRecipients || organization?.email || ''
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" /> Send EOD Now
              </button>
            </div>
          </div>
          <pre className="whitespace-pre-wrap font-mono text-[11px] bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-lg p-3.5 text-[#0F172A] dark:text-slate-200 max-h-60 overflow-y-auto">
            {digestText}
          </pre>

          <div className="pt-2 border-t border-[#E2E8F0] dark:border-slate-800 space-y-2">
            <h4 className="font-bold text-[#0F172A] dark:text-white">Customer Debt Reminders ({indebtedCustomers.length})</h4>
            <div className="max-h-40 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {indebtedCustomers.slice(0, 10).map((c) => {
                const msg = buildDebtReminderWhatsAppMessage({
                  businessName: organization?.businessName || 'our store',
                  customerName: c.fullName,
                  balanceFormatted: formatMoney(c.creditBalanceMinor || 0, sym),
                  businessPhone:
                    systemSettings?.whatsappBusinessPhone || organization?.phone,
                  template: systemSettings?.whatsappDebtReminderTemplate,
                });
                const waUrl = buildWhatsAppUrl(sanitizeWhatsAppPhone(c.phone, systemSettings?.whatsappDefaultCountryCode || '233'), msg);
                return (
                  <div key={c.customerId} className="py-2 flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">{c.fullName}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-bold text-rose-600">{formatMoney(c.creditBalanceMinor || 0, sym)}</span>
                      <a href={waUrl} target="_blank" rel="noopener noreferrer" className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold">
                        WhatsApp
                      </a>
                    </div>
                  </div>
                );
              })}
              {indebtedCustomers.length === 0 && <p className="py-3 text-slate-500">No customers above the debt reminder threshold.</p>}
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Recent Alert Dispatches ({logs.length})</h3>
        </div>
        <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
          {logs.map((l) => (
            <div key={l.logId} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-[#0F172A] dark:text-white">{l.subject}</p>
                <p className="text-slate-500">{l.recipientSummary} · {formatDateTime(l.createdAtIso)}</p>
              </div>
              <StatusBadge tone={l.status === 'sent' ? 'success' : l.status === 'failed' ? 'danger' : 'info'}>
                {l.status}
              </StatusBadge>
            </div>
          ))}
          {logs.length === 0 && <p className="p-6 text-center text-xs text-slate-500">No automated alerts sent yet.</p>}
        </div>
      </div>
    </div>
  );
}
