import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import {
  MapPin,
  MessageCircle,
  ShoppingBag,
  ShoppingCart,
  Store,
  Truck,
} from 'lucide-react';
import { PageSkeleton } from '../components/PageSkeleton';
import {
  ShopCartSidebar,
  type ShopCartEntry,
} from '../components/storefront/ShopCartSidebar';
import { ShopOrderConfirmation } from '../components/storefront/ShopOrderConfirmation';
import { ShopProductGrid } from '../components/storefront/ShopProductGrid';
import {
  loadStorefrontEnhancements,
  resolveDeliveryZoneFee,
} from '../lib/extensionsStore';
import { db } from '../lib/firebase';
import { formatMoney } from '../lib/money';
import { buildWhatsAppUrl, sanitizeWhatsAppPhone } from '../lib/whatsapp';
import { apiRequest, isBackendFallbackError } from '../services/auditService';
import { submitPublicStorefrontOrder } from '../services/enterpriseService';
import {
  loadPublicStorefrontSettingsCloud,
  type PublicStorefrontSettingsPayload,
} from '../services/extensionsCloudService';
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
  publicSettings?: PublicStorefrontSettingsPayload | null;
}

interface SavedShopCustomer {
  name?: string;
  phone?: string;
  email?: string;
  address?: string;
}

const SHOP_CUSTOMER_STORAGE_KEY = 'skymaxpos_shop_customer_v1';

function readSavedCustomer(): SavedShopCustomer {
  try {
    const raw = window.localStorage.getItem(SHOP_CUSTOMER_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedShopCustomer;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveCustomer(data: SavedShopCustomer): void {
  try {
    window.localStorage.setItem(SHOP_CUSTOMER_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private browsing errors
  }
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
  const [cart, setCart] = useState<Record<string, ShopCartEntry>>({});

  const initialCustomer = useMemo(() => readSavedCustomer(), []);
  const [customerName, setCustomerName] = useState(initialCustomer.name || '');
  const [customerPhone, setCustomerPhone] = useState(initialCustomer.phone || '');
  const [customerEmail, setCustomerEmail] = useState(initialCustomer.email || '');
  const [fulfillmentType, setFulfillmentType] = useState<'pickup' | 'delivery'>('pickup');
  const [selectedZoneId, setSelectedZoneId] = useState('');
  const [promoOrGiftCode, setPromoOrGiftCode] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState(initialCustomer.address || '');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    customerName?: string;
    customerPhone?: string;
    deliveryAddress?: string;
  }>({});
  const [confirmedOrder, setConfirmedOrder] = useState<StorefrontOrder | null>(null);

  const localFallback = useMemo(
    () => (orgId ? loadStorefrontEnhancements(orgId) : null),
    [orgId]
  );

  const [cloudSettings, setCloudSettings] = useState<PublicStorefrontSettingsPayload | null>(null);

  const enhancements = useMemo(() => {
    if (cloudSettings) {
      return {
        organizationId: orgId || '',
        deliveryZones: cloudSettings.deliveryZones || [],
        allowPromoCodes: cloudSettings.allowPromoCodes,
        allowGiftCards: cloudSettings.allowGiftCards,
        requireOnlinePaymentForDelivery: cloudSettings.requireOnlinePaymentForDelivery,
        orderDispatchByOrderId: {},
      };
    }
    return localFallback;
  }, [cloudSettings, localFallback, orgId]);

  const trackedDispatch = useMemo(() => {
    if (!trackParam) return null;
    const cloudMatch = cloudSettings?.orderTracking?.[trackParam];
    if (cloudMatch) {
      return {
        orderId: cloudMatch.orderNumber,
        trackingCode: trackParam,
        riderName: cloudMatch.riderName,
        zoneName: cloudMatch.zoneName,
        updatedAtIso: cloudMatch.updatedAtIso,
      };
    }
    if (!localFallback) return null;
    const match = Object.entries(localFallback.orderDispatchByOrderId).find(
      ([, info]) => info.trackingCode?.toUpperCase() === trackParam
    );
    return match ? { orderId: match[0], ...match[1] } : null;
  }, [trackParam, cloudSettings, localFallback]);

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
          if (res.storefront.publicSettings) {
            setCloudSettings(res.storefront.publicSettings);
          } else {
            void loadPublicStorefrontSettingsCloud(orgId).then((ps) => {
              if (!cancelled && ps) setCloudSettings(ps);
            });
          }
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
        const [snap, pubSettings] = await Promise.all([
          getDoc(doc(db, 'storefrontConfigs', orgId)),
          loadPublicStorefrontSettingsCloud(orgId),
        ]);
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
          publicSettings: pubSettings,
        };
        if (!cancelled) {
          setStorefront(payload);
          if (pubSettings) setCloudSettings(pubSettings);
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
  const totalCartCount = useMemo(
    () => cartItems.reduce((sum, entry) => sum + entry.quantity, 0),
    [cartItems]
  );
  const cartQuantities = useMemo(() => {
    const map: Record<string, number> = {};
    for (const entry of cartItems) {
      map[entry.item.productId] = entry.quantity;
    }
    return map;
  }, [cartItems]);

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

  const updateCartQty = useCallback((item: StorefrontCatalogItem, delta: number) => {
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
  }, []);

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storefront || cartItems.length === 0) return;

    const nextFieldErrors: {
      customerName?: string;
      customerPhone?: string;
      deliveryAddress?: string;
    } = {};
    if (customerName.trim().length < 2) {
      nextFieldErrors.customerName = 'Please enter your full name.';
    }
    const phoneDigits = sanitizeWhatsAppPhone(customerPhone);
    if (phoneDigits.length < 7) {
      nextFieldErrors.customerPhone = 'Please enter a valid phone / WhatsApp number.';
    }
    if (fulfillmentType === 'delivery' && !deliveryAddress.trim()) {
      nextFieldErrors.deliveryAddress = 'Please provide a delivery address.';
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setSubmitError('Please fix the highlighted checkout details.');
      return;
    }

    setFieldErrors({});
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
      promoOrGiftCode.trim()
        ? `Promo/Gift Card: ${promoOrGiftCode.trim().toUpperCase()}`
        : '',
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

      saveCustomer({
        name: customerName.trim(),
        phone: customerPhone.trim(),
        email: customerEmail.trim(),
        address: deliveryAddress.trim(),
      });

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
        notes: extraNotes || undefined,
        items: orderItems,
        subtotalMinor,
        deliveryFeeMinor,
        totalMinor,
        status: 'pending',
      };

      setConfirmedOrder(placedOrder);
      setCart({});
      setPromoOrGiftCode('');
      setPaymentReference('');
      setNotes('');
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
        <div className="max-w-md w-full bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] enterprise-modal-in p-8 text-center group">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm shadow-blue-600/25 flex items-center justify-center mx-auto mb-3">
            <Store className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-[#0F172A] dark:text-white">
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

  return (
    <div className="min-h-screen bg-[#F4F5F6] dark:bg-[#101214] text-[#0F172A] dark:text-white pb-24 lg:pb-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 space-y-4">
        <header className="bg-white/95 dark:bg-[#0B1320]/95 border-b border-[#DCE4F0] dark:border-slate-800 rounded-2xl px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
          <div className="group flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-teal-500 text-white shadow-sm shadow-blue-600/25 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4 h-4" />
            </span>
            <span className="font-bold text-sm tracking-tight text-[#0F172A] dark:text-white truncate">
              {storefront.storeName}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold">
            {storefront.pickupEnabled && (
              <span className="group inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-1.5 text-[#0F172A] dark:text-white">
                <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="hidden sm:inline">Store Pickup</span>
              </span>
            )}
            {storefront.deliveryEnabled && (
              <span className="group inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-1.5 text-[#0F172A] dark:text-white">
                <Truck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>Delivery ({formatMoney(storefront.deliveryFeeMinor, sym)})</span>
              </span>
            )}
          </div>
        </header>

        <section
          className="bg-gradient-to-br from-[#0F1F38] via-[#162D4E] to-[#1D4ED8] border border-blue-400/25 rounded-2xl text-white shadow-[0_12px_28px_-10px_rgba(15,31,56,0.35)] p-5 sm:p-7"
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
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 border-l-4 border-[#2563EB] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <p className="font-bold text-[#0F172A] dark:text-white flex items-center gap-1.5">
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
        <ShopProductGrid
          categories={categories}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          searchTerm={searchTerm}
          onSearchTermChange={setSearchTerm}
          filteredCatalog={filteredCatalog}
          cartQuantities={cartQuantities}
          onUpdateQty={updateCartQty}
          currencySymbol={sym}
        />

        <aside className="lg:col-span-4 space-y-4">
          {confirmedOrder && (
            <ShopOrderConfirmation
              order={confirmedOrder}
              storeName={storefront.storeName}
              currencySymbol={sym}
              whatsappOrderPhone={storefront.whatsappOrderPhone}
              onStartNewOrder={() => setConfirmedOrder(null)}
            />
          )}

          <ShopCartSidebar
            brandColor={brandColor}
            currencySymbol={sym}
            pickupEnabled={storefront.pickupEnabled}
            deliveryEnabled={storefront.deliveryEnabled}
            allowPromoCodes={enhancements?.allowPromoCodes !== false}
            allowGiftCards={enhancements?.allowGiftCards !== false}
            requireOnlinePaymentForDelivery={Boolean(
              enhancements?.requireOnlinePaymentForDelivery
            )}
            deliveryZones={deliveryZones}
            activeZone={activeZone}
            onSelectZoneId={setSelectedZoneId}
            cartItems={cartItems}
            subtotalMinor={subtotalMinor}
            deliveryFeeMinor={deliveryFeeMinor}
            totalMinor={totalMinor}
            onUpdateQty={updateCartQty}
            onClearCart={() => setCart({})}
            customerName={customerName}
            onCustomerNameChange={(v) => {
              setCustomerName(v);
              if (fieldErrors.customerName) {
                setFieldErrors((prev) => ({ ...prev, customerName: undefined }));
              }
            }}
            customerPhone={customerPhone}
            onCustomerPhoneChange={(v) => {
              setCustomerPhone(v);
              if (fieldErrors.customerPhone) {
                setFieldErrors((prev) => ({ ...prev, customerPhone: undefined }));
              }
            }}
            customerEmail={customerEmail}
            onCustomerEmailChange={setCustomerEmail}
            fulfillmentType={fulfillmentType}
            onFulfillmentTypeChange={setFulfillmentType}
            deliveryAddress={deliveryAddress}
            onDeliveryAddressChange={(v) => {
              setDeliveryAddress(v);
              if (fieldErrors.deliveryAddress) {
                setFieldErrors((prev) => ({ ...prev, deliveryAddress: undefined }));
              }
            }}
            promoOrGiftCode={promoOrGiftCode}
            onPromoOrGiftCodeChange={setPromoOrGiftCode}
            paymentReference={paymentReference}
            onPaymentReferenceChange={setPaymentReference}
            notes={notes}
            onNotesChange={setNotes}
            fieldErrors={fieldErrors}
            submitError={submitError}
            submitting={submitting}
            onSubmit={handleCheckout}
          />
        </aside>
      </main>

      {/* Sticky mobile checkout bar */}
      {totalCartCount > 0 && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 p-3 bg-white/95 dark:bg-[#0B1320]/95 border-t border-[#E2E8F0] dark:border-slate-800 shadow-lg">
          <button
            type="button"
            onClick={() => {
              document
                .getElementById('shop-checkout-panel')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="w-full flex items-center justify-between px-4 py-3 rounded-xl text-white text-sm font-bold shadow-sm cursor-pointer"
            style={{ backgroundColor: brandColor }}
          >
            <span className="inline-flex items-center gap-2">
              <ShoppingCart className="w-4 h-4" />
              View Bag ({totalCartCount})
            </span>
            <span className="tabular-nums">{formatMoney(totalMinor, sym)}</span>
          </button>
        </div>
      )}
    </div>
  );
}
