import type { Branch, BranchInventory, Product, StockTransfer } from '../types/pos';
import { isProductAvailableAtBranch } from './barcode';

export const DEFAULT_BRANCH_STORAGE_LOCATIONS: string[] = [
  'Main Sales Floor',
  'Backroom Storage',
  'Warehouse Bay',
  'Receiving Dock',
  'Display Shelf',
];

export function parseStorageLocationsInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of raw.split(/[\n,;]+/)) {
    const cleaned = part.trim().slice(0, 64);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= 30) break;
  }

  return result;
}

export function getBranchStorageLocations(branch?: Branch | null): string[] {
  const configured = (branch?.storageLocations || [])
    .map((loc) => loc.trim())
    .filter(Boolean);
  return configured.length > 0 ? configured : DEFAULT_BRANCH_STORAGE_LOCATIONS;
}

export function formatBranchAddressSummary(branch?: Branch | null): string {
  if (!branch) return '';
  return [branch.address, branch.city, branch.region, branch.country]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ');
}

export type TransferDirectionFilter = 'all' | 'outbound' | 'inbound';

export interface TransferFilterCriteria {
  statusFilter?: string;
  branchFilter?: string;
  direction?: TransferDirectionFilter;
  searchQuery?: string;
}

export function filterStockTransfersByLocation(
  transfers: StockTransfer[],
  branchesById: Map<string, Branch>,
  criteria: TransferFilterCriteria
): StockTransfer[] {
  const statusFilter = criteria.statusFilter || 'all';
  const branchFilter = criteria.branchFilter || 'all';
  const direction = criteria.direction || 'all';
  const q = (criteria.searchQuery || '').trim().toLowerCase();

  return transfers.filter((trf) => {
    if (statusFilter !== 'all' && trf.status !== statusFilter) {
      return false;
    }

    if (branchFilter !== 'all') {
      if (direction === 'outbound' && trf.sourceBranchId !== branchFilter) {
        return false;
      }
      if (direction === 'inbound' && trf.destinationBranchId !== branchFilter) {
        return false;
      }
      if (
        direction === 'all' &&
        trf.sourceBranchId !== branchFilter &&
        trf.destinationBranchId !== branchFilter
      ) {
        return false;
      }
    }

    if (q) {
      const srcBranch = branchesById.get(trf.sourceBranchId);
      const dstBranch = branchesById.get(trf.destinationBranchId);
      const haystack = [
        trf.transferNumber,
        trf.status,
        trf.notes,
        trf.sourceLocation,
        trf.destinationLocation,
        trf.currentTransitLocation,
        trf.dispatchCarrier,
        trf.estimatedArrival,
        srcBranch?.branchCode,
        srcBranch?.branchName,
        srcBranch?.city,
        srcBranch?.region,
        srcBranch?.address,
        dstBranch?.branchCode,
        dstBranch?.branchName,
        dstBranch?.city,
        dstBranch?.region,
        dstBranch?.address,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      if (!haystack.includes(q)) {
        return false;
      }
    }

    return true;
  });
}

export interface TransferRouteSummary {
  originBranchLabel: string;
  originAddress: string;
  originZone: string;
  transitCheckpoint: string;
  carrier: string;
  eta: string;
  destinationBranchLabel: string;
  destinationAddress: string;
  destinationZone: string;
}

export function buildTransferRouteSummary(
  trf: StockTransfer,
  branchesById: Map<string, Branch>
): TransferRouteSummary {
  const srcBranch = branchesById.get(trf.sourceBranchId);
  const dstBranch = branchesById.get(trf.destinationBranchId);

  const originBranchLabel = srcBranch
    ? `${srcBranch.branchCode} · ${srcBranch.branchName}`
    : trf.sourceBranchId;
  const destinationBranchLabel = dstBranch
    ? `${dstBranch.branchCode} · ${dstBranch.branchName}`
    : trf.destinationBranchId;

  const fallbackTransit =
    trf.status === 'received'
      ? `Delivered to ${destinationBranchLabel}`
      : trf.status === 'partially_received'
        ? `Partially delivered at ${destinationBranchLabel}`
        : trf.status === 'dispatched'
          ? `In transit from ${originBranchLabel} to ${destinationBranchLabel}`
          : trf.status === 'approved'
            ? `Staged for dispatch at ${originBranchLabel}`
            : `Pending dispatch at ${originBranchLabel}`;

  return {
    originBranchLabel,
    originAddress: formatBranchAddressSummary(srcBranch) || 'Branch address not set',
    originZone: trf.sourceLocation?.trim() || 'Main Storage',
    transitCheckpoint: trf.currentTransitLocation?.trim() || fallbackTransit,
    carrier: trf.dispatchCarrier?.trim() || '—',
    eta: trf.estimatedArrival?.trim() || '—',
    destinationBranchLabel,
    destinationAddress: formatBranchAddressSummary(dstBranch) || 'Branch address not set',
    destinationZone: trf.destinationLocation?.trim() || 'Receiving Dock',
  };
}

export interface DestinationProductMatch {
  targetProductId: string;
  matchType: 'same_product' | 'matched_by_name' | 'new_to_branch';
  matchedProduct: Product | null;
}

export function normalizeProductNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function isExclusiveToBranch(product: Product, branchId: string): boolean {
  return (
    Array.isArray(product.availableBranchIds) &&
    product.availableBranchIds.length === 1 &&
    product.availableBranchIds[0] === branchId
  );
}

function isExplicitlyAssignedToBranch(product: Product, branchId: string): boolean {
  return Array.isArray(product.availableBranchIds) && product.availableBranchIds.includes(branchId);
}

/**
 * Checks whether a transferred product (by exact ID or normalized product name)
 * already exists in the receiving branch. If it exists there, returns the existing
 * product in the receiving branch so stock is added to it; otherwise flags it to
 * be created as a dedicated branch-marked product in the receiving branch.
 */
export function resolveDestinationBranchProduct(params: {
  sourceProductId: string;
  sourceProductName: string;
  destinationBranchId: string;
  products: Product[];
  branchInventory?: BranchInventory[];
}): DestinationProductMatch {
  const activeProducts = params.products.filter((p) => p.status === 'active');
  const sourceProd = params.products.find((p) => p.productId === params.sourceProductId) || null;
  const targetNameKey = normalizeProductNameKey(sourceProd?.name || params.sourceProductName);

  const destInvProductIds = params.branchInventory
    ? new Set(
        params.branchInventory
          .filter((inv) => inv.branchId === params.destinationBranchId)
          .map((inv) => inv.productId)
      )
    : null;

  const isLegacyUnassignedAvailable = (p: Product): boolean =>
    p.availableBranchIds === undefined &&
    (!destInvProductIds || destInvProductIds.has(p.productId));

  // 1. Prefer an active product marked exclusively for the receiving branch
  if (sourceProd && sourceProd.status === 'active' && isExclusiveToBranch(sourceProd, params.destinationBranchId)) {
    return {
      targetProductId: sourceProd.productId,
      matchType: 'same_product',
      matchedProduct: sourceProd,
    };
  }

  if (targetNameKey) {
    const exclusiveMatches = activeProducts.filter(
      (p) =>
        p.productId !== params.sourceProductId &&
        isExclusiveToBranch(p, params.destinationBranchId) &&
        normalizeProductNameKey(p.name) === targetNameKey
    );

    if (exclusiveMatches.length > 0) {
      const sourceSku = sourceProd?.sku?.trim().toLowerCase();
      const skuMatch = sourceSku
        ? exclusiveMatches.find((p) => p.sku.trim().toLowerCase() === sourceSku)
        : undefined;
      const chosen = skuMatch || exclusiveMatches[0];
      return {
        targetProductId: chosen.productId,
        matchType: 'matched_by_name',
        matchedProduct: chosen,
      };
    }
  }

  // 2. Fall back to source product only if it is already explicitly assigned to destination
  // (or legacy undefined with existing inventory there)
  if (
    sourceProd &&
    sourceProd.status === 'active' &&
    (isExplicitlyAssignedToBranch(sourceProd, params.destinationBranchId) ||
      isLegacyUnassignedAvailable(sourceProd))
  ) {
    return {
      targetProductId: sourceProd.productId,
      matchType: 'same_product',
      matchedProduct: sourceProd,
    };
  }

  // 3. Fall back to any other active product assigned to destination branch matching by name
  if (targetNameKey) {
    const nameMatches = activeProducts.filter(
      (p) =>
        p.productId !== params.sourceProductId &&
        normalizeProductNameKey(p.name) === targetNameKey &&
        (isExplicitlyAssignedToBranch(p, params.destinationBranchId) ||
          isLegacyUnassignedAvailable(p)) &&
        isProductAvailableAtBranch(p, params.destinationBranchId)
    );

    if (nameMatches.length > 0) {
      const sourceSku = sourceProd?.sku?.trim().toLowerCase();
      const skuMatch = sourceSku
        ? nameMatches.find((p) => p.sku.trim().toLowerCase() === sourceSku)
        : undefined;
      const chosen = skuMatch || nameMatches[0];
      return {
        targetProductId: chosen.productId,
        matchType: 'matched_by_name',
        matchedProduct: chosen,
      };
    }
  }

  return {
    targetProductId: params.sourceProductId,
    matchType: 'new_to_branch',
    matchedProduct: null,
  };
}
