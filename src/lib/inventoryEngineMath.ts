import { isProductAvailableAtBranch } from './barcode';
import type {
  BomComponent,
  BranchInventory,
  BundleComponent,
  ItemClassification,
  ManufacturingBom,
  Product,
  ProductCapabilityFlags,
  ProductUnitConfig,
  UomCategory,
} from '../types/pos';

export interface StandardUomPreset {
  code: string;
  name: string;
  category: UomCategory;
  allowDecimal: boolean;
}

export const DEFAULT_STANDARD_UOMS: StandardUomPreset[] = [
  { code: 'PCS', name: 'Piece', category: 'count', allowDecimal: false },
  { code: 'UNIT', name: 'Unit', category: 'count', allowDecimal: false },
  { code: 'BOX', name: 'Box', category: 'packaging', allowDecimal: false },
  { code: 'CTN', name: 'Carton', category: 'packaging', allowDecimal: false },
  { code: 'PKT', name: 'Packet', category: 'packaging', allowDecimal: false },
  { code: 'PACK', name: 'Pack', category: 'packaging', allowDecimal: false },
  { code: 'STRIP', name: 'Strip', category: 'packaging', allowDecimal: false },
  { code: 'TAB', name: 'Tablet', category: 'count', allowDecimal: false },
  { code: 'KG', name: 'Kilogram', category: 'weight', allowDecimal: true },
  { code: 'G', name: 'Gram', category: 'weight', allowDecimal: true },
  { code: 'LTR', name: 'Litre', category: 'volume', allowDecimal: true },
  { code: 'ML', name: 'Millilitre', category: 'volume', allowDecimal: true },
  { code: 'M', name: 'Metre', category: 'length', allowDecimal: true },
  { code: 'CM', name: 'Centimetre', category: 'length', allowDecimal: true },
  { code: 'ROLL', name: 'Roll', category: 'packaging', allowDecimal: true },
  { code: 'BAG', name: 'Bag', category: 'packaging', allowDecimal: true },
  { code: 'BTL', name: 'Bottle', category: 'packaging', allowDecimal: false },
  { code: 'DOZ', name: 'Dozen', category: 'count', allowDecimal: false },
  { code: 'SET', name: 'Set', category: 'count', allowDecimal: false },
];

export const ITEM_CLASSIFICATION_LABELS: Record<ItemClassification, string> = {
  sellable: 'Sellable Product',
  raw_material: 'Raw Material',
  consumable: 'Consumable',
  packaging: 'Packaging Material',
  component: 'Component',
  service: 'Service',
};

export function getProductCapabilityDefaults(itemType: ItemClassification): ProductCapabilityFlags {
  switch (itemType) {
    case 'sellable':
      return {
        canSell: true,
        trackInventory: true,
        canPurchase: true,
        isBomComponent: true,
        isInternalUse: false,
        allowBranchTransfer: true,
        trackExpiryBatch: false,
        allowDecimalQty: false,
      };
    case 'raw_material':
      return {
        canSell: false,
        trackInventory: true,
        canPurchase: true,
        isBomComponent: true,
        isInternalUse: true,
        allowBranchTransfer: true,
        trackExpiryBatch: true,
        allowDecimalQty: true,
      };
    case 'consumable':
      return {
        canSell: false,
        trackInventory: true,
        canPurchase: true,
        isBomComponent: false,
        isInternalUse: true,
        allowBranchTransfer: true,
        trackExpiryBatch: false,
        allowDecimalQty: true,
      };
    case 'packaging':
      return {
        canSell: false,
        trackInventory: true,
        canPurchase: true,
        isBomComponent: true,
        isInternalUse: true,
        allowBranchTransfer: true,
        trackExpiryBatch: false,
        allowDecimalQty: false,
      };
    case 'component':
      return {
        canSell: false,
        trackInventory: true,
        canPurchase: true,
        isBomComponent: true,
        isInternalUse: true,
        allowBranchTransfer: true,
        trackExpiryBatch: false,
        allowDecimalQty: false,
      };
    case 'service':
      return {
        canSell: true,
        trackInventory: false,
        canPurchase: false,
        isBomComponent: false,
        isInternalUse: false,
        allowBranchTransfer: false,
        trackExpiryBatch: false,
        allowDecimalQty: true,
      };
  }
}

/**
 * Rounds inventory quantities to 4 decimal places to eliminate IEEE-754 drift
 * (e.g., 10 - 0.15 - 0.25 === 9.6).
 */
export function roundStockQty(qty: number, decimals = 4): number {
  if (!Number.isFinite(qty)) return 0;
  const factor = Math.pow(10, Math.max(0, Math.min(6, Math.round(decimals))));
  const rounded = Math.round((qty + Number.EPSILON * (qty >= 0 ? 1 : -1)) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function roundCurrencyMinor(amountMinor: number): number {
  if (!Number.isFinite(amountMinor)) return 0;
  return Math.round(amountMinor);
}

export function normalizeUomCode(rawCode?: string | null, fallback = 'PCS'): string {
  const cleaned = (rawCode || '').trim().toUpperCase().slice(0, 24);
  return cleaned || fallback;
}

export function validateConversionFactor(factor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) {
    throw new Error('Unit conversion factor must be strictly greater than zero.');
  }
  return roundStockQty(factor, 4);
}

export function convertToBaseQty(
  enteredQty: number,
  conversionFactor = 1,
  allowDecimalQty = true
): number {
  if (!Number.isFinite(enteredQty) || enteredQty <= 0) {
    throw new Error('Quantity must be greater than zero.');
  }
  const safeFactor = validateConversionFactor(conversionFactor);
  const rawBase = enteredQty * safeFactor;
  const rounded = roundStockQty(rawBase, allowDecimalQty ? 4 : 0);
  if (!allowDecimalQty && Math.abs(rawBase - Math.round(rawBase)) > 0.0001) {
    return roundStockQty(rawBase, 4);
  }
  return rounded;
}

export function computeWeightedAverageCostMinor(params: {
  existingQty: number;
  existingUnitCostMinor: number;
  receivedBaseQty: number;
  totalReceivedCostMinor: number;
}): number {
  const safeExistingQty = Math.max(0, params.existingQty);
  const safeAddedQty = Math.max(0, params.receivedBaseQty);
  const totalQty = safeExistingQty + safeAddedQty;
  if (totalQty <= 0) {
    return Math.max(0, Math.round(params.existingUnitCostMinor));
  }
  const prevValue = safeExistingQty * Math.max(0, params.existingUnitCostMinor);
  const nextValue = prevValue + Math.max(0, params.totalReceivedCostMinor);
  return Math.max(0, Math.round(nextValue / totalQty));
}

export interface NormalizedProduct extends Product {
  itemType: ItemClassification;
  canSell: boolean;
  trackInventory: boolean;
  canPurchase: boolean;
  isBomComponent: boolean;
  isInternalUse: boolean;
  allowBranchTransfer: boolean;
  trackExpiryBatch: boolean;
  allowDecimalQty: boolean;
  baseUnit: string;
  units: ProductUnitConfig[];
}

export function normalizeProduct(product: Product): NormalizedProduct {
  const itemType: ItemClassification = product.itemType || 'sellable';
  const defaults = getProductCapabilityDefaults(itemType);
  const baseUnit = normalizeUomCode(product.baseUnit || product.unit, 'PCS');

  const canSell = product.canSell !== undefined ? Boolean(product.canSell) : defaults.canSell;
  const trackInventory =
    itemType === 'service'
      ? Boolean(product.trackInventory ?? false)
      : product.trackInventory !== undefined
        ? Boolean(product.trackInventory)
        : defaults.trackInventory;
  const canPurchase =
    product.canPurchase !== undefined ? Boolean(product.canPurchase) : defaults.canPurchase;
  const isBomComponent =
    product.isBomComponent !== undefined ? Boolean(product.isBomComponent) : defaults.isBomComponent;
  const isInternalUse =
    product.isInternalUse !== undefined ? Boolean(product.isInternalUse) : defaults.isInternalUse;
  const allowBranchTransfer =
    product.allowBranchTransfer !== undefined
      ? Boolean(product.allowBranchTransfer)
      : defaults.allowBranchTransfer;
  const trackExpiryBatch =
    product.trackExpiryBatch !== undefined
      ? Boolean(product.trackExpiryBatch)
      : defaults.trackExpiryBatch;
  const allowDecimalQty =
    product.allowDecimalQty !== undefined
      ? Boolean(product.allowDecimalQty)
      : defaults.allowDecimalQty ||
        ['KG', 'G', 'LTR', 'ML', 'M', 'CM'].includes(baseUnit);

  let units: ProductUnitConfig[] = [];
  if (Array.isArray(product.units) && product.units.length > 0) {
    units = product.units.map((u) => ({
      ...u,
      unitCode: normalizeUomCode(u.unitCode, baseUnit),
      unitName: (u.unitName || u.unitCode || baseUnit).trim(),
      conversionFactor: validateConversionFactor(Number(u.conversionFactor || 1)),
      sellingPriceMinor: Math.max(0, Math.round(Number(u.sellingPriceMinor ?? 0))),
      wholesalePriceMinor:
        u.wholesalePriceMinor !== undefined
          ? Math.max(0, Math.round(Number(u.wholesalePriceMinor)))
          : undefined,
      minSellQty:
        u.minSellQty !== undefined && u.minSellQty > 0 ? roundStockQty(u.minSellQty, 4) : 1,
      barcode: u.barcode?.trim() || undefined,
      allowSelling: u.allowSelling !== undefined ? Boolean(u.allowSelling) : true,
      allowPurchasing: u.allowPurchasing !== undefined ? Boolean(u.allowPurchasing) : true,
      isDefaultSelling: Boolean(u.isDefaultSelling),
      isDefaultPurchase: Boolean(u.isDefaultPurchase),
      isActive: u.isActive !== undefined ? Boolean(u.isActive) : true,
    }));
  } else {
    const basePreset = DEFAULT_STANDARD_UOMS.find((u) => u.code === baseUnit);
    units.push({
      unitCode: baseUnit,
      unitName: basePreset?.name || baseUnit,
      conversionFactor: 1,
      sellingPriceMinor: Math.max(0, Math.round(product.sellingPriceMinor)),
      wholesalePriceMinor:
        product.wholesalePriceMinor !== undefined
          ? Math.max(0, Math.round(product.wholesalePriceMinor))
          : undefined,
      minSellQty: 1,
      barcode: product.barcode?.trim() || undefined,
      allowSelling: canSell,
      allowPurchasing: canPurchase,
      isDefaultSelling: true,
      isDefaultPurchase: true,
      isActive: true,
    });

    if (product.packUnit && product.unitsPerPack && product.unitsPerPack > 1) {
      const packCode = normalizeUomCode(product.packUnit, 'PACK');
      if (packCode !== baseUnit) {
        units.push({
          unitCode: packCode,
          unitName: product.packUnit.trim(),
          conversionFactor: product.unitsPerPack,
          sellingPriceMinor: Math.max(
            0,
            Math.round(product.sellingPriceMinor * product.unitsPerPack)
          ),
          wholesalePriceMinor:
            product.wholesalePriceMinor !== undefined
              ? Math.max(0, Math.round(product.wholesalePriceMinor * product.unitsPerPack))
              : undefined,
          minSellQty: 1,
          allowSelling: canSell,
          allowPurchasing: canPurchase,
          isDefaultSelling: false,
          isDefaultPurchase: false,
          isActive: true,
        });
      }
    }
  }

  // Ensure base unit row exists at factor 1
  if (!units.some((u) => u.unitCode === baseUnit || u.conversionFactor === 1)) {
    const basePreset = DEFAULT_STANDARD_UOMS.find((u) => u.code === baseUnit);
    units.unshift({
      unitCode: baseUnit,
      unitName: basePreset?.name || baseUnit,
      conversionFactor: 1,
      sellingPriceMinor: Math.max(0, Math.round(product.sellingPriceMinor)),
      wholesalePriceMinor: product.wholesalePriceMinor,
      minSellQty: 1,
      barcode: product.barcode?.trim() || undefined,
      allowSelling: canSell,
      allowPurchasing: canPurchase,
      isDefaultSelling: !units.some((u) => u.isDefaultSelling),
      isDefaultPurchase: !units.some((u) => u.isDefaultPurchase),
      isActive: true,
    });
  }

  return {
    ...product,
    itemType,
    canSell,
    trackInventory,
    canPurchase,
    isBomComponent,
    isInternalUse,
    allowBranchTransfer,
    trackExpiryBatch,
    allowDecimalQty,
    baseUnit,
    units,
  };
}

export function getEffectiveBranchBasePriceMinor(
  product: Product,
  branchId?: string,
  branchInv?: BranchInventory | null
): number {
  if (branchId && product.branchSellingPrices && product.branchSellingPrices[branchId] !== undefined) {
    return Math.max(0, Math.round(Number(product.branchSellingPrices[branchId])));
  }
  if (branchInv && branchInv.sellingPriceMinor !== undefined) {
    return Math.max(0, Math.round(Number(branchInv.sellingPriceMinor)));
  }
  return Math.max(0, Math.round(product.sellingPriceMinor));
}

export function getSellableUnitsForProduct(
  product: Product,
  branchId?: string,
  branchInv?: BranchInventory | null
): ProductUnitConfig[] {
  const norm = normalizeProduct(product);
  const branchBasePrice = getEffectiveBranchBasePriceMinor(product, branchId, branchInv);
  const catalogBasePrice = Math.max(0, Math.round(product.sellingPriceMinor));
  const branchRatio = catalogBasePrice > 0 ? branchBasePrice / catalogBasePrice : 1;

  const list = norm.units
    .filter((u) => u.isActive && u.allowSelling)
    .map((u) => {
      if (branchId && product.branchSellingPrices?.[branchId] !== undefined) {
        const adjusted =
          u.conversionFactor === 1
            ? branchBasePrice
            : Math.max(0, Math.round(u.sellingPriceMinor * branchRatio));
        return { ...u, sellingPriceMinor: adjusted };
      }
      if (u.conversionFactor === 1 && branchInv && branchInv.sellingPriceMinor !== undefined) {
        return { ...u, sellingPriceMinor: branchBasePrice };
      }
      return u;
    });

  return list.sort((a, b) => Number(b.isDefaultSelling) - Number(a.isDefaultSelling));
}

export function getPurchaseUnitsForProduct(product: Product): ProductUnitConfig[] {
  const norm = normalizeProduct(product);
  const list = norm.units.filter((u) => u.isActive && u.allowPurchasing);
  return list.sort((a, b) => Number(b.isDefaultPurchase) - Number(a.isDefaultPurchase));
}

export function resolveUnitConfigForProduct(
  product: Product,
  unitCode?: string,
  branchId?: string,
  branchInv?: BranchInventory | null
): ProductUnitConfig {
  const norm = normalizeProduct(product);
  const code = unitCode ? normalizeUomCode(unitCode) : '';
  const matched =
    (code ? norm.units.find((u) => u.isActive && u.unitCode === code) : undefined) ||
    norm.units.find((u) => u.isActive && u.isDefaultSelling) ||
    norm.units[0];

  if (
    matched.conversionFactor === 1 &&
    (branchId || branchInv)
  ) {
    return {
      ...matched,
      sellingPriceMinor: getEffectiveBranchBasePriceMinor(product, branchId, branchInv),
    };
  }
  return matched;
}

export interface ProductScanMatch {
  product: Product;
  matchedUnit: ProductUnitConfig | null;
}

export function resolveBarcodeOrSkuWithUnit(
  products: Product[],
  activeBranchId: string,
  rawCode: string,
  options?: { sellableOnly?: boolean }
): ProductScanMatch | null {
  const normalized = rawCode.trim().toLowerCase();
  if (!normalized) return null;

  const eligible = products.filter((p) => {
    if (!isProductAvailableAtBranch(p, activeBranchId)) return false;
    if (options?.sellableOnly && normalizeProduct(p).canSell === false) return false;
    return true;
  });

  // 1. Unit-specific barcode takes top priority so carton/pack barcode picks exact unit
  for (const p of eligible) {
    const units = p.units || [];
    const matchedUnit = units.find(
      (u) => u.isActive !== false && u.barcode && u.barcode.trim().toLowerCase() === normalized
    );
    if (matchedUnit) {
      return { product: p, matchedUnit };
    }
  }

  // 2. Primary barcode match
  const barcodeMatch = eligible.find(
    (p) => p.barcode && p.barcode.trim().toLowerCase() === normalized
  );
  if (barcodeMatch) {
    return {
      product: barcodeMatch,
      matchedUnit: resolveUnitConfigForProduct(barcodeMatch, barcodeMatch.baseUnit || barcodeMatch.unit),
    };
  }

  // 3. SKU match
  const skuMatch = eligible.find((p) => p.sku.trim().toLowerCase() === normalized);
  if (skuMatch) {
    return {
      product: skuMatch,
      matchedUnit: resolveUnitConfigForProduct(skuMatch),
    };
  }

  // 4. EAN-13 <-> UPC-A equivalence on product or unit barcodes
  if (/^\d{12,13}$/.test(normalized)) {
    const ean13Equivalent = normalized.length === 12 ? `0${normalized}` : normalized;
    const upc12Equivalent =
      normalized.length === 13 && normalized.startsWith('0') ? normalized.slice(1) : normalized;

    for (const p of eligible) {
      for (const u of p.units || []) {
        const uBc = u.barcode?.trim();
        if (uBc && /^\d{12,13}$/.test(uBc)) {
          const uAs13 = uBc.length === 12 ? `0${uBc}` : uBc;
          if (uAs13 === ean13Equivalent || uBc === upc12Equivalent) {
            return { product: p, matchedUnit: u };
          }
        }
      }
      const bc = p.barcode?.trim();
      if (bc && /^\d{12,13}$/.test(bc)) {
        const bcAs13 = bc.length === 12 ? `0${bc}` : bc;
        if (bcAs13 === ean13Equivalent || bc === upc12Equivalent) {
          return {
            product: p,
            matchedUnit: resolveUnitConfigForProduct(p, p.baseUnit || p.unit),
          };
        }
      }
    }
  }

  return null;
}

export function computeBomComponentBaseQty(comp: BomComponent, multiplier = 1): number {
  const factor = comp.conversionFactor && comp.conversionFactor > 0 ? comp.conversionFactor : 1;
  return roundStockQty(comp.quantityPerUnit * factor * multiplier, 4);
}

export function computeBomCostAndAvailability(params: {
  bom: ManufacturingBom;
  products: Product[];
  branchInventory: BranchInventory[];
  branchId: string;
}): {
  materialCostPerBatchMinor: number;
  totalBatchCostMinor: number;
  estimatedUnitCostMinor: number;
  maxBatchesAvailable: number;
  maxUnitsAvailable: number;
  lowStockWarnings: string[];
  missingIngredients: string[];
} {
  const productById = new Map(params.products.map((p) => [p.productId, p]));
  const invByProductId = new Map(
    params.branchInventory
      .filter((i) => i.branchId === params.branchId)
      .map((i) => [i.productId, i])
  );

  let materialCostPerBatchMinor = 0;
  let maxBatchesAvailable = Infinity;
  const lowStockWarnings: string[] = [];
  const missingIngredients: string[] = [];

  for (const comp of params.bom.components) {
    const baseQty = computeBomComponentBaseQty(comp, 1);
    const prod = productById.get(comp.productId);
    const inv = invByProductId.get(comp.productId);
    const compUnitCostMinor = Number(
      inv?.costPriceMinor ?? prod?.costPriceMinor ?? comp.unitCostMinor ?? 0
    );
    materialCostPerBatchMinor += Math.round(baseQty * compUnitCostMinor);

    const norm = prod ? normalizeProduct(prod) : null;
    if (norm && !norm.trackInventory) continue;

    const available = Number(inv?.quantityAvailable ?? 0);
    const reorder = Number(inv?.reorderLevel ?? prod?.minimumStock ?? 0);
    if (available <= reorder && reorder > 0) {
      lowStockWarnings.push(`${comp.productName} (${available} <= ${reorder})`);
    }
    if (baseQty > 0 && !comp.isOptional) {
      const batchesForComp = available <= 0 ? 0 : Math.floor(available / baseQty);
      if (batchesForComp < maxBatchesAvailable) {
        maxBatchesAvailable = batchesForComp;
      }
      if (available < baseQty) {
        missingIngredients.push(`${comp.productName} (need ${baseQty}, have ${available})`);
      }
    }
  }

  const safeBatches = maxBatchesAvailable === Infinity ? 9999 : Math.max(0, maxBatchesAvailable);
  const yieldQty = Math.max(0.0001, params.bom.batchYieldQuantity || 1);
  const totalBatchCostMinor = materialCostPerBatchMinor + Math.max(0, params.bom.overheadCostMinor || 0);
  const estimatedUnitCostMinor = Math.round(totalBatchCostMinor / yieldQty);
  const maxUnitsAvailable = roundStockQty(safeBatches * yieldQty, 4);

  return {
    materialCostPerBatchMinor,
    totalBatchCostMinor,
    estimatedUnitCostMinor,
    maxBatchesAvailable: safeBatches,
    maxUnitsAvailable,
    lowStockWarnings,
    missingIngredients,
  };
}

export function computeBundleCostMarginAndAvailability(params: {
  bundleProduct: Product;
  products: Product[];
  branchInventory: BranchInventory[];
  branchId: string;
}): {
  totalComponentCostMinor: number;
  totalStandaloneSellingMinor: number;
  bundleSellingPriceMinor: number;
  marginMinor: number;
  marginPct: number;
  maxBundlesAvailable: number;
  shortfalls: string[];
} {
  const bundleItems: BundleComponent[] = params.bundleProduct.bundleItems || [];
  const productById = new Map(params.products.map((p) => [p.productId, p]));
  const invByProductId = new Map(
    params.branchInventory
      .filter((i) => i.branchId === params.branchId)
      .map((i) => [i.productId, i])
  );

  let totalComponentCostMinor = 0;
  let totalStandaloneSellingMinor = 0;
  let maxBundlesAvailable = Infinity;
  const shortfalls: string[] = [];

  for (const item of bundleItems) {
    const prod = productById.get(item.productId);
    const inv = invByProductId.get(item.productId);
    const factor = item.conversionFactor > 0 ? item.conversionFactor : 1;
    const baseNeeded = roundStockQty(item.quantity * factor, 4);
    const unitCost = Number(inv?.costPriceMinor ?? prod?.costPriceMinor ?? item.unitCostMinor ?? 0);
    const unitSell = Number(inv?.sellingPriceMinor ?? prod?.sellingPriceMinor ?? 0);

    totalComponentCostMinor += Math.round(baseNeeded * unitCost);
    totalStandaloneSellingMinor += Math.round(baseNeeded * unitSell);

    const norm = prod ? normalizeProduct(prod) : null;
    if (norm && !norm.trackInventory) continue;

    const available = Number(inv?.quantityAvailable ?? 0);
    if (baseNeeded > 0) {
      const possible = available <= 0 ? 0 : Math.floor(available / baseNeeded);
      if (possible < maxBundlesAvailable) {
        maxBundlesAvailable = possible;
      }
      if (available < baseNeeded) {
        shortfalls.push(`${item.productName} (need ${baseNeeded}, have ${available})`);
      }
    }
  }

  const bundleSellingPriceMinor = getEffectiveBranchBasePriceMinor(
    params.bundleProduct,
    params.branchId,
    invByProductId.get(params.bundleProduct.productId)
  );

  if (params.bundleProduct.bundleDeductionMode === 'assembled_stock') {
    const assembledInv = invByProductId.get(params.bundleProduct.productId);
    maxBundlesAvailable = Math.max(0, Math.floor(Number(assembledInv?.quantityAvailable ?? 0)));
  }

  const marginMinor = bundleSellingPriceMinor - totalComponentCostMinor;
  const marginPct =
    bundleSellingPriceMinor > 0
      ? Math.round((marginMinor / bundleSellingPriceMinor) * 1000) / 10
      : 0;

  return {
    totalComponentCostMinor,
    totalStandaloneSellingMinor,
    bundleSellingPriceMinor,
    marginMinor,
    marginPct,
    maxBundlesAvailable: maxBundlesAvailable === Infinity ? 9999 : Math.max(0, maxBundlesAvailable),
    shortfalls,
  };
}

export function normalizeProductNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function findDuplicateProductByName<T extends { productId: string; name: string }>(
  products: T[],
  candidateName: string,
  excludeProductId?: string
): T | null {
  const key = normalizeProductNameKey(candidateName);
  if (!key) return null;
  return (
    products.find(
      (p) => p.productId !== excludeProductId && normalizeProductNameKey(p.name) === key
    ) || null
  );
}
