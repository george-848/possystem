import assert from 'node:assert/strict';
import {
  DEFAULT_STANDARD_UOMS,
  computeBomComponentBaseQty,
  computeBomCostAndAvailability,
  computeBundleCostMarginAndAvailability,
  computeWeightedAverageCostMinor,
  convertToBaseQty,
  findDuplicateProductByName,
  getProductCapabilityDefaults,
  getPurchaseUnitsForProduct,
  getSellableUnitsForProduct,
  normalizeProduct,
  normalizeProductNameKey,
  resolveBarcodeOrSkuWithUnit,
  resolveUnitConfigForProduct,
  roundStockQty,
} from '../src/lib/inventoryEngineMath.ts';
import { evaluateImportRows } from '../src/lib/productImport.ts';
import { deleteField, serverTimestamp, Timestamp } from 'firebase/firestore';
import { cleanOptional } from '../src/lib/objectUtils.ts';
import { isProductAvailableAtBranch } from '../src/lib/barcode.ts';
import { getBatchExpiryClassification } from '../src/lib/batchExpiry.ts';
import type {
  BranchInventory,
  ManufacturingBom,
  Product,
} from '../src/types/pos.ts';

function runInventoryEngineTests() {
  // =========================================================================
  // TEST 1: Advanced Product Classification & Capability Defaults
  // =========================================================================
  assert.equal(DEFAULT_STANDARD_UOMS.length >= 19, true);

  const sellableDefaults = getProductCapabilityDefaults('sellable');
  assert.equal(sellableDefaults.canSell, true);
  assert.equal(sellableDefaults.trackInventory, true);
  assert.equal(sellableDefaults.canPurchase, true);

  const rawMatDefaults = getProductCapabilityDefaults('raw_material');
  assert.equal(rawMatDefaults.canSell, false);
  assert.equal(rawMatDefaults.trackInventory, true);
  assert.equal(rawMatDefaults.isBomComponent, true);
  assert.equal(rawMatDefaults.allowDecimalQty, true);
  assert.equal(rawMatDefaults.trackExpiryBatch, true);

  const consumableDefaults = getProductCapabilityDefaults('consumable');
  assert.equal(consumableDefaults.canSell, false);
  assert.equal(consumableDefaults.isInternalUse, true);
  assert.equal(consumableDefaults.isBomComponent, false);

  const packagingDefaults = getProductCapabilityDefaults('packaging');
  assert.equal(packagingDefaults.canSell, false);
  assert.equal(packagingDefaults.isBomComponent, true);
  assert.equal(packagingDefaults.isInternalUse, true);

  const componentDefaults = getProductCapabilityDefaults('component');
  assert.equal(componentDefaults.canSell, false);
  assert.equal(componentDefaults.isBomComponent, true);

  const serviceDefaults = getProductCapabilityDefaults('service');
  assert.equal(serviceDefaults.canSell, true);
  assert.equal(serviceDefaults.trackInventory, false);
  assert.equal(serviceDefaults.canPurchase, false);
  assert.equal(serviceDefaults.allowBranchTransfer, false);

  // Explicit admin override on raw material to allow selling directly if needed
  const overrideRaw: Product = {
    productId: 'prod_sugar',
    organizationId: 'org_1',
    name: 'White Granulated Sugar',
    sku: 'SUGAR-KG',
    itemType: 'raw_material',
    canSell: true,
    baseUnit: 'KG',
    costPriceMinor: 1800,
    sellingPriceMinor: 2400,
    taxCategory: 'standard',
    minimumStock: 10,
    status: 'active',
  };
  const normSugar = normalizeProduct(overrideRaw);
  assert.equal(normSugar.canSell, true);
  assert.equal(normSugar.trackInventory, true);
  assert.equal(normSugar.baseUnit, 'KG');

  // =========================================================================
  // TEST 2: Multi-Unit Configuration & Weighted Average Cost (WAC)
  // =========================================================================
  const cocaCola: Product = {
    productId: 'prod_coke',
    organizationId: 'org_1',
    name: 'Coca-Cola 350ml',
    sku: 'COKE-350',
    barcode: '5449000000010',
    itemType: 'sellable',
    baseUnit: 'BTL',
    costPriceMinor: 200,
    sellingPriceMinor: 300, // GH₵ 3.00 per Bottle
    taxCategory: 'standard',
    minimumStock: 24,
    availableBranchIds: ['br_accra', 'br_kumasi'],
    status: 'active',
    units: [
      {
        unitCode: 'BTL',
        unitName: 'Bottle',
        conversionFactor: 1,
        sellingPriceMinor: 300,
        wholesalePriceMinor: 280,
        minSellQty: 1,
        barcode: '5449000000010',
        allowSelling: true,
        allowPurchasing: true,
        isDefaultSelling: true,
        isDefaultPurchase: false,
        isActive: true,
      },
      {
        unitCode: 'PACK',
        unitName: 'Pack (6)',
        conversionFactor: 6,
        sellingPriceMinor: 1600,
        wholesalePriceMinor: 1500,
        minSellQty: 1,
        barcode: '5449000000065',
        allowSelling: true,
        allowPurchasing: true,
        isDefaultSelling: false,
        isDefaultPurchase: false,
        isActive: true,
      },
      {
        unitCode: 'CTN',
        unitName: 'Carton (24)',
        conversionFactor: 24,
        sellingPriceMinor: 6000,
        wholesalePriceMinor: 5600,
        minSellQty: 1,
        barcode: '5449000000249',
        allowSelling: true,
        allowPurchasing: true,
        isDefaultSelling: false,
        isDefaultPurchase: true,
        isActive: true,
      },
    ],
  };

  assert.equal(getSellableUnitsForProduct(cocaCola).length, 3);
  assert.equal(getPurchaseUnitsForProduct(cocaCola)[0].unitCode, 'CTN');

  // Paracetamol: 1 Tablet = 1, 1 Strip = 10, 1 Box = 100 Tablets
  assert.equal(convertToBaseQty(1, 1, false), 1);
  assert.equal(convertToBaseQty(1, 10, false), 10);
  assert.equal(convertToBaseQty(1, 100, false), 100);
  assert.equal(convertToBaseQty(2, 50, true), 100); // 2 Bags of Sugar = 100 KG

  // WAC precision check: existing 100 BTL @ 200 minor + received 100 BTL @ 250 minor = 225 minor
  const newWac = computeWeightedAverageCostMinor({
    existingQty: 100,
    existingUnitCostMinor: 200,
    receivedBaseQty: 100,
    totalReceivedCostMinor: 25000,
  });
  assert.equal(newWac, 225);

  // =========================================================================
  // TEST 3: Unit-Specific Barcode Detection & Base Stock Deduction Math
  // =========================================================================
  const packScan = resolveBarcodeOrSkuWithUnit([cocaCola], 'br_accra', '5449000000065', {
    sellableOnly: true,
  });
  assert.ok(packScan);
  assert.equal(packScan.product.productId, 'prod_coke');
  assert.equal(packScan.matchedUnit?.unitCode, 'PACK');
  assert.equal(convertToBaseQty(1, packScan.matchedUnit!.conversionFactor, false), 6);

  const cartonScan = resolveBarcodeOrSkuWithUnit([cocaCola], 'br_accra', '5449000000249', {
    sellableOnly: true,
  });
  assert.ok(cartonScan);
  assert.equal(cartonScan.matchedUnit?.unitCode, 'CTN');
  assert.equal(convertToBaseQty(1, cartonScan.matchedUnit!.conversionFactor, false), 24);

  const bottleScan = resolveBarcodeOrSkuWithUnit([cocaCola], 'br_accra', '5449000000010', {
    sellableOnly: true,
  });
  assert.ok(bottleScan);
  assert.equal(bottleScan.matchedUnit?.unitCode, 'BTL');
  assert.equal(convertToBaseQty(3, bottleScan.matchedUnit!.conversionFactor, false), 3);

  // =========================================================================
  // TEST 4: Decimal Quantities & Floating-Point Precision Rules
  // =========================================================================
  assert.equal(roundStockQty(10 - 0.15 - 0.25, 4), 9.6);
  assert.equal(roundStockQty(0.1 + 0.2, 4), 0.3);
  assert.equal(convertToBaseQty(0.5, 1, true), 0.5);
  assert.equal(convertToBaseQty(1.5, 1, true), 1.5);
  assert.equal(convertToBaseQty(0.25, 1000, true), 250); // 0.25 LTR = 250 ML
  assert.equal(convertToBaseQty(2.75, 1, true), 2.75);

  // =========================================================================
  // TEST 5: Non-Sellable Inventory & Consumables Math
  // =========================================================================
  // Shopping bags: Opening 500 + Purchased 300 - Issued 100 - Damaged 10 = 690
  const shoppingBags: Product = {
    productId: 'prod_bags',
    organizationId: 'org_1',
    name: 'Branded Shopping Bags',
    sku: 'PKG-BAG-01',
    itemType: 'packaging',
    baseUnit: 'PCS',
    costPriceMinor: 50,
    sellingPriceMinor: 0,
    taxCategory: 'standard',
    minimumStock: 100,
    status: 'active',
  };
  const normBags = normalizeProduct(shoppingBags);
  assert.equal(normBags.canSell, false);
  assert.equal(normBags.isInternalUse, true);
  // Cannot be scanned if sellableOnly: true
  assert.equal(
    resolveBarcodeOrSkuWithUnit([shoppingBags], 'br_accra', 'PKG-BAG-01', { sellableOnly: true }),
    null
  );
  const bagRemaining = roundStockQty(500 + 300 - 100 - 10, 4);
  assert.equal(bagRemaining, 690);

  // =========================================================================
  // TEST 6: Bill of Materials (BOM) / Product Recipe Math (Chicken Burger)
  // =========================================================================
  const chickenProd: Product = {
    productId: 'rm_chicken',
    organizationId: 'org_1',
    name: 'Chicken Breast',
    sku: 'RM-CHK',
    itemType: 'raw_material',
    baseUnit: 'G',
    costPriceMinor: 8, // 0.08 per G
    sellingPriceMinor: 0,
    taxCategory: 'standard',
    minimumStock: 1000,
    status: 'active',
  };
  const bunProd: Product = {
    productId: 'rm_bun',
    organizationId: 'org_1',
    name: 'Burger Bun',
    sku: 'RM-BUN',
    itemType: 'raw_material',
    baseUnit: 'PCS',
    costPriceMinor: 400,
    sellingPriceMinor: 0,
    taxCategory: 'standard',
    minimumStock: 20,
    status: 'active',
  };
  const lettuceProd: Product = {
    productId: 'rm_lettuce',
    organizationId: 'org_1',
    name: 'Lettuce',
    sku: 'RM-LET',
    itemType: 'raw_material',
    baseUnit: 'G',
    costPriceMinor: 2,
    sellingPriceMinor: 0,
    taxCategory: 'standard',
    minimumStock: 200,
    status: 'active',
  };
  const tomatoProd: Product = {
    productId: 'rm_tomato',
    organizationId: 'org_1',
    name: 'Tomato',
    sku: 'RM-TOM',
    itemType: 'raw_material',
    baseUnit: 'G',
    costPriceMinor: 2,
    sellingPriceMinor: 0,
    taxCategory: 'standard',
    minimumStock: 200,
    status: 'active',
  };
  const mayoProd: Product = {
    productId: 'rm_mayo',
    organizationId: 'org_1',
    name: 'Mayonnaise',
    sku: 'RM-MAYO',
    itemType: 'raw_material',
    baseUnit: 'ML',
    costPriceMinor: 5,
    sellingPriceMinor: 0,
    taxCategory: 'standard',
    minimumStock: 300,
    status: 'active',
  };
  const wrapperProd: Product = {
    productId: 'pkg_wrap',
    organizationId: 'org_1',
    name: 'Food Packaging Wrapper',
    sku: 'PKG-WRAP',
    itemType: 'packaging',
    baseUnit: 'PCS',
    costPriceMinor: 150,
    sellingPriceMinor: 0,
    taxCategory: 'standard',
    minimumStock: 50,
    status: 'active',
  };
  const burgerProd: Product = {
    productId: 'prod_burger',
    organizationId: 'org_1',
    name: 'Chicken Burger',
    sku: 'FG-BURGER',
    itemType: 'sellable',
    baseUnit: 'PCS',
    costPriceMinor: 0,
    sellingPriceMinor: 4500,
    taxCategory: 'standard',
    minimumStock: 0,
    status: 'active',
  };

  const burgerBom: ManufacturingBom = {
    bomId: 'bom_burger',
    organizationId: 'org_1',
    outputProductId: 'prod_burger',
    outputProductName: 'Chicken Burger',
    outputSku: 'FG-BURGER',
    outputUnitCode: 'PCS',
    workflowType: 'sale_deduction',
    version: 1,
    isDefault: true,
    batchYieldQuantity: 1,
    overheadCostMinor: 100,
    estimatedUnitCostMinor: 0,
    status: 'active',
    createdBy: 'usr_1',
    components: [
      { productId: 'rm_chicken', productName: 'Chicken Breast', unitCode: 'G', conversionFactor: 1, quantityPerUnit: 150, unitCostMinor: 8 },
      { productId: 'rm_bun', productName: 'Burger Bun', unitCode: 'PCS', conversionFactor: 1, quantityPerUnit: 1, unitCostMinor: 400 },
      { productId: 'rm_lettuce', productName: 'Lettuce', unitCode: 'G', conversionFactor: 1, quantityPerUnit: 20, unitCostMinor: 2 },
      { productId: 'rm_tomato', productName: 'Tomato', unitCode: 'G', conversionFactor: 1, quantityPerUnit: 30, unitCostMinor: 2 },
      { productId: 'rm_mayo', productName: 'Mayonnaise', unitCode: 'ML', conversionFactor: 1, quantityPerUnit: 15, unitCostMinor: 5 },
      { productId: 'pkg_wrap', productName: 'Food Packaging Wrapper', unitCode: 'PCS', conversionFactor: 1, quantityPerUnit: 1, unitCostMinor: 150 },
    ],
  };

  const burgerBranchInv: BranchInventory[] = [
    { inventoryId: 'i1', organizationId: 'org_1', branchId: 'br_accra', productId: 'rm_chicken', quantityAvailable: 1500, reorderLevel: 500, costPriceMinor: 8, sellingPriceMinor: 0 },
    { inventoryId: 'i2', organizationId: 'org_1', branchId: 'br_accra', productId: 'rm_bun', quantityAvailable: 12, reorderLevel: 10, costPriceMinor: 400, sellingPriceMinor: 0 },
    { inventoryId: 'i3', organizationId: 'org_1', branchId: 'br_accra', productId: 'rm_lettuce', quantityAvailable: 500, reorderLevel: 100, costPriceMinor: 2, sellingPriceMinor: 0 },
    { inventoryId: 'i4', organizationId: 'org_1', branchId: 'br_accra', productId: 'rm_tomato', quantityAvailable: 600, reorderLevel: 100, costPriceMinor: 2, sellingPriceMinor: 0 },
    { inventoryId: 'i5', organizationId: 'org_1', branchId: 'br_accra', productId: 'rm_mayo', quantityAvailable: 450, reorderLevel: 100, costPriceMinor: 5, sellingPriceMinor: 0 },
    { inventoryId: 'i6', organizationId: 'org_1', branchId: 'br_accra', productId: 'pkg_wrap', quantityAvailable: 40, reorderLevel: 20, costPriceMinor: 150, sellingPriceMinor: 0 },
  ];

  // 150*8 (1200) + 1*400 (400) + 20*2 (40) + 30*2 (60) + 15*5 (75) + 1*150 (150) = 1925 material + 100 overhead = 2025
  const bomSummary = computeBomCostAndAvailability({
    bom: burgerBom,
    products: [chickenProd, bunProd, lettuceProd, tomatoProd, mayoProd, wrapperProd, burgerProd],
    branchInventory: burgerBranchInv,
    branchId: 'br_accra',
  });
  assert.equal(bomSummary.materialCostPerBatchMinor, 1925);
  assert.equal(bomSummary.totalBatchCostMinor, 2025);
  assert.equal(bomSummary.estimatedUnitCostMinor, 2025);
  // Chicken supports 10 burgers, buns support 12, bottleneck is 10
  assert.equal(bomSummary.maxUnitsAvailable, 10);
  // Component deduction for 2 Chicken Burgers
  assert.equal(computeBomComponentBaseQty(burgerBom.components[0], 2), 300);

  // =========================================================================
  // TEST 7: Product Bundles & Kits Margin / Availability
  // =========================================================================
  const partyBundle: Product = {
    productId: 'prod_party_bundle',
    organizationId: 'org_1',
    name: 'Burger & Coke Meal Combo',
    sku: 'BNDL-MEAL-01',
    itemType: 'sellable',
    baseUnit: 'SET',
    isBundle: true,
    bundleDeductionMode: 'components_on_sale',
    costPriceMinor: 2225,
    sellingPriceMinor: 4600, // Bundle sells for GH₵ 46.00 vs 45+3=48 standalone
    taxCategory: 'standard',
    minimumStock: 0,
    status: 'active',
    bundleItems: [
      { productId: 'prod_burger', productName: 'Chicken Burger', unitCode: 'PCS', conversionFactor: 1, quantity: 1, unitCostMinor: 2025 },
      { productId: 'prod_coke', productName: 'Coca-Cola 350ml', unitCode: 'BTL', conversionFactor: 1, quantity: 1, unitCostMinor: 200 },
    ],
  };

  const bundleStats = computeBundleCostMarginAndAvailability({
    bundleProduct: partyBundle,
    products: [burgerProd, cocaCola, partyBundle],
    branchInventory: [
      { inventoryId: 'ib1', organizationId: 'org_1', branchId: 'br_accra', productId: 'prod_burger', quantityAvailable: 8, reorderLevel: 2, costPriceMinor: 2025, sellingPriceMinor: 4500 },
      { inventoryId: 'ib2', organizationId: 'org_1', branchId: 'br_accra', productId: 'prod_coke', quantityAvailable: 20, reorderLevel: 5, costPriceMinor: 200, sellingPriceMinor: 300 },
    ],
    branchId: 'br_accra',
  });
  assert.equal(bundleStats.totalComponentCostMinor, 2225);
  assert.equal(bundleStats.totalStandaloneSellingMinor, 4800);
  assert.equal(bundleStats.bundleSellingPriceMinor, 4600);
  assert.equal(bundleStats.marginMinor, 2375);
  assert.equal(bundleStats.maxBundlesAvailable, 8);

  // =========================================================================
  // TEST 8: Carton Breaking & Bulk Repacking Conversions
  // =========================================================================
  // Break 5 Cartons (24 BTL each) -> 120 Bottles
  const cartonOutBase = convertToBaseQty(5, 24, false);
  const bottlesInBase = convertToBaseQty(120, 1, false);
  assert.equal(cartonOutBase, 120);
  assert.equal(bottlesInBase, 120);

  // Repack 1 Bag of 50 KG Sugar -> 50 x 1 KG packs + 50 packaging pouches + conversion labor
  const repackSourceBase = convertToBaseQty(1, 50, true);
  const repackTargetBase = convertToBaseQty(50, 1, true);
  assert.equal(repackSourceBase, 50);
  assert.equal(repackTargetBase, 50);

  const sugarTotalInputCost = 50 * 1800 + 50 * 25 + 500; // sugar + pouches + conversion fee
  const repackedUnitCostMinor = Math.round(sugarTotalInputCost / repackTargetBase);
  assert.equal(repackedUnitCostMinor, 1835);

  // =========================================================================
  // TEST 9: Multi-Branch Isolation & Unit Pricing Overrides
  // =========================================================================
  assert.equal(isProductAvailableAtBranch(cocaCola, 'br_accra'), true);
  assert.equal(isProductAvailableAtBranch(cocaCola, 'br_kumasi'), true);
  assert.equal(isProductAvailableAtBranch(cocaCola, 'br_tamale'), false);

  const branchPriceOverrideProduct: Product = {
    ...cocaCola,
    branchSellingPrices: { br_kumasi: 350 },
  };
  const kumasiUnit = resolveUnitConfigForProduct(branchPriceOverrideProduct, 'BTL', 'br_kumasi');
  const accraUnit = resolveUnitConfigForProduct(branchPriceOverrideProduct, 'BTL', 'br_accra');
  assert.equal(kumasiUnit.sellingPriceMinor, 350);
  assert.equal(accraUnit.sellingPriceMinor, 300);

  // =========================================================================
  // TEST 10: Batch Expiry Classification & Untracked Service Protection
  // =========================================================================
  const expiredCls = getBatchExpiryClassification('2020-01-01');
  assert.equal(expiredCls.health, 'expired');

  const deliveryService: Product = {
    productId: 'svc_delivery',
    organizationId: 'org_1',
    name: 'Same-Day Express Delivery',
    sku: 'SVC-DELIV',
    itemType: 'service',
    baseUnit: 'UNIT',
    costPriceMinor: 0,
    sellingPriceMinor: 2500,
    taxCategory: 'standard',
    minimumStock: 0,
    status: 'active',
  };
  const normSvc = normalizeProduct(deliveryService);
  assert.equal(normSvc.canSell, true);
  assert.equal(normSvc.trackInventory, false);
  assert.equal(normSvc.allowBranchTransfer, false);

  // =========================================================================
  // TEST 11: Recursive Firestore Payload Sanitization (cleanOptional)
  // =========================================================================
  const sentinelDelete = deleteField();
  const sentinelTimestamp = serverTimestamp();
  const createdDate = new Date('2026-01-01T00:00:00.000Z');
  const firestoreTs = Timestamp.fromDate(createdDate);

  const sanitizedProductUpdate = cleanOptional({
    name: 'Bottled Water',
    description: '',
    brand: undefined,
    sellingPriceMinor: 0,
    isBundle: false,
    wholesalePriceMinor: sentinelDelete,
    updatedAt: sentinelTimestamp,
    createdDate,
    firestoreTs,
    units: [
      {
        unitCode: 'BTL',
        unitName: 'Bottle',
        conversionFactor: 1,
        sellingPriceMinor: 300,
        wholesalePriceMinor: undefined,
        barcode: undefined,
        isActive: true,
      },
      undefined,
    ],
    customLimits: {
      maxBranches: null,
      maxTerminals: 5,
      fairUseProductCap: undefined,
    },
  });

  assert.equal('description' in sanitizedProductUpdate, false);
  assert.equal('brand' in sanitizedProductUpdate, false);
  assert.equal(sanitizedProductUpdate.sellingPriceMinor, 0);
  assert.equal(sanitizedProductUpdate.isBundle, false);
  assert.equal(sanitizedProductUpdate.wholesalePriceMinor, sentinelDelete);
  assert.equal(sanitizedProductUpdate.updatedAt, sentinelTimestamp);
  assert.equal(sanitizedProductUpdate.createdDate, createdDate);
  assert.equal(sanitizedProductUpdate.firestoreTs, firestoreTs);
  assert.equal(sanitizedProductUpdate.units.length, 1);
  assert.equal('wholesalePriceMinor' in (sanitizedProductUpdate.units[0] as Record<string, unknown>), false);
  assert.equal('barcode' in (sanitizedProductUpdate.units[0] as Record<string, unknown>), false);
  assert.equal(sanitizedProductUpdate.customLimits.maxBranches, null);
  assert.equal(sanitizedProductUpdate.customLimits.maxTerminals, 5);
  assert.equal('fairUseProductCap' in sanitizedProductUpdate.customLimits, false);

  // =========================================================================
  // TEST 12: Unique Product Name Validation (Catalog & Import)
  // =========================================================================
  assert.equal(normalizeProductNameKey('  Coca-Cola   350ml '), 'coca-cola 350ml');
  const dupMatch = findDuplicateProductByName([cocaCola, chickenProd], '  coca-cola   350ML ');
  assert.equal(dupMatch?.productId, 'prod_coke');
  // Editing the same product should not flag its own name as a duplicate
  assert.equal(
    findDuplicateProductByName([cocaCola, chickenProd], 'Coca-Cola 350ml', 'prod_coke'),
    null
  );
  // Creating a unique name passes
  assert.equal(findDuplicateProductByName([cocaCola, chickenProd], 'Fanta Orange 350ml'), null);

  const importEval = evaluateImportRows({
    rows: [
      ['Product Name', 'SKU', 'Selling Price'],
      ['  coca-cola   350ml ', 'NEW-COKE-SKU', '3.00'],
      ['Sprite Lemon 350ml', 'SPR-350', '3.00'],
      ['sprite lemon 350ml', 'SPR-350-DUP', '3.00'],
      ['Coca-Cola 350ml', 'COKE-350', '3.20'],
    ],
    mapping: { name: 0, sku: 1, sellingPrice: 2 },
    existingProducts: [cocaCola],
    existingCategories: [],
    duplicateMode: 'update_existing',
    canUpdateExisting: true,
  });

  // Row 2: New SKU but existing catalog name -> error ("Name already exists")
  assert.equal(importEval[0].action, 'error');
  assert.equal(importEval[0].errors.some((e) => e.toLowerCase().includes('name already exists')), true);
  // Row 3: Unique name & SKU -> create
  assert.equal(importEval[1].action, 'create');
  // Row 4: Duplicate name inside import file -> error
  assert.equal(importEval[2].action, 'error');
  assert.equal(importEval[2].errors.some((e) => e.toLowerCase().includes('duplicate product name')), true);
  // Row 5: Updating existing SKU COKE-350 keeps its own name -> allowed when not duplicated earlier
  // Note: row 2 used 'coca-cola 350ml' in seenNamesInFile, so test update independently without row 2
  const cleanUpdateEval = evaluateImportRows({
    rows: [
      ['Product Name', 'SKU', 'Selling Price'],
      ['Coca-Cola 350ml', 'COKE-350', '3.20'],
    ],
    mapping: { name: 0, sku: 1, sellingPrice: 2 },
    existingProducts: [cocaCola],
    existingCategories: [],
    duplicateMode: 'update_existing',
    canUpdateExisting: true,
  });
  assert.equal(cleanUpdateEval[0].action, 'update');
}

runInventoryEngineTests();
console.log('All inventory engine unit tests passed (Tests 1-12).');
