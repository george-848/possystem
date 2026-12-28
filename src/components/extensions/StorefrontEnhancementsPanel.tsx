import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  MapPin,
  MessageCircle,
  Plus,
  Trash2,
  Truck,
} from 'lucide-react';
import {
  generateTrackingCode,
  loadStorefrontEnhancements,
  saveStorefrontEnhancements,
} from '../../lib/extensionsStore';
import {
  loadExtensionDocCloud,
  saveExtensionDocCloud,
  savePublicStorefrontSettingsCloud,
  subscribeExtensionDocCloud,
} from '../../services/extensionsCloudService';
import { formatMoney, toMinorUnits } from '../../lib/money';
import { buildWhatsAppUrl, sanitizeWhatsAppPhone } from '../../lib/whatsapp';
import type { DeliveryZone, StorefrontEnhancements } from '../../types/extensions';
import type { StorefrontOrder } from '../../types/pos';
import { StatusBadge } from '../ui/EnterprisePrimitives';

interface StorefrontEnhancementsPanelProps {
  organizationId: string;
  currencySymbol: string;
  orders: StorefrontOrder[];
  canManage: boolean;
  onNotify: (tone: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export function StorefrontEnhancementsPanel({
  organizationId,
  currencySymbol,
  orders,
  canManage,
  onNotify,
}: StorefrontEnhancementsPanelProps) {
  const [state, setState] = useState<StorefrontEnhancements>(() =>
    loadStorefrontEnhancements(organizationId)
  );
  const [zoneName, setZoneName] = useState('');
  const [zoneFeeStr, setZoneFeeStr] = useState('20.00');
  const [zoneEta, setZoneEta] = useState('45-60 mins');
  const [zoneFreeStr, setZoneFreeStr] = useState('');
  const [riderDraft, setRiderDraft] = useState<Record<string, { name: string; phone: string }>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!organizationId) return;
    let active = true;
    void loadExtensionDocCloud<StorefrontEnhancements>(
      organizationId,
      'storefront_enhancements',
      loadStorefrontEnhancements(organizationId)
    ).then((loaded) => {
      if (active && loaded) setState(loaded);
    });
    const unsub = subscribeExtensionDocCloud<StorefrontEnhancements>(
      organizationId,
      'storefront_enhancements',
      (cloud) => setState(cloud)
    );
    return () => {
      active = false;
      unsub();
    };
  }, [organizationId]);

  const persist = (next: StorefrontEnhancements) => {
    setState(next);
    saveStorefrontEnhancements(organizationId, next);
    void saveExtensionDocCloud(organizationId, 'storefront_enhancements', next).catch((err) => {
      onNotify('error', 'Cloud Sync Failed', err instanceof Error ? err.message : 'Unable to save storefront settings.');
    });
    void savePublicStorefrontSettingsCloud(organizationId, next, orders).catch(() => {
      // Non-fatal mirror error
    });
  };

  const handleAddZone = (e: React.FormEvent) => {
    e.preventDefault();
    if (!zoneName.trim()) return;
    const zone: DeliveryZone = {
      zoneId: `zn_${Date.now().toString(36)}`,
      name: zoneName.trim(),
      feeMinor: Math.max(0, toMinorUnits(Number(zoneFeeStr) || 0)),
      etaMinutes: zoneEta.trim() || 'Same day',
      freeAboveMinor: zoneFreeStr.trim() ? Math.max(0, toMinorUnits(Number(zoneFreeStr) || 0)) : undefined,
    };
    persist({ ...state, deliveryZones: [...state.deliveryZones, zone] });
    setZoneName('');
    setZoneFreeStr('');
    onNotify('success', 'Delivery Zone Added', `${zone.name} saved for storefront checkout.`);
  };

  const handleDeleteZone = (zoneId: string) => {
    persist({
      ...state,
      deliveryZones: state.deliveryZones.filter((z) => z.zoneId !== zoneId),
    });
  };

  const handleGenerateTracking = (order: StorefrontOrder) => {
    const existing = state.orderDispatchByOrderId[order.orderId];
    const trackingCode = existing?.trackingCode || generateTrackingCode(order.orderNumber);
    const draft = riderDraft[order.orderId];
    persist({
      ...state,
      orderDispatchByOrderId: {
        ...state.orderDispatchByOrderId,
        [order.orderId]: {
          ...existing,
          trackingCode,
          riderName: draft?.name?.trim() || existing?.riderName,
          riderPhone: draft?.phone?.trim() || existing?.riderPhone,
          updatedAtIso: new Date().toISOString(),
        },
      },
    });
    onNotify('success', 'Dispatch Updated', `Tracking ${trackingCode} assigned to ${order.orderNumber}.`);
  };

  const handleCopyTrackingUrl = async (order: StorefrontOrder, code: string) => {
    const url = `${window.location.origin}/shop/${encodeURIComponent(organizationId)}?track=${encodeURIComponent(code)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(order.orderId);
      setTimeout(() => setCopiedId(null), 1800);
      onNotify('info', 'Tracking Link Copied', 'Share this link with the customer.');
    } catch {
      onNotify('info', 'Tracking Code', code);
    }
  };

  const activeDeliveryOrders = useMemo(
    () => orders.filter((o) => o.status !== 'cancelled').slice(0, 12),
    [orders]
  );

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#2563EB]" />
              Delivery Zones &amp; Checkout Controls
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Configure tiered delivery fees, free-shipping thresholds, promo/gift-card redemption, and payment checks.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={state.allowPromoCodes}
                disabled={!canManage}
                onChange={(e) => persist({ ...state, allowPromoCodes: e.target.checked })}
                className="rounded border-slate-300 text-[#2563EB]"
              />
              Promo Codes
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={state.allowGiftCards}
                disabled={!canManage}
                onChange={(e) => persist({ ...state, allowGiftCards: e.target.checked })}
                className="rounded border-slate-300 text-[#2563EB]"
              />
              Gift Cards
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={state.requireOnlinePaymentForDelivery}
                disabled={!canManage}
                onChange={(e) =>
                  persist({ ...state, requireOnlinePaymentForDelivery: e.target.checked })
                }
                className="rounded border-slate-300 text-[#2563EB]"
              />
              Prepay Delivery
            </label>
          </div>
        </div>

        {canManage && (
          <form onSubmit={handleAddZone} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <input
              type="text"
              value={zoneName}
              onChange={(e) => setZoneName(e.target.value)}
              placeholder="Zone (e.g. East Legon)"
              className="px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
              required
            />
            <input
              type="number"
              step="0.01"
              min="0"
              value={zoneFeeStr}
              onChange={(e) => setZoneFeeStr(e.target.value)}
              placeholder={`Fee (${currencySymbol})`}
              className="px-3 py-2 text-xs font-mono rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
            />
            <input
              type="text"
              value={zoneEta}
              onChange={(e) => setZoneEta(e.target.value)}
              placeholder="ETA (e.g. 45 mins)"
              className="px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
            />
            <input
              type="number"
              step="0.01"
              min="0"
              value={zoneFreeStr}
              onChange={(e) => setZoneFreeStr(e.target.value)}
              placeholder={`Free above (${currencySymbol})`}
              className="px-3 py-2 text-xs font-mono rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Zone
            </button>
          </form>
        )}

        {state.deliveryZones.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No custom zones configured yet. Flat storefront delivery fee applies until zones are added.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {state.deliveryZones.map((zone) => (
              <div
                key={zone.zoneId}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-slate-50/70 dark:bg-[#0B1320]/70 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#0F172A] dark:text-white truncate">{zone.name}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    {formatMoney(zone.feeMinor, currencySymbol)} · {zone.etaMinutes}
                    {zone.freeAboveMinor ? ` · Free ≥ ${formatMoney(zone.freeAboveMinor, currencySymbol)}` : ''}
                  </p>
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => handleDeleteZone(zone.zoneId)}
                    className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded"
                    aria-label={`Remove ${zone.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Rider Dispatch & Tracking Assignment */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3">
        <div>
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
            <Truck className="w-4 h-4 text-emerald-600" />
            Rider Dispatch &amp; Live Order Tracking Codes
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Assign delivery riders and share trackable order links directly with customers over WhatsApp.
          </p>
        </div>

        {activeDeliveryOrders.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">No active storefront orders awaiting dispatch.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activeDeliveryOrders.map((order) => {
              const meta = state.orderDispatchByOrderId[order.orderId];
              const draft = riderDraft[order.orderId] || {
                name: meta?.riderName || '',
                phone: meta?.riderPhone || '',
              };
              const trackingCode = meta?.trackingCode;
              const digits = sanitizeWhatsAppPhone(order.customerPhone);
              const trackMsg = trackingCode
                ? `Hi ${order.customerName}, your order ${order.orderNumber} (${order.status}) tracking code is ${trackingCode}.${meta?.riderName ? ` Rider: ${meta.riderName}${meta.riderPhone ? ` (${meta.riderPhone})` : ''}.` : ''}`
                : '';

              return (
                <div
                  key={order.orderId}
                  className="p-3.5 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]/60 space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono font-bold text-[#0F172A] dark:text-white">
                        {order.orderNumber} · {order.customerName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {order.fulfillmentType} · {formatMoney(order.totalMinor, currencySymbol)}
                      </p>
                    </div>
                    <StatusBadge tone={order.status === 'completed' ? 'success' : order.status === 'dispatched' ? 'info' : 'warning'}>
                      {trackingCode || order.status}
                    </StatusBadge>
                  </div>

                  {canManage && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={draft.name}
                        onChange={(e) =>
                          setRiderDraft((prev) => ({
                            ...prev,
                            [order.orderId]: { ...draft, name: e.target.value },
                          }))
                        }
                        placeholder="Rider name"
                        className="px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-white"
                      />
                      <input
                        type="text"
                        value={draft.phone}
                        onChange={(e) =>
                          setRiderDraft((prev) => ({
                            ...prev,
                            [order.orderId]: { ...draft, phone: e.target.value },
                          }))
                        }
                        placeholder="Rider phone"
                        className="px-2.5 py-1.5 font-mono rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-white"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => handleGenerateTracking(order)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold"
                      >
                        {trackingCode ? 'Update Dispatch' : 'Assign & Track'}
                      </button>
                    )}
                    {trackingCode && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleCopyTrackingUrl(order, trackingCode)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-slate-200 font-semibold"
                        >
                          {copiedId === order.orderId ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          Copy Link
                        </button>
                        {digits && (
                          <a
                            href={buildWhatsAppUrl(digits, trackMsg)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            Send Tracking
                          </a>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
