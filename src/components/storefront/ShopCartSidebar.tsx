import React from 'react';
import { Minus, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import { formatMoney } from '../../lib/money';
import type { StorefrontCatalogItem } from '../../types/pos';
import type { DeliveryZone } from '../../types/extensions';

export interface ShopCartEntry {
  item: StorefrontCatalogItem;
  quantity: number;
}

export interface ShopCartSidebarProps {
  brandColor: string;
  currencySymbol: string;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  allowPromoCodes: boolean;
  allowGiftCards: boolean;
  requireOnlinePaymentForDelivery: boolean;
  deliveryZones: DeliveryZone[];
  activeZone: DeliveryZone | null;
  onSelectZoneId: (zoneId: string) => void;
  cartItems: ShopCartEntry[];
  subtotalMinor: number;
  deliveryFeeMinor: number;
  totalMinor: number;
  onUpdateQty: (item: StorefrontCatalogItem, delta: number) => void;
  onClearCart: () => void;
  customerName: string;
  onCustomerNameChange: (v: string) => void;
  customerPhone: string;
  onCustomerPhoneChange: (v: string) => void;
  customerEmail: string;
  onCustomerEmailChange: (v: string) => void;
  fulfillmentType: 'pickup' | 'delivery';
  onFulfillmentTypeChange: (v: 'pickup' | 'delivery') => void;
  deliveryAddress: string;
  onDeliveryAddressChange: (v: string) => void;
  promoOrGiftCode: string;
  onPromoOrGiftCodeChange: (v: string) => void;
  paymentReference: string;
  onPaymentReferenceChange: (v: string) => void;
  notes: string;
  onNotesChange: (v: string) => void;
  fieldErrors: {
    customerName?: string;
    customerPhone?: string;
    deliveryAddress?: string;
  };
  submitError: string | null;
  submitting: boolean;
  onSubmit: (e: React.FormEvent) => void;
}

export function ShopCartSidebar({
  brandColor,
  currencySymbol,
  pickupEnabled,
  deliveryEnabled,
  allowPromoCodes,
  allowGiftCards,
  requireOnlinePaymentForDelivery,
  deliveryZones,
  activeZone,
  onSelectZoneId,
  cartItems,
  subtotalMinor,
  deliveryFeeMinor,
  totalMinor,
  onUpdateQty,
  onClearCart,
  customerName,
  onCustomerNameChange,
  customerPhone,
  onCustomerPhoneChange,
  customerEmail,
  onCustomerEmailChange,
  fulfillmentType,
  onFulfillmentTypeChange,
  deliveryAddress,
  onDeliveryAddressChange,
  promoOrGiftCode,
  onPromoOrGiftCodeChange,
  paymentReference,
  onPaymentReferenceChange,
  notes,
  onNotesChange,
  fieldErrors,
  submitError,
  submitting,
  onSubmit,
}: ShopCartSidebarProps) {
  const totalQty = cartItems.reduce((s, c) => s + c.quantity, 0);

  return (
    <div id="shop-checkout-panel" className="api-glass-card p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-sm flex items-center gap-2 text-[#172033] dark:text-white">
          <span className="api-medallion w-7 h-7 text-[#2563EB] dark:text-blue-400">
            <ShoppingCart className="w-3.5 h-3.5" />
          </span>
          Your Bag ({totalQty})
        </h2>
        {cartItems.length > 0 && (
          <button
            type="button"
            onClick={onClearCart}
            className="text-xs font-semibold text-rose-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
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
          <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-64 overflow-y-auto pr-0.5">
            {cartItems.map(({ item, quantity }) => {
              const isTracked = item.trackInventory !== false;
              return (
                <div
                  key={item.productId}
                  className="py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold truncate text-[#172033] dark:text-white">
                      {item.name}
                    </p>
                    <p className="text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                      {formatMoney(item.sellingPriceMinor, currencySymbol)} each
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="inline-flex items-center gap-1 bg-white dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-slate-700 rounded-lg p-0.5">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item, -1)}
                        className="w-6 h-6 rounded inline-flex items-center justify-center hover:bg-[#EFF6FF] dark:hover:bg-slate-800 cursor-pointer"
                        aria-label={`Remove one ${item.name}`}
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="min-w-[18px] text-center font-mono font-bold tabular-nums">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item, 1)}
                        disabled={isTracked && quantity >= item.availableQty}
                        className="w-6 h-6 rounded inline-flex items-center justify-center hover:bg-[#EFF6FF] dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                        aria-label={`Add one ${item.name}`}
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="font-mono font-semibold tabular-nums w-16 text-right">
                      {formatMoney(item.sellingPriceMinor * quantity, currencySymbol)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] dark:border-slate-800 space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">
                {formatMoney(subtotalMinor, currencySymbol)}
              </span>
            </div>
            {fulfillmentType === 'delivery' && (
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>
                  Delivery Fee{activeZone ? ` (${activeZone.name})` : ''}
                </span>
                <span className="font-mono tabular-nums">
                  {deliveryFeeMinor === 0
                    ? 'Free'
                    : formatMoney(deliveryFeeMinor, currencySymbol)}
                </span>
              </div>
            )}
            <div className="flex justify-between font-bold text-sm pt-1 border-t border-[#E2E8F0] dark:border-slate-800">
              <span>Total</span>
              <span className="font-mono tabular-nums text-[#2563EB] dark:text-blue-400">
                {formatMoney(totalMinor, currencySymbol)}
              </span>
            </div>
          </div>

          <form onSubmit={onSubmit} noValidate className="space-y-3 pt-2">
            <div>
              <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                Full Name *
              </label>
              <input
                type="text"
                autoComplete="name"
                value={customerName}
                onChange={(e) => onCustomerNameChange(e.target.value)}
                placeholder="Ama Mensah"
                className={`w-full px-3.5 py-2 text-sm border rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB] ${
                  fieldErrors.customerName
                    ? 'border-rose-400 dark:border-rose-600'
                    : 'border-[#E2E8F0] dark:border-slate-700'
                }`}
              />
              {fieldErrors.customerName && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                  {fieldErrors.customerName}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                Phone / WhatsApp *
              </label>
              <input
                type="tel"
                autoComplete="tel"
                value={customerPhone}
                onChange={(e) => onCustomerPhoneChange(e.target.value)}
                placeholder="024 000 0000"
                className={`w-full px-3.5 py-2 text-sm border rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB] ${
                  fieldErrors.customerPhone
                    ? 'border-rose-400 dark:border-rose-600'
                    : 'border-[#E2E8F0] dark:border-slate-700'
                }`}
              />
              {fieldErrors.customerPhone && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                  {fieldErrors.customerPhone}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                Email (optional)
              </label>
              <input
                type="email"
                autoComplete="email"
                value={customerEmail}
                onChange={(e) => onCustomerEmailChange(e.target.value)}
                placeholder="customer@example.com"
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            {(pickupEnabled || deliveryEnabled) && (
              <div>
                <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                  Fulfillment Method
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {pickupEnabled && (
                    <button
                      type="button"
                      onClick={() => onFulfillmentTypeChange('pickup')}
                      className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        fulfillmentType === 'pickup'
                          ? 'border-[#2563EB] bg-[#EFF6FF] dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300'
                          : 'border-[#E2E8F0] dark:border-slate-700'
                      }`}
                    >
                      Store Pickup
                    </button>
                  )}
                  {deliveryEnabled && (
                    <button
                      type="button"
                      onClick={() => onFulfillmentTypeChange('delivery')}
                      className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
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
                      onChange={(e) => onSelectZoneId(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                    >
                      {deliveryZones.map((z) => (
                        <option key={z.zoneId} value={z.zoneId}>
                          {z.name} — {formatMoney(z.feeMinor, currencySymbol)} ({z.etaMinutes})
                          {z.freeAboveMinor
                            ? ` · Free ≥ ${formatMoney(z.freeAboveMinor, currencySymbol)}`
                            : ''}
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
                    autoComplete="street-address"
                    value={deliveryAddress}
                    onChange={(e) => onDeliveryAddressChange(e.target.value)}
                    placeholder="Digital address / street / landmark..."
                    className={`w-full px-3.5 py-2 text-sm border rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB] ${
                      fieldErrors.deliveryAddress
                        ? 'border-rose-400 dark:border-rose-600'
                        : 'border-[#E2E8F0] dark:border-slate-700'
                    }`}
                  />
                  {fieldErrors.deliveryAddress && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                      {fieldErrors.deliveryAddress}
                    </p>
                  )}
                </div>
              </>
            )}

            {(allowPromoCodes || allowGiftCards) && (
              <div>
                <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                  Promo / Gift Card Code (optional)
                </label>
                <input
                  type="text"
                  value={promoOrGiftCode}
                  onChange={(e) => onPromoOrGiftCodeChange(e.target.value.toUpperCase())}
                  placeholder="SAVE10 or GC-XXXX"
                  className="w-full px-3.5 py-2 text-sm font-mono uppercase border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                MoMo / Paystack Payment Ref{' '}
                {requireOnlinePaymentForDelivery && fulfillmentType === 'delivery'
                  ? '*'
                  : '(optional)'}
              </label>
              <input
                type="text"
                required={Boolean(
                  requireOnlinePaymentForDelivery && fulfillmentType === 'delivery'
                )}
                value={paymentReference}
                onChange={(e) => onPaymentReferenceChange(e.target.value)}
                placeholder="Transaction or Paystack reference"
                className="w-full px-3.5 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0F172A] text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-200">
                Order Notes
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => onNotesChange(e.target.value)}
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
              className="w-full py-2.5 rounded-xl text-sm font-semibold text-white shadow-sm disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: brandColor }}
            >
              {submitting
                ? 'Submitting Order...'
                : `Place Order (${formatMoney(totalMinor, currencySymbol)})`}
            </button>
            <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
              After placing your order, you can confirm instantly on WhatsApp.
            </p>
          </form>
        </>
      )}
    </div>
  );
}
