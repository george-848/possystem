import type { StockBatch } from '../types/pos';

export type BatchExpiryHealth = 'expired' | 'expiring_soon' | 'watch' | 'healthy';

export interface BatchExpiryClassification {
  health: BatchExpiryHealth;
  daysRemaining: number;
  label: string;
}

export function getBatchExpiryClassification(
  expiryDateIso: string,
  referenceDate = new Date()
): BatchExpiryClassification {
  const refStart = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  ).getTime();
  const parsed = Date.parse(`${expiryDateIso.slice(0, 10)}T00:00:00`);
  if (!Number.isFinite(parsed)) {
    return { health: 'healthy', daysRemaining: 999, label: 'No Expiry' };
  }
  const daysRemaining = Math.ceil((parsed - refStart) / 86_400_000);
  if (daysRemaining < 0) {
    return {
      health: 'expired',
      daysRemaining,
      label: `Expired ${Math.abs(daysRemaining)}d ago`,
    };
  }
  if (daysRemaining === 0) {
    return { health: 'expired', daysRemaining: 0, label: 'Expires today' };
  }
  if (daysRemaining <= 30) {
    return {
      health: 'expiring_soon',
      daysRemaining,
      label: `${daysRemaining}d left`,
    };
  }
  if (daysRemaining <= 90) {
    return {
      health: 'watch',
      daysRemaining,
      label: `${daysRemaining}d left`,
    };
  }
  return {
    health: 'healthy',
    daysRemaining,
    label: `${daysRemaining}d left`,
  };
}

export function sortBatchesFEFO(batches: StockBatch[]): StockBatch[] {
  return [...batches].sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
}

export function summarizeExpiringBatches(
  batches: StockBatch[],
  referenceDate = new Date()
) {
  let expiredCount = 0;
  let expiringSoonCount = 0;
  let watchCount = 0;
  let atRiskUnits = 0;
  let atRiskCostMinor = 0;

  for (const batch of batches) {
    if (batch.status !== 'active' || batch.quantityRemaining <= 0) continue;
    const status = getBatchExpiryClassification(batch.expiryDate, referenceDate);
    if (status.health === 'expired') {
      expiredCount += 1;
      atRiskUnits += batch.quantityRemaining;
      atRiskCostMinor += batch.quantityRemaining * batch.costPriceMinor;
    } else if (status.health === 'expiring_soon') {
      expiringSoonCount += 1;
      atRiskUnits += batch.quantityRemaining;
      atRiskCostMinor += batch.quantityRemaining * batch.costPriceMinor;
    } else if (status.health === 'watch') {
      watchCount += 1;
    }
  }

  return {
    expiredCount,
    expiringSoonCount,
    watchCount,
    atRiskUnits,
    atRiskCostMinor,
  };
}
