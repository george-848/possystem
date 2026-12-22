import assert from 'node:assert/strict';
import {
  allocateFefoBatches,
  getEarliestBatchHint,
  sortBatchesFefo,
} from '../src/lib/batchFefo.ts';
import {
  computeApAgingReport,
  computeArAgingReport,
} from '../src/lib/agingReports.ts';
import {
  CASH_DRAWER_KICK_COMMAND,
  ESC_INIT,
  ESC_PARTIAL_CUT,
  buildEscPosReceiptBytes,
  formatEscPosReceiptLines,
} from '../src/lib/escposPrinter.ts';
import {
  getCustomerDisplayStorageKey,
  publishCustomerDisplayState,
  readCustomerDisplayState,
  subscribeCustomerDisplayState,
  type CustomerDisplayPayload,
} from '../src/lib/customerDisplayChannel.ts';
import { evaluatePromoDiscount } from '../src/lib/promoMath.ts';
import {
  buildProductionOrderPrintPayload,
  buildProductionSchedulePrintPayload,
  getProductionStageMeta,
} from '../src/lib/productionPrint.ts';
import type {
  Customer,
  ManufacturingBom,
  Organization,
  ProductionRun,
  PromoCode,
  Purchase,
  Sale,
  SaleItem,
  StockBatch,
  Supplier,
} from '../src/types/pos.ts';

function runWorkflowAndFeatureTests() {
  // 1. FEFO Batch Allocation & Hints
  const batches: StockBatch[] = [
    {
      batchId: 'b_expired',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p1',
      productName: 'Yoghurt 500ml',
      batchNumber: 'LOT-OLD',
      expiryDate: '2026-11-01',
      quantityInitial: 10,
      quantityRemaining: 5,
      costPriceMinor: 500,
      status: 'active',
      createdBy: 'u1',
      createdAt: new Date('2026-10-01T00:00:00Z'),
    },
    {
      batchId: 'b_soon',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p1',
      productName: 'Yoghurt 500ml',
      batchNumber: 'LOT-A',
      expiryDate: '2026-12-15',
      quantityInitial: 10,
      quantityRemaining: 4,
      costPriceMinor: 500,
      status: 'active',
      createdBy: 'u1',
      createdAt: new Date('2026-11-02T00:00:00Z'),
    },
    {
      batchId: 'b_later',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p1',
      productName: 'Yoghurt 500ml',
      batchNumber: 'LOT-B',
      expiryDate: '2027-03-01',
      quantityInitial: 20,
      quantityRemaining: 12,
      costPriceMinor: 500,
      status: 'active',
      createdBy: 'u1',
      createdAt: new Date('2026-11-03T00:00:00Z'),
    },
  ];

  const sortedNonExpired = sortBatchesFefo(batches, {
    branchId: 'br_1',
    productId: 'p1',
    todayKey: '2026-12-01',
  });
  assert.deepEqual(
    sortedNonExpired.map((b) => b.batchNumber),
    ['LOT-A', 'LOT-B']
  );

  const hint = getEarliestBatchHint(batches, 'br_1', 'p1', '2026-12-01');
  assert.ok(hint);
  assert.equal(hint.batchNumber, 'LOT-A');
  assert.equal(hint.isExpired, false);
  assert.equal(hint.daysToExpiry, 14);

  const fefoResult = allocateFefoBatches({
    batches,
    requestedBaseQty: 7,
    todayKey: '2026-12-01',
  });
  assert.equal(fefoResult.expiredSkippedCount, 1);
  assert.equal(fefoResult.allocatedQty, 7);
  assert.equal(fefoResult.unallocatedQty, 0);
  assert.equal(fefoResult.allocations.length, 2);
  assert.equal(fefoResult.allocations[0].batch.batchNumber, 'LOT-A');
  assert.equal(fefoResult.allocations[0].deductQty, 4);
  assert.equal(fefoResult.allocations[0].newRemaining, 0);
  assert.equal(fefoResult.allocations[0].nextStatus, 'depleted');
  assert.equal(fefoResult.allocations[1].batch.batchNumber, 'LOT-B');
  assert.equal(fefoResult.allocations[1].deductQty, 3);
  assert.equal(fefoResult.allocations[1].newRemaining, 9);
  assert.equal(fefoResult.allocations[1].nextStatus, 'active');

  // 2. AR & AP Aging 4-Bucket Calculations
  const refDate = new Date('2026-12-10T12:00:00Z');
  const customers: Customer[] = [
    {
      customerId: 'c_1',
      organizationId: 'org_1',
      branchId: 'br_1',
      fullName: 'Kofi Wholesalers',
      creditBalanceMinor: 15000,
      creditLimitMinor: 50000,
      totalPurchasesMinor: 90000,
      transactionCount: 5,
    },
    {
      customerId: 'c_clean',
      organizationId: 'org_1',
      branchId: 'br_1',
      fullName: 'Paid Up Ltd',
      creditBalanceMinor: 0,
      totalPurchasesMinor: 20000,
      transactionCount: 2,
    },
  ];
  const sales: Sale[] = [
    {
      saleId: 's_recent',
      transactionNumber: 'TXN-NEW',
      idempotencyKey: 'k1',
      organizationId: 'org_1',
      branchId: 'br_1',
      cashierId: 'u1',
      customerId: 'c_1',
      itemCount: 2,
      subtotalMinor: 10000,
      discountMinor: 0,
      taxMinor: 0,
      totalMinor: 10000,
      cogsMinor: 6000,
      creditBalanceMinor: 5000,
      paymentMethod: 'credit',
      paymentStatus: 'partial',
      saleStatus: 'completed',
      createdAt: new Date('2026-12-01T10:00:00Z'), // 9 days old -> 0-30
    },
    {
      saleId: 's_old',
      transactionNumber: 'TXN-OLD',
      idempotencyKey: 'k2',
      organizationId: 'org_1',
      branchId: 'br_1',
      cashierId: 'u1',
      customerId: 'c_1',
      itemCount: 3,
      subtotalMinor: 10000,
      discountMinor: 0,
      taxMinor: 0,
      totalMinor: 10000,
      cogsMinor: 6000,
      creditBalanceMinor: 10000,
      paymentMethod: 'credit',
      paymentStatus: 'credit',
      saleStatus: 'completed',
      createdAt: new Date('2026-08-15T10:00:00Z'), // 117 days old -> 90+
    },
  ];

  const ar = computeArAgingReport({ customers, sales, referenceDate: refDate });
  assert.equal(ar.rows.length, 1);
  assert.equal(ar.totals.current0To30Minor, 5000);
  assert.equal(ar.totals.days90PlusMinor, 10000);
  assert.equal(ar.totals.totalMinor, 15000);
  assert.equal(ar.totals.oldestDays, 117);
  assert.equal(ar.rows[0].oldestSaleNumber, 'TXN-OLD');

  const suppliers: Supplier[] = [
    {
      supplierId: 'sup_1',
      organizationId: 'org_1',
      name: 'Tema Foods Supply',
      status: 'active',
    },
  ];
  const purchases: Purchase[] = [
    {
      purchaseId: 'po_1',
      purchaseNumber: 'PO-101',
      organizationId: 'org_1',
      branchId: 'br_1',
      supplierId: 'sup_1',
      supplierName: 'Tema Foods Supply',
      subtotalMinor: 40000,
      discountMinor: 0,
      taxMinor: 0,
      totalMinor: 40000,
      paidMinor: 15000,
      dueDate: '2026-10-20', // 51 days past due relative to Dec 10 -> 31-60
      status: 'partially_received',
      createdBy: 'u1',
      createdAt: new Date('2026-10-10T00:00:00Z'),
    },
  ];
  const ap = computeApAgingReport({ purchases, suppliers, referenceDate: refDate });
  assert.equal(ap.rows.length, 1);
  assert.equal(ap.totals.days31To60Minor, 25000);
  assert.equal(ap.totals.totalMinor, 25000);
  assert.equal(ap.rows[0].nearestDueDate, '2026-10-20');

  // 3. ESC/POS Thermal Formatting & Cash Drawer Kick Bytes
  const org: Organization = {
    organizationId: 'org_1',
    businessName: 'Skymax Flagship Store',
    currency: 'GHS',
    currencySymbol: 'GH₵',
    timezone: 'Africa/Accra',
    status: 'active',
    defaultTaxRateBps: 1500,
    allowNegativeInventory: false,
    ownerUid: 'u1',
  };
  const escSale: Sale = {
    saleId: 's_esc',
    transactionNumber: 'POS-999',
    idempotencyKey: 'ik_9',
    organizationId: 'org_1',
    branchId: 'br_1',
    cashierId: 'u1',
    cashierName: 'Ama',
    itemCount: 1,
    subtotalMinor: 10000,
    discountMinor: 500,
    promoCode: 'SAVE10',
    promoDiscountMinor: 1000,
    giftCardCode: 'GC-1234',
    giftCardUsedMinor: 2000,
    taxMinor: 0,
    totalMinor: 8500,
    cogsMinor: 5000,
    amountTenderedMinor: 7000,
    changeMinor: 500,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    saleStatus: 'completed',
    createdAt: new Date('2026-12-10T10:00:00Z'),
  };
  const escItems: SaleItem[] = [
    {
      itemId: 'i1',
      saleId: 's_esc',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p1',
      productName: 'Premium Basmati Rice 5kg Bag',
      unitCode: 'BAG',
      quantity: 1,
      returnedQuantity: 0,
      unitPriceMinor: 10000,
      costPriceMinor: 5000,
      discountMinor: 500,
      taxMinor: 0,
      lineTotalMinor: 9500,
    },
  ];
  const lines58 = formatEscPosReceiptLines({
    organization: org,
    sale: escSale,
    items: escItems,
    width: '58mm',
  });
  assert.equal(lines58.cols, 32);
  assert.ok(lines58.bodyLines.some((l) => l.includes('SAVE10')));
  assert.ok(lines58.bodyLines.some((l) => l.includes('GC-1234')));

  const rawBytes = buildEscPosReceiptBytes({
    organization: org,
    sale: escSale,
    items: escItems,
    width: '80mm',
    openDrawer: true,
  });
  assert.deepEqual(Array.from(rawBytes.slice(0, 2)), Array.from(ESC_INIT));
  assert.deepEqual(
    Array.from(rawBytes.slice(rawBytes.length - CASH_DRAWER_KICK_COMMAND.length)),
    Array.from(CASH_DRAWER_KICK_COMMAND)
  );
  const cutIdx = rawBytes.findIndex(
    (_, idx) =>
      rawBytes[idx] === ESC_PARTIAL_CUT[0] &&
      rawBytes[idx + 1] === ESC_PARTIAL_CUT[1] &&
      rawBytes[idx + 2] === ESC_PARTIAL_CUT[2]
  );
  assert.ok(cutIdx > 0);

  // 4. Promo Voucher Evaluation Rules
  const pctPromo: PromoCode = {
    promoId: 'prm_1',
    organizationId: 'org_1',
    code: 'VIP20',
    discountType: 'percentage',
    discountValue: 20,
    minSpendMinor: 5000,
    maxDiscountMinor: 3000,
    maxUses: 10,
    usedCount: 2,
    startsAt: '2026-12-01',
    endsAt: '2026-12-31',
    status: 'active',
    createdBy: 'u1',
  };
  const validEval = evaluatePromoDiscount({
    promo: pctPromo,
    subtotalMinor: 20000,
    dateKey: '2026-12-10',
  });
  assert.equal(validEval.valid, true);
  assert.equal(validEval.discountMinor, 3000); // Capped at maxDiscountMinor

  const lowSpendEval = evaluatePromoDiscount({
    promo: pctPromo,
    subtotalMinor: 4000,
    dateKey: '2026-12-10',
  });
  assert.equal(lowSpendEval.valid, false);
  assert.equal(lowSpendEval.discountMinor, 0);

  const expiredEval = evaluatePromoDiscount({
    promo: pctPromo,
    subtotalMinor: 10000,
    dateKey: '2027-01-02',
  });
  assert.equal(expiredEval.valid, false);

  // 5. Customer Display Channel Publish & Subscribe
  const storageMap = new Map<string, string>();
  const listeners = new Map<string, Set<(event: StorageEvent) => void>>();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
    },
    addEventListener: (type: string, fn: (event: StorageEvent) => void) => {
      const set = listeners.get(type) || new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, fn: (event: StorageEvent) => void) => {
      listeners.get(type)?.delete(fn);
    },
  };

  const payload: CustomerDisplayPayload = {
    organizationId: 'org_1',
    branchId: 'br_1',
    organizationName: 'Skymax Mart',
    branchName: 'Main',
    currencySymbol: 'GH₵',
    status: 'active_cart',
    items: [
      {
        productId: 'p1',
        productName: 'Rice 5kg',
        quantity: 2,
        unitPriceMinor: 5000,
        discountMinor: 0,
        lineTotalMinor: 10000,
      },
    ],
    subtotalMinor: 10000,
    discountMinor: 0,
    taxMinor: 0,
    totalMinor: 10000,
    updatedAt: 1700000000000,
  };

  publishCustomerDisplayState(payload);
  const stored = readCustomerDisplayState('org_1', 'br_1');
  assert.ok(stored);
  assert.equal(stored.totalMinor, 10000);
  assert.equal(getCustomerDisplayStorageKey('org_1', 'br_1'), 'skymaxpos_customer_display_org_1_br_1');

  let received: CustomerDisplayPayload | null = null;
  const unsub = subscribeCustomerDisplayState('org_1', 'br_1', (p) => {
    received = p;
  });
  assert.ok(received);
  assert.equal((received as CustomerDisplayPayload).items.length, 1);
  unsub();

  // 5. Printable Production Order Stages & Progress
  const plannedMeta = getProductionStageMeta('planned');
  assert.equal(plannedMeta.stepIndex, 4);
  assert.equal(plannedMeta.totalSteps, 6);
  assert.equal(plannedMeta.progressPercent, 65);
  assert.equal(plannedMeta.steps.length, 6);
  assert.equal(plannedMeta.steps.filter((s) => s.state === 'done').length, 3);
  assert.equal(plannedMeta.steps.find((s) => s.key === 'planned')?.state, 'current');

  const cancelledMeta = getProductionStageMeta('cancelled');
  assert.equal(cancelledMeta.progressPercent, 0);
  assert.ok(cancelledMeta.steps.every((s) => s.state === 'cancelled'));

  const bom: ManufacturingBom = {
    bomId: 'bom_bread',
    organizationId: 'org_1',
    outputProductId: 'prod_bread',
    outputProductName: 'Butter Bread Loaf',
    outputSku: 'BRD-01',
    outputUnitCode: 'LOAF',
    workflowType: 'production_bom',
    version: 2,
    batchYieldQuantity: 10,
    overheadCostMinor: 2500,
    estimatedUnitCostMinor: 1250,
    status: 'active',
    createdBy: 'u1',
    components: [
      {
        productId: 'comp_flour',
        productName: 'Baking Flour',
        sku: 'FLR-01',
        unitCode: 'KG',
        conversionFactor: 1,
        quantityPerUnit: 4,
        unitCostMinor: 2500,
      },
    ],
  };

  const order: ProductionRun = {
    runId: 'run_1',
    runNumber: 'PRD-TEST-1',
    organizationId: 'org_1',
    branchId: 'br_1',
    bomId: 'bom_bread',
    outputProductId: 'prod_bread',
    outputProductName: 'Butter Bread Loaf',
    plannedQuantity: 20, // 2 batches
    quantityProduced: 0,
    wastageQuantity: 0,
    unitCode: 'LOAF',
    materialCostMinor: 20000,
    overheadCostMinor: 5000,
    totalCostMinor: 25000,
    batchNumber: 'LOT-2026-B1',
    expiryDate: '2026-12-30',
    notes: 'Morning bake shift',
    status: 'in_progress',
    performedBy: 'u1',
  };

  const singleDoc = buildProductionOrderPrintPayload({
    run: order,
    bom,
    organizationName: org.businessName,
    currencySymbol: org.currencySymbol,
    branchLabel: 'ACC — Accra Main',
  });
  assert.equal(singleDoc.kind, 'production_order');
  assert.equal(singleDoc.productionOrderData?.progressPercent, 85);
  assert.equal(singleDoc.productionOrderData?.batchesMultiplier, 2);
  assert.equal(singleDoc.tableData?.rows[0][3], '8 KG');

  const scheduleDoc = buildProductionSchedulePrintPayload({
    runs: [order],
    boms: [bom],
    organizationName: org.businessName,
    currencySymbol: org.currencySymbol,
    branchLabel: 'ACC — Accra Main',
  });
  assert.equal(scheduleDoc.kind, 'report');
  assert.equal(scheduleDoc.tableData?.rows.length, 1);
  assert.equal(scheduleDoc.tableData?.rows[0][2], 'In Progress');
  assert.equal(scheduleDoc.tableData?.rows[0][3], '5/6 (85%)');

  console.log('ALL WORKFLOW & FEATURE TESTS PASSED');
  process.exit(0);
}

runWorkflowAndFeatureTests();
