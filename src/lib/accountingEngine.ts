import type {
  AccountingAccount,
  AccountType,
  FixedAsset,
  JournalEntry,
  JournalEntryLine,
} from '../types/pos';

export interface DefaultAccountTemplate {
  code: string;
  name: string;
  type: AccountType;
  subType: string;
  description: string;
}

export const DEFAULT_GHANA_COA: DefaultAccountTemplate[] = [
  { code: '1010', name: 'Cash on Hand (Register)', type: 'asset', subType: 'Current Asset', description: 'Physical cash registers across branches' },
  { code: '1020', name: 'Bank & Mobile Money Settlement', type: 'asset', subType: 'Current Asset', description: 'Primary commercial bank & MoMo merchant accounts' },
  { code: '1200', name: 'Accounts Receivable', type: 'asset', subType: 'Current Asset', description: 'Amounts owed by credit customers' },
  { code: '1300', name: 'Merchandise Inventory', type: 'asset', subType: 'Current Asset', description: 'Retail and wholesale stock valuation at cost' },
  { code: '1500', name: 'Property, Plant & Equipment', type: 'asset', subType: 'Fixed Asset', description: 'POS hardware, shelving, vehicles, and machinery' },
  { code: '1590', name: 'Accumulated Depreciation', type: 'asset', subType: 'Contra Asset', description: 'Cumulative depreciation on fixed assets' },
  { code: '2010', name: 'Accounts Payable', type: 'liability', subType: 'Current Liability', description: 'Supplier invoices pending settlement' },
  { code: '2100', name: 'VAT / NHIL / GETFund Output Tax Payable', type: 'liability', subType: 'Current Liability', description: 'Collected GRA statutory sales levies' },
  { code: '2200', name: 'PAYE & SSNIT Statutory Payable', type: 'liability', subType: 'Current Liability', description: 'Withheld GRA PAYE & SSNIT Tier 1/2 contributions' },
  { code: '3000', name: "Owner's Capital & Retained Earnings", type: 'equity', subType: 'Equity', description: 'Paid-in capital and cumulative business earnings' },
  { code: '4000', name: 'Retail & Wholesale Sales Revenue', type: 'revenue', subType: 'Operating Revenue', description: 'Net product sales revenue across channels' },
  { code: '5000', name: 'Cost of Goods Sold (COGS)', type: 'expense', subType: 'Direct Cost', description: 'Inventory cost recognized on completed sales' },
  { code: '6100', name: 'Salaries, Wages & SSNIT Employer Expense', type: 'expense', subType: 'Operating Expense', description: 'Gross payroll and 13% employer SSNIT' },
  { code: '6200', name: 'Branch Operating Expenses', type: 'expense', subType: 'Operating Expense', description: 'Rent, utilities, logistics, and branch overhead' },
  { code: '6300', name: 'Depreciation Expense', type: 'expense', subType: 'Operating Expense', description: 'Periodic fixed asset depreciation charges' },
];

export function validateJournalEntryLines(lines: JournalEntryLine[]): {
  valid: boolean;
  totalDebitMinor: number;
  totalCreditMinor: number;
  error?: string;
} {
  if (!lines || lines.length < 2) {
    return {
      valid: false,
      totalDebitMinor: 0,
      totalCreditMinor: 0,
      error: 'A double-entry journal requires at least two lines.',
    };
  }
  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  for (const line of lines) {
    const d = Math.max(0, Math.round(line.debitMinor || 0));
    const c = Math.max(0, Math.round(line.creditMinor || 0));
    if (d > 0 && c > 0) {
      return {
        valid: false,
        totalDebitMinor: 0,
        totalCreditMinor: 0,
        error: `Account ${line.accountCode} cannot have both debit and credit on one line.`,
      };
    }
    if (d === 0 && c === 0) {
      return {
        valid: false,
        totalDebitMinor: 0,
        totalCreditMinor: 0,
        error: `Account ${line.accountCode} must have a non-zero debit or credit amount.`,
      };
    }
    totalDebitMinor += d;
    totalCreditMinor += c;
  }

  if (totalDebitMinor === 0 || totalDebitMinor !== totalCreditMinor) {
    return {
      valid: false,
      totalDebitMinor,
      totalCreditMinor,
      error: `Debits (${totalDebitMinor}) must equal Credits (${totalCreditMinor}).`,
    };
  }

  return { valid: true, totalDebitMinor, totalCreditMinor };
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: AccountType;
  debitTotalMinor: number;
  creditTotalMinor: number;
  netBalanceMinor: number; // positive = normal balance side
  signedBalanceMinor: number; // Debit - Credit
}

export function computeTrialBalance(
  accounts: AccountingAccount[],
  entries: JournalEntry[]
): {
  rows: TrialBalanceRow[];
  totalDebitsMinor: number;
  totalCreditsMinor: number;
  isBalanced: boolean;
} {
  const sums = new Map<string, { debit: number; credit: number }>();

  for (const acc of accounts) {
    const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
    const opening = Math.round(acc.openingBalanceMinor || 0);
    sums.set(acc.accountId, {
      debit: isDebitNormal && opening > 0 ? opening : !isDebitNormal && opening < 0 ? Math.abs(opening) : 0,
      credit: !isDebitNormal && opening > 0 ? opening : isDebitNormal && opening < 0 ? Math.abs(opening) : 0,
    });
  }

  for (const entry of entries) {
    if (entry.status !== 'posted') continue;
    for (const line of entry.lines || []) {
      const prev = sums.get(line.accountId) || { debit: 0, credit: 0 };
      prev.debit += Math.round(line.debitMinor || 0);
      prev.credit += Math.round(line.creditMinor || 0);
      sums.set(line.accountId, prev);
    }
  }

  let totalDebitsMinor = 0;
  let totalCreditsMinor = 0;

  const rows: TrialBalanceRow[] = [...accounts]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((acc) => {
      const s = sums.get(acc.accountId) || { debit: 0, credit: 0 };
      totalDebitsMinor += s.debit;
      totalCreditsMinor += s.credit;
      const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
      const signedBalanceMinor = s.debit - s.credit;
      const netBalanceMinor = isDebitNormal
        ? signedBalanceMinor
        : s.credit - s.debit;
      return {
        accountId: acc.accountId,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        debitTotalMinor: s.debit,
        creditTotalMinor: s.credit,
        netBalanceMinor,
        signedBalanceMinor,
      };
    });

  return {
    rows,
    totalDebitsMinor,
    totalCreditsMinor,
    isBalanced: totalDebitsMinor === totalCreditsMinor,
  };
}

export function computeFinancialStatements(
  accounts: AccountingAccount[],
  entries: JournalEntry[]
) {
  const tb = computeTrialBalance(accounts, entries);

  const revenueRows = tb.rows.filter((r) => r.type === 'revenue');
  const expenseRows = tb.rows.filter((r) => r.type === 'expense');
  const assetRows = tb.rows.filter((r) => r.type === 'asset');
  const liabilityRows = tb.rows.filter((r) => r.type === 'liability');
  const equityRows = tb.rows.filter((r) => r.type === 'equity');

  const totalRevenueMinor = revenueRows.reduce((s, r) => s + r.netBalanceMinor, 0);
  const totalExpensesMinor = expenseRows.reduce((s, r) => s + r.netBalanceMinor, 0);
  const netIncomeMinor = totalRevenueMinor - totalExpensesMinor;

  const totalAssetsMinor = assetRows.reduce((s, r) => s + r.netBalanceMinor, 0);
  const totalLiabilitiesMinor = liabilityRows.reduce(
    (s, r) => s + r.netBalanceMinor,
    0
  );
  const totalEquityBeforeEarningsMinor = equityRows.reduce(
    (s, r) => s + r.netBalanceMinor,
    0
  );
  const totalEquityMinor = totalEquityBeforeEarningsMinor + netIncomeMinor;

  const cashAccountBalanceMinor = assetRows
    .filter((r) => r.code.startsWith('10'))
    .reduce((s, r) => s + r.netBalanceMinor, 0);

  return {
    trialBalance: tb,
    pnl: {
      revenueRows,
      expenseRows,
      totalRevenueMinor,
      totalExpensesMinor,
      netIncomeMinor,
    },
    balanceSheet: {
      assetRows,
      liabilityRows,
      equityRows,
      totalAssetsMinor,
      totalLiabilitiesMinor,
      totalEquityBeforeEarningsMinor,
      currentYearEarningsMinor: netIncomeMinor,
      totalEquityAndLiabilitiesMinor: totalLiabilitiesMinor + totalEquityMinor,
    },
    cashFlow: {
      operatingCashMinor: netIncomeMinor,
      endingCashMinor: cashAccountBalanceMinor,
    },
  };
}

export function calculateMonthlyDepreciationMinor(asset: FixedAsset): number {
  if (asset.status !== 'active') return 0;
  const depreciableBase = Math.max(0, asset.costMinor - asset.salvageValueMinor);
  const remainingDepreciable = Math.max(
    0,
    depreciableBase - asset.accumulatedDepreciationMinor
  );
  if (remainingDepreciable <= 0 || asset.usefulLifeMonths <= 0) return 0;

  let monthly = 0;
  if (asset.depreciationMethod === 'straight_line') {
    monthly = Math.round(depreciableBase / asset.usefulLifeMonths);
  } else {
    // Double-declining balance monthly
    const nbv = Math.max(0, asset.costMinor - asset.accumulatedDepreciationMinor);
    const annualRate = 2 / Math.max(1, asset.usefulLifeMonths / 12);
    monthly = Math.round((nbv * annualRate) / 12);
  }
  return Math.min(remainingDepreciable, Math.max(1, monthly));
}
