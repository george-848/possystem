import { useMemo, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRightLeft,
  BarChart3,
  Download,
  FileText,
  Layers,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  AnimatedCounter,
  AnimatedSegmentedControl,
  CORP_EASE,
  CorporateChartTooltip,
  SwingIndicator,
} from '../components/AnalyticsPrimitives';
import { FeatureGate } from '../components/FeatureGate';
import { InventoryReportsSuite } from '../components/InventoryReportsSuite';
import { PageHeader } from '../components/ui/EnterprisePrimitives';
import { PrintOptionsModal, type PrintDocumentPayload } from '../components/PrintOptionsModal';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { computeApAgingReport, computeArAgingReport } from '../lib/agingReports';
import { getBatchExpiryClassification } from '../lib/batchExpiry';
import { downloadCsvFile } from '../lib/csv';
import { normalizeProduct } from '../lib/inventoryEngineMath';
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
  { key: 'overview', label: 'Executive Overview' },
  { key: 'sales', label: 'Sales & Customers' },
  { key: 'products', label: 'Products & Categories' },
  { key: 'inventory', label: 'Inventory & Transfers' },
  { key: 'financial', label: 'Financial P&L & Cash Shifts' },
  { key: 'operations', label: 'Branches, Purchasing & Audit' },
  { key: 'aging', label: 'AR / AP Aging' },
  { key: 'custom', label: 'Custom Builder' },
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
    label: 'Expiry Batches (FEFO)',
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
    label: 'Ghana Statutory Payroll Runs',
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
  const { organization, systemSettings, authorizedBranches, hasPermission } = useAuth();
  const {
    sales,
    refunds,
    expenses,
    products,
    categories,
    branchInventory,
    stockMovements,
    stockConsumptions,
    stockConversions,
    stockTransfers,
    stockBatches,
    stocktakes,
    manufacturingBoms,
    productionRuns,
    purchases,
    suppliers,
    customers,
    cashSessions,
    payrollRuns,
    customReports,
    users,
    auditLogs,
  } = useData();
  const { notify } = useToast();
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

  const normalizedQuery = searchQuery.trim().toLowerCase();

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
    for (const b of authorizedBranches) map.set(b.branchId, `${b.branchCode} · ${b.branchName}`);
    return map;
  }, [authorizedBranches]);

  const productMap = useMemo(() => {
    const map = new Map<string, (typeof products)[number]>();
    for (const p of products) map.set(p.productId, p);
    return map;
  }, [products]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) map.set(c.categoryId, c.name);
    return map;
  }, [categories]);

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
      if (paymentMethodFilter !== 'all' && s.paymentMethod !== paymentMethodFilter) return false;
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
        const hay = `${s.transactionNumber} ${s.cashierName || ''} ${s.customerName || ''} ${s.paymentMethod}`.toLowerCase();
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
      if (!prod) return false;
      if (categoryFilter !== 'all' && prod.categoryId !== categoryFilter) return false;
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
  }, [branchInventory, branchFilter, categoryFilter, statusFilter, normalizedQuery, productMap, categoryMap]);

  const filteredMovements = useMemo(() => {
    return stockMovements.filter((m) => {
      if (branchFilter !== 'all' && m.branchId !== branchFilter) return false;
      const prod = productMap.get(m.productId);
      if (categoryFilter !== 'all' && prod?.categoryId !== categoryFilter) return false;
      if (normalizedQuery) {
        const hay = `${prod?.name || ''} ${prod?.sku || ''} ${m.movementType} ${m.reason || ''}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      const d = timestampToDate(m.createdAt);
      return d >= range.start && d <= range.end;
    });
  }, [stockMovements, branchFilter, categoryFilter, normalizedQuery, productMap, range]);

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
      if (paymentMethodFilter !== 'all' && s.paymentMethod !== paymentMethodFilter) continue;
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
    const map = new Map<string, { method: string; amountMinor: number; count: number }>();
    let grandMinor = 0;
    for (const s of filteredSales) {
      grandMinor += s.totalMinor;
      const entry = map.get(s.paymentMethod) || {
        method: s.paymentMethod,
        amountMinor: 0,
        count: 0,
      };
      entry.amountMinor += s.totalMinor;
      entry.count += 1;
      map.set(s.paymentMethod, entry);
    }
    return Array.from(map.values())
      .map((row, idx) => ({
        ...row,
        label: row.method.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        amount: Number((row.amountMinor / 100).toFixed(2)),
        sharePct: grandMinor > 0 ? Math.round((row.amountMinor / grandMinor) * 1000) / 10 : 0,
        hex: CHART_COLORS[idx % CHART_COLORS.length],
      }))
      .sort((a, b) => b.amountMinor - a.amountMinor);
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
        branchCode: b.branchCode,
        branchName: `${b.branchCode} — ${b.branchName}`,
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
          paymentMethod: { display: s.paymentMethod, sortValue: s.paymentMethod },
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
        if (categoryFilter !== 'all' && prod?.categoryId !== categoryFilter) continue;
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
    categoryFilter,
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
          s.paymentMethod,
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
        title: 'Financial P&L & Cash Shift Reconciliation Report',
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
    <MotionConfig reducedMotion="user">
    <div className="space-y-3">
      {/* Page Header */}
      <div className="no-print">
        <PageHeader
          title="Reports & Cross-App Analytics"
          subtitle="Executive reporting across POS sales, product velocity, branch inventory, transfers, P&L, cash shifts, and audit logs."
          breadcrumb="Intelligence / Reports"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="api-pill-btn h-9 px-3.5 text-xs font-semibold text-[#0F172A] dark:text-slate-100 whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" /> Print
              </button>
              {canExport && (
                <>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => void handleExportCsv()}
                    className="api-pill-btn h-9 px-3.5 text-xs font-semibold text-[#0F172A] dark:text-slate-100 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" /> Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-all shadow-sm shadow-blue-600/25"
                  >
                    <FileText className="w-3.5 h-3.5 enterprise-swing" /> Export PDF
                  </button>
                </>
              )}
            </div>
          }
        />
      </div>

      {/* Unified Tabs & Cross-Application Filter Control Panel */}
      <div className="no-print api-glass-card overflow-hidden">
        {/* Integrated Underline Tab Bar + Active Window Readout */}
        <div className="bg-[#F5F7FB]/80 dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 px-3">
          <div className="overflow-x-auto flex-1 min-w-0">
            <nav className="flex items-center gap-0.5 min-w-max" aria-label="Report sections">
              {TAB_ITEMS.map((item) => {
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTab(item.key)}
                    className={`relative px-2.5 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'text-[#2563EB] dark:text-blue-400'
                        : 'text-[#64748B] dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                    }`}
                  >
                    {item.label}
                    {active && (
                      <motion.span
                        layoutId="reportsTabUnderline"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#2563EB] dark:bg-blue-400 rounded-t-full"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2 py-1 shrink-0">
            <span className="text-[11px] text-[#64748B] dark:text-slate-300 font-mono tabular-nums whitespace-nowrap font-medium">
              {activeFilterCount > 0
                ? `${activeFilterCount} filter(s) active · `
                : ''}
              {range.start.toLocaleDateString()} – {range.end.toLocaleDateString()}
            </span>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:bg-slate-50 text-[11px] font-semibold text-[#172033] dark:text-white whitespace-nowrap shrink-0 transition-colors"
              >
                <RotateCcw className="w-3 h-3 text-[#F59E0B]" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Compact 2-Row Balanced 12-Column Filter Fields */}
        <div className="p-3 space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-2.5">
            <div className="col-span-2 sm:col-span-4 lg:col-span-4">
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">
                Search
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Receipt #, SKU, product, supplier, customer, audit..."
                  className="w-full h-8.5 pl-8.5 pr-3 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
            </div>

            <div className="col-span-1 sm:col-span-2 lg:col-span-2">
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">
                Date Range
              </label>
              <select
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value as DatePreset)}
                className="w-full h-8.5 px-2.5 text-xs font-medium border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">
                Branch
              </label>
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="w-full h-8.5 px-2.5 text-xs font-medium border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="all">All Authorized Branches</option>
                {authorizedBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.branchCode} — {b.branchName}
                  </option>
                ))}
              </select>
            </div>

            <div className="col-span-2 sm:col-span-4 lg:col-span-3">
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">
                Category
              </label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full h-8.5 px-2.5 text-xs font-medium border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="all">All Categories</option>
                {categories.map((c) => (
                  <option key={c.categoryId} value={c.categoryId}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-2.5">
            {datePreset === 'custom' && (
              <>
                <div className="col-span-1 sm:col-span-2 lg:col-span-2">
                  <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">
                    From
                  </label>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="w-full h-8.5 px-2.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="col-span-1 sm:col-span-2 lg:col-span-2">
                  <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">
                    To
                  </label>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="w-full h-8.5 px-2.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl font-mono bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </>
            )}

            <div className={datePreset === 'custom' ? 'col-span-1 sm:col-span-2 lg:col-span-2' : 'col-span-1 sm:col-span-2 lg:col-span-4'}>
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">
                Staff
              </label>
              <select
                value={cashierFilter}
                onChange={(e) => setCashierFilter(e.target.value)}
                className="w-full h-8.5 px-2.5 text-xs font-medium border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">
                Payment Method
              </label>
              <select
                value={paymentMethodFilter}
                onChange={(e) => setPaymentMethodFilter(e.target.value as 'all' | PaymentMethod)}
                className="w-full h-8.5 px-2.5 text-xs font-medium border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 mb-1">
                Record / Stock Status
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="w-full h-8.5 px-2.5 text-xs font-medium border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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

      <AnimatePresence mode="wait">
      {/* TAB 1: EXECUTIVE OVERVIEW */}
      {tab === 'overview' && (
        <motion.div
          key="overview"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: CORP_EASE }}
          className="space-y-3"
        >
          {/* 5-Column Consolidated Corporate KPI Strip with Period Swings */}
          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] dark:divide-slate-800">
            <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Net Sales Revenue</p>
              <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financialSummary.netRevenueMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.netRevenueMinor}
                  previous={prevFinancialSummary.netRevenueMinor}
                  suffix=""
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {financialSummary.salesCount} receipts · {financialSummary.refundsCount} refund(s)
              </p>
            </div>
            <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Gross Profit</p>
              <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financialSummary.grossProfitMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.grossProfitMinor}
                  previous={prevFinancialSummary.grossProfitMinor}
                  suffix=""
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {financialSummary.grossMarginPct}% margin ex-tax
              </p>
            </div>
            <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Net Operating Result</p>
              <p
                className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                  financialSummary.netOperatingResultMinor >= 0
                    ? 'text-[#172033] dark:text-white'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                <AnimatedCounter
                  value={financialSummary.netOperatingResultMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.netOperatingResultMinor}
                  previous={prevFinancialSummary.netOperatingResultMinor}
                  suffix=""
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {formatMoney(financialSummary.expensesMinor, currency)} expenses
              </p>
            </div>
            <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Inventory Asset Value</p>
              <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={inventoryValuation.costValueMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <p className="text-[11px] text-[#2563EB] dark:text-blue-400 font-semibold mt-1 font-mono tabular-nums">
                {inventoryValuation.avgMarkupPct}% avg markup
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                Retail {formatMoney(inventoryValuation.retailValueMinor, currency)}
              </p>
            </div>
            <div className="p-4 hover:bg-[#F5F7FB]/50 dark:hover:bg-slate-800/30 transition-colors">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Operational Attention</p>
              <p className="text-xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={
                    inventoryValuation.lowStockCount +
                    procurementAnalytics.pendingCount +
                    transferStats.inTransit
                  }
                  formatter={(v) => Math.round(v).toLocaleString()}
                />
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
                {inventoryValuation.lowStockCount} low stock · {transferStats.inTransit} transfers
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {procurementAnalytics.pendingCount} pending PO(s)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="lg:col-span-2 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {overviewChartMode === 'flow'
                      ? 'Revenue, Gross Profit & Expense Trajectory'
                      : overviewChartMode === 'swing'
                        ? 'Daily Net Operating Swing (Profit − Expenses)'
                        : 'Revenue Volume vs Gross Margin %'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {overviewChartMode === 'flow'
                      ? `Period cash flow & expense cadence (${currencyCode})`
                      : overviewChartMode === 'swing'
                        ? `Surplus (emerald) vs deficit (rose) swing per period (${currencyCode})`
                        : `Dual-axis top-line scale against margin % efficiency`}
                  </p>
                </div>
                <AnimatedSegmentedControl
                  layoutId="reportsOverviewChartMode"
                  value={overviewChartMode}
                  onChange={setOverviewChartMode}
                  options={[
                    { key: 'flow', label: 'Flow' },
                    { key: 'swing', label: 'Net Swing' },
                    { key: 'margin', label: 'Margin %' },
                  ]}
                />
              </div>
              <div className="h-64">
                <AnimatePresence mode="wait">
                  {overviewChartMode === 'flow' && (
                    <motion.div
                      key="rep-flow"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.16 }}
                      className="w-full h-full"
                    >
                      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                        <AreaChart data={timelineSeries}>
                          <defs>
                            <linearGradient id="execRevGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#2563EB" stopOpacity={0.34} />
                              <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                            </linearGradient>
                            <linearGradient id="execProfitGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#16A34A" stopOpacity={0.28} />
                              <stop offset="95%" stopColor="#16A34A" stopOpacity={0.02} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                          <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                          <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                          <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                          <Area
                            type="monotone"
                            dataKey="revenue"
                            name={`Revenue (${currency})`}
                            stroke="#2563EB"
                            fill="url(#execRevGrad)"
                            strokeWidth={2.5}
                          />
                          <Area
                            type="monotone"
                            dataKey="grossProfit"
                            name={`Gross Profit (${currency})`}
                            stroke="#10B981"
                            fill="url(#execProfitGrad)"
                            strokeWidth={2}
                          />
                          <Area
                            type="monotone"
                            dataKey="expenses"
                            name={`Expenses (${currency})`}
                            stroke="#F59E0B"
                            fillOpacity={0}
                            strokeWidth={1.75}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </motion.div>
                  )}

                  {overviewChartMode === 'swing' && (
                    <motion.div
                      key="rep-swing"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.16 }}
                      className="w-full h-full"
                    >
                      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                        <BarChart data={timelineSeries}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                          <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                          <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                          <ReferenceLine y={0} stroke={chartGridStroke} strokeDasharray="4 4" />
                          <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                          <Bar dataKey="netSwing" name={`Net Swing (${currency})`} radius={[4, 4, 4, 4]}>
                            {timelineSeries.map((entry, idx) => (
                              <Cell
                                key={`${entry.label}_${idx}`}
                                fill={entry.netSwing >= 0 ? '#16A34A' : '#DC2626'}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </motion.div>
                  )}

                  {overviewChartMode === 'margin' && (
                    <motion.div
                      key="rep-margin"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.16 }}
                      className="w-full h-full"
                    >
                      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                        <ComposedChart data={timelineSeries}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                          <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                          <YAxis yAxisId="left" tick={chartAxisTick} axisLine={false} tickLine={false} />
                          <YAxis
                            yAxisId="right"
                            orientation="right"
                            domain={[0, 100]}
                            unit="%"
                            tick={chartAxisTick}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                          <Bar
                            yAxisId="left"
                            dataKey="revenue"
                            name={`Revenue (${currency})`}
                            fill="#2563EB"
                            fillOpacity={0.92}
                            radius={[6, 6, 0, 0]}
                          />
                          <Line
                            yAxisId="right"
                            type="monotone"
                            dataKey="marginPct"
                            name="Margin %"
                            stroke="#16A34A"
                            strokeWidth={2.5}
                            dot={{ r: 3, fill: '#16A34A' }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4 flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Cross-Application Module Pulse
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mb-3">
                  Click any row to inspect detailed analytics
                </p>
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                  {[
                    {
                      label: 'POS Sales & Tax',
                      metric: `${financialSummary.salesCount} receipts`,
                      value: formatMoney(financialSummary.grossRevenueMinor, currency),
                      targetTab: 'sales' as ReportTab,
                    },
                    {
                      label: 'Product Velocity',
                      metric: `${productSalesVelocity.length} SKUs sold`,
                      value: `${financialSummary.totalItemsSold} units`,
                      targetTab: 'products' as ReportTab,
                    },
                    {
                      label: 'Slow / Zero-Sale Stock',
                      metric: `${slowMovingInventory.length} stagnant SKUs`,
                      value: `${inventoryValuation.lowStockCount} low stock`,
                      targetTab: 'products' as ReportTab,
                    },
                    {
                      label: 'Inter-Branch Transfers',
                      metric: `${transferStats.inTransit} active`,
                      value: `${transferStats.total} total`,
                      targetTab: 'inventory' as ReportTab,
                    },
                    {
                      label: 'Cash Register Shifts',
                      metric: `${filteredCashSessions.length} sessions`,
                      value: `${filteredCashSessions.filter((s) => (s.differenceMinor || 0) !== 0).length} variance`,
                      targetTab: 'financial' as ReportTab,
                    },
                    {
                      label: 'Purchase Orders',
                      metric: `${procurementAnalytics.pendingCount} pending`,
                      value: formatMoney(procurementAnalytics.totalPoValueMinor, currency),
                      targetTab: 'operations' as ReportTab,
                    },
                  ].map((row) => (
                    <button
                      key={row.label}
                      type="button"
                      onClick={() => setTab(row.targetTab)}
                      className="w-full py-2.5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-1.5 -mx-1.5 transition-colors"
                    >
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{row.label}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {row.metric}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {row.value}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Branch Revenue Comparison + Payment Mix */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="lg:col-span-2 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    Branch Revenue, Gross Profit &amp; Margin % ({currencyCode})
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Side-by-side profitability across authorized locations
                  </p>
                </div>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <ComposedChart data={branchPerformance}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                    <XAxis dataKey="branchCode" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis yAxisId="left" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      domain={[0, 100]}
                      unit="%"
                      tick={chartAxisTick}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                    <Bar
                      yAxisId="left"
                      dataKey="netRevenue"
                      name={`Net Revenue (${currency})`}
                      fill="#2563EB"
                      radius={[6, 6, 0, 0]}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="grossProfit"
                      name={`Gross Profit (${currency})`}
                      fill="#0D9488"
                      radius={[6, 6, 0, 0]}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="marginPct"
                      name="Margin %"
                      stroke="#F59E0B"
                      strokeWidth={2}
                      dot={{ r: 3, fill: '#F59E0B' }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Payment Tender Breakdown
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mb-3">
                {filteredSales.length} receipts matched
              </p>
              <div className="space-y-2.5">
                {paymentMethodAnalytics.length === 0 ? (
                  <p className="py-12 text-center text-xs text-slate-600 dark:text-slate-300">
                    No receipts match the current filters.
                  </p>
                ) : (
                  paymentMethodAnalytics.map((pm, idx) => (
                    <div key={pm.method} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {pm.label} ·{' '}
                          <span className="text-slate-600 dark:text-slate-300 font-mono">{pm.count}</span>
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                          {formatMoney(pm.amountMinor, currency)} ({pm.sharePct}%)
                        </span>
                      </div>
                      <div className="h-2 bg-[#F5F7FB] dark:bg-slate-800 rounded-full overflow-hidden">
                        <motion.div
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: 1 }}
                          transition={{ duration: 0.45, delay: idx * 0.05, ease: CORP_EASE }}
                          className="h-full rounded-full"
                          style={{
                            transformOrigin: 'left',
                            width: `${Math.max(4, pm.sharePct)}%`,
                            backgroundColor: pm.hex,
                          }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 2: SALES & CUSTOMERS */}
      {tab === 'sales' && (
        <motion.div
          key="sales"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: CORP_EASE }}
          className="space-y-3"
        >
          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] dark:divide-slate-800">
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Receipts</p>
              <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financialSummary.salesCount}
                  formatter={(v) => Math.round(v).toLocaleString()}
                />
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.salesCount}
                  previous={prevFinancialSummary.salesCount}
                  suffix=""
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {financialSummary.totalItemsSold} units sold
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Gross Revenue</p>
              <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financialSummary.grossRevenueMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.grossRevenueMinor}
                  previous={prevFinancialSummary.grossRevenueMinor}
                  suffix=""
                />
              </div>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5 font-mono tabular-nums">
                Net {formatMoney(financialSummary.netRevenueMinor, currency)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Avg Order Value</p>
              <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financialSummary.aovMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.aovMinor}
                  previous={prevFinancialSummary.aovMinor}
                  suffix=""
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {financialSummary.avgItemsPerSale} items / receipt
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Discounts Granted</p>
              <p className="text-xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financialSummary.discountsMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
                {financialSummary.discountRatePct}% of subtotal
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                {taxLabel} ({taxInclusive ? 'Incl.' : 'Excl.'})
              </p>
              <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financialSummary.taxMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
                {financialSummary.refundsCount} refund(s)
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Gross Profit</p>
              <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financialSummary.grossProfitMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.grossProfitMinor}
                  previous={prevFinancialSummary.grossProfitMinor}
                  suffix=""
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {financialSummary.grossMarginPct}% margin
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="lg:col-span-2 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    Peak Shopping Hours &amp; Revenue Density
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Hourly receipt volume (bars) vs revenue ({currencyCode} line)
                  </p>
                </div>
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 text-[#2563EB] dark:text-blue-400">
                  <BarChart3 className="w-4 h-4" />
                </span>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <ComposedChart data={hourlyTrafficData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                    <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis
                      yAxisId="left"
                      allowDecimals={false}
                      tick={chartAxisTick}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={chartAxisTick}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                    <Bar
                      yAxisId="left"
                      dataKey="txCount"
                      name="Transactions"
                      fill="#0284C7"
                      fillOpacity={0.85}
                      radius={[4, 4, 0, 0]}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="revenue"
                      name={`Revenue (${currency})`}
                      stroke="#16A34A"
                      strokeWidth={2.25}
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4 flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Payment Method Mix
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mb-3">
                  Tender share across {filteredSales.length} receipts
                </p>
                <div className="h-44 relative">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                    <PieChart>
                      <Pie
                        data={
                          paymentMethodAnalytics.length > 0
                            ? paymentMethodAnalytics
                            : [{ label: 'No Sales', amount: 1, hex: emptyPieFill }]
                        }
                        dataKey="amount"
                        nameKey="label"
                        innerRadius={44}
                        outerRadius={66}
                        paddingAngle={paymentMethodAnalytics.length > 1 ? 3 : 0}
                      >
                        {(paymentMethodAnalytics.length > 0
                          ? paymentMethodAnalytics
                          : [{ label: 'No Sales', amount: 1, hex: emptyPieFill }]
                        ).map((entry) => (
                          <Cell key={entry.label} fill={entry.hex} stroke="none" />
                        ))}
                      </Pie>
                      {paymentMethodAnalytics.length > 0 && (
                        <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                      )}
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-sm font-bold text-[#172033] dark:text-white font-mono tabular-nums">
                      {filteredSales.length}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                      receipts
                    </span>
                  </div>
                </div>
              </div>
              <div className="space-y-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                {paymentMethodAnalytics.length === 0 ? (
                  <p className="text-xs text-slate-600 dark:text-slate-300 text-center py-2">No sales in range.</p>
                ) : (
                  paymentMethodAnalytics.map((pm) => (
                    <div key={pm.method} className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: pm.hex }}
                        />
                        {pm.label} ({pm.count})
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                        {formatMoney(pm.amountMinor, currency)} ({pm.sharePct}%)
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Top Customers */}
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
              <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Top Customers ({filteredCustomers.length})
                </h3>
                <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">Lifetime branch spend</span>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-64 overflow-y-auto text-xs">
                {filteredCustomers.length === 0 ? (
                  <p className="py-8 text-center text-slate-600 dark:text-slate-300">
                    No customer profiles match the current filters.
                  </p>
                ) : (
                  filteredCustomers.slice(0, 12).map((c) => (
                    <div key={c.customerId} className="px-5 py-2.5 flex items-center justify-between hover:bg-[#F5F7FB]/60 dark:hover:bg-slate-800/40 transition-colors">
                      <div>
                        <p className="font-semibold text-[#172033] dark:text-slate-100">{c.fullName}</p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                          {c.transactionCount} visit(s){c.phone ? ` · ${c.phone}` : ''}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatMoney(c.totalPurchasesMinor, currency)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Customer Refunds Ledger */}
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
              <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Refunds &amp; Returns ({filteredRefunds.length})
                </h3>
                <span className="text-xs font-mono tabular-nums text-rose-700 dark:text-rose-400 font-semibold">
                  {formatMoney(financialSummary.refundsMinor, currency)}
                </span>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-64 overflow-y-auto text-xs">
                {filteredRefunds.length === 0 ? (
                  <p className="py-8 text-center text-slate-600 dark:text-slate-300">
                    No refunds match the current filters.
                  </p>
                ) : (
                  filteredRefunds.slice(0, 15).map((r) => (
                    <div key={r.refundId} className="px-5 py-2.5 flex items-center justify-between gap-2 hover:bg-[#F5F7FB]/60 dark:hover:bg-slate-800/40 transition-colors">
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-[#172033] dark:text-slate-100 truncate">
                          {r.refundNumber} · {r.transactionNumber || r.saleId}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                          {r.reason} · {r.refundMethod.replace('_', ' ')} · {r.status}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-rose-700 dark:text-rose-400 shrink-0">
                        -{formatMoney(r.refundTotalMinor, currency)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Audited Sales Ledger */}
          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Audited Sales Ledger ({filteredSales.length})
              </h3>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">Showing latest 60 receipts</span>
            </div>
            <div className="overflow-x-auto max-h-[380px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200 z-10">
                  <tr>
                    <th className="py-2.5 px-4">Receipt #</th>
                    <th className="py-2.5 px-4">Branch</th>
                    <th className="py-2.5 px-4">Cashier · Customer</th>
                    <th className="py-2.5 px-4">Method · Status</th>
                    <th className="py-2.5 px-4 text-right">Items</th>
                    <th className="py-2.5 px-4 text-right">Discount</th>
                    <th className="py-2.5 px-4 text-right">Tax</th>
                    <th className="py-2.5 px-4 text-right">Total</th>
                    <th className="py-2.5 px-4 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {filteredSales.slice(0, 60).map((s) => (
                    <tr key={s.saleId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="py-2.5 px-4 font-mono font-semibold text-[#172033] dark:text-slate-100">
                        {s.transactionNumber}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                        {branchMap.get(s.branchId) || s.branchId}
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 dark:text-slate-200">
                        {s.cashierName || 'Staff'} ·{' '}
                        <span className="text-slate-600 dark:text-slate-300">{s.customerName || 'Walk-in'}</span>
                      </td>
                      <td className="py-2.5 px-4 capitalize text-slate-700 dark:text-slate-300">
                        {s.paymentMethod.replace('_', ' ')} ·{' '}
                        <span
                          className={
                            s.saleStatus === 'completed'
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : 'text-amber-700 dark:text-amber-400 font-semibold'
                          }
                        >
                          {s.saleStatus.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {s.itemCount}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {formatMoney(s.discountMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatMoney(s.taxMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-[#172033] dark:text-slate-100">
                        {formatMoney(s.totalMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        {formatDateTime(s.createdAt)}
                      </td>
                    </tr>
                  ))}
                  {filteredSales.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-600 dark:text-slate-300">
                        No completed sales match the current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 3: PRODUCTS & CATEGORIES */}
      {tab === 'products' && (
        <motion.div
          key="products"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: CORP_EASE }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    Category Sales Velocity
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Estimated category revenue share from POS stock movements
                  </p>
                </div>
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 text-emerald-600 dark:text-emerald-400">
                  <TrendingUp className="w-4 h-4" />
                </span>
              </div>
              {categorySalesBreakdown.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-600 dark:text-slate-300">
                  No product sale movements recorded in this date range.
                </p>
              ) : (
                <div className="space-y-3">
                  {categorySalesBreakdown.slice(0, 8).map((cat, idx) => (
                    <div key={cat.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {cat.name} ·{' '}
                          <span className="font-normal text-slate-600 dark:text-slate-300 font-mono">
                            {cat.units} units
                          </span>
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                          {formatMoney(cat.revenueMinor, currency)} ({cat.sharePct}%)
                        </span>
                      </div>
                      <div className="h-2 bg-[#F5F7FB] dark:bg-slate-800 rounded-full overflow-hidden">
                        <motion.div
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: 1 }}
                          transition={{ duration: 0.45, delay: idx * 0.04, ease: CORP_EASE }}
                          className="h-full rounded-full"
                          style={{
                            transformOrigin: 'left',
                            width: `${Math.max(4, cat.sharePct)}%`,
                            backgroundColor: cat.hex,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    Slow-Moving / Zero-Sale Stocked SKUs ({slowMovingInventory.length})
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Stocked items with zero POS sales in the selected window
                  </p>
                </div>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-64 overflow-y-auto text-xs">
                {slowMovingInventory.length === 0 ? (
                  <p className="py-10 text-center text-slate-600 dark:text-slate-300">
                    Every filtered stocked SKU recorded sales in this window.
                  </p>
                ) : (
                  slowMovingInventory.map((item) => (
                    <div key={item.inventoryId} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#172033] dark:text-slate-100 truncate">{item.name}</p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono truncate">
                          {item.sku} · {item.branchLabel} · {item.quantityAvailable} on hand
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <p className="font-semibold text-[#172033] dark:text-slate-100">
                          {formatMoney(item.tiedCapitalMinor, currency)}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">cost tied</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Top-Selling Products ({productSalesVelocity.length} SKUs sold)
              </h3>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">Ranked by estimated product revenue</span>
            </div>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200 z-10">
                  <tr>
                    <th className="py-2.5 px-4">Product</th>
                    <th className="py-2.5 px-4">Category</th>
                    <th className="py-2.5 px-4 text-right">Units Sold</th>
                    <th className="py-2.5 px-4 text-right">Est. Revenue</th>
                    <th className="py-2.5 px-4 text-right">Est. COGS</th>
                    <th className="py-2.5 px-4 text-right">Est. Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {productSalesVelocity.slice(0, 40).map((p) => {
                    const marginPct =
                      p.estRevenueMinor > 0
                        ? Math.round((p.estProfitMinor / p.estRevenueMinor) * 1000) / 10
                        : 0;
                    return (
                      <tr key={p.productId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="py-2.5 px-4">
                          <p className="font-semibold text-[#172033] dark:text-slate-100">{p.name}</p>
                          <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">{p.sku}</p>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{p.categoryName}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                          {p.unitsSold}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMoney(p.estRevenueMinor, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formatMoney(p.estCogsMinor, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                          {formatMoney(p.estProfitMinor, currency)} ({marginPct}%)
                        </td>
                      </tr>
                    );
                  })}
                  {productSalesVelocity.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-600 dark:text-slate-300">
                        No product sales movements found for the current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 4: INVENTORY & TRANSFERS */}
      {tab === 'inventory' && (
        <motion.div
          key="inventory"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: CORP_EASE }}
          className="space-y-3"
        >
          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] dark:divide-slate-800">
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Units On Hand</p>
              <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={inventoryValuation.totalUnits}
                  formatter={(v) => Math.round(v).toLocaleString()}
                />
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
                {inventoryValuation.totalSkus} SKU record(s)
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Cost Valuation</p>
              <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={inventoryValuation.costValueMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">Capital tied in stock</p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Retail Valuation</p>
              <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={inventoryValuation.retailValueMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">Gross selling potential</p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Projected Retail Margin</p>
              <p className="text-xl font-bold text-[#2563EB] dark:text-blue-400 font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={inventoryValuation.projectedProfitMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
                {inventoryValuation.avgMarkupPct}% avg markup
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Low / Out Alerts</p>
              <p className="text-xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={inventoryValuation.lowStockCount}
                  formatter={(v) => Math.round(v).toLocaleString()}
                />
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
                {inventoryValuation.outOfStockCount} out · {inventoryValuation.healthyCount} healthy
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    Stock Valuation by Category ({currencyCode})
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">Cost value vs retail selling value</p>
                </div>
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 text-[#2563EB] dark:text-blue-400">
                  <Layers className="w-4 h-4" />
                </span>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <BarChart data={inventoryByCategoryChart}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                    <XAxis dataKey="name" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                    <Bar
                      dataKey="costValue"
                      name={`Cost (${currency})`}
                      fill="#0D9488"
                      radius={[6, 6, 0, 0]}
                    />
                    <Bar
                      dataKey="retailValue"
                      name={`Retail (${currency})`}
                      fill="#2563EB"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    Period Stock Movement Summary
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                    {filteredMovements.length} event(s) in date range
                  </p>
                </div>
              </div>
              {stockMovementSummary.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-600 dark:text-slate-300">
                  No stock movements recorded in the selected date range.
                </p>
              ) : (
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs max-h-60 overflow-y-auto">
                  {stockMovementSummary.map((row) => (
                    <div key={row.type} className="py-2.5 flex items-center justify-between">
                      <div>
                        <p className="font-semibold text-[#172033] dark:text-slate-100">{row.label}</p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">{row.events} event(s)</p>
                      </div>
                      <span
                        className={`font-mono tabular-nums font-bold ${
                          row.netUnits >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {row.netUnits >= 0 ? `+${row.netUnits}` : row.netUnits} units
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <InventoryReportsSuite
            currency={currency}
            currencyCode={currencyCode}
            canExport={canExport}
            range={range}
            branchFilter={branchFilter}
            categoryFilter={categoryFilter}
            staffFilter={cashierFilter}
            searchQuery={searchQuery}
            authorizedBranches={authorizedBranches}
            products={products}
            categories={categories}
            branchInventory={branchInventory}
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
          />

          {/* Inter-Branch Stock Transfers Report */}
          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 text-[#0D9488] dark:text-teal-400" />
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Inter-Branch Stock Transfers ({filteredTransfers.length})
                </h3>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {transferStats.received} received · {transferStats.inTransit} active/pending
              </span>
            </div>
            <div className="overflow-x-auto max-h-64">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200 z-10">
                  <tr>
                    <th className="py-2.5 px-4">Transfer #</th>
                    <th className="py-2.5 px-4">Origin &amp; Zone</th>
                    <th className="py-2.5 px-4">Transit &amp; Carrier</th>
                    <th className="py-2.5 px-4">Destination &amp; Bin</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {filteredTransfers.slice(0, 30).map((tr) => (
                    <tr key={tr.transferId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="py-2.5 px-4 font-mono font-semibold text-[#172033] dark:text-slate-100">
                        <p>{tr.transferNumber}</p>
                        {tr.notes && (
                          <p className="text-[11px] font-sans font-normal text-slate-600 dark:text-slate-300 truncate max-w-[160px]">
                            {tr.notes}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 dark:text-slate-200">
                        <p>{branchMap.get(tr.sourceBranchId) || tr.sourceBranchId}</p>
                        {tr.sourceLocation && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">Zone: {tr.sourceLocation}</p>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 dark:text-slate-200">
                        <p className="truncate max-w-[190px]">
                          {tr.currentTransitLocation || '—'}
                        </p>
                        {tr.dispatchCarrier && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                            {tr.dispatchCarrier}
                            {tr.estimatedArrival ? ` · ETA ${tr.estimatedArrival}` : ''}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 dark:text-slate-200">
                        <p>{branchMap.get(tr.destinationBranchId) || tr.destinationBranchId}</p>
                        {tr.destinationLocation && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">Bin: {tr.destinationLocation}</p>
                        )}
                      </td>
                      <td className="py-2.5 px-4 capitalize font-semibold text-slate-800 dark:text-slate-200">
                        {tr.status.replace('_', ' ')}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        {formatDateTime(tr.createdAt)}
                      </td>
                    </tr>
                  ))}
                  {filteredTransfers.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-600 dark:text-slate-300">
                        No inter-branch transfers match the current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Branch Inventory Valuation &amp; Margin Ledger ({filteredInventory.length} SKUs)
              </h3>
              <span className="text-xs text-slate-600 dark:text-slate-300">
                Use the Record / Stock Status filter above to isolate low or out-of-stock SKUs
              </span>
            </div>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 z-10">
                  <tr>
                    <th className="py-2.5 px-4">Product</th>
                    <th className="py-2.5 px-4">Branch</th>
                    <th className="py-2.5 px-4 text-right">Available / Min</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Cost Value</th>
                    <th className="py-2.5 px-4 text-right">Retail Value</th>
                    <th className="py-2.5 px-4 text-right">Potential Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                  {filteredInventory.slice(0, 120).map((inv) => {
                    const prod = productMap.get(inv.productId);
                    const costVal = Math.max(0, inv.quantityAvailable) * inv.costPriceMinor;
                    const retailVal = Math.max(0, inv.quantityAvailable) * inv.sellingPriceMinor;
                    const profitVal = retailVal - costVal;
                    const isOut = inv.quantityAvailable <= 0;
                    const isLow = inv.quantityAvailable <= inv.reorderLevel;

                    return (
                      <tr key={inv.inventoryId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="py-2.5 px-4">
                          <p className="font-semibold text-[#172033] dark:text-slate-100">{prod?.name || inv.productId}</p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">{prod?.sku}</p>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                          <p>{branchMap.get(inv.branchId) || inv.branchId}</p>
                          {inv.storageLocation && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-300">Bin: {inv.storageLocation}</p>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {inv.quantityAvailable} / {inv.reorderLevel}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`font-semibold ${
                              isOut
                                ? 'text-rose-700 dark:text-rose-400'
                                : isLow
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {isOut ? 'Out of Stock' : isLow ? 'Low Stock' : 'Healthy'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMoney(costVal, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                          {formatMoney(retailVal, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                          {formatMoney(profitVal, currency)}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredInventory.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-600 dark:text-slate-300">
                        No inventory records match the current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 5: FINANCIAL P&L & CASH SHIFTS */}
      {tab === 'financial' && (
        <motion.div
          key="financial"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: CORP_EASE }}
          className="space-y-3"
        >
          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] dark:divide-slate-800">
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Net Sales Revenue</p>
              <p className="text-xl font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financialSummary.netRevenueMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.netRevenueMinor}
                  previous={prevFinancialSummary.netRevenueMinor}
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">After customer refunds</p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Gross Margin</p>
              <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-1">
                {financialSummary.grossMarginPct}%
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.grossProfitMinor}
                  previous={prevFinancialSummary.grossProfitMinor}
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {formatMoney(financialSummary.grossProfitMinor, currency)} profit ex-tax
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Expense Ratio</p>
              <p className="text-xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-1">
                {financialSummary.expenseRatioPct}%
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.expensesMinor}
                  previous={prevFinancialSummary.expensesMinor}
                  inverse
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {formatMoney(financialSummary.expensesMinor, currency)} spend
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Net Operating Result</p>
              <p
                className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                  financialSummary.netOperatingResultMinor >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                <AnimatedCounter
                  value={financialSummary.netOperatingResultMinor}
                  formatter={(v) => formatMoney(Math.round(v), currency)}
                />
              </p>
              <div className="mt-1">
                <SwingIndicator
                  current={financialSummary.netOperatingResultMinor}
                  previous={prevFinancialSummary.netOperatingResultMinor}
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                {financialSummary.netMarginPct}% net operating margin
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="lg:col-span-2 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white mb-1">
                Revenue vs COGS &amp; Operating Expenses
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mb-4">Period profitability comparison</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <AreaChart data={timelineSeries}>
                    <defs>
                      <linearGradient id="finRevGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#2563EB" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="finCogsGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0D9488" stopOpacity={0.26} />
                        <stop offset="95%" stopColor="#0D9488" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="finExpGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.22} />
                        <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridStroke} />
                    <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={currency} />} />
                    <Area
                      type="monotone"
                      dataKey="revenue"
                      name={`Revenue (${currency})`}
                      stroke="#2563EB"
                      fill="url(#finRevGrad)"
                      strokeWidth={2.5}
                    />
                    <Area
                      type="monotone"
                      dataKey="cogs"
                      name={`COGS (${currency})`}
                      stroke="#0D9488"
                      fill="url(#finCogsGrad)"
                      strokeWidth={2.25}
                    />
                    <Area
                      type="monotone"
                      dataKey="expenses"
                      name={`Expenses (${currency})`}
                      stroke="#F59E0B"
                      fill="url(#finExpGrad)"
                      strokeWidth={1.75}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white mb-1">
                Expenses by Category
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mb-4 font-mono">
                {filteredExpenses.length} voucher(s) matched
              </p>
              {expenseByCategory.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-600 dark:text-slate-300">
                  No expenses match the current filters.
                </p>
              ) : (
                <div className="space-y-3">
                  {expenseByCategory.map((ex, idx) => (
                    <div key={ex.category} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {ex.category} ({ex.count})
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                          {formatMoney(ex.amountMinor, currency)} ({ex.sharePct}%)
                        </span>
                      </div>
                      <div className="h-2 bg-[#F5F7FB] dark:bg-slate-800 rounded-full overflow-hidden">
                        <motion.div
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: 1 }}
                          transition={{ duration: 0.45, delay: idx * 0.04, ease: CORP_EASE }}
                          className="h-full rounded-full"
                          style={{
                            transformOrigin: 'left',
                            width: `${Math.max(4, ex.sharePct)}%`,
                            backgroundColor: ex.hex,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-2.5">
              <div className="border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Income, Cost &amp; Net Operating Statement
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Separates Gross Revenue, Refunds, {taxLabel} (
                  {taxInclusive ? 'extracted from selling price' : 'added at checkout'}), COGS, and Expenses.
                </p>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                {[
                  ['Gross Sales Revenue', financialSummary.grossRevenueMinor, 'text-[#172033] dark:text-slate-100'],
                  ['Less: Customer Refunds Processed', -financialSummary.refundsMinor, 'text-rose-700 dark:text-rose-400'],
                  ['Net Sales Revenue', financialSummary.netRevenueMinor, 'text-[#172033] dark:text-slate-100 font-semibold'],
                  [`Less: Tax Liability (${taxLabel})`, -financialSummary.taxMinor, 'text-slate-600 dark:text-slate-300'],
                  ['Less: Cost of Goods Sold (COGS)', -financialSummary.cogsMinor, 'text-slate-600 dark:text-slate-300'],
                  [
                    'Gross Profit (Net Revenue − Tax − COGS)',
                    financialSummary.grossProfitMinor,
                    'text-emerald-700 dark:text-emerald-400 font-bold',
                  ],
                  ['Less: Operating Expenses', -financialSummary.expensesMinor, 'text-rose-700 dark:text-rose-400'],
                  [
                    'Net Operating Result',
                    financialSummary.netOperatingResultMinor,
                    'text-[#172033] dark:text-white font-bold text-sm',
                  ],
                ].map(([label, val, cls]) => (
                  <div key={String(label)} className="py-2.5 flex items-center justify-between">
                    <span className="text-slate-700 dark:text-slate-200">{label}</span>
                    <span className={`font-mono tabular-nums ${cls}`}>
                      {formatMoney(Number(val), currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
              <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Cash Register Shift Reconciliation ({filteredCashSessions.length})
                </h3>
                <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">Expected vs actual close</span>
              </div>
              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200 z-10">
                    <tr>
                      <th className="py-2 px-4">Cashier · Branch</th>
                      <th className="py-2 px-4">Status</th>
                      <th className="py-2 px-4 text-right">Expected</th>
                      <th className="py-2 px-4 text-right">Actual</th>
                      <th className="py-2 px-4 text-right">Variance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                    {filteredCashSessions.slice(0, 25).map((cs) => {
                      const diff = cs.differenceMinor || 0;
                      return (
                        <tr key={cs.sessionId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                          <td className="py-2.5 px-4">
                            <p className="font-semibold text-[#172033] dark:text-slate-100">{cs.cashierName || cs.cashierId}</p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300">
                              {branchMap.get(cs.branchId) || cs.branchId}
                            </p>
                          </td>
                          <td className="py-2.5 px-4 capitalize text-slate-700 dark:text-slate-200">{cs.status}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            <div>{formatMoney(cs.expectedClosingBalanceMinor, currency)}</div>
                            {cs.cashWithdrawalsMinor > 0 && (
                              <div className="text-[10px] text-rose-600 dark:text-rose-400">
                                Withdrawals/Exp: -{formatMoney(cs.cashWithdrawalsMinor, currency)}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {cs.actualClosingBalanceMinor !== undefined
                              ? formatMoney(cs.actualClosingBalanceMinor, currency)
                              : '—'}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${
                              diff === 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {cs.status === 'open'
                              ? 'Open'
                              : `${diff > 0 ? '+' : ''}${formatMoney(diff, currency)}`}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredCashSessions.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-600 dark:text-slate-300">
                          No cash shifts match the current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 6: BRANCHES, PURCHASING & AUDIT */}
      {tab === 'operations' && (
        <motion.div
          key="operations"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: CORP_EASE }}
        >
        <FeatureGate feature="advanced_analytics">
          <div className="space-y-3">
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
              <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Branch Performance Comparison
                </h3>
                <span className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                  {branchPerformance.length} authorized branch(es)
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200">
                      <th className="py-2.5 px-4">Branch</th>
                      <th className="py-2.5 px-4 text-right">Sales</th>
                      <th className="py-2.5 px-4 text-right">Avg Basket</th>
                      <th className="py-2.5 px-4 text-right">Net Revenue</th>
                      <th className="py-2.5 px-4 text-right">Gross Profit</th>
                      <th className="py-2.5 px-4 text-right">Margin %</th>
                      <th className="py-2.5 px-4 text-right">Expenses</th>
                      <th className="py-2.5 px-4 text-right">Net Operating</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                    {branchPerformance.map((bp) => (
                      <tr key={bp.branchId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="py-2.5 px-4 font-semibold text-[#172033] dark:text-slate-100">{bp.branchName}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">{bp.txCount}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMoney(bp.avgBasketMinor, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMoney(bp.netRevenueMinor, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                          {formatMoney(bp.grossProfitMinor, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {bp.marginPct}%
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">
                          {formatMoney(bp.expensesMinor, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-[#172033] dark:text-slate-100">
                          {formatMoney(bp.netOperatingMinor, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white mb-3">
                  Cashier Productivity &amp; Shift Variance
                </h3>
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs max-h-72 overflow-y-auto">
                  {cashierPerformance.length === 0 ? (
                    <p className="py-6 text-center text-slate-600 dark:text-slate-300">
                      No cashier sales or shift activity in range.
                    </p>
                  ) : (
                    cashierPerformance.map((c) => {
                      const avgTicket = c.count > 0 ? Math.round(c.totalMinor / c.count) : 0;
                      return (
                        <div key={c.uid} className="py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-[#172033] dark:text-slate-100">{c.name}</p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                              {c.count} txns · Avg {formatMoney(avgTicket, currency)} ·{' '}
                              {c.shiftsClosed} closed shift(s)
                            </p>
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <p className="font-semibold text-[#172033] dark:text-slate-100">
                              {formatMoney(c.totalMinor, currency)}
                            </p>
                            {c.shiftsClosed > 0 && (
                              <p
                                className={`text-[11px] ${
                                  c.varianceMinor === 0
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-700 dark:text-rose-400'
                                }`}
                              >
                                Variance: {c.varianceMinor > 0 ? '+' : ''}
                                {formatMoney(c.varianceMinor, currency)}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs corp-card-hover p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    Procurement &amp; Supplier Spend
                  </h3>
                  <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                    {suppliers.length} suppliers
                  </span>
                </div>
                <div className="grid grid-cols-3 divide-x divide-[#E2E8F0] dark:divide-slate-800 border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] rounded-xl text-xs">
                  <div className="p-3">
                    <p className="text-slate-600 dark:text-slate-300">POs in Range</p>
                    <p className="text-base font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                      {procurementAnalytics.totalCount}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-slate-600 dark:text-slate-300">Total Spend</p>
                    <p className="text-base font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-0.5">
                      {formatMoney(procurementAnalytics.totalPoValueMinor, currency)}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-slate-600 dark:text-slate-300">Pending POs</p>
                    <p className="text-base font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                      {procurementAnalytics.pendingCount}
                    </p>
                  </div>
                </div>
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                  {procurementAnalytics.topSuppliers.length === 0 ? (
                    <p className="py-4 text-center text-slate-600 dark:text-slate-300">
                      No purchase orders match the current filters.
                    </p>
                  ) : (
                    procurementAnalytics.topSuppliers.map((sup) => (
                      <div key={sup.name} className="py-2 flex items-center justify-between">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {sup.name} ({sup.count} POs)
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                          {formatMoney(sup.totalMinor, currency)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center rounded-lg bg-[#16A34A]/10 dark:bg-emerald-950/50 w-7 h-7 text-emerald-600 dark:text-emerald-400">
                    <ShieldCheck className="w-4 h-4" />
                  </span>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    Recent Security &amp; Operations Audit Trail ({filteredAuditLogs.length})
                  </h3>
                </div>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs max-h-64 overflow-y-auto">
                {filteredAuditLogs.length === 0 ? (
                  <p className="py-6 text-center text-slate-600 dark:text-slate-300">
                    No audit events match the current filters.
                  </p>
                ) : (
                  filteredAuditLogs.slice(0, 20).map((log) => (
                    <div key={log.logId} className="py-2 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#172033] dark:text-slate-100">
                          {log.action} · {log.resourceType}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatDateTime(log.createdAt)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {log.details || `${log.resourceType}:${log.resourceId}`}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </FeatureGate>
        </motion.div>
      )}

      {/* TAB 7: AR / AP AGING */}
      {tab === 'aging' && (
        <motion.div
          key="aging"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: CORP_EASE }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Accounts Receivable (AR) Aging
                </h3>
                <span className="text-xs font-mono tabular-nums font-bold text-rose-700 dark:text-rose-400">
                  {formatMoney(arAgingReport.totals.totalMinor, currency)}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">0–30 Days</p>
                  <p className="font-mono tabular-nums font-bold text-[#172033] dark:text-white mt-0.5">
                    {formatMoney(arAgingReport.totals.current0To30Minor, currency)}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">31–60 Days</p>
                  <p className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                    {formatMoney(arAgingReport.totals.days31To60Minor, currency)}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">61–90 Days</p>
                  <p className="font-mono tabular-nums font-bold text-orange-700 dark:text-orange-400 mt-0.5">
                    {formatMoney(arAgingReport.totals.days61To90Minor, currency)}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/70">
                  <p className="text-[11px] text-rose-800 dark:text-rose-200">90+ Days</p>
                  <p className="font-mono tabular-nums font-bold text-[#DC2626] dark:text-red-400 mt-0.5">
                    {formatMoney(arAgingReport.totals.days90PlusMinor, currency)}
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Accounts Payable (AP) Aging
                </h3>
                <span className="text-xs font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                  {formatMoney(apAgingReport.totals.totalMinor, currency)}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">0–30 Days</p>
                  <p className="font-mono tabular-nums font-bold text-[#172033] dark:text-white mt-0.5">
                    {formatMoney(apAgingReport.totals.current0To30Minor, currency)}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">31–60 Days</p>
                  <p className="font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                    {formatMoney(apAgingReport.totals.days31To60Minor, currency)}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">61–90 Days</p>
                  <p className="font-mono tabular-nums font-bold text-orange-700 dark:text-orange-400 mt-0.5">
                    {formatMoney(apAgingReport.totals.days61To90Minor, currency)}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/70">
                  <p className="text-[11px] text-rose-800 dark:text-rose-200">90+ Days</p>
                  <p className="font-mono tabular-nums font-bold text-[#DC2626] dark:text-red-400 mt-0.5">
                    {formatMoney(apAgingReport.totals.days90PlusMinor, currency)}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-2.5 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between">
              <h4 className="text-xs font-bold text-[#172033] dark:text-white">
                Customer Receivables Breakdown ({arAgingReport.rows.length})
              </h4>
              <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                FIFO Settlement Aging
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 font-semibold">
                  <tr>
                    <th className="py-2 px-4">Customer</th>
                    <th className="py-2 px-4">Oldest Ref</th>
                    <th className="py-2 px-4 text-right">0–30d</th>
                    <th className="py-2 px-4 text-right">31–60d</th>
                    <th className="py-2 px-4 text-right">61–90d</th>
                    <th className="py-2 px-4 text-right">90+d</th>
                    <th className="py-2 px-4 text-right">Total Owed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {arAgingReport.rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-600 dark:text-slate-300">
                        No open customer credit balances.
                      </td>
                    </tr>
                  ) : (
                    arAgingReport.rows.map((r) => (
                      <tr key={r.customerId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-4 font-semibold text-[#172033] dark:text-white">
                          {r.customerName}
                          <p className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                            {branchMap.get(r.branchId) || r.branchId}
                          </p>
                        </td>
                        <td className="py-2 px-4 font-mono text-slate-600 dark:text-slate-300">
                          {r.oldestSaleNumber || 'Account'} ({r.buckets.oldestDays}d)
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums">
                          {formatMoney(r.buckets.current0To30Minor, currency)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          {formatMoney(r.buckets.days31To60Minor, currency)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-orange-700 dark:text-orange-400">
                          {formatMoney(r.buckets.days61To90Minor, currency)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-[#DC2626] dark:text-red-400">
                          {formatMoney(r.buckets.days90PlusMinor, currency)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums font-bold text-[#172033] dark:text-white">
                          {formatMoney(r.buckets.totalMinor, currency)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-2.5 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between">
              <h4 className="text-xs font-bold text-[#172033] dark:text-white">
                Supplier Payables Breakdown ({apAgingReport.rows.length})
              </h4>
              <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                Open Purchase Orders
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 font-semibold">
                  <tr>
                    <th className="py-2 px-4">Supplier</th>
                    <th className="py-2 px-4">Oldest PO / Due</th>
                    <th className="py-2 px-4 text-right">0–30d</th>
                    <th className="py-2 px-4 text-right">31–60d</th>
                    <th className="py-2 px-4 text-right">61–90d</th>
                    <th className="py-2 px-4 text-right">90+d</th>
                    <th className="py-2 px-4 text-right">Total Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {apAgingReport.rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-600 dark:text-slate-300">
                        No open supplier payable balances.
                      </td>
                    </tr>
                  ) : (
                    apAgingReport.rows.map((r) => (
                      <tr key={r.supplierId} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-4 font-semibold text-[#172033] dark:text-white">
                          {r.supplierName}
                          <p className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                            {r.openPoCount} open PO(s)
                          </p>
                        </td>
                        <td className="py-2 px-4 font-mono text-slate-600 dark:text-slate-300">
                          {r.oldestPurchaseNumber || 'PO'} ({r.buckets.oldestDays}d)
                          {r.nearestDueDate ? ` · Due ${r.nearestDueDate}` : ''}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums">
                          {formatMoney(r.buckets.current0To30Minor, currency)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          {formatMoney(r.buckets.days31To60Minor, currency)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-orange-700 dark:text-orange-400">
                          {formatMoney(r.buckets.days61To90Minor, currency)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-[#DC2626] dark:text-red-400">
                          {formatMoney(r.buckets.days90PlusMinor, currency)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums font-bold text-[#172033] dark:text-white">
                          {formatMoney(r.buckets.totalMinor, currency)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 8: CUSTOM REPORT BUILDER */}
      {tab === 'custom' && (
        <motion.div
          key="custom"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: CORP_EASE }}
        >
          <FeatureGate feature="custom_reports">
            <div className="space-y-3">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                <div className="lg:col-span-8 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-2.5">
                    <div>
                      <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                        Custom Report Builder
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Choose a live dataset, select columns, set sort order, and export to CSV or PDF.
                      </p>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-[#2563EB] dark:text-blue-400 font-semibold">
                      {customBuiltReport.rows.length} row(s)
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Source Dataset
                      </label>
                      <select
                        value={customDataset}
                        onChange={(e) => handleCustomDatasetChange(e.target.value as CustomReportDataset)}
                        className="w-full h-8.5 px-2.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      >
                        {(Object.keys(CUSTOM_DATASET_SCHEMAS) as CustomReportDataset[]).map((key) => (
                          <option key={key} value={key}>
                            {CUSTOM_DATASET_SCHEMAS[key].label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Sort By Column
                      </label>
                      <select
                        value={customSortBy}
                        onChange={(e) => setCustomSortBy(e.target.value)}
                        className="w-full h-8.5 px-2.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      >
                        {CUSTOM_DATASET_SCHEMAS[customDataset].columns.map((col) => (
                          <option key={col.key} value={col.key}>
                            {col.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Direction
                      </label>
                      <select
                        value={customSortDir}
                        onChange={(e) => setCustomSortDir(e.target.value as 'asc' | 'desc')}
                        className="w-full h-8.5 px-2.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      >
                        <option value="desc">Descending (High → Low)</option>
                        <option value="asc">Ascending (Low → High)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                      Visible Columns
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {CUSTOM_DATASET_SCHEMAS[customDataset].columns.map((col) => {
                        const checked = customColumns.includes(col.key);
                        return (
                          <label
                            key={col.key}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs cursor-pointer select-none transition-colors ${
                              checked
                                ? 'bg-[#EFF6FF] dark:bg-blue-950/60 border-[#2563EB]/40 dark:border-blue-500/40 text-[#1D4ED8] dark:text-blue-200 font-semibold'
                                : 'bg-[#F5F7FB] dark:bg-[#0B1320] border-[#E2E8F0] dark:border-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setCustomColumns((prev) =>
                                  prev.includes(col.key)
                                    ? prev.length > 1
                                      ? prev.filter((k) => k !== col.key)
                                      : prev
                                    : [...prev, col.key]
                                );
                              }}
                              className="accent-[#2563EB]"
                            />
                            {col.label}
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <form onSubmit={(e) => void handleSaveCustomTemplate(e)} className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                    <input
                      type="text"
                      required
                      value={customTemplateName}
                      onChange={(e) => setCustomTemplateName(e.target.value)}
                      placeholder="Template name (e.g., Weekly High-Value Accra Sales)"
                      className="flex-1 min-w-[220px] h-8.5 px-3 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                    <button
                      type="submit"
                      disabled={savingTemplate}
                      className="inline-flex items-center gap-1.5 h-8.5 px-3.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingTemplate ? 'Saving...' : 'Save Template'}
                    </button>
                  </form>
                </div>

                <div className="lg:col-span-4 bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-2">
                    <h4 className="text-xs font-bold text-[#172033] dark:text-white uppercase tracking-wide">
                      Saved Report Templates ({customReports.length})
                    </h4>
                  </div>
                  <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 max-h-56 overflow-y-auto text-xs">
                    {customReports.length === 0 ? (
                      <p className="py-6 text-center text-slate-600 dark:text-slate-300">
                        No saved templates yet.
                      </p>
                    ) : (
                      customReports.map((tpl) => (
                        <div key={tpl.reportId} className="py-2 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setCustomDataset(tpl.dataset);
                              setCustomColumns(tpl.selectedColumns);
                              setCustomSortBy(tpl.sortBy || '');
                              setCustomSortDir(tpl.sortDirection);
                              notify('info', 'Template Loaded', `Applied "${tpl.name}".`);
                            }}
                            className="text-left min-w-0 flex-1 hover:text-[#2563EB] dark:hover:text-blue-400 transition-colors"
                          >
                            <p className="font-semibold text-[#172033] dark:text-slate-100 truncate">
                              {tpl.name}
                            </p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300">
                              {CUSTOM_DATASET_SCHEMAS[tpl.dataset]?.label || tpl.dataset} · {tpl.selectedColumns.length} cols
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteCustomReportTemplate(tpl.reportId)}
                            title="Delete template"
                            className="p-1.5 rounded-xl text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
                <div className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-2.5 flex items-center justify-between">
                  <h4 className="text-xs font-bold text-[#172033] dark:text-white">
                    {customBuiltReport.title}
                  </h4>
                  <span className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                    Showing top {Math.min(100, customBuiltReport.rows.length)} of {customBuiltReport.rows.length}
                  </span>
                </div>
                <div className="overflow-x-auto max-h-[420px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 font-semibold z-10">
                      <tr>
                        {customBuiltReport.columns.map((col) => (
                          <th
                            key={col.key}
                            className={`py-2 px-3 whitespace-nowrap ${col.numeric ? 'text-right' : 'text-left'}`}
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                      {customBuiltReport.rows.slice(0, 100).map((row, idx) => (
                        <tr key={idx} className="hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/50 transition-colors">
                          {row.map((cell, cIdx) => {
                            const isNum = customBuiltReport.columns[cIdx]?.numeric;
                            return (
                              <td
                                key={cIdx}
                                className={`py-2 px-3 whitespace-nowrap ${
                                  isNum
                                    ? 'text-right font-mono tabular-nums text-slate-800 dark:text-slate-200'
                                    : 'text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                {cell}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                      {customBuiltReport.rows.length === 0 && (
                        <tr>
                          <td
                            colSpan={customBuiltReport.columns.length}
                            className="py-8 text-center text-slate-600 dark:text-slate-300"
                          >
                            No records match the current report filters.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </FeatureGate>
        </motion.div>
      )}
      </AnimatePresence>

      <PrintOptionsModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printOpen ? buildReportDocument() : null}
      />
    </div>
    </MotionConfig>
  );
}
