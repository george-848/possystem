import type {
  Branch,
  BranchInventory,
  InventoryLocation,
  LocationInventory,
  Organization,
  PresetLocationType,
  Product,
  Role,
  StockMovement,
  StockTransfer,
  TransferItem,
  TransferType,
  UserProfile,
} from '../types/pos';
import {
  convertToBaseQty,
  normalizeProduct,
  normalizeProductNameKey,
  roundStockQty,
} from './inventoryEngineMath';

export interface PresetLocationTypeMeta {
  value: PresetLocationType;
  label: string;
  shortTag: string;
  isWarehouse: boolean;
  defaultSellable: boolean;
  defaultCodePrefix: string;
}

export const PRESET_LOCATION_TYPES: PresetLocationTypeMeta[] = [
  {
    value: 'main_warehouse',
    label: 'Main Warehouse',
    shortTag: 'WH-MAIN',
    isWarehouse: true,
    defaultSellable: true,
    defaultCodePrefix: 'WH',
  },
  {
    value: 'secondary_warehouse',
    label: 'Secondary Warehouse',
    shortTag: 'WH-SEC',
    isWarehouse: true,
    defaultSellable: false,
    defaultCodePrefix: 'WHS',
  },
  {
    value: 'distribution_centre',
    label: 'Distribution Centre',
    shortTag: 'DC',
    isWarehouse: true,
    defaultSellable: false,
    defaultCodePrefix: 'DC',
  },
  {
    value: 'retail_store',
    label: 'Retail Store',
    shortTag: 'RET',
    isWarehouse: false,
    defaultSellable: true,
    defaultCodePrefix: 'RET',
  },
  {
    value: 'sales_floor',
    label: 'Sales Floor',
    shortTag: 'FLR',
    isWarehouse: false,
    defaultSellable: true,
    defaultCodePrefix: 'FLR',
  },
  {
    value: 'stockroom',
    label: 'Stockroom',
    shortTag: 'STK',
    isWarehouse: false,
    defaultSellable: false,
    defaultCodePrefix: 'STK',
  },
  {
    value: 'cold_room',
    label: 'Cold Room',
    shortTag: 'CLD',
    isWarehouse: false,
    defaultSellable: false,
    defaultCodePrefix: 'CLD',
  },
  {
    value: 'storage_room',
    label: 'Storage Room',
    shortTag: 'STR',
    isWarehouse: false,
    defaultSellable: false,
    defaultCodePrefix: 'STR',
  },
  {
    value: 'other',
    label: 'Other / Custom',
    shortTag: 'OTH',
    isWarehouse: false,
    defaultSellable: false,
    defaultCodePrefix: 'LOC',
  },
];

export function getLocationTypeLabel(
  locationType: PresetLocationType,
  customTypeName?: string
): string {
  if (locationType === 'other' && customTypeName?.trim()) {
    return customTypeName.trim();
  }
  return (
    PRESET_LOCATION_TYPES.find((t) => t.value === locationType)?.label ||
    customTypeName?.trim() ||
    locationType
  );
}

export function isWarehouseLocationType(locationType: PresetLocationType): boolean {
  return ['main_warehouse', 'secondary_warehouse', 'distribution_centre'].includes(locationType);
}

export function getDefaultLocationId(branchId: string): string {
  const safe = branchId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return `loc_${safe}_default`;
}

export function getLocationInventoryDocId(locationId: string, productId: string): string {
  return `${locationId}_${productId}`;
}

export function generateLocationCode(
  branchCode: string,
  locationType: PresetLocationType,
  existingCodes: string[]
): string {
  const prefixBranch = (branchCode || 'BR')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6) || 'BR';
  const typeMeta = PRESET_LOCATION_TYPES.find((t) => t.value === locationType);
  const typePrefix = typeMeta?.defaultCodePrefix || 'LOC';
  const normalizedSet = new Set(existingCodes.map((c) => c.trim().toUpperCase()));

  for (let i = 1; i <= 999; i += 1) {
    const candidate = `${prefixBranch}-${typePrefix}-${String(i).padStart(2, '0')}`;
    if (!normalizedSet.has(candidate)) {
      return candidate;
    }
  }
  return `${prefixBranch}-${typePrefix}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

export interface LocationMigrationPlan {
  locationsToCreate: Omit<InventoryLocation, 'createdAt' | 'updatedAt'>[];
  locationInventoryToCreate: Omit<LocationInventory, 'updatedAt'>[];
  movementsToCreate: Omit<StockMovement, 'createdAt'>[];
  defaultLocationByBranchId: Record<string, string>;
}

/**
 * Builds an idempotent migration plan that:
 * 1) Ensures every branch has at least one active location (default: Main Warehouse).
 * 2) Migrates legacy `branchInventory` stock quantities into the branch's default
 *    location ONLY where no `locationInventory` records exist yet for that `(branchId, productId)`.
 * Re-running produces 0 new records and never duplicates stock.
 */
export function buildLocationMigrationPlan(params: {
  organizationId: string;
  branches: Branch[];
  existingLocations: InventoryLocation[];
  branchInventory: BranchInventory[];
  existingLocationInventory: LocationInventory[];
  performedBy: string;
}): LocationMigrationPlan {
  const {
    organizationId,
    branches,
    existingLocations,
    branchInventory,
    existingLocationInventory,
    performedBy,
  } = params;

  const orgBranches = branches.filter((b) => b.organizationId === organizationId);
  const orgLocations = existingLocations.filter((l) => l.organizationId === organizationId);
  const orgBranchInv = branchInventory.filter((i) => i.organizationId === organizationId);
  const orgLocInv = existingLocationInventory.filter((i) => i.organizationId === organizationId);

  const usedCodes = orgLocations.map((l) => l.code);
  const locationsToCreate: Omit<InventoryLocation, 'createdAt' | 'updatedAt'>[] = [];
  const defaultLocationByBranchId: Record<string, string> = {};

  for (const branch of orgBranches) {
    const branchLocs = orgLocations.filter((l) => l.branchId === branch.branchId);
    const defaultLoc =
      branchLocs.find((l) => l.isDefault && l.status === 'active') ||
      branchLocs.find((l) => l.status === 'active') ||
      branchLocs[0];

    if (defaultLoc) {
      defaultLocationByBranchId[branch.branchId] = defaultLoc.locationId;
    } else {
      const defaultId = getDefaultLocationId(branch.branchId);
      const code = generateLocationCode(branch.branchCode, 'main_warehouse', usedCodes);
      usedCodes.push(code);
      locationsToCreate.push({
        locationId: defaultId,
        organizationId,
        branchId: branch.branchId,
        name: 'Main Warehouse',
        code,
        locationType: 'main_warehouse',
        isDefault: true,
        isSellableLocation: true,
        allowNegativeStock: false,
        description: `Primary default inventory warehouse for ${branch.branchName}`,
        address: branch.address || branch.city || '',
        managerName: branch.managerName || '',
        assignedUserIds: [],
        locationPermissions: {},
        status: 'active',
        createdBy: performedBy || 'system_migration',
      });
      defaultLocationByBranchId[branch.branchId] = defaultId;
    }
  }

  // Track which (branchId, productId) already have ANY locationInventory record
  const migratedBranchProductKeys = new Set<string>();
  const existingDocIds = new Set<string>();
  for (const row of orgLocInv) {
    migratedBranchProductKeys.add(`${row.branchId}__${row.productId}`);
    existingDocIds.add(row.locationInventoryId);
  }

  const locationInventoryToCreate: Omit<LocationInventory, 'updatedAt'>[] = [];
  const movementsToCreate: Omit<StockMovement, 'createdAt'>[] = [];

  for (const inv of orgBranchInv) {
    const defaultLocId = defaultLocationByBranchId[inv.branchId];
    if (!defaultLocId) continue;
    const branchProdKey = `${inv.branchId}__${inv.productId}`;
    const docId = getLocationInventoryDocId(defaultLocId, inv.productId);
    if (migratedBranchProductKeys.has(branchProdKey) || existingDocIds.has(docId)) {
      continue;
    }

    const qty = roundStockQty(Number(inv.quantityAvailable || 0), 4);
    migratedBranchProductKeys.add(branchProdKey);
    existingDocIds.add(docId);

    locationInventoryToCreate.push({
      locationInventoryId: docId,
      organizationId,
      branchId: inv.branchId,
      locationId: defaultLocId,
      productId: inv.productId,
      quantityOnHand: qty,
      reservedQuantity: 0,
      availableQuantity: qty,
      damagedQuantity: 0,
      inTransitQuantity: 0,
      expiredQuantity: 0,
      reorderLevel: Number(inv.reorderLevel || 0),
      costPriceMinor: Math.round(Number(inv.costPriceMinor || 0)),
      sellingPriceMinor: Math.round(Number(inv.sellingPriceMinor || 0)),
      binLabel: inv.storageLocation || undefined,
    });

    if (qty !== 0) {
      movementsToCreate.push({
        movementId: `mov_mig_${docId}`.slice(0, 120),
        organizationId,
        branchId: inv.branchId,
        locationId: defaultLocId,
        locationName: 'Main Warehouse',
        productId: inv.productId,
        movementType: 'opening_stock',
        quantity: qty,
        previousQuantity: 0,
        newQuantity: qty,
        unitCostMinor: Math.round(Number(inv.costPriceMinor || 0)),
        referenceType: 'location_migration',
        referenceId: defaultLocId,
        referenceNumber: 'LOC-MIGRATION',
        reason: 'Migrated legacy branch inventory balance into default Main Warehouse location',
        status: 'posted',
        performedBy: performedBy || 'system_migration',
      });
    }
  }

  return {
    locationsToCreate,
    locationInventoryToCreate,
    movementsToCreate,
    defaultLocationByBranchId,
  };
}

export function canUserAccessLocation(
  user: UserProfile | null,
  role: Role | null,
  location: InventoryLocation
): boolean {
  if (!user || user.accountStatus !== 'active') return false;
  if (user.organizationId !== location.organizationId) return false;
  if (role?.scope === 'organization' && role.isActive) return true;
  if (!user.branchIds.includes(location.branchId)) return false;

  // If location explicitly restricts staff via assignedUserIds (non-empty), check membership/manager
  if (Array.isArray(location.assignedUserIds) && location.assignedUserIds.length > 0) {
    if (
      location.managerUserId === user.uid ||
      location.assignedUserIds.includes(user.uid)
    ) {
      return true;
    }
    // User-level assignedLocationIds can also authorize if explicitly listed
    if (Array.isArray(user.assignedLocationIds) && user.assignedLocationIds.includes(location.locationId)) {
      return true;
    }
    return false;
  }

  if (Array.isArray(user.assignedLocationIds) && user.assignedLocationIds.length > 0) {
    return (
      user.assignedLocationIds.includes(location.locationId) ||
      location.managerUserId === user.uid
    );
  }

  return true;
}

export function hasLocationPermission(
  user: UserProfile | null,
  role: Role | null,
  location: InventoryLocation,
  permissionId: string
): boolean {
  if (!canUserAccessLocation(user, role, location)) return false;
  if (role?.scope === 'organization' && role.isActive) return true;
  if (user && location.managerUserId === user.uid) return true;

  const userLocPerms = user ? location.locationPermissions?.[user.uid] : undefined;
  if (Array.isArray(userLocPerms) && userLocPerms.length > 0) {
    return userLocPerms.includes(permissionId);
  }
  return true;
}

export function getLocationStockQuantity(params: {
  locationId: string;
  productId: string;
  locationInventory: LocationInventory[];
}): number {
  const row = params.locationInventory.find(
    (li) =>
      li.locationId === params.locationId &&
      li.productId === params.productId &&
      li.status !== 'archived'
  );
  return roundStockQty(Number(row?.quantityOnHand ?? 0), 4);
}

export function computeConsolidatedBranchStock(params: {
  branchId: string;
  productId: string;
  locationInventory: LocationInventory[];
  branchInventory?: BranchInventory[];
}): {
  totalOnHand: number;
  totalReserved: number;
  totalAvailable: number;
  totalDamaged: number;
  totalInTransit: number;
  byLocation: LocationInventory[];
} {
  const allBranchRows = params.locationInventory.filter(
    (li) => li.branchId === params.branchId && li.productId === params.productId
  );
  const rows = allBranchRows.filter((li) => li.status !== 'archived');
  if (allBranchRows.length === 0) {
    const legacy = params.branchInventory?.find(
      (bi) => bi.branchId === params.branchId && bi.productId === params.productId
    );
    const qty = roundStockQty(Number(legacy?.quantityAvailable ?? 0), 4);
    return {
      totalOnHand: qty,
      totalReserved: 0,
      totalAvailable: qty,
      totalDamaged: 0,
      totalInTransit: 0,
      byLocation: [],
    };
  }
  if (rows.length === 0) {
    return {
      totalOnHand: 0,
      totalReserved: 0,
      totalAvailable: 0,
      totalDamaged: 0,
      totalInTransit: 0,
      byLocation: [],
    };
  }

  return rows.reduce(
    (acc, row) => ({
      totalOnHand: roundStockQty(acc.totalOnHand + Number(row.quantityOnHand || 0), 4),
      totalReserved: roundStockQty(acc.totalReserved + Number(row.reservedQuantity || 0), 4),
      totalAvailable: roundStockQty(acc.totalAvailable + Number(row.availableQuantity || 0), 4),
      totalDamaged: roundStockQty(acc.totalDamaged + Number(row.damagedQuantity || 0), 4),
      totalInTransit: roundStockQty(acc.totalInTransit + Number(row.inTransitQuantity || 0), 4),
      byLocation: rows,
    }),
    {
      totalOnHand: 0,
      totalReserved: 0,
      totalAvailable: 0,
      totalDamaged: 0,
      totalInTransit: 0,
      byLocation: rows,
    }
  );
}

export interface TransferValidationLine {
  productId: string;
  productName: string;
  requestedQuantity: number;
  unitCode?: string;
  conversionFactor?: number;
}

export function validateTransferRequest(params: {
  organization: Organization | null;
  transferType: TransferType;
  sourceLocation?: InventoryLocation | null;
  destinationLocation?: InventoryLocation | null;
  sourceBranchId: string;
  destinationBranchId: string;
  items: TransferValidationLine[];
  locationInventory: LocationInventory[];
  branchInventory?: BranchInventory[];
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const {
    organization,
    transferType,
    sourceLocation,
    destinationLocation,
    sourceBranchId,
    destinationBranchId,
    items,
    locationInventory,
    branchInventory = [],
  } = params;

  if (!sourceBranchId || !destinationBranchId) {
    errors.push('Source and destination branches are required.');
  }

  if (transferType === 'intra_branch') {
    if (sourceBranchId !== destinationBranchId) {
      errors.push('Intra-branch transfers require source and destination locations in the same branch.');
    }
  } else if (sourceBranchId === destinationBranchId) {
    errors.push('Inter-branch transfers require different source and destination branches.');
  }

  if (!sourceLocation || !destinationLocation) {
    errors.push('Active source and destination locations are required.');
  } else {
    if (sourceLocation.organizationId !== destinationLocation.organizationId) {
      errors.push('Cannot transfer stock between locations in different organizations.');
    }
    if (organization && sourceLocation.organizationId !== organization.organizationId) {
      errors.push('Source location does not belong to the active organization.');
    }
    if (sourceLocation.locationId === destinationLocation.locationId) {
      errors.push('Source and destination locations cannot be the same.');
    }
    if (sourceLocation.status !== 'active') {
      errors.push(`Source location "${sourceLocation.name}" is inactive.`);
    }
    if (destinationLocation.status !== 'active') {
      errors.push(`Destination location "${destinationLocation.name}" is inactive.`);
    }
    if (sourceLocation.branchId !== sourceBranchId) {
      errors.push('Source location does not belong to the selected source branch.');
    }
    if (destinationLocation.branchId !== destinationBranchId) {
      errors.push('Destination location does not belong to the selected destination branch.');
    }
  }

  if (!items || items.length === 0) {
    errors.push('Add at least one product to the transfer.');
  } else {
    const allowNegative = Boolean(
      organization?.allowNegativeInventory || sourceLocation?.allowNegativeStock
    );
    const seenProducts = new Set<string>();
    for (const item of items) {
      if (!item.productId) {
        errors.push('Every transfer line must select a valid product.');
        continue;
      }
      if (seenProducts.has(`${item.productId}__${item.unitCode || ''}`)) {
        errors.push(`Duplicate line for "${item.productName}". Combine quantities on one line.`);
      }
      seenProducts.add(`${item.productId}__${item.unitCode || ''}`);

      let baseQty = 0;
      try {
        baseQty = convertToBaseQty(item.requestedQuantity, item.conversionFactor || 1, true);
      } catch {
        errors.push(`Quantity for "${item.productName}" must be greater than zero.`);
        continue;
      }

      if (sourceLocation && !allowNegative) {
        const locRow = locationInventory.find(
          (li) => li.locationId === sourceLocation.locationId && li.productId === item.productId
        );
        const branchRow = branchInventory.find(
          (bi) => bi.branchId === sourceBranchId && bi.productId === item.productId
        );
        const available = locRow
          ? Number(locRow.availableQuantity ?? locRow.quantityOnHand ?? 0)
          : sourceLocation.isDefault && branchRow
            ? Number(branchRow.quantityAvailable || 0)
            : 0;
        if (available < baseQty) {
          errors.push(
            `Insufficient stock at ${sourceLocation.name} for "${item.productName}" (Available: ${available}, Requested base: ${baseQty}).`
          );
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export interface ProductLocationAssignmentCheck {
  allowed: boolean;
  outcome: 'existing_same_location' | 'new_to_locations' | 'conflict_other_location';
  existingLocationIds: string[];
  existingLocationNames: string[];
  message?: string;
}

/**
 * Enforces per-location product ownership on purchases and stock additions:
 * 1. Throws/blocks if the normalized product name already belongs to another active location in the branch.
 * 2. Allows adding if the product name does not yet belong to any active location in the branch.
 * 3. Allows adding up quantity normally if the product name already belongs to the same selected location.
 */
export function validateProductLocationAssignment(params: {
  branchId: string;
  targetLocationId?: string;
  targetLocationName?: string;
  productId: string;
  productName: string;
  products: Array<Pick<Product, 'productId' | 'name' | 'status'>>;
  locationInventory: Array<Pick<LocationInventory, 'branchId' | 'locationId' | 'productId' | 'status'>>;
  locations: Array<Pick<InventoryLocation, 'locationId' | 'name' | 'branchId' | 'status'>>;
}): ProductLocationAssignmentCheck {
  const cleanTargetLocId = (params.targetLocationId || '').trim();
  if (!cleanTargetLocId) {
    return {
      allowed: true,
      outcome: 'new_to_locations',
      existingLocationIds: [],
      existingLocationNames: [],
    };
  }

  const targetNameKey = normalizeProductNameKey(params.productName || '');
  const matchingProductIds = new Set<string>();
  if (params.productId) {
    matchingProductIds.add(params.productId);
  }
  if (targetNameKey) {
    for (const prod of params.products) {
      if (prod.status === 'archived') continue;
      if (normalizeProductNameKey(prod.name) === targetNameKey) {
        matchingProductIds.add(prod.productId);
      }
    }
  }

  const locationById = new Map(params.locations.map((l) => [l.locationId, l]));
  const existingLocIdSet = new Set<string>();

  for (const row of params.locationInventory) {
    if (row.branchId !== params.branchId) continue;
    if (row.status === 'archived') continue;
    if (!matchingProductIds.has(row.productId)) continue;
    const locMeta = locationById.get(row.locationId);
    if (locMeta && locMeta.status !== 'active') continue;
    existingLocIdSet.add(row.locationId);
  }

  const existingLocationIds = Array.from(existingLocIdSet);
  const existingLocationNames = existingLocationIds.map(
    (lid) => locationById.get(lid)?.name || lid
  );

  if (existingLocationIds.length === 0) {
    return {
      allowed: true,
      outcome: 'new_to_locations',
      existingLocationIds: [],
      existingLocationNames: [],
    };
  }

  if (existingLocIdSet.has(cleanTargetLocId)) {
    return {
      allowed: true,
      outcome: 'existing_same_location',
      existingLocationIds,
      existingLocationNames,
    };
  }

  const targetLocLabel =
    params.targetLocationName?.trim() ||
    locationById.get(cleanTargetLocId)?.name ||
    cleanTargetLocId;
  const existingLabel = existingLocationNames.join(', ');
  const displayName = params.productName.trim() || params.productId;

  return {
    allowed: false,
    outcome: 'conflict_other_location',
    existingLocationIds,
    existingLocationNames,
    message: `Product "${displayName}" already exists in ${existingLabel}. You cannot add it to ${targetLocLabel}; select ${existingLabel} to add more quantity.`,
  };
}

export interface LocationDashboardSummary {
  location: InventoryLocation;
  branchName: string;
  branchCode: string;
  distinctProducts: number;
  totalOnHandQty: number;
  totalDamagedQty: number;
  totalInTransitQty: number;
  totalStockValueMinor: number;
  totalRetailValueMinor: number;
  lowStockCount: number;
  outOfStockCount: number;
}

export function computeLocationMetrics(params: {
  location: InventoryLocation;
  branches: Branch[];
  products: Product[];
  locationInventory: LocationInventory[];
}): LocationDashboardSummary {
  const branch = params.branches.find((b) => b.branchId === params.location.branchId);
  const productById = new Map(params.products.map((p) => [p.productId, p]));
  const rows = params.locationInventory.filter((li) => {
    if (li.locationId !== params.location.locationId || li.status === 'archived') {
      return false;
    }
    if (params.products.length > 0) {
      const prod = productById.get(li.productId);
      if (!prod || prod.status === 'archived') {
        return false;
      }
    }
    return true;
  });

  let totalOnHandQty = 0;
  let totalDamagedQty = 0;
  let totalInTransitQty = 0;
  let totalStockValueMinor = 0;
  let totalRetailValueMinor = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  const distinctProductIds = new Set<string>();

  for (const row of rows) {
    distinctProductIds.add(row.productId);
    const prod = productById.get(row.productId);
    const isTracked = prod ? normalizeProduct(prod).trackInventory : true;
    const qty = Number(row.quantityOnHand || 0);
    const cost = Number(row.costPriceMinor ?? prod?.costPriceMinor ?? 0);
    const sell = Number(row.sellingPriceMinor ?? prod?.sellingPriceMinor ?? 0);
    const reorder = Number(row.reorderLevel ?? prod?.minimumStock ?? 0);

    if (isTracked) {
      totalOnHandQty = roundStockQty(totalOnHandQty + qty, 4);
      totalDamagedQty = roundStockQty(totalDamagedQty + Number(row.damagedQuantity || 0), 4);
      totalInTransitQty = roundStockQty(totalInTransitQty + Number(row.inTransitQuantity || 0), 4);
      if (qty > 0) {
        totalStockValueMinor += Math.round(qty * cost);
        totalRetailValueMinor += Math.round(qty * sell);
      }
      if (qty <= 0) {
        outOfStockCount += 1;
      } else if (reorder > 0 && qty <= reorder) {
        lowStockCount += 1;
      }
    }
  }

  return {
    location: params.location,
    branchName: branch?.branchName || params.location.branchId,
    branchCode: branch?.branchCode || '—',
    distinctProducts: distinctProductIds.size,
    totalOnHandQty,
    totalDamagedQty,
    totalInTransitQty,
    totalStockValueMinor,
    totalRetailValueMinor,
    lowStockCount,
    outOfStockCount,
  };
}

export interface InTransitTransferItemView {
  transferId: string;
  transferNumber: string;
  transferType: TransferType;
  branchName: string;
  sourceLocationId?: string;
  sourceLocationName: string;
  destinationLocationId?: string;
  destinationLocationName: string;
  productId: string;
  productName: string;
  unitCode: string;
  dispatchedEnteredQty: number;
  dispatchedBaseQty: number;
  receivedBaseQty: number;
  inTransitBaseQty: number;
  damagedQty: number;
  missingQty: number;
  dispatchedAt?: string;
  expectedArrivalDate?: string;
  status: StockTransfer['status'];
}

export function computeInTransitRows(params: {
  transfers: StockTransfer[];
  transferItemsByTransferId: Record<string, TransferItem[]>;
  branches: Branch[];
  locations: InventoryLocation[];
}): InTransitTransferItemView[] {
  const branchById = new Map(params.branches.map((b) => [b.branchId, b]));
  const locById = new Map(params.locations.map((l) => [l.locationId, l]));
  const rows: InTransitTransferItemView[] = [];

  for (const trf of params.transfers) {
    if (!['in_transit', 'dispatched', 'partially_received'].includes(trf.status)) {
      continue;
    }
    const items = params.transferItemsByTransferId[trf.transferId] || [];
    const srcBranch = branchById.get(trf.sourceBranchId);
    const dstBranch = branchById.get(trf.destinationBranchId);
    const srcLoc = trf.sourceLocationId ? locById.get(trf.sourceLocationId) : undefined;
    const dstLoc = trf.destinationLocationId ? locById.get(trf.destinationLocationId) : undefined;
    const tType: TransferType =
      trf.transferType || (trf.sourceBranchId === trf.destinationBranchId ? 'intra_branch' : 'inter_branch');

    for (const item of items) {
      const factor = item.conversionFactor && item.conversionFactor > 0 ? item.conversionFactor : 1;
      const baseReq =
        item.baseRequestedQty !== undefined
          ? item.baseRequestedQty
          : roundStockQty(item.requestedQuantity * factor, 4);
      const baseRec =
        item.baseReceivedQty !== undefined
          ? item.baseReceivedQty
          : roundStockQty(item.receivedQuantity * factor, 4);
      const damagedBase = roundStockQty(Number(item.damagedQuantity || 0) * factor, 4);
      const missingBase = roundStockQty(Number(item.missingQuantity || 0) * factor, 4);
      const computedTransit =
        item.inTransitQuantity !== undefined
          ? roundStockQty(item.inTransitQuantity, 4)
          : roundStockQty(Math.max(0, baseReq - baseRec - damagedBase - missingBase), 4);

      if (computedTransit <= 0 && trf.status === 'partially_received') {
        continue;
      }

      rows.push({
        transferId: trf.transferId,
        transferNumber: trf.transferNumber,
        transferType: tType,
        branchName:
          tType === 'intra_branch'
            ? srcBranch?.branchName || trf.sourceBranchId
            : `${srcBranch?.branchName || trf.sourceBranchId} -> ${dstBranch?.branchName || trf.destinationBranchId}`,
        sourceLocationId: trf.sourceLocationId,
        sourceLocationName: srcLoc?.name || trf.sourceLocation || srcBranch?.branchName || 'Source',
        destinationLocationId: trf.destinationLocationId,
        destinationLocationName:
          dstLoc?.name || trf.destinationLocation || dstBranch?.branchName || 'Destination',
        productId: item.productId,
        productName: item.productName,
        unitCode: item.unitCode || 'UNIT',
        dispatchedEnteredQty: item.requestedQuantity,
        dispatchedBaseQty: baseReq,
        receivedBaseQty: baseRec,
        inTransitBaseQty: computedTransit,
        damagedQty: Number(item.damagedQuantity || 0),
        missingQty: Number(item.missingQuantity || 0),
        dispatchedAt: trf.dispatchedAt,
        expectedArrivalDate: trf.expectedArrivalDate || trf.estimatedArrival,
        status: trf.status,
      });
    }
  }

  return rows;
}

// ============================================================================
// Multi-Location Reporting Builders
// ============================================================================

export interface LocationStockReportRow {
  locationId: string;
  locationCode: string;
  locationName: string;
  locationType: string;
  branchId: string;
  branchName: string;
  productId: string;
  productName: string;
  sku: string;
  baseUnit: string;
  quantityOnHand: number;
  reservedQuantity: number;
  availableQuantity: number;
  inTransitQuantity: number;
  damagedQuantity: number;
  reorderLevel: number;
  costPriceMinor: number;
  sellingPriceMinor: number;
  stockValueMinor: number;
  stockStatus: 'healthy' | 'low' | 'out' | 'untracked';
}

export function buildLocationStockReport(params: {
  locations: InventoryLocation[];
  branches: Branch[];
  products: Product[];
  locationInventory: LocationInventory[];
  branchFilter?: string;
  locationFilter?: string;
}): LocationStockReportRow[] {
  const branchMap = new Map(params.branches.map((b) => [b.branchId, b]));
  const locMap = new Map(params.locations.map((l) => [l.locationId, l]));
  const prodMap = new Map(params.products.map((p) => [p.productId, p]));

  return params.locationInventory
    .filter((li) => {
      if (li.status === 'archived') return false;
      if (params.branchFilter && params.branchFilter !== 'all' && li.branchId !== params.branchFilter) {
        return false;
      }
      if (params.locationFilter && params.locationFilter !== 'all' && li.locationId !== params.locationFilter) {
        return false;
      }
      return true;
    })
    .map((li) => {
      const loc = locMap.get(li.locationId);
      const branch = branchMap.get(li.branchId);
      const prod = prodMap.get(li.productId);
      const isTracked = prod ? normalizeProduct(prod).trackInventory : true;
      const qty = isTracked ? roundStockQty(Number(li.quantityOnHand || 0), 4) : 0;
      const reorder = isTracked ? Number(li.reorderLevel ?? prod?.minimumStock ?? 0) : 0;
      const cost = Number(li.costPriceMinor ?? prod?.costPriceMinor ?? 0);
      const sell = Number(li.sellingPriceMinor ?? prod?.sellingPriceMinor ?? 0);
      const stockStatus: 'healthy' | 'low' | 'out' | 'untracked' = !isTracked
        ? 'untracked'
        : qty <= 0
          ? 'out'
          : reorder > 0 && qty <= reorder
            ? 'low'
            : 'healthy';

      return {
        locationId: li.locationId,
        locationCode: loc?.code || '—',
        locationName: loc?.name || li.locationId,
        locationType: loc ? getLocationTypeLabel(loc.locationType, loc.customTypeName) : 'Location',
        branchId: li.branchId,
        branchName: branch?.branchName || li.branchId,
        productId: li.productId,
        productName: prod?.name || li.productId,
        sku: prod?.sku || li.sku || '—',
        baseUnit: prod?.baseUnit || prod?.unit || 'PCS',
        quantityOnHand: qty,
        reservedQuantity: roundStockQty(Number(li.reservedQuantity || 0), 4),
        availableQuantity: roundStockQty(Number(li.availableQuantity ?? qty), 4),
        inTransitQuantity: roundStockQty(Number(li.inTransitQuantity || 0), 4),
        damagedQuantity: roundStockQty(Number(li.damagedQuantity || 0), 4),
        reorderLevel: reorder,
        costPriceMinor: cost,
        sellingPriceMinor: sell,
        stockValueMinor: Math.round(Math.max(0, qty) * cost),
        stockStatus,
      };
    })
    .sort((a, b) => a.branchName.localeCompare(b.branchName) || a.locationName.localeCompare(b.locationName) || a.productName.localeCompare(b.productName));
}

export interface BranchConsolidatedReportRow {
  branchId: string;
  branchName: string;
  productId: string;
  productName: string;
  sku: string;
  totalOnHand: number;
  totalInTransit: number;
  totalDamaged: number;
  totalValueMinor: number;
  locationCount: number;
  locationBreakdown: string;
}

export function buildBranchConsolidatedReport(params: {
  branches: Branch[];
  locations: InventoryLocation[];
  products: Product[];
  locationInventory: LocationInventory[];
  branchFilter?: string;
}): BranchConsolidatedReportRow[] {
  const branchMap = new Map(params.branches.map((b) => [b.branchId, b]));
  const locMap = new Map(params.locations.map((l) => [l.locationId, l]));
  const prodMap = new Map(params.products.map((p) => [p.productId, p]));

  const groups = new Map<string, LocationInventory[]>();
  for (const li of params.locationInventory) {
    if (li.status === 'archived') continue;
    if (params.branchFilter && params.branchFilter !== 'all' && li.branchId !== params.branchFilter) {
      continue;
    }
    const key = `${li.branchId}__${li.productId}`;
    const arr = groups.get(key) || [];
    arr.push(li);
    groups.set(key, arr);
  }

  const result: BranchConsolidatedReportRow[] = [];
  for (const [, rows] of groups.entries()) {
    const first = rows[0];
    const branch = branchMap.get(first.branchId);
    const prod = prodMap.get(first.productId);
    const totalOnHand = roundStockQty(
      rows.reduce((sum, r) => sum + Number(r.quantityOnHand || 0), 0),
      4
    );
    const totalInTransit = roundStockQty(
      rows.reduce((sum, r) => sum + Number(r.inTransitQuantity || 0), 0),
      4
    );
    const totalDamaged = roundStockQty(
      rows.reduce((sum, r) => sum + Number(r.damagedQuantity || 0), 0),
      4
    );
    const totalValueMinor = rows.reduce(
      (sum, r) => sum + Math.round(Math.max(0, Number(r.quantityOnHand || 0)) * Number(r.costPriceMinor ?? prod?.costPriceMinor ?? 0)),
      0
    );
    const breakdown = rows
      .map((r) => `${locMap.get(r.locationId)?.name || r.locationId}: ${roundStockQty(Number(r.quantityOnHand || 0), 2)}`)
      .join(' | ');

    result.push({
      branchId: first.branchId,
      branchName: branch?.branchName || first.branchId,
      productId: first.productId,
      productName: prod?.name || first.productId,
      sku: prod?.sku || first.sku || '—',
      totalOnHand,
      totalInTransit,
      totalDamaged,
      totalValueMinor,
      locationCount: rows.length,
      locationBreakdown: breakdown,
    });
  }

  return result.sort((a, b) => a.branchName.localeCompare(b.branchName) || a.productName.localeCompare(b.productName));
}

export interface InterLocationTransferReportRow {
  transferId: string;
  transferNumber: string;
  transferType: TransferType;
  sourceBranchName: string;
  destinationBranchName: string;
  sourceLocationName: string;
  destinationLocationName: string;
  status: string;
  discrepancyStatus: string;
  itemCount: number;
  totalRequestedBaseQty: number;
  totalReceivedBaseQty: number;
  totalVarianceQty: number;
  transferDate: string;
}

export function buildInterLocationTransferReport(params: {
  transfers: StockTransfer[];
  transferItemsByTransferId: Record<string, TransferItem[]>;
  branches: Branch[];
  locations: InventoryLocation[];
  branchFilter?: string;
  locationFilter?: string;
}): InterLocationTransferReportRow[] {
  const branchMap = new Map(params.branches.map((b) => [b.branchId, b]));
  const locMap = new Map(params.locations.map((l) => [l.locationId, l]));

  return params.transfers
    .filter((t) => {
      if (
        params.branchFilter &&
        params.branchFilter !== 'all' &&
        t.sourceBranchId !== params.branchFilter &&
        t.destinationBranchId !== params.branchFilter
      ) {
        return false;
      }
      if (
        params.locationFilter &&
        params.locationFilter !== 'all' &&
        t.sourceLocationId !== params.locationFilter &&
        t.destinationLocationId !== params.locationFilter
      ) {
        return false;
      }
      return true;
    })
    .map((t) => {
      const items = params.transferItemsByTransferId[t.transferId] || [];
      const totalReq = roundStockQty(
        items.reduce((s, it) => s + (it.baseRequestedQty ?? it.requestedQuantity * (it.conversionFactor || 1)), 0),
        4
      );
      const totalRec = roundStockQty(
        items.reduce((s, it) => s + (it.baseReceivedQty ?? it.receivedQuantity * (it.conversionFactor || 1)), 0),
        4
      );
      const tType: TransferType =
        t.transferType || (t.sourceBranchId === t.destinationBranchId ? 'intra_branch' : 'inter_branch');

      return {
        transferId: t.transferId,
        transferNumber: t.transferNumber,
        transferType: tType,
        sourceBranchName: branchMap.get(t.sourceBranchId)?.branchName || t.sourceBranchId,
        destinationBranchName: branchMap.get(t.destinationBranchId)?.branchName || t.destinationBranchId,
        sourceLocationName:
          (t.sourceLocationId ? locMap.get(t.sourceLocationId)?.name : undefined) ||
          t.sourceLocation ||
          'Main Warehouse',
        destinationLocationName:
          (t.destinationLocationId ? locMap.get(t.destinationLocationId)?.name : undefined) ||
          t.destinationLocation ||
          'Receiving Location',
        status: t.status,
        discrepancyStatus: t.discrepancyStatus || 'none',
        itemCount: items.length,
        totalRequestedBaseQty: totalReq,
        totalReceivedBaseQty: totalRec,
        totalVarianceQty: roundStockQty(Math.max(0, totalReq - totalRec), 4),
        transferDate: t.transferDate || '',
      };
    });
}

export interface LocationMovementLedgerRow {
  movementId: string;
  createdAt: string;
  branchId: string;
  branchName: string;
  locationId: string;
  locationName: string;
  productId: string;
  productName: string;
  sku: string;
  movementType: string;
  quantity: number;
  previousQuantity: number;
  newQuantity: number;
  referenceNumber: string;
  reason: string;
}

export function buildLocationMovementLedgerReport(params: {
  movements: StockMovement[];
  branches: Branch[];
  locations: InventoryLocation[];
  products: Product[];
  branchFilter?: string;
  locationFilter?: string;
}): LocationMovementLedgerRow[] {
  const branchMap = new Map(params.branches.map((b) => [b.branchId, b]));
  const locMap = new Map(params.locations.map((l) => [l.locationId, l]));
  const prodMap = new Map(params.products.map((p) => [p.productId, p]));

  return params.movements
    .filter((m) => {
      if (params.branchFilter && params.branchFilter !== 'all' && m.branchId !== params.branchFilter) {
        return false;
      }
      if (
        params.locationFilter &&
        params.locationFilter !== 'all' &&
        m.locationId !== params.locationFilter &&
        m.sourceLocationId !== params.locationFilter &&
        m.destinationLocationId !== params.locationFilter
      ) {
        return false;
      }
      return true;
    })
    .map((m) => {
      const prod = prodMap.get(m.productId);
      const loc = m.locationId ? locMap.get(m.locationId) : undefined;
      return {
        movementId: m.movementId,
        createdAt: typeof m.createdAt === 'string' ? m.createdAt : '',
        branchId: m.branchId,
        branchName: branchMap.get(m.branchId)?.branchName || m.branchId,
        locationId: m.locationId || '',
        locationName: loc?.name || m.locationName || 'Branch Consolidated',
        productId: m.productId,
        productName: prod?.name || m.productId,
        sku: prod?.sku || '—',
        movementType: m.movementType,
        quantity: roundStockQty(Number(m.quantity || 0), 4),
        previousQuantity: roundStockQty(Number(m.previousQuantity || 0), 4),
        newQuantity: roundStockQty(Number(m.newQuantity || 0), 4),
        referenceNumber: m.referenceNumber || m.referenceId || '—',
        reason: m.reason || '—',
      };
    });
}

export interface LocationPerformanceReportRow {
  locationId: string;
  locationCode: string;
  locationName: string;
  locationType: string;
  branchId: string;
  branchName: string;
  status: string;
  distinctProducts: number;
  totalOnHandQty: number;
  totalInTransitQty: number;
  totalDamagedQty: number;
  stockValueMinor: number;
  retailValueMinor: number;
  lowStockCount: number;
  outOfStockCount: number;
  movementCount: number;
}

export function buildLocationPerformanceReport(params: {
  locations: InventoryLocation[];
  branches: Branch[];
  products: Product[];
  locationInventory: LocationInventory[];
  movements: StockMovement[];
  branchFilter?: string;
}): LocationPerformanceReportRow[] {
  const movementCountByLoc = new Map<string, number>();
  for (const m of params.movements) {
    if (m.locationId) {
      movementCountByLoc.set(m.locationId, (movementCountByLoc.get(m.locationId) || 0) + 1);
    }
  }

  return params.locations
    .filter((loc) => !params.branchFilter || params.branchFilter === 'all' || loc.branchId === params.branchFilter)
    .map((loc) => {
      const metrics = computeLocationMetrics({
        location: loc,
        branches: params.branches,
        products: params.products,
        locationInventory: params.locationInventory,
      });
      return {
        locationId: loc.locationId,
        locationCode: loc.code,
        locationName: loc.name,
        locationType: getLocationTypeLabel(loc.locationType, loc.customTypeName),
        branchId: loc.branchId,
        branchName: metrics.branchName,
        status: loc.status,
        distinctProducts: metrics.distinctProducts,
        totalOnHandQty: metrics.totalOnHandQty,
        totalInTransitQty: metrics.totalInTransitQty,
        totalDamagedQty: metrics.totalDamagedQty,
        stockValueMinor: metrics.totalStockValueMinor,
        retailValueMinor: metrics.totalRetailValueMinor,
        lowStockCount: metrics.lowStockCount,
        outOfStockCount: metrics.outOfStockCount,
        movementCount: movementCountByLoc.get(loc.locationId) || 0,
      };
    })
    .sort((a, b) => b.stockValueMinor - a.stockValueMinor);
}

