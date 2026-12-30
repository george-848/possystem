import type {
  PaymentMethod,
  PaymentRecord,
  Sale,
  SalePaymentBreakdownEntry,
  SalePaymentBreakdownMethod,
  TenderMethod,
} from '../types/pos';

const METHOD_DISPLAY_LABELS: Record<string, string> = {
  cash: 'Cash',
  mobile_money: 'Mobile Money',
  card: 'Card',
  bank_transfer: 'Bank Transfer',
  store_credit: 'Store Credit',
  gift_card: 'Gift Card',
  credit: 'Credit',
  split: 'Split',
};

export function formatPaymentMethodLabel(method: string): string {
  const key = (method || '').trim().toLowerCase();
  if (METHOD_DISPLAY_LABELS[key]) {
    return METHOD_DISPLAY_LABELS[key];
  }
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Computes net payment breakdown entries (deducting cash change from cash tenders)
 * matching what is written into the `payments` collection.
 */
export function buildNetPaymentBreakdown(params: {
  tenderEntries: Array<{ method: TenderMethod; amountMinor: number; reference?: string }>;
  changeMinor?: number;
  giftCardUsedMinor?: number;
  giftCardCode?: string;
  creditBalanceMinor?: number;
}): SalePaymentBreakdownEntry[] {
  let remainingChange = Math.max(0, Math.round(params.changeMinor || 0));
  const entries: SalePaymentBreakdownEntry[] = [];

  for (const p of params.tenderEntries) {
    let netAmount = Math.max(0, Math.round(p.amountMinor || 0));
    if (p.method === 'cash' && remainingChange > 0) {
      const deduction = Math.min(netAmount, remainingChange);
      netAmount -= deduction;
      remainingChange -= deduction;
    }
    if (netAmount > 0) {
      const ref = p.reference?.trim();
      entries.push({
        method: p.method,
        amountMinor: netAmount,
        ...(ref ? { reference: ref.slice(0, 120) } : {}),
      });
    }
  }

  const giftCardMinor = Math.max(0, Math.round(params.giftCardUsedMinor || 0));
  if (giftCardMinor > 0) {
    const gcRef = params.giftCardCode?.trim();
    entries.push({
      method: 'gift_card',
      amountMinor: giftCardMinor,
      ...(gcRef ? { reference: gcRef.slice(0, 120) } : {}),
    });
  }

  const creditMinor = Math.max(0, Math.round(params.creditBalanceMinor || 0));
  if (creditMinor > 0) {
    entries.push({
      method: 'credit',
      amountMinor: creditMinor,
    });
  }

  return entries;
}

/**
 * Merges duplicate entries of the same payment method while keeping display order stable.
 */
function mergeBreakdownByMethod(
  entries: SalePaymentBreakdownEntry[]
): SalePaymentBreakdownEntry[] {
  const merged = new Map<SalePaymentBreakdownMethod, SalePaymentBreakdownEntry>();
  for (const entry of entries) {
    const amt = Math.max(0, Math.round(entry.amountMinor || 0));
    if (amt <= 0) continue;
    const existing = merged.get(entry.method);
    if (existing) {
      existing.amountMinor += amt;
      if (!existing.reference && entry.reference) {
        existing.reference = entry.reference;
      }
    } else {
      merged.set(entry.method, {
        method: entry.method,
        amountMinor: amt,
        ...(entry.reference ? { reference: entry.reference } : {}),
      });
    }
  }
  return Array.from(merged.values());
}

/**
 * Returns the itemized net payment breakdown for a sale, preferring the embedded
 * `sale.paymentBreakdown` array, then any loaded `payments` collection fallback
 * records (for older historical split sales), then reconstructing from sale-level fields.
 */
export function getSalePaymentBreakdown(
  sale: Pick<
    Sale,
    | 'paymentMethod'
    | 'paymentBreakdown'
    | 'totalMinor'
    | 'storeCreditUsedMinor'
    | 'giftCardUsedMinor'
    | 'giftCardCode'
    | 'creditBalanceMinor'
  >,
  fallbackPayments?: Array<Pick<PaymentRecord, 'method' | 'amountMinor' | 'reference'>>
): SalePaymentBreakdownEntry[] {
  if (Array.isArray(sale.paymentBreakdown) && sale.paymentBreakdown.length > 0) {
    const valid = sale.paymentBreakdown.filter((e) => e && e.method && e.amountMinor > 0);
    if (valid.length > 0) {
      return valid.map((e) => ({
        method: e.method,
        amountMinor: Math.max(0, Math.round(e.amountMinor)),
        ...(e.reference ? { reference: e.reference } : {}),
      }));
    }
  }

  if (Array.isArray(fallbackPayments) && fallbackPayments.length > 0) {
    const entries: SalePaymentBreakdownEntry[] = [];
    for (const p of fallbackPayments) {
      if (p.method && p.amountMinor > 0) {
        entries.push({
          method: p.method,
          amountMinor: Math.max(0, Math.round(p.amountMinor)),
          ...(p.reference ? { reference: p.reference } : {}),
        });
      }
    }
    const giftCardMinor = Math.max(0, Math.round(sale.giftCardUsedMinor || 0));
    if (giftCardMinor > 0) {
      entries.push({
        method: 'gift_card',
        amountMinor: giftCardMinor,
        ...(sale.giftCardCode ? { reference: sale.giftCardCode } : {}),
      });
    }
    const creditMinor = Math.max(0, Math.round(sale.creditBalanceMinor || 0));
    if (creditMinor > 0) {
      entries.push({
        method: 'credit',
        amountMinor: creditMinor,
      });
    }
    if (entries.length > 0) {
      return entries;
    }
  }

  // Fallback reconstruction from single-method sale fields (no `payments` rows available)
  const totalMinor = Math.max(0, Math.round(sale.totalMinor || 0));
  const giftCardMinor = Math.max(0, Math.round(sale.giftCardUsedMinor || 0));
  const creditMinor = Math.max(0, Math.round(sale.creditBalanceMinor || 0));
  const storeCreditMinor = Math.max(0, Math.round(sale.storeCreditUsedMinor || 0));

  if (sale.paymentMethod === 'split') {
    const extras: SalePaymentBreakdownEntry[] = [];
    if (storeCreditMinor > 0) {
      extras.push({ method: 'store_credit', amountMinor: storeCreditMinor });
    }
    if (giftCardMinor > 0) {
      extras.push({
        method: 'gift_card',
        amountMinor: giftCardMinor,
        ...(sale.giftCardCode ? { reference: sale.giftCardCode } : {}),
      });
    }
    if (creditMinor > 0) {
      extras.push({ method: 'credit', amountMinor: creditMinor });
    }
    const accounted = extras.reduce((sum, e) => sum + e.amountMinor, 0);
    const remaining = Math.max(0, totalMinor - accounted);
    if (extras.length > 0) {
      return remaining > 0
        ? [{ method: 'split', amountMinor: remaining }, ...extras]
        : extras;
    }
    return totalMinor > 0 ? [{ method: 'split', amountMinor: totalMinor }] : [];
  }

  return totalMinor > 0 ? [{ method: sale.paymentMethod, amountMinor: totalMinor }] : [];
}

/**
 * Returns a human-readable payment summary such as "Cash & Mobile Money" or "Card".
 * Falls back to "Split" only when an older split sale has no tender breakdown records at all.
 */
export function formatSalePaymentSummary(
  sale: Pick<
    Sale,
    | 'paymentMethod'
    | 'paymentBreakdown'
    | 'totalMinor'
    | 'storeCreditUsedMinor'
    | 'giftCardUsedMinor'
    | 'giftCardCode'
    | 'creditBalanceMinor'
  >,
  fallbackPayments?: Array<Pick<PaymentRecord, 'method' | 'amountMinor' | 'reference'>>,
  options?: { uppercase?: boolean; includeSplitPrefix?: boolean }
): string {
  const breakdown = mergeBreakdownByMethod(getSalePaymentBreakdown(sale, fallbackPayments));
  const labels = breakdown
    .map((e) => formatPaymentMethodLabel(e.method))
    .filter(Boolean);

  let text: string;
  if (labels.length === 0) {
    text = formatPaymentMethodLabel(sale.paymentMethod);
  } else if (labels.length === 1) {
    text = labels[0];
  } else if (labels.length === 2) {
    text = `${labels[0]} & ${labels[1]}`;
  } else {
    text = `${labels.slice(0, -1).join(', ')} & ${labels[labels.length - 1]}`;
  }

  const hasMultipleDistinct = labels.length > 1;
  if (options?.includeSplitPrefix && hasMultipleDistinct && sale.paymentMethod === 'split') {
    text = `Split (${text})`;
  }

  return options?.uppercase ? text.toUpperCase() : text;
}

export function getSalePaymentSearchText(
  sale: Pick<
    Sale,
    | 'paymentMethod'
    | 'paymentBreakdown'
    | 'totalMinor'
    | 'storeCreditUsedMinor'
    | 'giftCardUsedMinor'
    | 'giftCardCode'
    | 'creditBalanceMinor'
  >,
  fallbackPayments?: Array<Pick<PaymentRecord, 'method' | 'amountMinor' | 'reference'>>
): string {
  const breakdown = getSalePaymentBreakdown(sale, fallbackPayments);
  const parts = new Set<string>([
    sale.paymentMethod,
    formatPaymentMethodLabel(sale.paymentMethod),
  ]);
  for (const e of breakdown) {
    parts.add(e.method);
    parts.add(formatPaymentMethodLabel(e.method));
    if (e.reference) parts.add(e.reference);
  }
  return Array.from(parts).join(' ').toLowerCase();
}

export function saleMatchesPaymentFilter(
  sale: Pick<
    Sale,
    | 'paymentMethod'
    | 'paymentBreakdown'
    | 'totalMinor'
    | 'storeCreditUsedMinor'
    | 'giftCardUsedMinor'
    | 'giftCardCode'
    | 'creditBalanceMinor'
  >,
  filter: 'all' | PaymentMethod,
  fallbackPayments?: Array<Pick<PaymentRecord, 'method' | 'amountMinor' | 'reference'>>
): boolean {
  if (filter === 'all') return true;
  if (sale.paymentMethod === filter) return true;
  if (filter === 'split') {
    return getSalePaymentBreakdown(sale, fallbackPayments).length > 1;
  }
  return getSalePaymentBreakdown(sale, fallbackPayments).some((e) => e.method === filter);
}

export interface AggregatedPaymentMethodRow {
  method: SalePaymentBreakdownMethod;
  label: string;
  amountMinor: number;
  count: number;
}

/**
 * Aggregates sales revenue across true tender methods so split payments distribute
 * each portion (e.g. Cash vs Mobile Money) into the right bucket instead of lumping
 * everything into a generic "split" row.
 */
export function aggregateSalePaymentMethods(
  sales: Array<
    Pick<
      Sale,
      | 'saleId'
      | 'paymentMethod'
      | 'paymentBreakdown'
      | 'totalMinor'
      | 'storeCreditUsedMinor'
      | 'giftCardUsedMinor'
      | 'giftCardCode'
      | 'creditBalanceMinor'
    >
  >,
  fallbackPaymentsBySaleId?: Map<string, PaymentRecord[]>
): { rows: AggregatedPaymentMethodRow[]; grandMinor: number } {
  const map = new Map<SalePaymentBreakdownMethod, { amountMinor: number; saleIds: Set<string> }>();
  let grandMinor = 0;

  for (const s of sales) {
    const fallback = fallbackPaymentsBySaleId?.get(s.saleId);
    const merged = mergeBreakdownByMethod(getSalePaymentBreakdown(s, fallback));
    const breakdownSum = merged.reduce((sum, e) => sum + e.amountMinor, 0);

    if (merged.length === 0) {
      const amt = Math.max(0, Math.round(s.totalMinor || 0));
      grandMinor += amt;
      const entry = map.get(s.paymentMethod) || { amountMinor: 0, saleIds: new Set<string>() };
      entry.amountMinor += amt;
      entry.saleIds.add(s.saleId);
      map.set(s.paymentMethod, entry);
      continue;
    }

    grandMinor += breakdownSum > 0 ? breakdownSum : Math.max(0, Math.round(s.totalMinor || 0));
    for (const item of merged) {
      const entry = map.get(item.method) || { amountMinor: 0, saleIds: new Set<string>() };
      entry.amountMinor += item.amountMinor;
      entry.saleIds.add(s.saleId);
      map.set(item.method, entry);
    }
  }

  const rows: AggregatedPaymentMethodRow[] = Array.from(map.entries())
    .map(([method, data]) => ({
      method,
      label: formatPaymentMethodLabel(method),
      amountMinor: data.amountMinor,
      count: data.saleIds.size,
    }))
    .sort((a, b) => b.amountMinor - a.amountMinor);

  return { rows, grandMinor };
}
