import { formatMoney, timestampToDate } from './money';
import type { Branch, CashSession, Refund, Sale, StockMovement } from '../types/pos';

export type AnomalySeverity = 'high' | 'medium' | 'low';
export type AnomalyCategory =
  | 'discount'
  | 'cash_variance'
  | 'refund_spike'
  | 'shrinkage'
  | 'off_hours';

export interface OperationalAnomaly {
  id: string;
  severity: AnomalySeverity;
  category: AnomalyCategory;
  branchId: string;
  branchName: string;
  title: string;
  description: string;
  metricLabel: string;
  occurredAtIso: string;
}

export function detectOperationalAnomalies(params: {
  sales: Sale[];
  refunds: Refund[];
  cashSessions: CashSession[];
  stockMovements: StockMovement[];
  branches: Branch[];
  currencySymbol: string;
  maxCashierDiscountPct: number;
  now?: Date;
}): OperationalAnomaly[] {
  const sym = params.currencySymbol || 'GH₵';
  const branchNameMap = new Map(params.branches.map((b) => [b.branchId, b.branchName]));
  const maxPct = Math.max(0, params.maxCashierDiscountPct || 0);
  const cutoffMs = (params.now ?? new Date()).getTime() - 30 * 86_400_000;
  const anomalies: OperationalAnomaly[] = [];

  // 1. Heavy Discounts, PIN Overrides & Off-Hours Sales
  const salesByCashier = new Map<string, { count: number; name: string; branchId: string }>();
  for (const sale of params.sales) {
    if (sale.saleStatus === 'cancelled') continue;
    const dt = timestampToDate(sale.createdAt);
    const ms = dt.getTime();
    if (ms > 0 && ms < cutoffMs) continue;

    const branchName = branchNameMap.get(sale.branchId) || sale.branchId;
    const discPct = sale.subtotalMinor > 0 ? (sale.discountMinor / sale.subtotalMinor) * 100 : 0;

    if (sale.overrideApprovedBy || (sale.discountMinor > 0 && discPct > maxPct)) {
      anomalies.push({
        id: `disc_${sale.saleId}`,
        severity: discPct >= Math.max(25, maxPct + 10) ? 'high' : 'medium',
        category: 'discount',
        branchId: sale.branchId,
        branchName,
        title: `Heavy Discount on ${sale.transactionNumber}`,
        description: `${sale.cashierName || 'Cashier'} applied ${discPct.toFixed(1)}% discount (${formatMoney(sale.discountMinor, sym)})${sale.overrideApprovedBy ? ' with supervisor PIN override' : ''}.`,
        metricLabel: `${discPct.toFixed(1)}% off`,
        occurredAtIso: dt.toISOString(),
      });
    }

    if (ms > 0) {
      const hour = dt.getHours();
      if (hour < 6 || hour >= 22) {
        anomalies.push({
          id: `hrs_${sale.saleId}`,
          severity: 'low',
          category: 'off_hours',
          branchId: sale.branchId,
          branchName,
          title: `Off-Hours Checkout: ${sale.transactionNumber}`,
          description: `Processed at ${dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} by ${sale.cashierName || 'Staff'}.`,
          metricLabel: formatMoney(sale.totalMinor, sym),
          occurredAtIso: dt.toISOString(),
        });
      }
    }

    const prev = salesByCashier.get(sale.cashierId) || {
      count: 0,
      name: sale.cashierName || sale.cashierId.slice(0, 8),
      branchId: sale.branchId,
    };
    prev.count += 1;
    salesByCashier.set(sale.cashierId, prev);
  }

  // 2. Cash Register Closing Variances
  for (const session of params.cashSessions) {
    if (session.status === 'open') continue;
    const diff = session.differenceMinor || 0;
    if (diff === 0) continue;
    const dt = timestampToDate(session.closedAt || session.updatedAt || session.openedAt);
    if (dt.getTime() > 0 && dt.getTime() < cutoffMs) continue;
    const absDiff = Math.abs(diff);

    anomalies.push({
      id: `var_${session.sessionId}`,
      severity: absDiff >= 5000 ? 'high' : 'medium',
      category: 'cash_variance',
      branchId: session.branchId,
      branchName: branchNameMap.get(session.branchId) || session.branchId,
      title: diff < 0 ? 'Cash Drawer Shortage' : 'Cash Drawer Overage',
      description: `${session.cashierName || 'Cashier'} closed register ${diff < 0 ? 'short by' : 'over by'} ${formatMoney(absDiff, sym)}.`,
      metricLabel: `${diff > 0 ? '+' : '-'}${formatMoney(absDiff, sym)}`,
      occurredAtIso: dt.toISOString(),
    });
  }

  // 3. Cashier / Branch Refund Spikes
  const refundsByCashier = new Map<string, { count: number; totalMinor: number; branchId: string; latestIso: string }>();
  for (const ref of params.refunds) {
    if (ref.status === 'rejected') continue;
    const dt = timestampToDate(ref.createdAt);
    if (dt.getTime() > 0 && dt.getTime() < cutoffMs) continue;
    const key = ref.requestedBy;
    const prev = refundsByCashier.get(key) || {
      count: 0,
      totalMinor: 0,
      branchId: ref.branchId,
      latestIso: dt.toISOString(),
    };
    prev.count += 1;
    prev.totalMinor += ref.refundTotalMinor;
    refundsByCashier.set(key, prev);
  }

  for (const [uid, info] of refundsByCashier.entries()) {
    const cashierSales = salesByCashier.get(uid)?.count || 0;
    const rate = cashierSales > 0 ? info.count / cashierSales : 1;
    if (info.count >= 3 || (cashierSales >= 5 && rate > 0.15)) {
      anomalies.push({
        id: `ref_${uid}`,
        severity: info.count >= 5 || rate > 0.25 ? 'high' : 'medium',
        category: 'refund_spike',
        branchId: info.branchId,
        branchName: branchNameMap.get(info.branchId) || info.branchId,
        title: `Elevated Refund Activity`,
        description: `${salesByCashier.get(uid)?.name || 'Staff member'} handled ${info.count} refunds totaling ${formatMoney(info.totalMinor, sym)} in the last 30 days.`,
        metricLabel: `${info.count} refunds`,
        occurredAtIso: info.latestIso,
      });
    }
  }

  // 4. Stock Shrinkage & Negative Stocktake Variances
  for (const mov of params.stockMovements) {
    const dt = timestampToDate(mov.createdAt);
    if (dt.getTime() > 0 && dt.getTime() < cutoffMs) continue;
    const isLossType = mov.movementType === 'damaged' || mov.movementType === 'expired';
    const isLargeCountShortage = mov.movementType === 'stock_count' && mov.quantity <= -5;
    if (isLossType || isLargeCountShortage) {
      anomalies.push({
        id: `stk_${mov.movementId}`,
        severity: Math.abs(mov.quantity) >= 10 ? 'high' : 'low',
        category: 'shrinkage',
        branchId: mov.branchId,
        branchName: branchNameMap.get(mov.branchId) || mov.branchId,
        title:
          mov.movementType === 'stock_count'
            ? 'Stocktake Count Shortage'
            : `${mov.movementType === 'expired' ? 'Expired' : 'Damaged'} Inventory Write-Off`,
        description: mov.reason || `Recorded ${mov.quantity} units on ${mov.productId}.`,
        metricLabel: `${mov.quantity} units`,
        occurredAtIso: dt.toISOString(),
      });
    }
  }

  const sevRank: Record<AnomalySeverity, number> = { high: 0, medium: 1, low: 2 };
  return anomalies.sort((a, b) => {
    if (sevRank[a.severity] !== sevRank[b.severity]) return sevRank[a.severity] - sevRank[b.severity];
    return b.occurredAtIso.localeCompare(a.occurredAtIso);
  });
}
