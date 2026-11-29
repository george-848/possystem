import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import {
  CheckCircle2,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Plus,
  Search,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { formatMoney } from '../lib/money';
import {
  buildStorefrontOrderWhatsAppMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from '../lib/whatsapp';
import { apiRequest, isBackendFallbackError } from '../services/auditService';
import { submitPublicStorefrontOrder } from '../services/enterpriseService';
import type {
  StorefrontCatalogItem,
  StorefrontConfig,
  StorefrontOrder,
} from '../types/pos';

interface PublicStorefrontPayload {
  organizationId: string;
  storeName: string;
  tagline?: string;
  primaryColor: string;
  whatsappOrderPhone: string;
  deliveryFeeMinor: number;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  defaultBranchId: string;
  publishedCatalog: StorefrontCatalogItem[];
  currencySymbol?: string;
}

interface CartEntry {
  item: StorefrontCatalogItem;
  quantity: number;
}

function safeHexColor(raw?: string): string {
  if (raw && /^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  return '#059669';
}

export default function PublicShopPage() {
  const { orgId } = useParams<{ orgId: string }>();

  const [loading, setLoading] = useState(true);
  const [storefront, setStorefront] = useState<PublicStorefrontPayload | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [cart, setCart] = useState<Record<string, CartEntry>>({});

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [fulfillmentType, setFulfillmentType] = useState<'pickup' | 'delivery'>('pickup');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<StorefrontOrder | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadStorefront() {
      if (!orgId) {
        setLoading(false);
        setOfflineNotice('No shop identifier provided.');
        return;
      }
      setLoading(true);
      setOfflineNotice(null);

      try {
        const res = await apiRequest<{ storefront: PublicStorefrontPayload }>(
          `/api/public/shop/${encodeURIComponent(orgId)}`,
          { method: 'GET' }
        );
        if (!cancelled) {
          setStorefront(res.storefront);
          if (!res.storefront.pickupEnabled && res.storefront.deliveryEnabled) {
            setFulfillmentType('delivery');
          }
          setLoading(false);
        }
        return;
      } catch (err) {
        if (!isBackendFallbackError(err)) {
          if (!cancelled) {
            setOfflineNotice(
              err instanceof Error ? err.message : 'This online storefront is currently unavailable.'
            );
            setLoading(false);
          }
          return;
        }
      }

      try {
        const snap = await getDoc(doc(db, 'storefrontConfigs', orgId));
        if (!snap.exists()) {
          if (!cancelled) {
            setOfflineNotice('Online storefront not found.');
            setLoading(false);
          }
          return;
        }
        const cfg = snap.data() as StorefrontConfig;
        if (!cfg.isPublished) {
          if (!cancelled) {
            setOfflineNotice('This online storefront is currently offline.');
            setLoading(false);
          }
          return;
        }
        const payload: PublicStorefrontPayload = {
          organizationId: cfg.organizationId,
          storeName: cfg.storeName,
          tagline: cfg.tagline || '',
          primaryColor: cfg.primaryColor,
          whatsappOrderPhone: cfg.whatsappOrderPhone,
          deliveryFeeMinor: cfg.deliveryFeeMinor,
          pickupEnabled: cfg.pickupEnabled,
          deliveryEnabled: cfg.deliveryEnabled,
          defaultBranchId: cfg.defaultBranchId,
          publishedCatalog: cfg.publishedCatalog || [],
        };
        if (!cancelled) {
          setStorefront(payload);
          if (!payload.pickupEnabled && payload.deliveryEnabled) {
            setFulfillmentType('delivery');
          }
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setOfflineNotice(
            err instanceof Error ? err.message : 'Unable to load storefront catalog.'
          );
          setLoading(false);
        }
      }
    }

    void loadStorefront();
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  const sym = storefront?.currencySymbol || 'GH₵';
  const brandColor = safeHexColor(storefront?.primaryColor);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of storefront?.publishedCatalog || []) {
      if (item.categoryName) set.add(item.categoryName);
    }
    return ['all', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [storefront?.publishedCatalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return (storefront?.publishedCatalog || []).filter((item) => {
      const catOk =
        selectedCategory === 'all' || (item.categoryName || '') === selectedCategory;
      const searchOk =
        !q ||
        item.name.toLowerCase().includes(q) ||
        (item.sku || '').toLowerCase().includes(q);
      return catOk && searchOk;
    });
  }, [storefront?.publishedCatalog, searchTerm, selectedCategory]);

  const cartItems = useMemo(() => Object.values(cart), [cart]);

  const subtotalMinor = useMemo(
    () =>
      cartItems.reduce(
        (sum, entry) => sum + entry.item.sellingPriceMinor * entry.quantity,
        0
      ),
    [cartItems]
  );

  const deliveryFeeMinor =
    fulfillmentType === 'delivery' && storefront ? storefront.deliveryFeeMinor : 0;
  const totalMinor = subtotalMinor + deliveryFeeMinor;

  const updateCartQty = (item: StorefrontCatalogItem, delta: number) => {
    setCart((prev) => {
      const existing = prev[item.productId];
      const currentQty = existing ? existing.quantity : 0;
      const maxQty = item.availableQty > 0 ? item.availableQty : 999;
      const nextQty = Math.min(maxQty, currentQty + delta);
      if (nextQty <= 0) {
        const clone = { ...prev };
        delete clone[item.productId];
        return clone;
      }
      return {
        ...prev,
        [item.productId]: { item, quantity: nextQty },
      };
    });
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storefront || cartItems.length === 0) return;
    if (customerName.trim().length < 2) {
      setSubmitError('Please enter your full name.');
      return;
    }
    if (customerPhone.trim().length < 7) {
      setSubmitError('Please enter a valid phone / WhatsApp number.');
      return;
    }
    if (fulfillmentType === 'delivery' && !deliveryAddress.trim()) {
      setSubmitError('Please provide a delivery address.');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);

    const orderItems = cartItems.map((entry) => ({
      productId: entry.item.productId,
      productName: entry.item.name,
      sku: entry.item.sku,
      quantity: entry.quantity,
      unitPriceMinor: entry.item.sellingPriceMinor,
      lineTotalMinor: entry.item.sellingPriceMinor * entry.quantity,
    }));

    try {
      let result: { orderId: string; orderNumber: string };
      try {
        result = await apiRequest<{ orderId: string; orderNumber: string }>(
          `/api/public/shop/${encodeURIComponent(storefront.organizationId)}/orders`,
          {
            method: 'POST',
            body: JSON.stringify({
              customerName: customerName.trim(),
              customerPhone: customerPhone.trim(),
              customerEmail: customerEmail.trim() || undefined,
              fulfillmentType,
              deliveryAddress:
                fulfillmentType === 'delivery' ? deliveryAddress.trim() : undefined,
              notes: notes.trim() || undefined,
              items: orderItems.map((i) => ({
                productId: i.productId,
                quantity: i.quantity,
              })),
            }),
          }
        );
      } catch (err) {
        if (!isBackendFallbackError(err)) throw err;
        result = await submitPublicStorefrontOrder({
          organizationId: storefront.organizationId,
          branchId: storefront.defaultBranchId,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim() || undefined,
          fulfillmentType,
          deliveryAddress:
            fulfillmentType === 'delivery' ? deliveryAddress.trim() : undefined,
          notes: notes.trim() || undefined,
          items: orderItems,
          subtotalMinor,
          deliveryFeeMinor,
          totalMinor,
        });
      }

      const placedOrder: StorefrontOrder = {
        orderId: result.orderId,
        orderNumber: result.orderNumber,
        organizationId: storefront.organizationId,
        branchId: storefront.defaultBranchId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: customerEmail.trim() || undefined,
        fulfillmentType,
        deliveryAddress:
          fulfillmentType === 'delivery' ? deliveryAddress.trim() : undefined,
        notes: notes.trim() || undefined,
        items: orderItems,
        subtotalMinor,
        deliveryFeeMinor,
        totalMinor,
        status: 'pending',
      };

      setConfirmedOrder(placedOrder);
      setCart({});
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to submit order. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-5 text-sm font-medium text-slate-600 dark:text-slate-300">
          Loading online storefront catalog...
        </div>
      </div>
    );
  }

  if (!storefront || offlineNotice) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
          <Store className="w-10 h-10 text-slate-400 mx-auto mb-3" />
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Storefront Unavailable
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
            {offlineNotice || 'This business has not published an online catalog yet.'}
          </p>
        </div>
      </div>
    );
  }

  const merchantPhoneDigits = sanitizeWhatsAppPhone(storefront.whatsappOrderPhone);
  const waConfirmUrl = confirmedOrder
    ? buildWhatsAppUrl(
        merchantPhoneDigits,
        buildStorefrontOrderWhatsAppMessage({
          storeName: storefront.storeName,
          currencySymbol: sym,
          order: confirmedOrder,
        })
      )
    : '#';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header
        className="text-white shadow-sm"
        style={{ backgroundColor: brandColor }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <ShoppingBag className="w-6 h-6" />
              <h1 className="text-xl font-bold tracking-tight">{storefront.storeName}</h1>
            </div>
            {storefront.tagline && (
              <p className="text-sm text-white/90 mt-1">{storefront.tagline}</p>
            )}
          </div>
          <div className="flex items-center gap-3 text-xs font-medium">
            {storefront.pickupEnabled && (
              <span className="inline-flex items-center gap-1.5 bg-white/15 px-2.5 py-1.5 rounded-md">
                <MapPin className="w-3.5 h-3.5" /> Store Pickup
              </span>
            )}
            {storefront.deliveryEnabled && (
              <span className="inline-flex items-center gap-1.5 bg-white/15 px-2.5 py-1.5 rounded-md">
                <Truck className="w-3.5 h-3.5" /> Delivery ({formatMoney(storefront.deliveryFeeMinor, sym)})
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search products by name or SKU..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-800"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'all' ? 'All Categories' : cat}
                </option>
              ))}
            </select>
          </div>

          {filteredCatalog.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
              No products match your search criteria.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredCatalog.map((item) => {
                const inCart = cart[item.productId]?.quantity || 0;
                const outOfStock = item.availableQty <= 0;
                return (
                  <div
                    key={item.productId}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          <Package className="w-3 h-3" />
                          {item.categoryName || 'Catalog'}
                        </span>
                        <span
                          className={`text-[11px] font-mono tabular-nums px-2 py-0.5 rounded ${
                            outOfStock
                              ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                              : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {outOfStock ? 'Out of stock' : `${item.availableQty} in stock`}
                        </span>
                      </div>
                      <h2 className="font-semibold text-slate-900 dark:text-slate-100 mt-2.5 text-sm leading-snug">
                        {item.name}
                      </h2>
                      {item.sku && (
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                          SKU: {item.sku}
                        </p>
                      )}
                    </div>

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                      <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatMoney(item.sellingPriceMinor, sym)}
                      </span>

                      {inCart > 0 ? (
                        <div className="inline-flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 rounded-lg p-1">
                          <button
                            type="button"
                            onClick={() => updateCartQty(item, -1)}
                            className="p-1 rounded hover:bg-white dark:hover:bg-slate-700"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-2 text-xs font-mono font-bold tabular-nums">
                            {inCart}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateCartQty(item, 1)}
                            disabled={inCart >= item.availableQty}
                            className="p-1 rounded hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={outOfStock}
                          onClick={() => updateCartQty(item, 1)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-40"
                          style={{ backgroundColor: brandColor }}
                        >
                          Add to Bag
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <aside className="lg:col-span-4 space-y-4">
          {confirmedOrder && (
            <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-5 space-y-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <h3 className="font-bold text-sm text-emerald-900 dark:text-emerald-200">
                    Order Placed: {confirmedOrder.orderNumber}
                  </h3>
                  <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
                    Thank you, {confirmedOrder.customerName}. Total due:{' '}
                    <span className="font-mono font-bold">
                      {formatMoney(confirmedOrder.totalMinor, sym)}
                    </span>
                  </p>
                </div>
              </div>
              {merchantPhoneDigits && (
                <a
                  href={waConfirmUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <MessageCircle className="w-4 h-4" />
                  Send Order via WhatsApp
                </a>
              )}
              <button
                type="button"
                onClick={() => setConfirmedOrder(null)}
                className="w-full text-xs font-medium text-emerald-700 dark:text-emerald-300 underline"
              >
                Start a New Order
              </button>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm flex items-center gap-2">
                <ShoppingCart className="w-4 h-4" />
                Your Bag ({cartItems.reduce((s, c) => s + c.quantity, 0)})
              </h2>
              {cartItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart({})}
                  className="text-xs text-rose-600 hover:underline inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear
                </button>
              )}
            </div>

            {cartItems.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                Select products from the catalog to place an order.
              </p>
            ) : (
              <>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                  {cartItems.map(({ item, quantity }) => (
                    <div
                      key={item.productId}
                      className="py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium truncate">{item.name}</p>
                        <p className="text-slate-500 font-mono tabular-nums">
                          {quantity} × {formatMoney(item.sellingPriceMinor, sym)}
                        </p>
                      </div>
                      <span className="font-mono font-semibold tabular-nums">
                        {formatMoney(item.sellingPriceMinor * quantity, sym)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Subtotal</span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(subtotalMinor, sym)}
                    </span>
                  </div>
                  {fulfillmentType === 'delivery' && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                      <span>Delivery Fee</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(deliveryFeeMinor, sym)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-sm pt-1 border-t border-slate-100 dark:border-slate-800">
                    <span>Total</span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(totalMinor, sym)}
                    </span>
                  </div>
                </div>

                <form onSubmit={handleCheckout} className="space-y-3 pt-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Ama Mensah"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      Phone / WhatsApp *
                    </label>
                    <input
                      type="tel"
                      required
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="024 000 0000"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Email (optional)</label>
                    <input
                      type="email"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="customer@example.com"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                    />
                  </div>

                  {(storefront.pickupEnabled || storefront.deliveryEnabled) && (
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        Fulfillment Method
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        {storefront.pickupEnabled && (
                          <button
                            type="button"
                            onClick={() => setFulfillmentType('pickup')}
                            className={`py-2 px-3 rounded-lg text-xs font-semibold border ${
                              fulfillmentType === 'pickup'
                                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                : 'border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            Store Pickup
                          </button>
                        )}
                        {storefront.deliveryEnabled && (
                          <button
                            type="button"
                            onClick={() => setFulfillmentType('delivery')}
                            className={`py-2 px-3 rounded-lg text-xs font-semibold border ${
                              fulfillmentType === 'delivery'
                                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                : 'border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            Delivery
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {fulfillmentType === 'delivery' && (
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        Delivery Address *
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="Digital address / street / landmark..."
                        className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium mb-1">Order Notes</label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Preferred pickup time or delivery instructions"
                      className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                    />
                  </div>

                  {submitError && (
                    <p className="text-xs text-rose-600 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg p-2.5">
                      {submitError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 rounded-lg text-sm font-semibold text-white disabled:opacity-50"
                    style={{ backgroundColor: brandColor }}
                  >
                    {submitting
                      ? 'Submitting Order...'
                      : `Place Order (${formatMoney(totalMinor, sym)})`}
                  </button>
                </form>
              </>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
