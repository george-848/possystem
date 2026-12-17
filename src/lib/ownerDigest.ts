import { formatMoney, getDateKey, timestampToDate } from './money';
import { normalizeProduct } from './inventoryEngineMath';
import type { OperationalAnomaly } from './anomalyDetector';
import type { BranchInventory, CashSession, Expense, Product, Refund, Sale } from '../types/pos';

export interface OwnerDailyDigest {
  dateKey: string;
  organizationName: string;
  branchName: string;
  currencySymbol: string;
  salesCount: number;
  grossSalesMinor: number;
  netSalesMinor: number;
  grossMarginMinor: number;
  expensesMinor: number;
  refundsMinor: number;
  creditIssuedMinor: number;
  openShiftsCount: number;
  cashVarianceMinor: number;
  lowStockCount: number;
  outOfStockCount: number;
  anomalyCount: number;
}

export function buildOwnerDailyDigest(params: {
  dateKey?: string;
  organizationName: string;
  branchName: string;
  branchId?: string;
  currencySymbol: string;
  sales: Sale[];
  expenses: Expense[];
  refunds: Refund[];
  branchInventory: BranchInventory[];
  products: Product[];
  cashSessions: CashSession[];
  anomalies?: OperationalAnomaly[];
}): OwnerDailyDigest {
  const dateKey = params.dateKey || getDateKey();
  const branchFilter = (bId: string) => !params.branchId || params.branchId === 'all' || bId === params.branchId;

  const todaySales = params.sales.filter(
    (s) =>
      s.saleStatus !== 'cancelled' &&
      branchFilter(s.branchId) &&
      getDateKey(timestampToDate(s.createdAt)) === dateKey
  );
  const todayExpenses = params.expenses.filter(
    (e) =>
      e.approvalStatus === 'approved' &&
      branchFilter(e.branchId) &&
      (e.expenseDate === dateKey || getDateKey(timestampToDate(e.createdAt)) === dateKey)
  );
  const todayRefunds = params.refunds.filter(
    (r) =>
      r.status === 'processed' &&
      branchFilter(r.branchId) &&
      getDateKey(timestampToDate(r.createdAt)) === dateKey
  );

  const grossSalesMinor = todaySales.reduce((s, x) => s + x.totalMinor, 0);
  const cogsMinor = todaySales.reduce((s, x) => s + x.cogsMinor, 0);
  const refundsMinor = todayRefunds.reduce((s, x) => s + x.refundTotalMinor, 0);
  const expensesMinor = todayExpenses.reduce((s, x) => s + x.amountMinor, 0);
  const creditIssuedMinor = todaySales.reduce((s, x) => s + (x.creditBalanceMinor || 0), 0);

  const openShiftsCount = params.cashSessions.filter(
    (c) => c.status === 'open' && branchFilter(c.branchId)
  ).length;

  const cashVarianceMinor = params.cashSessions
    .filter(
      (c) =>
        c.status !== 'open' &&
        branchFilter(c.branchId) &&
        getDateKey(timestampToDate(c.closedAt || c.updatedAt)) === dateKey
    )
    .reduce((s, c) => s + (c.differenceMinor || 0), 0);

  const activeProdIds = new Set(
    params.products
      .filter((p) => p.status === 'active' && normalizeProduct(p).trackInventory)
      .map((p) => p.productId)
  );
  let lowStockCount = 0;
  let outOfStockCount = 0;
  for (const inv of params.branchInventory) {
    if (!branchFilter(inv.branchId) || !activeProdIds.has(inv.productId)) continue;
    if (inv.quantityAvailable <= 0) {
      outOfStockCount += 1;
    } else if (inv.quantityAvailable <= inv.reorderLevel) {
      lowStockCount += 1;
    }
  }

  return {
    dateKey,
    organizationName: params.organizationName,
    branchName: params.branchName,
    currencySymbol: params.currencySymbol || 'GH₵',
    salesCount: todaySales.length,
    grossSalesMinor,
    netSalesMinor: grossSalesMinor - refundsMinor,
    grossMarginMinor: grossSalesMinor - cogsMinor,
    expensesMinor,
    refundsMinor,
    creditIssuedMinor,
    openShiftsCount,
    cashVarianceMinor,
    lowStockCount,
    outOfStockCount,
    anomalyCount: (params.anomalies || []).filter((a) => branchFilter(a.branchId)).length,
  };
}

export function formatOwnerDigestWhatsAppText(digest: OwnerDailyDigest): string {
  const sym = digest.currencySymbol;
  const lines = [
    `*${digest.organizationName} — Daily Executive Digest (${digest.dateKey})*`,
    `Scope: ${digest.branchName}`,
    `• Sales Orders: ${digest.salesCount}`,
    `• Gross Sales: ${formatMoney(digest.grossSalesMinor, sym)}`,
    `• Refunds: ${formatMoney(digest.refundsMinor, sym)} | Net Sales: ${formatMoney(digest.netSalesMinor, sym)}`,
    `• Est. Gross Margin: ${formatMoney(digest.grossMarginMinor, sym)}`,
    `• Approved Expenses: ${formatMoney(digest.expensesMinor, sym)}`,
    `• Customer Credit Issued: ${formatMoney(digest.creditIssuedMinor, sym)}`,
    `• Cash Register Variance: ${digest.cashVarianceMinor === 0 ? 'Balanced (0.00)' : formatMoney(digest.cashVarianceMinor, sym)}`,
    `• Stock Alerts: ${digest.outOfStockCount} out of stock, ${digest.lowStockCount} low stock`,
    `• Open Shifts: ${digest.openShiftsCount} | Loss-Prevention Flags: ${digest.anomalyCount}`,
  ];
  return lines.join('\n');
}
