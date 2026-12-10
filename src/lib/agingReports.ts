import { timestampToDate } from './money';
import type { Customer, Purchase, Sale, Supplier } from '../types/pos';

export interface AgingBuckets {
  current0To30Minor: number;
  days31To60Minor: number;
  days61To90Minor: number;
  days90PlusMinor: number;
  totalMinor: number;
  oldestDays: number;
}

export interface CustomerArAgingRow {
  customerId: string;
  customerName: string;
  phone?: string;
  email?: string;
  branchId: string;
  creditLimitMinor: number;
  buckets: AgingBuckets;
  openSaleCount: number;
  oldestSaleNumber?: string;
}

export interface SupplierApAgingRow {
  supplierId: string;
  supplierName: string;
  phone?: string;
  email?: string;
  buckets: AgingBuckets;
  openPoCount: number;
  oldestPurchaseNumber?: string;
  nearestDueDate?: string;
}

export interface ArAgingSummary {
  rows: CustomerArAgingRow[];
  totals: AgingBuckets;
}

export interface ApAgingSummary {
  rows: SupplierApAgingRow[];
  totals: AgingBuckets;
}

function emptyBuckets(): AgingBuckets {
  return {
    current0To30Minor: 0,
    days31To60Minor: 0,
    days61To90Minor: 0,
    days90PlusMinor: 0,
    totalMinor: 0,
    oldestDays: 0,
  };
}

export function addAmountToBucket(
  buckets: AgingBuckets,
  amountMinor: number,
  ageDays: number
): void {
  const amt = Math.max(0, Math.round(amountMinor));
  if (amt <= 0) return;
  const safeDays = Math.max(0, Math.floor(ageDays));

  if (safeDays <= 30) {
    buckets.current0To30Minor += amt;
  } else if (safeDays <= 60) {
    buckets.days31To60Minor += amt;
  } else if (safeDays <= 90) {
    buckets.days61To90Minor += amt;
  } else {
    buckets.days90PlusMinor += amt;
  }

  buckets.totalMinor += amt;
  if (safeDays > buckets.oldestDays) {
    buckets.oldestDays = safeDays;
  }
}

export function mergeBuckets(target: AgingBuckets, source: AgingBuckets): void {
  target.current0To30Minor += source.current0To30Minor;
  target.days31To60Minor += source.days31To60Minor;
  target.days61To90Minor += source.days61To90Minor;
  target.days90PlusMinor += source.days90PlusMinor;
  target.totalMinor += source.totalMinor;
  if (source.oldestDays > target.oldestDays) {
    target.oldestDays = source.oldestDays;
  }
}

export function computeDaysAge(fromDate: Date, referenceDate: Date): number {
  const diffMs = referenceDate.getTime() - fromDate.getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 0;
  return Math.floor(diffMs / 86_400_000);
}

/**
 * Computes Accounts Receivable (AR) aging buckets per customer using FIFO settlement semantics:
 * repayments settle oldest credit invoices first, so any remaining customer `creditBalanceMinor`
 * maps onto the customer's most recent credit/partial sales first.
 */
export function computeArAgingReport(params: {
  customers: Customer[];
  sales: Sale[];
  referenceDate?: Date;
}): ArAgingSummary {
  const refDate = params.referenceDate || new Date();
  const totals = emptyBuckets();
  const rows: CustomerArAgingRow[] = [];

  const creditSalesByCustomer = new Map<string, Sale[]>();
  for (const s of params.sales) {
    if (!s.customerId) continue;
    if (s.saleStatus === 'cancelled' || s.saleStatus === 'refunded') continue;
    const saleCredit = Math.max(0, Math.round(Number(s.creditBalanceMinor || 0)));
    if (saleCredit <= 0) continue;
    const list = creditSalesByCustomer.get(s.customerId) || [];
    list.push(s);
    creditSalesByCustomer.set(s.customerId, list);
  }

  for (const cust of params.customers) {
    const outstanding = Math.max(0, Math.round(Number(cust.creditBalanceMinor || 0)));
    if (outstanding <= 0) continue;

    const buckets = emptyBuckets();
    const custSales = [...(creditSalesByCustomer.get(cust.customerId) || [])].sort(
      (a, b) => timestampToDate(b.createdAt).getTime() - timestampToDate(a.createdAt).getTime()
    );

    let remainingToAssign = outstanding;
    let openSaleCount = 0;
    let oldestSaleNumber: string | undefined;

    for (const s of custSales) {
      if (remainingToAssign <= 0) break;
      const saleCredit = Math.max(0, Math.round(Number(s.creditBalanceMinor || 0)));
      const portion = Math.min(remainingToAssign, saleCredit);
      if (portion <= 0) continue;

      const saleDate = timestampToDate(s.createdAt);
      const ageDays = computeDaysAge(saleDate, refDate);
      addAmountToBucket(buckets, portion, ageDays);
      remainingToAssign -= portion;
      openSaleCount += 1;
      oldestSaleNumber = s.transactionNumber;
    }

    if (remainingToAssign > 0) {
      const fallbackDate = timestampToDate(cust.updatedAt || cust.createdAt);
      const ageDays = computeDaysAge(fallbackDate, refDate);
      addAmountToBucket(buckets, remainingToAssign, ageDays);
      if (openSaleCount === 0) openSaleCount = 1;
    }

    mergeBuckets(totals, buckets);
    rows.push({
      customerId: cust.customerId,
      customerName: cust.fullName,
      phone: cust.phone,
      email: cust.email,
      branchId: cust.branchId,
      creditLimitMinor: Math.max(0, Math.round(Number(cust.creditLimitMinor || 0))),
      buckets,
      openSaleCount,
      oldestSaleNumber,
    });
  }

  rows.sort((a, b) => b.buckets.totalMinor - a.buckets.totalMinor);
  return { rows, totals };
}

/**
 * Computes Accounts Payable (AP) aging buckets per supplier from open / partially paid POs.
 * Uses `purchase.dueDate` when configured, otherwise falls back to `purchase.createdAt`.
 */
export function computeApAgingReport(params: {
  purchases: Purchase[];
  suppliers: Supplier[];
  referenceDate?: Date;
}): ApAgingSummary {
  const refDate = params.referenceDate || new Date();
  const supplierById = new Map(params.suppliers.map((s) => [s.supplierId, s]));
  const map = new Map<string, SupplierApAgingRow>();

  for (const po of params.purchases) {
    if (po.status === 'rejected' || po.status === 'draft') continue;
    const balanceMinor = Math.max(
      0,
      Math.round(Number(po.totalMinor || 0) - Number(po.paidMinor || 0))
    );
    if (balanceMinor <= 0) continue;

    let baseDate: Date;
    if (po.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(po.dueDate.slice(0, 10))) {
      baseDate = new Date(`${po.dueDate.slice(0, 10)}T00:00:00Z`);
    } else {
      baseDate = timestampToDate(po.createdAt);
    }

    const ageDays = computeDaysAge(baseDate, refDate);
    const sup = supplierById.get(po.supplierId);
    const existing = map.get(po.supplierId) || {
      supplierId: po.supplierId,
      supplierName: po.supplierName || sup?.name || po.supplierId,
      phone: sup?.phone,
      email: sup?.email,
      buckets: emptyBuckets(),
      openPoCount: 0,
      oldestPurchaseNumber: undefined,
      nearestDueDate: undefined,
    };

    const prevOldest = existing.buckets.oldestDays;
    addAmountToBucket(existing.buckets, balanceMinor, ageDays);
    existing.openPoCount += 1;
    if (ageDays >= prevOldest) {
      existing.oldestPurchaseNumber = po.purchaseNumber;
    }
    if (po.dueDate && (!existing.nearestDueDate || po.dueDate < existing.nearestDueDate)) {
      existing.nearestDueDate = po.dueDate;
    }

    map.set(po.supplierId, existing);
  }

  const rows = Array.from(map.values()).sort(
    (a, b) => b.buckets.totalMinor - a.buckets.totalMinor
  );
  const totals = emptyBuckets();
  for (const row of rows) {
    mergeBuckets(totals, row.buckets);
  }
  return { rows, totals };
}
