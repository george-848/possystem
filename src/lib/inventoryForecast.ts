import { timestampToDate } from './money';
import type { BranchInventory, Product, StockMovement } from '../types/pos';

export function formatPackStock(
  quantityUnits: number,
  product?: Pick<Product, 'unit' | 'packUnit' | 'unitsPerPack'> | null
): string {
  const qty = Math.round(quantityUnits || 0);
  const unitLabel = product?.unit?.trim() || 'pcs';
  const perPack = Math.round(product?.unitsPerPack || 0);
  const packLabel = product?.packUnit?.trim();

  if (perPack <= 1 || !packLabel) {
    return `${qty} ${unitLabel}`;
  }

  const absQty = Math.abs(qty);
  const fullPacks = Math.floor(absQty / perPack);
  const looseUnits = absQty % perPack;
  const sign = qty < 0 ? '-' : '';
  const packPlural = fullPacks === 1 ? packLabel : `${packLabel}s`;

  if (fullPacks === 0) {
    return `${qty} ${unitLabel}`;
  }
  if (looseUnits === 0) {
    return `${sign}${fullPacks} ${packPlural} (${qty} ${unitLabel})`;
  }
  return `${sign}${fullPacks} ${packPlural} + ${looseUnits} ${unitLabel} (${qty})`;
}

export function convertPacksToUnits(
  packs: number,
  looseUnits: number,
  unitsPerPack?: number
): number {
  const safePacks = Math.max(0, Math.round(packs || 0));
  const safeLoose = Math.max(0, Math.round(looseUnits || 0));
  const multiplier = unitsPerPack && unitsPerPack > 1 ? Math.round(unitsPerPack) : 1;
  return safePacks * multiplier + safeLoose;
}

export function allocateLandedCostMinor(
  items: Array<{ lineTotalMinor: number; quantity: number }>,
  landedCostMinor: number
): number[] {
  const extraTotal = Math.max(0, Math.round(landedCostMinor || 0));
  if (items.length === 0) return [];
  const totalBaseValue = items.reduce((s, item) => s + Math.max(0, item.lineTotalMinor), 0);

  const allocations = items.map((item) => {
    if (extraTotal === 0) return 0;
    if (totalBaseValue > 0) {
      return Math.floor((extraTotal * Math.max(0, item.lineTotalMinor)) / totalBaseValue);
    }
    return Math.floor(extraTotal / items.length);
  });

  const allocatedSum = allocations.reduce((s, a) => s + a, 0);
  const remainder = extraTotal - allocatedSum;
  if (remainder > 0) {
    let targetIdx = 0;
    for (let i = 1; i < items.length; i++) {
      if (items[i].lineTotalMinor > items[targetIdx].lineTotalMinor) {
        targetIdx = i;
      }
    }
    allocations[targetIdx] += remainder;
  }

  return items.map((item, idx) => {
    const qty = Math.max(1, Math.round(item.quantity || 1));
    return Math.max(0, Math.round((Math.max(0, item.lineTotalMinor) + allocations[idx]) / qty));
  });
}

export interface ReorderForecastRow {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  packUnit?: string;
  unitsPerPack?: number;
  availableQty: number;
  reorderLevel: number;
  unitCostMinor: number;
  unitsSoldLookback: number;
  dailyVelocity: number;
  daysOfCover: number | null;
  recommendedOrderQty: number;
  recommendedPacks: number | null;
  estimatedOrderCostMinor: number;
  urgency: 'out_of_stock' | 'critical' | 'reorder_soon' | 'healthy';
}

export function computeReorderForecast(params: {
  branchId: string;
  products: Product[];
  branchInventory: BranchInventory[];
  stockMovements: StockMovement[];
  lookbackDays?: number;
  targetCoverDays?: number;
  now?: Date;
}): ReorderForecastRow[] {
  const lookbackDays = Math.max(1, params.lookbackDays ?? 30);
  const targetCoverDays = Math.max(7, params.targetCoverDays ?? 30);
  const nowMs = (params.now ?? new Date()).getTime();
  const cutoffMs = nowMs - lookbackDays * 86_400_000;

  const invMap = new Map<string, BranchInventory>();
  for (const inv of params.branchInventory) {
    if (inv.branchId === params.branchId) {
      invMap.set(inv.productId, inv);
    }
  }

  const soldByProduct = new Map<string, number>();
  for (const mov of params.stockMovements) {
    if (mov.branchId !== params.branchId || mov.movementType !== 'sale') continue;
    const movMs = timestampToDate(mov.createdAt).getTime();
    if (movMs > 0 && movMs < cutoffMs) continue;
    soldByProduct.set(
      mov.productId,
      (soldByProduct.get(mov.productId) || 0) + Math.abs(Math.round(mov.quantity || 0))
    );
  }

  const rows: ReorderForecastRow[] = [];
  for (const product of params.products) {
    if (product.status !== 'active') continue;
    const assigned =
      !product.availableBranchIds ||
      product.availableBranchIds.length === 0 ||
      product.availableBranchIds.includes(params.branchId);
    const inv = invMap.get(product.productId);
    if (!assigned && !inv) continue;

    const availableQty = inv ? inv.quantityAvailable : 0;
    const reorderLevel = inv ? inv.reorderLevel : product.minimumStock;
    const unitCostMinor = inv ? inv.costPriceMinor : product.costPriceMinor;
    const unitsSoldLookback = soldByProduct.get(product.productId) || 0;
    const dailyVelocity = Number((unitsSoldLookback / lookbackDays).toFixed(2));
    const daysOfCover =
      dailyVelocity > 0 ? Math.max(0, Math.round(availableQty / dailyVelocity)) : null;

    const velocityTargetQty = Math.ceil(dailyVelocity * targetCoverDays);
    const thresholdTargetQty = availableQty <= reorderLevel ? Math.max(reorderLevel * 2, reorderLevel + 5) : 0;
    const targetStock = Math.max(velocityTargetQty, thresholdTargetQty);
    const recommendedOrderQty = Math.max(0, targetStock - availableQty);

    let urgency: ReorderForecastRow['urgency'] = 'healthy';
    if (availableQty <= 0) {
      urgency = 'out_of_stock';
    } else if (availableQty <= reorderLevel || (daysOfCover !== null && daysOfCover <= 7)) {
      urgency = 'critical';
    } else if (daysOfCover !== null && daysOfCover <= 14) {
      urgency = 'reorder_soon';
    }

    const perPack = product.unitsPerPack && product.unitsPerPack > 1 ? product.unitsPerPack : null;
    const recommendedPacks =
      perPack && recommendedOrderQty > 0 ? Math.ceil(recommendedOrderQty / perPack) : null;

    rows.push({
      productId: product.productId,
      productName: product.name,
      sku: product.sku,
      unit: product.unit || 'pcs',
      packUnit: product.packUnit,
      unitsPerPack: product.unitsPerPack,
      availableQty,
      reorderLevel,
      unitCostMinor,
      unitsSoldLookback,
      dailyVelocity,
      daysOfCover,
      recommendedOrderQty,
      recommendedPacks,
      estimatedOrderCostMinor: recommendedOrderQty * unitCostMinor,
      urgency,
    });
  }

  const rank: Record<ReorderForecastRow['urgency'], number> = {
    out_of_stock: 0,
    critical: 1,
    reorder_soon: 2,
    healthy: 3,
  };
  return rows.sort((a, b) => {
    if (rank[a.urgency] !== rank[b.urgency]) return rank[a.urgency] - rank[b.urgency];
    return b.unitsSoldLookback - a.unitsSoldLookback;
  });
}
