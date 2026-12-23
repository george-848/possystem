import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  MapPin,
  MessageCircle,
  Truck,
} from 'lucide-react';
import { formatMoney } from '../../lib/money';
import {
  buildStorefrontOrderWhatsAppMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from '../../lib/whatsapp';
import type { StorefrontOrder } from '../../types/pos';

export interface ShopOrderConfirmationProps {
  order: StorefrontOrder;
  storeName: string;
  currencySymbol: string;
  whatsappOrderPhone: string;
  onStartNewOrder: () => void;
}

export function ShopOrderConfirmation({
  order,
  storeName,
  currencySymbol,
  whatsappOrderPhone,
  onStartNewOrder,
}: ShopOrderConfirmationProps) {
  const [copied, setCopied] = useState(false);

  const merchantPhoneDigits = sanitizeWhatsAppPhone(whatsappOrderPhone);
  const waMessage = buildStorefrontOrderWhatsAppMessage({
    storeName,
    currencySymbol,
    order,
  });
  const waConfirmUrl = merchantPhoneDigits
    ? buildWhatsAppUrl(merchantPhoneDigits, waMessage)
    : '#';

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(waMessage);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-5 space-y-3.5 shadow-xs">
      <div className="flex items-start gap-2.5">
        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-sm text-emerald-900 dark:text-emerald-200">
            Order Placed: <span className="font-mono">{order.orderNumber}</span>
          </h3>
          <p className="text-xs text-emerald-800/90 dark:text-emerald-300 mt-0.5">
            Thank you, {order.customerName}. Your order has been sent to {storeName}.
          </p>
        </div>
      </div>

      <div className="rounded-xl bg-white/80 dark:bg-[#0B1320]/70 border border-emerald-200/80 dark:border-emerald-800/70 p-3 space-y-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
            {order.fulfillmentType === 'delivery' ? (
              <>
                <Truck className="w-3.5 h-3.5 text-amber-600" />
                Delivery
              </>
            ) : (
              <>
                <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                Store Pickup
              </>
            )}
          </span>
          <span className="font-mono font-bold text-[#172033] dark:text-white">
            {formatMoney(order.totalMinor, currencySymbol)}
          </span>
        </div>

        <ul className="space-y-1 text-[11.5px] text-slate-600 dark:text-slate-300 border-t border-emerald-100 dark:border-emerald-900/60 pt-2">
          {order.items.map((line) => (
            <li key={`${line.productId}-${line.sku}`} className="flex justify-between gap-2">
              <span className="truncate">
                {line.quantity} × {line.productName}
              </span>
              <span className="font-mono tabular-nums shrink-0">
                {formatMoney(line.lineTotalMinor, currencySymbol)}
              </span>
            </li>
          ))}
        </ul>

        {order.deliveryAddress && (
          <p className="text-[11px] text-slate-600 dark:text-slate-400 border-t border-emerald-100 dark:border-emerald-900/60 pt-1.5">
            Address: {order.deliveryAddress}
          </p>
        )}
        {order.notes && (
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            Details: {order.notes}
          </p>
        )}
      </div>

      <div className="space-y-2">
        {merchantPhoneDigits && (
          <a
            href={waConfirmUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors"
          >
            <MessageCircle className="w-4 h-4" />
            Confirm Order on WhatsApp
          </a>
        )}
        <button
          type="button"
          onClick={() => void handleCopySummary()}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white/80 dark:bg-[#0B1320]/60 text-emerald-800 dark:text-emerald-200 text-xs font-semibold hover:bg-white dark:hover:bg-[#0B1320] transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5" />
              Order Summary Copied
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              Copy Order Summary
            </>
          )}
        </button>
      </div>

      <button
        type="button"
        onClick={onStartNewOrder}
        className="w-full text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
      >
        Start a New Order
      </button>
    </div>
  );
}
