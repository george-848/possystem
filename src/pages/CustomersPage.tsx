import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  CreditCard,
  Download,
  Edit2,
  FileText,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Printer,
  ReceiptText,
  Search,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { computeArAgingReport } from '../lib/agingReports';
import { downloadCsvFile } from '../lib/csv';
import {
  formatDateTime,
  formatMoney,
  fromMinorUnits,
  timestampToDate,
  toMinorUnits,
} from '../lib/money';
import { downloadStructuredPdf } from '../lib/printPdf';
import { buildWhatsAppUrl, sanitizeWhatsAppPhone } from '../lib/whatsapp';
import {
  createCustomer,
  recordCustomerCreditPayment,
  updateCustomer,
} from '../services/operationsService';
import type { Customer, PriceTier, SinglePaymentMethod } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

type CustomerSegmentFilter =
  | 'all'
  | 'owes_credit'
  | 'overdue_30'
  | 'near_limit'
  | 'store_credit'
  | 'wholesale';

type CustomerSortOption = 'balance_desc' | 'name_asc' | 'spend_desc' | 'recent_desc';
type StatementRangePreset = 'last30' | 'last90' | 'thisYear' | 'allTime';

const STATEMENT_RANGE_LABELS: Record<StatementRangePreset, string> = {
  last30: 'Last 30 Days',
  last90: 'Last 90 Days',
  thisYear: 'This Year',
  allTime: 'All Time',
};

function resolveStatementStartDate(preset: StatementRangePreset): Date | null {
  const now = new Date();
  if (preset === 'allTime') return null;
  if (preset === 'thisYear') return new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
  const days = preset === 'last30' ? 30 : 90;
  return new Date(now.getTime() - days * 86_400_000);
}

function getCreditUtilizationPct(customer: Customer): number {
  const owed = Math.max(0, customer.creditBalanceMinor || 0);
  const limit = Math.max(0, customer.creditLimitMinor || 0);
  if (owed <= 0 || limit <= 0) return 0;
  return Math.round((owed / limit) * 100);
}

export default function CustomersPage() {
  const { userProfile, organization, authorizedBranches, activeBranchId, hasPermission, userRole, isSuperAdmin } =
    useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { customers, sales, cashSessions, customerCreditPayments } = useCoreData();
  const { hasFeature } = useEntitlements();
  const { notify } = useToast();

  const canCreate = hasPermission('customers.create');
  const canEdit = hasPermission('customers.edit');
  const canCollectPayment = hasPermission('sales.create');
  const wholesalePlanEnabled = hasFeature('wholesale_pricing');
  const loyaltyCreditPlanEnabled = hasFeature('loyalty_credit');
  const canAssignTier = canEdit && wholesalePlanEnabled;
  const canAssignCreditLimit = canEdit && loyaltyCreditPlanEnabled;
  const currency = organization?.currencySymbol || 'GH₵';

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [segmentFilter, setSegmentFilter] = useState<CustomerSegmentFilter>('all');
  const [sortBy, setSortBy] = useState<CustomerSortOption>('balance_desc');
  const [statementRange, setStatementRange] = useState<StatementRangePreset>('last90');
  const [copiedReminderId, setCopiedReminderId] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [priceTier, setPriceTier] = useState<PriceTier>('retail');
  const [creditLimitStr, setCreditLimitStr] = useState('0.00');

  // Collect credit payment modal
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [payAmountStr, setPayAmountStr] = useState('');
  const [payMethod, setPayMethod] = useState<SinglePaymentMethod>('cash');
  const [payReference, setPayReference] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payingCredit, setPayingCredit] = useState(false);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.customerId === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const activeCashSession = useMemo(
    () =>
      cashSessions.find(
        (c) =>
          c.branchId === activeBranchId &&
          c.cashierId === userProfile?.uid &&
          c.status === 'open'
      ) || null,
    [cashSessions, activeBranchId, userProfile?.uid]
  );

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of authorizedBranches) map.set(b.branchId, b.branchName);
    return map;
  }, [authorizedBranches]);

  const arAging = useMemo(
    () => computeArAgingReport({ customers, sales }),
    [customers, sales]
  );

  const arByCustomerId = useMemo(
    () => new Map(arAging.rows.map((r) => [r.customerId, r])),
    [arAging.rows]
  );

  // Map latest purchase timestamp per customer once for O(n) sorting
  const latestSaleMsByCustomerId = useMemo(() => {
    const map = new Map<string, number>();
    for (const sale of sales) {
      if (!sale.customerId || sale.saleStatus === 'cancelled') continue;
      const ms = timestampToDate(sale.createdAt).getTime();
      const prev = map.get(sale.customerId) || 0;
      if (ms > prev) map.set(sale.customerId, ms);
    }
    return map;
  }, [sales]);

  const segmentCounts = useMemo(() => {
    let owes = 0;
    let overdue30 = 0;
    let nearLimit = 0;
    let storeCredit = 0;
    let wholesale = 0;
    for (const c of customers) {
      const owed = c.creditBalanceMinor || 0;
      const oldest = arByCustomerId.get(c.customerId)?.buckets.oldestDays || 0;
      const limit = c.creditLimitMinor || 0;
      if (owed > 0) owes += 1;
      if (owed > 0 && oldest > 30) overdue30 += 1;
      if (owed > 0 && limit > 0 && owed >= limit * 0.8) nearLimit += 1;
      if ((c.storeCreditMinor || 0) > 0) storeCredit += 1;
      if (c.priceTier === 'wholesale') wholesale += 1;
    }
    return {
      all: customers.length,
      owes_credit: owes,
      overdue_30: overdue30,
      near_limit: nearLimit,
      store_credit: storeCredit,
      wholesale,
    };
  }, [customers, arByCustomerId]);

  const filteredCustomers = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const list = customers.filter((c) => {
      const owed = c.creditBalanceMinor || 0;
      const oldest = arByCustomerId.get(c.customerId)?.buckets.oldestDays || 0;
      const limit = c.creditLimitMinor || 0;

      if (segmentFilter === 'owes_credit' && owed <= 0) return false;
      if (segmentFilter === 'overdue_30' && !(owed > 0 && oldest > 30)) return false;
      if (segmentFilter === 'near_limit' && !(owed > 0 && limit > 0 && owed >= limit * 0.8)) {
        return false;
      }
      if (segmentFilter === 'store_credit' && (c.storeCreditMinor || 0) <= 0) return false;
      if (segmentFilter === 'wholesale' && c.priceTier !== 'wholesale') return false;

      if (!q) return true;
      const branchName = (branchMap.get(c.branchId) || '').toLowerCase();
      return (
        c.fullName.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        branchName.includes(q)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'name_asc') {
        return a.fullName.localeCompare(b.fullName);
      }
      if (sortBy === 'spend_desc') {
        return (b.totalPurchasesMinor || 0) - (a.totalPurchasesMinor || 0);
      }
      if (sortBy === 'recent_desc') {
        return (
          (latestSaleMsByCustomerId.get(b.customerId) || 0) -
          (latestSaleMsByCustomerId.get(a.customerId) || 0)
        );
      }
      // Default: balance_desc, then spend_desc, then name
      const balDiff = (b.creditBalanceMinor || 0) - (a.creditBalanceMinor || 0);
      if (balDiff !== 0) return balDiff;
      return (b.totalPurchasesMinor || 0) - (a.totalPurchasesMinor || 0) || a.fullName.localeCompare(b.fullName);
    });
    return sorted;
  }, [customers, deferredSearch, segmentFilter, sortBy, arByCustomerId, branchMap, latestSaleMsByCustomerId]);

  useEffect(() => {
    setPage(1);
  }, [deferredSearch, segmentFilter, sortBy]);

  useEffect(() => {
    if (!copiedReminderId) return;
    const t = window.setTimeout(() => setCopiedReminderId(null), 2200);
    return () => window.clearTimeout(t);
  }, [copiedReminderId]);

  const paginatedCustomers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredCustomers.slice(start, start + pageSize);
  }, [filteredCustomers, page]);

  const customerKpis = useMemo(() => {
    let creditOwedMinor = 0;
    let storeCreditMinor = 0;
    let lifetimeSpendMinor = 0;
    let wholesaleCount = 0;
    for (const c of customers) {
      creditOwedMinor += c.creditBalanceMinor || 0;
      storeCreditMinor += c.storeCreditMinor || 0;
      lifetimeSpendMinor += c.totalPurchasesMinor || 0;
      if (c.priceTier === 'wholesale') wholesaleCount += 1;
    }
    return {
      total: customers.length,
      wholesaleCount,
      creditOwedMinor,
      storeCreditMinor,
      lifetimeSpendMinor,
    };
  }, [customers]);

  const statementStartDate = useMemo(
    () => resolveStatementStartDate(statementRange),
    [statementRange]
  );

  const customerHistory = useMemo(() => {
    if (!selectedCustomer) return [];
    const startMs = statementStartDate ? statementStartDate.getTime() : 0;
    return sales
      .filter((s) => {
        if (s.customerId !== selectedCustomer.customerId) return false;
        if (startMs > 0 && timestampToDate(s.createdAt).getTime() < startMs) return false;
        return true;
      })
      .sort((a, b) => timestampToDate(b.createdAt).getTime() - timestampToDate(a.createdAt).getTime());
  }, [sales, selectedCustomer, statementStartDate]);

  const selectedCreditPayments = useMemo(() => {
    if (!selectedCustomer) return [];
    const startMs = statementStartDate ? statementStartDate.getTime() : 0;
    return customerCreditPayments
      .filter((p) => {
        if (p.customerId !== selectedCustomer.customerId) return false;
        if (startMs > 0 && timestampToDate(p.createdAt).getTime() < startMs) return false;
        return true;
      })
      .sort((a, b) => timestampToDate(b.createdAt).getTime() - timestampToDate(a.createdAt).getTime());
  }, [customerCreditPayments, selectedCustomer, statementStartDate]);

  // Build chronological account statement ledger for PDF/CSV export
  const statementLedger = useMemo(() => {
    if (!selectedCustomer) return [];
    type LedgerEntry = {
      id: string;
      dateMs: number;
      dateLabel: string;
      reference: string;
      description: string;
      chargeMinor: number;
      paymentMinor: number;
      runningBalanceMinor: number;
    };

    const raw: Array<Omit<LedgerEntry, 'runningBalanceMinor'>> = [];
    for (const s of customerHistory) {
      if (s.saleStatus === 'cancelled') continue;
      const dt = timestampToDate(s.createdAt);
      const creditPortion = s.creditBalanceMinor || 0;
      raw.push({
        id: `sale_${s.saleId}`,
        dateMs: dt.getTime(),
        dateLabel: formatDateTime(s.createdAt),
        reference: s.transactionNumber,
        description:
          creditPortion > 0
            ? `Sale (${s.itemCount} item${s.itemCount === 1 ? '' : 's'}) · Credit Added`
            : `Sale (${s.itemCount} item${s.itemCount === 1 ? '' : 's'}) · ${s.paymentStatus}`,
        chargeMinor: creditPortion,
        paymentMinor: 0,
      });
    }
    for (const p of selectedCreditPayments) {
      const dt = timestampToDate(p.createdAt);
      raw.push({
        id: `pay_${p.creditPaymentId}`,
        dateMs: dt.getTime(),
        dateLabel: formatDateTime(p.createdAt),
        reference: p.reference || p.paymentMethod.replace('_', ' ').toUpperCase(),
        description: `Credit Repayment (${p.paymentMethod.replace('_', ' ')})${p.notes ? ` — ${p.notes}` : ''}`,
        chargeMinor: 0,
        paymentMinor: p.amountMinor || 0,
      });
    }

    raw.sort((a, b) => a.dateMs - b.dateMs);
    let running = 0;
    return raw.map((entry) => {
      running += entry.chargeMinor - entry.paymentMinor;
      return { ...entry, runningBalanceMinor: running };
    });
  }, [selectedCustomer, customerHistory, selectedCreditPayments]);

  const buildReminderText = (customer: Customer): string => {
    const oldest = arByCustomerId.get(customer.customerId)?.buckets.oldestDays || 0;
    const overduePart = oldest > 0 ? ` (oldest balance: ${oldest} day${oldest === 1 ? '' : 's'})` : '';
    return `Hello ${customer.fullName}, friendly reminder from ${organization?.businessName || 'our store'} regarding your outstanding credit balance of ${formatMoney(customer.creditBalanceMinor || 0, currency)}${overduePart}. Please let us know when payment can be arranged. Thank you.`;
  };

  const handleCopyReminder = async (customer: Customer) => {
    const text = buildReminderText(customer);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedReminderId(customer.customerId);
        notify('success', 'Reminder Copied', 'Ready to paste into SMS, email, or chat.');
        return;
      }
      throw new Error('Clipboard unavailable');
    } catch {
      notify('info', 'Copy Unavailable', 'Use WhatsApp Remind or copy the balance details manually.');
    }
  };

  const handleExportDirectoryCsv = () => {
    if (filteredCustomers.length === 0) {
      notify('info', 'Nothing to Export', 'No customers match the current filters.');
      return;
    }
    const headers = [
      'Customer Name',
      'Tier',
      'Branch',
      'Phone',
      'Email',
      'Balance Owed',
      'Credit Limit',
      'Utilization %',
      'Oldest Days',
      'Store Credit',
      'Loyalty Points',
      'Lifetime Spend',
      'Orders',
    ];
    const rows = filteredCustomers.map((c) => {
      const oldest = arByCustomerId.get(c.customerId)?.buckets.oldestDays || 0;
      return [
        c.fullName,
        c.priceTier === 'wholesale' ? 'Wholesale' : 'Retail',
        branchMap.get(c.branchId) || c.branchId,
        c.phone || '',
        c.email || '',
        fromMinorUnits(c.creditBalanceMinor || 0).toFixed(2),
        fromMinorUnits(c.creditLimitMinor || 0).toFixed(2),
        getCreditUtilizationPct(c),
        oldest,
        fromMinorUnits(c.storeCreditMinor || 0).toFixed(2),
        c.loyaltyPoints || 0,
        fromMinorUnits(c.totalPurchasesMinor || 0).toFixed(2),
        c.transactionCount || 0,
      ];
    });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsvFile(`customers_${segmentFilter}_${stamp}`, headers, rows);
    notify('success', 'CSV Exported', `Exported ${filteredCustomers.length} customer record(s).`);
  };

  const handleExportDirectoryPdf = () => {
    if (filteredCustomers.length === 0) {
      notify('info', 'Nothing to Print', 'No customers match the current filters.');
      return;
    }
    const totalOwed = filteredCustomers.reduce((s, c) => s + (c.creditBalanceMinor || 0), 0);
    const totalWallet = filteredCustomers.reduce((s, c) => s + (c.storeCreditMinor || 0), 0);
    const filterLabel =
      segmentFilter === 'all'
        ? 'All Customers'
        : segmentFilter === 'owes_credit'
          ? 'Owes Credit'
          : segmentFilter === 'overdue_30'
            ? 'Overdue 30+ Days'
            : segmentFilter === 'near_limit'
              ? 'Near / Over Credit Limit'
              : segmentFilter === 'store_credit'
                ? 'Store Credit Holders'
                : 'Wholesale Accounts';

    downloadStructuredPdf({
      title: 'Customer Credit & Receivables Report',
      organizationName: organization?.businessName || 'LedgerBranch',
      subtitle: `Filter: ${filterLabel} · ${filteredCustomers.length} account(s)`,
      filename: `customer_receivables_${new Date().toISOString().slice(0, 10)}`,
      orientation: 'landscape',
      summaryItems: [
        { label: 'Accounts Shown', value: String(filteredCustomers.length) },
        { label: 'Total Credit Owed', value: formatMoney(totalOwed, currency) },
        { label: 'Store Credit Wallets', value: formatMoney(totalWallet, currency) },
        { label: 'Oldest Overdue', value: `${arAging.totals.oldestDays} days` },
      ],
      headers: ['Customer', 'Phone', 'Tier', 'Balance Owed', 'Credit Limit', 'Oldest', 'Store Credit', 'Lifetime Spend'],
      columnWeights: [2.2, 1.3, 0.9, 1.2, 1.2, 0.8, 1.1, 1.2],
      rows: filteredCustomers.map((c) => {
        const oldest = arByCustomerId.get(c.customerId)?.buckets.oldestDays || 0;
        return [
          c.fullName,
          c.phone || '—',
          c.priceTier === 'wholesale' ? 'Wholesale' : 'Retail',
          formatMoney(c.creditBalanceMinor || 0, currency),
          formatMoney(c.creditLimitMinor || 0, currency),
          oldest > 0 ? `${oldest}d` : '—',
          formatMoney(c.storeCreditMinor || 0, currency),
          formatMoney(c.totalPurchasesMinor || 0, currency),
        ];
      }),
      footerNote: 'Generated from Customer Directory & Credit Accounts.',
    });
    notify('success', 'PDF Ready', 'Customer receivables report downloaded.');
  };

  const handleExportStatementPdf = (customer: Customer) => {
    const periodLabel = STATEMENT_RANGE_LABELS[statementRange];
    const totalCharges = statementLedger.reduce((s, e) => s + e.chargeMinor, 0);
    const totalPayments = statementLedger.reduce((s, e) => s + e.paymentMinor, 0);
    const oldest = arByCustomerId.get(customer.customerId)?.buckets.oldestDays || 0;

    downloadStructuredPdf({
      title: `Customer Account Statement — ${customer.fullName}`,
      organizationName: organization?.businessName || 'LedgerBranch',
      subtitle: [
        `Period: ${periodLabel}`,
        customer.phone ? `Phone: ${customer.phone}` : null,
        customer.email ? `Email: ${customer.email}` : null,
        oldest > 0 ? `Oldest Open Balance: ${oldest}d` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      filename: `statement_${customer.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${new Date().toISOString().slice(0, 10)}`,
      summaryItems: [
        { label: 'Current Balance Due', value: formatMoney(customer.creditBalanceMinor || 0, currency) },
        { label: 'Period Credit Added', value: formatMoney(totalCharges, currency) },
        { label: 'Period Repayments', value: formatMoney(totalPayments, currency) },
        { label: 'Credit Limit', value: formatMoney(customer.creditLimitMinor || 0, currency) },
      ],
      headers: ['Date', 'Reference', 'Description', 'Credit (+)', 'Payment (-)', 'Net Period'],
      columnWeights: [1.5, 1.3, 2.6, 1.1, 1.1, 1.1],
      wrapCells: true,
      rows:
        statementLedger.length === 0
          ? []
          : statementLedger.map((entry) => [
              entry.dateLabel,
              entry.reference,
              entry.description,
              entry.chargeMinor > 0 ? formatMoney(entry.chargeMinor, currency) : '—',
              entry.paymentMinor > 0 ? formatMoney(entry.paymentMinor, currency) : '—',
              formatMoney(entry.runningBalanceMinor, currency),
            ]),
      footerNote: `Store Credit Wallet: ${formatMoney(customer.storeCreditMinor || 0, currency)} · Loyalty Points: ${customer.loyaltyPoints || 0} pts. Thank you for your business.`,
    });
    notify('success', 'Statement Downloaded', `Saved PDF statement for ${customer.fullName}.`);
  };

  const handleExportStatementCsv = (customer: Customer) => {
    const headers = ['Date', 'Reference', 'Description', 'Credit Charge', 'Repayment', 'Running Period Net'];
    const rows = statementLedger.map((entry) => [
      entry.dateLabel,
      entry.reference,
      entry.description,
      entry.chargeMinor > 0 ? fromMinorUnits(entry.chargeMinor).toFixed(2) : '',
      entry.paymentMinor > 0 ? fromMinorUnits(entry.paymentMinor).toFixed(2) : '',
      fromMinorUnits(entry.runningBalanceMinor).toFixed(2),
    ]);
    const safeName = customer.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    downloadCsvFile(`statement_${safeName}_${statementRange}`, headers, rows);
    notify('success', 'Statement CSV Exported', `Exported ${rows.length} ledger line(s) for ${customer.fullName}.`);
  };

  const openCreateModal = () => {
    setEditing(null);
    setFullName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setPriceTier('retail');
    setCreditLimitStr('0.00');
    setModalOpen(true);
  };

  const openEditModal = (c: Customer) => {
    setEditing(c);
    setFullName(c.fullName);
    setPhone(c.phone || '');
    setEmail(c.email || '');
    setAddress(c.address || '');
    setPriceTier(c.priceTier === 'wholesale' ? 'wholesale' : 'retail');
    setCreditLimitStr(fromMinorUnits(c.creditLimitMinor || 0).toFixed(2));
    setModalOpen(true);
  };

  const openCollectModal = (c: Customer) => {
    setPayAmountStr(fromMinorUnits(c.creditBalanceMinor || 0).toFixed(2));
    setPayMethod('cash');
    setPayReference('');
    setPayNotes('');
    setPaymentModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    if (fullName.trim().length < 2) {
      notify('error', 'Validation Error', 'Customer name must be at least 2 characters.');
      return;
    }

    const effectivePriceTier: PriceTier = canAssignTier
      ? priceTier
      : editing
        ? editing.priceTier === 'wholesale'
          ? 'wholesale'
          : 'retail'
        : 'retail';
    const effectiveCreditLimitMinor = canAssignCreditLimit
      ? Math.max(0, toMinorUnits(creditLimitStr || '0'))
      : editing
        ? Math.max(0, editing.creditLimitMinor || 0)
        : 0;

    setSubmitting(true);
    try {
      if (editing) {
        await updateCustomer(editing.customerId, organization.organizationId, {
          fullName: fullName.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          priceTier: effectivePriceTier,
          creditLimitMinor: effectiveCreditLimitMinor,
        });
        notify('success', 'Customer Updated', `${fullName.trim()} updated.`);
      } else {
        await createCustomer(
          organization.organizationId,
          activeBranchId || authorizedBranches[0]?.branchId || '',
          {
            fullName: fullName.trim(),
            phone: phone.trim() || undefined,
            email: email.trim() || undefined,
            address: address.trim() || undefined,
            priceTier: effectivePriceTier,
            creditLimitMinor: effectiveCreditLimitMinor,
          }
        );
        notify('success', 'Customer Registered', `${fullName.trim()} added.`);
      }
      setModalOpen(false);
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save customer.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCollectCreditPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !selectedCustomer) return;
    const amountMinor = Math.max(0, toMinorUnits(payAmountStr || '0'));
    if (amountMinor <= 0) {
      notify('error', 'Invalid Amount', 'Enter a payment amount greater than zero.');
      return;
    }
    if (payMethod === 'cash' && !activeCashSession) {
      notify(
        'error',
        'Open Cash Register Required',
        'Open a cash register shift to collect cash credit repayments into the drawer.'
      );
      return;
    }

    setPayingCredit(true);
    try {
      await recordCustomerCreditPayment({
        organizationId: organization.organizationId,
        branchId: activeBranchId || selectedCustomer.branchId,
        customerId: selectedCustomer.customerId,
        customerName: selectedCustomer.fullName,
        amountMinor,
        paymentMethod: payMethod,
        reference: payReference.trim() || undefined,
        notes: payNotes.trim() || undefined,
        cashSessionId: payMethod === 'cash' ? activeCashSession?.sessionId : undefined,
      });
      notify(
        'success',
        'Credit Payment Recorded',
        `${formatMoney(amountMinor, currency)} applied to ${selectedCustomer.fullName}'s balance.`
      );
      setPaymentModalOpen(false);
    } catch (err) {
      notify(
        'error',
        'Collection Failed',
        err instanceof Error ? err.message : 'Unable to collect credit payment.'
      );
    } finally {
      setPayingCredit(false);
    }
  };

  const filterChips: Array<{ id: CustomerSegmentFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: segmentCounts.all },
    { id: 'owes_credit', label: 'Owes Credit', count: segmentCounts.owes_credit },
    { id: 'overdue_30', label: 'Overdue 30d+', count: segmentCounts.overdue_30 },
    { id: 'near_limit', label: 'Near / Over Limit', count: segmentCounts.near_limit },
    { id: 'store_credit', label: 'Store Credit', count: segmentCounts.store_credit },
    { id: 'wholesale', label: 'Wholesale', count: segmentCounts.wholesale },
  ];

  const renderUtilizationBadge = (customer: Customer) => {
    const pct = getCreditUtilizationPct(customer);
    if (pct >= 100) {
      return <StatusBadge tone="danger">Over Limit ({pct}%)</StatusBadge>;
    }
    if (pct >= 80) {
      return <StatusBadge tone="warning">Near Limit ({pct}%)</StatusBadge>;
    }
    return null;
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customers & Credit"
        subtitle="Manage customers, loyalty points, store credit, and balances."
        breadcrumb="People / Customers"
        icon={<Users className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportDirectoryCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-3 py-2 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportDirectoryPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-3 py-2 text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              Aging PDF
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={openCreateModal}
                className="group inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:from-[#1E40AF] hover:to-[#1D4ED8] text-white text-xs font-semibold shadow-sm whitespace-nowrap shrink-0 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Register Customer
              </button>
            )}
          </div>
        }
      />

      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Registered Customers"
          value={customerKpis.total}
          icon={<Users className="w-4 h-4" />}
          iconTone="blue"
          subtitle={`${customerKpis.wholesaleCount} wholesale accounts`}
        />
        <KpiCard
          title="Credit Receivable Owed"
          value={formatMoney(customerKpis.creditOwedMinor, currency)}
          icon={<CreditCard className="w-4 h-4" />}
          iconTone={customerKpis.creditOwedMinor > 0 ? 'warning' : 'success'}
          subtitle={`${segmentCounts.owes_credit} active debtor account(s)`}
        />
        <KpiCard
          title="Store Credit Wallets"
          value={formatMoney(customerKpis.storeCreditMinor, currency)}
          icon={<Wallet className="w-4 h-4" />}
          iconTone="teal"
          subtitle={`${segmentCounts.store_credit} wallet(s) funded`}
        />
        <KpiCard
          title="Lifetime Customer Spend"
          value={formatMoney(customerKpis.lifetimeSpendMinor, currency)}
          icon={<UserCheck className="w-4 h-4" />}
          iconTone="navy"
          subtitle="Cumulative tracked orders"
        />
      </div>
      )}

      {/* AR Aging 4-Bucket Strip (clickable quick filters) */}
      {arAging.totals.totalMinor > 0 && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A] dark:text-white">
              <Clock className="w-4 h-4 text-[#F59E0B]" />
              <span>Accounts Receivable Aging</span>
            </div>
            <span className="text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
              {arAging.rows.length} customer account(s) with open balance · Oldest: {arAging.totals.oldestDays}d
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => setSegmentFilter('owes_credit')}
              className="text-left rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] hover:border-[#2563EB] px-3 py-2 transition-colors cursor-pointer"
            >
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">0–30 Days</p>
              <p className="text-sm font-bold tabular-nums text-[#0F172A] dark:text-white mt-0.5">
                {formatMoney(arAging.totals.current0To30Minor, currency)}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setSegmentFilter('overdue_30')}
              className="text-left rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] hover:border-amber-400 px-3 py-2 transition-colors cursor-pointer"
            >
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">31–60 Days</p>
              <p className="text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                {formatMoney(arAging.totals.days31To60Minor, currency)}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setSegmentFilter('overdue_30')}
              className="text-left rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] hover:border-orange-400 px-3 py-2 transition-colors cursor-pointer"
            >
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">61–90 Days</p>
              <p className="text-sm font-bold tabular-nums text-orange-700 dark:text-orange-400 mt-0.5">
                {formatMoney(arAging.totals.days61To90Minor, currency)}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setSegmentFilter('overdue_30')}
              className="text-left rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 hover:border-rose-400 px-3 py-2 transition-colors cursor-pointer"
            >
              <p className="text-[11px] font-medium text-rose-800 dark:text-rose-200">90+ Days</p>
              <p className="text-sm font-bold tabular-nums text-[#DC2626] dark:text-red-400 mt-0.5">
                {formatMoney(arAging.totals.days90PlusMinor, currency)}
              </p>
            </button>
          </div>
        </div>
      )}

      {/* Search, Segment Filters & Sort */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customers by name, phone, email, or branch..."
              className="w-full pl-9 pr-8 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear customer search"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-[#0F172A] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <select
            aria-label="Sort customers"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as CustomerSortOption)}
            className="sm:w-52 px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="balance_desc">Sort: Highest Balance Owed</option>
            <option value="name_asc">Sort: Name (A–Z)</option>
            <option value="spend_desc">Sort: Lifetime Spend</option>
            <option value="recent_desc">Sort: Most Recent Order</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {filterChips.map((chip) => {
            const active = segmentFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setSegmentFilter(chip.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#2563EB] border-[#2563EB] text-white'
                    : 'bg-white dark:bg-[#0B1320] border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#2563EB]/60'
                }`}
              >
                {chip.label}
                <span className={`ml-1.5 tabular-nums ${active ? 'text-blue-100' : 'text-slate-400'}`}>
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className={selectedCustomer ? 'lg:col-span-7' : 'lg:col-span-12'}>
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            {/* Mobile / Narrow Tablet Card List (< md) */}
            <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {filteredCustomers.length === 0 ? (
                <div className="py-10 px-4">
                  <EmptyState
                    icon={<UserCheck className="w-5 h-5" />}
                    title="No customers found"
                    description="Register a customer profile or clear your active filters."
                  />
                </div>
              ) : (
                paginatedCustomers.map((c) => {
                  const isSelected = selectedCustomer?.customerId === c.customerId;
                  const owed = c.creditBalanceMinor || 0;
                  const storeCredit = c.storeCreditMinor || 0;
                  const oldest = arByCustomerId.get(c.customerId)?.buckets.oldestDays || 0;
                  return (
                    <div
                      key={c.customerId}
                      onClick={() => setSelectedCustomerId(c.customerId)}
                      className={`p-3.5 space-y-2 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-blue-50/70 dark:bg-blue-950/35 border-l-3 border-l-[#2563EB]'
                          : 'hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-sm font-bold text-[#0F172A] dark:text-white truncate">
                              {c.fullName}
                            </p>
                            {c.priceTier === 'wholesale' && (
                              <StatusBadge tone="teal">Wholesale</StatusBadge>
                            )}
                            {renderUtilizationBadge(c)}
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                            {branchMap.get(c.branchId) || c.branchId}
                            {c.phone ? ` · ${c.phone}` : ''}
                          </p>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditModal(c);
                            }}
                            aria-label={`Edit ${c.fullName}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors p-1.5 shrink-0 cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-[11px] pt-1">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Balance Owed</span>
                          <span className={`font-bold tabular-nums ${owed > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-[#0F172A] dark:text-slate-200'}`}>
                            {owed > 0 ? formatMoney(owed, currency) : '—'}
                          </span>
                          {oldest > 0 && (
                            <span className="block text-[10px] text-amber-700 dark:text-amber-400 font-mono">
                              {oldest}d old
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Pts / Wallet</span>
                          <span className="font-semibold tabular-nums text-[#0F172A] dark:text-slate-200">
                            {c.loyaltyPoints || 0} pts
                          </span>
                          {storeCredit > 0 && (
                            <span className="block text-[10px] text-emerald-700 dark:text-emerald-400 font-mono">
                              {formatMoney(storeCredit, currency)}
                            </span>
                          )}
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500 dark:text-slate-400 block">Lifetime</span>
                          <span className="font-semibold tabular-nums text-[#0F172A] dark:text-white">
                            {formatMoney(c.totalPurchasesMinor, currency)}
                          </span>
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                            {c.transactionCount} orders
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop & Landscape Tablet Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Contact</th>
                    <th className="py-2.5 px-4 text-right">Points / Credit</th>
                    <th className="py-2.5 px-4 text-right">Balance Owed</th>
                    <th className="py-2.5 px-4 text-right">Lifetime Spend</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-sm">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 px-4">
                        <EmptyState
                          icon={<UserCheck className="w-5 h-5" />}
                          title="No customers found"
                          description="Register a customer profile or refine your active filters."
                        />
                      </td>
                    </tr>
                  ) : (
                    paginatedCustomers.map((c) => {
                      const isSelected = selectedCustomer?.customerId === c.customerId;
                      const owed = c.creditBalanceMinor || 0;
                      const storeCredit = c.storeCreditMinor || 0;
                      const points = c.loyaltyPoints || 0;
                      const arRow = arByCustomerId.get(c.customerId);
                      return (
                        <tr
                          key={c.customerId}
                          data-active={isSelected ? 'true' : undefined}
                          aria-selected={isSelected}
                          onClick={() => setSelectedCustomerId(c.customerId)}
                          className="cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-4">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-xs font-semibold text-[#0F172A] dark:text-white">
                                {c.fullName}
                              </p>
                              {c.priceTier === 'wholesale' && (
                                <StatusBadge tone="teal">Wholesale</StatusBadge>
                              )}
                              {renderUtilizationBadge(c)}
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                              {c.priceTier === 'wholesale' ? 'Wholesale Tier' : 'Retail Tier'} ·{' '}
                              {branchMap.get(c.branchId) || c.branchId}
                            </p>
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                            {c.phone && (
                              <p className="font-mono flex items-center gap-1">
                                <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />{' '}
                                {c.phone}
                              </p>
                            )}
                            {c.email && (
                              <p className="flex items-center gap-1">
                                <Mail className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />{' '}
                                {c.email}
                              </p>
                            )}
                            {!c.phone && !c.email && <span>—</span>}
                          </td>
                          <td className="py-2.5 px-4 text-right text-xs tabular-nums">
                            <p className="text-[#0F172A] dark:text-slate-200">{points} pts</p>
                            {storeCredit > 0 && (
                              <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                SC: {formatMoney(storeCredit, currency)}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right text-xs tabular-nums">
                            {owed > 0 ? (
                              <div className="space-y-0.5">
                                <span className="font-semibold text-rose-700 dark:text-rose-400">
                                  {formatMoney(owed, currency)}
                                </span>
                                {arRow && (
                                  <p className="text-[10px] text-amber-700 dark:text-amber-400">
                                    Oldest {arRow.buckets.oldestDays}d
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-500 dark:text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right text-xs tabular-nums font-semibold text-[#0F172A] dark:text-white">
                            <p>{formatMoney(c.totalPurchasesMinor, currency)}</p>
                            <p className="text-[11px] font-normal text-slate-600 dark:text-slate-300">
                              {c.transactionCount} orders
                            </p>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditModal(c);
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors p-1.5 text-slate-700 dark:text-slate-200 cursor-pointer"
                                title="Edit customer"
                              >
                                <Edit2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalItems={filteredCustomers.length}
              onPageChange={setPage}
            />
          </div>
        </div>

        {/* Purchase History, Statement & Credit Panel */}
        {selectedCustomer && (
          <div className="lg:col-span-5">
            <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 lg:sticky lg:top-20 space-y-4">
              <div className="flex items-start justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-base font-bold text-[#0F172A] dark:text-white truncate">
                      {selectedCustomer.fullName}
                    </h3>
                    {renderUtilizationBadge(selectedCustomer)}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 break-words">
                    {selectedCustomer.priceTier === 'wholesale' ? 'Wholesale Tier' : 'Retail Tier'} ·{' '}
                    {selectedCustomer.phone || 'No phone'} · {selectedCustomer.email || 'No email'}
                  </p>
                  {selectedCustomer.address && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-rose-500 dark:text-rose-400 shrink-0" />{' '}
                      <span className="truncate">{selectedCustomer.address}</span>
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCustomerId(null)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-2 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] divide-x divide-y divide-[#E2E8F0] dark:divide-slate-800 overflow-hidden">
                <div className="p-3">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Loyalty Points</p>
                  <p className="text-sm font-bold text-[#2563EB] dark:text-blue-400 tabular-nums mt-0.5">
                    {selectedCustomer.loyaltyPoints || 0} pts
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Store Credit Wallet</p>
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                    {formatMoney(selectedCustomer.storeCreditMinor || 0, currency)}
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    Credit Balance Owed
                  </p>
                  <p
                    className={`text-sm font-bold tabular-nums mt-0.5 ${
                      (selectedCustomer.creditBalanceMinor || 0) > 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-[#0F172A] dark:text-white'
                    }`}
                  >
                    {formatMoney(selectedCustomer.creditBalanceMinor || 0, currency)}
                  </p>
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 tabular-nums">
                    Limit: {formatMoney(selectedCustomer.creditLimitMinor || 0, currency)}
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Lifetime Spend</p>
                  <p className="text-sm font-bold text-[#0F172A] dark:text-white tabular-nums mt-0.5">
                    {formatMoney(selectedCustomer.totalPurchasesMinor, currency)}
                  </p>
                  <p className="text-[10px] text-slate-600 dark:text-slate-300 tabular-nums">
                    {selectedCustomer.transactionCount} orders
                  </p>
                </div>
              </div>

              {(selectedCustomer.creditBalanceMinor || 0) > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {canCollectPayment && (
                    <button
                      type="button"
                      onClick={() => openCollectModal(selectedCustomer)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Collect Payment
                    </button>
                  )}
                  {sanitizeWhatsAppPhone(selectedCustomer.phone) && (
                    <a
                      href={buildWhatsAppUrl(
                        sanitizeWhatsAppPhone(selectedCustomer.phone),
                        buildReminderText(selectedCustomer)
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-[#16A34A] dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 whitespace-nowrap transition-colors"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyReminder(selectedCustomer)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-3 py-2 text-xs font-semibold cursor-pointer"
                    title="Copy payment reminder text for SMS or email"
                  >
                    {copiedReminderId === selectedCustomer.customerId ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                    )}
                    {copiedReminderId === selectedCustomer.customerId ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}

              {/* Statement Controls */}
              <div className="p-2.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <select
                  aria-label="Statement period"
                  value={statementRange}
                  onChange={(e) => setStatementRange(e.target.value as StatementRangePreset)}
                  className="px-2.5 py-1.5 text-[11px] font-semibold bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="last30">Last 30 Days</option>
                  <option value="last90">Last 90 Days</option>
                  <option value="thisYear">This Year</option>
                  <option value="allTime">All Time</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleExportStatementPdf(selectedCustomer)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <FileText className="w-3 h-3" />
                    Statement PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportStatementCsv(selectedCustomer)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                  >
                    <Download className="w-3 h-3 text-[#0D9488] dark:text-teal-400" />
                    CSV
                  </button>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold text-[#0F172A] dark:text-white mb-2 flex items-center justify-between">
                  <span>Purchase History</span>
                  <span className="text-[11px] font-mono font-normal text-slate-500 dark:text-slate-400">
                    {customerHistory.length} in period
                  </span>
                </h4>
                <div className="max-h-56 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {customerHistory.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-600 dark:text-slate-300">
                      <ReceiptText className="w-5 h-5 mx-auto text-[#2563EB] dark:text-blue-400 mb-1" />
                      No sales in {STATEMENT_RANGE_LABELS[statementRange].toLowerCase()}.
                    </div>
                  ) : (
                    customerHistory.map((sale) => (
                      <div key={sale.saleId} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-mono font-semibold text-[#0F172A] dark:text-white truncate">
                            {sale.transactionNumber}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            {formatDateTime(sale.createdAt)} · {sale.itemCount} items
                            {(sale.creditBalanceMinor || 0) > 0 && (
                              <span className="text-rose-700 dark:text-rose-400 font-medium">
                                {' '}
                                · Credit: {formatMoney(sale.creditBalanceMinor || 0, currency)}
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs tabular-nums font-semibold text-[#0F172A] dark:text-white">
                            {formatMoney(sale.totalMinor, currency)}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 capitalize">
                            {sale.paymentStatus}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {selectedCreditPayments.length > 0 && (
                <div className="pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                  <h4 className="text-xs font-bold text-[#0F172A] dark:text-white mb-2 flex items-center justify-between">
                    <span>Credit Repayments</span>
                    <span className="text-[11px] font-mono font-normal text-slate-500 dark:text-slate-400">
                      {selectedCreditPayments.length} payment(s)
                    </span>
                  </h4>
                  <div className="max-h-40 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-slate-800">
                    {selectedCreditPayments.map((p) => (
                      <div
                        key={p.creditPaymentId}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#0F172A] dark:text-slate-200 capitalize truncate">
                            {p.paymentMethod.replace('_', ' ')}
                            {p.reference ? ` · ${p.reference}` : ''}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                            {formatDateTime(p.createdAt)}
                          </p>
                        </div>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                          +{formatMoney(p.amountMinor, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/70 p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center rounded-xl bg-[#F8FAFC] dark:bg-slate-800/80 border border-[#DCE4F0] dark:border-slate-700 text-[#2563EB] dark:text-blue-400 w-8 h-8 shrink-0">
                  <UserCheck className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                  {editing ? 'Edit Customer' : 'Register Customer'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-xl text-slate-500 hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Pricing Tier{' '}
                    {!wholesalePlanEnabled ? (
                      <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">(Business+)</span>
                    ) : !canEdit ? (
                      <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">(Supervisor+)</span>
                    ) : null}
                  </label>
                  <select
                    disabled={!canAssignTier}
                    value={canAssignTier ? priceTier : editing?.priceTier || 'retail'}
                    onChange={(e) => setPriceTier(e.target.value as PriceTier)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-100 dark:disabled:bg-slate-800/50 disabled:text-slate-400"
                  >
                    <option value="retail">Retail</option>
                    <option value="wholesale">Wholesale</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Credit Limit ({currency}){' '}
                    {!loyaltyCreditPlanEnabled ? (
                      <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">(Pro+)</span>
                    ) : !canEdit ? (
                      <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">(Supervisor+)</span>
                    ) : null}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={!canAssignCreditLimit}
                    value={creditLimitStr}
                    onChange={(e) => setCreditLimitStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-100 dark:disabled:bg-slate-800/50 disabled:text-slate-400"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Collect Credit Payment Modal */}
      {paymentModalOpen && selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/70 p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleCollectCreditPayment(e)}
            className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto my-auto"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center justify-center rounded-xl bg-[#F8FAFC] dark:bg-slate-800/80 border border-[#DCE4F0] dark:border-slate-700 text-[#2563EB] dark:text-blue-400 w-8 h-8 shrink-0">
                  <CreditCard className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white truncate">
                  Collect Credit · {selectedCustomer.fullName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="p-1.5 rounded-xl text-slate-500 hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-300">Current Balance Owed</span>
              <span className="font-bold text-rose-700 dark:text-rose-400 tabular-nums">
                {formatMoney(selectedCustomer.creditBalanceMinor || 0, currency)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Amount ({currency}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payAmountStr}
                  onChange={(e) => setPayAmountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Payment Method
                </label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as SinglePaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="cash">Cash (Open Shift Drawer)</option>
                  <option value="mobile_money">Mobile Money</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
            </div>

            {payMethod === 'cash' && !activeCashSession && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl p-2.5">
                No open Cash Register shift found for your user at this branch. Open a shift first or choose Mobile Money / Bank Transfer.
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Reference (Optional)
                </label>
                <input
                  type="text"
                  value={payReference}
                  onChange={(e) => setPayReference(e.target.value)}
                  placeholder="MoMo / Bank ref"
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Installment / settlement"
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={payingCredit || (payMethod === 'cash' && !activeCashSession)}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
              >
                {payingCredit ? 'Recording...' : 'Record Payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
