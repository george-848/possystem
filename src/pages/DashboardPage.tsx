import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart2,
  Box,
  Boxes,
  Building,
  Clock,
  Cpu,
  CreditCard,
  DollarSign,
  Flag,
  Home,
  MapPin,
  Package,
  Radio,
  ReceiptText,
  ShoppingBag,
  ShoppingCart,
  Tags,
  TrendingUp,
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
  ReferenceLine,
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
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useTheme } from '../contexts/ThemeContext';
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
import { getOfflineSalesQueue } from '../lib/offlineQueue';

type MainChartView = 'trajectory' | 'swing' | 'margin';

const BAR_PALETTE = ['#2546D0', '#059669', '#0E8692', '#D97706', '#4F46E5', '#E11D48'];

const PAYMENT_STYLES: Record<
  string,
  { label: string; bar: string; dot: string; hex: string }
> = {
  cash: {
    label: 'Cash',
    bar: 'bg-[#2546D0]',
    dot: 'text-[#2546D0] dark:text-blue-400',
    hex: '#2546D0',
  },
  mobile_money: {
    label: 'Mobile Money',
    bar: 'bg-[#D97706]',
    dot: 'text-amber-700 dark:text-amber-400',
    hex: '#D97706',
  },
  card: {
    label: 'Card',
    bar: 'bg-[#0E8692]',
    dot: 'text-[#0E8692] dark:text-cyan-400',
    hex: '#0E8692',
  },
  bank_transfer: {
    label: 'Bank Transfer',
    bar: 'bg-indigo-600',
    dot: 'text-indigo-700 dark:text-indigo-400',
    hex: '#4F46E5',
  },
  split: {
    label: 'Split Payment',
    bar: 'bg-emerald-600',
    dot: 'text-emerald-700 dark:text-emerald-400',
    hex: '#059669',
  },
};

const CATEGORY_BAR_COLORS = [
  'bg-[#2546D0]',
  'bg-[#059669]',
  'bg-[#0E8692]',
  'bg-[#D97706]',
  'bg-[#4F46E5]',
  'bg-[#E11D48]',
];

const CATEGORY_HEX_COLORS = [
  '#2546D0',
  '#059669',
  '#0E8692',
  '#D97706',
  '#4F46E5',
  '#E11D48',
];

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
    users,
    sales,
    expenses,
    products,
    categories,
    branchInventory,
    refunds,
    purchases,
    stockTransfers,
    stockBatches,
    cashSessions,
    notifications,
  } = useData();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const chartGridStroke = isDark ? '#1E2E4A' : '#CBD8EA';
  const chartAxisTick = { fontSize: 11, fill: isDark ? '#CBD5E1' : '#334155' };
  const emptyPieFill = isDark ? '#1E293B' : '#CBD5E1';

  const [datePreset, setDatePreset] = useState<DatePreset>('last30');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [mainChartView, setMainChartView] = useState<MainChartView>('trajectory');

  const sym = organization?.currencySymbol || 'GH₵';
  const firstName = (userProfile?.fullName || 'User').trim().split(' ')[0];

  const { start, end } = useMemo(
    () => resolveDateRange(datePreset, customStart, customEnd),
    [datePreset, customStart, customEnd]
  );

  // Equal-duration immediately preceding range for period-over-period swings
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

  // Current Period Scoped Data
  const scopedSales = useMemo(() => {
    const base = isSuperAdmin ? sales : sales.filter((s) => s.branchId === activeBranchId);
    return base.filter((s) => s.saleStatus !== 'cancelled' && inRange(s.createdAt));
  }, [sales, isSuperAdmin, activeBranchId, start, end]);

  const scopedExpenses = useMemo(() => {
    const base = isSuperAdmin ? expenses : expenses.filter((e) => e.branchId === activeBranchId);
    return base.filter((e) => e.approvalStatus === 'approved' && inRange(e.createdAt));
  }, [expenses, isSuperAdmin, activeBranchId, start, end]);

  const scopedRefunds = useMemo(() => {
    const base = isSuperAdmin ? refunds : refunds.filter((r) => r.branchId === activeBranchId);
    return base.filter((r) => r.status === 'processed' && inRange(r.createdAt));
  }, [refunds, isSuperAdmin, activeBranchId, start, end]);

  // Previous Period Scoped Data (for period swings)
  const prevScopedSales = useMemo(() => {
    const base = isSuperAdmin ? sales : sales.filter((s) => s.branchId === activeBranchId);
    return base.filter((s) => s.saleStatus !== 'cancelled' && inPrevRange(s.createdAt));
  }, [sales, isSuperAdmin, activeBranchId, prevRange]);

  const prevScopedExpenses = useMemo(() => {
    const base = isSuperAdmin ? expenses : expenses.filter((e) => e.branchId === activeBranchId);
    return base.filter((e) => e.approvalStatus === 'approved' && inPrevRange(e.createdAt));
  }, [expenses, isSuperAdmin, activeBranchId, prevRange]);

  const prevScopedRefunds = useMemo(() => {
    const base = isSuperAdmin ? refunds : refunds.filter((r) => r.branchId === activeBranchId);
    return base.filter((r) => r.status === 'processed' && inPrevRange(r.createdAt));
  }, [refunds, isSuperAdmin, activeBranchId, prevRange]);

  const scopedInventory = useMemo(() => {
    return isSuperAdmin
      ? branchInventory
      : branchInventory.filter((i) => i.branchId === activeBranchId);
  }, [branchInventory, isSuperAdmin, activeBranchId]);

  // Today vs 7-day daily average for the Hubnet-style TODAY arc gauges
  const todayStats = useMemo(() => {
    const todayRange = resolveDateRange('today');
    const yestRange = resolveDateRange('yesterday');
    const base = isSuperAdmin ? sales : sales.filter((s) => s.branchId === activeBranchId);
    const activeSales = base.filter((s) => s.saleStatus !== 'cancelled');

    const todaySalesList = activeSales.filter((s) => {
      const t = timestampToDate(s.createdAt).getTime();
      return t >= todayRange.start.getTime() && t <= todayRange.end.getTime();
    });
    const yestSalesList = activeSales.filter((s) => {
      const t = timestampToDate(s.createdAt).getTime();
      return t >= yestRange.start.getTime() && t <= yestRange.end.getTime();
    });

    const todayRevMinor = todaySalesList.reduce((acc, s) => acc + s.totalMinor, 0);
    const yestRevMinor = yestSalesList.reduce((acc, s) => acc + s.totalMinor, 0);
    const todayCount = todaySalesList.length;

    const avgDailyRevMinor =
      scopedSales.length > 0
        ? Math.max(1, Math.round(scopedSales.reduce((a, b) => a + b.totalMinor, 0) / Math.max(1, Math.min(30, Math.ceil((end.getTime() - start.getTime()) / 86_400_000)))))
        : Math.max(1, yestRevMinor || todayRevMinor || 1);

    const pacePct =
      todayRevMinor > 0
        ? Math.min(100, Math.round((todayRevMinor / avgDailyRevMinor) * 100))
        : 0;

    const deltaVsYest =
      yestRevMinor > 0
        ? Math.round(((todayRevMinor - yestRevMinor) / yestRevMinor) * 100)
        : todayRevMinor > 0
          ? 100
          : 0;

    return {
      todayRevMinor,
      yestRevMinor,
      todayCount,
      pacePct,
      deltaVsYest,
      latestSale: activeSales[0] || null,
    };
  }, [sales, isSuperAdmin, activeBranchId, scopedSales, start, end]);

  const financials = useMemo(() => {
    const revenueMinor = scopedSales.reduce((s, x) => s + x.totalMinor, 0);
    const cogsMinor = scopedSales.reduce((s, x) => s + x.cogsMinor, 0);
    const discountsMinor = scopedSales.reduce((s, x) => s + x.discountMinor, 0);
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
    const aovMinor =
      scopedSales.length > 0 ? Math.round(revenueMinor / scopedSales.length) : 0;

    return {
      salesCount: scopedSales.length,
      revenueMinor,
      cogsMinor,
      discountsMinor,
      refundsMinor,
      expensesMinor,
      grossProfitMinor,
      netProfitMinor,
      grossMarginPct,
      inventoryValuationMinor,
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
    const grossMarginPct =
      revenueMinor > 0 ? Math.round((grossProfitMinor / revenueMinor) * 1000) / 10 : 0;
    return {
      salesCount: prevScopedSales.length,
      revenueMinor,
      grossProfitMinor,
      netProfitMinor,
      expensesMinor,
      grossMarginPct,
    };
  }, [prevScopedSales, prevScopedRefunds, prevScopedExpenses]);

  // Selected branch metrics for Super Admin spotlight
  const selectedBranchSales = useMemo(
    () =>
      sales.filter(
        (s) =>
          s.branchId === activeBranchId &&
          s.saleStatus !== 'cancelled' &&
          inRange(s.createdAt)
      ),
    [sales, activeBranchId, start, end]
  );

  const selectedBranchExpenses = useMemo(
    () =>
      expenses.filter(
        (e) =>
          e.branchId === activeBranchId &&
          e.approvalStatus === 'approved' &&
          inRange(e.createdAt)
      ),
    [expenses, activeBranchId, start, end]
  );

  const selectedBranchRefunds = useMemo(
    () =>
      refunds.filter(
        (r) =>
          r.branchId === activeBranchId &&
          r.status === 'processed' &&
          inRange(r.createdAt)
      ),
    [refunds, activeBranchId, start, end]
  );

  const selectedBranchInventory = useMemo(
    () => branchInventory.filter((i) => i.branchId === activeBranchId),
    [branchInventory, activeBranchId]
  );

  const branchFinancials = useMemo(() => {
    const revenueMinor = selectedBranchSales.reduce((s, x) => s + x.totalMinor, 0);
    const cogsMinor = selectedBranchSales.reduce((s, x) => s + x.cogsMinor, 0);
    const refundsMinor = selectedBranchRefunds.reduce((s, x) => s + x.refundTotalMinor, 0);
    const expensesMinor = selectedBranchExpenses.reduce((s, x) => s + x.amountMinor, 0);
    const grossProfitMinor = revenueMinor - refundsMinor - cogsMinor;
    const netProfitMinor = grossProfitMinor - expensesMinor;
    const shareOfOrgPct =
      financials.revenueMinor > 0
        ? Math.round((revenueMinor / financials.revenueMinor) * 1000) / 10
        : 0;

    return {
      salesCount: selectedBranchSales.length,
      revenueMinor,
      grossProfitMinor,
      netProfitMinor,
      inventoryValuationMinor: selectedBranchInventory.reduce(
        (s, i) => s + Math.max(0, i.quantityAvailable) * i.costPriceMinor,
        0
      ),
      shareOfOrgPct,
    };
  }, [
    selectedBranchSales,
    selectedBranchRefunds,
    selectedBranchExpenses,
    selectedBranchInventory,
    financials.revenueMinor,
  ]);

  const dashboardScopeBranches = useMemo(() => {
    if (isSuperAdmin) return branches;
    return activeBranch ? [activeBranch] : authorizedBranches;
  }, [isSuperAdmin, branches, activeBranch, authorizedBranches]);

  const branchLowStockAlerts = useMemo(
    () =>
      computeBranchLowStockAlerts({
        products,
        branchInventory,
        branches: dashboardScopeBranches,
      }),
    [products, branchInventory, dashboardScopeBranches]
  );

  const branchAlertSummaries = useMemo(
    () => summarizeAlertsByBranch(branchLowStockAlerts, dashboardScopeBranches),
    [branchLowStockAlerts, dashboardScopeBranches]
  );

  const activeBranchAlerts = useMemo(
    () => branchLowStockAlerts.filter((a) => a.branchId === activeBranchId),
    [branchLowStockAlerts, activeBranchId]
  );

  const lowStockItems = useMemo(() => branchLowStockAlerts.slice(0, 8), [branchLowStockAlerts]);

  const stockHealthStats = useMemo(() => {
    const totalTracked = Math.max(1, scopedInventory.length);
    const healthyCount = Math.max(0, scopedInventory.length - branchLowStockAlerts.length);
    const pct = scopedInventory.length > 0 ? Math.round((healthyCount / totalTracked) * 100) : 100;
    return {
      totalTracked: scopedInventory.length,
      healthyCount,
      pct,
    };
  }, [scopedInventory.length, branchLowStockAlerts.length]);

  const queuedOfflineCount = useMemo(
    () => (organization?.organizationId ? getOfflineSalesQueue(organization.organizationId).length : 0),
    [organization?.organizationId, sales.length]
  );

  // Continuous timeline series with netCashflow swing & marginPct
  const salesTrendData = useMemo(() => {
    const diffDays = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1
    );

    if (diffDays <= 2) {
      const slots = [0, 3, 6, 9, 12, 15, 18, 21];
      const map = new Map<
        number,
        {
          date: string;
          revenue: number;
          grossProfit: number;
          expenses: number;
          netSwing: number;
          marginPct: number;
          count: number;
        }
      >();
      for (const h of slots) {
        const label = `${String(h).padStart(2, '0')}:00`;
        map.set(h, {
          date: label,
          revenue: 0,
          grossProfit: 0,
          expenses: 0,
          netSwing: 0,
          marginPct: 0,
          count: 0,
        });
      }
      for (const s of scopedSales) {
        const d = timestampToDate(s.createdAt);
        const slot = Math.floor(d.getHours() / 3) * 3;
        const curr = map.get(slot);
        if (curr) {
          curr.revenue += fromMinorUnits(s.totalMinor);
          curr.grossProfit += fromMinorUnits(s.totalMinor - s.cogsMinor);
          curr.count += 1;
        }
      }
      for (const ex of scopedExpenses) {
        const d = timestampToDate(ex.createdAt);
        const slot = Math.floor(d.getHours() / 3) * 3;
        const curr = map.get(slot);
        if (curr) {
          curr.expenses += fromMinorUnits(ex.amountMinor);
        }
      }
      return Array.from(map.values()).map((row) => ({
        ...row,
        netSwing: Number((row.grossProfit - row.expenses).toFixed(2)),
        marginPct:
          row.revenue > 0 ? Math.round((row.grossProfit / row.revenue) * 1000) / 10 : 0,
      }));
    }

    const totalDays = Math.min(diffDays, 31);
    const cursor = new Date(end);
    cursor.setHours(0, 0, 0, 0);
    cursor.setDate(cursor.getDate() - (totalDays - 1));

    const map = new Map<
      string,
      {
        date: string;
        revenue: number;
        grossProfit: number;
        expenses: number;
        netSwing: number;
        marginPct: number;
        count: number;
      }
    >();
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(cursor);
      d.setDate(cursor.getDate() + i);
      const key = d.toISOString().slice(0, 10);
      map.set(key, {
        date: key.slice(5),
        revenue: 0,
        grossProfit: 0,
        expenses: 0,
        netSwing: 0,
        marginPct: 0,
        count: 0,
      });
    }

    for (const s of scopedSales) {
      const key = timestampToDate(s.createdAt).toISOString().slice(0, 10);
      const curr = map.get(key);
      if (curr) {
        curr.revenue += fromMinorUnits(s.totalMinor);
        curr.grossProfit += fromMinorUnits(s.totalMinor - s.cogsMinor);
        curr.count += 1;
      }
    }
    for (const ex of scopedExpenses) {
      const key = timestampToDate(ex.createdAt).toISOString().slice(0, 10);
      const curr = map.get(key);
      if (curr) {
        curr.expenses += fromMinorUnits(ex.amountMinor);
      }
    }

    return Array.from(map.values()).map((row) => ({
      ...row,
      netSwing: Number((row.grossProfit - row.expenses).toFixed(2)),
      marginPct:
        row.revenue > 0 ? Math.round((row.grossProfit / row.revenue) * 1000) / 10 : 0,
    }));
  }, [scopedSales, scopedExpenses, start, end]);

  // Hourly peak velocity curve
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

  const branchComparisonData = useMemo(() => {
    const map = new Map<
      string,
      {
        branchId: string;
        branchName: string;
        fullName: string;
        revenueMinor: number;
        grossProfitMinor: number;
        salesCount: number;
        stockValue: number;
      }
    >();
    for (const b of branches) {
      map.set(b.branchId, {
        branchId: b.branchId,
        branchName: b.branchCode,
        fullName: b.branchName,
        revenueMinor: 0,
        grossProfitMinor: 0,
        salesCount: 0,
        stockValue: 0,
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
    for (const inv of scopedInventory) {
      const entry = map.get(inv.branchId);
      if (entry) {
        entry.stockValue += fromMinorUnits(
          Math.max(0, inv.quantityAvailable) * inv.costPriceMinor
        );
      }
    }
    return Array.from(map.values())
      .map((v) => ({
        branchId: v.branchId,
        name: v.branchName,
        fullName: v.fullName,
        revenue: fromMinorUnits(v.revenueMinor),
        grossProfit: fromMinorUnits(v.grossProfitMinor),
        revenueMinor: v.revenueMinor,
        salesCount: v.salesCount,
        stockValue: Math.round(v.stockValue),
      }))
      .sort((a, b) => b.revenueMinor - a.revenueMinor);
  }, [branches, scopedSales, scopedInventory]);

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
        label: PAYMENT_STYLES[row.method]?.label || row.method,
        hex: PAYMENT_STYLES[row.method]?.hex || '#64748B',
        pct: grand > 0 ? Math.round((row.totalMinor / grand) * 100) : 0,
      }))
      .sort((a, b) => b.totalMinor - a.totalMinor);
  }, [scopedSales]);

  const categoryDistribution = useMemo(() => {
    const catNames = new Map(categories.map((c) => [c.categoryId, c.name]));
    const stockByProd = new Map<string, number>();
    for (const inv of scopedInventory) {
      stockByProd.set(
        inv.productId,
        (stockByProd.get(inv.productId) || 0) + Math.max(0, inv.quantityAvailable)
      );
    }
    const counts = new Map<string, { id: string; name: string; skuCount: number; units: number }>();
    for (const p of products) {
      if (p.status !== 'active') continue;
      const cid = p.categoryId || '__uncategorized__';
      const label = (p.categoryId && catNames.get(p.categoryId)) || 'Uncategorized';
      const entry = counts.get(cid) || { id: cid, name: label, skuCount: 0, units: 0 };
      entry.skuCount += 1;
      entry.units += stockByProd.get(p.productId) || 0;
      counts.set(cid, entry);
    }
    const list = Array.from(counts.values()).sort((a, b) => b.skuCount - a.skuCount);
    const maxSku = list[0]?.skuCount || 1;
    return list.slice(0, 6).map((row, idx) => ({
      ...row,
      hex: CATEGORY_HEX_COLORS[idx % CATEGORY_HEX_COLORS.length],
      widthRatio: Math.max(8, Math.round((row.skuCount / maxSku) * 100)),
    }));
  }, [categories, products, scopedInventory]);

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
      .map((c) => ({
        ...c,
        revenue: fromMinorUnits(c.totalMinor),
      }))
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

  const anyOpenSession = useMemo(
    () =>
      cashSessions.find(
        (c) =>
          (isSuperAdmin ? true : c.branchId === activeBranchId) &&
          c.status === 'open'
      ) || null,
    [cashSessions, activeBranchId, isSuperAdmin]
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
      label: PAYMENT_STYLES[row.method]?.label || row.method,
      hex: PAYMENT_STYLES[row.method]?.hex || '#64748B',
      pct: total > 0 ? Math.round((row.totalMinor / total) * 100) : 0,
    }));
  }, [myTodaySales]);

  // Shared Hubnet Activities rows using real tenant & POS data
  const activitiesRows = useMemo(() => {
    const latestSale = todayStats.latestSale || scopedSales[0] || null;
    const latestReceiptText = latestSale ? latestSale.transactionNumber : 'No receipts yet';
    const latestReceiptAmt = latestSale ? formatMoney(latestSale.totalMinor, sym) : formatMoney(0, sym);
    const activeShift = isCashierOnly ? myOpenSession : anyOpenSession;

    return [
      {
        id: 'session',
        title: 'Active Terminal',
        subtitle: activeShift
          ? `Shift opened ${formatDateTime(activeShift.openedAt)}`
          : `${userRole?.name || 'Operations'} · Web Console`,
        value: 'Web',
        icon: Flag,
        badgeClass: 'bg-rose-100 dark:bg-rose-950/75 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-700/70',
      },
      {
        id: 'drawer',
        title: 'Cash Register',
        subtitle: activeShift
          ? `Drawer ${activeShift.sessionId.slice(0, 10)} · ${activeBranch?.branchCode || 'HQ'}`
          : 'No active cash drawer session open',
        value: activeShift ? formatMoney(activeShift.expectedClosingBalanceMinor, sym) : 'Closed',
        icon: Cpu,
        badgeClass: 'bg-amber-100 dark:bg-amber-950/75 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700/70',
      },
      {
        id: 'branch',
        title: 'Branch Location',
        subtitle: activeBranch ? `${activeBranch.branchName} (${activeBranch.city || 'Active'})` : 'Multi-Branch Scope',
        value: activeBranch?.branchCode || 'HQ',
        icon: MapPin,
        badgeClass: 'bg-emerald-100 dark:bg-emerald-950/75 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700/70',
      },
      {
        id: 'sale',
        title: 'Recent Sale',
        subtitle: latestReceiptText,
        value: latestReceiptAmt,
        icon: DollarSign,
        badgeClass: 'bg-indigo-100 dark:bg-indigo-950/75 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700/70',
      },
      {
        id: 'sync',
        title: 'Offline Sync Queue',
        subtitle:
          queuedOfflineCount === 0
            ? 'All checkout receipts synced to ledger'
            : `${queuedOfflineCount} checkout(s) pending sync`,
        value: queuedOfflineCount === 0 ? 'Synced' : `${queuedOfflineCount} queued`,
        icon: Wallet,
        badgeClass: 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-600',
      },
    ];
  }, [
    todayStats.latestSale,
    scopedSales,
    sym,
    isCashierOnly,
    myOpenSession,
    anyOpenSession,
    userRole?.name,
    activeBranch,
    queuedOfflineCount,
  ]);

  // CASHIER DASHBOARD
  if (isCashierOnly) {
    const todayRev = myTodaySales.reduce((s, x) => s + x.totalMinor, 0);
    const yesterdayRev = myYesterdaySales.reduce((s, x) => s + x.totalMinor, 0);
    const branchStockTotal = branchInventory
      .filter((i) => i.branchId === activeBranchId)
      .reduce((s, i) => s + Math.max(0, i.quantityAvailable), 0);

    return (
      <MotionConfig reducedMotion="user">
        <div className="space-y-3.5">
          {/* Breadcrumb Header Card */}
          <div className="hubnet-breadcrumb-header px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <span className="hubnet-breadcrumb-home" aria-hidden="true">
                <Home className="w-4 h-4 hubnet-icon-swing" />
              </span>
              <div className="hubnet-breadcrumb-title min-w-0">
                <h2 className="text-[15px] font-bold font-display text-[#0F172A] dark:text-white leading-tight truncate">
                  Dashboard
                </h2>
                <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
                  {activeBranch?.branchName} ({activeBranch?.branchCode}) · Cashier Workspace
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                to="/cash-register"
                className="api-pill-btn px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-white whitespace-nowrap"
              >
                <Wallet className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 hubnet-icon-swing" />
                Cash Register
              </Link>
              {hasPermission('sales.create') && (
                <Link
                  to="/pos"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-xs font-semibold transition-colors whitespace-nowrap shadow-[0_6px_16px_rgba(37,70,208,0.28)]"
                >
                  <ShoppingCart className="w-3.5 h-3.5 hubnet-icon-swing" />
                  Open POS Terminal
                </Link>
              )}
              <span className="hubnet-3d-scene hidden sm:inline-flex text-[#2546D0] dark:text-blue-400 ml-1" aria-hidden="true">
                <Box className="w-5 h-5 hubnet-3d-icon" />
              </span>
            </div>
          </div>

          {/* OVERVIEW Section Header */}
          <div className="flex flex-wrap items-end justify-between gap-2 px-0.5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-600 dark:text-slate-300">
                OVERVIEW
              </p>
              <h1 className="text-lg sm:text-xl font-bold font-display text-[#0F172A] dark:text-white tracking-tight">
                Welcome back, {firstName}
              </h1>
            </div>
          </div>

          {/* Hero Cobalt Gradient Card + White Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: CORP_EASE }}
              className="group api-hero-card p-4 sm:p-5 flex flex-col justify-between"
            >
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-[#4ADE80] shrink-0 hubnet-icon-swing hubnet-icon-swing-idle" />
                <span className="text-xs font-semibold text-blue-100">
                  Today&apos;s Personal Sales
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <p className="text-2xl font-extrabold text-white font-mono tabular-nums">
                  <AnimatedCounter
                    value={todayRev}
                    formatter={(v) => formatMoney(Math.round(v), sym)}
                  />
                </p>
                <SwingIndicator current={todayRev} previous={yesterdayRev} pill onDark />
              </div>
              <p className="mt-3 text-xs text-blue-100 font-mono tabular-nums">
                Receipts today: <strong className="text-white">{myTodaySales.length}</strong>
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: 0.05, ease: CORP_EASE }}
              className="group corp-card-hover api-glass-card p-4 sm:p-5 flex flex-col justify-between"
            >
              <div className="flex items-center gap-2.5">
                <span className="hubnet-metric-icon bg-[#DCE6FF] border border-[#B8CBFF] dark:bg-blue-950/75 dark:border-blue-700/60 text-[#1D3FD1] dark:text-blue-300">
                  <ShoppingBag className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Current Cash Register
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <p className="text-xl font-bold text-[#0F172A] dark:text-white font-mono tabular-nums">
                  {myOpenSession
                    ? formatMoney(myOpenSession.expectedClosingBalanceMinor, sym)
                    : 'Closed'}
                </p>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                    myOpenSession
                      ? 'bg-[#D1FAE5] border-[#86EFAC] text-[#065F46] dark:bg-emerald-950/80 dark:border-emerald-700/60 dark:text-emerald-200'
                      : 'bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-950/80 dark:border-amber-700/60 dark:text-amber-200'
                  }`}
                >
                  {myOpenSession ? 'Shift Open' : 'No Shift'}
                </span>
              </div>
              <p className="mt-3 text-xs text-slate-600 dark:text-slate-300 truncate">
                {myOpenSession
                  ? `Active at ${activeBranch?.branchCode || 'Terminal'}`
                  : 'Open shift in Cash Register'}
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: 0.1, ease: CORP_EASE }}
              className="group corp-card-hover api-glass-card p-4 sm:p-5 flex flex-col justify-between"
            >
              <div className="flex items-center gap-2.5">
                <span className="hubnet-metric-icon hubnet-metric-icon-delay-1 bg-[#D1FAE5] border border-[#86EFAC] dark:bg-emerald-950/75 dark:border-emerald-700/60 text-[#047857] dark:text-emerald-300">
                  <Building className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Assigned Branch Stock
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <p className="text-xl font-bold text-[#0F172A] dark:text-white font-mono tabular-nums">
                  {branchStockTotal.toLocaleString()} units
                </p>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-[#DCE6FF] border-[#B6CAFF] text-[#1D3FD1] dark:bg-blue-950/80 dark:border-blue-700/60 dark:text-blue-200">
                  {authorizedBranches.length} branch
                </span>
              </div>
              <p className="mt-3 text-xs text-slate-600 dark:text-slate-300 truncate">
                Active: <strong className="text-[#0F172A] dark:text-white">{activeBranch?.branchCode || '—'}</strong>
              </p>
            </motion.div>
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

          {/* Cashier Charts + Activities Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
            <CorporateChartCard
              className="lg:col-span-2"
              title="My 7-Day Sales Trend"
              subtitle={`Personal daily POS volume (${sym})`}
              icon={
                <span className="api-medallion w-8 h-8 text-[#2546D0] dark:text-blue-300 shrink-0">
                  <BarChart2 className="w-4 h-4 hubnet-icon-swing" />
                </span>
              }
              delay={0.14}
            >
              <div className="p-3.5 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={mySevenDaySeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                    <XAxis dataKey="date" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                    <Bar dataKey="revenue" name={`Sales (${sym})`} radius={[6, 6, 0, 0]} isAnimationActive>
                      {mySevenDaySeries.map((entry, idx) => (
                        <Cell key={entry.date} fill={BAR_PALETTE[idx % BAR_PALETTE.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CorporateChartCard>

            {/* Activities Card */}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: 0.16, ease: CORP_EASE }}
              className="api-glass-card overflow-hidden flex flex-col"
            >
              <div className="api-glass-header-strip px-4 py-3">
                <h3 className="text-[14px] font-bold text-[#0F172A] dark:text-white font-display">
                  Activities
                </h3>
              </div>
              <div className="p-3 space-y-2">
                {activitiesRows.map((row) => {
                  const Icon = row.icon;
                  return (
                    <div
                      key={row.id}
                      className="group rounded-xl bg-[#E9EFF8] dark:bg-[#16233E] border border-[#CBD8EA] dark:border-slate-700/80 px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors hover:border-[#9EB5D8] dark:hover:border-blue-500/40"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-8 h-8 rounded-full border flex items-center justify-center shrink-0 ${row.badgeClass}`}
                        >
                          <Icon className="w-3.5 h-3.5 hubnet-icon-swing" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#0F172A] dark:text-white truncate">
                            {row.title}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                            {row.subtitle}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-[#0F172A] dark:text-slate-100 font-mono tabular-nums shrink-0">
                        {row.value}
                      </span>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
            <CorporateChartCard
              title="Today's Payment Breakdown"
              subtitle="Distribution of your shift receipts"
              icon={
                <span className="api-medallion w-8 h-8 !bg-[#D1FAE5] !border-[#86EFAC] dark:!bg-emerald-950/75 dark:!border-emerald-700/60 text-[#047857] dark:text-emerald-300 shrink-0">
                  <CreditCard className="w-4 h-4 hubnet-icon-swing" />
                </span>
              }
              delay={0.18}
            >
              <div className="p-3.5 flex flex-col sm:flex-row items-center gap-4">
                <div className="w-28 h-28 shrink-0 relative">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={
                          myPaymentMix.length > 0
                            ? myPaymentMix
                            : [{ label: 'No Sales Yet', value: 1, hex: emptyPieFill }]
                        }
                        dataKey="value"
                        nameKey="label"
                        innerRadius={34}
                        outerRadius={48}
                        paddingAngle={myPaymentMix.length > 1 ? 3 : 0}
                        isAnimationActive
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
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-sm font-bold font-mono tabular-nums text-[#0F172A] dark:text-white">
                      {myTodaySales.length}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">txns</span>
                  </div>
                </div>
                <div className="flex-1 w-full space-y-2">
                  {myPaymentMix.length === 0 ? (
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Process your first receipt today to populate payment method shares.
                    </p>
                  ) : (
                    myPaymentMix.map((pm) => (
                      <div key={pm.method} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="inline-flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: pm.hex }}
                            />
                            {pm.label}
                          </span>
                          <span className="font-mono font-semibold text-[#0F172A] dark:text-white tabular-nums">
                            {formatMoney(pm.totalMinor, sym)} ({pm.pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                          <motion.div
                            initial={{ scaleX: 0 }}
                            animate={{ scaleX: Math.max(0.03, pm.pct / 100) }}
                            transition={{ duration: 0.5, ease: CORP_EASE }}
                            style={{ transformOrigin: 'left', backgroundColor: pm.hex }}
                            className="h-full rounded-full"
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </CorporateChartCard>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: 0.2, ease: CORP_EASE }}
              className="lg:col-span-2 group api-glass-card overflow-hidden"
            >
              <div className="api-glass-header-strip px-4 py-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="api-medallion w-7 h-7 text-[#2546D0] dark:text-blue-300 shrink-0">
                    <Users className="w-3.5 h-3.5 hubnet-icon-swing" />
                  </span>
                  <h3 className="text-[13.5px] font-bold text-[#0F172A] dark:text-white">
                    My Recent Transactions
                  </h3>
                </div>
                <Link
                  to="/sales"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2546D0] dark:text-blue-400 hover:underline"
                >
                  View All Sales <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
                </Link>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#EEF3FA] dark:bg-slate-900/70 text-[11.5px] text-slate-700 dark:text-slate-300 border-b border-[#DAE4F2] dark:border-slate-800">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-semibold">Receipt No.</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Payment</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Total</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                    {myTodaySales.slice(0, 8).map((s) => (
                      <tr
                        key={s.saleId}
                        className="hover:bg-[#E9EFF8] dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="px-4 py-2.5 font-mono text-xs font-medium text-[#0F172A] dark:text-white">
                          {s.transactionNumber}
                        </td>
                        <td className="px-4 py-2.5 text-xs capitalize text-slate-700 dark:text-slate-200">
                          {s.paymentMethod.replace('_', ' ')}
                        </td>
                        <td className="px-4 py-2.5 text-xs capitalize text-emerald-700 dark:text-emerald-400 font-semibold">
                          {s.saleStatus}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs font-semibold text-[#0F172A] dark:text-white">
                          {formatMoney(s.totalMinor, sym)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-xs text-slate-600 dark:text-slate-300 font-mono">
                          {formatDateTime(s.createdAt)}
                        </td>
                      </tr>
                    ))}
                    {myTodaySales.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-600 dark:text-slate-300">
                          No transactions processed today yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </motion.div>
          </div>
        </div>
      </MotionConfig>
    );
  }

  // SUPER ADMIN, BRANCH ADMIN, AND SUPERVISOR DASHBOARD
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
            salesCount: 0,
            stockValue: 0,
          },
        ];

  const secondaryBarData = isSuperAdmin
    ? branchChartData
    : cashierLeaderboard.length > 0
      ? cashierLeaderboard.slice(0, 6).map((c) => ({ name: c.name.split(' ')[0], revenue: c.revenue }))
      : salesTrendData.slice(-7).map((d) => ({ name: d.date, revenue: d.revenue }));

  const quickPresets: Array<{ key: DatePreset; label: string }> = [
    { key: 'today', label: 'Today' },
    { key: 'last7', label: '7D' },
    { key: 'last30', label: '30D' },
    { key: 'thisMonth', label: 'Month' },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-3.5">
        {/* Breadcrumb Card */}
        <div className="hubnet-breadcrumb-header px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <span className="hubnet-breadcrumb-home" aria-hidden="true">
              <Home className="w-4 h-4 hubnet-icon-swing" />
            </span>
            <div className="hubnet-breadcrumb-title min-w-0">
              <h2 className="text-[15px] font-bold font-display text-[#0F172A] dark:text-white leading-tight truncate">
                Dashboard
              </h2>
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
                {organization?.businessName || 'Enterprise Command'} ·{' '}
                {isSuperAdmin
                  ? `${branches.length} branches`
                  : `${activeBranch?.branchName || ''} (${activeBranch?.branchCode || ''})`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Compact Quick Date Window Pills */}
            <div className="hidden sm:inline-flex items-center gap-0.5 p-1 rounded-full bg-[#E6EDF8] dark:bg-[#0A1120] border border-[#CBD8EA] dark:border-slate-700/80">
              {quickPresets.map((p) => {
                const active = datePreset === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setDatePreset(p.key)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-full transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-[#1C2B4B] text-[#1D3FD1] dark:text-white shadow-xs border border-[#C7D5E8] dark:border-blue-400/30'
                        : 'text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white'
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
                className="px-2.5 py-1.5 text-xs font-semibold bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#C7D5E8] dark:border-slate-700 rounded-xl text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0] max-w-[165px] truncate"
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
              className="px-2.5 py-1.5 text-xs font-semibold bg-[#E9EFF8] dark:bg-[#0A1120] border border-[#C7D5E8] dark:border-slate-700 rounded-xl text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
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
                  className="px-2.5 py-1 text-xs bg-white dark:bg-slate-800 text-[#0F172A] dark:text-white border border-[#C7D5E8] dark:border-slate-700 rounded-xl"
                />
                <span className="text-xs text-slate-600 dark:text-slate-300">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2.5 py-1 text-xs bg-white dark:bg-slate-800 text-[#0F172A] dark:text-white border border-[#C7D5E8] dark:border-slate-700 rounded-xl"
                />
              </div>
            )}

            {hasPermission('sales.create') && (
              <Link
                to="/pos"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-xs font-semibold transition-colors whitespace-nowrap shadow-[0_6px_16px_rgba(37,70,208,0.28)]"
              >
                <ShoppingCart className="w-3.5 h-3.5 hubnet-icon-swing" />
                POS Terminal
              </Link>
            )}

            <span
              className="hubnet-3d-scene hidden sm:inline-flex text-[#2546D0] dark:text-blue-400 ml-1"
              aria-hidden="true"
            >
              <Box className="w-5 h-5 hubnet-3d-icon" />
            </span>
          </div>
        </div>

        {/* OVERVIEW Section Header */}
        <div className="flex flex-wrap items-end justify-between gap-2 px-0.5 pt-0.5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-600 dark:text-slate-300">
              OVERVIEW
            </p>
            <h1 className="text-lg sm:text-xl font-bold font-display text-[#0F172A] dark:text-white tracking-tight">
              Welcome back, {firstName}
            </h1>
          </div>
          {isSuperAdmin && activeBranch && (
            <p className="text-xs text-slate-700 dark:text-slate-300 font-mono tabular-nums">
              Spotlight: <strong className="text-[#2546D0] dark:text-blue-300">{activeBranch.branchCode}</strong> ·{' '}
              {formatMoney(branchFinancials.revenueMinor, sym)} ({branchFinancials.shareOfOrgPct}%)
            </p>
          )}
        </div>

        {/* Hero Deep Cobalt Gradient Card + 3 Crisp White Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {/* Card 1: Deep Cobalt Gradient Hero Revenue Card */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: CORP_EASE }}
            className="group api-hero-card p-4 sm:p-5 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-[#4ADE80] shrink-0 hubnet-icon-swing hubnet-icon-swing-idle" />
                <span className="text-xs font-semibold text-blue-100">
                  Gross Sales Revenue
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <p className="text-2xl font-extrabold text-white font-mono tabular-nums">
                  <AnimatedCounter
                    value={financials.revenueMinor}
                    formatter={(v) => formatMoney(Math.round(v), sym)}
                  />
                </p>
                <SwingIndicator
                  current={financials.revenueMinor}
                  previous={prevFinancials.revenueMinor}
                  pill
                  onDark
                />
              </div>
              <p className="mt-2.5 text-xs text-blue-100 font-mono tabular-nums">
                Net Operating:{' '}
                <strong className="text-white">{formatMoney(financials.netProfitMinor, sym)}</strong>
              </p>
            </div>
            <div className="h-7 mt-2 opacity-95">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={salesTrendData}>
                  <defs>
                    <linearGradient id="heroCobaltSpark" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4ADE80" stopOpacity={0.42} />
                      <stop offset="95%" stopColor="#4ADE80" stopOpacity={0.04} />
                    </linearGradient>
                  </defs>
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#4ADE80"
                    strokeWidth={2}
                    fill="url(#heroCobaltSpark)"
                    isAnimationActive
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </motion.div>

          {/* Card 2: Total Orders (Crisp White Card with Deep Cobalt Rounded-Square Icon) */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.04, ease: CORP_EASE }}
            className="group corp-card-hover api-glass-card p-4 sm:p-5 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center gap-2.5">
                <span className="hubnet-metric-icon bg-[#DCE6FF] border border-[#B8CBFF] dark:bg-blue-950/75 dark:border-blue-700/60 text-[#1D3FD1] dark:text-blue-300">
                  <ShoppingBag className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Total Orders
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <p className="text-2xl font-bold text-[#0F172A] dark:text-white font-mono tabular-nums">
                  {financials.salesCount.toLocaleString()}
                </p>
                <SwingIndicator
                  current={financials.salesCount}
                  previous={prevFinancials.salesCount}
                  pill
                />
              </div>
              <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                Today orders: <strong className="text-[#0F172A] dark:text-white">{todayStats.todayCount}</strong>
              </p>
            </div>
            <div className="h-7 mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={salesTrendData.slice(-14)}>
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Bar dataKey="count" name="Orders" fill="#2546D0" radius={[3, 3, 0, 0]} isAnimationActive />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </motion.div>

          {/* Card 3: Gross Profit & Margin (Crisp White Card with Deep Emerald Rounded-Square Icon) */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.08, ease: CORP_EASE }}
            className="group corp-card-hover api-glass-card p-4 sm:p-5 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center gap-2.5">
                <span className="hubnet-metric-icon hubnet-metric-icon-delay-1 bg-[#D1FAE5] border border-[#86EFAC] dark:bg-emerald-950/75 dark:border-emerald-700/60 text-[#047857] dark:text-emerald-300">
                  <ReceiptText className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Gross Profit
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <p className="text-2xl font-bold text-[#0F172A] dark:text-white font-mono tabular-nums">
                  <AnimatedCounter
                    value={financials.grossProfitMinor}
                    formatter={(v) => formatMoney(Math.round(v), sym)}
                  />
                </p>
                <SwingIndicator
                  current={financials.grossProfitMinor}
                  previous={prevFinancials.grossProfitMinor}
                  pill
                />
              </div>
              <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                Margin <strong className="text-[#047857] dark:text-emerald-400">{financials.grossMarginPct}%</strong> · Avg{' '}
                <strong className="text-[#0F172A] dark:text-white">{formatMoney(financials.aovMinor, sym)}</strong>
              </p>
            </div>
            <div className="h-7 mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={salesTrendData}>
                  <defs>
                    <linearGradient id="kpiProfitGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#059669" stopOpacity={0.34} />
                      <stop offset="95%" stopColor="#059669" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Area
                    type="monotone"
                    dataKey="grossProfit"
                    name="Gross Profit"
                    stroke="#059669"
                    strokeWidth={2}
                    fill="url(#kpiProfitGrad)"
                    isAnimationActive
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </motion.div>

          {/* Card 4: Approved Expenses & Inventory Value */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.12, ease: CORP_EASE }}
            className="group corp-card-hover api-glass-card p-4 sm:p-5 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center gap-2.5">
                <span className="hubnet-metric-icon hubnet-metric-icon-delay-2 bg-[#FEF3C7] border border-[#FCD34D] dark:bg-amber-950/75 dark:border-amber-700/60 text-[#B45309] dark:text-amber-300">
                  <Package className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {isSuperAdmin ? 'Approved Expenses' : 'Branch Stock Value'}
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <p className="text-2xl font-bold text-[#0F172A] dark:text-white font-mono tabular-nums">
                  <AnimatedCounter
                    value={isSuperAdmin ? financials.expensesMinor : financials.inventoryValuationMinor}
                    formatter={(v) => formatMoney(Math.round(v), sym)}
                  />
                </p>
                {isSuperAdmin ? (
                  <SwingIndicator
                    current={financials.expensesMinor}
                    previous={prevFinancials.expensesMinor}
                    inverse
                    pill
                  />
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-[#DCE6FF] border-[#B6CAFF] text-[#1D3FD1] dark:bg-blue-950/80 dark:border-blue-700/60 dark:text-blue-200">
                    {branchLowStockAlerts.length} alerts
                  </span>
                )}
              </div>
              <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums truncate">
                {isSuperAdmin
                  ? `Stock: ${formatMoney(financials.inventoryValuationMinor, sym)} · ${branches.filter((b) => b.status === 'active').length}/${branches.length} branches`
                  : `Pending: ${pendingApprovals.expenses} exp · ${pendingApprovals.refunds} ref`}
              </p>
            </div>
            <div className="h-7 mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={salesTrendData.slice(-14)}>
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Bar
                    dataKey="expenses"
                    name="Expenses"
                    fill="#D97706"
                    radius={[3, 3, 0, 0]}
                    isAnimationActive
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </motion.div>
        </div>

        {/* TODAY Radial Arc Gauge Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {/* Gauge 1: Today's Daily Sales Pace */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.14, ease: CORP_EASE }}
            className="group corp-card-hover api-glass-card p-4 sm:p-5 flex flex-col justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <span className="hubnet-metric-icon bg-[#DCE6FF] border border-[#B8CBFF] dark:bg-blue-950/75 dark:border-blue-700/60 text-[#1D3FD1] dark:text-blue-300 shrink-0">
                <Radio className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-slate-600 dark:text-slate-300">
                  TODAY
                </p>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white leading-tight truncate">
                  Daily Sales Pace
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums mt-0.5">
                  {formatMoney(todayStats.todayRevMinor, sym)} sales made
                </p>
              </div>
            </div>
            <div className="flex items-center justify-center gap-5 pt-1">
              <RadialArcGauge percentage={todayStats.pacePct} color="#2546D0" />
              <div className="text-xs leading-snug">
                <p className="font-bold text-[#2546D0] dark:text-blue-400 tabular-nums">
                  {todayStats.deltaVsYest >= 0
                    ? `${todayStats.deltaVsYest}% more`
                    : `${Math.abs(todayStats.deltaVsYest)}% less`}
                </p>
                <p className="text-slate-600 dark:text-slate-300">from yesterday</p>
              </div>
            </div>
          </motion.div>

          {/* Gauge 2: Margin Capture (Deep Gold Ring) */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.16, ease: CORP_EASE }}
            className="group corp-card-hover api-glass-card p-4 sm:p-5 flex flex-col justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <span className="hubnet-metric-icon hubnet-metric-icon-delay-1 bg-[#FEF3C7] border border-[#FCD34D] dark:bg-amber-950/75 dark:border-amber-700/60 text-[#B45309] dark:text-amber-300 shrink-0">
                <TrendingUp className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-slate-600 dark:text-slate-300">
                  TODAY
                </p>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white leading-tight truncate">
                  Gross Margin Capture
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums mt-0.5">
                  {formatMoney(financials.grossProfitMinor, sym)} profit earned
                </p>
              </div>
            </div>
            <div className="flex items-center justify-center gap-5 pt-1">
              <RadialArcGauge
                percentage={Math.max(0, Math.min(100, Math.round(financials.grossMarginPct)))}
                color="#D97706"
              />
              <div className="text-xs leading-snug">
                <p className="font-bold text-[#B45309] dark:text-amber-400 tabular-nums">
                  {financials.grossMarginPct >= prevFinancials.grossMarginPct
                    ? `${(financials.grossMarginPct - prevFinancials.grossMarginPct).toFixed(1)}% more`
                    : `${Math.abs(financials.grossMarginPct - prevFinancials.grossMarginPct).toFixed(1)}% lower`}
                </p>
                <p className="text-slate-600 dark:text-slate-300">from prior period</p>
              </div>
            </div>
          </motion.div>

          {/* Gauge 3: Inventory Stock Health (Deep Emerald Ring) */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.18, ease: CORP_EASE }}
            className="group corp-card-hover api-glass-card p-4 sm:p-5 flex flex-col justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <span className="hubnet-metric-icon hubnet-metric-icon-delay-2 bg-[#D1FAE5] border border-[#86EFAC] dark:bg-emerald-950/75 dark:border-emerald-700/60 text-[#047857] dark:text-emerald-300 shrink-0">
                <Boxes className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-slate-600 dark:text-slate-300">
                  TODAY
                </p>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white leading-tight truncate">
                  Inventory Stock Health
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums mt-0.5">
                  {stockHealthStats.healthyCount} of {stockHealthStats.totalTracked} items healthy
                </p>
              </div>
            </div>
            <div className="flex items-center justify-center gap-5 pt-1">
              <RadialArcGauge percentage={stockHealthStats.pct} color="#059669" />
              <div className="text-xs leading-snug">
                <p className="font-bold text-[#047857] dark:text-emerald-400 tabular-nums">
                  {branchLowStockAlerts.length} low-stock
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  across {dashboardScopeBranches.length} branch(es)
                </p>
              </div>
            </div>
          </motion.div>
        </div>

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

        {/* Flagship Charts Row: Interactive Main Chart + Branch/Staff Leaderboard */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          <CorporateChartCard
            className="lg:col-span-2"
            icon={
              <span className="api-medallion w-8 h-8 text-[#2546D0] dark:text-blue-300 shrink-0">
                <TrendingUp className="w-4 h-4 hubnet-icon-swing" />
              </span>
            }
            title={
              mainChartView === 'trajectory'
                ? 'Revenue, Gross Profit & Expenses Flow'
                : mainChartView === 'swing'
                  ? 'Daily Net Operating Swing (Profit − Expenses)'
                  : 'Revenue Volume & Gross Margin %'
            }
            subtitle={
              financials.salesCount > 0
                ? `Real-time performance curve (${organization?.currency || 'GHS'})`
                : `Timeline baseline (${organization?.currency || 'GHS'}) — awaiting sales in this window`
            }
            rightSlot={
              <AnimatedSegmentedControl
                layoutId="dashMainChartMode"
                value={mainChartView}
                onChange={setMainChartView}
                options={[
                  { key: 'trajectory', label: 'Flow' },
                  { key: 'swing', label: 'Net Swing' },
                  { key: 'margin', label: 'Margin %' },
                ]}
              />
            }
            delay={0.14}
          >
            <div className="px-4 pt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              {mainChartView === 'trajectory' && (
                <div className="flex items-center gap-3.5 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#2546D0]" />
                    Revenue
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#059669]" />
                    Gross Profit
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" />
                    Expenses
                  </span>
                </div>
              )}
              {mainChartView === 'swing' && (
                <div className="flex items-center gap-3.5 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#059669]" />
                    Positive Net Day
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-600" />
                    Deficit / Expense-Heavy Day
                  </span>
                </div>
              )}
              {mainChartView === 'margin' && (
                <div className="flex items-center gap-3.5 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#2546D0]" />
                    Revenue Volume ({sym})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#059669]" />
                    Gross Margin %
                  </span>
                </div>
              )}
              <span className="font-mono tabular-nums text-[#0F172A] dark:text-white font-semibold">
                Net: {formatMoney(financials.netProfitMinor, sym)}
              </span>
            </div>

            <div className="p-3.5 h-56">
              <AnimatePresence mode="wait">
                <motion.div
                  key={mainChartView}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: CORP_EASE }}
                  className="w-full h-full"
                >
                  {mainChartView === 'trajectory' && (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={salesTrendData}>
                        <defs>
                          <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#2546D0" stopOpacity={0.34} />
                            <stop offset="95%" stopColor="#2546D0" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#059669" stopOpacity={0.3} />
                            <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="expGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#D97706" stopOpacity={0.25} />
                            <stop offset="95%" stopColor="#D97706" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                        <XAxis dataKey="date" tick={chartAxisTick} axisLine={false} tickLine={false} />
                        <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                        <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                        <Area
                          type="monotone"
                          dataKey="revenue"
                          name={`Revenue (${sym})`}
                          stroke="#2546D0"
                          fill="url(#revGrad)"
                          strokeWidth={2.5}
                          isAnimationActive
                          animationDuration={600}
                        />
                        <Area
                          type="monotone"
                          dataKey="grossProfit"
                          name={`Gross Profit (${sym})`}
                          stroke="#059669"
                          fill="url(#profitGrad)"
                          strokeWidth={2}
                          isAnimationActive
                          animationDuration={700}
                        />
                        <Area
                          type="monotone"
                          dataKey="expenses"
                          name={`Expenses (${sym})`}
                          stroke="#D97706"
                          fill="url(#expGrad)"
                          strokeWidth={1.75}
                          isAnimationActive
                          animationDuration={750}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}

                  {mainChartView === 'swing' && (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={salesTrendData}>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                        <XAxis dataKey="date" tick={chartAxisTick} axisLine={false} tickLine={false} />
                        <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                        <ReferenceLine y={0} stroke={isDark ? '#64748B' : '#64748B'} strokeWidth={1.25} />
                        <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                        <Bar
                          dataKey="netSwing"
                          name={`Net Operating Swing (${sym})`}
                          radius={[5, 5, 5, 5]}
                          isAnimationActive
                          animationDuration={550}
                        >
                          {salesTrendData.map((entry) => (
                            <Cell
                              key={entry.date}
                              fill={entry.netSwing >= 0 ? '#059669' : '#E11D48'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}

                  {mainChartView === 'margin' && (
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={salesTrendData}>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                        <XAxis dataKey="date" tick={chartAxisTick} axisLine={false} tickLine={false} />
                        <YAxis yAxisId="left" tick={chartAxisTick} axisLine={false} tickLine={false} />
                        <YAxis
                          yAxisId="right"
                          orientation="right"
                          domain={[0, 100]}
                          tick={chartAxisTick}
                          axisLine={false}
                          tickLine={false}
                          unit="%"
                        />
                        <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                        <Bar
                          yAxisId="left"
                          dataKey="revenue"
                          name={`Revenue (${sym})`}
                          fill="#2546D0"
                          radius={[5, 5, 0, 0]}
                          barSize={18}
                          isAnimationActive
                        />
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey="marginPct"
                          name="Gross Margin %"
                          stroke="#059669"
                          strokeWidth={2.5}
                          dot={{ r: 2.5, fill: '#059669' }}
                          isAnimationActive
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </CorporateChartCard>

          <CorporateChartCard
            icon={
              <span className="api-medallion w-8 h-8 text-[#2546D0] dark:text-blue-300 shrink-0">
                <Building className="w-4 h-4 hubnet-icon-swing" />
              </span>
            }
            title={isSuperAdmin ? 'Branch Revenue Comparison' : 'Cashier Sales Performance'}
            subtitle={
              isSuperAdmin
                ? 'Click a branch below to switch spotlight'
                : cashierLeaderboard.length > 0
                  ? 'Top staff by processed sales'
                  : 'Recent daily branch volume'
            }
            delay={0.18}
          >
            <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
              <div className="h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={secondaryBarData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                    <XAxis dataKey="name" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                    <Bar
                      dataKey="revenue"
                      name={`Revenue (${sym})`}
                      radius={[5, 5, 0, 0]}
                      isAnimationActive
                    >
                      {secondaryBarData.map((entry, idx) => {
                        const isSelectedBranch =
                          isSuperAdmin &&
                          'branchId' in entry &&
                          entry.branchId === activeBranchId;
                        return (
                          <Cell
                            key={entry.name}
                            fill={isSelectedBranch ? '#0E8692' : BAR_PALETTE[idx % BAR_PALETTE.length]}
                            stroke={isSelectedBranch ? (isDark ? '#F8FAFC' : '#0F172A') : undefined}
                            strokeWidth={isSelectedBranch ? 1.5 : 0}
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {isSuperAdmin && branchChartData.length > 0 && (
                <div className="space-y-1 border-t border-[#DAE4F2] dark:border-slate-800 pt-2">
                  {branchChartData.slice(0, 4).map((b) => {
                    const isCurrent = b.branchId === activeBranchId;
                    return (
                      <button
                        key={b.branchId}
                        type="button"
                        onClick={() => void setActiveBranchId(b.branchId)}
                        className={`w-full flex items-center justify-between text-xs px-3 py-1.5 rounded-xl transition-colors ${
                          isCurrent
                            ? 'bg-[#DCE6FF] dark:bg-blue-950/75 text-[#1C36AD] dark:text-blue-200 font-semibold border border-[#B0C5FF] dark:border-blue-700/60'
                            : 'hover:bg-[#E9EFF8] dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <span className="truncate">
                          {b.name} · {b.salesCount} txns
                        </span>
                        <span className="font-mono font-semibold text-[#2546D0] dark:text-blue-300 tabular-nums shrink-0">
                          {formatMoney(b.revenueMinor, sym)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {!isSuperAdmin && cashierLeaderboard.length > 0 && (
                <div className="space-y-1 border-t border-[#DAE4F2] dark:border-slate-800 pt-2">
                  {cashierLeaderboard.slice(0, 3).map((c) => (
                    <div key={c.name} className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {c.name} · {c.count} sales
                      </span>
                      <span className="font-mono font-semibold text-[#2546D0] dark:text-blue-300 tabular-nums shrink-0">
                        {formatMoney(c.totalMinor, sym)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CorporateChartCard>
        </div>

        {/* 3-Column Row: Activities Card, Payment Mix Donut & Peak Hours */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {/* Activities Card */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.2, ease: CORP_EASE }}
            className="api-glass-card overflow-hidden flex flex-col"
          >
            <div className="api-glass-header-strip px-4 py-3 flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-[#0F172A] dark:text-white font-display">
                Activities
              </h3>
              <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 font-mono">
                {activeBranch?.branchCode || 'LIVE'}
              </span>
            </div>
            <div className="p-3 space-y-2 flex-1">
              {activitiesRows.map((row) => {
                const Icon = row.icon;
                return (
                  <div
                    key={row.id}
                    className="group rounded-xl bg-[#E9EFF8] dark:bg-[#16233E] border border-[#CBD8EA] dark:border-slate-700/80 px-3 py-2 flex items-center justify-between gap-2.5 transition-colors hover:border-[#9EB5D8] dark:hover:border-blue-500/40"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-full border flex items-center justify-center shrink-0 ${row.badgeClass}`}
                      >
                        <Icon className="w-3.5 h-3.5 hubnet-icon-swing" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#0F172A] dark:text-white truncate">
                          {row.title}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                          {row.subtitle}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-bold text-[#0F172A] dark:text-slate-100 font-mono tabular-nums shrink-0">
                      {row.value}
                    </span>
                  </div>
                );
              })}
            </div>
          </motion.div>

          <CorporateChartCard
            title="Payment Method Mix"
            subtitle="Settlement share across completed sales"
            icon={
              <span className="api-medallion w-8 h-8 text-[#2546D0] dark:text-blue-300 shrink-0">
                <CreditCard className="w-4 h-4 hubnet-icon-swing" />
              </span>
            }
            rightSlot={
              <Link
                to="/reports"
                className="text-xs font-semibold text-[#2546D0] dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Full Analytics
              </Link>
            }
            delay={0.22}
          >
            <div className="p-3.5 flex flex-col sm:flex-row items-center gap-3.5">
              <div className="w-26 h-26 shrink-0 relative">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={
                        paymentMixData.length > 0
                          ? paymentMixData
                          : [{ label: 'No Sales', value: 1, hex: emptyPieFill }]
                      }
                      dataKey="value"
                      nameKey="label"
                      innerRadius={30}
                      outerRadius={46}
                      paddingAngle={paymentMixData.length > 1 ? 3 : 0}
                      isAnimationActive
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
                  <span className="text-xs font-bold font-mono tabular-nums text-[#0F172A] dark:text-white">
                    {financials.salesCount}
                  </span>
                  <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">txns</span>
                </div>
              </div>

              <div className="flex-1 w-full space-y-1.5">
                {paymentMixData.length === 0 ? (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    No completed transactions in the selected range yet.
                  </p>
                ) : (
                  paymentMixData.map((pm) => {
                    const style = PAYMENT_STYLES[pm.method] || {
                      label: pm.method,
                      bar: 'bg-slate-600',
                      dot: 'text-slate-800 dark:text-slate-200',
                      hex: '#475569',
                    };
                    return (
                      <div key={pm.method} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className={`font-semibold ${style.dot}`}>
                            {style.label} ·{' '}
                            <span className="font-normal text-slate-600 dark:text-slate-300">{pm.count}</span>
                          </span>
                          <span className="font-mono font-semibold text-[#0F172A] dark:text-white tabular-nums">
                            {formatMoney(pm.totalMinor, sym)} ({pm.pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                          <motion.div
                            initial={{ scaleX: 0 }}
                            animate={{ scaleX: Math.max(0.03, pm.pct / 100) }}
                            transition={{ duration: 0.55, ease: CORP_EASE }}
                            style={{ transformOrigin: 'left' }}
                            className={`h-full rounded-full ${style.bar}`}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </CorporateChartCard>

          <CorporateChartCard
            className="md:col-span-2 xl:col-span-1"
            title="Peak Operating Hours"
            subtitle="Hourly revenue & ticket velocity"
            icon={
              <span className="api-medallion w-8 h-8 !bg-cyan-100 !border-cyan-300 dark:!bg-cyan-950/75 dark:!border-cyan-700/60 text-[#0E8692] dark:text-cyan-300 shrink-0">
                <Clock className="w-4 h-4 hubnet-icon-swing" />
              </span>
            }
            delay={0.24}
          >
            <div className="p-3.5 h-44">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={hourlyTrafficData}>
                  <defs>
                    <linearGradient id="hourlyAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0E8692" stopOpacity={0.34} />
                      <stop offset="95%" stopColor="#0E8692" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                  <XAxis dataKey="label" tick={chartAxisTick} axisLine={false} tickLine={false} />
                  <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    name={`Revenue (${sym})`}
                    stroke="#0E8692"
                    fill="url(#hourlyAreaGrad)"
                    strokeWidth={2}
                    isAnimationActive
                  />
                  <Bar
                    dataKey="txCount"
                    name="Receipts"
                    fill="#2546D0"
                    radius={[3, 3, 0, 0]}
                    barSize={8}
                    isAnimationActive
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </CorporateChartCard>
        </div>

        {/* Bottom Insights & Tables: Catalog Coverage + Low Stock + Recent Transactions */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          <CorporateChartCard
            title="Catalog by Category"
            subtitle={`${categories.length} category group(s) · Active SKUs`}
            icon={
              <span className="api-medallion w-8 h-8 text-[#2546D0] dark:text-blue-300 shrink-0">
                <Tags className="w-4 h-4 hubnet-icon-swing" />
              </span>
            }
            rightSlot={
              <Link
                to="/categories"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2546D0] dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Manage <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
              </Link>
            }
            delay={0.26}
          >
            <div className="p-3.5 flex flex-col sm:flex-row items-center gap-3.5">
              <div className="w-24 h-24 shrink-0 relative">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={
                        categoryDistribution.length > 0
                          ? categoryDistribution
                          : [{ name: 'No SKUs', skuCount: 1, hex: emptyPieFill }]
                      }
                      dataKey="skuCount"
                      nameKey="name"
                      innerRadius={28}
                      outerRadius={42}
                      paddingAngle={categoryDistribution.length > 1 ? 3 : 0}
                      isAnimationActive
                    >
                      {(categoryDistribution.length > 0
                        ? categoryDistribution
                        : [{ name: 'No SKUs', skuCount: 1, hex: emptyPieFill }]
                      ).map((entry) => (
                        <Cell key={entry.name} fill={entry.hex} stroke="none" />
                      ))}
                    </Pie>
                    {categoryDistribution.length > 0 && (
                      <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                    )}
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-xs font-bold font-mono tabular-nums text-[#0F172A] dark:text-white">
                    {products.filter((p) => p.status === 'active').length}
                  </span>
                  <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">SKUs</span>
                </div>
              </div>

              <div className="flex-1 w-full space-y-1.5">
                {categoryDistribution.length === 0 ? (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Add categories and products to visualize catalog coverage.
                  </p>
                ) : (
                  categoryDistribution.map((cat, idx) => (
                    <div key={cat.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#0F172A] dark:text-white truncate">
                          {cat.name}
                        </span>
                        <span className="font-mono font-medium text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                          {cat.skuCount} SKUs
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                        <motion.div
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: cat.widthRatio / 100 }}
                          transition={{ duration: 0.55, delay: idx * 0.04, ease: CORP_EASE }}
                          style={{ transformOrigin: 'left' }}
                          className={`h-full rounded-full ${CATEGORY_BAR_COLORS[idx % CATEGORY_BAR_COLORS.length]}`}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </CorporateChartCard>

          <CorporateChartCard
            title="Low-Stock Alerts"
            icon={
              <span className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-300 dark:bg-amber-950/75 dark:border-amber-700/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4 hubnet-icon-swing hubnet-icon-swing-idle" />
              </span>
            }
            rightSlot={
              <Link
                to="/inventory"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2546D0] dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Manage Stock <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
              </Link>
            }
            delay={0.28}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#EEF3FA] dark:bg-slate-900/70 text-[11.5px] text-slate-700 dark:text-slate-300 border-b border-[#DAE4F2] dark:border-slate-800">
                  <tr>
                    <th className="text-left px-4 py-2 font-semibold">Product</th>
                    <th className="text-left px-4 py-2 font-semibold">Branch</th>
                    <th className="text-right px-4 py-2 font-semibold">Avail</th>
                    <th className="text-right px-4 py-2 font-semibold">Min</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {lowStockItems.slice(0, 6).map((item) => (
                    <tr
                      key={item.key}
                      className="hover:bg-amber-100/45 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="px-4 py-2">
                        <p className="text-xs font-semibold text-[#0F172A] dark:text-white truncate max-w-[130px]">
                          {item.productName}
                        </p>
                        <p className="text-[10.5px] font-mono text-slate-600 dark:text-slate-300">
                          {item.sku}
                        </p>
                      </td>
                      <td className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                        {item.branchCode}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-bold text-rose-700 dark:text-rose-400 tabular-nums">
                        {item.quantityAvailable}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                        {item.minimumThreshold}
                      </td>
                    </tr>
                  ))}
                  {lowStockItems.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-xs text-slate-600 dark:text-slate-300">
                        All monitored products are above reorder thresholds.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CorporateChartCard>

          <CorporateChartCard
            title="Recent Transactions"
            icon={
              <span className="api-medallion w-8 h-8 text-[#2546D0] dark:text-blue-300 shrink-0">
                <Users className="w-4 h-4 hubnet-icon-swing" />
              </span>
            }
            rightSlot={
              <Link
                to="/sales"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2546D0] dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                View All <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
              </Link>
            }
            delay={0.3}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#EEF3FA] dark:bg-slate-900/70 text-[11.5px] text-slate-700 dark:text-slate-300 border-b border-[#DAE4F2] dark:border-slate-800">
                  <tr>
                    <th className="text-left px-4 py-2 font-semibold">Receipt</th>
                    <th className="text-left px-4 py-2 font-semibold">Cashier</th>
                    <th className="text-right px-4 py-2 font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {scopedSales.slice(0, 6).map((s) => (
                    <tr
                      key={s.saleId}
                      className="hover:bg-[#E9EFF8] dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="px-4 py-2 font-mono text-xs font-medium text-[#0F172A] dark:text-white">
                        {s.transactionNumber}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-700 dark:text-slate-300 truncate max-w-[100px]">
                        {s.cashierName || 'Staff'}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-xs font-bold text-[#2546D0] dark:text-blue-400 tabular-nums">
                        {formatMoney(s.totalMinor, sym)}
                      </td>
                    </tr>
                  ))}
                  {scopedSales.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-4 py-6 text-center text-xs text-slate-600 dark:text-slate-300">
                        No completed sales in the selected range.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CorporateChartCard>
        </div>
      </div>
    </MotionConfig>
  );
}
