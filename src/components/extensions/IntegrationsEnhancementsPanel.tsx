import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  loadMessagingConfig,
  loadScopedApiKeys,
  saveMessagingConfig,
  saveScopedApiKeys,
} from '../../lib/extensionsStore';
import {
  deleteApiKeyCloud,
  listApiKeysCloud,
  loadExtensionDocCloud,
  saveApiKeyRecordCloud,
  saveExtensionDocCloud,
  updateApiKeyStatusCloud,
} from '../../services/extensionsCloudService';
import { formatDateTime } from '../../lib/money';
import { apiRequest } from '../../services/auditService';
import { recordWebhookDelivery } from '../../services/enterpriseService';
import type { MessagingProviderConfig, ScopedApiKey } from '../../types/extensions';
import type { WebhookDelivery, WebhookEndpoint } from '../../types/pos';
import { StatusBadge } from '../ui/EnterprisePrimitives';

const API_KEY_SCOPES = [
  'sales:read',
  'inventory:read',
  'products:read',
  'customers:read',
  'orders:write',
  'reports:read',
];

interface IntegrationsEnhancementsPanelProps {
  organizationId: string;
  endpoints: WebhookEndpoint[];
  deliveries: WebhookDelivery[];
  canManage: boolean;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export function IntegrationsEnhancementsPanel({
  organizationId,
  endpoints,
  deliveries,
  canManage,
  onNotify,
}: IntegrationsEnhancementsPanelProps) {
  const [apiKeys, setApiKeys] = useState<ScopedApiKey[]>(() => loadScopedApiKeys(organizationId));
  const [messaging, setMessaging] = useState<MessagingProviderConfig>(() =>
    loadMessagingConfig(organizationId)
  );
  const [keyName, setKeyName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['sales:read', 'inventory:read']);
  const [creatingKey, setCreatingKey] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [smsAvailability, setSmsAvailability] = useState<Record<string, boolean>>({});
  const [testSmsPhone, setTestSmsPhone] = useState('');
  const [sendingSms, setSendingSms] = useState(false);

  useEffect(() => {
    if (!organizationId) return;
    let active = true;
    void listApiKeysCloud(organizationId).then((keys) => {
      if (active && keys.length > 0) {
        setApiKeys(keys);
        saveScopedApiKeys(organizationId, keys);
      }
    });
    void loadExtensionDocCloud<MessagingProviderConfig>(
      organizationId,
      'messaging_config',
      loadMessagingConfig(organizationId)
    ).then((cfg) => {
      if (active && cfg) setMessaging(cfg);
    });
    void apiRequest<{ providers: Record<string, boolean> }>(
      `/api/integrations/sms/status?organizationId=${encodeURIComponent(organizationId)}`,
      { method: 'GET' }
    )
      .then((res) => {
        if (active && res.providers) setSmsAvailability(res.providers);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [organizationId]);

  const failedDeliveries = useMemo(
    () => deliveries.filter((d) => d.status === 'failed').slice(0, 15),
    [deliveries]
  );

  const handleToggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleGenerateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyName.trim() || selectedScopes.length === 0) {
      onNotify('error', 'Missing Details', 'Enter a key label and choose at least one scope.');
      return;
    }
    setCreatingKey(true);
    try {
      const res = await apiRequest<{
        keyId: string;
        name: string;
        scopes: string[];
        keyPrefix: string;
        keyHash: string;
        secretKey: string;
        persistedServerSide?: boolean;
        createdAtIso: string;
      }>('/api/integrations/api-keys/generate', {
        method: 'POST',
        body: JSON.stringify({
          organizationId,
          name: keyName.trim(),
          scopes: selectedScopes,
        }),
      });
      const entry: ScopedApiKey = {
        keyId: res.keyId,
        organizationId,
        name: res.name,
        keyPrefix: res.keyPrefix,
        keyHash: res.keyHash,
        scopes: res.scopes,
        status: 'active',
        createdAtIso: res.createdAtIso,
      };
      if (!res.persistedServerSide) {
        await saveApiKeyRecordCloud(entry);
      }
      const next = [entry, ...apiKeys];
      setApiKeys(next);
      saveScopedApiKeys(organizationId, next);
      setRevealedSecret(res.secretKey);
      setKeyName('');
      onNotify('success', 'API Key Saved', 'Key hash persisted to cloud. Copy the secret now — it is shown only once.');
    } catch (err) {
      onNotify('error', 'Key Creation Failed', err instanceof Error ? err.message : 'Unable to generate API key.');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    try {
      await updateApiKeyStatusCloud(keyId, 'revoked');
      const next = apiKeys.map((k) => (k.keyId === keyId ? { ...k, status: 'revoked' as const } : k));
      setApiKeys(next);
      saveScopedApiKeys(organizationId, next);
      onNotify('info', 'API Key Revoked', 'External systems using this key are now blocked.');
    } catch (err) {
      onNotify('error', 'Revoke Failed', err instanceof Error ? err.message : 'Unable to revoke API key.');
    }
  };

  const handleDeleteKey = async (keyId: string) => {
    try {
      await deleteApiKeyCloud(keyId);
      const next = apiKeys.filter((k) => k.keyId !== keyId);
      setApiKeys(next);
      saveScopedApiKeys(organizationId, next);
    } catch (err) {
      onNotify('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete API key.');
    }
  };

  const handleSendTestSms = async () => {
    if (!testSmsPhone.trim()) {
      onNotify('error', 'Phone Required', 'Enter a mobile number to send a test SMS.');
      return;
    }
    setSendingSms(true);
    try {
      const res = await apiRequest<{ sent: boolean; message?: string; mode: string }>(
        '/api/integrations/sms/send',
        {
          method: 'POST',
          body: JSON.stringify({
            organizationId,
            provider: messaging.smsProvider,
            senderId: messaging.smsSenderId || 'SkymaxPOS',
            recipients: [testSmsPhone.trim()],
            message: `Test SMS from ${messaging.smsSenderId || 'SkymaxPOS'} — SMS provider connected.`,
          }),
        }
      );
      onNotify(res.sent ? 'success' : 'info', res.sent ? 'Test SMS Sent' : 'SMS Status', res.message || `Mode: ${res.mode}`);
    } catch (err) {
      onNotify('error', 'SMS Dispatch Failed', err instanceof Error ? err.message : 'Unable to send test SMS.');
    } finally {
      setSendingSms(false);
    }
  };

  const handleRetryDelivery = async (delivery: WebhookDelivery) => {
    const endpoint = endpoints.find((ep) => ep.endpointId === delivery.endpointId);
    if (!endpoint) {
      onNotify('error', 'Endpoint Missing', 'The original webhook endpoint was removed.');
      return;
    }
    setRetryingId(delivery.deliveryId);
    try {
      const res = await apiRequest<{
        delivered: boolean;
        httpStatus: number;
        responsePreview?: string;
      }>('/api/integrations/webhooks/test', {
        method: 'POST',
        body: JSON.stringify({
          organizationId,
          targetUrl: endpoint.targetUrl,
          event: delivery.event,
          payload: {
            source: 'SkymaxPOS',
            retryOfDeliveryId: delivery.deliveryId,
            organizationId,
          },
        }),
      });
      await recordWebhookDelivery({
        organizationId,
        endpointId: endpoint.endpointId,
        endpointName: endpoint.name,
        event: delivery.event,
        status: res.delivered ? 'success' : 'failed',
        httpStatus: res.httpStatus,
        responsePreview: res.responsePreview,
        payloadSummary: `Dead-letter retry (${delivery.event})`,
      });
      onNotify(
        res.delivered ? 'success' : 'error',
        res.delivered ? 'Retry Succeeded' : 'Retry Failed',
        `Endpoint returned HTTP ${res.httpStatus}.`
      );
    } catch (err) {
      onNotify('error', 'Retry Error', err instanceof Error ? err.message : 'Unable to retry delivery.');
    } finally {
      setRetryingId(null);
    }
  };

  const handleSaveMessaging = (e: React.FormEvent) => {
    e.preventDefault();
    const updated = { ...messaging, updatedAtIso: new Date().toISOString() };
    setMessaging(updated);
    saveMessagingConfig(organizationId, updated);
    void saveExtensionDocCloud(organizationId, 'messaging_config', updated).catch(() => {});
    onNotify('success', 'Messaging Saved', 'SMS and WhatsApp Business provider preferences synced to cloud.');
  };

  return (
    <div className="space-y-4">
      {/* Dead-Letter / Failed Webhook Retry Queue */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600" />
              Webhook Dead-Letter &amp; Retry Queue ({failedDeliveries.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Inspect failed webhook deliveries and replay them safely once the destination recovers.
            </p>
          </div>
        </div>
        {failedDeliveries.length === 0 ? (
          <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
            No failed deliveries in the dead-letter queue.
          </p>
        ) : (
          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 rounded-xl border border-[#E2E8F0] dark:border-slate-800 overflow-hidden">
            {failedDeliveries.map((d) => (
              <div
                key={d.deliveryId}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-white dark:bg-[#0B1320]/60 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#0F172A] dark:text-white truncate">
                    {d.endpointName} · <span className="font-mono">{d.event}</span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    HTTP {d.httpStatus || 'ERR'} · {formatDateTime(d.createdAt)} · {d.responsePreview || d.payloadSummary}
                  </p>
                </div>
                {canManage && (
                  <button
                    type="button"
                    disabled={retryingId === d.deliveryId}
                    onClick={() => void handleRetryDelivery(d)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${retryingId === d.deliveryId ? 'animate-spin' : ''}`} />
                    Retry
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Scoped API Keys */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#2563EB]" />
            Scoped API Keys ({apiKeys.length})
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Generate SHA-256 hashed service tokens for accounting software, BI tools, or custom ERP sync.
          </p>
        </div>

        {revealedSecret && (
          <div className="p-3.5 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-xs space-y-1.5">
            <p className="font-bold text-emerald-900 dark:text-emerald-200">
              Save this secret key now — it will not be shown again:
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="font-mono text-[11px] px-2.5 py-1.5 rounded bg-white dark:bg-[#0B1320] border border-emerald-200 dark:border-emerald-800 break-all">
                {revealedSecret}
              </code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(revealedSecret);
                  setCopiedSecret(true);
                  setTimeout(() => setCopiedSecret(false), 1800);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
              >
                {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                Copy
              </button>
              <button
                type="button"
                onClick={() => setRevealedSecret(null)}
                className="px-2 py-1 text-emerald-800 dark:text-emerald-300 font-semibold"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {canManage && (
          <form onSubmit={(e) => void handleGenerateKey(e)} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="Key name (e.g. QuickBooks Sync)"
                className="flex-1 min-w-[200px] px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
                required
              />
              <button
                type="submit"
                disabled={creatingKey}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                {creatingKey ? 'Generating...' : 'Generate API Key'}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {API_KEY_SCOPES.map((scope) => {
                const active = selectedScopes.includes(scope);
                return (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => handleToggleScope(scope)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors ${
                      active
                        ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB] text-[#1D4ED8] dark:text-blue-200 font-semibold'
                        : 'border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {scope}
                  </button>
                );
              })}
            </div>
          </form>
        )}

        {apiKeys.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {apiKeys.map((k) => (
              <div
                key={k.keyId}
                className="p-3 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]/60 text-xs flex items-start justify-between gap-2"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#0F172A] dark:text-white truncate">{k.name}</span>
                    <StatusBadge tone={k.status === 'active' ? 'success' : 'danger'}>
                      {k.status}
                    </StatusBadge>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{k.keyPrefix}</p>
                  <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                    {k.scopes.join(', ')}
                  </p>
                </div>
                {canManage && (
                  <div className="flex items-center gap-1 shrink-0">
                    {k.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => handleRevokeKey(k.keyId)}
                        className="px-2 py-1 rounded border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 font-semibold"
                      >
                        Revoke
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteKey(k.keyId)}
                      className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded"
                      aria-label={`Delete ${k.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Native SMS & WhatsApp Business Provider Setup */}
      <form onSubmit={handleSaveMessaging} className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-emerald-600" />
            SMS &amp; WhatsApp Business Provider
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure sender identity and provider mode for receipts, debt reminders, and stock digests. API credentials are kept strictly server-side in environment variables.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1 block">
            <span className="font-semibold text-slate-700 dark:text-slate-300">SMS Provider</span>
            <select
              value={messaging.smsProvider}
              disabled={!canManage}
              onChange={(e) =>
                setMessaging({
                  ...messaging,
                  smsProvider: e.target.value as MessagingProviderConfig['smsProvider'],
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
            >
              <option value="disabled">Disabled</option>
              <option value="arkesel">Arkesel (Ghana)</option>
              <option value="hubtel">Hubtel (Ghana)</option>
              <option value="termii">Termii (Africa)</option>
              <option value="twilio">Twilio (Global)</option>
            </select>
          </label>
          <label className="space-y-1 block">
            <span className="font-semibold text-slate-700 dark:text-slate-300">SMS Sender ID</span>
            <input
              type="text"
              maxLength={11}
              value={messaging.smsSenderId}
              disabled={!canManage}
              onChange={(e) => setMessaging({ ...messaging, smsSenderId: e.target.value })}
              placeholder="SkymaxPOS"
              className="w-full px-3 py-2 font-mono rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
            />
          </label>
          <label className="space-y-1 block">
            <span className="font-semibold text-slate-700 dark:text-slate-300">WhatsApp Mode</span>
            <select
              value={messaging.whatsappMode}
              disabled={!canManage}
              onChange={(e) =>
                setMessaging({
                  ...messaging,
                  whatsappMode: e.target.value as MessagingProviderConfig['whatsappMode'],
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
            >
              <option value="wa_me">Click-to-Chat (wa.me fallback)</option>
              <option value="cloud_api">Meta WhatsApp Cloud API</option>
            </select>
          </label>
          <label className="space-y-1 block">
            <span className="font-semibold text-slate-700 dark:text-slate-300">WABA Account ID</span>
            <input
              type="text"
              value={messaging.whatsappBusinessAccountId || ''}
              disabled={!canManage}
              onChange={(e) =>
                setMessaging({ ...messaging, whatsappBusinessAccountId: e.target.value })
              }
              placeholder="Optional reference ID"
              className="w-full px-3 py-2 font-mono rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
            />
          </label>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {messaging.smsProvider !== 'disabled' && (
                <StatusBadge tone={smsAvailability[messaging.smsProvider] ? 'success' : 'warning'}>
                  {smsAvailability[messaging.smsProvider]
                    ? `${messaging.smsProvider} server key active`
                    : `${messaging.smsProvider} env key missing`}
                </StatusBadge>
              )}
              <input
                type="tel"
                value={testSmsPhone}
                onChange={(e) => setTestSmsPhone(e.target.value)}
                placeholder="Test phone (e.g. 0241234567)"
                className="px-2.5 py-1.5 font-mono rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
              />
              <button
                type="button"
                disabled={sendingSms || messaging.smsProvider === 'disabled'}
                onClick={() => void handleSendTestSms()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingSms ? 'Sending...' : 'Send Test SMS'}
              </button>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              Save Messaging Settings
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
