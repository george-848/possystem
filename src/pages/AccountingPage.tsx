import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Landmark,
  Plus,
  RefreshCw,
  Scale,
  Trash2,
  X,
} from 'lucide-react';
import { KpiCard, PageHeader } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import {
  computeFinancialStatements,
  validateJournalEntryLines,
} from '../lib/accountingEngine';
import { buildPendingJournalSpecs } from '../lib/accountingSync';
import { downloadCsvFile } from '../lib/csv';
import { formatMoney, getDateKey, toMinorUnits } from '../lib/money';
import { downloadStructuredPdf } from '../lib/printPdf';
import {
  createAccountingAccount,
  createBankReconciliation,
  postJournalEntry,
  seedDefaultGhanaCoa,
  syncPendingAccountingJournals,
} from '../services/enterpriseService';
import type { AccountType, JournalEntryLine } from '../types/pos';

type AccountingTab =
  | 'coa'
  | 'journals'
  | 'trial_balance'
  | 'pnl'
  | 'balance_sheet'
  | 'reconciliation';

interface DraftJournalLine {
  accountId: string;
  debitStr: string;
  creditStr: string;
  memo: string;
}

export default function AccountingPage() {
  const { organization, activeBranchId, systemSettings, hasPermission } = useAuth();
  const {
    accountingAccounts,
    journalEntries,
    bankReconciliations,
    sales,
    expenses,
    purchases,
    payrollRuns,
  } = useData();
  const { notify } = useToast();

  const sym = organization?.currencySymbol || 'GH₵';
  const currencyCode = organization?.currency || 'GHS';
  const canManage = hasPermission('accounting.manage');

  const [tab, setTab] = useState<AccountingTab>('coa');
  const [seedingCoa, setSeedingCoa] = useState(false);
  const [syncingJournals, setSyncingJournals] = useState(false);
  const autoSyncedOnMountRef = useRef(false);

  // Create Account Modal
  const [showAccModal, setShowAccModal] = useState(false);
  const [accCode, setAccCode] = useState('');
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('asset');
  const [accSubType, setAccSubType] = useState('');
  const [accDesc, setAccDesc] = useState('');
  const [accOpeningStr, setAccOpeningStr] = useState('0.00');
  const [savingAcc, setSavingAcc] = useState(false);

  // Post Journal Entry Modal
  const [showJournalModal, setShowJournalModal] = useState(false);
  const [jrnDate, setJrnDate] = useState(getDateKey());
  const [jrnDesc, setJrnDesc] = useState('');
  const [jrnLines, setJrnLines] = useState<DraftJournalLine[]>([]);
  const [savingJournal, setSavingJournal] = useState(false);

  // Bank Reconciliation Modal
  const [showRecModal, setShowRecModal] = useState(false);
  const [recAccountId, setRecAccountId] = useState('');
  const [recDate, setRecDate] = useState(getDateKey());
  const [recStatementStr, setRecStatementStr] = useState('0.00');
  const [recNotes, setRecNotes] = useState('');
  const [savingRec, setSavingRec] = useState(false);

  const sortedAccounts = useMemo(
    () => [...accountingAccounts].sort((a, b) => a.code.localeCompare(b.code)),
    [accountingAccounts]
  );

  const statements = useMemo(
    () => computeFinancialStatements(sortedAccounts, journalEntries),
    [sortedAccounts, journalEntries]
  );

  const cashAndBankAccounts = useMemo(
    () => sortedAccounts.filter((a) => a.type === 'asset' && a.code.startsWith('10')),
    [sortedAccounts]
  );

  const recBookBalanceMinor = useMemo(() => {
    const target = statements.trialBalance.rows.find((r) => r.accountId === recAccountId);
    return target?.netBalanceMinor ?? 0;
  }, [statements.trialBalance.rows, recAccountId]);

  const draftJournalCheck = useMemo(() => {
    const mapped: JournalEntryLine[] = jrnLines
      .map((l) => {
        const acc = sortedAccounts.find((a) => a.accountId === l.accountId);
        return {
          accountId: l.accountId,
          accountCode: acc?.code || '',
          accountName: acc?.name || '',
          debitMinor: toMinorUnits(l.debitStr || '0'),
          creditMinor: toMinorUnits(l.creditStr || '0'),
          memo: l.memo.trim() || undefined,
        };
      })
      .filter((l) => l.accountId);
    return { lines: mapped, ...validateJournalEntryLines(mapped) };
  }, [jrnLines, sortedAccounts]);

  const pendingSync = useMemo(() => {
    if (!organization) return { missingAccountCodes: [] as string[], specs: [] };
    return buildPendingJournalSpecs({
      organizationId: organization.organizationId,
      accounts: sortedAccounts,
      existingEntries: journalEntries,
      sales,
      expenses,
      purchases,
      payrollRuns,
    });
  }, [organization, sortedAccounts, journalEntries, sales, expenses, purchases, payrollRuns]);

  const handleSyncOperations = async (silent = false) => {
    if (!organization || syncingJournals) return;
    setSyncingJournals(true);
    try {
      const { postedCount } = await syncPendingAccountingJournals({
        organizationId: organization.organizationId,
        accounts: sortedAccounts,
        existingEntries: journalEntries,
        sales,
        expenses,
        purchases,
        payrollRuns,
      });
      if (postedCount > 0) {
        notify(
          'success',
          'General Ledger Synced',
          `Auto-posted ${postedCount} balanced journal ${postedCount === 1 ? 'entry' : 'entries'} from operations.`
        );
      } else if (!silent) {
        notify('info', 'Ledger Up To Date', 'All completed sales, expenses, purchases, and payroll runs are already posted.');
      }
    } catch (err) {
      if (!silent) {
        notify('error', 'Auto-Sync Failed', err instanceof Error ? err.message : 'Unable to sync journals.');
      }
    } finally {
      setSyncingJournals(false);
    }
  };

  useEffect(() => {
    if (
      autoSyncedOnMountRef.current ||
      !systemSettings?.autoPostAccounting ||
      !canManage ||
      pendingSync.missingAccountCodes.length > 0 ||
      pendingSync.specs.length === 0
    ) {
      return;
    }
    autoSyncedOnMountRef.current = true;
    void handleSyncOperations(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [systemSettings?.autoPostAccounting, canManage, pendingSync.specs.length, pendingSync.missingAccountCodes.length]);

  const handleSeedCoa = async () => {
    if (!organization) return;
    setSeedingCoa(true);
    try {
      const count = await seedDefaultGhanaCoa(organization.organizationId);
      notify('success', 'Ghana Retail COA Ready', `Initialized ${count} standard chart accounts.`);
    } catch (err) {
      notify('error', 'COA Seed Failed', err instanceof Error ? err.message : 'Unable to seed COA.');
    } finally {
      setSeedingCoa(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !accCode.trim() || !accName.trim()) return;
    setSavingAcc(true);
    try {
      await createAccountingAccount({
        organizationId: organization.organizationId,
        code: accCode.trim(),
        name: accName.trim(),
        type: accType,
        subType: accSubType.trim() || undefined,
        description: accDesc.trim() || undefined,
        openingBalanceMinor: toMinorUnits(accOpeningStr || '0'),
      });
      notify('success', 'Account Created', `${accCode.trim()} · ${accName.trim()} added.`);
      setShowAccModal(false);
      setAccCode('');
      setAccName('');
      setAccSubType('');
      setAccDesc('');
      setAccOpeningStr('0.00');
    } catch (err) {
      notify('error', 'Account Creation Failed', err instanceof Error ? err.message : 'Failed');
    } finally {
      setSavingAcc(false);
    }
  };

  const openJournalModal = () => {
    const first = sortedAccounts[0]?.accountId || '';
    const second = sortedAccounts[1]?.accountId || first;
    setJrnDate(getDateKey());
    setJrnDesc('');
    setJrnLines([
      { accountId: first, debitStr: '0.00', creditStr: '0.00', memo: '' },
      { accountId: second, debitStr: '0.00', creditStr: '0.00', memo: '' },
    ]);
    setShowJournalModal(true);
  };

  const handlePostJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !jrnDesc.trim()) return;
    if (!draftJournalCheck.valid) {
      notify('error', 'Unbalanced Journal Entry', draftJournalCheck.error || 'Debit must equal Credit.');
      return;
    }
    setSavingJournal(true);
    try {
      await postJournalEntry({
        organizationId: organization.organizationId,
        branchId: activeBranchId || undefined,
        entryDate: jrnDate,
        description: jrnDesc.trim(),
        sourceModule: 'manual',
        lines: draftJournalCheck.lines,
      });
      notify('success', 'Journal Entry Posted', 'Ledger balances updated.');
      setShowJournalModal(false);
    } catch (err) {
      notify('error', 'Journal Failed', err instanceof Error ? err.message : 'Unable to post journal.');
    } finally {
      setSavingJournal(false);
    }
  };

  const openRecModal = () => {
    const defaultAcc = cashAndBankAccounts[0]?.accountId || sortedAccounts[0]?.accountId || '';
    setRecAccountId(defaultAcc);
    setRecDate(getDateKey());
    setRecStatementStr('0.00');
    setRecNotes('');
    setShowRecModal(true);
  };

  const handleCreateReconciliation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !recAccountId) return;
    const acc = sortedAccounts.find((a) => a.accountId === recAccountId);
    if (!acc) return;
    setSavingRec(true);
    try {
      await createBankReconciliation({
        organizationId: organization.organizationId,
        accountId: acc.accountId,
        accountName: `${acc.code} · ${acc.name}`,
        statementDate: recDate,
        statementEndingBalanceMinor: toMinorUnits(recStatementStr || '0'),
        bookBalanceMinor: recBookBalanceMinor,
        notes: recNotes.trim() || undefined,
      });
      notify('success', 'Reconciliation Logged', `Recorded statement check for ${acc.name}.`);
      setShowRecModal(false);
    } catch (err) {
      notify('error', 'Reconciliation Failed', err instanceof Error ? err.message : 'Failed');
    } finally {
      setSavingRec(false);
    }
  };

  const exportStatementCsv = () => {
    if (tab === 'trial_balance') {
      downloadCsvFile(
        `trial_balance_${getDateKey()}`,
        ['Code', 'Account', 'Type', `Debit (${currencyCode})`, `Credit (${currencyCode})`, `Net Balance (${currencyCode})`],
        statements.trialBalance.rows.map((r) => [
          r.code,
          r.name,
          r.type,
          (r.debitTotalMinor / 100).toFixed(2),
          (r.creditTotalMinor / 100).toFixed(2),
          (r.netBalanceMinor / 100).toFixed(2),
        ])
      );
      return;
    }
    if (tab === 'pnl') {
      downloadCsvFile(
        `income_statement_${getDateKey()}`,
        ['Code', 'Account', 'Category', `Amount (${currencyCode})`],
        [
          ...statements.pnl.revenueRows.map((r) => [r.code, r.name, 'Revenue', (r.netBalanceMinor / 100).toFixed(2)]),
          ...statements.pnl.expenseRows.map((r) => [r.code, r.name, 'Expense', (-r.netBalanceMinor / 100).toFixed(2)]),
          ['', 'Net Income / (Loss)', 'Summary', (statements.pnl.netIncomeMinor / 100).toFixed(2)],
        ]
      );
      return;
    }
    downloadCsvFile(
      `balance_sheet_${getDateKey()}`,
      ['Code', 'Account', 'Section', `Balance (${currencyCode})`],
      [
        ...statements.balanceSheet.assetRows.map((r) => [r.code, r.name, 'Assets', (r.netBalanceMinor / 100).toFixed(2)]),
        ...statements.balanceSheet.liabilityRows.map((r) => [r.code, r.name, 'Liabilities', (r.netBalanceMinor / 100).toFixed(2)]),
        ...statements.balanceSheet.equityRows.map((r) => [r.code, r.name, 'Equity', (r.netBalanceMinor / 100).toFixed(2)]),
        ['', 'Current Year Earnings', 'Equity', (statements.balanceSheet.currentYearEarningsMinor / 100).toFixed(2)],
      ]
    );
  };

  const exportStatementPdf = () => {
    if (tab === 'pnl') {
      downloadStructuredPdf({
        title: 'Profit & Loss Statement (General Ledger)',
        organizationName: organization?.businessName || 'Organization',
        subtitle: `As of ${getDateKey()}`,
        filename: `gl_pnl_${getDateKey()}`,
        summaryItems: [
          { label: 'Total Revenue', value: formatMoney(statements.pnl.totalRevenueMinor, sym) },
          { label: 'Total Expenses', value: formatMoney(statements.pnl.totalExpensesMinor, sym) },
          { label: 'Net Income', value: formatMoney(statements.pnl.netIncomeMinor, sym) },
          { label: 'Ending Cash', value: formatMoney(statements.cashFlow.endingCashMinor, sym) },
        ],
        headers: ['Code', 'Account Name', 'Type', `Amount (${currencyCode})`],
        rows: [
          ...statements.pnl.revenueRows.map((r) => [r.code, r.name, 'Revenue', (r.netBalanceMinor / 100).toFixed(2)]),
          ...statements.pnl.expenseRows.map((r) => [r.code, r.name, 'Expense', (-r.netBalanceMinor / 100).toFixed(2)]),
        ],
      });
      return;
    }
    downloadStructuredPdf({
      title: tab === 'balance_sheet' ? 'Balance Sheet' : 'Trial Balance',
      organizationName: organization?.businessName || 'Organization',
      subtitle: `As of ${getDateKey()}`,
      filename: `${tab}_${getDateKey()}`,
      summaryItems: [
        { label: 'Total Assets', value: formatMoney(statements.balanceSheet.totalAssetsMinor, sym) },
        { label: 'Total Liabilities', value: formatMoney(statements.balanceSheet.totalLiabilitiesMinor, sym) },
        { label: 'Total Equity', value: formatMoney(statements.balanceSheet.totalEquityBeforeEarningsMinor + statements.balanceSheet.currentYearEarningsMinor, sym) },
        { label: 'TB Status', value: statements.trialBalance.isBalanced ? 'Balanced' : 'Unbalanced' },
      ],
      headers: ['Code', 'Account', 'Type', `Debit (${currencyCode})`, `Credit (${currencyCode})`, `Net (${currencyCode})`],
      rows: statements.trialBalance.rows.map((r) => [
        r.code,
        r.name,
        r.type.toUpperCase(),
        (r.debitTotalMinor / 100).toFixed(2),
        (r.creditTotalMinor / 100).toFixed(2),
        (r.netBalanceMinor / 100).toFixed(2),
      ]),
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Double-Entry Accounting & General Ledger"
        subtitle="Chart of accounts, balanced journal entries, Trial Balance, P&L, Balance Sheet, Cash Flow, and Bank/MoMo reconciliation."
        breadcrumb="Finance / Accounting"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportStatementCsv}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 text-xs font-semibold text-[#172033] dark:text-slate-100 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={exportStatementPdf}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 text-xs font-semibold text-[#172033] dark:text-slate-100 transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" />
              Export PDF
            </button>
            {canManage && sortedAccounts.length === 0 && (
              <button
                type="button"
                disabled={seedingCoa}
                onClick={() => void handleSeedCoa()}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
              >
                <BookOpen className="w-3.5 h-3.5" />
                {seedingCoa ? 'Seeding COA...' : 'Seed Ghana Retail COA'}
              </button>
            )}
            {canManage && pendingSync.specs.length > 0 && (
              <button
                type="button"
                disabled={syncingJournals}
                onClick={() => void handleSyncOperations(false)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingJournals ? 'animate-spin' : ''}`} />
                {syncingJournals
                  ? 'Syncing Ledger...'
                  : `Sync ${pendingSync.specs.length} Pending Journal${pendingSync.specs.length === 1 ? '' : 's'}`}
              </button>
            )}
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => setShowAccModal(true)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 text-xs font-semibold text-[#172033] dark:text-slate-100 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                  Add Account
                </button>
                <button
                  type="button"
                  disabled={sortedAccounts.length < 2}
                  onClick={openJournalModal}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Post Journal Entry
                </button>
              </>
            )}
          </div>
        }
      />

      {canManage && pendingSync.missingAccountCodes.length > 0 && sortedAccounts.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/70 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
          <span>
            Automated POS/Expense/Purchase/Payroll sync needs standard COA codes ({pendingSync.missingAccountCodes.join(', ')}).
          </span>
          <button
            type="button"
            disabled={seedingCoa}
            onClick={() => void handleSeedCoa()}
            className="px-3 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-amber-600 text-white font-semibold disabled:opacity-50"
          >
            {seedingCoa ? 'Seeding...' : 'Add Standard Accounts'}
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          title="Total Assets"
          value={formatMoney(statements.balanceSheet.totalAssetsMinor, sym)}
          subtitle={`Cash & Bank: ${formatMoney(statements.cashFlow.endingCashMinor, sym)}`}
          icon={<Landmark className="w-4 h-4" />}
          iconTone="blue"
        />
        <KpiCard
          title="Total Liabilities"
          value={formatMoney(statements.balanceSheet.totalLiabilitiesMinor, sym)}
          subtitle="Payables & statutory taxes"
          icon={<BookOpen className="w-4 h-4" />}
          iconTone="navy"
        />
        <KpiCard
          title="GL Net Income"
          value={formatMoney(statements.pnl.netIncomeMinor, sym)}
          subtitle={`Rev ${formatMoney(statements.pnl.totalRevenueMinor, sym)} · Exp ${formatMoney(statements.pnl.totalExpensesMinor, sym)}`}
          icon={<FileSpreadsheet className="w-4 h-4" />}
          iconTone={statements.pnl.netIncomeMinor >= 0 ? 'success' : 'danger'}
        />
        <KpiCard
          title="Trial Balance Integrity"
          value={statements.trialBalance.isBalanced ? 'Balanced' : 'Out of Balance'}
          subtitle={`${journalEntries.length} posted journal(s)`}
          icon={<Scale className="w-4 h-4" />}
          iconTone={statements.trialBalance.isBalanced ? 'teal' : 'danger'}
        />
      </div>

      {/* Sub-Tabs */}
      <div className="border-b border-[#E2E8F0] dark:border-slate-800 overflow-x-auto">
        <nav className="flex items-center gap-1 min-w-max">
          {(
            [
              ['coa', `Chart of Accounts (${sortedAccounts.length})`],
              ['journals', `Journal Entries (${journalEntries.length})`],
              ['trial_balance', 'Trial Balance'],
              ['pnl', 'P&L Statement'],
              ['balance_sheet', 'Balance Sheet & Cash Flow'],
              ['reconciliation', `Bank & MoMo Reconciliation (${bankReconciliations.length})`],
            ] as Array<[AccountingTab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === key
                  ? 'border-[#2563EB] text-[#2563EB] dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>

      {/* TAB: CHART OF ACCOUNTS */}
      {tab === 'coa' && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Code</th>
                  <th className="text-left px-4 py-3 font-semibold">Account Name</th>
                  <th className="text-left px-4 py-3 font-semibold">Type</th>
                  <th className="text-left px-4 py-3 font-semibold">Sub-Type</th>
                  <th className="text-right px-4 py-3 font-semibold">Current Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {sortedAccounts.map((acc) => {
                  const tbRow = statements.trialBalance.rows.find((r) => r.accountId === acc.accountId);
                  return (
                    <tr key={acc.accountId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#2563EB] dark:text-blue-400">
                        {acc.code}
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-[#172033] dark:text-slate-100">{acc.name}</p>
                        {acc.description && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">{acc.description}</p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 capitalize font-medium text-slate-700 dark:text-slate-300">
                        {acc.type}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">{acc.subType || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                        {formatMoney(tbRow?.netBalanceMinor ?? acc.openingBalanceMinor, sym)}
                      </td>
                    </tr>
                  );
                })}
                {sortedAccounts.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                      No accounts configured yet. Click &ldquo;Seed Ghana Retail COA&rdquo; to initialize standard accounts.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {sortedAccounts.map((acc) => {
              const tbRow = statements.trialBalance.rows.find((r) => r.accountId === acc.accountId);
              return (
                <div key={acc.accountId} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-[#172033] dark:text-white truncate">{acc.name}</p>
                    <p className="font-mono text-[11px] text-slate-500 capitalize">{acc.code} · {acc.type}</p>
                  </div>
                  <span className="font-mono font-bold text-[#172033] dark:text-white shrink-0">
                    {formatMoney(tbRow?.netBalanceMinor ?? acc.openingBalanceMinor, sym)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB: JOURNAL ENTRIES */}
      {tab === 'journals' && (
        <div className="space-y-3">
          {journalEntries.length === 0 ? (
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-8 text-center text-xs text-slate-600 dark:text-slate-400">
              No journal entries posted yet. Post manual entries or run payroll/asset depreciation to populate the General Ledger.
            </div>
          ) : (
            journalEntries.map((entry) => (
              <div
                key={entry.entryId}
                className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden"
              >
                <div className="px-4 py-2.5 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-[#2563EB] dark:text-blue-400">
                      {entry.entryNumber}
                    </span>
                    <span className="font-semibold text-[#172033] dark:text-slate-100">
                      {entry.description}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="capitalize">{entry.sourceModule.replace('_', ' ')}</span>
                    <span>{entry.entryDate}</span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatMoney(entry.totalDebitMinor, sym)}
                    </span>
                  </div>
                </div>
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                    {entry.lines.map((line, i) => (
                      <tr key={i} className="hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2 font-mono text-slate-600 dark:text-slate-400 w-24">
                          {line.accountCode}
                        </td>
                        <td className="px-4 py-2 text-[#172033] dark:text-slate-100 font-medium">
                          {line.accountName}
                          {line.memo && (
                            <span className="text-slate-500 dark:text-slate-400 ml-2 font-normal">({line.memo})</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 w-36">
                          {line.debitMinor > 0 ? formatMoney(line.debitMinor, sym) : '—'}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 w-36">
                          {line.creditMinor > 0 ? formatMoney(line.creditMinor, sym) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB: TRIAL BALANCE */}
      {tab === 'trial_balance' && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Code</th>
                  <th className="text-left px-4 py-3 font-semibold">Account</th>
                  <th className="text-left px-4 py-3 font-semibold">Type</th>
                  <th className="text-right px-4 py-3 font-semibold">Total Debits</th>
                  <th className="text-right px-4 py-3 font-semibold">Total Credits</th>
                  <th className="text-right px-4 py-3 font-semibold">Net Normal Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {statements.trialBalance.rows.map((row) => (
                  <tr key={row.accountId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="px-4 py-2 font-mono text-[#2563EB] dark:text-blue-400 font-semibold">{row.code}</td>
                    <td className="px-4 py-2 font-medium text-[#172033] dark:text-slate-100">{row.name}</td>
                    <td className="px-4 py-2 capitalize text-slate-600 dark:text-slate-400">{row.type}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {formatMoney(row.debitTotalMinor, sym)}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {formatMoney(row.creditTotalMinor, sym)}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(row.netBalanceMinor, sym)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 border-t-2 border-[#E2E8F0] dark:border-slate-700 font-bold">
                <tr>
                  <td colSpan={3} className="px-4 py-2.5 text-[#172033] dark:text-white">
                    Trial Balance Totals
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#172033] dark:text-white">
                    {formatMoney(statements.trialBalance.totalDebitsMinor, sym)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#172033] dark:text-white">
                    {formatMoney(statements.trialBalance.totalCreditsMinor, sym)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-emerald-700 dark:text-emerald-400">
                    {statements.trialBalance.isBalanced ? 'Balanced ✓' : 'Mismatch'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* TAB: P&L STATEMENT */}
      {tab === 'pnl' && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Income Statement (Profit &amp; Loss)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Computed live from Chart of Accounts opening balances and posted journals.
            </p>
          </div>
          <div className="space-y-4 text-xs">
            <div>
              <p className="font-semibold text-emerald-700 dark:text-emerald-400 uppercase tracking-wide mb-1.5">
                Revenue
              </p>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden">
                {statements.pnl.revenueRows.map((r) => (
                  <div key={r.accountId} className="px-4 py-2 flex justify-between bg-white dark:bg-[#111C2E]">
                    <span className="text-slate-800 dark:text-slate-200">{r.code} · {r.name}</span>
                    <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(r.netBalanceMinor, sym)}
                    </span>
                  </div>
                ))}
                <div className="px-4 py-2.5 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex justify-between font-bold">
                  <span className="text-[#172033] dark:text-white">Total Revenue</span>
                  <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatMoney(statements.pnl.totalRevenueMinor, sym)}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <p className="font-semibold text-rose-700 dark:text-rose-400 uppercase tracking-wide mb-1.5">
                Direct Costs &amp; Operating Expenses
              </p>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden">
                {statements.pnl.expenseRows.map((r) => (
                  <div key={r.accountId} className="px-4 py-2 flex justify-between bg-white dark:bg-[#111C2E]">
                    <span className="text-slate-800 dark:text-slate-200">{r.code} · {r.name}</span>
                    <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(r.netBalanceMinor, sym)}
                    </span>
                  </div>
                ))}
                <div className="px-4 py-2.5 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex justify-between font-bold">
                  <span className="text-[#172033] dark:text-white">Total Expenses</span>
                  <span className="font-mono tabular-nums text-rose-700 dark:text-rose-400">
                    {formatMoney(statements.pnl.totalExpensesMinor, sym)}
                  </span>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#14243A] dark:bg-[#0B1320] border border-[#1E3A8A]/40 text-white flex items-center justify-between shadow-sm">
              <span className="text-sm font-bold">Net Income / (Loss)</span>
              <span className="text-lg font-bold font-mono tabular-nums text-emerald-400">
                {formatMoney(statements.pnl.netIncomeMinor, sym)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* TAB: BALANCE SHEET & CASH FLOW */}
      {tab === 'balance_sheet' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">Assets</h3>
            <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden">
              {statements.balanceSheet.assetRows.map((r) => (
                <div key={r.accountId} className="px-3.5 py-2 flex justify-between bg-white dark:bg-[#111C2E]">
                  <span className="text-slate-800 dark:text-slate-200">{r.code} · {r.name}</span>
                  <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                    {formatMoney(r.netBalanceMinor, sym)}
                  </span>
                </div>
              ))}
              <div className="px-3.5 py-2.5 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex justify-between font-bold">
                <span className="text-[#172033] dark:text-white">Total Assets</span>
                <span className="font-mono tabular-nums text-[#2563EB] dark:text-blue-400">
                  {formatMoney(statements.balanceSheet.totalAssetsMinor, sym)}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-5 space-y-4 text-xs">
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white mb-2">
                Liabilities &amp; Owner&apos;s Equity
              </h3>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden">
                {statements.balanceSheet.liabilityRows.map((r) => (
                  <div key={r.accountId} className="px-3.5 py-2 flex justify-between bg-white dark:bg-[#111C2E]">
                    <span className="text-slate-800 dark:text-slate-200">{r.code} · {r.name}</span>
                    <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(r.netBalanceMinor, sym)}
                    </span>
                  </div>
                ))}
                {statements.balanceSheet.equityRows.map((r) => (
                  <div key={r.accountId} className="px-3.5 py-2 flex justify-between bg-white dark:bg-[#111C2E]">
                    <span className="text-slate-800 dark:text-slate-200">{r.code} · {r.name}</span>
                    <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                      {formatMoney(r.netBalanceMinor, sym)}
                    </span>
                  </div>
                ))}
                <div className="px-3.5 py-2 flex justify-between text-emerald-700 dark:text-emerald-400 font-medium bg-white dark:bg-[#111C2E]">
                  <span>Current Year Retained Earnings</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(statements.balanceSheet.currentYearEarningsMinor, sym)}
                  </span>
                </div>
                <div className="px-3.5 py-2.5 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex justify-between font-bold">
                  <span className="text-[#172033] dark:text-white">Total Liabilities &amp; Equity</span>
                  <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatMoney(statements.balanceSheet.totalEquityAndLiabilitiesMinor, sym)}
                  </span>
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320] space-y-1.5">
              <p className="font-semibold text-[#172033] dark:text-white">Cash Flow Summary</p>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Operating Cash Flow (Net Income Proxy)</span>
                <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                  {formatMoney(statements.cashFlow.operatingCashMinor, sym)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Cash &amp; Mobile Money Ending Balance</span>
                <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                  {formatMoney(statements.cashFlow.endingCashMinor, sym)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: BANK & MOMO RECONCILIATION */}
      {tab === 'reconciliation' && (
        <div className="space-y-3">
          {canManage && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={sortedAccounts.length === 0}
                onClick={openRecModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Record Statement Reconciliation
              </button>
            </div>
          )}

          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Statement Date</th>
                    <th className="text-left px-4 py-3 font-semibold">Account</th>
                    <th className="text-right px-4 py-3 font-semibold">Statement Balance</th>
                    <th className="text-right px-4 py-3 font-semibold">Book Balance</th>
                    <th className="text-right px-4 py-3 font-semibold">Variance</th>
                    <th className="text-left px-4 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {bankReconciliations.map((rec) => (
                    <tr key={rec.reconciliationId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">{rec.statementDate}</td>
                      <td className="px-4 py-2.5 font-medium text-[#172033] dark:text-slate-100">{rec.accountName}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#172033] dark:text-slate-200">
                        {formatMoney(rec.statementEndingBalanceMinor, sym)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#172033] dark:text-slate-200">
                        {formatMoney(rec.bookBalanceMinor, sym)}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${
                          rec.differenceMinor === 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {formatMoney(rec.differenceMinor, sym)}
                      </td>
                      <td className="px-4 py-2.5 capitalize font-semibold">
                        <span
                          className={
                            rec.status === 'reconciled'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          {rec.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {bankReconciliations.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        No bank or Mobile Money reconciliations logged yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Create Account */}
      {showAccModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/72 backdrop-blur-xs p-4"
          onClick={() => !savingAcc && setShowAccModal(false)}
        >
          <form
            onSubmit={(e) => void handleCreateAccount(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs rounded-2xl max-w-md w-full p-6 space-y-3.5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">Add Ledger Account</h3>
              <button
                type="button"
                onClick={() => setShowAccModal(false)}
                className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Account Code *</label>
                <input
                  type="text"
                  required
                  value={accCode}
                  onChange={(e) => setAccCode(e.target.value)}
                  placeholder="1050"
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Account Type *</label>
                <select
                  value={accType}
                  onChange={(e) => setAccType(e.target.value as AccountType)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="asset">Asset</option>
                  <option value="liability">Liability</option>
                  <option value="equity">Equity</option>
                  <option value="revenue">Revenue</option>
                  <option value="expense">Expense</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Account Name *</label>
              <input
                type="text"
                required
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                placeholder="e.g., MTN MoMo Merchant Settlement"
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Sub-Type</label>
                <input
                  type="text"
                  value={accSubType}
                  onChange={(e) => setAccSubType(e.target.value)}
                  placeholder="Current Asset"
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Opening Balance ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  value={accOpeningStr}
                  onChange={(e) => setAccOpeningStr(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Description</label>
              <input
                type="text"
                value={accDesc}
                onChange={(e) => setAccDesc(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowAccModal(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAcc}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 shadow-xs transition-colors disabled:opacity-50"
              >
                {savingAcc ? 'Saving...' : 'Create Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Post Balanced Journal Entry */}
      {showJournalModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/72 backdrop-blur-xs p-4"
          onClick={() => !savingJournal && setShowJournalModal(false)}
        >
          <form
            onSubmit={(e) => void handlePostJournal(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs rounded-2xl max-w-3xl w-full p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Post Double-Entry Journal
              </h3>
              <button
                type="button"
                onClick={() => setShowJournalModal(false)}
                className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Entry Date *</label>
                <input
                  type="date"
                  required
                  value={jrnDate}
                  onChange={(e) => setJrnDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Journal Narration / Description *</label>
                <input
                  type="text"
                  required
                  value={jrnDesc}
                  onChange={(e) => setJrnDesc(e.target.value)}
                  placeholder="e.g., Monthly shop rent transfer from Ecobank"
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Journal Lines</span>
                <button
                  type="button"
                  onClick={() =>
                    setJrnLines((prev) => [
                      {
                        accountId: sortedAccounts[0]?.accountId || '',
                        debitStr: '0.00',
                        creditStr: '0.00',
                        memo: '',
                      },
                      ...prev,
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Line
                </button>
              </div>

              {jrnLines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    value={line.accountId}
                    onChange={(e) =>
                      setJrnLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, accountId: e.target.value } : row))
                      )
                    }
                    className="col-span-5 px-2.5 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {sortedAccounts.map((acc) => (
                      <option key={acc.accountId} value={acc.accountId}>
                        {acc.code} · {acc.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Debit"
                    value={line.debitStr}
                    onChange={(e) =>
                      setJrnLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, debitStr: e.target.value } : row))
                      )
                    }
                    className="col-span-2 px-2 py-1.5 text-right text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Credit"
                    value={line.creditStr}
                    onChange={(e) =>
                      setJrnLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, creditStr: e.target.value } : row))
                      )
                    }
                    className="col-span-2 px-2 py-1.5 text-right text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                  <input
                    type="text"
                    placeholder="Memo"
                    value={line.memo}
                    onChange={(e) =>
                      setJrnLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, memo: e.target.value } : row))
                      )
                    }
                    className="col-span-2 px-2 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    disabled={jrnLines.length <= 2}
                    onClick={() => setJrnLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="p-3 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-mono tabular-nums space-x-4 text-[#172033] dark:text-slate-200">
                <span>Debits: <strong>{formatMoney(draftJournalCheck.totalDebitMinor, sym)}</strong></span>
                <span>Credits: <strong>{formatMoney(draftJournalCheck.totalCreditMinor, sym)}</strong></span>
              </div>
              <span
                className={`font-semibold ${
                  draftJournalCheck.valid
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {draftJournalCheck.valid ? 'Balanced & Ready ✓' : draftJournalCheck.error}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowJournalModal(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingJournal || !draftJournalCheck.valid}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 shadow-xs transition-colors disabled:opacity-50"
              >
                {savingJournal ? 'Posting...' : 'Post Journal Entry'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Bank Reconciliation */}
      {showRecModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/72 backdrop-blur-xs p-4"
          onClick={() => !savingRec && setShowRecModal(false)}
        >
          <form
            onSubmit={(e) => void handleCreateReconciliation(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs rounded-2xl max-w-md w-full p-6 space-y-3.5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Bank / MoMo Statement Reconciliation
              </h3>
              <button
                type="button"
                onClick={() => setShowRecModal(false)}
                className="p-1.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Cash / Bank / MoMo Account *</label>
              <select
                value={recAccountId}
                onChange={(e) => setRecAccountId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                {sortedAccounts.map((acc) => (
                  <option key={acc.accountId} value={acc.accountId}>
                    {acc.code} · {acc.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Statement Date *</label>
                <input
                  type="date"
                  required
                  value={recDate}
                  onChange={(e) => setRecDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Statement Ending ({sym}) *</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={recStatementStr}
                  onChange={(e) => setRecStatementStr(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 text-xs flex justify-between font-mono tabular-nums text-[#172033] dark:text-slate-100">
              <span>Current Book Balance:</span>
              <strong>{formatMoney(recBookBalanceMinor, sym)}</strong>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Notes</label>
              <input
                type="text"
                value={recNotes}
                onChange={(e) => setRecNotes(e.target.value)}
                placeholder="Statement reference or MoMo merchant batch"
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowRecModal(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingRec}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 shadow-xs transition-colors disabled:opacity-50"
              >
                {savingRec ? 'Recording...' : 'Save Reconciliation'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
