import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  MessageCircle,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  Webhook,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { PageHeader } from '../components/ui/EnterprisePrimitives';
import { IntegrationsEnhancementsPanel } from '../components/extensions/IntegrationsEnhancementsPanel';
import { useAuth } from '../contexts/AuthContext';
import { useBackOfficeData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime } from '../lib/money';
import { apiRequest } from '../services/auditService';
import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  recordWebhookDelivery,
  toggleWebhookEndpoint,
} from '../services/enterpriseService';
import type { WebhookEndpoint, WebhookEventType } from '../types/pos';

const ALL_WEBHOOK_EVENTS: Array<{ key: WebhookEventType; label: string }> = [
  { key: 'sale.completed', label: 'POS Sale Completed' },
  { key: 'inventory.low_stock', label: 'Low Stock Alert' },
  { key: 'inventory.batch_expiring', label: 'Batch Pre-Expiry Alert' },
  { key: 'storefront.order_created', label: 'Online Storefront Order' },
  { key: 'payroll.approved', label: 'Payroll Approved / Paid' },
  { key: 'purchase.received', label: 'Purchase Goods Received' },
];

export default function IntegrationsPage() {
  const { organization, systemSettings, hasPermission } = useAuth();
  const { webhookEndpoints, webhookDeliveries } = useBackOfficeData();
  const { notify } = useToast();

  const canManage = hasPermission('integrations.manage');
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<WebhookEventType[]>([
    'sale.completed',
    'storefront.order_created',
  ]);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const toggleEvent = (eventKey: WebhookEventType) => {
    setSelectedEvents((prev) =>
      prev.includes(eventKey) ? prev.filter((e) => e !== eventKey) : [...prev, eventKey]
    );
  };

  const handleCreateEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    if (selectedEvents.length === 0) {
      notify('error', 'Select Events', 'Choose at least one webhook event to subscribe.');
      return;
    }
    setSaving(true);
    try {
      await createWebhookEndpoint({
        organizationId: organization.organizationId,
        name,
        targetUrl,
        events: selectedEvents,
      });
      notify('success', 'Webhook Registered', `${name} added to outbound endpoints.`);
      setModalOpen(false);
      setName('');
      setTargetUrl('');
      setSelectedEvents(['sale.completed', 'storefront.order_created']);
    } catch (err) {
      notify('error', 'Failed', err instanceof Error ? err.message : 'Unable to register endpoint.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestWebhook = async (endpoint: WebhookEndpoint) => {
    if (!organization) return;
    const event = endpoint.events[0] || 'sale.completed';
    setTestingId(endpoint.endpointId);
    try {
      const res = await apiRequest<{
        delivered: boolean;
        httpStatus: number;
        responsePreview?: string;
        signaturePreview?: string;
      }>('/api/integrations/webhooks/test', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: organization.organizationId,
          targetUrl: endpoint.targetUrl,
          event,
          payload: {
            source: 'SkymaxPOS',
            organizationId: organization.organizationId,
            sampleEvent: event,
          },
        }),
      });

      await recordWebhookDelivery({
        organizationId: organization.organizationId,
        endpointId: endpoint.endpointId,
        endpointName: endpoint.name,
        event,
        status: res.delivered ? 'success' : 'failed',
        httpStatus: res.httpStatus,
        responsePreview: res.responsePreview,
        payloadSummary: `HMAC-SHA256 test dispatch (${event})`,
      });

      if (res.delivered) {
        notify('success', 'Webhook Delivered', `Target returned HTTP ${res.httpStatus}.`);
      } else {
        notify(
          'error',
          'Delivery Failed',
          res.responsePreview || `Target responded with status ${res.httpStatus}.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Dispatch error';
      notify('error', 'Webhook Blocked / Failed', msg);
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Integrations"
        subtitle="Connect external apps, WhatsApp, and check offline status."
        breadcrumb="Admin / Integrations"
        icon={<Webhook className="w-5 h-5" />}
        actions={
          canManage ? (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-xs transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Add Webhook Endpoint
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-7 h-7 rounded-lg flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
              </span>
              Secure Webhooks
            </span>
            <span className="text-[11px] font-mono font-semibold bg-[#EFF6FF] dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300 px-2 py-0.5 rounded-lg border border-[#E2E8F0] dark:border-blue-800/60">
              Verified
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Every webhook call is checked for safety and signed with{' '}
            <code className="font-mono text-[#0F172A] dark:text-slate-200">X-SkymaxPOS-Signature</code>.
          </p>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-7 h-7 rounded-lg flex items-center justify-center shrink-0">
                <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              </span>
              WhatsApp Messaging
            </span>
            <Link to="/settings" className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline">
              Configure →
            </Link>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Default country code:{' '}
            <span className="font-mono font-semibold text-[#0F172A] dark:text-slate-200">
              +{systemSettings?.whatsappDefaultCountryCode || '233'}
            </span>
            . Supports WhatsApp Cloud API relay and direct <code className="font-mono text-[#0F172A] dark:text-slate-200">wa.me</code>{' '}
            digital receipts.
          </p>
        </div>

        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-7 h-7 rounded-lg flex items-center justify-center shrink-0">
                <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              </span>
              Offline PWA Sync Engine
            </span>
            <Link to="/pos" className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline">
              Open POS →
            </Link>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Installable desktop/mobile PWA with local catalog snapshots and idempotent checkout queue replay on reconnect.
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">Configured Webhook Endpoints ({webhookEndpoints.length})</h2>
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 uppercase">
              <tr>
                <th className="px-4 py-3 font-semibold">Endpoint Name</th>
                <th className="px-4 py-3 font-semibold">Target URL</th>
                <th className="px-4 py-3 font-semibold">Subscribed Events</th>
                <th className="px-4 py-3 font-semibold">Last HTTP</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {webhookEndpoints.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-600 dark:text-slate-400">
                    No outbound webhooks configured yet.
                  </td>
                </tr>
              ) : (
                webhookEndpoints.map((ep) => (
                  <tr key={ep.endpointId} className="hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#0F172A] dark:text-white">{ep.name}</p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{ep.secretPreview}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-700 dark:text-slate-300 max-w-xs truncate">
                      {ep.targetUrl}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {ep.events.map((ev) => (
                          <span
                            key={ev}
                            className="px-1.5 py-0.5 rounded-md bg-[#F8FAFC] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                          >
                            {ev}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {ep.lastStatusCode ? `HTTP ${ep.lastStatusCode}` : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={!canManage}
                        onClick={() => void toggleWebhookEndpoint(ep.endpointId, !ep.isActive)}
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-semibold transition-colors ${
                          ep.isActive
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-[#E2E8F0] dark:border-slate-700'
                        }`}
                      >
                        {ep.isActive ? 'Active' : 'Paused'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canManage && (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={testingId === ep.endpointId}
                            onClick={() => void handleTestWebhook(ep)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold shadow-sm transition-colors disabled:opacity-50"
                          >
                            <Play className="w-3 h-3" />
                            {testingId === ep.endpointId ? 'Testing...' : 'Send Test'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteWebhookEndpoint(ep.endpointId)}
                            className="p-1.5 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                            aria-label="Delete endpoint"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
          {webhookEndpoints.map((ep) => (
            <div key={ep.endpointId} className="p-3.5 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-[#0F172A] dark:text-white truncate">{ep.name}</p>
                  <p className="font-mono text-[11px] text-slate-500 truncate">{ep.targetUrl}</p>
                </div>
                <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${ep.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                  {ep.isActive ? 'Active' : 'Paused'}
                </span>
              </div>
              {canManage && (
                <button type="button" onClick={() => void handleTestWebhook(ep)} className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-[11px] font-semibold">
                  Send Test
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">Recent Webhook Delivery Logs ({webhookDeliveries.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 uppercase">
              <tr>
                <th className="px-4 py-3 font-semibold">Timestamp</th>
                <th className="px-4 py-3 font-semibold">Endpoint</th>
                <th className="px-4 py-3 font-semibold">Event</th>
                <th className="px-4 py-3 font-semibold">Result</th>
                <th className="px-4 py-3 font-semibold">Response Preview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {webhookDeliveries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-600 dark:text-slate-400">
                    No webhook delivery attempts recorded yet. Click"Send Test" on any endpoint above.
                  </td>
                </tr>
              ) : (
                webhookDeliveries.map((dlv) => (
                  <tr key={dlv.deliveryId} className="hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {formatDateTime(dlv.createdAt)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#0F172A] dark:text-white">{dlv.endpointName}</td>
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">{dlv.event}</td>
                    <td className="px-4 py-3">
                      {dlv.status === 'success' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> HTTP {dlv.httpStatus || 200}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
                          <XCircle className="w-3.5 h-3.5" /> HTTP {dlv.httpStatus ?? 0}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-400 max-w-md truncate">
                      {dlv.responsePreview || dlv.payloadSummary}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {organization && (
        <IntegrationsEnhancementsPanel
          organizationId={organization.organizationId}
          endpoints={webhookEndpoints}
          deliveries={webhookDeliveries}
          canManage={canManage}
          onNotify={notify}
        />
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0B1320]/72 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                  <Webhook className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h2 className="font-bold text-sm text-[#0F172A] dark:text-white">Register Webhook Endpoint</h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateEndpoint} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Integration Name *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Odoo / Sage ERP Sync"
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Public HTTPS Endpoint URL *</label>
                <input
                  type="url"
                  required
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="https://erp.example.com/webhooks/skymaxpos"
                  className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Events to Subscribe *</label>
                <div className="grid grid-cols-1 gap-1.5">
                  {ALL_WEBHOOK_EVENTS.map((ev) => (
                    <label
                      key={ev.key}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]/70 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedEvents.includes(ev.key)}
                        onChange={() => toggleEvent(ev.key)}
                        className="accent-[#2563EB]"
                      />
                      <span className="font-medium text-[#0F172A] dark:text-slate-100">{ev.label}</span>
                      <code className="ml-auto text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {ev.key}
                      </code>
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold shadow-sm transition-colors disabled:opacity-50"
                >
                  {saving ? 'Registering...' : 'Save Endpoint'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
