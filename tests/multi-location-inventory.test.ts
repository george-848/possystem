import assert from 'node:assert/strict';
import { convertToBaseQty } from '../src/lib/inventoryEngineMath.ts';
import { computeBranchLowStockAlerts } from '../src/lib/inventoryAlerts.ts';
import { buildOwnerDailyDigest } from '../src/lib/ownerDigest.ts';
import {
  buildBranchConsolidatedReport,
  buildInterLocationTransferReport,
  buildLocationMigrationPlan,
  buildLocationMovementLedgerReport,
  buildLocationPerformanceReport,
  buildLocationStockReport,
  canUserAccessLocation,
  computeConsolidatedBranchStock,
  computeInTransitRows,
  computeLocationMetrics,
  generateLocationCode,
  hasLocationPermission,
  validateProductLocationAssignment,
  validateTransferRequest,
} from '../src/lib/multiLocationInventory.ts';
import type {
  Branch,
  BranchInventory,
  InventoryLocation,
  LocationInventory,
  Organization,
  Product,
  Role,
  StockMovement,
  StockTransfer,
  TransferItem,
  UserProfile,
} from '../src/types/pos.ts';

function runMultiLocationInventoryTests() {
  const org1: Organization = {
    organizationId: 'org_abc',
    businessName: 'ABC Retail Enterprise',
    currency: 'GHS',
    currencySymbol: 'GHS ',
    timezone: 'Africa/Accra',
    defaultTaxRateBps: 0,
    allowNegativeInventory: false,
    status: 'active',
    ownerUid: 'u_owner',
  };

  const branches: Branch[] = [
    {
      branchId: 'br_accra',
      organizationId: 'org_abc',
      branchCode: 'ACC',
      branchName: 'Accra Head Office',
      address: 'Ring Road Central',
      managerName: 'Kwame Mensah',
      status: 'active',
    },
    {
      branchId: 'br_kumasi',
      organizationId: 'org_abc',
      branchCode: 'KUM',
      branchName: 'Kumasi Branch',
      address: 'Adum Main St',
      managerName: 'Ama Serwaa',
      status: 'active',
    },
  ];

  const products: Product[] = [
    {
      productId: 'prod_coke',
      organizationId: 'org_abc',
      name: 'Coca-Cola 330ml',
      sku: 'COK-330',
      baseUnit: 'BOTTLE',
      unit: 'BOTTLE',
      packUnit: 'CRATE',
      unitsPerPack: 24,
      costPriceMinor: 500,
      sellingPriceMinor: 800,
      wholesalePriceMinor: 700,
      taxCategory: 'standard',
      minimumStock: 48,
      status: 'active',
    },
    {
      productId: 'prod_water',
      organizationId: 'org_abc',
      name: 'Voltic Mineral Water 500ml',
      sku: 'VOL-500',
      baseUnit: 'BOTTLE',
      unit: 'BOTTLE',
      costPriceMinor: 200,
      sellingPriceMinor: 350,
      taxCategory: 'exempt',
      minimumStock: 20,
      status: 'active',
    },
  ];

  // 1. generateLocationCode uniqueness and formatting
  const code1 = generateLocationCode('ACC', 'main_warehouse', []);
  assert.equal(code1, 'ACC-WH-01');
  const code2 = generateLocationCode('ACC', 'main_warehouse', ['ACC-WH-01', 'acc-wh-02']);
  assert.equal(code2, 'ACC-WH-03');
  const codeRetail = generateLocationCode('KUM-01', 'retail_store', []);
  assert.equal(codeRetail, 'KUM01-RET-01');

  // 2. Idempotent buildLocationMigrationPlan
  const legacyBranchInventory: BranchInventory[] = [
    {
      inventoryId: 'br_accra_prod_coke',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      productId: 'prod_coke',
      quantityAvailable: 240, // 10 crates * 24 bottles
      reorderLevel: 48,
      costPriceMinor: 500,
      sellingPriceMinor: 800,
      storageLocation: 'Aisle 1',
    },
    {
      inventoryId: 'br_kumasi_prod_water',
      organizationId: 'org_abc',
      branchId: 'br_kumasi',
      productId: 'prod_water',
      quantityAvailable: 60,
      reorderLevel: 20,
      costPriceMinor: 200,
      sellingPriceMinor: 350,
    },
  ];

  const firstMigration = buildLocationMigrationPlan({
    organizationId: 'org_abc',
    branches,
    existingLocations: [],
    branchInventory: legacyBranchInventory,
    existingLocationInventory: [],
    performedBy: 'u_owner',
  });

  assert.equal(firstMigration.locationsToCreate.length, 2);
  assert.equal(firstMigration.locationsToCreate[0].name, 'Main Warehouse');
  assert.equal(firstMigration.locationsToCreate[0].isDefault, true);
  assert.equal(firstMigration.locationInventoryToCreate.length, 2);
  assert.equal(firstMigration.locationInventoryToCreate[0].quantityOnHand, 240);
  assert.equal(firstMigration.locationInventoryToCreate[0].availableQuantity, 240);
  assert.equal(firstMigration.movementsToCreate.length, 2);
  assert.equal(firstMigration.movementsToCreate[0].movementType, 'opening_stock');

  // Re-running migration with newly created records must be a strict no-op
  const secondMigration = buildLocationMigrationPlan({
    organizationId: 'org_abc',
    branches,
    existingLocations: firstMigration.locationsToCreate,
    branchInventory: legacyBranchInventory,
    existingLocationInventory: firstMigration.locationInventoryToCreate,
    performedBy: 'u_owner',
  });

  assert.equal(secondMigration.locationsToCreate.length, 0);
  assert.equal(secondMigration.locationInventoryToCreate.length, 0);
  assert.equal(secondMigration.movementsToCreate.length, 0);

  // 3. Location fixtures for Accra & Kumasi + another org
  const accraMainWh: InventoryLocation = {
    locationId: 'loc_acc_wh',
    organizationId: 'org_abc',
    branchId: 'br_accra',
    name: 'Main Warehouse',
    code: 'ACC-WH-01',
    locationType: 'main_warehouse',
    isDefault: true,
    isSellableLocation: false,
    allowNegativeStock: false,
    managerUserId: 'u_mgr',
    assignedUserIds: ['u_mgr', 'u_wh_clerk'],
    locationPermissions: {
      u_wh_clerk: ['view', 'transfer', 'adjust'],
    },
    status: 'active',
    createdBy: 'u_owner',
  };

  const accraRetail: InventoryLocation = {
    locationId: 'loc_acc_ret',
    organizationId: 'org_abc',
    branchId: 'br_accra',
    name: 'Retail Store',
    code: 'ACC-RET-01',
    locationType: 'retail_store',
    isDefault: false,
    isSellableLocation: true,
    allowNegativeStock: false,
    assignedUserIds: ['u_cashier'],
    locationPermissions: {
      u_cashier: ['view', 'sell', 'receive'],
    },
    status: 'active',
    createdBy: 'u_owner',
  };

  const accraColdInactive: InventoryLocation = {
    locationId: 'loc_acc_cold',
    organizationId: 'org_abc',
    branchId: 'br_accra',
    name: 'Cold Room',
    code: 'ACC-CLD-01',
    locationType: 'cold_room',
    isDefault: false,
    status: 'inactive',
    createdBy: 'u_owner',
  };

  const kumasiWh: InventoryLocation = {
    locationId: 'loc_kum_wh',
    organizationId: 'org_abc',
    branchId: 'br_kumasi',
    name: 'Kumasi Main Warehouse',
    code: 'KUM-WH-01',
    locationType: 'main_warehouse',
    isDefault: true,
    status: 'active',
    createdBy: 'u_owner',
  };

  const otherOrgLoc: InventoryLocation = {
    locationId: 'loc_other_org',
    organizationId: 'org_xyz',
    branchId: 'br_other',
    name: 'External Org Warehouse',
    code: 'EXT-WH-01',
    locationType: 'main_warehouse',
    isDefault: true,
    status: 'active',
    createdBy: 'u_ext',
  };

  const locationInventory: LocationInventory[] = [
    {
      locationInventoryId: 'loc_acc_wh_prod_coke',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_wh',
      productId: 'prod_coke',
      sku: 'COK-330',
      quantityOnHand: 240, // 10 crates
      reservedQuantity: 0,
      availableQuantity: 240,
      damagedQuantity: 0,
      inTransitQuantity: 0,
      expiredQuantity: 0,
      reorderLevel: 48,
      costPriceMinor: 500,
      sellingPriceMinor: 800,
    },
    {
      locationInventoryId: 'loc_acc_ret_prod_coke',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_ret',
      productId: 'prod_coke',
      sku: 'COK-330',
      quantityOnHand: 36, // low stock (< 48)
      reservedQuantity: 0,
      availableQuantity: 36,
      damagedQuantity: 2,
      inTransitQuantity: 48,
      expiredQuantity: 0,
      reorderLevel: 48,
      costPriceMinor: 500,
      sellingPriceMinor: 800,
    },
    {
      locationInventoryId: 'loc_kum_wh_prod_water',
      organizationId: 'org_abc',
      branchId: 'br_kumasi',
      locationId: 'loc_kum_wh',
      productId: 'prod_water',
      sku: 'VOL-500',
      quantityOnHand: 0, // out of stock
      reservedQuantity: 0,
      availableQuantity: 0,
      damagedQuantity: 0,
      inTransitQuantity: 0,
      expiredQuantity: 0,
      reorderLevel: 20,
      costPriceMinor: 200,
      sellingPriceMinor: 350,
    },
  ];

  // 4. Unit conversion & validateTransferRequest
  assert.equal(convertToBaseQty(5, 24, false), 120);

  // Valid intra-branch transfer: 5 crates (120 bottles) from Accra Main WH -> Accra Retail Store
  const validIntra = validateTransferRequest({
    organization: org1,
    transferType: 'intra_branch',
    sourceLocation: accraMainWh,
    destinationLocation: accraRetail,
    sourceBranchId: 'br_accra',
    destinationBranchId: 'br_accra',
    items: [
      {
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        requestedQuantity: 5,
        unitCode: 'CRATE',
        conversionFactor: 24,
      },
    ],
    locationInventory,
  });
  assert.equal(validIntra.valid, true);
  assert.equal(validIntra.errors.length, 0);

  // Reject cross-organization transfer
  const crossOrg = validateTransferRequest({
    organization: org1,
    transferType: 'inter_branch',
    sourceLocation: accraMainWh,
    destinationLocation: otherOrgLoc,
    sourceBranchId: 'br_accra',
    destinationBranchId: 'br_other',
    items: [
      {
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        requestedQuantity: 1,
        unitCode: 'CRATE',
        conversionFactor: 24,
      },
    ],
    locationInventory,
  });
  assert.equal(crossOrg.valid, false);
  assert.ok(crossOrg.errors.some((e) => e.includes('different organizations')));

  // Reject same source & destination location
  const sameLocation = validateTransferRequest({
    organization: org1,
    transferType: 'intra_branch',
    sourceLocation: accraMainWh,
    destinationLocation: accraMainWh,
    sourceBranchId: 'br_accra',
    destinationBranchId: 'br_accra',
    items: [
      {
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        requestedQuantity: 1,
        unitCode: 'BOTTLE',
        conversionFactor: 1,
      },
    ],
    locationInventory,
  });
  assert.equal(sameLocation.valid, false);
  assert.ok(sameLocation.errors.some((e) => e.includes('cannot be the same')));

  // Reject inactive destination location
  const inactiveDest = validateTransferRequest({
    organization: org1,
    transferType: 'intra_branch',
    sourceLocation: accraMainWh,
    destinationLocation: accraColdInactive,
    sourceBranchId: 'br_accra',
    destinationBranchId: 'br_accra',
    items: [
      {
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        requestedQuantity: 1,
        unitCode: 'BOTTLE',
        conversionFactor: 1,
      },
    ],
    locationInventory,
  });
  assert.equal(inactiveDest.valid, false);
  assert.ok(inactiveDest.errors.some((e) => e.includes('inactive')));

  // Enforce intra-branch same-branch vs inter-branch different-branch rules
  const wrongIntraBranches = validateTransferRequest({
    organization: org1,
    transferType: 'intra_branch',
    sourceLocation: accraMainWh,
    destinationLocation: kumasiWh,
    sourceBranchId: 'br_accra',
    destinationBranchId: 'br_kumasi',
    items: [
      {
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        requestedQuantity: 1,
        unitCode: 'BOTTLE',
        conversionFactor: 1,
      },
    ],
    locationInventory,
  });
  assert.equal(wrongIntraBranches.valid, false);
  assert.ok(wrongIntraBranches.errors.some((e) => e.includes('same branch')));

  const wrongInterBranches = validateTransferRequest({
    organization: org1,
    transferType: 'inter_branch',
    sourceLocation: accraMainWh,
    destinationLocation: accraRetail,
    sourceBranchId: 'br_accra',
    destinationBranchId: 'br_accra',
    items: [
      {
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        requestedQuantity: 1,
        unitCode: 'BOTTLE',
        conversionFactor: 1,
      },
    ],
    locationInventory,
  });
  assert.equal(wrongInterBranches.valid, false);
  assert.ok(wrongInterBranches.errors.some((e) => e.includes('different source and destination branches')));

  // Reject insufficient stock (11 crates = 264 bottles > 240 available), allow if allowNegativeStock is enabled
  const insufficientStock = validateTransferRequest({
    organization: org1,
    transferType: 'intra_branch',
    sourceLocation: accraMainWh,
    destinationLocation: accraRetail,
    sourceBranchId: 'br_accra',
    destinationBranchId: 'br_accra',
    items: [
      {
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        requestedQuantity: 11,
        unitCode: 'CRATE',
        conversionFactor: 24,
      },
    ],
    locationInventory,
  });
  assert.equal(insufficientStock.valid, false);
  assert.ok(insufficientStock.errors.some((e) => e.includes('Insufficient stock')));

  const allowedNegative = validateTransferRequest({
    organization: org1,
    transferType: 'intra_branch',
    sourceLocation: { ...accraMainWh, allowNegativeStock: true },
    destinationLocation: accraRetail,
    sourceBranchId: 'br_accra',
    destinationBranchId: 'br_accra',
    items: [
      {
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        requestedQuantity: 11,
        unitCode: 'CRATE',
        conversionFactor: 24,
      },
    ],
    locationInventory,
  });
  assert.equal(allowedNegative.valid, true);

  // 5. computeInTransitRows (in_transit & partially_received with damaged/missing variance)
  const transfers: StockTransfer[] = [
    {
      transferId: 'trf_in_transit',
      transferNumber: 'TRF-INTRA-001',
      organizationId: 'org_abc',
      transferType: 'intra_branch',
      sourceBranchId: 'br_accra',
      destinationBranchId: 'br_accra',
      sourceLocationId: 'loc_acc_wh',
      destinationLocationId: 'loc_acc_ret',
      status: 'in_transit',
      transferDate: '2026-12-16',
      requestedBy: 'u_wh_clerk',
    },
    {
      transferId: 'trf_partial',
      transferNumber: 'TRF-INTRA-002',
      organizationId: 'org_abc',
      transferType: 'intra_branch',
      sourceBranchId: 'br_accra',
      destinationBranchId: 'br_accra',
      sourceLocationId: 'loc_acc_wh',
      destinationLocationId: 'loc_acc_ret',
      status: 'partially_received',
      discrepancyStatus: 'open',
      transferDate: '2026-12-16',
      requestedBy: 'u_wh_clerk',
    },
    {
      transferId: 'trf_completed',
      transferNumber: 'TRF-INTRA-003',
      organizationId: 'org_abc',
      transferType: 'intra_branch',
      sourceBranchId: 'br_accra',
      destinationBranchId: 'br_accra',
      sourceLocationId: 'loc_acc_wh',
      destinationLocationId: 'loc_acc_ret',
      status: 'completed',
      transferDate: '2026-12-15',
      requestedBy: 'u_wh_clerk',
    },
  ];

  const transferItemsByTransferId: Record<string, TransferItem[]> = {
    trf_in_transit: [
      {
        itemId: 'ti_1',
        transferId: 'trf_in_transit',
        organizationId: 'org_abc',
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        unitCode: 'CRATE',
        conversionFactor: 24,
        requestedQuantity: 20, // 480 base bottles
        receivedQuantity: 0,
        damagedQuantity: 0,
        missingQuantity: 0,
      },
    ],
    trf_partial: [
      {
        itemId: 'ti_2',
        transferId: 'trf_partial',
        organizationId: 'org_abc',
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        unitCode: 'CRATE',
        conversionFactor: 24,
        requestedQuantity: 20, // 480 base bottles
        receivedQuantity: 15, // 360 base bottles
        damagedQuantity: 1, // 24 base bottles
        missingQuantity: 0,
        // remaining in transit = 480 - 360 - 24 = 96 base bottles
      },
    ],
    trf_completed: [
      {
        itemId: 'ti_3',
        transferId: 'trf_completed',
        organizationId: 'org_abc',
        productId: 'prod_coke',
        productName: 'Coca-Cola 330ml',
        unitCode: 'CRATE',
        conversionFactor: 24,
        requestedQuantity: 2, // 48 bottles
        receivedQuantity: 2, // 48 bottles
        damagedQuantity: 0,
      },
    ],
  };

  const inTransitRows = computeInTransitRows({
    transfers,
    transferItemsByTransferId,
    branches,
    locations: [accraMainWh, accraRetail, kumasiWh],
  });
  assert.equal(inTransitRows.length, 2);
  assert.equal(inTransitRows[0].inTransitBaseQty, 480);
  assert.equal(inTransitRows[0].sourceLocationName, 'Main Warehouse');
  assert.equal(inTransitRows[0].destinationLocationName, 'Retail Store');
  assert.equal(inTransitRows[1].inTransitBaseQty, 96);

  // 6. computeConsolidatedBranchStock (sums locations + falls back to branchInventory)
  const accraCokeConsolidated = computeConsolidatedBranchStock({
    branchId: 'br_accra',
    productId: 'prod_coke',
    locationInventory,
    branchInventory: legacyBranchInventory,
  });
  assert.equal(accraCokeConsolidated.totalOnHand, 276); // 240 + 36
  assert.equal(accraCokeConsolidated.totalDamaged, 2);
  assert.equal(accraCokeConsolidated.totalInTransit, 48);
  assert.equal(accraCokeConsolidated.byLocation.length, 2);

  const legacyFallback = computeConsolidatedBranchStock({
    branchId: 'br_accra',
    productId: 'prod_coke',
    locationInventory: [],
    branchInventory: legacyBranchInventory,
  });
  assert.equal(legacyFallback.totalOnHand, 240);
  assert.equal(legacyFallback.byLocation.length, 0);

  // 7. RBAC: canUserAccessLocation & hasLocationPermission
  const orgAdminRole: Role = {
    roleId: 'role_admin',
    organizationId: 'org_abc',
    name: 'Organization Admin',
    scope: 'organization',
    permissions: ['*'],
    isSystem: true,
    isActive: true,
  };
  const branchStaffRole: Role = {
    roleId: 'role_staff',
    organizationId: 'org_abc',
    name: 'Branch Staff',
    scope: 'branch',
    permissions: ['inventory.view'],
    isSystem: false,
    isActive: true,
  };

  const ownerUser: UserProfile = {
    uid: 'u_owner',
    fullName: 'Owner',
    email: 'owner@abc.com',
    organizationId: 'org_abc',
    branchIds: ['br_accra'],
    defaultBranchId: 'br_accra',
    roleId: 'role_admin',
    grantedPermissions: [],
    deniedPermissions: [],
    accountStatus: 'active',
  };
  const clerkUser: UserProfile = {
    uid: 'u_wh_clerk',
    fullName: 'Warehouse Clerk',
    email: 'clerk@abc.com',
    organizationId: 'org_abc',
    branchIds: ['br_accra'],
    defaultBranchId: 'br_accra',
    roleId: 'role_staff',
    grantedPermissions: [],
    deniedPermissions: [],
    accountStatus: 'active',
  };
  const cashierUser: UserProfile = {
    uid: 'u_cashier',
    fullName: 'Retail Cashier',
    email: 'cashier@abc.com',
    organizationId: 'org_abc',
    branchIds: ['br_accra'],
    defaultBranchId: 'br_accra',
    roleId: 'role_staff',
    grantedPermissions: [],
    deniedPermissions: [],
    accountStatus: 'active',
  };
  const mgrUser: UserProfile = {
    uid: 'u_mgr',
    fullName: 'Location Manager',
    email: 'mgr@abc.com',
    organizationId: 'org_abc',
    branchIds: ['br_accra'],
    defaultBranchId: 'br_accra',
    roleId: 'role_staff',
    grantedPermissions: [],
    deniedPermissions: [],
    accountStatus: 'active',
  };

  assert.equal(canUserAccessLocation(ownerUser, orgAdminRole, kumasiWh), true);
  assert.equal(canUserAccessLocation(ownerUser, orgAdminRole, otherOrgLoc), false);
  assert.equal(canUserAccessLocation(clerkUser, branchStaffRole, accraMainWh), true);
  assert.equal(canUserAccessLocation(clerkUser, branchStaffRole, accraRetail), false);
  assert.equal(hasLocationPermission(clerkUser, branchStaffRole, accraMainWh, 'transfer'), true);
  assert.equal(hasLocationPermission(clerkUser, branchStaffRole, accraMainWh, 'sell'), false);
  assert.equal(hasLocationPermission(cashierUser, branchStaffRole, accraRetail, 'sell'), true);
  assert.equal(hasLocationPermission(cashierUser, branchStaffRole, accraRetail, 'approve'), false);
  assert.equal(hasLocationPermission(mgrUser, branchStaffRole, accraMainWh, 'approve'), true);

  // 8. All 5 Multi-Location Report Builders
  const movements: StockMovement[] = [
    {
      movementId: 'mov_1',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_wh',
      locationName: 'Main Warehouse',
      productId: 'prod_coke',
      movementType: 'transfer_out',
      quantity: -120,
      previousQuantity: 360,
      newQuantity: 240,
      referenceNumber: 'TRF-INTRA-001',
      reason: 'Intra-branch replenishment',
      performedBy: 'u_wh_clerk',
      createdAt: '2026-12-16T09:00:00Z',
    },
    {
      movementId: 'mov_2',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_ret',
      locationName: 'Retail Store',
      sourceLocationId: 'loc_acc_wh',
      destinationLocationId: 'loc_acc_ret',
      productId: 'prod_coke',
      movementType: 'transfer_in',
      quantity: 36,
      previousQuantity: 0,
      newQuantity: 36,
      referenceNumber: 'TRF-INTRA-003',
      reason: 'Received from Main Warehouse',
      performedBy: 'u_cashier',
      createdAt: '2026-12-16T10:00:00Z',
    },
  ];

  const stockRows = buildLocationStockReport({
    locations: [accraMainWh, accraRetail, kumasiWh],
    branches,
    products,
    locationInventory,
  });
  assert.equal(stockRows.length, 3);
  const retailCokeRow = stockRows.find((r) => r.locationId === 'loc_acc_ret');
  assert.ok(retailCokeRow);
  assert.equal(retailCokeRow.stockStatus, 'low');
  assert.equal(retailCokeRow.stockValueMinor, 36 * 500);
  const kumasiWaterRow = stockRows.find((r) => r.locationId === 'loc_kum_wh');
  assert.ok(kumasiWaterRow);
  assert.equal(kumasiWaterRow.stockStatus, 'out');

  const consolidatedRows = buildBranchConsolidatedReport({
    branches,
    locations: [accraMainWh, accraRetail, kumasiWh],
    products,
    locationInventory,
    branchFilter: 'br_accra',
  });
  assert.equal(consolidatedRows.length, 1);
  assert.equal(consolidatedRows[0].totalOnHand, 276);
  assert.equal(consolidatedRows[0].locationCount, 2);
  assert.equal(consolidatedRows[0].totalValueMinor, 276 * 500);
  assert.ok(consolidatedRows[0].locationBreakdown.includes('Main Warehouse: 240'));
  assert.ok(consolidatedRows[0].locationBreakdown.includes('Retail Store: 36'));

  const transferReportRows = buildInterLocationTransferReport({
    transfers,
    transferItemsByTransferId,
    branches,
    locations: [accraMainWh, accraRetail, kumasiWh],
    locationFilter: 'loc_acc_ret',
  });
  assert.equal(transferReportRows.length, 3);
  const partialRow = transferReportRows.find((r) => r.transferId === 'trf_partial');
  assert.ok(partialRow);
  assert.equal(partialRow.totalRequestedBaseQty, 480);
  assert.equal(partialRow.totalReceivedBaseQty, 360);
  assert.equal(partialRow.totalVarianceQty, 120);

  const ledgerRows = buildLocationMovementLedgerReport({
    movements,
    branches,
    locations: [accraMainWh, accraRetail, kumasiWh],
    products,
    locationFilter: 'loc_acc_ret',
  });
  assert.equal(ledgerRows.length, 1);
  assert.equal(ledgerRows[0].movementId, 'mov_2');
  assert.equal(ledgerRows[0].locationName, 'Retail Store');

  const perfRows = buildLocationPerformanceReport({
    locations: [accraMainWh, accraRetail, kumasiWh],
    branches,
    products,
    locationInventory,
    movements,
  });
  assert.equal(perfRows.length, 3);
  assert.equal(perfRows[0].locationId, 'loc_acc_wh');
  assert.equal(perfRows[0].stockValueMinor, 240 * 500);
  assert.equal(perfRows[0].movementCount, 1);

  // 9. Untracked products & services must NEVER generate inventory alerts or out-of-stock statuses
  const untrackedSellable: Product = {
    productId: 'prod_untracked_item',
    organizationId: 'org_abc',
    name: 'Custom Gift Wrap',
    sku: 'WRAP-01',
    itemType: 'sellable',
    trackInventory: false,
    canSell: true,
    costPriceMinor: 100,
    sellingPriceMinor: 500,
    taxCategory: 'standard',
    minimumStock: 25,
    status: 'active',
  };
  const serviceItem: Product = {
    productId: 'prod_delivery_svc',
    organizationId: 'org_abc',
    name: 'Express Delivery Fee',
    sku: 'SVC-DEL',
    itemType: 'service',
    trackInventory: false,
    canSell: true,
    costPriceMinor: 0,
    sellingPriceMinor: 2500,
    taxCategory: 'exempt',
    minimumStock: 10,
    status: 'active',
  };

  const untrackedBranchInv: BranchInventory[] = [
    {
      inventoryId: 'br_accra_prod_untracked_item',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      productId: 'prod_untracked_item',
      quantityAvailable: 0,
      reorderLevel: 25,
      costPriceMinor: 100,
      sellingPriceMinor: 500,
    },
    {
      inventoryId: 'br_accra_prod_delivery_svc',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      productId: 'prod_delivery_svc',
      quantityAvailable: 0,
      reorderLevel: 10,
      costPriceMinor: 0,
      sellingPriceMinor: 2500,
    },
  ];

  const untrackedLocInv: LocationInventory[] = [
    {
      locationInventoryId: 'loc_acc_ret_prod_untracked_item',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_ret',
      productId: 'prod_untracked_item',
      quantityOnHand: 0,
      reservedQuantity: 0,
      availableQuantity: 0,
      damagedQuantity: 0,
      inTransitQuantity: 0,
      expiredQuantity: 0,
      reorderLevel: 25,
      costPriceMinor: 100,
      sellingPriceMinor: 500,
    },
  ];

  const alertsForUntracked = computeBranchLowStockAlerts({
    products: [untrackedSellable, serviceItem],
    branchInventory: untrackedBranchInv,
    branches,
  });
  assert.equal(alertsForUntracked.length, 0);

  const digestForUntracked = buildOwnerDailyDigest({
    organizationName: org1.businessName,
    branchName: 'All Branches',
    currencySymbol: org1.currencySymbol,
    sales: [],
    expenses: [],
    refunds: [],
    branchInventory: untrackedBranchInv,
    products: [untrackedSellable, serviceItem],
    cashSessions: [],
  });
  assert.equal(digestForUntracked.lowStockCount, 0);
  assert.equal(digestForUntracked.outOfStockCount, 0);

  const locMetricsForUntracked = computeLocationMetrics({
    location: accraRetail,
    branches,
    products: [untrackedSellable, serviceItem],
    locationInventory: untrackedLocInv,
  });
  assert.equal(locMetricsForUntracked.lowStockCount, 0);
  assert.equal(locMetricsForUntracked.outOfStockCount, 0);

  const locStockRowsForUntracked = buildLocationStockReport({
    locations: [accraRetail],
    branches,
    products: [untrackedSellable],
    locationInventory: untrackedLocInv,
  });
  assert.equal(locStockRowsForUntracked.length, 1);
  assert.equal(locStockRowsForUntracked[0].stockStatus, 'untracked');

  // 10. Archived location inventory records must be excluded from active location metrics and consolidated stock
  const withArchivedLocInv: LocationInventory[] = [
    ...locationInventory,
    {
      locationInventoryId: 'loc_acc_ret_prod_water_archived',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_ret',
      productId: 'prod_water',
      sku: 'VOL-500',
      quantityOnHand: 50,
      reservedQuantity: 0,
      availableQuantity: 50,
      damagedQuantity: 0,
      inTransitQuantity: 0,
      expiredQuantity: 0,
      reorderLevel: 20,
      costPriceMinor: 200,
      sellingPriceMinor: 350,
      status: 'archived',
    },
  ];
  const archivedExcludedMetrics = computeLocationMetrics({
    location: accraRetail,
    branches,
    products,
    locationInventory: withArchivedLocInv,
  });
  assert.equal(archivedExcludedMetrics.distinctProducts, 1);
  assert.equal(archivedExcludedMetrics.totalOnHandQty, 36);

  const archivedExcludedConsolidated = computeConsolidatedBranchStock({
    branchId: 'br_accra',
    productId: 'prod_water',
    locationInventory: withArchivedLocInv,
    branchInventory: [
      {
        inventoryId: 'br_accra_prod_water',
        organizationId: 'org_1',
        branchId: 'br_accra',
        productId: 'prod_water',
        quantityAvailable: 50,
        reorderLevel: 20,
        costPriceMinor: 200,
        sellingPriceMinor: 350,
      },
    ],
  });
  assert.equal(archivedExcludedConsolidated.totalOnHand, 0);
  assert.equal(archivedExcludedConsolidated.byLocation.length, 0);

  // 11. Per-location product ownership validation for purchases & stock additions
  const barLoc: InventoryLocation = {
    locationId: 'loc_acc_bar',
    organizationId: 'org_abc',
    branchId: 'br_accra',
    name: 'Bar',
    code: 'ACC-BAR-01',
    locationType: 'other',
    isDefault: false,
    status: 'active',
    createdBy: 'u_owner',
  };
  const kitchenLoc: InventoryLocation = {
    locationId: 'loc_acc_kitchen',
    organizationId: 'org_abc',
    branchId: 'br_accra',
    name: 'Kitchen',
    code: 'ACC-KIT-01',
    locationType: 'other',
    isDefault: false,
    status: 'active',
    createdBy: 'u_owner',
  };
  const restaurantLoc: InventoryLocation = {
    locationId: 'loc_acc_restaurant',
    organizationId: 'org_abc',
    branchId: 'br_accra',
    name: 'Restaurant',
    code: 'ACC-RES-01',
    locationType: 'other',
    isDefault: false,
    status: 'active',
    createdBy: 'u_owner',
  };
  const ruleProducts: Product[] = [
    ...products,
    {
      productId: 'prod_fanta',
      organizationId: 'org_abc',
      name: 'Fanta Orange 330ml',
      sku: 'FAN-330',
      costPriceMinor: 400,
      sellingPriceMinor: 700,
      taxCategory: 'standard',
      minimumStock: 10,
      status: 'active',
    },
    {
      productId: 'prod_heineken_bar',
      organizationId: 'org_abc',
      name: 'Heineken Bottle',
      sku: 'HEI-01',
      costPriceMinor: 900,
      sellingPriceMinor: 1500,
      taxCategory: 'standard',
      minimumStock: 6,
      status: 'active',
    },
    {
      productId: 'prod_heineken_dup',
      organizationId: 'org_abc',
      name: '  heineken   bottle ',
      sku: 'HEI-02',
      costPriceMinor: 900,
      sellingPriceMinor: 1500,
      taxCategory: 'standard',
      minimumStock: 6,
      status: 'active',
    },
  ];
  const ruleLocInv: LocationInventory[] = [
    {
      locationInventoryId: 'loc_acc_bar_prod_heineken_bar',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_bar',
      productId: 'prod_heineken_bar',
      quantityOnHand: 0, // zero qty active row still owns the product at Bar
      reservedQuantity: 0,
      availableQuantity: 0,
      damagedQuantity: 0,
      inTransitQuantity: 0,
      expiredQuantity: 0,
      reorderLevel: 6,
      costPriceMinor: 900,
      sellingPriceMinor: 1500,
      status: 'active',
    },
    {
      locationInventoryId: 'loc_acc_bar_prod_coke',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_bar',
      productId: 'prod_coke',
      quantityOnHand: 12,
      reservedQuantity: 0,
      availableQuantity: 12,
      damagedQuantity: 0,
      inTransitQuantity: 0,
      expiredQuantity: 0,
      reorderLevel: 10,
      costPriceMinor: 500,
      sellingPriceMinor: 800,
      status: 'active',
    },
    {
      locationInventoryId: 'loc_acc_kitchen_prod_coke',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_kitchen',
      productId: 'prod_coke',
      quantityOnHand: 5,
      reservedQuantity: 0,
      availableQuantity: 5,
      damagedQuantity: 0,
      inTransitQuantity: 0,
      expiredQuantity: 0,
      reorderLevel: 10,
      costPriceMinor: 500,
      sellingPriceMinor: 800,
      status: 'active',
    },
    {
      locationInventoryId: 'loc_acc_bar_prod_fanta_archived',
      organizationId: 'org_abc',
      branchId: 'br_accra',
      locationId: 'loc_acc_bar',
      productId: 'prod_fanta',
      quantityOnHand: 0,
      reservedQuantity: 0,
      availableQuantity: 0,
      damagedQuantity: 0,
      inTransitQuantity: 0,
      expiredQuantity: 0,
      reorderLevel: 10,
      costPriceMinor: 400,
      sellingPriceMinor: 700,
      status: 'archived',
    },
  ];
  const ruleLocations = [barLoc, kitchenLoc, restaurantLoc, accraColdInactive, kumasiWh];

  // Rule 1: Conflict when product name (case/whitespace insensitive) already belongs to another active location
  const conflictCheck = validateProductLocationAssignment({
    branchId: 'br_accra',
    targetLocationId: 'loc_acc_kitchen',
    productId: 'prod_heineken_dup',
    productName: 'heineken bottle',
    products: ruleProducts,
    locationInventory: ruleLocInv,
    locations: ruleLocations,
  });
  assert.equal(conflictCheck.allowed, false);
  assert.equal(conflictCheck.outcome, 'conflict_other_location');
  assert.ok(conflictCheck.message?.includes('Bar'));
  assert.ok(conflictCheck.message?.includes('Kitchen'));

  // Rule 2: Allowed for any location when product name is not yet in any active location (archived rows ignored)
  const newToLocCheck = validateProductLocationAssignment({
    branchId: 'br_accra',
    targetLocationId: 'loc_acc_restaurant',
    productId: 'prod_fanta',
    productName: 'Fanta Orange 330ml',
    products: ruleProducts,
    locationInventory: ruleLocInv,
    locations: ruleLocations,
  });
  assert.equal(newToLocCheck.allowed, true);
  assert.equal(newToLocCheck.outcome, 'new_to_locations');

  // Rule 3: Allowed when product already belongs to the same selected location (adds up quantity normally)
  const sameLocCheck = validateProductLocationAssignment({
    branchId: 'br_accra',
    targetLocationId: 'loc_acc_bar',
    productId: 'prod_heineken_bar',
    productName: 'Heineken Bottle',
    products: ruleProducts,
    locationInventory: ruleLocInv,
    locations: ruleLocations,
  });
  assert.equal(sameLocCheck.allowed, true);
  assert.equal(sameLocCheck.outcome, 'existing_same_location');

  // Cross-branch isolation: same product name in Kumasi is not blocked by Accra's Bar location
  const otherBranchCheck = validateProductLocationAssignment({
    branchId: 'br_kumasi',
    targetLocationId: 'loc_kum_wh',
    productId: 'prod_heineken_bar',
    productName: 'Heineken Bottle',
    products: ruleProducts,
    locationInventory: ruleLocInv,
    locations: ruleLocations,
  });
  assert.equal(otherBranchCheck.allowed, true);
  assert.equal(otherBranchCheck.outcome, 'new_to_locations');

  // Product transferred to both Bar & Kitchen allows restocking either, but blocks Restaurant
  assert.equal(
    validateProductLocationAssignment({
      branchId: 'br_accra',
      targetLocationId: 'loc_acc_kitchen',
      productId: 'prod_coke',
      productName: 'Coca-Cola 330ml',
      products: ruleProducts,
      locationInventory: ruleLocInv,
      locations: ruleLocations,
    }).allowed,
    true
  );
  const thirdLocBlocked = validateProductLocationAssignment({
    branchId: 'br_accra',
    targetLocationId: 'loc_acc_restaurant',
    productId: 'prod_coke',
    productName: 'Coca-Cola 330ml',
    products: ruleProducts,
    locationInventory: ruleLocInv,
    locations: ruleLocations,
  });
  assert.equal(thirdLocBlocked.allowed, false);
  assert.equal(thirdLocBlocked.outcome, 'conflict_other_location');

  console.log('ALL MULTI-LOCATION INVENTORY TESTS PASSED');
}

runMultiLocationInventoryTests();
