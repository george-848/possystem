import assert from 'node:assert/strict';
import {
  calculateLineAmounts,
  calculateOrderTotals,
  formatMoney,
  formatTaxDisplayValue,
  formatTaxRatePercentage,
  fromMinorUnits,
  resolveDateRange,
  resolveProductTaxCategory,
  toMinorUnits,
} from '../src/lib/money.ts';
import {
  ALL_PERMISSION_IDS,
  canAccessBranch,
  DEFAULT_ROLE_PRESETS,
  hasUserPermission,
  isSuperAdminOrAccountOwner,
  resolveEffectivePermissions,
} from '../src/lib/permissions.ts';
import { getShiftExpenseSummary } from '../src/lib/shiftExpenses.ts';
import {
  findProductByScanCode,
  isProductAssignedToBranch,
  isProductAvailableAtBranch,
  normalizeScannerInput,
  parseScanInput,
} from '../src/lib/barcode.ts';
import {
  computeEan13CheckDigit,
  encodeBarcodeValue,
  getBarcodeBarRuns,
} from '../src/lib/barcodeGenerator.ts';
import { buildCsvContent, sanitizeCsvCell } from '../src/lib/csv.ts';
import {
  autoDetectColumnMapping,
  evaluateImportRows,
  parseCsvText,
  parseSpreadsheetBuffer,
} from '../src/lib/productImport.ts';
import { resolveReceiptFields } from '../src/lib/receiptConfig.ts';
import { resolveDestinationBranchProduct } from '../src/lib/transferLocations.ts';
import { createRequire } from 'node:module';
import writeXlsxFile from 'write-excel-file/node';
import type { Category, Organization, Product, Role, SystemSettings, UserProfile } from '../src/types/pos.ts';

const require = createRequire(import.meta.url);
const BitArray = require('@zxing/library/cjs/core/common/BitArray').default;
const Code128Reader = require('@zxing/library/cjs/core/oned/Code128Reader').default;
const EAN13Reader = require('@zxing/library/cjs/core/oned/EAN13Reader').default;

async function runTests() {
  // 1. Minor unit conversion precision
  assert.equal(toMinorUnits('19.99'), 1999);
  assert.equal(toMinorUnits(0.1 + 0.2), 30);
  assert.equal(fromMinorUnits(2550), 25.5);
  assert.equal(formatMoney(125000, 'GH₵'), 'GH₵1,250.00');
  assert.equal(formatMoney(-500, 'GH₵'), '-GH₵5.00');

  // 2. Line calculation with standard tax, exempt tax, and discount clamping
  const standardLine = calculateLineAmounts(
    {
      unitPriceMinor: 10000,
      costPriceMinor: 6000,
      quantity: 2,
      discountMinor: 5000,
      taxCategory: 'standard',
    },
    1500
  );
  assert.equal(standardLine.grossMinor, 20000);
  assert.equal(standardLine.discountMinor, 5000);
  assert.equal(standardLine.netBeforeTax, 15000);
  assert.equal(standardLine.taxMinor, 2250);
  assert.equal(standardLine.lineTotalMinor, 17250);
  assert.equal(standardLine.cogsMinor, 12000);

  const clampedLine = calculateLineAmounts(
    {
      unitPriceMinor: 500,
      costPriceMinor: 200,
      quantity: 1,
      discountMinor: 99999,
      taxCategory: 'exempt',
    },
    1500
  );
  assert.equal(clampedLine.discountMinor, 500);
  assert.equal(clampedLine.taxMinor, 0);
  assert.equal(clampedLine.lineTotalMinor, 0);

  // 3. Order totals with cart-level discount proportional tax adjustment
  const orderTotals = calculateOrderTotals(
    [
      {
        unitPriceMinor: 10000,
        costPriceMinor: 5000,
        quantity: 1,
        discountMinor: 0,
        taxCategory: 'standard',
      },
      {
        unitPriceMinor: 10000,
        costPriceMinor: 7000,
        quantity: 1,
        discountMinor: 0,
        taxCategory: 'zero',
      },
    ],
    2000, // 10% overall cart discount
    1500
  );
  assert.equal(orderTotals.subtotalMinor, 20000);
  assert.equal(orderTotals.discountMinor, 2000);
  assert.equal(orderTotals.taxMinor, 1350); // 15% of 9000
  assert.equal(orderTotals.totalMinor, 19350);
  assert.equal(orderTotals.cogsMinor, 12000);

  // 3b. Tax-inclusive / deducted-from-product-price calculation
  const taxInclLine = calculateLineAmounts(
    {
      unitPriceMinor: 10000,
      costPriceMinor: 6000,
      quantity: 1,
      discountMinor: 0,
      taxCategory: 'standard',
    },
    1500,
    true
  );
  assert.equal(taxInclLine.taxMinor, 1304); // round(10000 * 1500 / 11500)
  assert.equal(taxInclLine.netBeforeTax, 8696);
  assert.equal(taxInclLine.lineTotalMinor, 10000);

  const taxInclOrder = calculateOrderTotals(
    [
      {
        unitPriceMinor: 10000,
        costPriceMinor: 5000,
        quantity: 1,
        discountMinor: 0,
        taxCategory: 'standard',
      },
      {
        unitPriceMinor: 10000,
        costPriceMinor: 7000,
        quantity: 1,
        discountMinor: 0,
        taxCategory: 'zero',
      },
    ],
    2000,
    1500,
    true
  );
  assert.equal(taxInclOrder.subtotalMinor, 20000);
  assert.equal(taxInclOrder.discountMinor, 2000);
  assert.equal(taxInclOrder.taxMinor, 1174); // round(9000 * 1500 / 11500)
  assert.equal(taxInclOrder.totalMinor, 18000); // customer pays product price minus discount

  // System Settings Tax Category priority vs explicit product override
  assert.equal(
    resolveProductTaxCategory({ taxCategory: 'exempt', taxCategoryOverride: false }, 'standard'),
    'standard'
  );
  assert.equal(
    resolveProductTaxCategory({ taxCategory: 'exempt', taxCategoryOverride: false }, 'zero'),
    'zero'
  );
  assert.equal(
    resolveProductTaxCategory({ taxCategory: 'exempt', taxCategoryOverride: true }, 'standard'),
    'exempt'
  );
  assert.equal(
    resolveProductTaxCategory({ taxCategory: 'standard', taxCategoryOverride: true }, 'exempt'),
    'standard'
  );
  assert.equal(
    resolveProductTaxCategory({ taxCategory: 'standard' }, 'exempt'),
    'exempt'
  );

  // 4. RBAC preset verification & 85 unique permissions
  assert.equal(ALL_PERMISSION_IDS.length, 85);
  assert.equal(new Set(ALL_PERMISSION_IDS).size, ALL_PERMISSION_IDS.length);
  const superAdminPreset = DEFAULT_ROLE_PRESETS.find((r) => r.roleId === 'role_super_admin')!;
  const branchAdminPreset = DEFAULT_ROLE_PRESETS.find((r) => r.roleId === 'role_branch_admin')!;
  const supervisorPreset = DEFAULT_ROLE_PRESETS.find((r) => r.roleId === 'role_supervisor')!;
  const cashierPreset = DEFAULT_ROLE_PRESETS.find((r) => r.roleId === 'role_cashier')!;

  // New module permission boundary checks across roles
  assert.equal(cashierPreset.permissions.includes('sales.edit'), true);
  assert.equal(cashierPreset.permissions.includes('sales.wholesale'), false);
  assert.equal(cashierPreset.permissions.includes('sales.credit'), false);
  assert.equal(cashierPreset.permissions.includes('inventory.stocktake'), false);
  assert.equal(cashierPreset.permissions.includes('customers.edit'), false);

  for (const preset of [supervisorPreset, branchAdminPreset]) {
    assert.equal(preset.permissions.includes('sales.wholesale'), true);
    assert.equal(preset.permissions.includes('sales.credit'), true);
    assert.equal(preset.permissions.includes('inventory.stocktake'), true);
    assert.equal(preset.permissions.includes('inventory.approve'), true);
  }

  const superAdminRole: Role = {
    ...superAdminPreset,
    organizationId: 'org_1',
    isSystem: true,
    isActive: true,
  };
  const cashierRole: Role = {
    ...cashierPreset,
    organizationId: 'org_1',
    isSystem: true,
    isActive: true,
  };

  const cashierUser: UserProfile = {
    uid: 'usr_cashier',
    fullName: 'Ama Cashier',
    email: 'ama@example.com',
    organizationId: 'org_1',
    branchIds: ['br_1'],
    defaultBranchId: 'br_1',
    roleId: 'role_cashier',
    grantedPermissions: ['reports.view'],
    deniedPermissions: ['sales.refund'],
    accountStatus: 'active',
  };

  // Override precedence: granted adds reports.view, denied removes sales.refund
  const effective = resolveEffectivePermissions(cashierUser, cashierRole);
  assert.equal(effective.has('sales.create'), true);
  assert.equal(effective.has('reports.view'), true);
  assert.equal(effective.has('sales.refund'), false);
  assert.equal(hasUserPermission(cashierUser, cashierRole, 'roles.edit'), false);

  // Suspended user loses all permissions and branch access
  const suspendedUser: UserProfile = { ...cashierUser, accountStatus: 'suspended' };
  assert.equal(hasUserPermission(suspendedUser, cashierRole, 'sales.create'), false);
  assert.equal(canAccessBranch(suspendedUser, cashierRole, 'br_1'), false);

  // Branch isolation
  assert.equal(canAccessBranch(cashierUser, cashierRole, 'br_1'), true);
  assert.equal(canAccessBranch(cashierUser, cashierRole, 'br_2'), false);

  const adminUser: UserProfile = {
    ...cashierUser,
    uid: 'usr_admin',
    roleId: 'role_super_admin',
    grantedPermissions: [],
    deniedPermissions: [],
  };
  assert.equal(canAccessBranch(adminUser, superAdminRole, 'br_99'), true);
  assert.equal(hasUserPermission(adminUser, superAdminRole, 'auditLogs.view'), true);

  // Super Admin / Account Owner cash register reopen authorization
  const testOrg: Organization = {
    organizationId: 'org_1',
    businessName: 'Test Store',
    currency: 'GHS',
    currencySymbol: 'GH₵',
    timezone: 'Africa/Accra',
    status: 'active',
    defaultTaxRateBps: 0,
    allowNegativeInventory: false,
    ownerUid: 'usr_owner',
  };
  const managerRole: Role = {
    roleId: 'role_branch_mgr',
    name: 'Branch Manager',
    scope: 'branch',
    permissions: ['cashSessions.view', 'cashSessions.open', 'cashSessions.close', 'cashSessions.approve'],
    organizationId: 'org_1',
    isSystem: true,
    isActive: true,
  };
  const managerUser: UserProfile = {
    ...cashierUser,
    uid: 'usr_mgr',
    roleId: 'role_branch_mgr',
    grantedPermissions: ['cashSessions.approve'],
    deniedPermissions: [],
  };
  const ownerUser: UserProfile = {
    ...cashierUser,
    uid: 'usr_owner',
    roleId: 'role_branch_mgr',
  };
  assert.equal(
    isSuperAdminOrAccountOwner({ user: cashierUser, role: cashierRole, organization: testOrg }),
    false
  );
  assert.equal(
    isSuperAdminOrAccountOwner({ user: managerUser, role: managerRole, organization: testOrg }),
    false
  );
  assert.equal(
    isSuperAdminOrAccountOwner({ user: adminUser, role: superAdminRole, organization: testOrg }),
    true
  );
  assert.equal(
    isSuperAdminOrAccountOwner({ user: ownerUser, role: managerRole, organization: testOrg }),
    true
  );

  // 5. Date range resolution
  const today = resolveDateRange('today');
  assert.equal(today.start <= today.end, true);
  const last30 = resolveDateRange('last30');
  assert.equal(last30.start < today.start, true);

  // 6. Barcode scan parsing & branch-scoped product lookup
  assert.deepEqual(parseScanInput('  8901234567890\r\n'), {
    code: '8901234567890',
    quantity: 1,
  });
  assert.deepEqual(parseScanInput('4*8901234567890'), {
    code: '8901234567890',
    quantity: 4,
  });
  assert.deepEqual(parseScanInput('3xSKU-009'), {
    code: 'SKU-009',
    quantity: 3,
  });

  const sampleProducts: Product[] = [
    {
      productId: 'prod_1',
      organizationId: 'org_1',
      name: 'Cola 500ml',
      sku: 'SKU-COLA',
      barcode: '5449000000996',
      costPriceMinor: 500,
      sellingPriceMinor: 1000,
      taxCategory: 'standard',
      minimumStock: 5,
      availableBranchIds: ['br_1'],
      status: 'active',
    },
    {
      productId: 'prod_2',
      organizationId: 'org_1',
      name: 'Archived Soda',
      sku: 'SKU-OLD',
      barcode: '1111222233334',
      costPriceMinor: 400,
      sellingPriceMinor: 800,
      taxCategory: 'standard',
      minimumStock: 2,
      availableBranchIds: ['br_1'],
      status: 'archived',
    },
    {
      productId: 'prod_3',
      organizationId: 'org_1',
      name: 'Branch 2 Water',
      sku: 'SKU-WAT',
      barcode: '5449000000996',
      costPriceMinor: 300,
      sellingPriceMinor: 600,
      taxCategory: 'zero',
      minimumStock: 5,
      availableBranchIds: ['br_2'],
      status: 'active',
    },
  ];

  assert.equal(isProductAvailableAtBranch(sampleProducts[0], 'br_1'), true);
  assert.equal(isProductAvailableAtBranch(sampleProducts[0], 'br_2'), false);
  assert.equal(isProductAvailableAtBranch(sampleProducts[1], 'br_1'), false);
  assert.equal(isProductAssignedToBranch(sampleProducts[1], 'br_1'), true);
  assert.equal(isProductAssignedToBranch(sampleProducts[1], 'br_2'), false);
  assert.equal(
    isProductAvailableAtBranch({ ...sampleProducts[0], availableBranchIds: [] }, 'br_1'),
    false
  );
  assert.equal(
    isProductAvailableAtBranch({ ...sampleProducts[0], availableBranchIds: undefined }, 'br_2'),
    true
  );

  assert.equal(
    findProductByScanCode(sampleProducts, 'br_1', '5449000000996')?.productId,
    'prod_1'
  );
  assert.equal(
    findProductByScanCode(sampleProducts, 'br_1', 'sku-cola')?.productId,
    'prod_1'
  );
  assert.equal(
    findProductByScanCode(sampleProducts, 'br_2', '5449000000996')?.productId,
    'prod_3'
  );
  assert.equal(findProductByScanCode(sampleProducts, 'br_1', '1111222233334'), null);
  assert.equal(
    findProductByScanCode(sampleProducts, 'br_1', '05449000000996')?.productId ?? null,
    null
  );
  const upcProduct: Product = {
    ...sampleProducts[0],
    productId: 'prod_upc',
    sku: 'SKU-UPC',
    barcode: '012345678905',
  };
  assert.equal(
    findProductByScanCode([upcProduct], 'br_1', '0012345678905')?.productId,
    'prod_upc'
  );

  // 7. CSV escaping & formula-injection neutralization
  assert.equal(sanitizeCsvCell(null), '');
  assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('+cmd'), "'+cmd");
  assert.equal(sanitizeCsvCell('-10'), "'-10");
  assert.equal(sanitizeCsvCell('@macro'), "'@macro");
  assert.equal(sanitizeCsvCell('Cola, "500ml"'), '"Cola, ""500ml"""');
  assert.equal(
    buildCsvContent(['Product', 'Qty'], [['Cola, 500ml', 12]]),
    'Product,Qty\r\n"Cola, 500ml",12'
  );

  // 8. Receipt record visibility config
  const defaultReceipt = resolveReceiptFields(null);
  assert.equal(defaultReceipt.cashier, true);
  assert.equal(defaultReceipt.tax, true);
  assert.equal(defaultReceipt.itemSku, false);

  const customSettings: SystemSettings = {
    settingId: 'set_1',
    organizationId: 'org_1',
    receiptHeader: 'Header',
    receiptFooter: 'Footer',
    receiptVisibleFields: ['itemSku', 'tax', 'receiptFooter'],
    supportedPaymentMethods: ['cash'],
    maxCashierDiscountPct: 10,
    expenseApprovalLimitMinor: 50000,
    refundWindowDays: 7,
    lowStockNotificationsEnabled: true,
  };
  const customReceipt = resolveReceiptFields(customSettings);
  assert.equal(customReceipt.itemSku, true);
  assert.equal(customReceipt.tax, true);
  assert.equal(customReceipt.receiptFooter, true);
  assert.equal(customReceipt.cashier, false);
  assert.equal(customReceipt.customer, false);

  // 9. Barcode generator round-trip decoding via ZXing 1D readers
  assert.equal(computeEan13CheckDigit('544900000099'), 6);
  const eanEncoded = encodeBarcodeValue('544900000099', 'auto');
  assert.equal(eanEncoded.format, 'EAN_13');
  assert.equal(eanEncoded.displayValue, '5449000000996');
  assert.equal(getBarcodeBarRuns(eanEncoded.modules).length > 10, true);

  const buildQuietRow = (modules: string) => {
    const padded = `0000000000${modules}0000000000`;
    const row = new BitArray(padded.length);
    for (let i = 0; i < padded.length; i++) {
      if (padded[i] === '1') row.set(i);
    }
    return row;
  };

  const eanDecoded = new EAN13Reader().decodeRow(10, buildQuietRow(eanEncoded.modules), new Map());
  assert.equal(eanDecoded.getText(), '5449000000996');

  const skuEncoded = encodeBarcodeValue('SKU-COLA-500', 'code128');
  assert.equal(skuEncoded.format, 'CODE_128');
  const code128Decoded = new Code128Reader().decodeRow(
    10,
    buildQuietRow(skuEncoded.modules),
    new Map()
  );
  assert.equal(code128Decoded.getText(), 'SKU-COLA-500');

  // 10. Excel (.xlsx) & CSV product import parsing, mapping, and validation
  const csvRows = parseCsvText(
    '\uFEFF"Product Name",SKU,Barcode,Category,"Cost Price","Selling Price","Tax Category","Initial Stock","Image URL"\r\n' +
      '"Cola ""Zero"", 500ml",sku-cola,5449000000996,Beverages,GH₵4.00,9.50,standard,30,https://cdn.example.com/cola.png\r\n' +
      '"Oat Cereal, 1kg",sku-oats,5901234123457,Breakfast,12.50,21.00,zero-rated,15,\r\n' +
      '"Bad Price Item",sku-bad,,Breakfast,abc,-5,exempt,0,javascript:alert(1)\r\n'
  );
  assert.equal(csvRows.length, 4);
  assert.equal(csvRows[1][0], 'Cola "Zero", 500ml');

  const sheetData = csvRows.map((row) =>
    row.map((val) => ({
      type: String,
      value: val,
    }))
  );
  const xlsxBuffer = await writeXlsxFile(sheetData, { sheet: 'Catalog' }).toBuffer();
  const xlsxArrayBuffer = xlsxBuffer.buffer.slice(
    xlsxBuffer.byteOffset,
    xlsxBuffer.byteOffset + xlsxBuffer.byteLength
  ) as ArrayBuffer;
  const parsedXlsx = await parseSpreadsheetBuffer(xlsxArrayBuffer, 'catalog.xlsx');
  assert.deepEqual(parsedXlsx.sheetNames, ['Catalog']);
  assert.equal(parsedXlsx.sheets.Catalog.length, 4);

  const detectedMap = autoDetectColumnMapping(parsedXlsx.sheets.Catalog[0]);
  assert.equal(detectedMap.name, 0);
  assert.equal(detectedMap.sku, 1);
  assert.equal(detectedMap.sellingPrice, 5);
  assert.equal(detectedMap.imageUrl, 8);

  const existingCategories: Category[] = [
    {
      categoryId: 'cat_bev',
      organizationId: 'org_1',
      name: 'Beverages',
      status: 'active',
    },
  ];
  const evaluated = evaluateImportRows({
    rows: parsedXlsx.sheets.Catalog,
    mapping: detectedMap,
    existingProducts: sampleProducts,
    existingCategories,
    duplicateMode: 'update_existing',
    canUpdateExisting: true,
  });

  assert.equal(evaluated.length, 3);
  assert.equal(evaluated[0].action, 'update');
  assert.equal(evaluated[0].existingProductId, 'prod_1');
  assert.equal(evaluated[0].normalized?.existingCategoryId, 'cat_bev');
  assert.equal(evaluated[0].normalized?.costPriceMinor, 400);
  assert.equal(evaluated[0].normalized?.sellingPriceMinor, 950);
  assert.equal(evaluated[0].normalized?.imageUrl, 'https://cdn.example.com/cola.png');

  assert.equal(evaluated[1].action, 'create');
  assert.equal(evaluated[1].normalized?.sku, 'SKU-OATS');
  assert.equal(evaluated[1].normalized?.taxCategory, 'zero');
  assert.equal(evaluated[1].normalized?.categoryName, 'Breakfast');
  assert.equal(evaluated[1].normalized?.existingCategoryId, undefined);

  assert.equal(evaluated[2].action, 'error');
  assert.equal(evaluated[2].errors.length >= 3, true);
  assert.equal(
    evaluated[2].errors.some((e) => e.includes('http:// or https://')),
    true
  );

  // 11. Per-branch inventory threshold notifications
  const { computeBranchLowStockAlerts, summarizeAlertsByBranch } = await import(
    '../src/lib/inventoryAlerts.ts'
  );
  const testBranches = [
    {
      branchId: 'br_1',
      organizationId: 'org_1',
      branchCode: 'MAIN',
      branchName: 'Main Branch',
      status: 'active' as const,
    },
    {
      branchId: 'br_2',
      organizationId: 'org_1',
      branchCode: 'WEST',
      branchName: 'West Branch',
      status: 'active' as const,
    },
  ];
  const thresholdProducts: Product[] = [
    {
      ...sampleProducts[0], // availableBranchIds: ['br_1'], minimumStock: 5
      productId: 'p_low_br1',
      name: 'Low Juice',
      sku: 'SKU-JUICE',
      minimumStock: 8,
      availableBranchIds: ['br_1'],
      status: 'active',
    },
    {
      ...sampleProducts[0],
      productId: 'p_unstocked_both',
      name: 'Sugar 1kg',
      sku: 'SKU-SUGAR',
      minimumStock: 6,
      availableBranchIds: ['br_1', 'br_2'],
      status: 'active',
    },
    {
      ...sampleProducts[0],
      productId: 'p_zero_min',
      name: 'Gift Bag',
      sku: 'SKU-BAG',
      minimumStock: 0,
      availableBranchIds: ['br_1'],
      status: 'active',
    },
  ];
  const testInv = [
    {
      inventoryId: 'br_1_p_low_br1',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p_low_br1',
      quantityAvailable: 3,
      reorderLevel: 10,
      costPriceMinor: 500,
      sellingPriceMinor: 1000,
    },
    {
      inventoryId: 'br_2_p_unstocked_both',
      organizationId: 'org_1',
      branchId: 'br_2',
      productId: 'p_unstocked_both',
      quantityAvailable: 12,
      reorderLevel: 6,
      costPriceMinor: 500,
      sellingPriceMinor: 1000,
    },
  ];
  const branchAlerts = computeBranchLowStockAlerts({
    products: thresholdProducts,
    branchInventory: testInv,
    branches: testBranches,
  });
  // p_low_br1 (br_1: 3 < 10 -> critical), p_unstocked_both (br_1: 0 < 6 -> out_of_stock; br_2 has 12 >= 6 so NOT flagged), p_zero_min has min 0 & no inv so NOT flagged
  assert.equal(branchAlerts.length, 2);
  assert.equal(branchAlerts[0].branchId, 'br_1');
  assert.equal(branchAlerts[0].productId, 'p_unstocked_both');
  assert.equal(branchAlerts[0].severity, 'out_of_stock');
  assert.equal(branchAlerts[0].deficit, 6);
  assert.equal(branchAlerts[1].productId, 'p_low_br1');
  assert.equal(branchAlerts[1].severity, 'critical');
  assert.equal(branchAlerts[1].minimumThreshold, 10);
  assert.equal(branchAlerts[1].deficit, 7);

  const groupedAlerts = summarizeAlertsByBranch(branchAlerts, testBranches);
  assert.equal(groupedAlerts.length, 1);
  assert.equal(groupedAlerts[0].branchId, 'br_1');
  assert.equal(groupedAlerts[0].totalCount, 2);
  assert.equal(groupedAlerts[0].outOfStockCount, 1);
  assert.equal(groupedAlerts[0].criticalCount, 1);

  // 12. Tax display mode formatting (amount vs percentage)
  assert.equal(formatTaxRatePercentage(1500), '15%');
  assert.equal(formatTaxRatePercentage(1250), '12.5%');
  assert.equal(formatTaxRatePercentage(0), '0%');
  assert.equal(
    formatTaxDisplayValue({
      taxMinor: 1500,
      currencySymbol: 'GH₵',
      defaultTaxRateBps: 1500,
      taxDisplayMode: 'amount',
    }),
    formatMoney(1500, 'GH₵')
  );
  assert.equal(
    formatTaxDisplayValue({
      taxMinor: 1500,
      currencySymbol: 'GH₵',
      defaultTaxRateBps: 1500,
      taxDisplayMode: 'percentage',
    }),
    '15%'
  );

  // 13. Configurable barcode scanner prefix/suffix/leading-zero normalization
  assert.equal(
    normalizeScannerInput('\x02]C1005449000000996#\r\n', {
      prefixStrip: ']C1, $',
      suffixStrip: '#, ;',
      stripLeadingZeros: true,
    }),
    '5449000000996'
  );
  assert.deepEqual(
    parseScanInput('3*]C1SKU-001#', {
      prefixStrip: ']C1',
      suffixStrip: '#',
    }),
    { code: 'SKU-001', quantity: 3 }
  );
  assert.deepEqual(
    parseScanInput('$3*SKU-001#', {
      prefixStrip: '$',
      suffixStrip: '#',
    }),
    { code: 'SKU-001', quantity: 3 }
  );

  // 14. Stock transfer locations, storage zones & route filtering
  const {
    parseStorageLocationsInput,
    getBranchStorageLocations,
    filterStockTransfersByLocation,
    buildTransferRouteSummary,
  } = await import('../src/lib/transferLocations.ts');

  assert.deepEqual(
    parseStorageLocationsInput('Main Sales Floor, Backroom Storage, main sales floor, Cold Room; Dock A'),
    ['Main Sales Floor', 'Backroom Storage', 'Cold Room', 'Dock A']
  );

  const brAccra = {
    branchId: 'br_acc',
    organizationId: 'org_1',
    branchCode: 'ACC-01',
    branchName: 'Accra Central',
    address: '14 Independence Ave',
    city: 'Accra',
    region: 'Greater Accra',
    storageLocations: ['Central Warehouse · Bay 1', 'Front Floor'],
    status: 'active' as const,
  };
  const brKumasi = {
    branchId: 'br_ksi',
    organizationId: 'org_1',
    branchCode: 'KSI-01',
    branchName: 'Kumasi Adum',
    city: 'Kumasi',
    region: 'Ashanti',
    status: 'active' as const,
  };
  assert.deepEqual(getBranchStorageLocations(brAccra), ['Central Warehouse · Bay 1', 'Front Floor']);
  assert.equal(getBranchStorageLocations(brKumasi).length > 0, true);

  const locBranchesMap = new Map([
    [brAccra.branchId, brAccra],
    [brKumasi.branchId, brKumasi],
  ]);

  const sampleTransfers = [
    {
      transferId: 'trf_1',
      transferNumber: 'TRF-20261128-001',
      organizationId: 'org_1',
      sourceBranchId: 'br_acc',
      destinationBranchId: 'br_ksi',
      sourceLocation: 'Central Warehouse · Bay 1',
      destinationLocation: 'Receiving Dock B',
      currentTransitLocation: 'Nkawkaw Highway Checkpoint',
      dispatchCarrier: 'Van GH-442',
      estimatedArrival: '17:30',
      status: 'dispatched' as const,
      requestedBy: 'uid_1',
    },
    {
      transferId: 'trf_2',
      transferNumber: 'TRF-20261128-002',
      organizationId: 'org_1',
      sourceBranchId: 'br_ksi',
      destinationBranchId: 'br_acc',
      sourceLocation: 'Backroom Shelf 3',
      destinationLocation: 'Front Floor',
      status: 'received' as const,
      requestedBy: 'uid_1',
    },
  ];

  assert.equal(
    filterStockTransfersByLocation(sampleTransfers, locBranchesMap, {
      branchFilter: 'br_acc',
      direction: 'outbound',
    }).map((t) => t.transferId).join(','),
    'trf_1'
  );
  assert.equal(
    filterStockTransfersByLocation(sampleTransfers, locBranchesMap, {
      branchFilter: 'br_acc',
      direction: 'inbound',
    }).map((t) => t.transferId).join(','),
    'trf_2'
  );
  assert.equal(
    filterStockTransfersByLocation(sampleTransfers, locBranchesMap, {
      searchQuery: 'Nkawkaw',
    }).length,
    1
  );

  const summary = buildTransferRouteSummary(sampleTransfers[0], locBranchesMap);
  assert.equal(summary.originAddress, '14 Independence Ave, Accra, Greater Accra');
  assert.equal(summary.originZone, 'Central Warehouse · Bay 1');
  assert.equal(summary.transitCheckpoint, 'Nkawkaw Highway Checkpoint');
  assert.equal(summary.destinationZone, 'Receiving Dock B');

  // Shift & End-of-Day Expense Matching
  assert.equal(cashierPreset.permissions.includes('expenses.create'), true);
  assert.equal(cashierPreset.permissions.includes('expenses.view'), true);
  assert.equal(cashierPreset.permissions.includes('expenses.approve'), false);

  const sampleShift = {
    sessionId: 'cs_shift_1',
    organizationId: 'org_1',
    branchId: 'br_1',
    cashierId: 'usr_cashier',
    openingBalanceMinor: 10000,
    cashSalesMinor: 50000,
    cashRefundsMinor: 0,
    cashDepositsMinor: 0,
    cashWithdrawalsMinor: 4500,
    expectedClosingBalanceMinor: 55500,
    status: 'closed' as const,
    openedAt: new Date('2026-12-01T08:00:00Z'),
    closedAt: new Date('2026-12-01T18:00:00Z'),
  };
  const shiftExpSummary = getShiftExpenseSummary(sampleShift, [
    {
      expenseId: 'exp_1',
      organizationId: 'org_1',
      branchId: 'br_1',
      category: 'Utilities & Power',
      description: 'ECG prepaid top-up',
      amountMinor: 4500,
      expenseDate: '2026-12-01',
      paymentSource: 'cash_drawer',
      cashSessionId: 'cs_shift_1',
      cashDeducted: true,
      submittedBy: 'usr_cashier',
      approvalStatus: 'approved',
      createdAt: new Date('2026-12-01T12:00:00Z'),
    },
    {
      expenseId: 'exp_2',
      organizationId: 'org_1',
      branchId: 'br_1',
      category: 'Store Supplies',
      description: 'Receipt rolls (MoMo)',
      amountMinor: 2000,
      expenseDate: '2026-12-01',
      paymentSource: 'mobile_money',
      submittedBy: 'usr_admin',
      approvalStatus: 'approved',
      createdAt: new Date('2026-12-01T13:00:00Z'),
    },
    {
      expenseId: 'exp_3_rejected',
      organizationId: 'org_1',
      branchId: 'br_1',
      category: 'Miscellaneous',
      description: 'Rejected claim',
      amountMinor: 9900,
      expenseDate: '2026-12-01',
      paymentSource: 'cash_drawer',
      cashSessionId: 'cs_shift_1',
      submittedBy: 'usr_cashier',
      approvalStatus: 'rejected',
      createdAt: new Date('2026-12-01T14:00:00Z'),
    },
    {
      expenseId: 'exp_4_other_branch',
      organizationId: 'org_1',
      branchId: 'br_2',
      category: 'Utilities & Power',
      description: 'Other branch',
      amountMinor: 3000,
      expenseDate: '2026-12-01',
      submittedBy: 'usr_admin',
      approvalStatus: 'approved',
      createdAt: new Date('2026-12-01T14:00:00Z'),
    },
  ]);
  assert.equal(shiftExpSummary.shiftExpenses.length, 2);
  assert.equal(shiftExpSummary.cashDrawerExpensesMinor, 4500);
  assert.equal(shiftExpSummary.totalShiftExpensesMinor, 6500);

  // Stock transfer destination product name matching
  const transferProducts: Product[] = [
    {
      productId: 'prd_src_cola',
      organizationId: 'org_1',
      name: 'Coca Cola 500ml',
      sku: 'COKE-A1',
      costPriceMinor: 500,
      sellingPriceMinor: 800,
      taxCategory: 'exempt',
      minimumStock: 5,
      availableBranchIds: ['br_1'],
      status: 'active',
    },
    {
      productId: 'prd_dest_cola',
      organizationId: 'org_1',
      name: '  coca   cola 500ML ',
      sku: 'COKE-B1',
      costPriceMinor: 520,
      sellingPriceMinor: 850,
      taxCategory: 'exempt',
      minimumStock: 5,
      availableBranchIds: ['br_2'],
      status: 'active',
    },
    {
      productId: 'prd_src_fanta',
      organizationId: 'org_1',
      name: 'Fanta Orange 500ml',
      sku: 'FANTA-1',
      costPriceMinor: 500,
      sellingPriceMinor: 800,
      taxCategory: 'exempt',
      minimumStock: 5,
      availableBranchIds: ['br_1'],
      status: 'active',
    },
    {
      productId: 'prd_dest_fanta_archived',
      organizationId: 'org_1',
      name: 'Fanta Orange 500ml',
      sku: 'FANTA-OLD',
      costPriceMinor: 500,
      sellingPriceMinor: 800,
      taxCategory: 'exempt',
      minimumStock: 5,
      availableBranchIds: ['br_2'],
      status: 'archived',
    },
    {
      productId: 'prd_shared_sprite',
      organizationId: 'org_1',
      name: 'Sprite 500ml',
      sku: 'SPR-1',
      costPriceMinor: 500,
      sellingPriceMinor: 800,
      taxCategory: 'exempt',
      minimumStock: 5,
      availableBranchIds: ['br_1', 'br_2'],
      status: 'active',
    },
  ];

  // Matches existing product in receiving branch by normalized name
  const nameMatchResult = resolveDestinationBranchProduct({
    sourceProductId: 'prd_src_cola',
    sourceProductName: 'Coca Cola 500ml',
    destinationBranchId: 'br_2',
    products: transferProducts,
  });
  assert.equal(nameMatchResult.matchType, 'matched_by_name');
  assert.equal(nameMatchResult.targetProductId, 'prd_dest_cola');

  // Adds product to new branch when no active product with that name exists in receiving branch
  const newToBranchResult = resolveDestinationBranchProduct({
    sourceProductId: 'prd_src_fanta',
    sourceProductName: 'Fanta Orange 500ml',
    destinationBranchId: 'br_2',
    products: transferProducts,
  });
  assert.equal(newToBranchResult.matchType, 'new_to_branch');
  assert.equal(newToBranchResult.targetProductId, 'prd_src_fanta');

  // Adds quantity to same product when already assigned to receiving branch
  const sameProdResult = resolveDestinationBranchProduct({
    sourceProductId: 'prd_shared_sprite',
    sourceProductName: 'Sprite 500ml',
    destinationBranchId: 'br_2',
    products: transferProducts,
  });
  assert.equal(sameProdResult.matchType, 'same_product');
  assert.equal(sameProdResult.targetProductId, 'prd_shared_sprite');

  // Legacy product without availableBranchIds and without destination inventory resolves as new_to_branch
  // so destination gets its own branch-marked product instead of sharing across branches
  const legacyProducts: Product[] = [
    {
      productId: 'prd_legacy_milk',
      organizationId: 'org_1',
      name: 'Ideal Milk 160g',
      sku: 'MILK-160',
      costPriceMinor: 800,
      sellingPriceMinor: 1200,
      taxCategory: 'exempt',
      minimumStock: 5,
      status: 'active',
    },
  ];
  const legacyNewToBranch = resolveDestinationBranchProduct({
    sourceProductId: 'prd_legacy_milk',
    sourceProductName: 'Ideal Milk 160g',
    destinationBranchId: 'br_2',
    products: legacyProducts,
    branchInventory: [
      {
        inventoryId: 'br_1_prd_legacy_milk',
        organizationId: 'org_1',
        branchId: 'br_1',
        productId: 'prd_legacy_milk',
        quantityAvailable: 20,
        reorderLevel: 5,
        costPriceMinor: 800,
        sellingPriceMinor: 1200,
      },
    ],
  });
  assert.equal(legacyNewToBranch.matchType, 'new_to_branch');

  // Prefers branch-exclusive product in destination branch over shared multi-branch source product
  const sharedPlusExclusiveProducts: Product[] = [
    ...transferProducts,
    {
      productId: 'prd_br2_sprite',
      organizationId: 'org_1',
      name: 'Sprite 500ml',
      sku: 'SPR-1',
      costPriceMinor: 500,
      sellingPriceMinor: 800,
      taxCategory: 'exempt',
      minimumStock: 5,
      availableBranchIds: ['br_2'],
      status: 'active',
    },
  ];
  const exclusivePriorityMatch = resolveDestinationBranchProduct({
    sourceProductId: 'prd_shared_sprite',
    sourceProductName: 'Sprite 500ml',
    destinationBranchId: 'br_2',
    products: sharedPlusExclusiveProducts,
  });
  assert.equal(exclusivePriorityMatch.matchType, 'matched_by_name');
  assert.equal(exclusivePriorityMatch.targetProductId, 'prd_br2_sprite');

  console.log('ALL POS LOGIC & RBAC TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
