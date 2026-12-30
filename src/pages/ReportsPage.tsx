import { Suspense, lazy, useDeferredValue, useMemo, useState } from 'react';
import {
  Download,
  FileText,
  Printer,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { OfflineConnectivityBadge } from '../components/OfflineStatusIndicator';
import { TabPanelFallback } from '../components/TabPanelFallback';
import { PageHeader } from '../components/ui/EnterprisePrimitives';
import type { PrintDocumentPayload } from '../components/PrintOptionsModal';
import { ReportsOverviewTab } from '../components/reports/ReportsOverviewTab';

const PrintOptionsModal = lazy(() =>
  import('../components/PrintOptionsModal').then((m) => ({ default: m.PrintOptionsModal }))
);
const ReportsAgingTab = lazy(() =>
  import('../components/reports/ReportsAgingTab').then((m) => ({ default: m.ReportsAgingTab }))
);
const ReportsCustomBuilderTab = lazy(() =>
  import('../components/reports/ReportsCustomBuilderTab').then((m) => ({
    default: m.ReportsCustomBuilderTab,
  }))
);
const ReportsFinancialTab = lazy(() =>
  import('../components/reports/ReportsFinancialTab').then((m) => ({
    default: m.ReportsFinancialTab,
  }))
);
const ReportsInventoryTab = lazy(() =>
  import('../components/reports/ReportsInventoryTab').then((m) => ({
    default: m.ReportsInventoryTab,
  }))
);
const ReportsOperationsTab = lazy(() =>
  import('../components/reports/ReportsOperationsTab').then((m) => ({
    default: m.ReportsOperationsTab,
  }))
);
const ReportsProductsTab = lazy(() =>
  import('../components/reports/ReportsProductsTab').then((m) => ({
    default: m.ReportsProductsTab,
  }))
);
const ReportsSalesTab = lazy(() =>
  import('../components/reports/ReportsSalesTab').then((m) => ({ default: m.ReportsSalesTab }))
);
import { useAuth } from '../contexts/AuthContext';
import { useBackOfficeData, useCoreData } from '../contexts/DataContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { useOfflineQueueState } from '../hooks/useOfflineQueueState';
import { computeApAgingReport, computeArAgingReport } from '../lib/agingReports';
import {
  buildCategoryLabelMap,
  getCategoryFilterIds,
  getOrderedCategoryOptions,
} from '../lib/categoryHierarchy';
import { getBatchExpiryClassification } from '../lib/batchExpiry';
import { downloadCsvFile } from '../lib/csv';
import { normalizeProduct } from '../lib/inventoryEngineMath';
import {
  aggregateSalePaymentMethods,
  formatPaymentMethodLabel,
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
  getSalePaymentSearchText,
  saleMatchesPaymentFilter,
} from '../lib/paymentBreakdown';
import {
  type DatePreset,
  formatDateTime,
  formatMoney,
  fromMinorUnits,
  getDateKey,
  resolveDateRange,
  timestampToDate,
} from '../lib/money';
import { downloadStructuredPdf } from '../lib/printPdf';
import { apiRequest, isBackendFallbackError } from '../services/auditService';
import { replayOfflineSalesQueue } from '../services/offlineSyncService';
import {
  deleteCustomReportTemplate,
  saveCustomReportTemplate,
} from '../services/enterpriseService';
import type { CustomReportDataset, PaymentMethod } from '../types/pos';

type ReportTab =
  | 'overview'
  | 'sales'
  | 'products'
  | 'inventory'
  | 'financial'
  | 'operations'
  | 'aging'
  | 'custom';

type StatusFilter = 'all' | 'healthy_completed' | 'attention_flagged' | 'pending_transit';

const CHART_COLORS = ['#2563EB', '#16A34A', '#0D9488', '#F59E0B', '#3B82F6', '#DC2626'];

const TAB_ITEMS: Array<{ key: ReportTab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'sales', label: 'Sales' },
  { key: 'products', label: 'Products' },
  { key: 'inventory', label: 'Stock & Transfers' },
  { key: 'financial', label: 'Profit & Cash' },
  { key: 'operations', label: 'Branches & Orders' },
  { key: 'aging', label: 'Debts & Bills' },
  { key: 'custom', label: 'Custom Report' },
];

interface CustomColumnDef {
  key: string;
  label: string;
  numeric?: boolean;
}

const CUSTOM_DATASET_SCHEMAS: Record<
  CustomReportDataset,
  { label: string; columns: CustomColumnDef[] }
> = {
  sales: {
    label: 'Sales Transactions',
    columns: [
      { key: 'transactionNumber', label: 'Receipt #' },
      { key: 'branch', label: 'Branch' },
      { key: 'cashier', label: 'Cashier' },
      { key: 'customer', label: 'Customer' },
      { key: 'paymentMethod', label: 'Method' },
      { key: 'itemCount', label: 'Items', numeric: true },
      { key: 'discount', label: 'Discount', numeric: true },
      { key: 'tax', label: 'Tax', numeric: true },
      { key: 'total', label: 'Total', numeric: true },
      { key: 'status', label: 'Status' },
      { key: 'date', label: 'Date' },
    ],
  },
  inventory: {
    label: 'Branch Inventory Valuation',
    columns: [
      { key: 'branch', label: 'Branch' },
      { key: 'product', label: 'Product' },
      { key: 'sku', label: 'SKU' },
      { key: 'category', label: 'Category' },
      { key: 'qty', label: 'Qty On Hand', numeric: true },
      { key: 'reorder', label: 'Reorder Level', numeric: true },
      { key: 'costValue', label: 'Cost Value', numeric: true },
      { key: 'retailValue', label: 'Retail Value', numeric: true },
    ],
  },
  expenses: {
    label: 'Branch Operating Expenses',
    columns: [
      { key: 'branch', label: 'Branch' },
      { key: 'title', label: 'Title' },
      { key: 'category', label: 'Category' },
      { key: 'paymentMethod', label: 'Payment Method' },
      { key: 'amount', label: 'Amount', numeric: true },
      { key: 'status', label: 'Status' },
      { key: 'date', label: 'Date' },
    ],
  },
  customers: {
    label: 'Customer Spend & Loyalty',
    columns: [
      { key: 'fullName', label: 'Customer Name' },
      { key: 'phone', label: 'Phone' },
      { key: 'email', label: 'Email' },
      { key: 'branch', label: 'Home Branch' },
      { key: 'txCount', label: 'Orders', numeric: true },
      { key: 'totalSpend', label: 'Lifetime Spend', numeric: true },
    ],
  },
  batches: {
    label: 'Expiry Batches',
    columns: [
      { key: 'product', label: 'Product' },
      { key: 'sku', label: 'SKU' },
      { key: 'batchNumber', label: 'Batch #' },
      { key: 'expiryDate', label: 'Expiry Date' },
      { key: 'health', label: 'Health' },
      { key: 'qtyRemaining', label: 'Remaining Qty', numeric: true },
      { key: 'costValue', label: 'Cost Value', numeric: true },
    ],
  },
  payroll: {
    label: 'Payroll Runs',
    columns: [
      { key: 'periodLabel', label: 'Period' },
      { key: 'payDate', label: 'Pay Date' },
      { key: 'employees', label: 'Headcount', numeric: true },
      { key: 'grossPay', label: 'Gross Pay', numeric: true },
      { key: 'ssnitEmployee', label: 'SSNIT 5.5%', numeric: true },
      { key: 'ssnitEmployer', label: 'SSNIT 13%', numeric: true },
      { key: 'paye', label: 'GRA PAYE', numeric: true },
      { key: 'netPay', label: 'Net Pay', numeric: true },
      { key: 'status', label: 'Status' },
    ],
  },
};

export default function ReportsPage() {
  const { organization, systemSettings, authorizedBranches, isSuperAdmin, hasPermission } = useAuth();
  const {
    sales,
    refunds,
    expenses,
    products,
    categories,
    branchInventory,
    inventoryLocations,
    locationInventory,
    stockMovements,
    stockConsumptions,
    stockConversions,
    stockTransfers,
    stockBatches,
    stocktakes,
    manufacturingBoms,
    purchases,
    suppliers,
    customers,
    cashSessions,
    users,
  } = useCoreData();
  const {
    productionRuns,
    payrollRuns,
    customReports,
    auditLogs,
  } = useBackOfficeData();
  const { notify } = useToast();
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);
  const canViewOrgOffline =
    isSuperAdmin ||
    hasPermission('cashSessions.approve') ||
    hasPermission('sales.approve') ||
    hasPermission('reports.view');
  const {
    isOnline,
    offlineTerminalCount,
    localQueuedCount,
    queuedCount: queuedOfflineCount,
    failedCount: failedOfflineCount,
  } = useOfflineQueueState(organization?.organizationId, {
    includeRemoteTerminals: canViewOrgOffline,
  });

  const handleManualSyncQueue = async () => {
    const orgId = organization?.organizationId;
    if (!orgId || syncingOfflineQueue) return;
    setSyncingOfflineQueue(true);
    try {
      const res = await replayOfflineSalesQueue({
        organizationId: orgId,
        settingId: systemSettings?.settingId,
      });
      if (res.syncedCount > 0) {
        notify('success', 'Offline Queue Synced', `${res.syncedCount} queued checkout(s) synced.`);
      } else if (res.failedCount > 0) {
        notify('error', 'Sync Needs Attention', `${res.failedCount} checkout(s) failed auto-sync.`);
      }
    } finally {
      setSyncingOfflineQueue(false);
    }
  };
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const chartGridStroke = isDark ? 'rgba(96,165,250,0.16)' : '#E2E8F0';
  const chartAxisTick = { fontSize: 11, fill: isDark ? '#CBD5E1' : '#334155', fontWeight: 500 };
  const emptyPieFill = isDark ? 'rgba(37,99,235,0.28)' : '#E2E8F0';

  const canExport = hasPermission('reports.export') || hasPermission('sales.export');
  const currency = organization?.currencySymbol || 'GH₵';
  const currencyCode = organization?.currency || 'GHS';
  const taxLabel = organization?.taxLabel || 'VAT';
  const taxInclusive = Boolean(systemSettings?.taxIncludedInPrice);

  const [tab, setTab] = useState<ReportTab>('overview');
  const [datePreset, setDatePreset] = useState<DatePreset>('thisMonth');
  const [customStart, setCustomStart] = useState(getDateKey());
  const [customEnd, setCustomEnd] = useState(getDateKey());
  const [branchFilter, setBranchFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [cashierFilter, setCashierFilter] = useState('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<'all' | PaymentMethod>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [suitePrintDoc, setSuitePrintDoc] = useState<PrintDocumentPayload | null>(null);
  const [overviewChartMode, setOverviewChartMode] = useState<'flow' | 'swing' | 'margin'>('flow');

  // Custom Report Builder state
  const [customDataset, setCustomDataset] = useState<CustomReportDataset>('sales');
  const [customColumns, setCustomColumns] = useState<string[]>([
    'transactionNumber',
    'branch',
    'customer',
    'paymentMethod',
    'total',
    'date',
  ]);
  const [customSortBy, setCustomSortBy] = useState<string>('total');
  const [customSortDir, setCustomSortDir] = useState<'asc' | 'desc'>('desc');
  const [customTemplateName, setCustomTemplateName] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const normalizedQuery = deferredSearchQuery.trim().toLowerCase();

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (datePreset !== 'thisMonth') count += 1;
    if (branchFilter !== 'all') count += 1;
    if (categoryFilter !== 'all') count += 1;
    if (cashierFilter !== 'all') count += 1;
    if (paymentMethodFilter !== 'all') count += 1;
    if (statusFilter !== 'all') count += 1;
    if (normalizedQuery) count += 1;
    return count;
  }, [
    datePreset,
    branchFilter,
    categoryFilter,
    cashierFilter,
    paymentMethodFilter,
    statusFilter,
    normalizedQuery,
  ]);

  const resetAllFilters = () => {
    setDatePreset('thisMonth');
    setCustomStart(getDateKey());
    setCustomEnd(getDateKey());
    setBranchFilter('all');
    setCategoryFilter('all');
    setCashierFilter('all');
    setPaymentMethodFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
  };

  const range = useMemo(
    () => resolveDateRange(datePreset, customStart, customEnd),
    [datePreset, customStart, customEnd]
  );

  const prevRange = useMemo(() => {
    const durationMs = Math.max(86_400_000, range.end.getTime() - range.start.getTime() + 1);
    const prevEnd = new Date(range.start.getTime() - 1);
    const prevStart = new Date(prevEnd.getTime() - durationMs + 1);
    return { start: prevStart, end: prevEnd };
  }, [range]);

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of authorizedBranches) map.set(b.branchId, b.branchName);
    return map;
  }, [authorizedBranches]);

  const productMap = useMemo(() => {
    const map = new Map<string, (typeof products)[number]>();
    for (const p of products) map.set(p.productId, p);
    return map;
  }, [products]);

  const categoryMap = useMemo(() => buildCategoryLabelMap(categories), [categories]);

  const orderedCategoryOptions = useMemo(
    () => getOrderedCategoryOptions(categories),
    [categories]
  );

  const categoryFilterMatchIds = useMemo(
    () => (categoryFilter === 'all' ? null : getCategoryFilterIds(categoryFilter, categories)),
    [categoryFilter, categories]
  );

  const invPriceMap = useMemo(() => {
    const map = new Map<string, { costMinor: number; sellMinor: number }>();
    for (const inv of branchInventory) {
      map.set(`${inv.branchId}_${inv.productId}`, {
        costMinor: inv.costPriceMinor,
        sellMinor: inv.sellingPriceMinor,
      });
    }
    return map;
  }, [branchInventory]);

  const filteredSales = useMemo(() => {
    return sales.filter((s) => {
      if (s.saleStatus === 'cancelled') return false;
      if (branchFilter !== 'all' && s.branchId !== branchFilter) return false;
      if (cashierFilter !== 'all' && s.cashierId !== cashierFilter) return false;
      if (!saleMatchesPaymentFilter(s, paymentMethodFilter)) return false;
      if (statusFilter === 'healthy_completed' && s.saleStatus !== 'completed') return false;
      if (
        statusFilter === 'attention_flagged' &&
        s.saleStatus !== 'refunded' &&
        s.saleStatus !== 'partially_refunded'
      ) {
        return false;
      }
      if (statusFilter === 'pending_transit' && s.paymentStatus !== 'partial') return false;
      if (normalizedQuery) {
        const hay = `${s.transactionNumber} ${s.cashierName || ''} ${s.customerName || ''} ${getSalePaymentSearchText(s)}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      const d = timestampToDate(s.createdAt);
      return d >= range.start && d <= range.end;
    });
  }, [
    sales,
    branchFilter,
    cashierFilter,
    paymentMethodFilter,
    statusFilter,
    normalizedQuery,
    range,
  ]);

  const filteredRefunds = useMemo(() => {
    return refunds.filter((r) => {
      if (branchFilter !== 'all' && r.branchId !== branchFilter) return false;
      if (statusFilter === 'healthy_completed' && r.status !== 'processed' && r.status !== 'approved') {
        return false;
      }
      if (statusFilter === 'attention_flagged' && r.status !== 'rejected') return false;
      if (statusFilter === 'pending_transit' && r.status !== 'pending') return false;
      if (statusFilter === 'all' && r.status !== 'processed' && r.status !== 'approved') return false;
      if (normalizedQuery) {
        const hay = `${r.refundNumber} ${r.transactionNumber || ''} ${r.reason}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      const d = timestampToDate(r.createdAt);
      return d >= range.start && d <= range.end;
    });
  }, [refunds, branchFilter, statusFilter, normalizedQuery, range]);

  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      if (branchFilter !== 'all' && e.branchId !== branchFilter) return false;
      if (statusFilter === 'healthy_completed' && e.approvalStatus !== 'approved') return false;
      if (statusFilter === 'attention_flagged' && e.approvalStatus !== 'rejected') return false;
      if (statusFilter === 'pending_transit' && e.approvalStatus !== 'pending') return false;
      if (statusFilter === 'all' && e.approvalStatus !== 'approved') return false;
      if (normalizedQuery) {
        const hay = `${e.category} ${e.description} ${e.attachmentNote || ''}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      const d = e.expenseDate
        ? new Date(`${e.expenseDate}T12:00:00`)
        : timestampToDate(e.createdAt);
      return d >= range.start && d <= range.end;
    });
  }, [expenses, branchFilter, statusFilter, normalizedQuery, range]);

  const filteredInventory = useMemo(() => {
    return branchInventory.filter((inv) => {
      if (branchFilter !== 'all' && inv.branchId !== branchFilter) return false;
      const prod = productMap.get(inv.productId);
      if (!prod || !normalizeProduct(prod).trackInventory) return false;
      if (categoryFilterMatchIds && (!prod.categoryId || !categoryFilterMatchIds.has(prod.categoryId))) {
        return false;
      }
      if (statusFilter === 'healthy_completed' && inv.quantityAvailable <= inv.reorderLevel) {
        return false;
      }
      if (statusFilter === 'attention_flagged' && inv.quantityAvailable > inv.reorderLevel) {
        return false;
      }
      if (normalizedQuery) {
        const catName = prod.categoryId ? categoryMap.get(prod.categoryId) || '' : '';
        const hay = `${prod.name} ${prod.sku} ${prod.barcode || ''} ${catName}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [branchInventory, branchFilter, categoryFilterMatchIds, statusFilter, normalizedQuery, productMap, categoryMap]);

  const filteredMovements = useMemo(() => {
    return stockMovements.filter((m) => {
      if (branchFilter !== 'all' && m.branchId !== branchFilter) return false;
      const prod = productMap.get(m.productId);
      if (categoryFilterMatchIds && (!prod?.categoryId || !categoryFilterMatchIds.has(prod.categoryId))) {
        return false;
      }
      if (normalizedQuery) {
        const hay = `${prod?.name || ''} ${prod?.sku || ''} ${m.movementType} ${m.reason || ''}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      const d = timestampToDate(m.createdAt);
      return d >= range.start && d <= range.end;
    });
  }, [stockMovements, branchFilter, categoryFilterMatchIds, normalizedQuery, productMap, range]);

  const filteredTransfers = useMemo(() => {
    return stockTransfers.filter((tr) => {
      if (
        branchFilter !== 'all' &&
        tr.sourceBranchId !== branchFilter &&
        tr.destinationBranchId !== branchFilter
      ) {
        return false;
      }
      if (statusFilter === 'healthy_completed' && tr.status !== 'received') return false;
      if (
        statusFilter === 'attention_flagged' &&
        tr.status !== 'rejected' &&
        tr.status !== 'cancelled' &&
        tr.status !== 'partially_received'
      ) {
        return false;
      }
      if (
        statusFilter === 'pending_transit' &&
        !['draft', 'pending_approval', 'approved', 'dispatched', 'in_transit'].includes(tr.status)
      ) {
        return false;
      }
      if (normalizedQuery) {
        const src = branchMap.get(tr.sourceBranchId) || tr.sourceBranchId;
        const dst = branchMap.get(tr.destinationBranchId) || tr.destinationBranchId;
        const hay = `${tr.transferNumber} ${src} ${dst} ${tr.sourceLocation || ''} ${tr.destinationLocation || ''} ${tr.currentTransitLocation || ''} ${tr.dispatchCarrier || ''} ${tr.notes || ''} ${tr.status}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      const d = timestampToDate(tr.createdAt);
      return d >= range.start && d <= range.end;
    });
  }, [stockTransfers, branchFilter, statusFilter, normalizedQuery, branchMap, range]);

  const filteredPurchases = useMemo(() => {
    return purchases.filter((p) => {
      if (branchFilter !== 'all' && p.branchId !== branchFilter) return false;
      if (statusFilter === 'healthy_completed' && p.status !== 'received') return false;
      if (statusFilter === 'attention_flagged' && p.status !== 'rejected') return false;
      if (
        statusFilter === 'pending_transit' &&
        !['draft', 'pending_approval', 'approved'].includes(p.status)
      ) {
        return false;
      }
      if (normalizedQuery) {
        const hay = `${p.purchaseNumber} ${p.supplierName || ''} ${p.invoiceNumber || ''} ${p.status}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      const d = timestampToDate(p.createdAt);
      return d >= range.start && d <= range.end;
    });
  }, [purchases, branchFilter, statusFilter, normalizedQuery, range]);

  const filteredCashSessions = useMemo(() => {
    return cashSessions.filter((cs) => {
      if (branchFilter !== 'all' && cs.branchId !== branchFilter) return false;
      if (cashierFilter !== 'all' && cs.cashierId !== cashierFilter) return false;
      if (statusFilter === 'healthy_completed' && cs.status === 'open') return false;
      if (statusFilter === 'attention_flagged' && (cs.differenceMinor || 0) === 0) return false;
      if (statusFilter === 'pending_transit' && cs.status !== 'open') return false;
      if (normalizedQuery) {
        const hay = `${cs.cashierName || ''} ${cs.sessionId} ${cs.status}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      const d = timestampToDate(cs.openedAt);
      return d >= range.start && d <= range.end;
    });
  }, [cashSessions, branchFilter, cashierFilter, statusFilter, normalizedQuery, range]);

  const filteredAuditLogs = useMemo(() => {
    return auditLogs.filter((log) => {
      if (branchFilter !== 'all' && log.branchId && log.branchId !== branchFilter) return false;
      if (normalizedQuery) {
        const hay = `${log.action} ${log.resourceType} ${log.resourceId} ${log.details || ''} ${log.userEmail || ''}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      const d = timestampToDate(log.createdAt);
      return d >= range.start && d <= range.end;
    });
  }, [auditLogs, branchFilter, normalizedQuery, range]);

  const financialSummary = useMemo(() => {
    let grossSubtotalMinor = 0;
    let grossRevenueMinor = 0;
    let discountsMinor = 0;
    let taxMinor = 0;
    let cogsMinor = 0;
    let totalItemsSold = 0;

    for (const s of filteredSales) {
      grossSubtotalMinor += s.subtotalMinor || 0;
      grossRevenueMinor += s.totalMinor || 0;
      discountsMinor += s.discountMinor || 0;
      taxMinor += s.taxMinor || 0;
      cogsMinor += s.cogsMinor || 0;
      totalItemsSold += s.itemCount || 0;
    }

    const refundsMinor = filteredRefunds.reduce((sum, r) => sum + (r.refundTotalMinor || 0), 0);
    const expensesMinor = filteredExpenses.reduce((sum, e) => sum + (e.amountMinor || 0), 0);
    const netRevenueMinor = Math.max(0, grossRevenueMinor - refundsMinor);
    const grossProfitMinor = netRevenueMinor - taxMinor - cogsMinor;
    const netOperatingResultMinor = grossProfitMinor - expensesMinor;

    const aovMinor =
      filteredSales.length > 0 ? Math.round(grossRevenueMinor / filteredSales.length) : 0;
    const avgItemsPerSale =
      filteredSales.length > 0
        ? Math.round((totalItemsSold / filteredSales.length) * 10) / 10
        : 0;
    const discountRatePct =
      grossSubtotalMinor > 0
        ? Math.round((discountsMinor / grossSubtotalMinor) * 1000) / 10
        : 0;
    const refundRatePct =
      grossRevenueMinor > 0
        ? Math.round((refundsMinor / grossRevenueMinor) * 1000) / 10
        : 0;
    const netExTaxMinor = Math.max(0, netRevenueMinor - taxMinor);
    const grossMarginPct =
      netExTaxMinor > 0 ? Math.round((grossProfitMinor / netExTaxMinor) * 1000) / 10 : 0;
    const expenseRatioPct =
      netRevenueMinor > 0 ? Math.round((expensesMinor / netRevenueMinor) * 1000) / 10 : 0;
    const netMarginPct =
      netExTaxMinor > 0
        ? Math.round((netOperatingResultMinor / netExTaxMinor) * 1000) / 10
        : 0;

    return {
      salesCount: filteredSales.length,
      refundsCount: filteredRefunds.length,
      totalItemsSold,
      grossSubtotalMinor,
      grossRevenueMinor,
      discountsMinor,
      taxMinor,
      refundsMinor,
      netRevenueMinor,
      cogsMinor,
      grossProfitMinor,
      expensesMinor,
      netOperatingResultMinor,
      aovMinor,
      avgItemsPerSale,
      discountRatePct,
      refundRatePct,
      grossMarginPct,
      expenseRatioPct,
      netMarginPct,
    };
  }, [filteredSales, filteredRefunds, filteredExpenses]);

  // Previous-period baseline for period-over-period swings
  const prevFinancialSummary = useMemo(() => {
    let grossRevenueMinor = 0;
    let taxMinor = 0;
    let cogsMinor = 0;
    let salesCount = 0;
    for (const s of sales) {
      if (s.saleStatus === 'cancelled') continue;
      if (branchFilter !== 'all' && s.branchId !== branchFilter) continue;
      if (cashierFilter !== 'all' && s.cashierId !== cashierFilter) continue;
      if (!saleMatchesPaymentFilter(s, paymentMethodFilter)) continue;
      const d = timestampToDate(s.createdAt);
      if (d < prevRange.start || d > prevRange.end) continue;
      grossRevenueMinor += s.totalMinor || 0;
      taxMinor += s.taxMinor || 0;
      cogsMinor += s.cogsMinor || 0;
      salesCount += 1;
    }

    let refundsMinor = 0;
    for (const r of refunds) {
      if (branchFilter !== 'all' && r.branchId !== branchFilter) continue;
      if (r.status !== 'processed' && r.status !== 'approved') continue;
      const d = timestampToDate(r.createdAt);
      if (d < prevRange.start || d > prevRange.end) continue;
      refundsMinor += r.refundTotalMinor || 0;
    }

    let expensesMinor = 0;
    for (const e of expenses) {
      if (branchFilter !== 'all' && e.branchId !== branchFilter) continue;
      if (e.approvalStatus !== 'approved') continue;
      const d = e.expenseDate
        ? new Date(`${e.expenseDate}T12:00:00`)
        : timestampToDate(e.createdAt);
      if (d < prevRange.start || d > prevRange.end) continue;
      expensesMinor += e.amountMinor || 0;
    }

    const netRevenueMinor = Math.max(0, grossRevenueMinor - refundsMinor);
    const grossProfitMinor = netRevenueMinor - taxMinor - cogsMinor;
    const netOperatingResultMinor = grossProfitMinor - expensesMinor;
    const netExTaxMinor = Math.max(0, netRevenueMinor - taxMinor);
    const grossMarginPct =
      netExTaxMinor > 0 ? Math.round((grossProfitMinor / netExTaxMinor) * 1000) / 10 : 0;
    const aovMinor = salesCount > 0 ? Math.round(grossRevenueMinor / salesCount) : 0;

    return {
      salesCount,
      grossRevenueMinor,
      netRevenueMinor,
      grossProfitMinor,
      expensesMinor,
      netOperatingResultMinor,
      grossMarginPct,
      aovMinor,
    };
  }, [sales, refunds, expenses, branchFilter, cashierFilter, paymentMethodFilter, prevRange]);

  const paymentMethodAnalytics = useMemo(() => {
    const { rows, grandMinor } = aggregateSalePaymentMethods(filteredSales);
    return rows.map((row, idx) => ({
      ...row,
      amount: Number((row.amountMinor / 100).toFixed(2)),
      sharePct: grandMinor > 0 ? Math.round((row.amountMinor / grandMinor) * 1000) / 10 : 0,
      hex: CHART_COLORS[idx % CHART_COLORS.length],
    }));
  }, [filteredSales]);

  const timelineSeries = useMemo(() => {
    const diffDays = Math.max(
      1,
      Math.round((range.end.getTime() - range.start.getTime()) / (1000 * 60 * 60 * 24)) + 1
    );

    if (diffDays <= 2) {
      const buckets = new Map<
        number,
        {
          label: string;
          revenue: number;
          cogs: number;
          grossProfit: number;
          expenses: number;
          refunds: number;
          txCount: number;
        }
      >();
      for (let h = 0; h < 24; h += 2) {
        buckets.set(h, {
          label: `${String(h).padStart(2, '0')}:00`,
          revenue: 0,
          cogs: 0,
          grossProfit: 0,
          expenses: 0,
          refunds: 0,
          txCount: 0,
        });
      }
      for (const s of filteredSales) {
        const slot = Math.floor(timestampToDate(s.createdAt).getHours() / 2) * 2;
        const row = buckets.get(slot);
        if (row) {
          row.revenue += fromMinorUnits(s.totalMinor);
          row.cogs += fromMinorUnits(s.cogsMinor);
          row.grossProfit += fromMinorUnits(s.totalMinor - s.taxMinor - s.cogsMinor);
          row.txCount += 1;
        }
      }
      for (const r of filteredRefunds) {
        const slot = Math.floor(timestampToDate(r.createdAt).getHours() / 2) * 2;
        const row = buckets.get(slot);
        if (row) row.refunds += fromMinorUnits(r.refundTotalMinor);
      }
      for (const ex of filteredExpenses) {
        const slot = Math.floor(timestampToDate(ex.createdAt).getHours() / 2) * 2;
        const row = buckets.get(slot);
        if (row) row.expenses += fromMinorUnits(ex.amountMinor);
      }
      return Array.from(buckets.values()).map((row) => ({
        ...row,
        netSwing: Number((row.grossProfit - row.expenses).toFixed(2)),
        marginPct:
          row.revenue > 0 ? Math.round((row.grossProfit / row.revenue) * 1000) / 10 : 0,
      }));
    }

    const totalDays = Math.min(diffDays, 45);
    const cursor = new Date(range.end);
    cursor.setHours(0, 0, 0, 0);
    cursor.setDate(cursor.getDate() - (totalDays - 1));

    const map = new Map<
      string,
      {
        label: string;
        revenue: number;
        cogs: number;
        grossProfit: number;
        expenses: number;
        refunds: number;
        txCount: number;
      }
    >();

    for (let i = 0; i < totalDays; i++) {
      const d = new Date(cursor);
      d.setDate(cursor.getDate() + i);
      const key = getDateKey(d);
      map.set(key, {
        label: key.slice(5),
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        expenses: 0,
        refunds: 0,
        txCount: 0,
      });
    }

    for (const s of filteredSales) {
      const key = getDateKey(timestampToDate(s.createdAt));
      const row = map.get(key);
      if (row) {
        row.revenue += fromMinorUnits(s.totalMinor);
        row.cogs += fromMinorUnits(s.cogsMinor);
        row.grossProfit += fromMinorUnits(s.totalMinor - s.taxMinor - s.cogsMinor);
        row.txCount += 1;
      }
    }
    for (const r of filteredRefunds) {
      const key = getDateKey(timestampToDate(r.createdAt));
      const row = map.get(key);
      if (row) row.refunds += fromMinorUnits(r.refundTotalMinor);
    }
    for (const ex of filteredExpenses) {
      const key = ex.expenseDate || getDateKey(timestampToDate(ex.createdAt));
      const row = map.get(key);
      if (row) row.expenses += fromMinorUnits(ex.amountMinor);
    }

    return Array.from(map.values()).map((row) => ({
      ...row,
      netSwing: Number((row.grossProfit - row.expenses).toFixed(2)),
      marginPct:
        row.revenue > 0 ? Math.round((row.grossProfit / row.revenue) * 1000) / 10 : 0,
    }));
  }, [filteredSales, filteredRefunds, filteredExpenses, range]);

  const hourlyTrafficData = useMemo(() => {
    const hours = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      label: `${String(h).padStart(2, '0')}h`,
      txCount: 0,
      revenue: 0,
    }));
    for (const s of filteredSales) {
      const h = timestampToDate(s.createdAt).getHours();
      hours[h].txCount += 1;
      hours[h].revenue += fromMinorUnits(s.totalMinor);
    }
    return hours.filter((h) => (h.hour >= 7 && h.hour <= 21) || h.txCount > 0);
  }, [filteredSales]);

  const productSalesVelocity = useMemo(() => {
    const map = new Map<
      string,
      {
        productId: string;
        name: string;
        sku: string;
        categoryName: string;
        unitsSold: number;
        estRevenueMinor: number;
        estCogsMinor: number;
        estProfitMinor: number;
      }
    >();

    for (const m of filteredMovements) {
      if (m.movementType !== 'sale') continue;
      const prod = productMap.get(m.productId);
      if (!prod) continue;
      const units = Math.abs(m.quantity);
      if (units <= 0) continue;

      const branchPrice = invPriceMap.get(`${m.branchId}_${m.productId}`);
      const sellMinor = branchPrice?.sellMinor ?? prod.sellingPriceMinor;
      const costMinor = branchPrice?.costMinor ?? prod.costPriceMinor;
      const rev = units * sellMinor;
      const cogs = units * costMinor;

      const existing = map.get(m.productId) || {
        productId: m.productId,
        name: prod.name,
        sku: prod.sku,
        categoryName: prod.categoryId
          ? categoryMap.get(prod.categoryId) || 'Uncategorized'
          : 'Uncategorized',
        unitsSold: 0,
        estRevenueMinor: 0,
        estCogsMinor: 0,
        estProfitMinor: 0,
      };
      existing.unitsSold += units;
      existing.estRevenueMinor += rev;
      existing.estCogsMinor += cogs;
      existing.estProfitMinor += rev - cogs;
      map.set(m.productId, existing);
    }

    return Array.from(map.values()).sort(
      (a, b) => b.estRevenueMinor - a.estRevenueMinor || b.unitsSold - a.unitsSold
    );
  }, [filteredMovements, productMap, invPriceMap, categoryMap]);

  const slowMovingInventory = useMemo(() => {
    const soldIds = new Set(productSalesVelocity.map((p) => p.productId));
    return filteredInventory
      .filter((inv) => inv.quantityAvailable > 0 && !soldIds.has(inv.productId))
      .map((inv) => {
        const prod = productMap.get(inv.productId);
        return {
          inventoryId: inv.inventoryId,
          productId: inv.productId,
          name: prod?.name || inv.productId,
          sku: prod?.sku || '—',
          categoryName: prod?.categoryId
            ? categoryMap.get(prod.categoryId) || 'Uncategorized'
            : 'Uncategorized',
          branchLabel: branchMap.get(inv.branchId) || inv.branchId,
          quantityAvailable: inv.quantityAvailable,
          tiedCapitalMinor: inv.quantityAvailable * inv.costPriceMinor,
          retailPotentialMinor: inv.quantityAvailable * inv.sellingPriceMinor,
        };
      })
      .sort((a, b) => b.tiedCapitalMinor - a.tiedCapitalMinor)
      .slice(0, 30);
  }, [filteredInventory, productSalesVelocity, productMap, categoryMap, branchMap]);

  const categorySalesBreakdown = useMemo(() => {
    const map = new Map<string, { name: string; units: number; revenueMinor: number }>();
    let totalRev = 0;
    for (const row of productSalesVelocity) {
      totalRev += row.estRevenueMinor;
      const entry = map.get(row.categoryName) || {
        name: row.categoryName,
        units: 0,
        revenueMinor: 0,
      };
      entry.units += row.unitsSold;
      entry.revenueMinor += row.estRevenueMinor;
      map.set(row.categoryName, entry);
    }
    return Array.from(map.values())
      .map((c, idx) => ({
        ...c,
        revenue: fromMinorUnits(c.revenueMinor),
        sharePct: totalRev > 0 ? Math.round((c.revenueMinor / totalRev) * 1000) / 10 : 0,
        hex: CHART_COLORS[idx % CHART_COLORS.length],
      }))
      .sort((a, b) => b.revenueMinor - a.revenueMinor);
  }, [productSalesVelocity]);

  const inventoryValuation = useMemo(() => {
    let totalUnits = 0;
    let costValueMinor = 0;
    let retailValueMinor = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let healthyCount = 0;

    for (const inv of filteredInventory) {
      const prod = productMap.get(inv.productId);
      if (prod && !normalizeProduct(prod).trackInventory) continue;
      const qty = inv.quantityAvailable;
      totalUnits += qty;
      costValueMinor += Math.max(0, qty) * inv.costPriceMinor;
      retailValueMinor += Math.max(0, qty) * inv.sellingPriceMinor;
      if (qty <= 0) {
        outOfStockCount += 1;
        lowStockCount += 1;
      } else if (qty <= inv.reorderLevel) {
        lowStockCount += 1;
      } else {
        healthyCount += 1;
      }
    }

    const projectedProfitMinor = retailValueMinor - costValueMinor;
    const avgMarkupPct =
      costValueMinor > 0 ? Math.round((projectedProfitMinor / costValueMinor) * 1000) / 10 : 0;

    return {
      totalSkus: filteredInventory.length,
      totalUnits,
      costValueMinor,
      retailValueMinor,
      projectedProfitMinor,
      avgMarkupPct,
      lowStockCount,
      outOfStockCount,
      healthyCount,
    };
  }, [filteredInventory, productMap]);

  const inventoryByCategoryChart = useMemo(() => {
    const map = new Map<
      string,
      { name: string; costMinor: number; retailMinor: number; units: number }
    >();
    for (const inv of filteredInventory) {
      const prod = productMap.get(inv.productId);
      const catName = prod?.categoryId
        ? categoryMap.get(prod.categoryId) || 'Uncategorized'
        : 'Uncategorized';
      const entry = map.get(catName) || {
        name: catName,
        costMinor: 0,
        retailMinor: 0,
        units: 0,
      };
      const qty = Math.max(0, inv.quantityAvailable);
      entry.units += qty;
      entry.costMinor += qty * inv.costPriceMinor;
      entry.retailMinor += qty * inv.sellingPriceMinor;
      map.set(catName, entry);
    }
    return Array.from(map.values())
      .map((c) => ({
        name: c.name,
        costValue: fromMinorUnits(c.costMinor),
        retailValue: fromMinorUnits(c.retailMinor),
        units: c.units,
      }))
      .sort((a, b) => b.retailValue - a.retailValue)
      .slice(0, 8);
  }, [filteredInventory, productMap, categoryMap]);

  const stockMovementSummary = useMemo(() => {
    const map = new Map<string, { type: string; label: string; events: number; netUnits: number }>();
    const LABELS: Record<string, string> = {
      sale: 'POS Sales',
      purchase_receipt: 'Goods Received (PO)',
      adjustment_add: 'Stock Added',
      adjustment_reduce: 'Stock Reduced',
      stock_count: 'Physical Stock Count',
      damaged: 'Damaged Write-off',
      expired: 'Expired Write-off',
      transfer_in: 'Branch Transfer In',
      transfer_out: 'Branch Transfer Out',
      refund_restock: 'Customer Return Restock',
      refund_damaged: 'Damaged Customer Return',
    };
    for (const m of filteredMovements) {
      const entry = map.get(m.movementType) || {
        type: m.movementType,
        label: LABELS[m.movementType] || m.movementType.replace('_', ' '),
        events: 0,
        netUnits: 0,
      };
      entry.events += 1;
      entry.netUnits += m.quantity;
      map.set(m.movementType, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.events - a.events);
  }, [filteredMovements]);

  const expenseByCategory = useMemo(() => {
    const map = new Map<string, { category: string; count: number; amountMinor: number }>();
    let totalMinor = 0;
    for (const ex of filteredExpenses) {
      totalMinor += ex.amountMinor;
      const cat = ex.category || 'General';
      const entry = map.get(cat) || { category: cat, count: 0, amountMinor: 0 };
      entry.count += 1;
      entry.amountMinor += ex.amountMinor;
      map.set(cat, entry);
    }
    return Array.from(map.values())
      .map((row, idx) => ({
        ...row,
        amount: fromMinorUnits(row.amountMinor),
        sharePct: totalMinor > 0 ? Math.round((row.amountMinor / totalMinor) * 1000) / 10 : 0,
        hex: CHART_COLORS[idx % CHART_COLORS.length],
      }))
      .sort((a, b) => b.amountMinor - a.amountMinor);
  }, [filteredExpenses]);

  const branchPerformance = useMemo(() => {
    return authorizedBranches.map((b) => {
      const bSales = filteredSales.filter((s) => s.branchId === b.branchId);
      const bRefunds = filteredRefunds.filter((r) => r.branchId === b.branchId);
      const bExpenses = filteredExpenses.filter((e) => e.branchId === b.branchId);
      const rev = bSales.reduce((sum, s) => sum + s.totalMinor, 0);
      const tax = bSales.reduce((sum, s) => sum + s.taxMinor, 0);
      const ref = bRefunds.reduce((sum, r) => sum + r.refundTotalMinor, 0);
      const cogs = bSales.reduce((sum, s) => sum + s.cogsMinor, 0);
      const exp = bExpenses.reduce((sum, e) => sum + e.amountMinor, 0);
      const netRev = Math.max(0, rev - ref);
      const grossProfit = netRev - tax - cogs;
      const netOperating = grossProfit - exp;
      const avgBasketMinor = bSales.length > 0 ? Math.round(rev / bSales.length) : 0;
      const marginPct =
        netRev - tax > 0 ? Math.round((grossProfit / (netRev - tax)) * 1000) / 10 : 0;

      return {
        branchId: b.branchId,
        branchCode: b.branchName,
        branchName: b.branchName,
        txCount: bSales.length,
        avgBasketMinor,
        netRevenueMinor: netRev,
        netRevenue: fromMinorUnits(netRev),
        grossProfit: fromMinorUnits(grossProfit),
        taxMinor: tax,
        cogsMinor: cogs,
        grossProfitMinor: grossProfit,
        marginPct,
        expensesMinor: exp,
        netOperatingMinor: netOperating,
      };
    });
  }, [authorizedBranches, filteredSales, filteredRefunds, filteredExpenses]);

  const cashierPerformance = useMemo(() => {
    const map = new Map<
      string,
      {
        uid: string;
        name: string;
        count: number;
        itemsSold: number;
        totalMinor: number;
        discountsMinor: number;
        shiftsClosed: number;
        varianceMinor: number;
      }
    >();

    for (const s of filteredSales) {
      const curr = map.get(s.cashierId) || {
        uid: s.cashierId,
        name: s.cashierName || s.cashierId,
        count: 0,
        itemsSold: 0,
        totalMinor: 0,
        discountsMinor: 0,
        shiftsClosed: 0,
        varianceMinor: 0,
      };
      curr.count += 1;
      curr.itemsSold += s.itemCount || 0;
      curr.totalMinor += s.totalMinor;
      curr.discountsMinor += s.discountMinor || 0;
      map.set(s.cashierId, curr);
    }

    for (const cs of filteredCashSessions) {
      if (cs.status === 'open') continue;
      const curr = map.get(cs.cashierId) || {
        uid: cs.cashierId,
        name: cs.cashierName || cs.cashierId,
        count: 0,
        itemsSold: 0,
        totalMinor: 0,
        discountsMinor: 0,
        shiftsClosed: 0,
        varianceMinor: 0,
      };
      curr.shiftsClosed += 1;
      curr.varianceMinor += cs.differenceMinor || 0;
      map.set(cs.cashierId, curr);
    }

    return Array.from(map.values()).sort((a, b) => b.totalMinor - a.totalMinor);
  }, [filteredSales, filteredCashSessions]);

  const procurementAnalytics = useMemo(() => {
    let totalPoValueMinor = 0;
    let receivedValueMinor = 0;
    let pendingCount = 0;
    const bySupplier = new Map<string, { name: string; count: number; totalMinor: number }>();

    for (const po of filteredPurchases) {
      totalPoValueMinor += po.totalMinor || 0;
      if (po.status === 'received') receivedValueMinor += po.totalMinor || 0;
      if (po.status === 'pending_approval' || po.status === 'approved') pendingCount += 1;
      const sName = po.supplierName || po.supplierId;
      const entry = bySupplier.get(po.supplierId) || { name: sName, count: 0, totalMinor: 0 };
      entry.count += 1;
      entry.totalMinor += po.totalMinor || 0;
      bySupplier.set(po.supplierId, entry);
    }

    return {
      totalCount: filteredPurchases.length,
      pendingCount,
      totalPoValueMinor,
      receivedValueMinor,
      topSuppliers: Array.from(bySupplier.values())
        .sort((a, b) => b.totalMinor - a.totalMinor)
        .slice(0, 6),
    };
  }, [filteredPurchases]);

  const filteredCustomers = useMemo(() => {
    return customers
      .filter((c) => {
        if (branchFilter !== 'all' && c.branchId !== branchFilter) return false;
        if (normalizedQuery) {
          const hay = `${c.fullName} ${c.phone || ''} ${c.email || ''}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      })
      .sort((a, b) => b.totalPurchasesMinor - a.totalPurchasesMinor);
  }, [customers, branchFilter, normalizedQuery]);

  const arAgingReport = useMemo(() => {
    const branchSalesList =
      branchFilter === 'all' ? sales : sales.filter((s) => s.branchId === branchFilter);
    return computeArAgingReport({
      customers: filteredCustomers,
      sales: branchSalesList,
    });
  }, [filteredCustomers, sales, branchFilter]);

  const apAgingReport = useMemo(() => {
    const branchPurchasesList =
      branchFilter === 'all'
        ? purchases
        : purchases.filter((p) => p.branchId === branchFilter);
    return computeApAgingReport({
      purchases: branchPurchasesList,
      suppliers,
    });
  }, [purchases, suppliers, branchFilter]);

  const transferStats = useMemo(() => {
    const inTransit = filteredTransfers.filter((t) =>
      ['pending_approval', 'approved', 'dispatched', 'in_transit'].includes(t.status)
    ).length;
    const received = filteredTransfers.filter((t) => t.status === 'received').length;
    return {
      total: filteredTransfers.length,
      inTransit,
      received,
    };
  }, [filteredTransfers]);

  const customBuiltReport = useMemo(() => {
    const schema = CUSTOM_DATASET_SCHEMAS[customDataset];
    const activeCols = schema.columns.filter((c) => customColumns.includes(c.key));
    const effectiveCols = activeCols.length > 0 ? activeCols : schema.columns.slice(0, 5);

    type RowRecord = Record<string, { display: string | number; sortValue: string | number }>;
    const rawRows: RowRecord[] = [];

    if (customDataset === 'sales') {
      for (const s of filteredSales) {
        rawRows.push({
          transactionNumber: { display: s.transactionNumber, sortValue: s.transactionNumber },
          branch: { display: branchMap.get(s.branchId) || s.branchId, sortValue: s.branchId },
          cashier: { display: s.cashierName || s.cashierId, sortValue: s.cashierName || s.cashierId },
          customer: { display: s.customerName || 'Walk-in', sortValue: s.customerName || 'Walk-in' },
          paymentMethod: (() => {
            const summary = formatSalePaymentSummary(s);
            return { display: summary, sortValue: summary };
          })(),
          itemCount: { display: s.itemCount || 0, sortValue: s.itemCount || 0 },
          discount: { display: (s.discountMinor / 100).toFixed(2), sortValue: s.discountMinor },
          tax: { display: (s.taxMinor / 100).toFixed(2), sortValue: s.taxMinor },
          total: { display: (s.totalMinor / 100).toFixed(2), sortValue: s.totalMinor },
          status: { display: s.saleStatus, sortValue: s.saleStatus },
          date: { display: formatDateTime(s.createdAt), sortValue: timestampToDate(s.createdAt).getTime() },
        });
      }
    } else if (customDataset === 'inventory') {
      for (const inv of branchInventory) {
        if (branchFilter !== 'all' && inv.branchId !== branchFilter) continue;
        const prod = productMap.get(inv.productId);
        if (categoryFilterMatchIds && (!prod?.categoryId || !categoryFilterMatchIds.has(prod.categoryId))) {
          continue;
        }
        const costVal = inv.quantityAvailable * inv.costPriceMinor;
        const retailVal = inv.quantityAvailable * inv.sellingPriceMinor;
        rawRows.push({
          branch: { display: branchMap.get(inv.branchId) || inv.branchId, sortValue: inv.branchId },
          product: { display: prod?.name || inv.productId, sortValue: prod?.name || inv.productId },
          sku: { display: prod?.sku || '—', sortValue: prod?.sku || '' },
          category: { display: prod?.categoryId ? categoryMap.get(prod.categoryId) || '—' : '—', sortValue: prod?.categoryId || '' },
          qty: { display: inv.quantityAvailable, sortValue: inv.quantityAvailable },
          reorder: { display: inv.reorderLevel, sortValue: inv.reorderLevel },
          costValue: { display: (costVal / 100).toFixed(2), sortValue: costVal },
          retailValue: { display: (retailVal / 100).toFixed(2), sortValue: retailVal },
        });
      }
    } else if (customDataset === 'expenses') {
      for (const ex of expenses) {
        if (branchFilter !== 'all' && ex.branchId !== branchFilter) continue;
        const d = timestampToDate(ex.createdAt);
        if (d < range.start || d > range.end) continue;
        rawRows.push({
          branch: { display: branchMap.get(ex.branchId) || ex.branchId, sortValue: ex.branchId },
          title: { display: ex.description, sortValue: ex.description },
          category: { display: ex.category, sortValue: ex.category },
          paymentMethod: { display: ex.expenseDate, sortValue: ex.expenseDate },
          amount: { display: (ex.amountMinor / 100).toFixed(2), sortValue: ex.amountMinor },
          status: { display: ex.approvalStatus, sortValue: ex.approvalStatus },
          date: { display: formatDateTime(ex.createdAt), sortValue: d.getTime() },
        });
      }
    } else if (customDataset === 'customers') {
      for (const c of filteredCustomers) {
        rawRows.push({
          fullName: { display: c.fullName, sortValue: c.fullName },
          phone: { display: c.phone || '—', sortValue: c.phone || '' },
          email: { display: c.email || '—', sortValue: c.email || '' },
          branch: { display: branchMap.get(c.branchId) || c.branchId, sortValue: c.branchId },
          txCount: { display: c.transactionCount, sortValue: c.transactionCount },
          totalSpend: { display: (c.totalPurchasesMinor / 100).toFixed(2), sortValue: c.totalPurchasesMinor },
        });
      }
    } else if (customDataset === 'batches') {
      for (const b of stockBatches) {
        if (branchFilter !== 'all' && b.branchId !== branchFilter) continue;
        const cls = getBatchExpiryClassification(b.expiryDate);
        const val = b.quantityRemaining * b.costPriceMinor;
        rawRows.push({
          product: { display: b.productName, sortValue: b.productName },
          sku: { display: b.sku || '—', sortValue: b.sku || '' },
          batchNumber: { display: b.batchNumber, sortValue: b.batchNumber },
          expiryDate: { display: b.expiryDate, sortValue: b.expiryDate },
          health: { display: b.status === 'active' ? cls.label : b.status, sortValue: cls.daysRemaining },
          qtyRemaining: { display: b.quantityRemaining, sortValue: b.quantityRemaining },
          costValue: { display: (val / 100).toFixed(2), sortValue: val },
        });
      }
    } else if (customDataset === 'payroll') {
      for (const pr of payrollRuns) {
        rawRows.push({
          periodLabel: { display: pr.periodLabel, sortValue: pr.periodLabel },
          payDate: { display: pr.payDate, sortValue: pr.payDate },
          employees: { display: pr.employeeCount, sortValue: pr.employeeCount },
          grossPay: { display: (pr.totalGrossMinor / 100).toFixed(2), sortValue: pr.totalGrossMinor },
          ssnitEmployee: { display: (pr.totalSsnitEmployeeMinor / 100).toFixed(2), sortValue: pr.totalSsnitEmployeeMinor },
          ssnitEmployer: { display: (pr.totalSsnitEmployerMinor / 100).toFixed(2), sortValue: pr.totalSsnitEmployerMinor },
          paye: { display: (pr.totalPayeMinor / 100).toFixed(2), sortValue: pr.totalPayeMinor },
          netPay: { display: (pr.totalNetPayMinor / 100).toFixed(2), sortValue: pr.totalNetPayMinor },
          status: { display: pr.status, sortValue: pr.status },
        });
      }
    }

    const sortKey = effectiveCols.some((c) => c.key === customSortBy)
      ? customSortBy
      : effectiveCols[0]?.key;

    const sorted = [...rawRows].sort((a, b) => {
      if (!sortKey) return 0;
      const av = a[sortKey]?.sortValue ?? '';
      const bv = b[sortKey]?.sortValue ?? '';
      let cmp = 0;
      if (typeof av === 'number' && typeof bv === 'number') {
        cmp = av - bv;
      } else {
        cmp = String(av).localeCompare(String(bv));
      }
      return customSortDir === 'asc' ? cmp : -cmp;
    });

    return {
      title: `${schema.label} — Custom Report`,
      columns: effectiveCols,
      rows: sorted.map((r) => effectiveCols.map((c) => r[c.key]?.display ?? '—')),
    };
  }, [
    customDataset,
    customColumns,
    customSortBy,
    customSortDir,
    filteredSales,
    branchInventory,
    branchFilter,
    categoryFilterMatchIds,
    productMap,
    categoryMap,
    branchMap,
    expenses,
    range,
    filteredCustomers,
    stockBatches,
    payrollRuns,
  ]);

  const handleCustomDatasetChange = (next: CustomReportDataset) => {
    setCustomDataset(next);
    const cols = CUSTOM_DATASET_SCHEMAS[next].columns;
    setCustomColumns(cols.slice(0, 6).map((c) => c.key));
    setCustomSortBy(cols[0]?.key || '');
  };

  const handleSaveCustomTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !customTemplateName.trim()) return;
    setSavingTemplate(true);
    try {
      await saveCustomReportTemplate({
        organizationId: organization.organizationId,
        name: customTemplateName.trim(),
        dataset: customDataset,
        selectedColumns: customColumns,
        sortBy: customSortBy || undefined,
        sortDirection: customSortDir,
      });
      setCustomTemplateName('');
      notify('success', 'Report Template Saved', 'Available anytime from your Saved Templates list.');
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save template.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const getExportTableData = (): {
    filename: string;
    title: string;
    headers: string[];
    rows: Array<Array<string | number>>;
  } => {
    if (tab === 'overview') {
      return {
        filename: `executive_overview_${getDateKey()}`,
        title: 'Executive Cross-Application Report',
        headers: [
          'Branch',
          'Sales Count',
          `Avg Basket (${currencyCode})`,
          `Net Revenue (${currencyCode})`,
          `Gross Profit (${currencyCode})`,
          'Margin %',
          `Expenses (${currencyCode})`,
          `Net Operating (${currencyCode})`,
        ],
        rows: branchPerformance.map((bp) => [
          bp.branchName,
          bp.txCount,
          (bp.avgBasketMinor / 100).toFixed(2),
          (bp.netRevenueMinor / 100).toFixed(2),
          (bp.grossProfitMinor / 100).toFixed(2),
          `${bp.marginPct}%`,
          (bp.expensesMinor / 100).toFixed(2),
          (bp.netOperatingMinor / 100).toFixed(2),
        ]),
      };
    }
    if (tab === 'sales') {
      return {
        filename: `sales_report_${getDateKey()}`,
        title: 'Sales, Tax & Customer Analytical Report',
        headers: [
          'Receipt #',
          'Branch',
          'Cashier',
          'Customer',
          'Items',
          'Method',
          'Status',
          `Discount (${currencyCode})`,
          `Tax (${currencyCode})`,
          `Total (${currencyCode})`,
          'Date',
        ],
        rows: filteredSales.map((s) => [
          s.transactionNumber,
          branchMap.get(s.branchId) || s.branchId,
          s.cashierName || s.cashierId,
          s.customerName || 'Walk-in',
          s.itemCount || 0,
          (() => {
            const summary = formatSalePaymentSummary(s);
            const breakdown = getSalePaymentBreakdown(s);
            if (breakdown.length <= 1) return summary;
            const detail = breakdown
              .map(
                (e) =>
                  `${formatPaymentMethodLabel(e.method)}: ${(e.amountMinor / 100).toFixed(2)}`
              )
              .join(', ');
            return `${summary} (${detail})`;
          })(),
          s.saleStatus,
          (s.discountMinor / 100).toFixed(2),
          (s.taxMinor / 100).toFixed(2),
          (s.totalMinor / 100).toFixed(2),
          formatDateTime(s.createdAt),
        ]),
      };
    }
    if (tab === 'products') {
      return {
        filename: `product_velocity_${getDateKey()}`,
        title: 'Product Velocity & Category Margin Report',
        headers: [
          'Product',
          'SKU',
          'Category',
          'Units Sold',
          `Est. Revenue (${currencyCode})`,
          `Est. COGS (${currencyCode})`,
          `Est. Profit (${currencyCode})`,
          'Margin %',
        ],
        rows: productSalesVelocity.map((p) => {
          const marginPct =
            p.estRevenueMinor > 0
              ? Math.round((p.estProfitMinor / p.estRevenueMinor) * 1000) / 10
              : 0;
          return [
            p.name,
            p.sku,
            p.categoryName,
            p.unitsSold,
            (p.estRevenueMinor / 100).toFixed(2),
            (p.estCogsMinor / 100).toFixed(2),
            (p.estProfitMinor / 100).toFixed(2),
            `${marginPct}%`,
          ];
        }),
      };
    }
    if (tab === 'inventory') {
      return {
        filename: `inventory_valuation_${getDateKey()}`,
        title: 'Inventory Valuation, Stock Health & Transfers Report',
        headers: [
          'Branch',
          'Zone / Bin',
          'Product',
          'SKU',
          'Category',
          'Available Qty',
          'Reorder Level',
          `Cost Value (${currencyCode})`,
          `Retail Value (${currencyCode})`,
          `Potential Profit (${currencyCode})`,
        ],
        rows: filteredInventory.map((inv) => {
          const prod = productMap.get(inv.productId);
          const costVal = inv.quantityAvailable * inv.costPriceMinor;
          const retailVal = inv.quantityAvailable * inv.sellingPriceMinor;
          return [
            branchMap.get(inv.branchId) || inv.branchId,
            inv.storageLocation || '—',
            prod?.name || inv.productId,
            prod?.sku || '—',
            prod?.categoryId ? categoryMap.get(prod.categoryId) || '—' : '—',
            inv.quantityAvailable,
            inv.reorderLevel,
            (costVal / 100).toFixed(2),
            (retailVal / 100).toFixed(2),
            ((retailVal - costVal) / 100).toFixed(2),
          ];
        }),
      };
    }
    if (tab === 'financial') {
      return {
        filename: `financial_statement_${getDateKey()}`,
        title: 'Profit, Loss & Cash Report',
        headers: ['Line Item', `Amount (${currencyCode})`, 'Share / Margin'],
        rows: [
          ['Gross Sales Revenue', (financialSummary.grossRevenueMinor / 100).toFixed(2), '100.0%'],
          [
            'Sales Discounts Granted',
            (financialSummary.discountsMinor / 100).toFixed(2),
            `${financialSummary.discountRatePct}% of subtotal`,
          ],
          [
            'Processed Customer Refunds',
            (-financialSummary.refundsMinor / 100).toFixed(2),
            `${financialSummary.refundRatePct}% refund rate`,
          ],
          ['Net Sales Revenue', (financialSummary.netRevenueMinor / 100).toFixed(2), '—'],
          [
            `Tax Liability (${taxLabel}${taxInclusive ? ' Incl.' : ''})`,
            (-financialSummary.taxMinor / 100).toFixed(2),
            '—',
          ],
          ['Cost of Goods Sold (COGS)', (-financialSummary.cogsMinor / 100).toFixed(2), '—'],
          [
            'Gross Profit (Net − Tax − COGS)',
            (financialSummary.grossProfitMinor / 100).toFixed(2),
            `${financialSummary.grossMarginPct}% gross margin`,
          ],
          [
            'Approved Operating Expenses',
            (-financialSummary.expensesMinor / 100).toFixed(2),
            `${financialSummary.expenseRatioPct}% of net sales`,
          ],
          [
            'Net Operating Result',
            (financialSummary.netOperatingResultMinor / 100).toFixed(2),
            `${financialSummary.netMarginPct}% net margin`,
          ],
        ],
      };
    }
    if (tab === 'aging') {
      const rows: Array<Array<string | number>> = [
        ...arAgingReport.rows.map((r) => [
          'Receivable (AR)',
          r.customerName,
          branchMap.get(r.branchId) || r.branchId,
          (r.buckets.current0To30Minor / 100).toFixed(2),
          (r.buckets.days31To60Minor / 100).toFixed(2),
          (r.buckets.days61To90Minor / 100).toFixed(2),
          (r.buckets.days90PlusMinor / 100).toFixed(2),
          (r.buckets.totalMinor / 100).toFixed(2),
          `${r.buckets.oldestDays}d`,
        ]),
        ...apAgingReport.rows.map((r) => [
          'Payable (AP)',
          r.supplierName,
          r.nearestDueDate ? `Due ${r.nearestDueDate}` : 'PO Terms',
          (r.buckets.current0To30Minor / 100).toFixed(2),
          (r.buckets.days31To60Minor / 100).toFixed(2),
          (r.buckets.days61To90Minor / 100).toFixed(2),
          (r.buckets.days90PlusMinor / 100).toFixed(2),
          (r.buckets.totalMinor / 100).toFixed(2),
          `${r.buckets.oldestDays}d`,
        ]),
      ];
      return {
        filename: `ar_ap_aging_${getDateKey()}`,
        title: 'Accounts Receivable & Payable Aging Report',
        headers: [
          'Ledger',
          'Counterparty',
          'Reference / Branch',
          `0-30 Days (${currencyCode})`,
          `31-60 Days (${currencyCode})`,
          `61-90 Days (${currencyCode})`,
          `90+ Days (${currencyCode})`,
          `Total (${currencyCode})`,
          'Oldest Age',
        ],
        rows,
      };
    }
    if (tab === 'custom') {
      return {
        filename: `custom_${customDataset}_report_${getDateKey()}`,
        title: customBuiltReport.title,
        headers: customBuiltReport.columns.map((c) => c.label),
        rows: customBuiltReport.rows,
      };
    }
    return {
      filename: `operations_procurement_audit_${getDateKey()}`,
      title: 'Branch Operations, Procurement & Audit Report',
      headers: [
        'PO Number',
        'Branch',
        'Supplier',
        'Status',
        `Total (${currencyCode})`,
        `Paid (${currencyCode})`,
        'Date',
      ],
      rows: filteredPurchases.map((po) => [
        po.purchaseNumber,
        branchMap.get(po.branchId) || po.branchId,
        po.supplierName || po.supplierId,
        po.status,
        (po.totalMinor / 100).toFixed(2),
        (po.paidMinor / 100).toFixed(2),
        formatDateTime(po.createdAt),
      ]),
    };
  };

  const handleExportCsv = async () => {
    if (!canExport) return;
    const dataset = getExportTableData();
    if (dataset.rows.length === 0) {
      notify('info', 'Nothing to Export', 'No records match the current filters.');
      return;
    }
    setExporting(true);
    try {
      const csvText = await apiRequest<string>('/api/reports/export-csv', {
        method: 'POST',
        body: JSON.stringify({
          filename: dataset.filename,
          headers: dataset.headers,
          rows: dataset.rows,
        }),
      });
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${dataset.filename}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      notify('success', 'CSV Downloaded', `${dataset.filename}.csv exported.`);
    } catch (err) {
      if (isBackendFallbackError(err)) {
        downloadCsvFile(dataset.filename, dataset.headers, dataset.rows);
        notify('success', 'CSV Downloaded', `${dataset.filename}.csv exported.`);
      } else {
        notify('error', 'Export Failed', err instanceof Error ? err.message : 'Unable to export CSV.');
      }
    } finally {
      setExporting(false);
    }
  };

  const buildReportDocument = (): PrintDocumentPayload => {
    const dataset = getExportTableData();
    const branchLabel =
      branchFilter === 'all'
        ? 'All Authorized Branches'
        : branchMap.get(branchFilter) || branchFilter;
    const rangeSubtitle = `Range: ${range.start.toLocaleDateString()} to ${range.end.toLocaleDateString()}`;

    let summaryItems: Array<{ label: string; value: string }> = [];
    if (tab === 'overview') {
      summaryItems = [
        { label: 'Net Revenue', value: formatMoney(financialSummary.netRevenueMinor, currency) },
        {
          label: 'Gross Profit',
          value: `${formatMoney(financialSummary.grossProfitMinor, currency)} (${financialSummary.grossMarginPct}%)`,
        },
        { label: 'Net Operating', value: formatMoney(financialSummary.netOperatingResultMinor, currency) },
        { label: 'Stock Cost Value', value: formatMoney(inventoryValuation.costValueMinor, currency) },
      ];
    } else if (tab === 'sales') {
      summaryItems = [
        { label: 'Completed Sales', value: String(financialSummary.salesCount) },
        { label: 'Gross Revenue', value: formatMoney(financialSummary.grossRevenueMinor, currency) },
        { label: 'Avg Order Value', value: formatMoney(financialSummary.aovMinor, currency) },
        { label: `Tax (${taxLabel})`, value: formatMoney(financialSummary.taxMinor, currency) },
      ];
    } else if (tab === 'products') {
      summaryItems = [
        { label: 'Active SKUs Sold', value: String(productSalesVelocity.length) },
        { label: 'Units Moved', value: String(financialSummary.totalItemsSold) },
        { label: 'Zero-Sale Stocked SKUs', value: String(slowMovingInventory.length) },
        { label: 'Categories Active', value: String(categorySalesBreakdown.length) },
      ];
    } else if (tab === 'inventory') {
      summaryItems = [
        { label: 'Units On Hand', value: inventoryValuation.totalUnits.toLocaleString() },
        { label: 'Cost Valuation', value: formatMoney(inventoryValuation.costValueMinor, currency) },
        { label: 'Retail Valuation', value: formatMoney(inventoryValuation.retailValueMinor, currency) },
        { label: 'Transfers in Range', value: String(transferStats.total) },
      ];
    } else if (tab === 'financial') {
      summaryItems = [
        { label: 'Net Revenue', value: formatMoney(financialSummary.netRevenueMinor, currency) },
        {
          label: 'Gross Profit',
          value: `${formatMoney(financialSummary.grossProfitMinor, currency)} (${financialSummary.grossMarginPct}%)`,
        },
        { label: 'Expenses', value: formatMoney(financialSummary.expensesMinor, currency) },
        {
          label: 'Net Operating',
          value: formatMoney(financialSummary.netOperatingResultMinor, currency),
        },
      ];
    } else if (tab === 'aging') {
      summaryItems = [
        { label: 'Total AR Receivable', value: formatMoney(arAgingReport.totals.totalMinor, currency) },
        { label: 'AR Over 60 Days', value: formatMoney(arAgingReport.totals.days61To90Minor + arAgingReport.totals.days90PlusMinor, currency) },
        { label: 'Total AP Payable', value: formatMoney(apAgingReport.totals.totalMinor, currency) },
        { label: 'AP Over 60 Days', value: formatMoney(apAgingReport.totals.days61To90Minor + apAgingReport.totals.days90PlusMinor, currency) },
      ];
    } else if (tab === 'custom') {
      summaryItems = [
        { label: 'Dataset', value: CUSTOM_DATASET_SCHEMAS[customDataset].label },
        { label: 'Columns Selected', value: String(customBuiltReport.columns.length) },
        { label: 'Matching Rows', value: String(customBuiltReport.rows.length) },
        { label: 'Saved Templates', value: String(customReports.length) },
      ];
    } else {
      summaryItems = [
        { label: 'Authorized Branches', value: String(authorizedBranches.length) },
        { label: 'Purchase Orders', value: String(procurementAnalytics.totalCount) },
        { label: 'Cash Shifts', value: String(filteredCashSessions.length) },
        { label: 'Audit Logs', value: String(filteredAuditLogs.length) },
      ];
    }

    return {
      kind: 'report',
      title: dataset.title,
      subtitle: rangeSubtitle,
      organizationName: organization?.businessName || 'SkymaxPOS',
      branchLabel,
      summaryItems,
      tableData: {
        filename: dataset.filename,
        headers: dataset.headers,
        rows: dataset.rows,
      },
    };
  };

  const handleExportPdf = () => {
    if (!canExport) return;
    const docData = buildReportDocument();
    if (!docData.tableData) return;
    downloadStructuredPdf({
      title: docData.title,
      organizationName: docData.organizationName,
      subtitle: [docData.branchLabel, docData.subtitle].filter(Boolean).join(' · '),
      filename: docData.tableData.filename,
      summaryItems: docData.summaryItems,
      headers: docData.tableData.headers,
      rows: docData.tableData.rows,
    });
    notify('success', 'PDF Downloaded', `${docData.tableData.filename}.pdf saved.`);
  };

  return (
    <div className="space-y-3">
      {/* Page Header */}
      <div className="no-print">
        <PageHeader
          title="Reports & Analytics"
          subtitle="View sales, stock, profit, cash shifts, and activity reports."
          breadcrumb="Reports"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <OfflineConnectivityBadge
                isOnline={isOnline}
                queuedCount={queuedOfflineCount}
                failedCount={failedOfflineCount}
                offlineTerminalCount={offlineTerminalCount}
                syncing={syncingOfflineQueue}
                onSyncNow={localQueuedCount > 0 ? () => void handleManualSyncQueue() : undefined}
                showWhenOnline
              />
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 h-9 px-3.5 text-xs font-semibold text-[#0F172A] dark:text-slate-100 whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" /> Print
              </button>
              {canExport && (
                <>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => void handleExportCsv()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 h-9 px-3.5 text-xs font-semibold text-[#0F172A] dark:text-slate-100 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" /> Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0"
                  >
                    <FileText className="w-3.5 h-3.5" /> Export PDF
                  </button>
                </>
              )}
            </div>
          }
        />
      </div>

      {/* Unified Tabs & Cross-Application Filter Control Panel */}
      <div className="no-print bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        {/* Integrated Underline Tab Bar + Active Window Readout */}
        <div className="bg-[#F8FAFC] dark:bg-[#0B1320] border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 px-4">
          <div className="overflow-x-auto flex-1 min-w-0">
            <nav className="flex items-center gap-1 min-w-max" aria-label="Report sections">
              {TAB_ITEMS.map((item) => {
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTab(item.key)}
                    className={`relative px-3 py-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
 active
 ? 'text-[#2563EB] dark:text-blue-400'
 : 'text-[#64748B] dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white'
 }`}
                  >
                    {item.label}
                    {active && (
                      <span
                        className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-gradient-to-r from-[#2563EB] to-[#0D9488] rounded-t-full enterprise-fade-in"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2 py-1.5 shrink-0">
            <span className="text-[11px] text-[#64748B] dark:text-slate-300 tabular-nums whitespace-nowrap font-medium">
              {activeFilterCount > 0
                ? `${activeFilterCount} filter(s) active · `
                : ''}
              {range.start.toLocaleDateString()} – {range.end.toLocaleDateString()}
            </span>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] dark:text-white whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3 text-[#F59E0B]" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Compact 2-Row Balanced 12-Column Filter Fields */}
        <div className="p-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-3">
            <div className="col-span-2 sm:col-span-4 lg:col-span-4">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Search
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Receipt #, SKU, product, supplier, customer, audit..."
                  className="w-full pl-9 pr-8 py-2 text-xs bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear report search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md text-[#64748B] hover:text-[#0F172A] dark:text-slate-400 dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="col-span-1 sm:col-span-2 lg:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Date Range
              </label>
              <select
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value as DatePreset)}
                className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="last7">Last 7 Days</option>
                <option value="last30">Last 30 Days</option>
                <option value="thisMonth">This Month</option>
                <option value="lastMonth">Last Month</option>
                <option value="custom">Custom Range</option>
              </select>
            </div>

            <div className="col-span-1 sm:col-span-2 lg:col-span-3">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Branch
              </label>
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="all">All Authorized Branches</option>
                {authorizedBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.branchName}
                  </option>
                ))}
              </select>
            </div>

            <div className="col-span-2 sm:col-span-4 lg:col-span-3">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Category
              </label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="all">All Categories</option>
                {orderedCategoryOptions.map(({ category: c, label }) => (
                  <option key={c.categoryId} value={c.categoryId}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-3">
            {datePreset === 'custom' && (
              <>
                <div className="col-span-1 sm:col-span-2 lg:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    From
                  </label>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="col-span-1 sm:col-span-2 lg:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    To
                  </label>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </>
            )}

            <div className={datePreset === 'custom' ? 'col-span-1 sm:col-span-2 lg:col-span-2' : 'col-span-1 sm:col-span-2 lg:col-span-4'}>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Staff
              </label>
              <select
                value={cashierFilter}
                onChange={(e) => setCashierFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="all">All Staff Members</option>
                {users.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div className={datePreset === 'custom' ? 'col-span-1 sm:col-span-2 lg:col-span-3' : 'col-span-1 sm:col-span-2 lg:col-span-4'}>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Payment Method
              </label>
              <select
                value={paymentMethodFilter}
                onChange={(e) => setPaymentMethodFilter(e.target.value as 'all' | PaymentMethod)}
                className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="all">All Payment Methods</option>
                <option value="cash">Cash</option>
                <option value="mobile_money">Mobile Money</option>
                <option value="card">Card</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="split">Split Payment</option>
              </select>
            </div>

            <div className={datePreset === 'custom' ? 'col-span-2 sm:col-span-4 lg:col-span-3' : 'col-span-2 sm:col-span-4 lg:col-span-4'}>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Record / Stock Status
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="all">All Statuses</option>
                <option value="healthy_completed">Completed / Healthy Stock / Approved</option>
                <option value="attention_flagged">
                  Low Stock / Refunded / Shift Variance / Rejected
                </option>
                <option value="pending_transit">Pending Approval / In Transit / Open Shifts</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {tab === 'overview' && (
        <ReportsOverviewTab
          currency={currency}
          currencyCode={currencyCode}
          chartGridStroke={chartGridStroke}
          chartAxisTick={chartAxisTick}
          financialSummary={financialSummary}
          prevFinancialSummary={prevFinancialSummary}
          inventoryValuation={inventoryValuation}
          procurementAnalytics={procurementAnalytics}
          transferStats={transferStats}
          overviewChartMode={overviewChartMode}
          setOverviewChartMode={setOverviewChartMode}
          timelineSeries={timelineSeries}
          productSalesVelocityCount={productSalesVelocity.length}
          slowMovingInventoryCount={slowMovingInventory.length}
          filteredCashSessions={filteredCashSessions}
          branchPerformance={branchPerformance}
          paymentMethodAnalytics={paymentMethodAnalytics}
          filteredSalesCount={filteredSales.length}
          onSelectTab={setTab}
        />
      )}

      {tab !== 'overview' && (
        <Suspense fallback={<TabPanelFallback label="Loading report view..." />}>
          {tab === 'sales' && (
            <ReportsSalesTab
              currency={currency}
              currencyCode={currencyCode}
              taxLabel={taxLabel}
              taxInclusive={taxInclusive}
              chartGridStroke={chartGridStroke}
              chartAxisTick={chartAxisTick}
              emptyPieFill={emptyPieFill}
              financialSummary={financialSummary}
              prevFinancialSummary={prevFinancialSummary}
              hourlyTrafficData={hourlyTrafficData}
              paymentMethodAnalytics={paymentMethodAnalytics}
              filteredSales={filteredSales}
              filteredCustomers={filteredCustomers}
              filteredRefunds={filteredRefunds}
              branchMap={branchMap}
            />
          )}

          {tab === 'products' && (
            <ReportsProductsTab
              currency={currency}
              categorySalesBreakdown={categorySalesBreakdown}
              slowMovingInventory={slowMovingInventory}
              productSalesVelocity={productSalesVelocity}
            />
          )}

          {tab === 'inventory' && (
            <ReportsInventoryTab
              currency={currency}
              currencyCode={currencyCode}
              canExport={canExport}
              range={range}
              branchFilter={branchFilter}
              categoryFilter={categoryFilter}
              cashierFilter={cashierFilter}
              searchQuery={searchQuery}
              authorizedBranches={authorizedBranches}
              products={products}
              categories={categories}
              branchInventory={branchInventory}
              inventoryLocations={inventoryLocations}
              locationInventory={locationInventory}
              stockMovements={stockMovements}
              stockConsumptions={stockConsumptions}
              stockConversions={stockConversions}
              stockBatches={stockBatches}
              stockTransfers={stockTransfers}
              manufacturingBoms={manufacturingBoms}
              productionRuns={productionRuns}
              stocktakes={stocktakes}
              users={users}
              productSalesVelocity={productSalesVelocity}
              slowMovingInventory={slowMovingInventory}
              organizationName={organization?.businessName || 'SkymaxPOS'}
              onPrintSuiteDoc={setSuitePrintDoc}
              chartGridStroke={chartGridStroke}
              chartAxisTick={chartAxisTick}
              inventoryValuation={inventoryValuation}
              inventoryByCategoryChart={inventoryByCategoryChart}
              filteredMovementsCount={filteredMovements.length}
              stockMovementSummary={stockMovementSummary}
              filteredInventory={filteredInventory}
              productMap={productMap}
              branchMap={branchMap}
            />
          )}

          {tab === 'financial' && (
            <ReportsFinancialTab
              currency={currency}
              taxLabel={taxLabel}
              taxInclusive={taxInclusive}
              chartGridStroke={chartGridStroke}
              chartAxisTick={chartAxisTick}
              financialSummary={financialSummary}
              prevFinancialSummary={prevFinancialSummary}
              timelineSeries={timelineSeries}
              filteredExpensesCount={filteredExpenses.length}
              expenseByCategory={expenseByCategory}
              filteredCashSessions={filteredCashSessions}
              branchMap={branchMap}
            />
          )}

          {tab === 'operations' && (
            <ReportsOperationsTab
              currency={currency}
              branchPerformance={branchPerformance}
              cashierPerformance={cashierPerformance}
              suppliersCount={suppliers.length}
              procurementAnalytics={procurementAnalytics}
              filteredAuditLogs={filteredAuditLogs}
            />
          )}

          {tab === 'aging' && (
            <ReportsAgingTab
              currency={currency}
              branchMap={branchMap}
              arAgingReport={arAgingReport}
              apAgingReport={apAgingReport}
            />
          )}

          {tab === 'custom' && (
            <ReportsCustomBuilderTab
              datasetSchemas={CUSTOM_DATASET_SCHEMAS}
              customDataset={customDataset}
              onDatasetChange={handleCustomDatasetChange}
              customSortBy={customSortBy}
              setCustomSortBy={setCustomSortBy}
              customSortDir={customSortDir}
              setCustomSortDir={setCustomSortDir}
              customColumns={customColumns}
              setCustomColumns={setCustomColumns}
              customTemplateName={customTemplateName}
              setCustomTemplateName={setCustomTemplateName}
              savingTemplate={savingTemplate}
              onSaveTemplate={(e) => void handleSaveCustomTemplate(e)}
              customReports={customReports}
              onLoadTemplate={(tpl) => {
                setCustomDataset(tpl.dataset);
                setCustomColumns(tpl.selectedColumns);
                setCustomSortBy(tpl.sortBy || '');
                setCustomSortDir(tpl.sortDirection);
                notify('info', 'Template Loaded', `Applied "${tpl.name}".`);
              }}
              onDeleteTemplate={(reportId) => void deleteCustomReportTemplate(reportId)}
              customBuiltReport={customBuiltReport}
            />
          )}
        </Suspense>
      )}

      {(printOpen || Boolean(suitePrintDoc)) && (
        <Suspense fallback={null}>
          <PrintOptionsModal
            open={printOpen || Boolean(suitePrintDoc)}
            onClose={() => {
              setPrintOpen(false);
              setSuitePrintDoc(null);
            }}
            document={suitePrintDoc || (printOpen ? buildReportDocument() : null)}
          />
        </Suspense>
      )}
    </div>
  );
}
