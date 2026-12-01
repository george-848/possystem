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
import type {
  AccountingAccount,
  CrmQuote,
  FixedAsset,
  JournalEntry,
  Sale,
  SaleItem,
  StockBatch,
} from '../src/types/pos.ts';

function runTests() {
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
    (globalThis as { window?: unknown }).window = prevWindow;
  }

  console.log('All SellarPro ERP & Offline POS feature tests passed!');
}

runTests();
