import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  BarChart2,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  LayoutDashboard,
  Package,
  PlusCircle,
  ReceiptText,
  RotateCcw,
  ShoppingBag,
  ShoppingCart,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AnimatedCounter,
  AnimatedSegmentedControl,
  CORP_EASE,
  CorporateChartCard,
  CorporateChartTooltip,
  RadialArcGauge,
  SwingIndicator,
} from '../components/AnalyticsPrimitives';
import { DashboardStockNotificationPanel } from '../components/DashboardStockNotificationPanel';
import {
  OfflineConnectivityBadge,
  ShiftSyncVisibilityPanel,
} from '../components/OfflineStatusIndicator';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { useOfflineQueueState } from '../hooks/useOfflineQueueState';
import {
  computeBranchLowStockAlerts,
  summarizeAlertsByBranch,
} from '../lib/inventoryAlerts';
import {
  type DatePreset,
  formatDateTime,
  formatMoney,
  fromMinorUnits,
  resolveDateRange,
  timestampToDate,
} from '../lib/money';
import { replayOfflineSalesQueue } from '../services/offlineSyncService';
import { sanitizeImageSrc } from '../lib/url';

type PerfGranularity = 'daily' | 'weekly' | 'monthly' | 'yearly';
type PerfMetricView = 'rev_tx' | 'profit_exp' | 'margin';

const CHART_PALETTE = ['#2563EB', '#0D9488', '#3B82F6', '#16A34A', '#F59E0B', '#0EA5E9'];

const PAYMENT_STYLES: Record<
  string,
  { label: string; bar: string; hex: string }
> = {
  cash: { label: 'Cash', bar: 'bg-[#2563EB]', hex: '#2563EB' },
  mobile_money: { label: 'Mobile Money', bar: 'bg-[#F59E0B]', hex: '#F59E0B' },
  card: { label: 'Card', bar: 'bg-[#0D9488]', hex: '#0D9488' },
  bank_transfer: { label: 'Bank Transfer', bar: 'bg-[#0EA5E9]', hex: '#0EA5E9' },
  split: { label: 'Split Payment', bar: 'bg-[#16A34A]', hex: '#16A34A' },
  credit: { label: 'Credit', bar: 'bg-[#64748B]', hex: '#64748B' },
  store_credit: { label: 'Store Credit', bar: 'bg-[#3B82F6]', hex: '#3B82F6' },
};

function getSaleStatusTone(status: string): 'success' | 'danger' | 'warning' | 'neutral' {
  if (status === 'completed') return 'success';
  if (status === 'cancelled' || status === 'refunded') return 'danger';
  if (status === 'partially_refunded') return 'warning';
  return 'neutral';
}

function getIsoWeekStart(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function DashboardPage() {
  const {
    userProfile,
    userRole,
    organization,
    systemSettings,
    authorizedBranches,
    branches,
    activeBranchId,
    activeBranch,
    setActiveBranchId,
    isSuperAdmin,
    hasPermission,
  } = useAuth();
  const {
    sales,
    expenses,
    products,
    categories,
    branchInventory,
    stockMovements,
    customers,
    refunds,
    purchases,
    stockTransfers,
    stockBatches,
    cashSessions,
    auditLogs,
    notifications,
  } = useData();
  const { theme } = useTheme();
  const { notify } = useToast();
  const isDark = theme === 'dark';
  const chartGridStroke = isDark ? 'rgba(148, 163, 184, 0.14)' : '#E2E8F0';
  const chartAxisTick = { fontSize: 11, fill: isDark ? '#94A3B8' : '#475569' };
  const emptyPieFill = isDark ? '#1E293B' : '#E2E8F0';
  const compactAxisNumber = (v: number) => {
    const abs = Math.abs(v);
    if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${(v / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
    return String(Math.round(v));
  };

  const [datePreset, setDatePreset] = useState<DatePreset>('last30');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [perfGranularity, setPerfGranularity] = useState<PerfGranularity>('daily');
  const [perfMetricView, setPerfMetricView] = useState<PerfMetricView>('rev_tx');
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);

  const sym = organization?.currencySymbol || 'GH₵';
  const firstName = (userProfile?.fullName || 'User').trim().split(' ')[0];

  const { start, end } = useMemo(
    () => resolveDateRange(datePreset, customStart, customEnd),
    [datePreset, customStart, customEnd]
  );

  const prevRange = useMemo(() => {
    const durationMs = Math.max(86_400_000, end.getTime() - start.getTime() + 1);
    const prevEnd = new Date(start.getTime() - 1);
    const prevStart = new Date(prevEnd.getTime() - durationMs + 1);
    return { start: prevStart, end: prevEnd };
  }, [start, end]);

  const inRange = (ts: unknown) => {
    const t = timestampToDate(ts).getTime();
    return t >= start.getTime() && t <= end.getTime();
  };

  const inPrevRange = (ts: unknown) => {
    const t = timestampToDate(ts).getTime();
    return t >= prevRange.start.getTime() && t <= prevRange.end.getTime();
  };

  const branchById = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b])),
    [branches]
  );

  const productById = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const branchBaseSales = useMemo(
    () => (isSuperAdmin ? sales : sales.filter((s) => s.branchId === activeBranchId)),
    [sales, isSuperAdmin, activeBranchId]
  );

  const branchBaseExpenses = useMemo(
    () => (isSuperAdmin ? expenses : expenses.filter((e) => e.branchId === activeBranchId)),
    [expenses, isSuperAdmin, activeBranchId]
  );

  // Current Period Scoped Data
  const scopedSales = useMemo(
    () => branchBaseSales.filter((s) => s.saleStatus !== 'cancelled' && inRange(s.createdAt)),
    [branchBaseSales, start, end]
  );

  const scopedExpenses = useMemo(
    () => branchBaseExpenses.filter((e) => e.approvalStatus === 'approved' && inRange(e.createdAt)),
    [branchBaseExpenses, start, end]
  );

  const scopedRefunds = useMemo(() => {
    const base = isSuperAdmin ? refunds : refunds.filter((r) => r.branchId === activeBranchId);
    return base.filter((r) => r.status === 'processed' && inRange(r.createdAt));
  }, [refunds, isSuperAdmin, activeBranchId, start, end]);

  // Previous Period Scoped Data
  const prevScopedSales = useMemo(
    () => branchBaseSales.filter((s) => s.saleStatus !== 'cancelled' && inPrevRange(s.createdAt)),
    [branchBaseSales, prevRange]
  );

  const prevScopedExpenses = useMemo(
    () => branchBaseExpenses.filter((e) => e.approvalStatus === 'approved' && inPrevRange(e.createdAt)),
    [branchBaseExpenses, prevRange]
  );

  const prevScopedRefunds = useMemo(() => {
    const base = isSuperAdmin ? refunds : refunds.filter((r) => r.branchId === activeBranchId);
    return base.filter((r) => r.status === 'processed' && inPrevRange(r.createdAt));
  }, [refunds, isSuperAdmin, activeBranchId, prevRange]);

  const scopedInventory = useMemo(
    () =>
      isSuperAdmin
        ? branchInventory
        : branchInventory.filter((i) => i.branchId === activeBranchId),
    [branchInventory, isSuperAdmin, activeBranchId]
  );

  const todayStats = useMemo(() => {
    const todayRange = resolveDateRange('today');
    const yestRange = resolveDateRange('yesterday');
    const activeSales = branchBaseSales.filter((s) => s.saleStatus !== 'cancelled');

    const todaySalesList = activeSales.filter((s) => {
      const t = timestampToDate(s.createdAt).getTime();
      return t >= todayRange.start.getTime() && t <= todayRange.end.getTime();
    });
    const yestSalesList = activeSales.filter((s) => {
      const t = timestampToDate(s.createdAt).getTime();
      return t >= yestRange.start.getTime() && t <= yestRange.end.getTime();
    });

    return {
      todayRevMinor: todaySalesList.reduce((acc, s) => acc + s.totalMinor, 0),
      yestRevMinor: yestSalesList.reduce((acc, s) => acc + s.totalMinor, 0),
      todayCount: todaySalesList.length,
      latestSale: activeSales[0] || null,
    };
  }, [branchBaseSales]);

  const financials = useMemo(() => {
    const revenueMinor = scopedSales.reduce((s, x) => s + x.totalMinor, 0);
    const cogsMinor = scopedSales.reduce((s, x) => s + x.cogsMinor, 0);
    const refundsMinor = scopedRefunds.reduce((s, x) => s + x.refundTotalMinor, 0);
    const expensesMinor = scopedExpenses.reduce((s, x) => s + x.amountMinor, 0);
    const grossProfitMinor = revenueMinor - refundsMinor - cogsMinor;
    const netProfitMinor = grossProfitMinor - expensesMinor;
    const grossMarginPct =
      revenueMinor > 0 ? Math.round((grossProfitMinor / revenueMinor) * 1000) / 10 : 0;
    const inventoryValuationMinor = scopedInventory.reduce(
      (s, i) => s + Math.max(0, i.quantityAvailable) * i.costPriceMinor,
      0
    );
    const totalUnitsOnHand = scopedInventory.reduce(
      (s, i) => s + Math.max(0, i.quantityAvailable),
      0
    );
    const aovMinor =
      scopedSales.length > 0 ? Math.round(revenueMinor / scopedSales.length) : 0;

    return {
      salesCount: scopedSales.length,
      revenueMinor,
      cogsMinor,
      refundsMinor,
      expensesMinor,
      grossProfitMinor,
      netProfitMinor,
      grossMarginPct,
      inventoryValuationMinor,
      totalUnitsOnHand,
      aovMinor,
    };
  }, [scopedSales, scopedRefunds, scopedExpenses, scopedInventory]);

  const prevFinancials = useMemo(() => {
    const revenueMinor = prevScopedSales.reduce((s, x) => s + x.totalMinor, 0);
    const cogsMinor = prevScopedSales.reduce((s, x) => s + x.cogsMinor, 0);
    const refundsMinor = prevScopedRefunds.reduce((s, x) => s + x.refundTotalMinor, 0);
    const expensesMinor = prevScopedExpenses.reduce((s, x) => s + x.amountMinor, 0);
    const grossProfitMinor = revenueMinor - refundsMinor - cogsMinor;
    const netProfitMinor = grossProfitMinor - expensesMinor;
    return {
      salesCount: prevScopedSales.length,
      revenueMinor,
      grossProfitMinor,
      netProfitMinor,
      expensesMinor,
    };
  }, [prevScopedSales, prevScopedRefunds, prevScopedExpenses]);

  const dashboardScopeBranches = useMemo(() => {
    if (isSuperAdmin) return branches;
    return activeBranch ? [activeBranch] : authorizedBranches;
  }, [isSuperAdmin, branches, activeBranch, authorizedBranches]);

  const activeBranchesCount = useMemo(
    () => dashboardScopeBranches.filter((b) => b.status === 'active').length,
    [dashboardScopeBranches]
  );

  const branchLowStockAlerts = useMemo(
    () =>
      computeBranchLowStockAlerts({
        products,
        branchInventory,
        branches: dashboardScopeBranches,
      }),
    [products, branchInventory, dashboardScopeBranches]
  );

  const outOfStockCount = useMemo(
    () => branchLowStockAlerts.filter((a) => a.severity === 'out_of_stock').length,
    [branchLowStockAlerts]
  );

  const branchAlertSummaries = useMemo(
    () => summarizeAlertsByBranch(branchLowStockAlerts, dashboardScopeBranches),
    [branchLowStockAlerts, dashboardScopeBranches]
  );

  const activeBranchAlerts = useMemo(
    () => branchLowStockAlerts.filter((a) => a.branchId === activeBranchId),
    [branchLowStockAlerts, activeBranchId]
  );

  const activeProductsCount = useMemo(() => {
    const active = products.filter((p) => p.status === 'active');
    if (isSuperAdmin) return active.length;
    const branchProdIds = new Set(scopedInventory.map((i) => i.productId));
    return active.filter(
      (p) =>
        branchProdIds.has(p.productId) ||
        !p.availableBranchIds?.length ||
        p.availableBranchIds.includes(activeBranchId)
    ).length;
  }, [products, isSuperAdmin, scopedInventory, activeBranchId]);

  const customerStats = useMemo(() => {
    const scoped = isSuperAdmin
      ? customers
      : customers.filter((c) => !c.branchId || c.branchId === activeBranchId);
    const repeatCount = scoped.filter((c) => (c.transactionCount || 0) > 1).length;
    const creditTotalMinor = scoped.reduce((sum, c) => sum + (c.creditBalanceMinor || 0), 0);
    return {
      total: scoped.length,
      repeatCount,
      creditTotalMinor,
    };
  }, [customers, isSuperAdmin, activeBranchId]);

  // Daily / Weekly / Monthly / Yearly Revenue & Sales Performance Data
  const performanceSeries = useMemo(() => {
    type Bucket = {
      key: string;
      label: string;
      revenue: number;
      grossProfit: number;
      expenses: number;
      txCount: number;
      marginPct: number;
    };

    const allActiveSales = branchBaseSales.filter((s) => s.saleStatus !== 'cancelled');
    const allApprovedExpenses = branchBaseExpenses.filter((e) => e.approvalStatus === 'approved');
    const now = new Date();

    if (perfGranularity === 'daily') {
      const diffDays = Math.max(
        1,
        Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1
      );

      if (diffDays <= 2) {
        const slots = [0, 3, 6, 9, 12, 15, 18, 21];
        const map = new Map<number, Bucket>();
        for (const h of slots) {
          map.set(h, {
            key: String(h),
            label: `${String(h).padStart(2, '0')}:00`,
            revenue: 0,
            grossProfit: 0,
            expenses: 0,
            txCount: 0,
            marginPct: 0,
          });
        }
        for (const s of scopedSales) {
          const slot = Math.floor(timestampToDate(s.createdAt).getHours() / 3) * 3;
          const b = map.get(slot);
          if (b) {
            b.revenue += fromMinorUnits(s.totalMinor);
            b.grossProfit += fromMinorUnits(s.totalMinor - s.cogsMinor);
            b.txCount += 1;
          }
        }
        for (const ex of scopedExpenses) {
          const slot = Math.floor(timestampToDate(ex.createdAt).getHours() / 3) * 3;
          const b = map.get(slot);
          if (b) b.expenses += fromMinorUnits(ex.amountMinor);
        }
        return Array.from(map.values()).map((r) => ({
          ...r,
          marginPct: r.revenue > 0 ? Math.round((r.grossProfit / r.revenue) * 1000) / 10 : 0,
        }));
      }

      const totalDays = Math.min(diffDays, 31);
      const cursor = new Date(end);
      cursor.setHours(0, 0, 0, 0);
      cursor.setDate(cursor.getDate() - (totalDays - 1));

      const map = new Map<string, Bucket>();
      for (let i = 0; i < totalDays; i++) {
        const d = new Date(cursor);
        d.setDate(cursor.getDate() + i);
        const key = d.toISOString().slice(0, 10);
        map.set(key, {
          key,
          label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          revenue: 0,
          grossProfit: 0,
          expenses: 0,
          txCount: 0,
          marginPct: 0,
        });
      }
      for (const s of scopedSales) {
        const key = timestampToDate(s.createdAt).toISOString().slice(0, 10);
        const b = map.get(key);
        if (b) {
          b.revenue += fromMinorUnits(s.totalMinor);
          b.grossProfit += fromMinorUnits(s.totalMinor - s.cogsMinor);
          b.txCount += 1;
        }
      }
      for (const ex of scopedExpenses) {
        const key = timestampToDate(ex.createdAt).toISOString().slice(0, 10);
        const b = map.get(key);
        if (b) b.expenses += fromMinorUnits(ex.amountMinor);
      }
      return Array.from(map.values()).map((r) => ({
        ...r,
        marginPct: r.revenue > 0 ? Math.round((r.grossProfit / r.revenue) * 1000) / 10 : 0,
      }));
    }

    if (perfGranularity === 'weekly') {
      const map = new Map<string, Bucket>();
      const thisWeek = getIsoWeekStart(now);
      for (let i = 11; i >= 0; i--) {
        const w = new Date(thisWeek);
        w.setDate(thisWeek.getDate() - i * 7);
        const key = w.toISOString().slice(0, 10);
        map.set(key, {
          key,
          label: w.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          revenue: 0,
          grossProfit: 0,
          expenses: 0,
          txCount: 0,
          marginPct: 0,
        });
      }
      for (const s of allActiveSales) {
        const wKey = getIsoWeekStart(timestampToDate(s.createdAt)).toISOString().slice(0, 10);
        const b = map.get(wKey);
        if (b) {
          b.revenue += fromMinorUnits(s.totalMinor);
          b.grossProfit += fromMinorUnits(s.totalMinor - s.cogsMinor);
          b.txCount += 1;
        }
      }
      for (const ex of allApprovedExpenses) {
        const wKey = getIsoWeekStart(timestampToDate(ex.createdAt)).toISOString().slice(0, 10);
        const b = map.get(wKey);
        if (b) b.expenses += fromMinorUnits(ex.amountMinor);
      }
      return Array.from(map.values()).map((r) => ({
        ...r,
        marginPct: r.revenue > 0 ? Math.round((r.grossProfit / r.revenue) * 1000) / 10 : 0,
      }));
    }

    if (perfGranularity === 'monthly') {
      const map = new Map<string, Bucket>();
      for (let i = 11; i >= 0; i--) {
        const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
        map.set(key, {
          key,
          label: m.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
          revenue: 0,
          grossProfit: 0,
          expenses: 0,
          txCount: 0,
          marginPct: 0,
        });
      }
      for (const s of allActiveSales) {
        const d = timestampToDate(s.createdAt);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const b = map.get(key);
        if (b) {
          b.revenue += fromMinorUnits(s.totalMinor);
          b.grossProfit += fromMinorUnits(s.totalMinor - s.cogsMinor);
          b.txCount += 1;
        }
      }
      for (const ex of allApprovedExpenses) {
        const d = timestampToDate(ex.createdAt);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const b = map.get(key);
        if (b) b.expenses += fromMinorUnits(ex.amountMinor);
      }
      return Array.from(map.values()).map((r) => ({
        ...r,
        marginPct: r.revenue > 0 ? Math.round((r.grossProfit / r.revenue) * 1000) / 10 : 0,
      }));
    }

    // Yearly
    const currentYear = now.getFullYear();
    const map = new Map<string, Bucket>();
    for (let y = currentYear - 4; y <= currentYear; y++) {
      const key = String(y);
      map.set(key, {
        key,
        label: key,
        revenue: 0,
        grossProfit: 0,
        expenses: 0,
        txCount: 0,
        marginPct: 0,
      });
    }
    for (const s of allActiveSales) {
      const y = String(timestampToDate(s.createdAt).getFullYear());
      const b = map.get(y);
      if (b) {
        b.revenue += fromMinorUnits(s.totalMinor);
        b.grossProfit += fromMinorUnits(s.totalMinor - s.cogsMinor);
        b.txCount += 1;
      }
    }
    for (const ex of allApprovedExpenses) {
      const y = String(timestampToDate(ex.createdAt).getFullYear());
      const b = map.get(y);
      if (b) b.expenses += fromMinorUnits(ex.amountMinor);
    }
    return Array.from(map.values()).map((r) => ({
      ...r,
      marginPct: r.revenue > 0 ? Math.round((r.grossProfit / r.revenue) * 1000) / 10 : 0,
    }));
  }, [
    perfGranularity,
    branchBaseSales,
    branchBaseExpenses,
    scopedSales,
    scopedExpenses,
    start,
    end,
  ]);

  // Daily Sparkline series (always matches selected window for KPI sparklines)
  const kpiSparklineData = useMemo(() => {
    const days = 14;
    const cursor = new Date(end);
    cursor.setHours(0, 0, 0, 0);
    cursor.setDate(cursor.getDate() - (days - 1));
    const map = new Map<string, { day: string; revenue: number; count: number; profit: number }>();
    for (let i = 0; i < days; i++) {
      const d = new Date(cursor);
      d.setDate(cursor.getDate() + i);
      const key = d.toISOString().slice(0, 10);
      map.set(key, { day: key, revenue: 0, count: 0, profit: 0 });
    }
    for (const s of branchBaseSales) {
      if (s.saleStatus === 'cancelled') continue;
      const key = timestampToDate(s.createdAt).toISOString().slice(0, 10);
      const row = map.get(key);
      if (row) {
        row.revenue += fromMinorUnits(s.totalMinor);
        row.profit += fromMinorUnits(s.totalMinor - s.cogsMinor);
        row.count += 1;
      }
    }
    return Array.from(map.values());
  }, [branchBaseSales, end]);

  // Branch Performance Comparison
  const branchComparisonData = useMemo(() => {
    const map = new Map<
      string,
      {
        branchId: string;
        name: string;
        fullName: string;
        revenueMinor: number;
        grossProfitMinor: number;
        salesCount: number;
      }
    >();
    for (const b of dashboardScopeBranches) {
      map.set(b.branchId, {
        branchId: b.branchId,
        name: b.branchCode,
        fullName: b.branchName,
        revenueMinor: 0,
        grossProfitMinor: 0,
        salesCount: 0,
      });
    }
    for (const s of scopedSales) {
      const entry = map.get(s.branchId);
      if (entry) {
        entry.revenueMinor += s.totalMinor;
        entry.grossProfitMinor += s.totalMinor - s.cogsMinor;
        entry.salesCount += 1;
      }
    }
    return Array.from(map.values())
      .map((v) => ({
        ...v,
        revenue: fromMinorUnits(v.revenueMinor),
        grossProfit: fromMinorUnits(v.grossProfitMinor),
      }))
      .sort((a, b) => b.revenueMinor - a.revenueMinor);
  }, [dashboardScopeBranches, scopedSales]);

  // Top Selling Products computed from real stockMovements + products + branchInventory
  const topSellingProducts = useMemo(() => {
    const cancelledSaleIds = new Set(
      branchBaseSales.filter((s) => s.saleStatus === 'cancelled').map((s) => s.saleId)
    );
    const invMap = new Map<string, number>();
    for (const inv of scopedInventory) {
      invMap.set(`${inv.branchId}_${inv.productId}`, inv.sellingPriceMinor);
    }

    const agg = new Map<
      string,
      {
        productId: string;
        name: string;
        sku: string;
        imageUrl?: string;
        unitsSold: number;
        revenueMinor: number;
      }
    >();

    for (const mov of stockMovements) {
      if (mov.movementType !== 'sale') continue;
      if (!isSuperAdmin && mov.branchId !== activeBranchId) continue;
      if (!inRange(mov.createdAt)) continue;
      if (mov.referenceId && cancelledSaleIds.has(mov.referenceId)) continue;

      const units = Math.abs(mov.quantity);
      if (units <= 0) continue;

      const prod = productById.get(mov.productId);
      const unitPrice =
        invMap.get(`${mov.branchId}_${mov.productId}`) ?? prod?.sellingPriceMinor ?? 0;

      const existing = agg.get(mov.productId) || {
        productId: mov.productId,
        name: prod?.name || 'Catalog Item',
        sku: prod?.sku || mov.productId.slice(0, 8),
        imageUrl: sanitizeImageSrc(prod?.imageUrl) ?? undefined,
        unitsSold: 0,
        revenueMinor: 0,
      };
      existing.unitsSold += units;
      existing.revenueMinor += Math.round(units * unitPrice);
      agg.set(mov.productId, existing);
    }

    return Array.from(agg.values())
      .sort((a, b) => b.unitsSold - a.unitsSold || b.revenueMinor - a.revenueMinor)
      .slice(0, 6);
  }, [
    stockMovements,
    branchBaseSales,
    scopedInventory,
    isSuperAdmin,
    activeBranchId,
    productById,
    start,
    end,
  ]);

  // Payment Mix
  const paymentMixData = useMemo(() => {
    const map = new Map<string, { method: string; totalMinor: number; count: number }>();
    let grand = 0;
    for (const s of scopedSales) {
      grand += s.totalMinor;
      const curr = map.get(s.paymentMethod) || {
        method: s.paymentMethod,
        totalMinor: 0,
        count: 0,
      };
      curr.totalMinor += s.totalMinor;
      curr.count += 1;
      map.set(s.paymentMethod, curr);
    }
    return Array.from(map.values())
      .map((row) => ({
        ...row,
        value: fromMinorUnits(row.totalMinor),
        label: PAYMENT_STYLES[row.method]?.label || row.method.replace('_', ' '),
        hex: PAYMENT_STYLES[row.method]?.hex || '#64748B',
        pct: grand > 0 ? Math.round((row.totalMinor / grand) * 100) : 0,
      }))
      .sort((a, b) => b.totalMinor - a.totalMinor);
  }, [scopedSales]);

  // Hourly velocity
  const hourlyTrafficData = useMemo(() => {
    const hours = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      label: `${String(h).padStart(2, '0')}h`,
      txCount: 0,
      revenue: 0,
    }));
    for (const s of scopedSales) {
      const h = timestampToDate(s.createdAt).getHours();
      hours[h].txCount += 1;
      hours[h].revenue += fromMinorUnits(s.totalMinor);
    }
    return hours.filter((h) => (h.hour >= 7 && h.hour <= 21) || h.txCount > 0);
  }, [scopedSales]);

  // Real Chronological Recent Activities Feed
  const recentActivities = useMemo(() => {
    type ActivityItem = {
      id: string;
      type: 'sale' | 'stock' | 'product' | 'transfer' | 'employee';
      title: string;
      detail: string;
      badge: string;
      badgeTone: 'blue' | 'teal' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';
      timestampMs: number;
      createdAt: unknown;
    };

    const items: ActivityItem[] = [];

    for (const s of branchBaseSales.slice(0, 6)) {
      const br = branchById.get(s.branchId);
      items.push({
        id: `sale_${s.saleId}`,
        type: 'sale',
        title: `Sale ${s.transactionNumber}`,
        detail: `${br?.branchCode || 'HQ'} · ${s.cashierName || 'Cashier'} · ${formatMoney(s.totalMinor, sym)}`,
        badge: s.paymentMethod.replace('_', ' '),
        badgeTone: s.saleStatus === 'cancelled' ? 'danger' : 'success',
        timestampMs: timestampToDate(s.createdAt).getTime(),
        createdAt: s.createdAt,
      });
    }

    for (const m of stockMovements.slice(0, 8)) {
      if (m.movementType === 'sale') continue;
      if (!isSuperAdmin && m.branchId !== activeBranchId) continue;
      const prod = productById.get(m.productId);
      const br = branchById.get(m.branchId);
      const labelMap: Record<string, string> = {
        purchase_receipt: 'Stock Received',
        adjustment_add: 'Stock Added',
        adjustment_reduce: 'Stock Reduced',
        stock_count: 'Stocktake Adjustment',
        damaged: 'Damaged Stock',
        expired: 'Expired Stock',
        transfer_out: 'Transfer Dispatched',
        transfer_in: 'Transfer Received',
        refund_restock: 'Refund Restocked',
        refund_damaged: 'Damaged Return',
      };
      items.push({
        id: `mov_${m.movementId}`,
        type: 'stock',
        title: `${labelMap[m.movementType] || m.movementType}: ${prod?.name || 'Item'}`,
        detail: `${br?.branchCode || 'Branch'} · ${m.quantity > 0 ? `+${m.quantity}` : m.quantity} units (${m.previousQuantity} → ${m.newQuantity})`,
        badge: 'Inventory',
        badgeTone:
          m.movementType === 'damaged' || m.movementType === 'expired'
            ? 'danger'
            : m.quantity > 0
              ? 'teal'
              : 'warning',
        timestampMs: timestampToDate(m.createdAt).getTime(),
        createdAt: m.createdAt,
      });
    }

    for (const t of stockTransfers.slice(0, 5)) {
      if (
        !isSuperAdmin &&
        t.sourceBranchId !== activeBranchId &&
        t.destinationBranchId !== activeBranchId
      ) {
        continue;
      }
      const src = branchById.get(t.sourceBranchId)?.branchCode || 'SRC';
      const dst = branchById.get(t.destinationBranchId)?.branchCode || 'DST';
      items.push({
        id: `trf_${t.transferId}`,
        type: 'transfer',
        title: `Transfer ${t.transferNumber}`,
        detail: `${src} → ${dst} · ${t.status.replace('_', ' ')}`,
        badge: t.status.replace('_', ' '),
        badgeTone:
          t.status === 'received'
            ? 'success'
            : t.status === 'rejected' || t.status === 'cancelled'
              ? 'danger'
              : 'info',
        timestampMs: timestampToDate(t.createdAt).getTime(),
        createdAt: t.createdAt,
      });
    }

    for (const p of products.slice(0, 6)) {
      if (!p.createdAt) continue;
      items.push({
        id: `prod_${p.productId}`,
        type: 'product',
        title: `Product Added: ${p.name}`,
        detail: `SKU ${p.sku} · ${formatMoney(p.sellingPriceMinor, sym)}`,
        badge: 'Catalog',
        badgeTone: 'blue',
        timestampMs: timestampToDate(p.createdAt).getTime(),
        createdAt: p.createdAt,
      });
    }

    for (const log of auditLogs.slice(0, 8)) {
      if (!isSuperAdmin && log.branchId && log.branchId !== activeBranchId) continue;
      items.push({
        id: `aud_${log.logId}`,
        type: 'employee',
        title: log.action.replace(/[._]/g, ' '),
        detail: `${log.userEmail || log.userId.slice(0, 8)} · ${log.resourceType}`,
        badge: 'Staff',
        badgeTone: 'neutral',
        timestampMs: timestampToDate(log.createdAt).getTime(),
        createdAt: log.createdAt,
      });
    }

    return items
      .filter((x) => x.timestampMs > 0)
      .sort((a, b) => b.timestampMs - a.timestampMs)
      .slice(0, 8);
  }, [
    branchBaseSales,
    stockMovements,
    stockTransfers,
    products,
    auditLogs,
    branchById,
    productById,
    isSuperAdmin,
    activeBranchId,
    sym,
  ]);

  const cashierLeaderboard = useMemo(() => {
    const map = new Map<string, { name: string; count: number; totalMinor: number }>();
    for (const s of scopedSales) {
      const curr = map.get(s.cashierId) || {
        name: s.cashierName || s.cashierId,
        count: 0,
        totalMinor: 0,
      };
      curr.count += 1;
      curr.totalMinor += s.totalMinor;
      map.set(s.cashierId, curr);
    }
    return Array.from(map.values())
      .map((c) => ({ ...c, revenue: fromMinorUnits(c.totalMinor) }))
      .sort((a, b) => b.totalMinor - a.totalMinor);
  }, [scopedSales]);

  const pendingApprovals = useMemo(() => {
    const bFilter = <T extends { branchId: string }>(arr: T[]) =>
      isSuperAdmin ? arr : arr.filter((x) => x.branchId === activeBranchId);
    return {
      refunds: bFilter(refunds).filter((r) => r.status === 'pending').length,
      expenses: bFilter(expenses).filter((e) => e.approvalStatus === 'pending').length,
      purchases: bFilter(purchases).filter((p) => p.status === 'pending_approval').length,
      transfers: stockTransfers.filter((t) => t.status === 'pending_approval').length,
    };
  }, [refunds, expenses, purchases, stockTransfers, isSuperAdmin, activeBranchId]);

  const roleName = (userRole?.name || '').toLowerCase();
  const isCashierOnly = !isSuperAdmin && roleName.includes('cashier');

  const myOpenSession = useMemo(
    () =>
      cashSessions.find(
        (c) =>
          c.branchId === activeBranchId &&
          c.cashierId === userProfile?.uid &&
          c.status === 'open'
      ) || null,
    [cashSessions, activeBranchId, userProfile]
  );

  const myTodaySales = useMemo(() => {
    const todayRange = resolveDateRange('today');
    return sales.filter(
      (s) =>
        s.branchId === activeBranchId &&
        s.cashierId === userProfile?.uid &&
        s.saleStatus !== 'cancelled' &&
        timestampToDate(s.createdAt) >= todayRange.start
    );
  }, [sales, activeBranchId, userProfile]);

  const myYesterdaySales = useMemo(() => {
    const yestRange = resolveDateRange('yesterday');
    return sales.filter((s) => {
      if (
        s.branchId !== activeBranchId ||
        s.cashierId !== userProfile?.uid ||
        s.saleStatus === 'cancelled'
      ) {
        return false;
      }
      const d = timestampToDate(s.createdAt);
      return d >= yestRange.start && d <= yestRange.end;
    });
  }, [sales, activeBranchId, userProfile]);

  const mySevenDaySeries = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const map = new Map<string, { date: string; revenue: number; count: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      map.set(key, { date: key.slice(5), revenue: 0, count: 0 });
    }
    for (const s of sales) {
      if (
        s.branchId !== activeBranchId ||
        s.cashierId !== userProfile?.uid ||
        s.saleStatus === 'cancelled'
      ) {
        continue;
      }
      const key = timestampToDate(s.createdAt).toISOString().slice(0, 10);
      const curr = map.get(key);
      if (curr) {
        curr.revenue += fromMinorUnits(s.totalMinor);
        curr.count += 1;
      }
    }
    return Array.from(map.values());
  }, [sales, activeBranchId, userProfile]);

  const myPaymentMix = useMemo(() => {
    const map = new Map<string, { method: string; totalMinor: number; count: number }>();
    let total = 0;
    for (const s of myTodaySales) {
      total += s.totalMinor;
      const curr = map.get(s.paymentMethod) || {
        method: s.paymentMethod,
        totalMinor: 0,
        count: 0,
      };
      curr.totalMinor += s.totalMinor;
      curr.count += 1;
      map.set(s.paymentMethod, curr);
    }
    return Array.from(map.values()).map((row) => ({
      ...row,
      value: fromMinorUnits(row.totalMinor),
      label: PAYMENT_STYLES[row.method]?.label || row.method.replace('_', ' '),
      hex: PAYMENT_STYLES[row.method]?.hex || '#64748B',
      pct: total > 0 ? Math.round((row.totalMinor / total) * 100) : 0,
    }));
  }, [myTodaySales]);

  const {
    isOnline,
    queuedSales,
    offlineTerminals,
    offlineTerminalCount,
    localQueuedCount,
    queuedCount: queuedOfflineCount,
    failedCount: failedOfflineCount,
  } = useOfflineQueueState(organization?.organizationId, {
    includeRemoteTerminals: !isCashierOnly,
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

  const scopedCashSessions = useMemo(
    () =>
      isSuperAdmin
        ? cashSessions
        : cashSessions.filter((c) => c.branchId === activeBranchId),
    [cashSessions, isSuperAdmin, activeBranchId]
  );

  // =========================================================================
  // CASHIER WORKSPACE DASHBOARD
  // =========================================================================
  if (isCashierOnly) {
    const todayRev = myTodaySales.reduce((s, x) => s + x.totalMinor, 0);
    const yesterdayRev = myYesterdaySales.reduce((s, x) => s + x.totalMinor, 0);
    const branchStockTotal = branchInventory
      .filter((i) => i.branchId === activeBranchId)
      .reduce((s, i) => s + Math.max(0, i.quantityAvailable), 0);

    return (
      <MotionConfig reducedMotion="user">
        <div className="space-y-5">
          <PageHeader
            breadcrumb="Cashier Workspace"
            title={`Welcome back, ${firstName}`}
            subtitle={`${activeBranch?.branchName || ''} (${activeBranch?.branchCode || ''}) · Register & POS Overview`}
            icon={<LayoutDashboard className="w-5 h-5" />}
            actions={
              <>
                <OfflineConnectivityBadge
                  isOnline={isOnline}
                  queuedCount={queuedOfflineCount}
                  failedCount={failedOfflineCount}
                  offlineTerminalCount={offlineTerminalCount}
                  syncing={syncingOfflineQueue}
                  onSyncNow={localQueuedCount > 0 ? () => void handleManualSyncQueue() : undefined}
                  showWhenOnline
                />
                <Link
                  to="/cash-register"
                  className="api-pill-btn px-3.5 py-2 text-xs font-semibold"
                >
                  <Wallet className="w-4 h-4 text-[#F59E0B]" />
                  Cash Register
                </Link>
                {hasPermission('sales.create') && (
                  <Link
                    to="/pos"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors shadow-xs"
                  >
                    <ShoppingCart className="w-4 h-4" />
                    Open POS Terminal
                  </Link>
                )}
              </>
            }
          />

          <ShiftSyncVisibilityPanel
            mode="cashier"
            organizationId={organization?.organizationId}
            isOnline={isOnline}
            queuedSales={queuedSales}
            offlineTerminals={offlineTerminals}
            cashSessions={cashSessions}
            branches={branches}
            activeBranchId={activeBranchId}
            currencySymbol={sym}
            currentUserId={userProfile?.uid}
            syncing={syncingOfflineQueue}
            onSyncNow={() => void handleManualSyncQueue()}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              title="Today's Sales"
              icon={<Wallet className="w-4 h-4" />}
              iconTone="blue"
              value={
                <AnimatedCounter
                  value={todayRev}
                  formatter={(v) => formatMoney(Math.round(v), sym)}
                />
              }
              badge={<SwingIndicator current={todayRev} previous={yesterdayRev} pill />}
              subtitle={`${myTodaySales.length} receipts today`}
            />
            <KpiCard
              title="Cash Register Drawer"
              icon={<ShoppingBag className="w-4 h-4" />}
              iconTone={myOpenSession ? 'teal' : 'warning'}
              value={
                myOpenSession
                  ? systemSettings?.blindCloseEnabled
                    ? 'Blind Mode'
                    : formatMoney(myOpenSession.expectedClosingBalanceMinor, sym)
                  : 'Closed'
              }
              badge={
                <StatusBadge tone={myOpenSession ? 'success' : 'warning'}>
                  {myOpenSession ? 'Shift Open' : 'No Shift'}
                </StatusBadge>
              }
              subtitle={
                myOpenSession
                  ? systemSettings?.blindCloseEnabled
                    ? 'Expected balance hidden until close'
                    : `Active at ${activeBranch?.branchCode || 'Terminal'}`
                  : 'Open shift in Cash Register'
              }
            />
            <KpiCard
              title="Branch Stock Units"
              icon={<Package className="w-4 h-4" />}
              iconTone="success"
              value={branchStockTotal.toLocaleString()}
              badge={<StatusBadge tone="neutral">{activeBranch?.branchCode || 'HQ'}</StatusBadge>}
              subtitle={`${activeBranchAlerts.length} low-stock alerts`}
            />
            <KpiCard
              title="Offline Sync"
              icon={<Activity className="w-4 h-4" />}
              iconTone={!isOnline || queuedOfflineCount > 0 ? 'warning' : 'info'}
              value={
                queuedOfflineCount > 0
                  ? `${queuedOfflineCount} queued`
                  : !isOnline
                    ? 'Offline'
                    : 'Synced'
              }
              badge={
                <StatusBadge
                  tone={
                    !isOnline
                      ? 'warning'
                      : queuedOfflineCount > 0
                        ? 'blue'
                        : 'success'
                  }
                >
                  {!isOnline ? 'Offline Mode' : queuedOfflineCount > 0 ? 'Pending Sync' : 'Live'}
                </StatusBadge>
              }
              subtitle={
                !isOnline
                  ? 'Live visibility paused — sales queued locally'
                  : queuedOfflineCount === 0
                    ? 'All shift receipts live & synced'
                    : 'Waiting to finish syncing to server'
              }
            />
          </div>

          <DashboardStockNotificationPanel
            alerts={activeBranchAlerts}
            branchSummaries={branchAlertSummaries.filter((b) => b.branchId === activeBranchId)}
            notifications={notifications.filter(
              (n) => !n.branchId || n.branchId === activeBranchId
            )}
            currentUid={userProfile?.uid}
            activeBranchId={activeBranchId}
            multiBranch={false}
            canAdjustInventory={hasPermission('inventory.adjust')}
            canCreatePurchase={hasPermission('purchases.create')}
            lowStockNotificationsEnabled={systemSettings?.lowStockNotificationsEnabled ?? true}
            compact
          />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
            <CorporateChartCard
              className="lg:col-span-2"
              accentTone="blue"
              kicker="Shift Performance"
              title="My 7-Day Sales Trend"
              subtitle={`Personal daily POS volume (${sym})`}
              icon={
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white shadow-sm shadow-blue-600/25 flex items-center justify-center shrink-0">
                  <BarChart2 className="w-4 h-4 enterprise-swing" />
                </span>
              }
            >
              <div className="p-4 h-64">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <BarChart data={mySevenDaySeries}>
                    <defs>
                      <linearGradient id="cashierBarGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#3B82F6" stopOpacity={1} />
                        <stop offset="100%" stopColor="#1D4ED8" stopOpacity={0.85} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                    <XAxis dataKey="date" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis
                      tick={chartAxisTick}
                      tickFormatter={compactAxisNumber}
                      axisLine={false}
                      tickLine={false}
                      width={42}
                    />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                    <Bar
                      dataKey="revenue"
                      name={`Sales (${sym})`}
                      fill="url(#cashierBarGrad)"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={36}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CorporateChartCard>

            <CorporateChartCard
              accentTone="emerald"
              kicker="Tender Distribution"
              title="Today's Payment Breakdown"
              subtitle="Distribution of your shift receipts"
              icon={
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#16A34A] to-[#15803D] text-white shadow-sm shadow-emerald-600/25 flex items-center justify-center shrink-0">
                  <CreditCard className="w-4 h-4 enterprise-swing" />
                </span>
              }
            >
              <div className="p-4 flex flex-col items-center justify-center gap-4 flex-1">
                <div className="w-32 h-32 relative">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                    <PieChart>
                      <Pie
                        data={
                          myPaymentMix.length > 0
                            ? myPaymentMix
                            : [{ label: 'No Sales Yet', value: 1, hex: emptyPieFill }]
                        }
                        dataKey="value"
                        nameKey="label"
                        innerRadius={40}
                        outerRadius={56}
                        paddingAngle={myPaymentMix.length > 1 ? 3 : 0}
                      >
                        {(myPaymentMix.length > 0
                          ? myPaymentMix
                          : [{ label: 'No Sales Yet', value: 1, hex: emptyPieFill }]
                        ).map((entry) => (
                          <Cell key={entry.label} fill={entry.hex} stroke="none" />
                        ))}
                      </Pie>
                      {myPaymentMix.length > 0 && (
                        <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                      )}
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-base font-bold font-mono tabular-nums text-[#172033] dark:text-white">
                      {myTodaySales.length}
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                      txns
                    </span>
                  </div>
                </div>
                <div className="w-full space-y-2">
                  {myPaymentMix.length === 0 ? (
                    <p className="text-xs text-center text-[#64748B] dark:text-slate-400">
                      Process your first receipt today to see tender shares.
                    </p>
                  ) : (
                    myPaymentMix.map((pm) => (
                      <div key={pm.method} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="inline-flex items-center gap-2 font-semibold text-[#172033] dark:text-slate-200">
                            <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: pm.hex }} />
                            {pm.label}
                          </span>
                          <span className="font-mono font-bold text-[#172033] dark:text-white tabular-nums">
                            {formatMoney(pm.totalMinor, sym)} ({pm.pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-[#E2E8F0] dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            style={{ width: `${Math.max(4, pm.pct)}%`, backgroundColor: pm.hex }}
                            className="h-full rounded-full"
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </CorporateChartCard>
          </div>

          <div className="api-glass-card corp-card-hover overflow-hidden">
            <div className="h-[3px] w-full bg-gradient-to-r from-[#4F46E5] via-[#2563EB] to-[#3B82F6]" />
            <div className="api-glass-header-strip px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#4F46E5] to-[#4338CA] text-white shadow-sm shadow-indigo-600/20 flex items-center justify-center shrink-0">
                  <ReceiptText className="w-4 h-4 enterprise-swing" />
                </span>
                <h3 className="text-[15px] font-bold text-[#172033] dark:text-white">
                  My Recent Transactions
                </h3>
              </div>
              <Link
                to="/sales"
                className="api-pill-btn px-3 py-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400"
              >
                <Eye className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                View All Sales
                <ArrowRight className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs border-b border-[#E2E8F0] dark:border-slate-800">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Transaction ID</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Payment</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Amount</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {myTodaySales.slice(0, 8).map((s) => {
                    const isRowActive = selectedSaleId === s.saleId;
                    return (
                      <tr
                        key={s.saleId}
                        data-active={isRowActive ? 'true' : undefined}
                        aria-selected={isRowActive}
                        onClick={() => setSelectedSaleId(s.saleId)}
                        className="cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-2.5 font-mono text-xs font-bold text-[#172033] dark:text-white">
                          {s.transactionNumber}
                        </td>
                        <td className="px-4 py-2.5 text-xs capitalize text-[#475569] dark:text-slate-300">
                          {s.paymentMethod.replace('_', ' ')}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusBadge tone={getSaleStatusTone(s.saleStatus)}>
                            {s.saleStatus.replace('_', ' ')}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs font-bold text-[#172033] dark:text-white">
                          {formatMoney(s.totalMinor, sym)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-xs text-[#64748B] dark:text-slate-400 font-mono">
                          {formatDateTime(s.createdAt)}
                        </td>
                      </tr>
                    );
                  })}
                  {myTodaySales.length === 0 && (
                    <tr>
                      <td colSpan={5}>
                        <EmptyState title="No receipts processed today" description="Start a sale in the POS terminal to see your shift activity here." />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </MotionConfig>
    );
  }

  // =========================================================================
  // EXECUTIVE / ADMIN DASHBOARD
  // =========================================================================
  const quickPresets: Array<{ key: DatePreset; label: string }> = [
    { key: 'today', label: 'Today' },
    { key: 'last7', label: '7D' },
    { key: 'last30', label: '30D' },
    { key: 'thisMonth', label: 'Month' },
  ];

  const branchChartData =
    branchComparisonData.length > 0
      ? branchComparisonData
      : [
          {
            branchId: activeBranchId || 'MAIN',
            name: activeBranch?.branchCode || 'MAIN',
            fullName: activeBranch?.branchName || 'Main Branch',
            revenue: 0,
            grossProfit: 0,
            revenueMinor: 0,
            grossProfitMinor: 0,
            salesCount: 0,
          },
        ];

  const secondaryBarData = isSuperAdmin
    ? branchChartData
    : cashierLeaderboard.length > 0
      ? cashierLeaderboard.slice(0, 6).map((c) => ({
          name: c.name.split(' ')[0],
          revenue: c.revenue,
          salesCount: c.count,
        }))
      : kpiSparklineData.slice(-7).map((d) => ({
          name: d.day.slice(5),
          revenue: d.revenue,
          salesCount: d.count,
        }));

  const pendingTotal =
    pendingApprovals.refunds +
    pendingApprovals.expenses +
    pendingApprovals.purchases +
    pendingApprovals.transfers;

  const peakHourEntry = useMemo(() => {
    return hourlyTrafficData.reduce(
      (best, row) => (row.txCount > best.txCount || (row.txCount === best.txCount && row.revenue > best.revenue) ? row : best),
      { hour: 0, label: '—', txCount: 0, revenue: 0 }
    );
  }, [hourlyTrafficData]);

  const topProductMaxRevenue = useMemo(
    () => Math.max(1, ...topSellingProducts.map((p) => p.revenueMinor)),
    [topSellingProducts]
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-5">
        {/* Executive Page Header */}
        <PageHeader
          breadcrumb={`Overview · ${organization?.businessName || 'Enterprise Retail'}`}
          title={`Welcome back, ${firstName}`}
          subtitle={
            isSuperAdmin
              ? `Consolidated performance across ${dashboardScopeBranches.length} branch(es) · Today: ${formatMoney(todayStats.todayRevMinor, sym)} (${todayStats.todayCount} orders)`
              : `${activeBranch?.branchName || ''} (${activeBranch?.branchCode || ''}) · Today: ${formatMoney(todayStats.todayRevMinor, sym)}`
          }
          icon={<LayoutDashboard className="w-5 h-5" />}
          actions={
            <>
              <div className="hidden sm:inline-flex items-center gap-0.5 p-1 rounded-lg bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800">
                {quickPresets.map((p) => {
                  const active = datePreset === p.key;
                  return (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => setDatePreset(p.key)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white shadow-xs'
                          : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              {isSuperAdmin && authorizedBranches.length > 0 && (
                <select
                  aria-label="Selected Branch"
                  value={activeBranchId}
                  onChange={(e) => void setActiveBranchId(e.target.value)}
                  className="px-3 py-1.5 text-xs font-semibold bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-white max-w-[180px] truncate focus:outline-none focus:border-[#2563EB]"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.branchCode} — {b.branchName}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Date Filter"
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value as DatePreset)}
                className="px-3 py-1.5 text-xs font-semibold bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
              >
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="last7">Last 7 Days</option>
                <option value="last30">Last 30 Days</option>
                <option value="thisMonth">This Month</option>
                <option value="lastMonth">Last Month</option>
                <option value="custom">Custom Range</option>
              </select>

              {datePreset === 'custom' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                  />
                  <span className="text-xs text-[#64748B]">to</span>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#172033] dark:text-white focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              )}

              <OfflineConnectivityBadge
                isOnline={isOnline}
                queuedCount={queuedOfflineCount}
                failedCount={failedOfflineCount}
                offlineTerminalCount={offlineTerminalCount}
                syncing={syncingOfflineQueue}
                onSyncNow={localQueuedCount > 0 ? () => void handleManualSyncQueue() : undefined}
                showWhenOnline
              />

              {hasPermission('sales.create') && (
                <Link
                  to="/pos"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/25 transition-all whitespace-nowrap"
                >
                  <ShoppingCart className="w-4 h-4 enterprise-swing" />
                  Open POS
                </Link>
              )}
            </>
          }
        />

        <ShiftSyncVisibilityPanel
          mode="admin"
          organizationId={organization?.organizationId}
          isOnline={isOnline}
          queuedSales={queuedSales}
          offlineTerminals={offlineTerminals}
          cashSessions={scopedCashSessions}
          branches={dashboardScopeBranches}
          activeBranchId={activeBranchId}
          currencySymbol={sym}
          currentUserId={userProfile?.uid}
          syncing={syncingOfflineQueue}
          onSyncNow={() => void handleManualSyncQueue()}
        />

        {/* Executive Financial Command Card */}
        <motion.section
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: CORP_EASE }}
          aria-label="Executive Financial Summary"
          className="api-hero-card relative overflow-hidden p-5 sm:p-6"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(56,189,248,0.18),transparent_48%),radial-gradient(circle_at_bottom_left,rgba(13,148,136,0.16),transparent_45%)]"
          />
          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            {/* Left: Net Operating Profit & Cost Structure */}
            <div className="lg:col-span-5 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-[11px] font-semibold text-sky-200 uppercase tracking-wider">
                  {isSuperAdmin ? 'Executive Consolidated Ledger' : `${activeBranch?.branchCode || 'Branch'} Command`}
                </span>
                <SwingIndicator
                  current={financials.netProfitMinor}
                  previous={prevFinancials.netProfitMinor}
                  pill
                  onDark
                />
              </div>

              <div>
                <p className="text-xs font-medium text-slate-300">Net Operating Profit</p>
                <div className="text-[28px] sm:text-[34px] font-bold tracking-tight tabular-nums text-white leading-tight mt-0.5">
                  <AnimatedCounter
                    value={financials.netProfitMinor}
                    formatter={(v) => formatMoney(Math.round(v), sym)}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-300 font-mono tabular-nums pt-1">
                <span>
                  Today: <strong className="text-white">{formatMoney(todayStats.todayRevMinor, sym)}</strong>
                </span>
                <span>
                  COGS: <strong className="text-slate-100">{formatMoney(financials.cogsMinor, sym)}</strong>
                </span>
                <span>
                  Expenses: <strong className="text-amber-300">{formatMoney(financials.expensesMinor, sym)}</strong>
                </span>
              </div>
            </div>

            {/* Center: Gross Margin Gauge & Order Economics */}
            <div className="lg:col-span-3 flex items-center gap-4 border-y lg:border-y-0 lg:border-x border-white/10 py-4 lg:py-0 lg:px-5">
              <RadialArcGauge
                percentage={financials.grossMarginPct}
                color="#14B8A6"
                trackColor="rgba(255,255,255,0.14)"
                size={88}
                strokeWidth={8}
                onDark
              />
              <div className="space-y-1.5 min-w-0">
                <p className="text-xs font-semibold text-teal-200 uppercase tracking-wider">
                  Gross Margin
                </p>
                <p className="text-xs text-slate-300 font-mono tabular-nums truncate">
                  Avg Ticket:{' '}
                  <strong className="text-white">{formatMoney(financials.aovMinor, sym)}</strong>
                </p>
                <p className="text-xs text-slate-300 font-mono tabular-nums truncate">
                  Refunds:{' '}
                  <strong className="text-rose-300">{formatMoney(financials.refundsMinor, sym)}</strong>
                </p>
              </div>
            </div>

            {/* Right: Operational Approvals & Quick Action Links */}
            <div className="lg:col-span-4 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-200">Operational Queue</span>
                <span
                  className={`font-mono text-[11px] ${
                    !isOnline || queuedOfflineCount > 0 || offlineTerminalCount > 0
                      ? 'text-amber-300 font-semibold'
                      : 'text-sky-200'
                  }`}
                >
                  {!isOnline
                    ? `Offline · ${queuedOfflineCount} queued`
                    : offlineTerminalCount > 0
                      ? `${offlineTerminalCount} shift offline · ${queuedOfflineCount} queued`
                      : queuedOfflineCount > 0
                        ? `${queuedOfflineCount} shift receipt(s) syncing`
                        : pendingTotal > 0
                          ? `${pendingTotal} awaiting action`
                          : 'All queues clear'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Link
                  to="/purchases"
                  className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-500/12 hover:bg-sky-500/22 border border-sky-400/25 transition-colors"
                >
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-100 truncate">
                    <ShoppingBag className="w-3.5 h-3.5 text-sky-300 enterprise-swing shrink-0" />
                    Purchases
                  </span>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                      pendingApprovals.purchases > 0
                        ? 'bg-sky-400/25 text-sky-100'
                        : 'text-slate-200'
                    }`}
                  >
                    {pendingApprovals.purchases}
                  </span>
                </Link>
                <Link
                  to="/transfers"
                  className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-teal-500/12 hover:bg-teal-500/22 border border-teal-400/25 transition-colors"
                >
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-100 truncate">
                    <ArrowLeftRight className="w-3.5 h-3.5 text-teal-300 enterprise-swing shrink-0" />
                    Transfers
                  </span>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                      pendingApprovals.transfers > 0
                        ? 'bg-teal-400/25 text-teal-100'
                        : 'text-slate-200'
                    }`}
                  >
                    {pendingApprovals.transfers}
                  </span>
                </Link>
                <Link
                  to="/expenses"
                  className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-rose-500/12 hover:bg-rose-500/22 border border-rose-400/25 transition-colors"
                >
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-100 truncate">
                    <CreditCard className="w-3.5 h-3.5 text-rose-300 enterprise-swing shrink-0" />
                    Expenses
                  </span>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                      pendingApprovals.expenses > 0
                        ? 'bg-rose-400/25 text-rose-100'
                        : 'text-slate-200'
                    }`}
                  >
                    {pendingApprovals.expenses}
                  </span>
                </Link>
                <Link
                  to="/refunds"
                  className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/12 hover:bg-amber-500/22 border border-amber-400/25 transition-colors"
                >
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-100 truncate">
                    <RotateCcw className="w-3.5 h-3.5 text-amber-300 enterprise-swing shrink-0" />
                    Refunds
                  </span>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                      pendingApprovals.refunds > 0
                        ? 'bg-amber-400/25 text-amber-100'
                        : 'text-slate-200'
                    }`}
                  >
                    {pendingApprovals.refunds}
                  </span>
                </Link>
              </div>
            </div>
          </div>
        </motion.section>

        {/* 4 Core Executive KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* 1. Total Revenue & Orders */}
          <KpiCard
            title="Total Revenue"
            icon={<Wallet className="w-4 h-4" />}
            iconTone="blue"
            value={
              <AnimatedCounter
                value={financials.revenueMinor}
                formatter={(v) => formatMoney(Math.round(v), sym)}
              />
            }
            badge={
              <SwingIndicator
                current={financials.revenueMinor}
                previous={prevFinancials.revenueMinor}
                pill
              />
            }
            subtitle={`${financials.salesCount.toLocaleString()} orders · Avg ${formatMoney(financials.aovMinor, sym)}`}
            sparkline={
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <AreaChart data={kpiSparklineData}>
                  <defs>
                    <linearGradient id="kpiRevSpark" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#2563EB"
                    strokeWidth={2}
                    fill="url(#kpiRevSpark)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            }
          />

          {/* 2. Gross Profit */}
          <KpiCard
            title="Gross Profit"
            icon={<ReceiptText className="w-4 h-4" />}
            iconTone="success"
            value={
              <AnimatedCounter
                value={financials.grossProfitMinor}
                formatter={(v) => formatMoney(Math.round(v), sym)}
              />
            }
            badge={
              <SwingIndicator
                current={financials.grossProfitMinor}
                previous={prevFinancials.grossProfitMinor}
                pill
              />
            }
            subtitle={`Margin ${financials.grossMarginPct}% · Net ${formatMoney(financials.netProfitMinor, sym)}`}
            sparkline={
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <AreaChart data={kpiSparklineData}>
                  <defs>
                    <linearGradient id="kpiProfSpark" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#16A34A" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#16A34A" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <Area
                    type="monotone"
                    dataKey="profit"
                    stroke="#16A34A"
                    strokeWidth={2}
                    fill="url(#kpiProfSpark)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            }
          />

          {/* 3. Inventory Valuation & Stock Health */}
          <KpiCard
            title="Inventory Value"
            icon={branchLowStockAlerts.length > 0 ? <AlertTriangle className="w-4 h-4" /> : <TrendingUp className="w-4 h-4" />}
            iconTone={outOfStockCount > 0 ? 'danger' : branchLowStockAlerts.length > 0 ? 'warning' : 'teal'}
            value={
              <AnimatedCounter
                value={financials.inventoryValuationMinor}
                formatter={(v) => formatMoney(Math.round(v), sym)}
              />
            }
            badge={
              <StatusBadge tone={outOfStockCount > 0 ? 'danger' : branchLowStockAlerts.length > 0 ? 'warning' : 'success'}>
                {outOfStockCount > 0
                  ? `${outOfStockCount} out`
                  : branchLowStockAlerts.length > 0
                    ? `${branchLowStockAlerts.length} low stock`
                    : 'Stock healthy'}
              </StatusBadge>
            }
            subtitle={`${activeProductsCount.toLocaleString()} SKUs (${categories.length} cat.) · ${financials.totalUnitsOnHand.toLocaleString()} units`}
          />

          {/* 4. Customers & Branches */}
          <KpiCard
            title="Customers & Branches"
            icon={<Users className="w-4 h-4" />}
            iconTone="indigo"
            value={customerStats.total.toLocaleString()}
            badge={
              <StatusBadge tone={pendingTotal > 0 ? 'warning' : 'blue'}>
                {activeBranchesCount}/{dashboardScopeBranches.length} branches
              </StatusBadge>
            }
            subtitle={
              customerStats.creditTotalMinor > 0
                ? `${customerStats.repeatCount} repeat · Credit: ${formatMoney(customerStats.creditTotalMinor, sym)}`
                : `${customerStats.repeatCount} repeat · ${activeBranch?.branchCode || 'HQ'} active`
            }
          />
        </div>

        {/* E. Inventory Alerts Panel */}
        <DashboardStockNotificationPanel
          alerts={branchLowStockAlerts}
          branchSummaries={branchAlertSummaries}
          notifications={notifications}
          expiringBatches={
            isSuperAdmin
              ? stockBatches
              : stockBatches.filter((b) => b.branchId === activeBranchId)
          }
          currentUid={userProfile?.uid}
          activeBranchId={activeBranchId}
          multiBranch={isSuperAdmin && dashboardScopeBranches.length > 1}
          canAdjustInventory={hasPermission('inventory.adjust')}
          canCreatePurchase={hasPermission('purchases.create')}
          lowStockNotificationsEnabled={systemSettings?.lowStockNotificationsEnabled ?? true}
          onSwitchBranch={setActiveBranchId}
        />

        {/* A. Revenue & Sales Performance + B. Branch Performance */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <CorporateChartCard
            className="lg:col-span-8"
            accentTone="blue"
            kicker="Revenue & Order Telemetry"
            icon={
              <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white shadow-sm shadow-blue-600/25 flex items-center justify-center shrink-0">
                <TrendingUp className="w-4 h-4 enterprise-swing" />
              </span>
            }
            title="Revenue and Sales Performance"
            subtitle={`Comparing ${perfGranularity} revenue, volume & margin (${organization?.currency || 'GHS'})`}
            rightSlot={
              <div className="flex flex-wrap items-center gap-2">
                <AnimatedSegmentedControl
                  layoutId="dashPerfGranularity"
                  value={perfGranularity}
                  onChange={setPerfGranularity}
                  options={[
                    { key: 'daily', label: 'Daily' },
                    { key: 'weekly', label: 'Weekly' },
                    { key: 'monthly', label: 'Monthly' },
                    { key: 'yearly', label: 'Yearly' },
                  ]}
                />
                <AnimatedSegmentedControl
                  layoutId="dashPerfMetric"
                  value={perfMetricView}
                  onChange={setPerfMetricView}
                  options={[
                    { key: 'rev_tx', label: 'Revenue & Orders' },
                    { key: 'profit_exp', label: 'Profit & Expenses' },
                    { key: 'margin', label: 'Margin %' },
                  ]}
                />
              </div>
            }
          >
            <div className="px-4 pt-3 pb-2 border-b border-[#E2E8F0] dark:border-slate-800/80 bg-[#F8FAFC]/70 dark:bg-slate-900/35 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-4 font-medium text-[#475569] dark:text-slate-300">
                {perfMetricView === 'rev_tx' && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#2563EB]" />
                      Revenue ({sym})
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#0D9488]" />
                      Sales Transactions
                    </span>
                  </>
                )}
                {perfMetricView === 'profit_exp' && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#16A34A]" />
                      Gross Profit
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#F59E0B]" />
                      Expenses
                    </span>
                  </>
                )}
                {perfMetricView === 'margin' && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#2563EB]" />
                      Revenue ({sym})
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#16A34A]" />
                      Gross Margin %
                    </span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[11.5px]">
                <span className="text-[#475569] dark:text-slate-400">
                  Gross Profit:{' '}
                  <strong className="text-[#16A34A] dark:text-emerald-400">
                    {formatMoney(financials.grossProfitMinor, sym)}
                  </strong>
                </span>
                <span className="text-[#475569] dark:text-slate-400">
                  Net Operating:{' '}
                  <strong className="text-[#172033] dark:text-white">
                    {formatMoney(financials.netProfitMinor, sym)}
                  </strong>
                </span>
              </div>
            </div>

            <div className="p-4 h-72 flex-1">
              <div
                key={`${perfGranularity}_${perfMetricView}`}
                className="w-full h-full"
              >
                  {perfMetricView === 'rev_tx' && (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                      <ComposedChart data={performanceSeries}>
                        <defs>
                          <linearGradient id="perfRevGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#2563EB" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="perfTxBarGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#14B8A6" stopOpacity={0.95} />
                            <stop offset="100%" stopColor="#0F766E" stopOpacity={0.8} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                        <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                        <YAxis
                          yAxisId="left"
                          tick={chartAxisTick}
                          tickFormatter={compactAxisNumber}
                          axisLine={false}
                          tickLine={false}
                          width={46}
                        />
                        <YAxis
                          yAxisId="right"
                          orientation="right"
                          tick={chartAxisTick}
                          axisLine={false}
                          tickLine={false}
                          allowDecimals={false}
                          width={34}
                        />
                        <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                        <Area
                          yAxisId="left"
                          type="monotone"
                          dataKey="revenue"
                          name={`Revenue (${sym})`}
                          stroke="#2563EB"
                          fill="url(#perfRevGrad)"
                          strokeWidth={2.5}
                          activeDot={{ r: 5, fill: '#2563EB', stroke: '#FFFFFF', strokeWidth: 2 }}
                        />
                        <Bar
                          yAxisId="right"
                          dataKey="txCount"
                          name="Transactions"
                          fill="url(#perfTxBarGrad)"
                          radius={[5, 5, 0, 0]}
                          barSize={14}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  )}

                  {perfMetricView === 'profit_exp' && (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                      <AreaChart data={performanceSeries}>
                        <defs>
                          <linearGradient id="perfProfGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#16A34A" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="#16A34A" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="perfExpGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.28} />
                            <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                        <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                        <YAxis
                          tick={chartAxisTick}
                          tickFormatter={compactAxisNumber}
                          axisLine={false}
                          tickLine={false}
                          width={46}
                        />
                        <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                        <Area
                          type="monotone"
                          dataKey="grossProfit"
                          name={`Gross Profit (${sym})`}
                          stroke="#16A34A"
                          fill="url(#perfProfGrad)"
                          strokeWidth={2.5}
                          activeDot={{ r: 5, fill: '#16A34A', stroke: '#FFFFFF', strokeWidth: 2 }}
                        />
                        <Area
                          type="monotone"
                          dataKey="expenses"
                          name={`Expenses (${sym})`}
                          stroke="#F59E0B"
                          fill="url(#perfExpGrad)"
                          strokeWidth={2}
                          activeDot={{ r: 5, fill: '#F59E0B', stroke: '#FFFFFF', strokeWidth: 2 }}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}

                  {perfMetricView === 'margin' && (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                      <ComposedChart data={performanceSeries}>
                        <defs>
                          <linearGradient id="perfMarginRevBar" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#3B82F6" stopOpacity={0.95} />
                            <stop offset="100%" stopColor="#1D4ED8" stopOpacity={0.82} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                        <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                        <YAxis
                          yAxisId="left"
                          tick={chartAxisTick}
                          tickFormatter={compactAxisNumber}
                          axisLine={false}
                          tickLine={false}
                          width={46}
                        />
                        <YAxis
                          yAxisId="right"
                          orientation="right"
                          domain={[0, 100]}
                          tick={chartAxisTick}
                          axisLine={false}
                          tickLine={false}
                          unit="%"
                          width={40}
                        />
                        <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                        <Bar
                          yAxisId="left"
                          dataKey="revenue"
                          name={`Revenue (${sym})`}
                          fill="url(#perfMarginRevBar)"
                          radius={[5, 5, 0, 0]}
                          barSize={18}
                        />
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey="marginPct"
                          name="Gross Margin %"
                          stroke="#16A34A"
                          strokeWidth={2.5}
                          dot={{ r: 3, fill: '#16A34A' }}
                          activeDot={{ r: 5, fill: '#16A34A', stroke: '#FFFFFF', strokeWidth: 2 }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  )}
              </div>
            </div>
          </CorporateChartCard>

          {/* B. Branch Performance */}
          <CorporateChartCard
            className="lg:col-span-4"
            accentTone="teal"
            kicker={isSuperAdmin ? 'Network Comparison' : 'Branch Team'}
            icon={
              <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0D9488] to-[#0F766E] text-white shadow-sm shadow-teal-600/25 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4 enterprise-swing" />
              </span>
            }
            title={isSuperAdmin ? 'Branch Performance' : 'Cashier Performance'}
            subtitle={
              isSuperAdmin
                ? 'Revenue & transaction volume by branch'
                : 'Sales volume by cashier in active branch'
            }
            rightSlot={
              isSuperAdmin && (
                <Link
                  to="/branches"
                  className="api-pill-btn px-2.5 py-1 text-xs font-semibold text-[#172033] dark:text-white"
                >
                  <Building2 className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                  Branches
                </Link>
              )
            }
          >
            <div className="p-4 flex-1 flex flex-col justify-between gap-3">
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <BarChart data={secondaryBarData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                    <XAxis dataKey="name" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis
                      tick={chartAxisTick}
                      tickFormatter={compactAxisNumber}
                      axisLine={false}
                      tickLine={false}
                      width={42}
                    />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                    <Bar dataKey="revenue" name={`Revenue (${sym})`} radius={[6, 6, 0, 0]} maxBarSize={32}>
                      {secondaryBarData.map((entry, idx) => {
                        const isSelectedBranch =
                          isSuperAdmin &&
                          'branchId' in entry &&
                          entry.branchId === activeBranchId;
                        return (
                          <Cell
                            key={entry.name}
                            fill={
                              isSelectedBranch
                                ? '#0D9488'
                                : CHART_PALETTE[idx % CHART_PALETTE.length]
                            }
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {isSuperAdmin && branchChartData.length > 0 && (
                <div className="space-y-2 border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
                  {branchChartData.slice(0, 4).map((b) => {
                    const isCurrent = b.branchId === activeBranchId;
                    const sharePct =
                      financials.revenueMinor > 0
                        ? Math.round((b.revenueMinor / financials.revenueMinor) * 100)
                        : 0;
                    return (
                      <button
                        key={b.branchId}
                        type="button"
                        onClick={() => void setActiveBranchId(b.branchId)}
                        className={`w-full text-left px-3 py-2 rounded-lg border transition-all space-y-1.5 ${
                          isCurrent
                            ? 'bg-teal-50/80 dark:bg-teal-950/45 text-[#172033] dark:text-white border-teal-300 dark:border-teal-700 shadow-2xs'
                            : 'bg-[#F5F7FB] dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-800 text-[#172033] dark:text-slate-200 hover:border-[#94A3B8]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold truncate inline-flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                isCurrent ? 'bg-[#0D9488]' : 'bg-[#2563EB]'
                              }`}
                            />
                            {b.fullName} ({b.name}) · {b.salesCount} txns
                          </span>
                          <span className="font-mono font-bold tabular-nums shrink-0 text-[#172033] dark:text-white">
                            {formatMoney(b.revenueMinor, sym)} ({sharePct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#E2E8F0] dark:bg-slate-800 overflow-hidden">
                          <div
                            style={{ width: `${Math.max(4, sharePct)}%` }}
                            className={`h-full rounded-full ${
                              isCurrent
                                ? 'bg-gradient-to-r from-[#0D9488] to-[#14B8A6]'
                                : 'bg-gradient-to-r from-[#2563EB] to-[#3B82F6]'
                            }`}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {!isSuperAdmin && cashierLeaderboard.length > 0 && (
                <div className="space-y-2 border-t border-[#E2E8F0] dark:border-slate-800 pt-3">
                  {cashierLeaderboard.slice(0, 4).map((c) => {
                    const sharePct =
                      financials.revenueMinor > 0
                        ? Math.round((c.totalMinor / financials.revenueMinor) * 100)
                        : 0;
                    return (
                      <div key={c.name} className="space-y-1 px-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#172033] dark:text-slate-200 truncate">
                            {c.name} · {c.count} sales
                          </span>
                          <span className="font-mono font-bold text-[#2563EB] dark:text-blue-400 tabular-nums shrink-0">
                            {formatMoney(c.totalMinor, sym)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#E2E8F0] dark:bg-slate-800 overflow-hidden">
                          <div
                            style={{ width: `${Math.max(4, sharePct)}%` }}
                            className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#0D9488]"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </CorporateChartCard>
        </div>

        {/* C. Top Selling Products + Payment Mix + Peak Hours */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* C. Top Selling Products */}
          <CorporateChartCard
            className="lg:col-span-5"
            accentTone="violet"
            kicker="Merchandising Leaders"
            icon={
              <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] text-white shadow-sm shadow-violet-600/25 flex items-center justify-center shrink-0">
                <Package className="w-4 h-4 enterprise-swing" />
              </span>
            }
            title="Top Selling Products"
            subtitle="Ranked by real units sold in selected period"
            rightSlot={
              <Link
                to="/products"
                className="api-pill-btn px-2.5 py-1 text-xs font-semibold text-[#172033] dark:text-white"
              >
                <Package className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                Catalog
              </Link>
            }
          >
            <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 flex-1">
              {topSellingProducts.length === 0 ? (
                <EmptyState
                  icon={<Package className="w-5 h-5" />}
                  title="No product sales recorded"
                  description="Completed POS checkouts in this date range will rank top products automatically."
                />
              ) : (
                topSellingProducts.map((prod, idx) => {
                  const shareWidth = Math.max(
                    6,
                    Math.round((prod.revenueMinor / topProductMaxRevenue) * 100)
                  );
                  const rankTone =
                    idx === 0
                      ? 'bg-gradient-to-br from-amber-500 to-amber-600 text-white shadow-amber-500/20'
                      : idx === 1
                        ? 'bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white shadow-blue-600/20'
                        : idx === 2
                          ? 'bg-gradient-to-br from-[#0D9488] to-[#0F766E] text-white shadow-teal-600/20'
                          : 'bg-slate-100 dark:bg-slate-800 text-[#475569] dark:text-slate-300';
                  return (
                    <div
                      key={prod.productId}
                      className="px-4 py-2.5 space-y-1.5 hover:bg-[#EFF6FF]/50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-6 h-6 rounded-md text-[11px] font-mono font-bold flex items-center justify-center shrink-0 shadow-2xs ${rankTone}`}
                          >
                            {idx + 1}
                          </span>
                          {prod.imageUrl ? (
                            <img
                              src={prod.imageUrl}
                              alt={prod.name}
                              className="w-9 h-9 rounded-lg object-cover border border-[#E2E8F0] dark:border-slate-700 shrink-0 bg-white"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-lg bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800/60 flex items-center justify-center text-violet-600 dark:text-violet-400 shrink-0">
                              <Package className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-[13px] font-semibold text-[#172033] dark:text-white truncate">
                              {prod.name}
                            </p>
                            <p className="text-[11px] font-mono text-[#64748B] dark:text-slate-400 truncate">
                              SKU {prod.sku} · {prod.unitsSold.toLocaleString()} units sold
                            </p>
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-xs font-bold text-[#172033] dark:text-white shrink-0">
                          {formatMoney(prod.revenueMinor, sym)}
                        </span>
                      </div>
                      <div className="pl-9">
                        <div className="h-1 w-full rounded-full bg-[#E2E8F0] dark:bg-slate-800 overflow-hidden">
                          <div
                            style={{ width: `${shareWidth}%` }}
                            className="h-full rounded-full bg-gradient-to-r from-[#7C3AED] to-[#2563EB]"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </CorporateChartCard>

          {/* Payment Method Mix */}
          <CorporateChartCard
            className="lg:col-span-4"
            accentTone="emerald"
            kicker="Settlement Channels"
            title="Payment Method Mix"
            subtitle="Settlement breakdown across sales"
            icon={
              <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#16A34A] to-[#15803D] text-white shadow-sm shadow-emerald-600/25 flex items-center justify-center shrink-0">
                <CreditCard className="w-4 h-4 enterprise-swing" />
              </span>
            }
            rightSlot={
              <Link
                to="/reports"
                className="api-pill-btn px-2.5 py-1 text-xs font-semibold text-[#172033] dark:text-white"
              >
                <BarChart2 className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" />
                Reports
              </Link>
            }
          >
            <div className="p-4 flex flex-col sm:flex-row items-center gap-4 flex-1">
              <div className="w-36 h-36 shrink-0 relative">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <PieChart>
                    <Pie
                      data={
                        paymentMixData.length > 0
                          ? paymentMixData
                          : [{ label: 'No Sales', value: 1, hex: emptyPieFill }]
                      }
                      dataKey="value"
                      nameKey="label"
                      innerRadius={44}
                      outerRadius={62}
                      paddingAngle={paymentMixData.length > 1 ? 3 : 0}
                    >
                      {(paymentMixData.length > 0
                        ? paymentMixData
                        : [{ label: 'No Sales', value: 1, hex: emptyPieFill }]
                      ).map((entry) => (
                        <Cell key={entry.label} fill={entry.hex} stroke="none" />
                      ))}
                    </Pie>
                    {paymentMixData.length > 0 && (
                      <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                    )}
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-sm font-bold font-mono tabular-nums text-[#172033] dark:text-white">
                    {financials.salesCount}
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
                    txns
                  </span>
                </div>
              </div>

              <div className="flex-1 w-full space-y-2.5">
                {paymentMixData.length === 0 ? (
                  <p className="text-xs text-[#64748B] dark:text-slate-400">
                    No completed transactions in the selected range yet.
                  </p>
                ) : (
                  paymentMixData.map((pm) => (
                    <div key={pm.method} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#172033] dark:text-slate-200 inline-flex items-center gap-1.5">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: pm.hex }}
                          />
                          {pm.label}
                          <span className="font-normal text-[#64748B]">({pm.count})</span>
                        </span>
                        <span className="font-mono font-bold text-[#172033] dark:text-white tabular-nums">
                          {pm.pct}%
                        </span>
                      </div>
                      <div className="h-2 w-full bg-[#E2E8F0] dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          style={{ width: `${Math.max(4, pm.pct)}%`, backgroundColor: pm.hex }}
                          className="h-full rounded-full"
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </CorporateChartCard>

          {/* Peak Operating Hours */}
          <CorporateChartCard
            className="lg:col-span-3"
            accentTone="amber"
            kicker="Store Velocity"
            title="Peak Operating Hours"
            subtitle="Hourly ticket velocity"
            icon={
              <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-white shadow-sm shadow-amber-500/25 flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4 enterprise-swing" />
              </span>
            }
            footer={
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="text-[#475569] dark:text-slate-400">Peak Window</span>
                <span className="font-bold text-[#172033] dark:text-white">
                  {peakHourEntry.txCount > 0
                    ? `${peakHourEntry.label} (${peakHourEntry.txCount} txns)`
                    : 'No traffic yet'}
                </span>
              </div>
            }
          >
            <div className="p-4 h-56 flex-1">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <ComposedChart data={hourlyTrafficData}>
                  <defs>
                    <linearGradient id="hourlyTealGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0D9488" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#0D9488" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                  <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={chartAxisTick}
                    tickFormatter={compactAxisNumber}
                    axisLine={false}
                    tickLine={false}
                    width={36}
                  />
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    name={`Revenue (${sym})`}
                    stroke="#0D9488"
                    fill="url(#hourlyTealGrad)"
                    strokeWidth={2.25}
                  />
                  <Bar
                    dataKey="txCount"
                    name="Receipts"
                    fill="#2563EB"
                    radius={[3, 3, 0, 0]}
                    barSize={8}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </CorporateChartCard>
        </div>

        {/* D. Recent Transactions + F. Recent Activities */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* D. Recent Transactions Table */}
          <div className="lg:col-span-7 api-glass-card corp-card-hover overflow-hidden flex flex-col">
            <div className="h-[3px] w-full bg-gradient-to-r from-[#4F46E5] via-[#2563EB] to-[#3B82F6]" />
            <div className="api-glass-header-strip px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#4338CA] text-white shadow-sm shadow-indigo-600/25 flex items-center justify-center shrink-0">
                  <ReceiptText className="w-4 h-4 enterprise-swing" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold text-[#172033] dark:text-white truncate">
                    Recent Transactions
                  </h3>
                  <p className="text-[12px] text-[#64748B] dark:text-slate-400 truncate">
                    Latest point-of-sale orders across {isSuperAdmin ? 'all branches' : activeBranch?.branchCode || 'branch'}
                  </p>
                </div>
              </div>
              <Link
                to="/sales"
                className="api-pill-btn px-3 py-1.5 text-xs font-semibold text-[#172033] dark:text-white shrink-0"
              >
                <Eye className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                View All
                <ArrowRight className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              </Link>
            </div>
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-[13px]">
                <thead className="text-xs border-b border-[#E2E8F0] dark:border-slate-800">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Transaction ID</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Branch</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Cashier</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Amount</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Payment</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Date</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {branchBaseSales.slice(0, 8).map((s) => {
                    const br = branchById.get(s.branchId);
                    const pmStyle = PAYMENT_STYLES[s.paymentMethod];
                    const isRowActive = selectedSaleId === s.saleId;
                    return (
                      <tr
                        key={s.saleId}
                        data-active={isRowActive ? 'true' : undefined}
                        aria-selected={isRowActive}
                        onClick={() => setSelectedSaleId(s.saleId)}
                        className="cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-2.5 font-mono text-xs font-bold text-[#172033] dark:text-white whitespace-nowrap">
                          {s.transactionNumber}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium text-[#475569] dark:text-slate-300 whitespace-nowrap">
                          {br?.branchCode || 'HQ'}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium text-[#172033] dark:text-slate-200 truncate max-w-[120px]">
                          {s.cashierName || 'Staff'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs font-bold text-[#172033] dark:text-white whitespace-nowrap">
                          {formatMoney(s.totalMinor, sym)}
                        </td>
                        <td className="px-4 py-2.5 text-xs capitalize text-[#475569] dark:text-slate-300 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: pmStyle?.hex || '#64748B' }}
                            />
                            {s.paymentMethod.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-xs font-mono text-[#64748B] dark:text-slate-400 whitespace-nowrap">
                          {formatDateTime(s.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <StatusBadge tone={getSaleStatusTone(s.saleStatus)}>
                            {s.saleStatus.replace('_', ' ')}
                          </StatusBadge>
                        </td>
                      </tr>
                    );
                  })}
                  {branchBaseSales.length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        <EmptyState
                          title="No transactions recorded yet"
                          description="Completed checkouts from the POS terminal will appear here."
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* F. Recent Activities Chronological Feed */}
          <div className="lg:col-span-5 api-glass-card corp-card-hover overflow-hidden flex flex-col">
            <div className="h-[3px] w-full bg-gradient-to-r from-[#0891B2] via-[#0D9488] to-[#14B8A6]" />
            <div className="api-glass-header-strip px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0891B2] to-[#0E7490] text-white shadow-sm shadow-cyan-600/25 flex items-center justify-center shrink-0">
                  <Activity className="w-4 h-4 enterprise-swing" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold text-[#172033] dark:text-white truncate">
                    Recent Activities
                  </h3>
                  <p className="text-[12px] text-[#64748B] dark:text-slate-400 truncate">
                    Stock adjustments, transfers, new products & sales
                  </p>
                </div>
              </div>
              {hasPermission('auditLogs.view') && (
                <Link
                  to="/audit-logs"
                  className="api-pill-btn px-2.5 py-1 text-xs font-semibold text-[#172033] dark:text-white shrink-0"
                >
                  <Activity className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                  Audit Trail
                </Link>
              )}
            </div>
            <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 flex-1">
              {recentActivities.length === 0 ? (
                <EmptyState
                  icon={<Activity className="w-5 h-5" />}
                  title="No recent operational activity"
                  description="Stock movements, new catalog items, branch transfers, and sales will appear here."
                />
              ) : (
                recentActivities.map((act) => {
                  const Icon =
                    act.type === 'sale'
                      ? ShoppingCart
                      : act.type === 'transfer'
                        ? ArrowLeftRight
                        : act.type === 'product'
                          ? PlusCircle
                          : act.type === 'employee'
                            ? UserCheck
                            : Package;
                  const activityBadgeColor =
                    act.type === 'sale'
                      ? 'bg-gradient-to-br from-[#16A34A] to-[#15803D] text-white shadow-sm shadow-emerald-600/20'
                      : act.type === 'transfer'
                        ? 'bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-white shadow-sm shadow-amber-500/20'
                        : act.type === 'product'
                          ? 'bg-gradient-to-br from-[#7C3AED] to-[#6D28D9] text-white shadow-sm shadow-violet-600/20'
                          : act.type === 'employee'
                            ? 'bg-gradient-to-br from-[#4F46E5] to-[#4338CA] text-white shadow-sm shadow-indigo-600/20'
                            : 'bg-gradient-to-br from-[#0891B2] to-[#0E7490] text-white shadow-sm shadow-cyan-600/20';
                  return (
                    <div
                      key={act.id}
                      className="group px-4 py-2.5 flex items-start justify-between gap-3 hover:bg-[#EFF6FF]/60 dark:hover:bg-[#192842]/70 transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${activityBadgeColor}`}>
                          <Icon className="w-4 h-4 enterprise-swing" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold text-[#172033] dark:text-white truncate">
                            {act.title}
                          </p>
                          <p className="text-[11.5px] text-[#475569] dark:text-slate-400 truncate">
                            {act.detail}
                          </p>
                          <p className="text-[11px] font-mono text-[#64748B] dark:text-slate-500 mt-0.5">
                            {formatDateTime(act.createdAt)}
                          </p>
                        </div>
                      </div>
                      <StatusBadge tone={act.badgeTone} className="shrink-0 mt-0.5 capitalize">
                        {act.badge}
                      </StatusBadge>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
