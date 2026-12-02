import { getDateKey, timestampToDate } from './money';
import type {
  AccountingAccount,
  Expense,
  JournalEntry,
  JournalEntryLine,
  JournalSourceModule,
  PayrollRun,
  Purchase,
  Sale,
} from '../types/pos';

export interface PendingJournalSpec {
  organizationId: string;
  branchId?: string;
  entryDate: string;
  description: string;
  sourceModule: JournalSourceModule;
  referenceId: string;
  lines: JournalEntryLine[];
}

export function buildPendingJournalSpecs(params: {
  organizationId: string;
  accounts: AccountingAccount[];
  existingEntries: JournalEntry[];
  sales: Sale[];
  expenses: Expense[];
  purchases: Purchase[];
  payrollRuns: PayrollRun[];
}): {
  missingAccountCodes: string[];
  specs: PendingJournalSpec[];
} {
  const accByCode = new Map<string, AccountingAccount>();
  for (const acc of params.accounts) {
    if (acc.isActive) {
      accByCode.set(acc.code.trim(), acc);
    }
  }

  const requiredCodes = ['1010', '1020', '1200', '1300', '2010', '2100', '2200', '4000', '5000', '6100', '6200'];
  const missingAccountCodes = requiredCodes.filter((c) => !accByCode.has(c));
  if (missingAccountCodes.length > 0) {
    return { missingAccountCodes, specs: [] };
  }

  const line = (
    code: string,
    debitMinor: number,
    creditMinor: number,
    memo?: string
  ): JournalEntryLine => {
    const acc = accByCode.get(code)!;
    return {
      accountId: acc.accountId,
      accountCode: acc.code,
      accountName: acc.name,
      debitMinor: Math.max(0, Math.round(debitMinor)),
      creditMinor: Math.max(0, Math.round(creditMinor)),
      ...(memo ? { memo } : {}),
    };
  };

  const postedRefs = new Set<string>();
  for (const jrn of params.existingEntries) {
    if (jrn.status === 'posted' && jrn.referenceId) {
      postedRefs.add(jrn.referenceId);
    }
  }

  const specs: PendingJournalSpec[] = [];

  // 1. Completed POS Sales (+ COGS & Credit AR)
  for (const sale of params.sales) {
    if (sale.saleStatus !== 'completed' || sale.totalMinor <= 0) continue;
    if (postedRefs.has(sale.saleId)) continue;

    const entryDate = getDateKey(timestampToDate(sale.createdAt));
    const loyaltyDiscount = Math.min(sale.totalMinor, Math.max(0, sale.loyaltyDiscountMinor || 0));
    const payableAfterLoyalty = Math.max(0, sale.totalMinor - loyaltyDiscount);
    const creditPortion = Math.min(payableAfterLoyalty, Math.max(0, sale.creditBalanceMinor || 0));
    const settledPortion = Math.max(0, payableAfterLoyalty - creditPortion);
    const cogs = Math.max(0, sale.cogsMinor || 0);
    const tax = Math.min(payableAfterLoyalty, Math.max(0, sale.taxMinor || 0));
    const netRevenue = Math.max(0, payableAfterLoyalty - tax);

    const lines: JournalEntryLine[] = [];
    if (settledPortion > 0) {
      const cashCode = sale.paymentMethod === 'cash' ? '1010' : '1020';
      lines.push(line(cashCode, settledPortion, 0, `POS receipt ${sale.transactionNumber}`));
    }
    if (creditPortion > 0) {
      lines.push(line('1200', creditPortion, 0, `Customer credit balance ${sale.transactionNumber}`));
    }
    if (netRevenue > 0) {
      lines.push(line('4000', 0, netRevenue, 'Sales revenue'));
    }
    if (tax > 0) {
      lines.push(line('2100', 0, tax, 'Output VAT / statutory levies'));
    }
    if (cogs > 0) {
      lines.push(line('5000', cogs, 0, 'Cost of goods sold'));
      lines.push(line('1300', 0, cogs, 'Inventory relieved'));
    }

    if (lines.length >= 2) {
      specs.push({
        organizationId: params.organizationId,
        branchId: sale.branchId,
        entryDate,
        description: `POS Sale ${sale.transactionNumber}${sale.customerName ? ` (${sale.customerName})` : ''}`,
        sourceModule: 'pos_sale',
        referenceId: sale.saleId,
        lines,
      });
    }
  }

  // 2. Approved Expenses
  for (const exp of params.expenses) {
    if (exp.approvalStatus !== 'approved' || exp.amountMinor <= 0) continue;
    if (postedRefs.has(exp.expenseId)) continue;

    const cashCode =
      exp.paymentSource === 'cash_drawer' || exp.paymentSource === 'petty_cash' ? '1010' : '1020';
    specs.push({
      organizationId: params.organizationId,
      branchId: exp.branchId,
      entryDate: exp.expenseDate || getDateKey(timestampToDate(exp.createdAt)),
      description: `Expense (${exp.category}): ${exp.description}`,
      sourceModule: 'expense',
      referenceId: exp.expenseId,
      lines: [
        line('6200', exp.amountMinor, 0, exp.category),
        line(cashCode, 0, exp.amountMinor, exp.paymentSource || 'cash_drawer'),
      ],
    });
  }

  // 3. Received Purchase Orders (+ Landed Cost & AP)
  for (const po of params.purchases) {
    if (po.status !== 'received' || po.totalMinor <= 0) continue;
    if (postedRefs.has(po.purchaseId)) continue;

    const landed = Math.max(0, po.landedCostMinor || 0);
    const totalInventoryValue = po.totalMinor + landed;
    const paidGoods = Math.min(po.totalMinor, Math.max(0, po.paidMinor || 0));
    const apRemaining = Math.max(0, po.totalMinor - paidGoods);
    const totalCashOut = paidGoods + landed;

    const lines: JournalEntryLine[] = [
      line('1300', totalInventoryValue, 0, `Inventory receipt ${po.purchaseNumber}`),
    ];
    if (totalCashOut > 0) {
      lines.push(line('1020', 0, totalCashOut, 'Supplier / freight disbursement'));
    }
    if (apRemaining > 0) {
      lines.push(line('2010', 0, apRemaining, `Payable to ${po.supplierName || 'Supplier'}`));
    }

    specs.push({
      organizationId: params.organizationId,
      branchId: po.branchId,
      entryDate: getDateKey(timestampToDate(po.updatedAt || po.createdAt)),
      description: `Purchase Receipt ${po.purchaseNumber} (${po.supplierName || 'Supplier'})`,
      sourceModule: 'purchase',
      referenceId: po.purchaseId,
      lines,
    });
  }

  // 4. Paid Payroll Runs
  for (const run of params.payrollRuns) {
    if (run.status !== 'paid' || run.totalGrossMinor <= 0) continue;
    if (postedRefs.has(run.payrollRunId)) continue;

    const totalPayrollExpense = run.totalGrossMinor + Math.max(0, run.totalSsnitEmployerMinor || 0);
    const netCashPaid = Math.min(totalPayrollExpense, Math.max(0, run.totalNetPayMinor || 0));
    const statutoryPayable = Math.max(0, totalPayrollExpense - netCashPaid);

    const lines: JournalEntryLine[] = [
      line('6100', totalPayrollExpense, 0, `Payroll ${run.periodLabel} gross + employer SSNIT`),
    ];
    if (netCashPaid > 0) {
      lines.push(line('1020', 0, netCashPaid, 'Net staff salaries paid'));
    }
    if (statutoryPayable > 0) {
      lines.push(line('2200', 0, statutoryPayable, 'PAYE & SSNIT Tier 1/2 statutory payable'));
    }

    specs.push({
      organizationId: params.organizationId,
      branchId: run.branchId,
      entryDate: run.payDate || getDateKey(timestampToDate(run.createdAt)),
      description: `Payroll Run ${run.periodLabel} (${run.employeeCount} staff)`,
      sourceModule: 'payroll',
      referenceId: run.payrollRunId,
      lines,
    });
  }

  return { missingAccountCodes: [], specs };
}
