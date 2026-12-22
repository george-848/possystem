import assert from 'node:assert/strict';
import {
  calculateMonthlyDepreciationMinor,
  computeFinancialStatements,
  DEFAULT_GHANA_COA,
  validateJournalEntryLines,
} from '../src/lib/accountingEngine.ts';
import {
  getBatchExpiryClassification,
  sortBatchesFEFO,
  summarizeExpiringBatches,
} from '../src/lib/batchExpiry.ts';
import {
  calculateEmployeePayrollBreakdown,
  calculateGhanaMonthlyPayeMinor,
  summarizePayrollLines,
} from '../src/lib/ghanaPayroll.ts';
import {
  closeOfflineBroadcastChannel,
  enqueueOfflineSale,
  getOfflineSalesQueue,
  loadOfflineCatalog,
  markOfflineSaleStatus,
  removeOfflineSale,
  saveOfflineCatalog,
  shouldQueueOfflineError,
  type QueuedOfflineSale,
} from '../src/lib/offlineQueue.ts';
import {
  buildQuoteWhatsAppMessage,
  buildReceiptWhatsAppMessage,
  buildWhatsAppUrl,
  sanitizeWhatsAppPhone,
} from '../src/lib/whatsapp.ts';
import { buildPendingJournalSpecs } from '../src/lib/accountingSync.ts';
import { detectOperationalAnomalies } from '../src/lib/anomalyDetector.ts';
import {
  allocateLandedCostMinor,
  computeReorderForecast,
  convertPacksToUnits,
  formatPackStock,
} from '../src/lib/inventoryForecast.ts';
import { buildOwnerDailyDigest, formatOwnerDigestWhatsAppText } from '../src/lib/ownerDigest.ts';
import { hashSupervisorPin, verifySupervisorPin } from '../src/lib/pinHash.ts';
import type {
  AccountingAccount,
  Branch,
  BranchInventory,
  CashSession,
  CrmQuote,
  Expense,
  FixedAsset,
  JournalEntry,
  PayrollRun,
  Product,
  Purchase,
  Refund,
  Sale,
  SaleItem,
  StockBatch,
  StockMovement,
} from '../src/types/pos.ts';

async function runTests() {
  // 1. Ghana SSNIT & GRA PAYE Statutory Payroll Calculations
  assert.equal(calculateGhanaMonthlyPayeMinor(0), 0);
  assert.equal(calculateGhanaMonthlyPayeMinor(49_000), 0); // First GHS 490 tax-free
  // GHS 600 taxable = 490*0 + 110*5% = GHS 5.50 = 550 minor
  assert.equal(calculateGhanaMonthlyPayeMinor(60_000), 550);
  // GHS 730 taxable = 550 + 130*10% = 550 + 1300 = 1850 minor
  assert.equal(calculateGhanaMonthlyPayeMinor(73_000), 1850);

  const empBreakdown = calculateEmployeePayrollBreakdown({
    basicSalaryMinor: 200_000, // GHS 2,000.00
    allowancesMinor: 50_000, // GHS 500.00
  });
  assert.equal(empBreakdown.grossPayMinor, 250_000);
  assert.equal(empBreakdown.ssnitEmployeeMinor, 11_000); // 5.5% of 200,000
  assert.equal(empBreakdown.ssnitEmployerMinor, 26_000); // 13% of 200,000
  assert.equal(empBreakdown.taxableIncomeMinor, 239_000);
  assert.ok(empBreakdown.payeTaxMinor > 0);
  assert.equal(
    empBreakdown.netPayMinor,
    empBreakdown.grossPayMinor - empBreakdown.ssnitEmployeeMinor - empBreakdown.payeTaxMinor
  );

  const runSummary = summarizePayrollLines([
    {
      employeeId: 'emp_1',
      employeeName: 'Kwame Boateng',
      staffCode: 'EMP001',
      department: 'Sales',
      ...empBreakdown,
    },
  ]);
  assert.equal(runSummary.employeeCount, 1);
  assert.equal(runSummary.totalNetPayMinor, empBreakdown.netPayMinor);

  // 2. Double-Entry Accounting Validation & Financial Statements
  assert.ok(DEFAULT_GHANA_COA.length >= 12);
  const unbalanced = validateJournalEntryLines([
    { accountId: 'a1', accountCode: '1010', accountName: 'Cash', debitMinor: 10_000, creditMinor: 0 },
    { accountId: 'a2', accountCode: '4000', accountName: 'Sales', debitMinor: 0, creditMinor: 9_000 },
  ]);
  assert.equal(unbalanced.valid, false);

  const balanced = validateJournalEntryLines([
    { accountId: 'a1', accountCode: '1010', accountName: 'Cash', debitMinor: 15_000, creditMinor: 0 },
    { accountId: 'a2', accountCode: '4000', accountName: 'Sales', debitMinor: 0, creditMinor: 15_000 },
  ]);
  assert.equal(balanced.valid, true);
  assert.equal(balanced.totalDebitMinor, 15_000);

  const accounts: AccountingAccount[] = [
    {
      accountId: 'acc_cash',
      organizationId: 'org_1',
      code: '1010',
      name: 'Cash on Hand',
      type: 'asset',
      isActive: true,
      openingBalanceMinor: 50_000,
    },
    {
      accountId: 'acc_eq',
      organizationId: 'org_1',
      code: '3000',
      name: 'Owner Capital',
      type: 'equity',
      isActive: true,
      openingBalanceMinor: 50_000,
    },
    {
      accountId: 'acc_rev',
      organizationId: 'org_1',
      code: '4000',
      name: 'Sales Revenue',
      type: 'revenue',
      isActive: true,
      openingBalanceMinor: 0,
    },
    {
      accountId: 'acc_exp',
      organizationId: 'org_1',
      code: '6200',
      name: 'Operating Expense',
      type: 'expense',
      isActive: true,
      openingBalanceMinor: 0,
    },
  ];
  const entries: JournalEntry[] = [
    {
      entryId: 'jrn_1',
      organizationId: 'org_1',
      entryNumber: 'JRN-1',
      entryDate: '2026-11-29',
      description: 'Cash sale',
      sourceModule: 'manual',
      lines: [
        { accountId: 'acc_cash', accountCode: '1010', accountName: 'Cash', debitMinor: 25_000, creditMinor: 0 },
        { accountId: 'acc_rev', accountCode: '4000', accountName: 'Sales Revenue', debitMinor: 0, creditMinor: 25_000 },
      ],
      totalDebitMinor: 25_000,
      totalCreditMinor: 25_000,
      status: 'posted',
      createdBy: 'uid_1',
    },
    {
      entryId: 'jrn_2',
      organizationId: 'org_1',
      entryNumber: 'JRN-2',
      entryDate: '2026-11-29',
      description: 'Shop utility bill',
      sourceModule: 'manual',
      lines: [
        { accountId: 'acc_exp', accountCode: '6200', accountName: 'Operating Expense', debitMinor: 5_000, creditMinor: 0 },
        { accountId: 'acc_cash', accountCode: '1010', accountName: 'Cash', debitMinor: 0, creditMinor: 5_000 },
      ],
      totalDebitMinor: 5_000,
      totalCreditMinor: 5_000,
      status: 'posted',
      createdBy: 'uid_1',
    },
  ];

  const statements = computeFinancialStatements(accounts, entries);
  assert.equal(statements.trialBalance.isBalanced, true);
  assert.equal(statements.pnl.totalRevenueMinor, 25_000);
  assert.equal(statements.pnl.totalExpensesMinor, 5_000);
  assert.equal(statements.pnl.netIncomeMinor, 20_000);
  assert.equal(statements.balanceSheet.totalAssetsMinor, 70_000);
  assert.equal(statements.balanceSheet.totalEquityAndLiabilitiesMinor, 70_000);

  // 3. Fixed Asset Straight-Line & Declining-Balance Depreciation
  const slAsset: FixedAsset = {
    assetId: 'ast_1',
    organizationId: 'org_1',
    branchId: 'br_1',
    assetCode: 'POS-01',
    name: 'Receipt Terminal',
    category: 'Equipment',
    purchaseDate: '2026-01-01',
    costMinor: 120_000,
    salvageValueMinor: 0,
    usefulLifeMonths: 24,
    depreciationMethod: 'straight_line',
    accumulatedDepreciationMinor: 0,
    status: 'active',
    createdBy: 'uid_1',
  };
  assert.equal(calculateMonthlyDepreciationMinor(slAsset), 5_000);

  const dbAsset: FixedAsset = {
    ...slAsset,
    depreciationMethod: 'declining_balance',
  };
  assert.equal(calculateMonthlyDepreciationMinor(dbAsset), 10_000);

  // 4. Batch Expiry Classification & FEFO Ordering
  const refDate = new Date('2026-11-29T00:00:00');
  assert.equal(getBatchExpiryClassification('2026-11-20', refDate).health, 'expired');
  assert.equal(getBatchExpiryClassification('2026-12-10', refDate).health, 'expiring_soon');
  assert.equal(getBatchExpiryClassification('2027-01-15', refDate).health, 'watch');
  assert.equal(getBatchExpiryClassification('2027-10-01', refDate).health, 'healthy');

  const batches: StockBatch[] = [
    {
      batchId: 'b2',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p1',
      productName: 'Milk',
      batchNumber: 'LOT-B',
      expiryDate: '2027-02-01',
      quantityInitial: 20,
      quantityRemaining: 20,
      costPriceMinor: 1000,
      status: 'active',
      createdBy: 'u1',
    },
    {
      batchId: 'b1',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p1',
      productName: 'Milk',
      batchNumber: 'LOT-A',
      expiryDate: '2026-12-05',
      quantityInitial: 10,
      quantityRemaining: 10,
      costPriceMinor: 1000,
      status: 'active',
      createdBy: 'u1',
    },
  ];
  const ordered = sortBatchesFEFO(batches);
  assert.equal(ordered[0].batchNumber, 'LOT-A');

  const expirySummary = summarizeExpiringBatches(batches, refDate);
  assert.equal(expirySummary.expiringSoonCount, 1);
  assert.equal(expirySummary.watchCount, 1);
  assert.equal(expirySummary.atRiskUnits, 10);

  // 5. WhatsApp Sanitization & Receipt/Quote Formatting
  assert.equal(sanitizeWhatsAppPhone('0244 123 456', '233'), '233244123456');
  assert.equal(sanitizeWhatsAppPhone('+233551234567', '233'), '233551234567');
  assert.equal(sanitizeWhatsAppPhone('123', '233'), '');
  assert.ok(buildWhatsAppUrl('233244123456', 'Hello').startsWith('https://wa.me/233244123456?text='));

  const mockSale = {
    saleId: 'sal_1',
    transactionNumber: 'TXN-001',
    idempotencyKey: 'idem_1',
    organizationId: 'org_1',
    branchId: 'br_1',
    cashierId: 'u1',
    customerName: 'Kojo',
    itemCount: 1,
    subtotalMinor: 5000,
    discountMinor: 0,
    taxMinor: 0,
    totalMinor: 5000,
    cogsMinor: 3000,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    saleStatus: 'completed',
  } satisfies Sale;
  const mockItems: SaleItem[] = [
    {
      itemId: 'si_1',
      saleId: 'sal_1',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p1',
      productName: 'Sugar 1kg',
      quantity: 2,
      returnedQuantity: 0,
      unitPriceMinor: 2500,
      costPriceMinor: 1500,
      discountMinor: 0,
      taxMinor: 0,
      lineTotalMinor: 5000,
    },
  ];
  const msg = buildReceiptWhatsAppMessage({
    businessName: 'Accra Mart',
    currencySymbol: 'GH₵',
    sale: mockSale,
    items: mockItems,
  });
  assert.ok(msg.includes('TXN-001'));
  assert.ok(msg.includes('Sugar 1kg'));

  const mockQuote: CrmQuote = {
    quoteId: 'qte_1',
    quoteNumber: 'QTE-900',
    organizationId: 'org_1',
    branchId: 'br_1',
    customerName: 'Adwoa Enterprises',
    validUntil: '2026-12-31',
    items: [{ description: 'POS Scanner', quantity: 2, unitPriceMinor: 45_000, lineTotalMinor: 90_000 }],
    subtotalMinor: 90_000,
    discountMinor: 0,
    taxMinor: 0,
    totalMinor: 90_000,
    status: 'draft',
    createdBy: 'u1',
  };
  assert.ok(
    buildQuoteWhatsAppMessage({ businessName: 'Accra Mart', currencySymbol: 'GH₵', quote: mockQuote }).includes(
      'QTE-900'
    )
  );

  // 6. Offline POS Queue & Catalog Snapshot (with mocked window.localStorage)
  const store = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
    dispatchEvent: () => true,
    CustomEvent: class {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
  };

  try {
    const queuedSale: QueuedOfflineSale = {
      queueId: 'q_1',
      idempotencyKey: 'idem_off_1',
      organizationId: 'org_1',
      branchId: 'br_1',
      cashierId: 'u1',
      cashierName: 'Ama',
      taxIncludedInPrice: false,
      lines: [
        {
          productId: 'p1',
          productName: 'Water 500ml',
          sku: 'WAT-500',
          quantity: 3,
          unitPriceMinor: 500,
          costPriceMinor: 250,
          discountMinor: 0,
          taxRateBps: 0,
        },
      ],
      cartDiscountMinor: 0,
      payments: [{ method: 'cash', amountMinor: 1500 }],
      totalMinor: 1500,
      createdAtIso: '2026-11-29T10:00:00.000Z',
      syncStatus: 'pending',
    };

    enqueueOfflineSale(queuedSale);
    // Duplicate idempotencyKey must be ignored
    enqueueOfflineSale(queuedSale);
    assert.equal(getOfflineSalesQueue('org_1').length, 1);

    markOfflineSaleStatus('org_1', 'q_1', 'failed', 'Network timeout');
    assert.equal(getOfflineSalesQueue('org_1')[0].syncStatus, 'failed');

    removeOfflineSale('org_1', 'q_1');
    assert.equal(getOfflineSalesQueue('org_1').length, 0);

    saveOfflineCatalog({
      organizationId: 'org_1',
      branchId: 'br_1',
      cachedAtIso: '2026-11-29T10:05:00.000Z',
      products: [],
      categories: [],
      inventory: [],
    });
    const loadedSnap = loadOfflineCatalog('org_1', 'br_1');
    assert.equal(loadedSnap?.branchId, 'br_1');

    // Verify Connection failed. JSON error from Firestore triggers offline queueing
    assert.equal(
      shouldQueueOfflineError(
        new Error(
          JSON.stringify({
            error: 'Connection failed.',
            operationType: 'write',
            path: 'sales/sale_test_1',
          })
        )
      ),
      true
    );
    assert.equal(shouldQueueOfflineError(new Error('Connection timed out while reaching server.')), true);
    assert.equal(shouldQueueOfflineError({ code: 'unavailable', message: 'Backend down' }), true);
    assert.equal(shouldQueueOfflineError(new Error('Insufficient stock for Milk.')), false);
    assert.equal(shouldQueueOfflineError(new Error('Missing or insufficient permissions.')), false);
  } finally {
    closeOfflineBroadcastChannel();
    (globalThis as { window?: unknown }).window = prevWindow;
  }

  // 7. Supervisor PIN Hashing & Constant-Time Verification
  const pinHash = await hashSupervisorPin('org_1', '2580');
  assert.equal(pinHash.length, 64);
  assert.equal(await verifySupervisorPin('org_1', '2580', pinHash), true);
  assert.equal(await verifySupervisorPin('org_1', '9999', pinHash), false);
  assert.equal(await verifySupervisorPin('org_2', '2580', pinHash), false);

  // 8. Pack-to-Piece Conversion, Landed Cost Allocation & Reorder Forecasting
  assert.equal(convertPacksToUnits(3, 4, 12), 40);
  assert.equal(
    formatPackStock(28, { unit: 'bottles', packUnit: 'Crate', unitsPerPack: 12 }),
    '2 Crates + 4 bottles (28)'
  );
  const landedUnitCosts = allocateLandedCostMinor(
    [
      { lineTotalMinor: 10_000, quantity: 10 },
      { lineTotalMinor: 30_000, quantity: 10 },
    ],
    4_000
  );
  // 10k/40k gets 1k => 11k/10 = 1100; 30k/40k gets 3k => 33k/10 = 3300
  assert.deepEqual(landedUnitCosts, [1100, 3300]);

  const forecastProducts: Product[] = [
    {
      productId: 'p1',
      organizationId: 'org_1',
      name: 'Milo 400g',
      sku: 'MILO-400',
      unit: 'tins',
      packUnit: 'Carton',
      unitsPerPack: 12,
      costPriceMinor: 3500,
      sellingPriceMinor: 4500,
      taxCategory: 'standard',
      minimumStock: 10,
      status: 'active',
    },
  ];
  const forecastInv: BranchInventory[] = [
    {
      inventoryId: 'br_1_p1',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p1',
      quantityAvailable: 4,
      reorderLevel: 10,
      costPriceMinor: 3500,
      sellingPriceMinor: 4500,
    },
  ];
  const forecastMovements: StockMovement[] = [
    {
      movementId: 'mov_1',
      organizationId: 'org_1',
      branchId: 'br_1',
      productId: 'p1',
      movementType: 'sale',
      quantity: -30,
      previousQuantity: 34,
      newQuantity: 4,
      performedBy: 'u1',
      createdAt: new Date('2026-11-25T10:00:00Z'),
    },
  ];
  const forecast = computeReorderForecast({
    branchId: 'br_1',
    products: forecastProducts,
    branchInventory: forecastInv,
    stockMovements: forecastMovements,
    lookbackDays: 30,
    targetCoverDays: 30,
    now: new Date('2026-11-29T00:00:00Z'),
  });
  assert.equal(forecast.length, 1);
  assert.equal(forecast[0].urgency, 'critical');
  assert.equal(forecast[0].recommendedOrderQty, 26);
  assert.equal(forecast[0].recommendedPacks, 3);

  // 9. Automated Double-Entry Accounting Sync Engine
  const fullCoa: AccountingAccount[] = DEFAULT_GHANA_COA.map((tpl) => ({
    accountId: `org_1_coa_${tpl.code}`,
    organizationId: 'org_1',
    code: tpl.code,
    name: tpl.name,
    type: tpl.type,
    isActive: true,
    openingBalanceMinor: 0,
  }));
  const syncCreditSale: Sale = {
    ...mockSale,
    saleId: 'sal_sync_1',
    transactionNumber: 'TXN-SYNC-1',
    totalMinor: 11_500,
    taxMinor: 1_500,
    cogsMinor: 6_000,
    creditBalanceMinor: 4_000,
    paymentMethod: 'split',
    paymentStatus: 'partial',
    createdAt: new Date('2026-11-29T12:00:00Z'),
  };
  const syncExpense: Expense = {
    expenseId: 'exp_sync_1',
    organizationId: 'org_1',
    branchId: 'br_1',
    category: 'Utilities',
    description: 'ECG Prepaid Power',
    amountMinor: 15_000,
    expenseDate: '2026-11-29',
    paymentSource: 'cash_drawer',
    submittedBy: 'u1',
    approvalStatus: 'approved',
  };
  const syncPurchase: Purchase = {
    purchaseId: 'po_sync_1',
    purchaseNumber: 'PO-001',
    organizationId: 'org_1',
    branchId: 'br_1',
    supplierId: 'sup_1',
    supplierName: 'Kumasi Wholesale',
    subtotalMinor: 50_000,
    discountMinor: 0,
    taxMinor: 0,
    totalMinor: 50_000,
    paidMinor: 20_000,
    landedCostMinor: 5_000,
    status: 'received',
    createdBy: 'u1',
  };
  const syncPayroll: PayrollRun = {
    payrollRunId: 'payrun_1',
    organizationId: 'org_1',
    periodLabel: '2026-11',
    payDate: '2026-11-28',
    employeeCount: 1,
    totalGrossMinor: 250_000,
    totalSsnitEmployeeMinor: 11_000,
    totalSsnitEmployerMinor: 26_000,
    totalPayeMinor: 25_000,
    totalNetPayMinor: 214_000,
    lines: [],
    status: 'paid',
    createdBy: 'u1',
  };

  const syncPlan = buildPendingJournalSpecs({
    organizationId: 'org_1',
    accounts: fullCoa,
    existingEntries: entries,
    sales: [syncCreditSale],
    expenses: [syncExpense],
    purchases: [syncPurchase],
    payrollRuns: [syncPayroll],
  });
  assert.equal(syncPlan.missingAccountCodes.length, 0);
  assert.equal(syncPlan.specs.length, 4);
  for (const spec of syncPlan.specs) {
    assert.equal(validateJournalEntryLines(spec.lines).valid, true);
  }

  // 10. Anomaly Detection & Owner Daily Executive Digest
  const branches: Branch[] = [
    { branchId: 'br_1', organizationId: 'org_1', branchCode: 'BR-001', branchName: 'Osu Flagship', status: 'active' },
  ];
  const anomalousSale: Sale = {
    ...syncCreditSale,
    saleId: 'sal_anom_1',
    subtotalMinor: 20_000,
    discountMinor: 8_000,
    overrideApprovedBy: 'mgr_1',
  };
  const anomalousShift: CashSession = {
    sessionId: 'cs_1',
    organizationId: 'org_1',
    branchId: 'br_1',
    cashierId: 'u1',
    cashierName: 'Ama',
    openingBalanceMinor: 10_000,
    cashSalesMinor: 50_000,
    cashRefundsMinor: 0,
    cashDepositsMinor: 0,
    cashWithdrawalsMinor: 0,
    expectedClosingBalanceMinor: 60_000,
    actualClosingBalanceMinor: 53_000,
    differenceMinor: -7_000,
    status: 'closed',
  };
  const anomalies = detectOperationalAnomalies({
    sales: [anomalousSale],
    refunds: [] as Refund[],
    cashSessions: [anomalousShift],
    stockMovements: [],
    branches,
    currencySymbol: 'GH₵',
    maxCashierDiscountPct: 10,
    now: new Date('2026-11-29T18:00:00Z'),
  });
  assert.ok(anomalies.some((a) => a.category === 'discount'));
  assert.ok(anomalies.some((a) => a.category === 'cash_variance' && a.severity === 'high'));

  const digest = buildOwnerDailyDigest({
    dateKey: '2026-11-29',
    organizationName: 'Accra Mart',
    branchName: 'Osu Flagship',
    branchId: 'br_1',
    currencySymbol: 'GH₵',
    sales: [syncCreditSale],
    expenses: [syncExpense],
    refunds: [],
    branchInventory: forecastInv,
    products: forecastProducts,
    cashSessions: [anomalousShift],
    anomalies,
  });
  assert.equal(digest.grossSalesMinor, 11_500);
  assert.equal(digest.expensesMinor, 15_000);
  assert.equal(digest.lowStockCount, 1);
  assert.ok(formatOwnerDigestWhatsAppText(digest).includes('Accra Mart'));

  console.log('All SkymaxPOS ERP & Offline POS feature tests passed!');
}

void runTests();
