import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  MessageCircle,
  RefreshCw,
  Save,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import { formatDateTime, formatMoney, toMinorUnits } from '../lib/money';
import {
  buildStorefrontOrderWhatsAppMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from '../lib/whatsapp';
import {
  saveStorefrontConfig,
  updateStorefrontOrderStatus,
} from '../services/enterpriseService';
import type { StorefrontCatalogItem, StorefrontOrderStatus } from '../types/pos';

export default function StorefrontPage() {
  const { organization, systemSettings, authorizedBranches, activeBranchId, hasPermission } = useAuth();
  const { products, categories, branchInventory, storefrontConfigs, storefrontOrders } = useData();
  const { notify } = useToast();

  const sym = organization?.currencySymbol || 'GH₵';
  const canManage = hasPermission('storefront.manage');
  const existingConfig = useMemo(
    () => storefrontConfigs.find((c) => c.organizationId === organization?.organizationId) || null,
    [storefrontConfigs, organization?.organizationId]
  );

  const [isPublished, setIsPublished] = useState(false);
  const [storeName, setStoreName] = useState('');
  const [tagline, setTagline] = useState('');
  const [primaryColor, setPrimaryColor] = useState('#059669');
  const [whatsappOrderPhone, setWhatsappOrderPhone] = useState('');
  const [deliveryFeeStr, setDeliveryFeeStr] = useState('25.00');
  const [pickupEnabled, setPickupEnabled] = useState(true);
  const [deliveryEnabled, setDeliveryEnabled] = useState(true);
  const [defaultBranchId, setDefaultBranchId] = useState(activeBranchId);
  const [saving, setSaving] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    if (existingConfig) {
      setIsPublished(existingConfig.isPublished);
      setStoreName(existingConfig.storeName);
      setTagline(existingConfig.tagline || '');
      setPrimaryColor(existingConfig.primaryColor || '#059669');
      setWhatsappOrderPhone(existingConfig.whatsappOrderPhone || '');
      setDeliveryFeeStr(((existingConfig.deliveryFeeMinor || 0) / 100).toFixed(2));
      setPickupEnabled(existingConfig.pickupEnabled);
      setDeliveryEnabled(existingConfig.deliveryEnabled);
      setDefaultBranchId(existingConfig.defaultBranchId || activeBranchId);
    } else if (organization) {
      setStoreName(organization.businessName);
      setWhatsappOrderPhone(organization.phone || '');
      setDefaultBranchId(activeBranchId);
    }
  }, [existingConfig, organization, activeBranchId]);

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.categoryId, c.name])),
    [categories]
  );

  const buildBranchCatalogSnapshot = (branchId: string): StorefrontCatalogItem[] => {
    const invMap = new Map(
      branchInventory.filter((i) => i.branchId === branchId).map((i) => [i.productId, i])
    );
    return products
      .filter((p) => isProductAvailableAtBranch(p, branchId))
      .map((p) => {
        const inv = invMap.get(p.productId);
        return {
          productId: p.productId,
          name: p.name,
          sku: p.sku,
          categoryName: p.categoryId ? categoryMap.get(p.categoryId) : undefined,
          sellingPriceMinor: inv?.sellingPriceMinor ?? p.sellingPriceMinor,
          availableQty: Math.max(0, inv?.quantityAvailable ?? 0),
        };
      });
  };

  const publicShopPath = organization ? `/shop/${organization.organizationId}` : '/shop';
  const fullShopUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${publicShopPath}`
      : publicShopPath;

  const handleSaveAndSync = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!organization) return;
    const targetBranch = defaultBranchId || activeBranchId;
    if (!targetBranch) {
      notify('error', 'Branch Required', 'Select a default fulfillment branch.');
      return;
    }
    const snapshot = buildBranchCatalogSnapshot(targetBranch);
    setSaving(true);
    try {
      await saveStorefrontConfig({
        organizationId: organization.organizationId,
        isPublished,
        storeName: storeName.trim() || organization.businessName,
        tagline: tagline.trim() || undefined,
        primaryColor: primaryColor || '#059669',
        whatsappOrderPhone: whatsappOrderPhone.trim() || organization.phone || '',
        deliveryFeeMinor: toMinorUnits(deliveryFeeStr || '0'),
        pickupEnabled,
        deliveryEnabled,
        defaultBranchId: targetBranch,
        publishedCatalog: snapshot,
        existing: existingConfig,
      });
      notify(
        'success',
        'Storefront Updated & Catalog Synced',
        `Synced ${snapshot.length} retail product(s) to your online shop.`
      );
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save storefront.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyShopUrl = async () => {
    try {
      await navigator.clipboard.writeText(fullShopUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      notify('info', 'Storefront Link', fullShopUrl);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 font-display flex items-center gap-2">
            <Globe className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
            Online Storefront &amp; E-Commerce Orders
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Publish a live retail storefront synced with branch inventory and fulfill pickup or delivery orders with automatic stock deduction.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyShopUrl()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium"
          >
            {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedUrl ? 'Copied Link' : 'Copy Shop URL'}
          </button>
          <Link
            to={publicShopPath}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open Public Shop
          </Link>
        </div>
      </div>

      {/* Storefront Config Form */}
      <form
        onSubmit={(e) => void handleSaveAndSync(e)}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Storefront Branding &amp; Catalog Sync
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Published items synced: <strong className="font-mono">{existingConfig?.publishedCatalog?.length ?? 0}</strong> · Share URL:{' '}
              <code className="font-mono text-indigo-600 dark:text-indigo-400">{publicShopPath}</code>
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={isPublished}
              onChange={(e) => setIsPublished(e.target.checked)}
              className="accent-emerald-600"
            />
            Storefront Live / Published
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Public Store Name *</label>
            <input
              type="text"
              required
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Tagline / Subheading</label>
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="Same-day dispatch across Accra"
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Fulfillment Branch *</label>
            <select
              value={defaultBranchId}
              onChange={(e) => setDefaultBranchId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
            >
              {authorizedBranches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.branchCode} — {b.branchName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">WhatsApp Order Phone *</label>
            <input
              type="text"
              required
              value={whatsappOrderPhone}
              onChange={(e) => setWhatsappOrderPhone(e.target.value)}
              placeholder="+233 24 000 0000"
              className="w-full px-3 py-2 font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Flat Delivery Fee ({sym})</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={deliveryFeeStr}
              onChange={(e) => setDeliveryFeeStr(e.target.value)}
              className="w-full px-3 py-2 font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Accent Color</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
                className="h-9 w-12 rounded border border-slate-200 dark:border-slate-700 bg-transparent"
              />
              <span className="font-mono text-slate-600 dark:text-slate-400">{primaryColor}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={pickupEnabled}
                onChange={(e) => setPickupEnabled(e.target.checked)}
                className="accent-indigo-600"
              />
              Allow Store Pickup
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={deliveryEnabled}
                onChange={(e) => setDeliveryEnabled(e.target.checked)}
                className="accent-indigo-600"
              />
              Allow Delivery
            </label>
          </div>

          {canManage && (
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {saving ? 'Syncing Catalog...' : 'Publish & Sync Branch Catalog'}
            </button>
          )}
        </div>
      </form>

      {/* Online Orders Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Online Storefront Orders ({storefrontOrders.length})
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Marking an order Completed deducts branch stock automatically
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium">Order # · Date</th>
                <th className="text-left px-4 py-2.5 font-medium">Customer</th>
                <th className="text-left px-4 py-2.5 font-medium">Fulfillment</th>
                <th className="text-right px-4 py-2.5 font-medium">Items</th>
                <th className="text-right px-4 py-2.5 font-medium">Total</th>
                <th className="text-left px-4 py-2.5 font-medium">Status</th>
                <th className="text-right px-4 py-2.5 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {storefrontOrders.map((order) => {
                const waDigits = sanitizeWhatsAppPhone(
                  order.customerPhone,
                  systemSettings?.whatsappDefaultCountryCode || '233'
                );
                const waMsg = buildStorefrontOrderWhatsAppMessage({
                  storeName: storeName || organization?.businessName || 'Store',
                  currencySymbol: sym,
                  order,
                });
                const waHref = buildWhatsAppUrl(waDigits, waMsg);

                return (
                  <tr key={order.orderId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-2.5">
                      <p className="font-mono font-bold text-indigo-700 dark:text-indigo-400">
                        {order.orderNumber}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {formatDateTime(order.createdAt)}
                      </p>
                    </td>
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {order.customerName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">{order.customerPhone}</p>
                    </td>
                    <td className="px-4 py-2.5 capitalize">
                      <p className="font-medium">{order.fulfillmentType}</p>
                      {order.deliveryAddress && (
                        <p className="text-[11px] text-slate-500 truncate max-w-[180px]">
                          {order.deliveryAddress}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {order.items.reduce((s, i) => s + i.quantity, 0)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold">
                      {formatMoney(order.totalMinor, sym)}
                    </td>
                    <td className="px-4 py-2.5 capitalize font-semibold">
                      <span
                        className={
                          order.status === 'completed'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : order.status === 'cancelled'
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }
                      >
                        {order.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Send WhatsApp update to customer"
                          className="p-1.5 rounded border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </a>
                        {canManage && order.status !== 'completed' && order.status !== 'cancelled' && (
                          <select
                            aria-label={`Order ${order.orderNumber} status`}
                            value={order.status}
                            onChange={(e) => {
                              const next = e.target.value as StorefrontOrderStatus;
                              void updateStorefrontOrderStatus({
                                order,
                                nextStatus: next,
                                deductStockOnComplete: next === 'completed',
                              });
                            }}
                            className="px-2 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-800"
                          >
                            <option value="pending">Pending</option>
                            <option value="confirmed">Confirmed</option>
                            <option value="dispatched">Dispatched</option>
                            <option value="completed">Completed (Deduct Stock)</option>
                            <option value="cancelled">Cancelled</option>
                          </select>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {storefrontOrders.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                    No storefront orders placed yet. Share your Public Shop URL above to start taking orders.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
