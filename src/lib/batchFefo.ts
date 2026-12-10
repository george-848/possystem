import { roundStockQty } from './inventoryEngineMath';
import { getDateKey, timestampToDate } from './money';
import type { StockBatch } from '../types/pos';

export interface FefoBatchAllocation {
  batch: StockBatch;
  deductQty: number;
  newRemaining: number;
  nextStatus: 'active' | 'depleted';
}

export interface FefoAllocationResult {
  allocations: FefoBatchAllocation[];
  allocatedQty: number;
  unallocatedQty: number;
  expiredSkippedCount: number;
}

export interface EarliestBatchHint {
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  quantityRemaining: number;
  isExpired: boolean;
  daysToExpiry: number;
}

function parseIsoDayMs(dateStr: string): number {
  const clean = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return Number.MAX_SAFE_INTEGER;
  const ms = Date.parse(`${clean}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

/**
 * Sorts active, available batches in deterministic FEFO order (earliest expiryDate first).
 */
export function sortBatchesFefo(
  batches: StockBatch[],
  options?: {
    branchId?: string;
    productId?: string;
    todayKey?: string;
    includeExpired?: boolean;
  }
): StockBatch[] {
  const todayKey = options?.todayKey || getDateKey();
  const includeExpired = options?.includeExpired ?? false;

  return batches
    .filter((b) => {
      if (b.status !== 'active') return false;
      if (roundStockQty(Number(b.quantityRemaining || 0)) <= 0) return false;
      if (options?.branchId && b.branchId !== options.branchId) return false;
      if (options?.productId && b.productId !== options.productId) return false;
      if (!includeExpired && b.expiryDate && b.expiryDate < todayKey) return false;
      return true;
    })
    .sort((a, b) => {
      const expA = parseIsoDayMs(a.expiryDate);
      const expB = parseIsoDayMs(b.expiryDate);
      if (expA !== expB) return expA - expB;
      const createdDiff =
        timestampToDate(a.createdAt).getTime() - timestampToDate(b.createdAt).getTime();
      if (createdDiff !== 0) return createdDiff;
      return a.batchNumber.localeCompare(b.batchNumber);
    });
}

/**
 * Allocates a requested base quantity across active StockBatches in First-Expired, First-Out (FEFO) order.
 * Skips expired batches unless `includeExpiredFallback` is explicitly enabled.
 */
export function allocateFefoBatches(params: {
  batches: StockBatch[];
  requestedBaseQty: number;
  todayKey?: string;
  includeExpiredFallback?: boolean;
}): FefoAllocationResult {
  const requested = roundStockQty(Math.max(0, params.requestedBaseQty));
  const todayKey = params.todayKey || getDateKey();
  if (requested <= 0) {
    return { allocations: [], allocatedQty: 0, unallocatedQty: 0, expiredSkippedCount: 0 };
  }

  const activeAvailable = params.batches.filter(
    (b) => b.status === 'active' && roundStockQty(Number(b.quantityRemaining || 0)) > 0
  );
  const expiredBatches = activeAvailable.filter((b) => Boolean(b.expiryDate && b.expiryDate < todayKey));
  const nonExpiredSorted = sortBatchesFefo(activeAvailable, {
    todayKey,
    includeExpired: false,
  });

  const orderedCandidates = params.includeExpiredFallback
    ? [
        ...nonExpiredSorted,
        ...sortBatchesFefo(expiredBatches, { todayKey, includeExpired: true }),
      ]
    : nonExpiredSorted;

  let remainingNeeded = requested;
  let allocatedQty = 0;
  const allocations: FefoBatchAllocation[] = [];

  for (const batch of orderedCandidates) {
    if (remainingNeeded <= 0) break;
    const avail = roundStockQty(Number(batch.quantityRemaining || 0));
    if (avail <= 0) continue;

    const deductQty = roundStockQty(Math.min(avail, remainingNeeded));
    const newRemaining = roundStockQty(Math.max(0, avail - deductQty));
    allocations.push({
      batch,
      deductQty,
      newRemaining,
      nextStatus: newRemaining <= 0 ? 'depleted' : 'active',
    });
    allocatedQty = roundStockQty(allocatedQty + deductQty);
    remainingNeeded = roundStockQty(Math.max(0, remainingNeeded - deductQty));
  }

  return {
    allocations,
    allocatedQty,
    unallocatedQty: remainingNeeded,
    expiredSkippedCount: params.includeExpiredFallback ? 0 : expiredBatches.length,
  };
}

/**
 * Returns the earliest active batch hint for display on POS catalog cards & cart lines.
 */
export function getEarliestBatchHint(
  batches: StockBatch[],
  branchId: string,
  productId: string,
  todayKey = getDateKey()
): EarliestBatchHint | null {
  const nonExpired = sortBatchesFefo(batches, {
    branchId,
    productId,
    todayKey,
    includeExpired: false,
  });
  const candidate =
    nonExpired[0] ||
    sortBatchesFefo(batches, {
      branchId,
      productId,
      todayKey,
      includeExpired: true,
    })[0];

  if (!candidate) return null;

  const todayMs = parseIsoDayMs(todayKey);
  const expMs = parseIsoDayMs(candidate.expiryDate);
  const daysToExpiry =
    expMs === Number.MAX_SAFE_INTEGER || todayMs === Number.MAX_SAFE_INTEGER
      ? 999
      : Math.round((expMs - todayMs) / 86_400_000);

  return {
    batchId: candidate.batchId,
    batchNumber: candidate.batchNumber,
    expiryDate: candidate.expiryDate,
    quantityRemaining: roundStockQty(Number(candidate.quantityRemaining || 0)),
    isExpired: daysToExpiry < 0,
    daysToExpiry,
  };
}
