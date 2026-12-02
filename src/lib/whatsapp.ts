import type { CrmQuote, Sale, SaleItem, StorefrontOrder } from '../types/pos';
import { formatMoney } from './money';

export function sanitizeWhatsAppPhone(
  rawPhone: string | undefined,
  defaultCountryCode = '233'
): string {
  if (!rawPhone) return '';
  let digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '';
  const cc = defaultCountryCode.replace(/\D/g, '') || '233';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) {
    digits = `${cc}${digits.slice(1)}`;
  }
  return digits.length >= 9 && digits.length <= 15 ? digits : '';
}

export function buildWhatsAppUrl(phoneDigits: string, message: string): string {
  const encoded = encodeURIComponent(message);
  if (!phoneDigits) {
    return `https://wa.me/?text=${encoded}`;
  }
  return `https://wa.me/${phoneDigits}?text=${encoded}`;
}

export function buildReceiptWhatsAppMessage(params: {
  businessName: string;
  branchName?: string;
  currencySymbol: string;
  sale: Sale;
  items: SaleItem[];
  footer?: string;
}): string {
  const lines = [
    `*${params.businessName}*`,
    params.branchName ? `Branch: ${params.branchName}` : null,
    `Receipt #: ${params.sale.transactionNumber}`,
    `Customer: ${params.sale.customerName || 'Walk-in Customer'}`,
    '',
    '*Items:*',
    ...params.items.map(
      (i) =>
        `• ${i.productName} x${i.quantity} — ${formatMoney(i.lineTotalMinor, params.currencySymbol)}`
    ),
    '',
    `Subtotal: ${formatMoney(params.sale.subtotalMinor, params.currencySymbol)}`,
    params.sale.discountMinor > 0
      ? `Discount: -${formatMoney(params.sale.discountMinor, params.currencySymbol)}`
      : null,
    params.sale.loyaltyDiscountMinor && params.sale.loyaltyDiscountMinor > 0
      ? `Loyalty Redeemed (${params.sale.loyaltyPointsUsed || 0} pts): -${formatMoney(params.sale.loyaltyDiscountMinor, params.currencySymbol)}`
      : null,
    params.sale.taxMinor > 0
      ? `Tax: ${formatMoney(params.sale.taxMinor, params.currencySymbol)}`
      : null,
    `*Total: ${formatMoney(params.sale.totalMinor, params.currencySymbol)}*`,
    params.sale.storeCreditUsedMinor && params.sale.storeCreditUsedMinor > 0
      ? `Store Credit Applied: ${formatMoney(params.sale.storeCreditUsedMinor, params.currencySymbol)}`
      : null,
    params.sale.creditBalanceMinor && params.sale.creditBalanceMinor > 0
      ? `Balance On Credit: ${formatMoney(params.sale.creditBalanceMinor, params.currencySymbol)}`
      : null,
    `Method: ${params.sale.paymentMethod.replace('_', ' ').toUpperCase()}`,
    '',
    params.footer || 'Thank you for shopping with us!',
  ].filter(Boolean);

  return lines.join('\n');
}

export function buildQuoteWhatsAppMessage(params: {
  businessName: string;
  currencySymbol: string;
  quote: CrmQuote;
}): string {
  const lines = [
    `*Quotation ${params.quote.quoteNumber}* — ${params.businessName}`,
    `Prepared for: ${params.quote.customerName}`,
    `Valid until: ${params.quote.validUntil}`,
    '',
    '*Line Items:*',
    ...params.quote.items.map(
      (i) =>
        `• ${i.description} x${i.quantity} @ ${formatMoney(i.unitPriceMinor, params.currencySymbol)} = ${formatMoney(i.lineTotalMinor, params.currencySymbol)}`
    ),
    '',
    `*Estimated Total: ${formatMoney(params.quote.totalMinor, params.currencySymbol)}*`,
    params.quote.notes ? `Notes: ${params.quote.notes}` : null,
  ].filter(Boolean);

  return lines.join('\n');
}

export function buildStorefrontOrderWhatsAppMessage(params: {
  storeName: string;
  currencySymbol: string;
  order: StorefrontOrder;
}): string {
  const lines = [
    `*Order ${params.order.orderNumber}* — ${params.storeName}`,
    `Customer: ${params.order.customerName} (${params.order.customerPhone})`,
    `Fulfillment: ${params.order.fulfillmentType.toUpperCase()}`,
    params.order.deliveryAddress ? `Address: ${params.order.deliveryAddress}` : null,
    '',
    ...params.order.items.map(
      (i) =>
        `• ${i.productName} x${i.quantity} — ${formatMoney(i.lineTotalMinor, params.currencySymbol)}`
    ),
    '',
    `*Total: ${formatMoney(params.order.totalMinor, params.currencySymbol)}*`,
  ].filter(Boolean);

  return lines.join('\n');
}
