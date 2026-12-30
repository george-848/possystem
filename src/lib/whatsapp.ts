import type { CrmQuote, Quotation, Sale, SaleItem, StorefrontOrder } from '../types/pos';
import { formatMoney } from './money';
import {
  formatPaymentMethodLabel,
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
} from './paymentBreakdown';

export const DEFAULT_WHATSAPP_TEMPLATES = {
  receipt: [
    '*{{businessName}}*',
    '{{branchLine}}',
    'Receipt #: {{receiptNumber}}',
    'Customer: {{customerName}}',
    '',
    '*Items:*',
    '{{items}}',
    '',
    'Subtotal: {{subtotal}}',
    '{{discountLine}}',
    '{{loyaltyLine}}',
    '{{taxLine}}',
    '*Total: {{total}}*',
    '{{storeCreditLine}}',
    '{{creditBalanceLine}}',
    'Method: {{paymentMethod}}',
    '',
    '{{footer}}',
    '{{businessPhoneLine}}',
  ].join('\n'),

  quote: [
    '*Quotation {{quoteNumber}}* — {{businessName}}',
    'Prepared for: {{customerName}}',
    'Valid until: {{validUntil}}',
    '',
    '*Line Items:*',
    '{{items}}',
    '',
    '*Estimated Total: {{total}}*',
    '{{notesLine}}',
    '{{businessPhoneLine}}',
  ].join('\n'),

  order: [
    '*Order {{orderNumber}}* — {{businessName}}',
    'Customer: {{customerName}} ({{customerPhone}})',
    'Fulfillment: {{fulfillmentType}}',
    '{{addressLine}}',
    '',
    '{{items}}',
    '',
    '*Total: {{total}}*',
    '{{businessPhoneLine}}',
  ].join('\n'),

  debtReminder: [
    'Hello {{customerName}},',
    'This is a friendly reminder from *{{businessName}}* regarding your open balance of *{{balance}}*.',
    'Please reach out if you have any questions or would like to arrange payment.',
    '{{businessPhoneLine}}',
    'Thank you!',
  ].join('\n'),
} as const;

export const WHATSAPP_TEMPLATE_VARIABLES = {
  receipt: [
    'businessName',
    'branchLine',
    'receiptNumber',
    'customerName',
    'items',
    'subtotal',
    'discountLine',
    'loyaltyLine',
    'taxLine',
    'total',
    'storeCreditLine',
    'creditBalanceLine',
    'paymentMethod',
    'footer',
    'businessPhoneLine',
  ],
  quote: [
    'businessName',
    'quoteNumber',
    'customerName',
    'validUntil',
    'items',
    'total',
    'notesLine',
    'businessPhoneLine',
  ],
  order: [
    'businessName',
    'orderNumber',
    'customerName',
    'customerPhone',
    'fulfillmentType',
    'addressLine',
    'items',
    'total',
    'businessPhoneLine',
  ],
  debtReminder: [
    'businessName',
    'customerName',
    'balance',
    'businessPhoneLine',
  ],
} as const;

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

export function renderWhatsAppTemplate(
  template: string,
  variables: Record<string, string | undefined>
): string {
  const replaced = template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const val = variables[key];
    return val !== undefined ? val : '';
  });

  // Remove empty standalone lines produced by optional variables while keeping intentional paragraph breaks
  const lines = replaced.split(/\r?\n/);
  const cleaned: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (cleaned.length > 0 && cleaned[cleaned.length - 1] !== '') {
        cleaned.push('');
      }
      continue;
    }
    cleaned.push(line);
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1] === '') {
    cleaned.pop();
  }
  return cleaned.join('\n');
}

export function buildReceiptWhatsAppMessage(params: {
  businessName: string;
  branchName?: string;
  currencySymbol: string;
  sale: Sale;
  items: SaleItem[];
  footer?: string;
  businessPhone?: string;
  template?: string;
}): string {
  const itemsBlock = params.items
    .map(
      (i) =>
        `• ${i.productName} x${i.quantity} — ${formatMoney(i.lineTotalMinor, params.currencySymbol)}`
    )
    .join('\n');

  const tpl = params.template?.trim() || DEFAULT_WHATSAPP_TEMPLATES.receipt;
  return renderWhatsAppTemplate(tpl, {
    businessName: params.businessName,
    branchLine: params.branchName ? `Branch: ${params.branchName}` : '',
    receiptNumber: params.sale.transactionNumber,
    customerName: params.sale.customerName || 'Walk-in Customer',
    items: itemsBlock,
    subtotal: formatMoney(params.sale.subtotalMinor, params.currencySymbol),
    discountLine:
      params.sale.discountMinor > 0
        ? `Discount: -${formatMoney(params.sale.discountMinor, params.currencySymbol)}`
        : '',
    loyaltyLine:
      params.sale.loyaltyDiscountMinor && params.sale.loyaltyDiscountMinor > 0
        ? `Loyalty Redeemed (${params.sale.loyaltyPointsUsed || 0} pts): -${formatMoney(params.sale.loyaltyDiscountMinor, params.currencySymbol)}`
        : '',
    taxLine:
      params.sale.taxMinor > 0
        ? `Tax: ${formatMoney(params.sale.taxMinor, params.currencySymbol)}`
        : '',
    total: formatMoney(params.sale.totalMinor, params.currencySymbol),
    storeCreditLine:
      params.sale.storeCreditUsedMinor && params.sale.storeCreditUsedMinor > 0
        ? `Store Credit Applied: ${formatMoney(params.sale.storeCreditUsedMinor, params.currencySymbol)}`
        : '',
    creditBalanceLine:
      params.sale.creditBalanceMinor && params.sale.creditBalanceMinor > 0
        ? `Balance On Credit: ${formatMoney(params.sale.creditBalanceMinor, params.currencySymbol)}`
        : '',
    paymentMethod: (() => {
      const summary = formatSalePaymentSummary(params.sale, undefined, {
        uppercase: true,
        includeSplitPrefix: true,
      });
      const breakdown = getSalePaymentBreakdown(params.sale);
      if (breakdown.length <= 1) return summary;
      const details = breakdown
        .map(
          (e) =>
            `${formatPaymentMethodLabel(e.method)}${e.reference ? ` (${e.reference})` : ''}: ${formatMoney(e.amountMinor, params.currencySymbol)}`
        )
        .join(', ');
      return `${summary} (${details})`;
    })(),
    footer: params.footer || 'Thank you for shopping with us!',
    businessPhoneLine: params.businessPhone ? `WhatsApp: ${params.businessPhone}` : '',
  });
}

export function buildQuoteWhatsAppMessage(params: {
  businessName: string;
  currencySymbol: string;
  quote: CrmQuote;
  businessPhone?: string;
  template?: string;
}): string {
  const itemsBlock = params.quote.items
    .map(
      (i) =>
        `• ${i.description} x${i.quantity} @ ${formatMoney(i.unitPriceMinor, params.currencySymbol)} = ${formatMoney(i.lineTotalMinor, params.currencySymbol)}`
    )
    .join('\n');

  const tpl = params.template?.trim() || DEFAULT_WHATSAPP_TEMPLATES.quote;
  return renderWhatsAppTemplate(tpl, {
    businessName: params.businessName,
    quoteNumber: params.quote.quoteNumber,
    customerName: params.quote.customerName,
    validUntil: params.quote.validUntil,
    items: itemsBlock,
    total: formatMoney(params.quote.totalMinor, params.currencySymbol),
    notesLine: params.quote.notes ? `Notes: ${params.quote.notes}` : '',
    businessPhoneLine: params.businessPhone ? `WhatsApp: ${params.businessPhone}` : '',
  });
}

export function buildProformaQuoteWhatsAppMessage(params: {
  businessName: string;
  currencySymbol: string;
  quotation: Quotation;
  businessPhone?: string;
  template?: string;
}): string {
  const itemsBlock = params.quotation.items
    .map(
      (it) =>
        `• ${it.productName} (${it.quantity} ${it.unitCode || 'PCS'}) — ${formatMoney(it.lineTotalMinor, params.currencySymbol)}`
    )
    .join('\n');

  const tpl = params.template?.trim() || DEFAULT_WHATSAPP_TEMPLATES.quote;
  return renderWhatsAppTemplate(tpl, {
    businessName: params.businessName,
    quoteNumber: params.quotation.quoteNumber,
    customerName: params.quotation.customerName,
    validUntil: params.quotation.validUntil,
    items: itemsBlock,
    total: formatMoney(params.quotation.totalMinor, params.currencySymbol),
    notesLine: params.quotation.notes ? `Notes: ${params.quotation.notes}` : '',
    businessPhoneLine: params.businessPhone ? `WhatsApp: ${params.businessPhone}` : '',
  });
}

export function buildStorefrontOrderWhatsAppMessage(params: {
  storeName: string;
  currencySymbol: string;
  order: StorefrontOrder;
  businessPhone?: string;
  template?: string;
}): string {
  const itemsBlock = params.order.items
    .map(
      (i) =>
        `• ${i.productName} x${i.quantity} — ${formatMoney(i.lineTotalMinor, params.currencySymbol)}`
    )
    .join('\n');

  const tpl = params.template?.trim() || DEFAULT_WHATSAPP_TEMPLATES.order;
  return renderWhatsAppTemplate(tpl, {
    businessName: params.storeName,
    orderNumber: params.order.orderNumber,
    customerName: params.order.customerName,
    customerPhone: params.order.customerPhone,
    fulfillmentType: params.order.fulfillmentType.toUpperCase(),
    addressLine: params.order.deliveryAddress ? `Address: ${params.order.deliveryAddress}` : '',
    items: itemsBlock,
    total: formatMoney(params.order.totalMinor, params.currencySymbol),
    businessPhoneLine: params.businessPhone ? `WhatsApp: ${params.businessPhone}` : '',
  });
}

export function buildDebtReminderWhatsAppMessage(params: {
  businessName: string;
  customerName: string;
  balanceFormatted: string;
  businessPhone?: string;
  template?: string;
}): string {
  const tpl = params.template?.trim() || DEFAULT_WHATSAPP_TEMPLATES.debtReminder;
  return renderWhatsAppTemplate(tpl, {
    businessName: params.businessName,
    customerName: params.customerName,
    balance: params.balanceFormatted,
    businessPhoneLine: params.businessPhone ? `Questions? WhatsApp: ${params.businessPhone}` : '',
  });
}
