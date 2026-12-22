import React, { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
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
import { PageSkeleton } from '../components/PageSkeleton';
import {
  loadStorefrontEnhancements,
  resolveDeliveryZoneFee,
} from '../lib/extensionsStore';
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
  return '#2563EB';
}

export default function PublicShopPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [searchParams] = useSearchParams();
  const trackParam = (searchParams.get('track') || '').trim().toUpperCase();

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
  const [selectedZoneId, setSelectedZoneId] = useState('');
  const [promoOrGiftCode, setPromoOrGiftCode] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<StorefrontOrder | null>(null);

  const enhancements = useMemo(
    () => (orgId ? loadStorefrontEnhancements(orgId) : null),
    [orgId]
  );

  const trackedDispatch = useMemo(() => {
    if (!trackParam || !enhancements) return null;
    const match = Object.entries(enhancements.orderDispatchByOrderId).find(
      ([, info]) => info.trackingCode?.toUpperCase() === trackParam
    );
    return match ? { orderId: match[0], ...match[1] } : null;
  }, [trackParam, enhancements]);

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

  const deliveryZones = enhancements?.deliveryZones || [];
  const activeZone =
    deliveryZones.find((z) => z.zoneId === selectedZoneId) ||
    (deliveryZones.length > 0 ? deliveryZones[0] : null);

  const deliveryFeeMinor =
    fulfillmentType === 'delivery' && storefront
      ? resolveDeliveryZoneFee(storefront.deliveryFeeMinor, subtotalMinor, activeZone)
      : 0;
  const totalMinor = subtotalMinor + deliveryFeeMinor;

  const updateCartQty = (item: StorefrontCatalogItem, delta: number) => {
    setCart((prev) => {
      const existing = prev[item.productId];
      const currentQty = existing ? existing.quantity : 0;
      const isTracked = item.trackInventory !== false;
      const maxQty = isTracked ? (item.availableQty > 0 ? item.availableQty : 999) : 999;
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

    const extraNotes = [
      fulfillmentType === 'delivery' && activeZone
        ? `Zone: ${activeZone.name} (${activeZone.etaMinutes})`
        : '',
      promoOrGiftCode.trim() ? `Promo/Gift Card: ${promoOrGiftCode.trim().toUpperCase()}` : '',
      paymentReference.trim() ? `Payment Ref: ${paymentReference.trim()}` : '',
      notes.trim(),
    ]
      .filter(Boolean)
      .join(' | ');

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
              notes: extraNotes || undefined,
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
          notes: extraNotes || undefined,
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
      <div className="min-h-screen bg-[#F4F5F6] dark:bg-[#101214] p-4 sm:p-6">
        <div className="max-w-7xl mx-auto">
          <PageSkeleton
            mode="content"
            variant="pos"
            label="Loading online storefront catalog..."
          />
        </div>
      </div>
    );
  }

  if (!storefront || offlineNotice) {
    return (
      <div className="min-h-screen bg-[#F4F5F6] dark:bg-[#101214] flex items-center justify-center p-6">
        <div className="max-w-md w-full api-glass-card enterprise-modal-in p-8 text-center group">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm shadow-blue-600/25 flex items-center justify-center mx-auto mb-3">
            <Store className="w-6 h-6 enterprise-swing" />
          </div>
          <h1 className="text-lg font-bold text-[#172033] dark:text-white">
            Storefront Unavailable
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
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
    <div className="min-h-screen bg-[#F4F5F6] dark:bg-[#101214] text-[#0F172A] dark:text-white pb-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 space-y-4">
        {/* Crisp Header */}
        <header className="api-glass-header rounded-2xl px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
          <div className="group flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-teal-500 text-white shadow-sm shadow-blue-600/25 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4 h-4 enterprise-swing" />
            </span>
            <span className="font-bold text-sm tracking-tight text-[#172033] dark:text-white truncate">
              {storefront.storeName}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold">
            {storefront.pickupEnabled && (
              <span className="group api-pill-btn px-3.5 py-1.5 text-[#172033] dark:text-white">
                <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 enterprise-swing" />
                <span className="hidden sm:inline">Store Pickup</span>
              </span>
            )}
            {storefront.deliveryEnabled && (
              <span className="group api-pill-btn px-3.5 py-1.5 text-[#172033] dark:text-white">
                <Truck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 enterprise-swing" />
                <span>Delivery ({formatMoney(storefront.deliveryFeeMinor, sym)})</span>
              </span>
            )}
          </div>
        </header>

        {/* Enterprise Navy Hero Showcase Banner */}
        <section
          className="api-hero-card p-5 sm:p-7"
          style={
            brandColor !== '#2563EB'
              ? { background: `linear-gradient(140deg, ${brandColor} 0%, #14243A 100%)` }
              : undefined
          }
        >
          <div className="max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              {storefront.storeName}
            </h1>
            <p className="text-sm sm:text-base font-medium text-white/90 mt-1">
              {storefront.tagline || 'Fast, Reliable Storefront Ordering & Direct Fulfilment'}
            </p>
            <div className="mt-4 pt-3.5 border-t border-white/20 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-white/90">
              {storefront.pickupEnabled && <span>Store pickup ready</span>}
              {storefront.deliveryEnabled && (
                <span>Delivery ({formatMoney(storefront.deliveryFeeMinor, sym)})</span>
              )}
              <span>{storefront.publishedCatalog.length} catalog products</span>
            </div>
          </div>
        </section>

        {trackParam && (
          <div className="api-glass-card p-4 border-l-4 border-[#2563EB] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <p className="font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-[#2563EB]" />
                Order Tracking Lookup: <span className="font-mono">{trackParam}</span>
              </p>
              {trackedDispatch ? (
                <p className="text-slate-600 dark:text-slate-300">
                  Dispatch assigned{trackedDispatch.riderName ? ` to ${trackedDispatch.riderName}` : ''}
                  {trackedDispatch.riderPhone ? ` (${trackedDispatch.riderPhone})` : ''}. Last updated{' '}
                  {new Date(trackedDispatch.updatedAtIso).toLocaleString()}.
                </p>
              ) : (
                <p className="text-slate-600 dark:text-slate-400">
                  Order tracking reference received. Contact the store on WhatsApp for real-time rider status.
                </p>
              )}
            </div>
            {merchantPhoneDigits && (
              <a
                href={buildWhatsAppUrl(
                  merchantPhoneDigits,
                  `Hello ${storefront.storeName}, please share status for tracking code ${trackParam}.`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Ask Store
              </a>
            )}
          </div>
        )}
      </div>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-4">
          <div className="text-center sm:text-left">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
              CHOOSE YOUR ITEMS
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Select products below to add them to your order bag
            </p>
          </div>

          <div className="api-glass-card p-3 flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search products by name or SKU..."
                className="w-full pl-10 pr-4 py-2 text-sm rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-4 py-2 text-sm font-medium rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'all' ? 'All Categories' : cat}
                </option>
              ))}
            </select>
          </div>

          {filteredCatalog.length === 0 ? (
            <div className="api-glass-card p-10 text-center text-sm text-slate-600 dark:text-slate-400">
              No products match your search criteria.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredCatalog.map((item) => {
                const inCart = cart[item.productId]?.quantity || 0;
                const isTracked = item.trackInventory !== false;
                const outOfStock = isTracked && item.availableQty <= 0;
                return (
                  <div
                    key={item.productId}
                    className="api-glass-card corp-card-hover group p-4 flex flex-col justify-between gap-3.5 relative text-center"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[11px] font-mono font-semibold tabular-nums px-2.5 py-0.5 rounded-full ${
                          !isTracked
                            ? 'bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                            : outOfStock
                              ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                              : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                        }`}
                      >
                        {!isTracked ? 'Available' : outOfStock ? 'Out of stock' : `${item.availableQty} in stock`}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#E2E8F0] dark:bg-slate-800 text-slate-800 dark:text-slate-300">
                        {item.categoryName || 'Catalog'}
                      </span>
                    </div>

                    <div className="flex flex-col items-center">
                      <div className="api-medallion w-14 h-14 mb-2.5 text-[#2563EB] dark:text-blue-400">
                        <Package className="w-6 h-6" />
                      </div>
                      <h2 className="font-bold text-[#172033] dark:text-white text-sm leading-snug">
                        {item.name}
                      </h2>
                      {item.sku && (
                        <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5">
                          SKU: {item.sku}
                        </p>
                      )}
                      <p className="text-base font-extrabold font-mono tabular-nums text-[#2563EB] dark:text-blue-400 mt-2">
                        {formatMoney(item.sellingPriceMinor, sym)}
                      </p>
                    </div>

                    <div className="pt-1 flex items-center justify-center">
                      {inCart > 0 ? (
                        <div className="inline-flex items-center gap-2 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-700 rounded-xl p-1 shadow-xs">
                          <button
                            type="button"
                            onClick={() => updateCartQty(item, -1)}
                            className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:bg-[#EFF6FF] dark:hover:bg-slate-800"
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
                            disabled={isTracked && inCart >= item.availableQty}
                            className="w-7 h-7 rounded-lg inline-flex items-center justify-center hover:bg-[#EFF6FF] dark:hover:bg-slate-800 disabled:opacity-40"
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
                          className="api-pill-btn w-full py-2 px-4 text-xs font-semibold text-[#172033] dark:text-white disabled:opacity-40"
                        >
                          <span>Add to Bag</span>
                          <span>→</span>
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

          <div className="api-glass-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm flex items-center gap-2 text-[#172033] dark:text-white">
                <span className="api-medallion w-7 h-7 text-[#2563EB] dark:text-blue-400">
                  <ShoppingCart className="w-3.5 h-3.5" />
                </span>
                Your Bag ({cartItems.reduce((s, c) => s + c.quantity, 0)})
              </h2>
              {cartItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart({})}
                  className="text-xs font-semibold text-rose-600 hover:underline inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear
                </button>
              )}
            </div>

            {cartItems.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center border border-dashed border-[#E2E8F0] dark:border-slate-700 rounded-2xl">
                Select products from the catalog to place an order.
              </p>
            ) : (
              <>
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-60 overflow-y-auto">
                  {cartItems.map(({ item, quantity }) => (
                    <div
                      key={item.productId}
                      className="py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate text-[#172033] dark:text-white">{item.name}</p>
                        <p className="text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                          {quantity} × {formatMoney(item.sellingPriceMinor, sym)}
                        </p>
                      </div>
                      <span className="font-mono font-semibold tabular-nums">
                        {formatMoney(item.sellingPriceMinor * quantity, sym)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="pt-3 border-t border-[#E2E8F0] dark:border-slate-800 space-y-1.5 text-xs">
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
                  <div className="flex justify-between font-bold text-sm pt-1 border-t border-[#E2E8F0] dark:border-slate-800">
                    <span>Total</span>
                    <span className="font-mono tabular-nums text-[#2563EB] dark:text-blue-400">
                      {formatMoney(totalMinor, sym)}
                    </span>
                  </div>
                </div>

                <form onSubmit={handleCheckout} className="space-y-3 pt-2">
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Ama Mensah"
                      className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                      Phone / WhatsApp *
                    </label>
                    <input
                      type="tel"
                      required
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="024 000 0000"
                      className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">Email (optional)</label>
                    <input
                      type="email"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="customer@example.com"
                      className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  {(storefront.pickupEnabled || storefront.deliveryEnabled) && (
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                        Fulfillment Method
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        {storefront.pickupEnabled && (
                          <button
                            type="button"
                            onClick={() => setFulfillmentType('pickup')}
                            className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                              fulfillmentType === 'pickup'
                                ? 'border-[#2563EB] bg-[#EFF6FF] dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300'
                                : 'border-[#E2E8F0] dark:border-slate-700'
                            }`}
                          >
                            Store Pickup
                          </button>
                        )}
                        {storefront.deliveryEnabled && (
                          <button
                            type="button"
                            onClick={() => setFulfillmentType('delivery')}
                            className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                              fulfillmentType === 'delivery'
                                ? 'border-[#2563EB] bg-[#EFF6FF] dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300'
                                : 'border-[#E2E8F0] dark:border-slate-700'
                            }`}
                          >
                            Delivery
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {fulfillmentType === 'delivery' && (
                    <>
                      {deliveryZones.length > 0 && (
                        <div>
                          <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                            Delivery Zone
                          </label>
                          <select
                            value={activeZone?.zoneId || ''}
                            onChange={(e) => setSelectedZoneId(e.target.value)}
                            className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                          >
                            {deliveryZones.map((z) => (
                              <option key={z.zoneId} value={z.zoneId}>
                                {z.name} — {formatMoney(z.feeMinor, sym)} ({z.etaMinutes})
                                {z.freeAboveMinor ? ` · Free ≥ ${formatMoney(z.freeAboveMinor, sym)}` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div>
                        <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                          Delivery Address *
                        </label>
                        <textarea
                          rows={2}
                          required
                          value={deliveryAddress}
                          onChange={(e) => setDeliveryAddress(e.target.value)}
                          placeholder="Digital address / street / landmark..."
                          className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                    </>
                  )}

                  {(enhancements?.allowPromoCodes !== false || enhancements?.allowGiftCards !== false) && (
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                        Promo / Gift Card Code (optional)
                      </label>
                      <input
                        type="text"
                        value={promoOrGiftCode}
                        onChange={(e) => setPromoOrGiftCode(e.target.value.toUpperCase())}
                        placeholder="SAVE10 or GC-XXXX"
                        className="w-full px-3.5 py-2 text-sm font-mono uppercase border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                      MoMo / Paystack Payment Ref {enhancements?.requireOnlinePaymentForDelivery && fulfillmentType === 'delivery' ? '*' : '(optional)'}
                    </label>
                    <input
                      type="text"
                      required={Boolean(enhancements?.requireOnlinePaymentForDelivery && fulfillmentType === 'delivery')}
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder="Transaction or Paystack reference"
                      className="w-full px-3.5 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">Order Notes</label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Preferred pickup time or delivery instructions"
                      className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  {submitError && (
                    <p className="text-xs text-rose-600 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl p-2.5">
                      {submitError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 rounded-xl text-sm font-semibold text-white shadow-sm disabled:opacity-50"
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
