import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart2,
  Building,
  Clock,
  CreditCard,
  LayoutDashboard,
  Package,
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

type MainChartView = 'trajectory' | 'swing' | 'margin';

const BAR_PALETTE = ['#17C666', '#3454D1', '#3DC7BE', '#FFA21D', '#41B2C4', '#4D79DF'];

const PAYMENT_STYLES: Record<
  string,
  { label: string; bar: string; dot: string; hex: string }
> = {
  cash: {
    label: 'Cash',
    bar: 'bg-[#17c666]',
    dot: 'text-[#168579] dark:text-[#3dc7be]',
    hex: '#17C666',
  },
  mobile_money: {
    label: 'Mobile Money',
    bar: 'bg-[#ffa21d]',
    dot: 'text-amber-700 dark:text-[#ffa21d]',
    hex: '#FFA21D',
  },
  card: {
    label: 'Card',
    bar: 'bg-[#3454d1]',
    dot: 'text-[#3454d1] dark:text-[#7f9cff]',
    hex: '#3454D1',
  },
  bank_transfer: {
    label: 'Bank Transfer',
    bar: 'bg-[#3dc7be]',
    dot: 'text-[#168579] dark:text-[#3dc7be]',
    hex: '#3DC7BE',
  },
  split: {
    label: 'Split Payment',
    bar: 'bg-[#6610f2]',
    dot: 'text-violet-700 dark:text-[#b8c7ff]',
    hex: '#6610F2',
  },
};

const CATEGORY_BAR_COLORS = [
  'bg-[#17c666]',
  'bg-[#3454d1]',
  'bg-[#3dc7be]',
  'bg-[#ffa21d]',
  'bg-[#41b2c4]',
  'bg-[#ea4d4d]',
];

const CATEGORY_HEX_COLORS = [
  '#17C666',
  '#3454D1',
  '#3DC7BE',
  '#FFA21D',
  '#41B2C4',
  '#EA4D4D',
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
  const chartGridStroke = isDark ? '#263257' : '#E5E7EB';
  const chartAxisTick = { fontSize: 11, fill: isDark ? '#AEBBD0' : '#64748B' };
  const emptyPieFill = isDark ? '#202F50' : '#E5E7EB';

  const [datePreset, setDatePreset] = useState<DatePreset>('last30');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [mainChartView, setMainChartView] = useState<MainChartView>('trajectory');

  const sym = organization?.currencySymbol || 'GH₵';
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
  const isSupervisor = !isSuperAdmin && roleName.includes('supervisor');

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
      label: PAYMENT_STYLES[row.method]?.label || row.method,
      hex: PAYMENT_STYLES[row.method]?.hex || '#64748B',
      pct: total > 0 ? Math.round((row.totalMinor / total) * 100) : 0,
    }));
  }, [myTodaySales]);

  // CASHIER DASHBOARD
  if (isCashierOnly) {
    const todayRev = myTodaySales.reduce((s, x) => s + x.totalMinor, 0);
    const yesterdayRev = myYesterdaySales.reduce((s, x) => s + x.totalMinor, 0);
    const branchStockTotal = branchInventory
      .filter((i) => i.branchId === activeBranchId)
      .reduce((s, i) => s + Math.max(0, i.quantityAvailable), 0);

    return (
      <MotionConfig reducedMotion="user">
        <div className="space-y-3">
          {/* Hubnet Compact Breadcrumb Command Header */}
          <div className="hubnet-breadcrumb-header px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="hubnet-breadcrumb-home" aria-hidden="true">
                <span className="hubnet-3d-scene">
                  <LayoutDashboard className="w-4 h-4 hubnet-3d-icon" />
                </span>
              </span>
              <div className="hubnet-breadcrumb-title min-w-0">
                <h2 className="text-[15px] font-bold font-display text-[#19324f] dark:text-[#e7eaf3] leading-tight truncate">
                  Cashier Operations — {userProfile?.fullName}
                </h2>
                <p className="text-[11px] font-medium text-[#7587a7] dark:text-[#aebbd0] truncate">
                  Workspace · {activeBranch?.branchName} ({activeBranch?.branchCode})
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                to="/cash-register"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#304667] bg-white dark:bg-[#10193a] text-xs font-semibold text-[#283c50] dark:text-[#e7eaf3] hover:bg-slate-50 dark:hover:bg-[#202f50] transition-colors whitespace-nowrap"
              >
                <Wallet className="w-3.5 h-3.5 text-[#c47b00] dark:text-[#ffd77d] hubnet-icon-swing" />
                Cash Register
              </Link>
              {hasPermission('sales.create') && (
                <Link
                  to="/pos"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3454d1] hover:bg-[#2742b5] text-white text-xs font-semibold transition-colors whitespace-nowrap shadow-xs"
                >
                  <ShoppingCart className="w-3.5 h-3.5 hubnet-icon-swing" />
                  Open POS Terminal
                </Link>
              )}
            </div>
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: 0.04, ease: CORP_EASE }}
              className="group corp-card-hover hubnet-card p-3 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11.5px] font-semibold text-[#7587a7] dark:text-[#aebbd0]">
                    Today&apos;s Personal Sales
                  </p>
                  <span className="hubnet-metric-icon bg-[#e8faf5] dark:bg-[#1d4a49] text-[#0b9b87] dark:text-[#8de0d0] border border-[#b8e8dc] dark:border-[#2e6b69] shadow-[0_5px_12px_rgba(11,155,135,0.14)] dark:shadow-none">
                    <TrendingUp className="w-3.5 h-3.5" />
                  </span>
                </div>
                <p className="text-xl font-bold text-[#19324f] dark:text-[#e7eaf3] font-mono tabular-nums mt-1">
                  <AnimatedCounter
                    value={todayRev}
                    formatter={(v) => formatMoney(Math.round(v), sym)}
                  />
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <SwingIndicator current={todayRev} previous={yesterdayRev} suffix="vs yesterday" />
                  <span className="text-[11px] text-[#7587a7] dark:text-[#aebbd0] tabular-nums">
                    · {myTodaySales.length} receipts
                  </span>
                </div>
              </div>
              <div className="h-8 mt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={mySevenDaySeries}>
                    <defs>
                      <linearGradient id="kpiCashierRevGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#17C666" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#17C666" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <Tooltip
                      content={<CorporateChartTooltip currencySymbol={sym} />}
                    />
                    <Area
                      type="monotone"
                      dataKey="revenue"
                      name="Sales"
                      stroke="#17C666"
                      strokeWidth={2}
                      fill="url(#kpiCashierRevGrad)"
                      isAnimationActive
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: 0.08, ease: CORP_EASE }}
              className="group corp-card-hover hubnet-card p-3 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11.5px] font-semibold text-[#7587a7] dark:text-[#aebbd0]">
                    Current Cash Register Shift
                  </p>
                  <span className="hubnet-metric-icon hubnet-metric-icon-delay-1 bg-[#fff6df] dark:bg-[#4b3b20] text-[#c47b00] dark:text-[#ffd77d] border border-[#efd58b] dark:border-[#785e32] shadow-[0_5px_12px_rgba(196,123,0,0.14)] dark:shadow-none">
                    <Wallet className="w-3.5 h-3.5" />
                  </span>
                </div>
                <p className="text-lg font-bold text-[#19324f] dark:text-[#e7eaf3] mt-1">
                  {myOpenSession ? 'Shift Open' : 'No Active Open Shift'}
                </p>
                <p className="text-[11.5px] text-[#7587a7] dark:text-[#aebbd0] mt-0.5 font-mono tabular-nums">
                  {myOpenSession
                    ? `Expected Drawer: ${formatMoney(myOpenSession.expectedClosingBalanceMinor, sym)}`
                    : 'Open a shift in Cash Register before cash sales'}
                </p>
              </div>
              <div className="h-8 mt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={mySevenDaySeries}>
                    <Tooltip
                      content={<CorporateChartTooltip currencySymbol={sym} />}
                    />
                    <Bar dataKey="count" name="Receipts" fill="#3454D1" radius={[3, 3, 0, 0]} isAnimationActive />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: 0.12, ease: CORP_EASE }}
              className="group corp-card-hover hubnet-card p-3 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11.5px] font-semibold text-[#7587a7] dark:text-[#aebbd0]">
                    Assigned Branch Access
                  </p>
                  <span className="hubnet-metric-icon hubnet-metric-icon-delay-2 bg-[#eef1ff] dark:bg-[#273765] text-[#4f67d4] dark:text-[#b8c7ff] border border-[#cbd4ff] dark:border-[#364d7a] shadow-[0_5px_12px_rgba(79,103,212,0.14)] dark:shadow-none">
                    <Building className="w-3.5 h-3.5" />
                  </span>
                </div>
                <p className="text-lg font-bold text-[#19324f] dark:text-[#e7eaf3] mt-1">
                  {authorizedBranches.length} Branch(es)
                </p>
                <p className="text-[11.5px] text-[#7587a7] dark:text-[#aebbd0] mt-0.5 tabular-nums">
                  Active: {activeBranch?.branchCode || '—'} · {branchStockTotal.toLocaleString()} stock units
                </p>
              </div>
              <div className="h-8 mt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={
                      categoryDistribution.length > 0
                        ? categoryDistribution.map((c) => ({ name: c.name, skuCount: c.skuCount }))
                        : [{ name: 'Stock', skuCount: 1 }]
                    }
                  >
                    <Bar dataKey="skuCount" fill="#17C666" radius={[3, 3, 0, 0]} isAnimationActive />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </motion.div>
          </div>

          {/* Cashier Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <CorporateChartCard
              title="My 7-Day Sales Trend"
              subtitle={`Personal daily POS volume (${sym})`}
              icon={
                <span className="w-6 h-6 rounded-md bg-[#eef1ff] dark:bg-[#273765] text-[#4f67d4] dark:text-[#b8c7ff] border border-[#cbd4ff] dark:border-[#364d7a] flex items-center justify-center shrink-0">
                  <BarChart2 className="w-3.5 h-3.5 hubnet-icon-swing" />
                </span>
              }
              delay={0.14}
            >
              <div className="p-3 h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={mySevenDaySeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} vertical={false} />
                    <XAxis dataKey="date" tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <YAxis tick={chartAxisTick} axisLine={false} tickLine={false} />
                    <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                    <Bar dataKey="revenue" name={`Sales (${sym})`} radius={[4, 4, 0, 0]} isAnimationActive>
                      {mySevenDaySeries.map((entry, idx) => (
                        <Cell key={entry.date} fill={BAR_PALETTE[idx % BAR_PALETTE.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CorporateChartCard>

            <CorporateChartCard
              title="Today's Payment Breakdown"
              subtitle="Distribution of your shift receipts"
              icon={
                <span className="w-6 h-6 rounded-md bg-[#e8faf5] dark:bg-[#1d4a49] text-[#0b9b87] dark:text-[#8de0d0] border border-[#b8e8dc] dark:border-[#2e6b69] flex items-center justify-center shrink-0">
                  <CreditCard className="w-3.5 h-3.5 hubnet-icon-swing" />
                </span>
              }
              delay={0.16}
            >
              <div className="p-3 flex flex-col sm:flex-row items-center gap-4">
                <div className="w-32 h-32 shrink-0 relative">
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
                        innerRadius={38}
                        outerRadius={54}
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
                    <span className="text-sm font-bold font-mono tabular-nums text-[#19324f] dark:text-[#e7eaf3]">
                      {myTodaySales.length}
                    </span>
                    <span className="text-[10px] text-[#7587a7] dark:text-[#aebbd0]">txns</span>
                  </div>
                </div>
                <div className="flex-1 w-full space-y-2">
                  {myPaymentMix.length === 0 ? (
                    <p className="text-xs text-[#7587a7] dark:text-[#aebbd0]">
                      Process your first receipt today to populate payment method shares.
                    </p>
                  ) : (
                    myPaymentMix.map((pm) => (
                      <div key={pm.method} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="inline-flex items-center gap-2 font-medium text-[#283c50] dark:text-slate-300">
                            <span
                              className="w-2.5 h-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: pm.hex }}
                            />
                            {pm.label}
                          </span>
                          <span className="font-mono font-semibold text-[#19324f] dark:text-[#e7eaf3] tabular-nums">
                            {formatMoney(pm.totalMinor, sym)} ({pm.pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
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
          </div>

          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.18, ease: CORP_EASE }}
            className="group hubnet-card overflow-hidden"
          >
            <div className="hubnet-card-header px-3.5 py-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-md bg-[#eef1ff] dark:bg-[#273765] text-[#4f67d4] dark:text-[#b8c7ff] border border-[#cbd4ff] dark:border-[#364d7a] flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5 hubnet-icon-swing" />
                </span>
                <h3 className="text-[13px] font-bold text-[#19324f] dark:text-[#e7eaf3]">
                  My Recent Transactions
                </h3>
              </div>
              <Link
                to="/sales"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#3454d1] dark:text-[#7f9cff] hover:underline"
              >
                View All Sales <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#f8fafc] dark:bg-[#10193a] text-[11.5px] text-[#7587a7] dark:text-[#aebbd0] border-b border-[#e2e8f0] dark:border-[#304667]">
                  <tr>
                    <th className="text-left px-3.5 py-2 font-semibold">Receipt No.</th>
                    <th className="text-left px-3.5 py-2 font-semibold">Payment</th>
                    <th className="text-left px-3.5 py-2 font-semibold">Status</th>
                    <th className="text-right px-3.5 py-2 font-semibold">Total</th>
                    <th className="text-right px-3.5 py-2 font-semibold">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#263257]">
                  {myTodaySales.slice(0, 10).map((s) => (
                    <tr
                      key={s.saleId}
                      className="hover:bg-[#f8fafc] dark:hover:bg-[#202f50] transition-colors"
                    >
                      <td className="px-3.5 py-2 font-mono text-xs font-medium text-[#19324f] dark:text-slate-100">
                        {s.transactionNumber}
                      </td>
                      <td className="px-3.5 py-2 text-xs capitalize text-[#7587a7] dark:text-slate-400">
                        {s.paymentMethod.replace('_', ' ')}
                      </td>
                      <td className="px-3.5 py-2 text-xs capitalize text-[#0b9b87] dark:text-[#8de0d0] font-semibold">
                        {s.saleStatus}
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono tabular-nums text-xs font-semibold text-[#19324f] dark:text-slate-100">
                        {formatMoney(s.totalMinor, sym)}
                      </td>
                      <td className="px-3.5 py-2 text-right text-xs text-[#7587a7] dark:text-slate-400 font-mono">
                        {formatDateTime(s.createdAt)}
                      </td>
                    </tr>
                  ))}
                  {myTodaySales.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3.5 py-5 text-center text-xs text-[#7587a7] dark:text-slate-400">
                        No transactions processed today yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </motion.div>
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
      <div className="space-y-3">
        {/* Hubnet Compact Breadcrumb Command Header */}
        <div className="hubnet-breadcrumb-header px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="hubnet-breadcrumb-home" aria-hidden="true">
              <span className="hubnet-3d-scene">
                <LayoutDashboard className="w-4 h-4 hubnet-3d-icon" />
              </span>
            </span>
            <div className="hubnet-breadcrumb-title min-w-0">
              <h2 className="text-[15px] sm:text-base font-bold font-display text-[#19324f] dark:text-[#e7eaf3] leading-tight truncate">
                {isSuperAdmin
                  ? 'Head Office Executive Overview'
                  : isSupervisor
                    ? `Supervisor Operations — ${activeBranch?.branchName || ''}`
                    : `Branch Overview — ${activeBranch?.branchName || ''}`}
              </h2>
              <p className="text-[11px] font-medium text-[#7587a7] dark:text-[#aebbd0] truncate">
                {isSuperAdmin
                  ? `Enterprise Command · ${branches.length} branches across organization`
                  : `Branch Command · ${activeBranch?.branchCode || ''}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Quick Window Buttons */}
            <div className="hidden sm:inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#eef1ff]/80 dark:bg-[#10193a] border border-[#dce4f5] dark:border-[#304667]">
              {quickPresets.map((p) => {
                const active = datePreset === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setDatePreset(p.key)}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-[#1e2d52] text-[#3454d1] dark:text-white shadow-xs border border-[#cbd4ff]/70 dark:border-[#5274ad]/50'
                        : 'text-[#7587a7] dark:text-[#aebbd0] hover:text-[#19324f] dark:hover:text-white'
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
                className="px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-[#10193a] border border-[#e2e8f0] dark:border-[#304667] rounded-lg text-[#283c50] dark:text-[#e7eaf3] focus:outline-none focus:border-[#3454d1] max-w-[180px] truncate"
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
              className="px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-[#10193a] border border-[#e2e8f0] dark:border-[#304667] rounded-lg text-[#283c50] dark:text-[#e7eaf3] focus:outline-none focus:border-[#3454d1]"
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
                  className="px-2 py-1 text-xs bg-white dark:bg-[#10193a] text-[#283c50] dark:text-white border border-[#e2e8f0] dark:border-[#304667] rounded-lg"
                />
                <span className="text-xs text-[#7587a7] dark:text-[#aebbd0]">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2 py-1 text-xs bg-white dark:bg-[#10193a] text-[#283c50] dark:text-white border border-[#e2e8f0] dark:border-[#304667] rounded-lg"
                />
              </div>
            )}

            {hasPermission('sales.create') && (
              <Link
                to="/pos"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3454d1] hover:bg-[#2742b5] text-white text-xs font-semibold transition-colors whitespace-nowrap shadow-xs"
              >
                <ShoppingCart className="w-3.5 h-3.5 hubnet-icon-swing" />
                POS Terminal
              </Link>
            )}
          </div>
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

        {/* Primary KPI Grid with Period Swings & Embedded Sparklines */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* KPI 1: Gross Revenue */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.04, ease: CORP_EASE }}
            className="group corp-card-hover hubnet-card p-3 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[#7587a7] dark:text-[#aebbd0]">
                  Gross Sales Revenue
                </span>
                <span className="hubnet-metric-icon bg-[#e8faf5] dark:bg-[#1d4a49] text-[#0b9b87] dark:text-[#8de0d0] border border-[#b8e8dc] dark:border-[#2e6b69] shadow-[0_5px_12px_rgba(11,155,135,0.14)] dark:shadow-none">
                  <TrendingUp className="w-3.5 h-3.5" />
                </span>
              </div>
              <p className="text-xl font-bold text-[#19324f] dark:text-[#e7eaf3] font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financials.revenueMinor}
                  formatter={(v) => formatMoney(Math.round(v), sym)}
                />
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <SwingIndicator
                  current={financials.revenueMinor}
                  previous={prevFinancials.revenueMinor}
                  suffix="prior"
                />
                <span className="text-[11px] text-[#7587a7] dark:text-[#aebbd0] tabular-nums">
                  · {financials.salesCount} txns
                </span>
              </div>
              {isSuperAdmin && activeBranch && (
                <p className="text-[11px] leading-snug font-medium text-[#0b9b87] dark:text-[#8de0d0] mt-0.5 font-mono tabular-nums">
                  {activeBranch.branchCode}: {formatMoney(branchFinancials.revenueMinor, sym)} ({branchFinancials.shareOfOrgPct}%)
                </p>
              )}
            </div>
            <div className="h-8 mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={salesTrendData}>
                  <defs>
                    <linearGradient id="kpiRevGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#17C666" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#17C666" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    name="Revenue"
                    stroke="#17C666"
                    strokeWidth={2}
                    fill="url(#kpiRevGrad)"
                    isAnimationActive
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </motion.div>

          {/* KPI 2: Gross Profit & Margin */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.08, ease: CORP_EASE }}
            className="group corp-card-hover hubnet-card p-3 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[#7587a7] dark:text-[#aebbd0]">
                  Gross Profit &amp; Margin
                </span>
                <span className="hubnet-metric-icon hubnet-metric-icon-delay-1 bg-[#eef1ff] dark:bg-[#273765] text-[#4f67d4] dark:text-[#b8c7ff] border border-[#cbd4ff] dark:border-[#364d7a] shadow-[0_5px_12px_rgba(79,103,212,0.14)] dark:shadow-none">
                  <BarChart2 className="w-3.5 h-3.5" />
                </span>
              </div>
              <p className="text-xl font-bold text-[#19324f] dark:text-[#e7eaf3] font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financials.grossProfitMinor}
                  formatter={(v) => formatMoney(Math.round(v), sym)}
                />
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <SwingIndicator
                  current={financials.grossProfitMinor}
                  previous={prevFinancials.grossProfitMinor}
                  suffix="prior"
                />
                <span className="text-[11px] font-semibold text-[#3454d1] dark:text-[#7f9cff] font-mono tabular-nums">
                  · {financials.grossMarginPct}% margin
                </span>
              </div>
              <p className="text-[11px] text-[#7587a7] dark:text-[#aebbd0] mt-0.5 font-mono tabular-nums">
                Net Operating: {formatMoney(financials.netProfitMinor, sym)}
              </p>
            </div>
            <div className="h-8 mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={salesTrendData}>
                  <defs>
                    <linearGradient id="kpiProfitGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3454D1" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#3454D1" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Area
                    type="monotone"
                    dataKey="grossProfit"
                    name="Gross Profit"
                    stroke="#3454D1"
                    strokeWidth={2}
                    fill="url(#kpiProfitGrad)"
                    isAnimationActive
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </motion.div>

          {/* KPI 3: Approved Expenses */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.12, ease: CORP_EASE }}
            className="group corp-card-hover hubnet-card p-3 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[#7587a7] dark:text-[#aebbd0]">
                  Approved Expenses
                </span>
                <span className="hubnet-metric-icon hubnet-metric-icon-delay-2 bg-[#fff6df] dark:bg-[#4b3b20] text-[#c47b00] dark:text-[#ffd77d] border border-[#efd58b] dark:border-[#785e32] shadow-[0_5px_12px_rgba(196,123,0,0.14)] dark:shadow-none">
                  <Wallet className="w-3.5 h-3.5" />
                </span>
              </div>
              <p className="text-xl font-bold text-[#19324f] dark:text-[#e7eaf3] font-mono tabular-nums mt-1">
                <AnimatedCounter
                  value={financials.expensesMinor}
                  formatter={(v) => formatMoney(Math.round(v), sym)}
                />
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <SwingIndicator
                  current={financials.expensesMinor}
                  previous={prevFinancials.expensesMinor}
                  inverse
                  suffix="prior"
                />
              </div>
              <p className="text-[11px] leading-snug text-[#7587a7] dark:text-[#aebbd0] mt-0.5 tabular-nums">
                Pending: {pendingApprovals.expenses} expenses · {pendingApprovals.refunds} refunds
              </p>
            </div>
            <div className="h-8 mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={salesTrendData.slice(-14)}>
                  <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                  <Bar
                    dataKey="expenses"
                    name="Expenses"
                    fill="#FFA21D"
                    radius={[2, 2, 0, 0]}
                    isAnimationActive
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </motion.div>

          {/* KPI 4: Organization Footprint / Inventory Valuation */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.16, ease: CORP_EASE }}
            className="group corp-card-hover hubnet-card p-3 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[#7587a7] dark:text-[#aebbd0]">
                  {isSuperAdmin ? 'Organization Footprint' : 'Branch Inventory Valuation'}
                </span>
                <span className="hubnet-metric-icon hubnet-metric-icon-delay-3 bg-[#e0f8f6] dark:bg-[#193b47] text-[#0f766e] dark:text-[#6ee7df] border border-[#b2ebe6] dark:border-[#2a5c6b] shadow-[0_5px_12px_rgba(15,118,110,0.14)] dark:shadow-none">
                  {isSuperAdmin ? <Building className="w-3.5 h-3.5" /> : <Package className="w-3.5 h-3.5" />}
                </span>
              </div>
              {isSuperAdmin ? (
                <>
                  <p className="text-xl font-bold text-[#19324f] dark:text-[#e7eaf3] font-mono tabular-nums mt-1">
                    {branches.filter((b) => b.status === 'active').length} / {branches.length} Branches
                  </p>
                  <p className="text-[11px] leading-snug text-[#7587a7] dark:text-[#aebbd0] mt-1 tabular-nums">
                    {users.length} staff · Stock: {formatMoney(financials.inventoryValuationMinor, sym)}
                  </p>
                  <p className="text-[11px] text-[#3454d1] dark:text-[#7f9cff] mt-0.5 font-mono tabular-nums">
                    Avg Basket: {formatMoney(financials.aovMinor, sym)}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xl font-bold text-[#19324f] dark:text-[#e7eaf3] font-mono tabular-nums mt-1">
                    <AnimatedCounter
                      value={financials.inventoryValuationMinor}
                      formatter={(v) => formatMoney(Math.round(v), sym)}
                    />
                  </p>
                  <p className="text-[11px] leading-snug text-[#7587a7] dark:text-[#aebbd0] mt-1 tabular-nums">
                    {branchLowStockAlerts.length} low-stock SKU alert(s)
                  </p>
                  <p className="text-[11px] text-[#3454d1] dark:text-[#7f9cff] mt-0.5 font-mono tabular-nums">
                    Avg Basket: {formatMoney(financials.aovMinor, sym)}
                  </p>
                </>
              )}
            </div>
            <div className="h-8 mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={
                    isSuperAdmin
                      ? branchChartData.map((b) => ({ name: b.name, metric: b.stockValue }))
                      : categoryDistribution.length > 0
                        ? categoryDistribution.map((c) => ({ name: c.name, metric: c.units }))
                        : [{ name: 'Stock', metric: 0 }]
                  }
                >
                  <Bar
                    dataKey="metric"
                    fill="#3DC7BE"
                    radius={[2, 2, 0, 0]}
                    isAnimationActive
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </motion.div>
        </div>

        {/* Flagship Charts Row: Interactive Switchable Main Chart + Branch/Staff Leaderboard */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <CorporateChartCard
            className="lg:col-span-2"
            icon={
              <span className="w-6 h-6 rounded-md bg-[#eef1ff] dark:bg-[#273765] text-[#4f67d4] dark:text-[#b8c7ff] border border-[#cbd4ff] dark:border-[#364d7a] flex items-center justify-center shrink-0">
                <TrendingUp className="w-3.5 h-3.5 hubnet-icon-swing" />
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
            <div className="px-3.5 pt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7587a7] dark:text-slate-400">
              {mainChartView === 'trajectory' && (
                <div className="flex items-center gap-3.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" />
                    Revenue
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-indigo-600" />
                    Gross Profit
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
                    Expenses
                  </span>
                </div>
              )}
              {mainChartView === 'swing' && (
                <div className="flex items-center gap-3.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                    Positive Net Day
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
                    Deficit / Expense-Heavy Day
                  </span>
                </div>
              )}
              {mainChartView === 'margin' && (
                <div className="flex items-center gap-3.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-indigo-600" />
                    Revenue Volume ({sym})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                    Gross Margin %
                  </span>
                </div>
              )}
              <span className="font-mono tabular-nums text-[#283c50] dark:text-[#aebbd0] font-medium">
                Net: {formatMoney(financials.netProfitMinor, sym)}
              </span>
            </div>

            <div className="p-3 h-56">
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
                            <stop offset="5%" stopColor="#17C666" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="#17C666" stopOpacity={0.01} />
                          </linearGradient>
                          <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#3454D1" stopOpacity={0.26} />
                            <stop offset="95%" stopColor="#3454D1" stopOpacity={0.01} />
                          </linearGradient>
                          <linearGradient id="expGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#FFA21D" stopOpacity={0.2} />
                            <stop offset="95%" stopColor="#FFA21D" stopOpacity={0.01} />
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
                          stroke="#17C666"
                          fill="url(#revGrad)"
                          strokeWidth={2.5}
                          isAnimationActive
                          animationDuration={600}
                        />
                        <Area
                          type="monotone"
                          dataKey="grossProfit"
                          name={`Gross Profit (${sym})`}
                          stroke="#3454D1"
                          fill="url(#profitGrad)"
                          strokeWidth={2}
                          isAnimationActive
                          animationDuration={700}
                        />
                        <Area
                          type="monotone"
                          dataKey="expenses"
                          name={`Expenses (${sym})`}
                          stroke="#FFA21D"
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
                        <ReferenceLine y={0} stroke={isDark ? '#40506f' : '#94A3B8'} strokeWidth={1.25} />
                        <Tooltip content={<CorporateChartTooltip currencySymbol={sym} />} />
                        <Bar
                          dataKey="netSwing"
                          name={`Net Operating Swing (${sym})`}
                          radius={[4, 4, 4, 4]}
                          isAnimationActive
                          animationDuration={550}
                        >
                          {salesTrendData.map((entry) => (
                            <Cell
                              key={entry.date}
                              fill={entry.netSwing >= 0 ? '#17C666' : '#EA4D4D'}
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
                          fill="#3454D1"
                          radius={[4, 4, 0, 0]}
                          barSize={18}
                          isAnimationActive
                        />
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey="marginPct"
                          name="Gross Margin %"
                          stroke="#17C666"
                          strokeWidth={2.5}
                          dot={{ r: 2.5, fill: '#17C666' }}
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
              <span className="w-6 h-6 rounded-md bg-[#e8faf5] dark:bg-[#1d4a49] text-[#0b9b87] dark:text-[#8de0d0] border border-[#b8e8dc] dark:border-[#2e6b69] flex items-center justify-center shrink-0">
                <Building className="w-3.5 h-3.5 hubnet-icon-swing" />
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
            <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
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
                      radius={[4, 4, 0, 0]}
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
                            fill={isSelectedBranch ? '#3DC7BE' : BAR_PALETTE[idx % BAR_PALETTE.length]}
                            stroke={isSelectedBranch ? (isDark ? '#E7EAF3' : '#283C50') : undefined}
                            strokeWidth={isSelectedBranch ? 1.5 : 0}
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {isSuperAdmin && branchChartData.length > 0 && (
                <div className="space-y-1 border-t border-slate-100 dark:border-[#263257] pt-2">
                  {branchChartData.slice(0, 4).map((b) => {
                    const isCurrent = b.branchId === activeBranchId;
                    return (
                      <button
                        key={b.branchId}
                        type="button"
                        onClick={() => void setActiveBranchId(b.branchId)}
                        className={`w-full flex items-center justify-between text-xs px-2 py-1 rounded-md transition-colors ${
                          isCurrent
                            ? 'bg-[#eef1ff] dark:bg-[#1e2d52] text-[#3454d1] dark:text-[#b8c7ff] font-semibold'
                            : 'hover:bg-slate-50 dark:hover:bg-[#202f50] text-[#283c50] dark:text-slate-300'
                        }`}
                      >
                        <span className="truncate">
                          {b.name} · {b.salesCount} txns
                        </span>
                        <span className="font-mono font-semibold text-[#0b9b87] dark:text-[#8de0d0] tabular-nums shrink-0">
                          {formatMoney(b.revenueMinor, sym)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {!isSuperAdmin && cashierLeaderboard.length > 0 && (
                <div className="space-y-1 border-t border-slate-100 dark:border-[#263257] pt-2">
                  {cashierLeaderboard.slice(0, 3).map((c) => (
                    <div key={c.name} className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#283c50] dark:text-slate-300 truncate">
                        {c.name} · {c.count} sales
                      </span>
                      <span className="font-mono font-semibold text-[#0b9b87] dark:text-[#8de0d0] tabular-nums shrink-0">
                        {formatMoney(c.totalMinor, sym)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CorporateChartCard>
        </div>

        {/* 3-Column Insights Row: Payment Mix Donut, Hourly Velocity Curve, Category Coverage Donut */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          <CorporateChartCard
            title="Payment Method Mix"
            subtitle="Settlement share across completed sales"
            icon={
              <span className="w-6 h-6 rounded-md bg-[#eef1ff] dark:bg-[#273765] text-[#4f67d4] dark:text-[#b8c7ff] border border-[#cbd4ff] dark:border-[#364d7a] flex items-center justify-center shrink-0">
                <CreditCard className="w-3.5 h-3.5 hubnet-icon-swing" />
              </span>
            }
            rightSlot={
              <Link
                to="/reports"
                className="text-xs font-semibold text-[#3454d1] dark:text-[#7f9cff] hover:underline whitespace-nowrap"
              >
                Full Analytics
              </Link>
            }
            delay={0.2}
          >
            <div className="p-3 flex flex-col sm:flex-row items-center gap-3.5">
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
                  <span className="text-xs font-bold font-mono tabular-nums text-[#19324f] dark:text-slate-100">
                    {financials.salesCount}
                  </span>
                  <span className="text-[10px] text-[#7587a7] dark:text-slate-400">txns</span>
                </div>
              </div>

              <div className="flex-1 w-full space-y-1.5">
                {paymentMixData.length === 0 ? (
                  <p className="text-xs text-[#7587a7] dark:text-slate-400">
                    No completed transactions in the selected range yet.
                  </p>
                ) : (
                  paymentMixData.map((pm) => {
                    const style = PAYMENT_STYLES[pm.method] || {
                      label: pm.method,
                      bar: 'bg-slate-600',
                      dot: 'text-slate-700 dark:text-slate-300',
                      hex: '#64748B',
                    };
                    return (
                      <div key={pm.method} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className={`font-semibold ${style.dot}`}>
                            {style.label} ·{' '}
                            <span className="font-normal text-[#7587a7] dark:text-slate-400">{pm.count}</span>
                          </span>
                          <span className="font-mono font-semibold text-[#19324f] dark:text-slate-100 tabular-nums">
                            {formatMoney(pm.totalMinor, sym)} ({pm.pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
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
            title="Peak Operating Hours"
            subtitle="Hourly revenue & ticket velocity"
            icon={
              <span className="w-6 h-6 rounded-md bg-[#e0f8f6] dark:bg-[#193b47] text-[#0f766e] dark:text-[#6ee7df] border border-[#b2ebe6] dark:border-[#2a5c6b] flex items-center justify-center shrink-0">
                <Clock className="w-3.5 h-3.5 hubnet-icon-swing" />
              </span>
            }
            delay={0.22}
          >
            <div className="p-3 h-40">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={hourlyTrafficData}>
                  <defs>
                    <linearGradient id="hourlyAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3DC7BE" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#3DC7BE" stopOpacity={0.02} />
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
                    stroke="#3DC7BE"
                    fill="url(#hourlyAreaGrad)"
                    strokeWidth={2}
                    isAnimationActive
                  />
                  <Bar
                    dataKey="txCount"
                    name="Receipts"
                    fill="#3454D1"
                    radius={[3, 3, 0, 0]}
                    barSize={8}
                    isAnimationActive
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </CorporateChartCard>

          <CorporateChartCard
            className="md:col-span-2 xl:col-span-1"
            title="Catalog by Category"
            subtitle={`${categories.length} category group(s) · Active SKUs`}
            icon={
              <span className="w-6 h-6 rounded-md bg-[#e8faf5] dark:bg-[#1d4a49] text-[#0b9b87] dark:text-[#8de0d0] border border-[#b8e8dc] dark:border-[#2e6b69] flex items-center justify-center shrink-0">
                <Tags className="w-3.5 h-3.5 hubnet-icon-swing" />
              </span>
            }
            rightSlot={
              <Link
                to="/categories"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#3454d1] dark:text-[#7f9cff] hover:underline whitespace-nowrap"
              >
                Manage <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
              </Link>
            }
            delay={0.24}
          >
            <div className="p-3 flex flex-col sm:flex-row items-center gap-3.5">
              <div className="w-26 h-26 shrink-0 relative">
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
                      innerRadius={30}
                      outerRadius={46}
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
                  <span className="text-xs font-bold font-mono tabular-nums text-[#19324f] dark:text-slate-100">
                    {products.filter((p) => p.status === 'active').length}
                  </span>
                  <span className="text-[10px] text-[#7587a7] dark:text-slate-400">SKUs</span>
                </div>
              </div>

              <div className="flex-1 w-full space-y-1.5">
                {categoryDistribution.length === 0 ? (
                  <p className="text-xs text-[#7587a7] dark:text-slate-400">
                    Add categories and products to visualize catalog coverage.
                  </p>
                ) : (
                  categoryDistribution.map((cat, idx) => (
                    <div key={cat.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#19324f] dark:text-slate-200 truncate">
                          {cat.name}
                        </span>
                        <span className="font-mono text-[#7587a7] dark:text-slate-400 tabular-nums shrink-0">
                          {cat.skuCount} SKUs · {cat.units} u
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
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
        </div>

        {/* Bottom Tables: Low Stock Alerts & Recent Transactions */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <CorporateChartCard
            title="Low-Stock Alerts"
            icon={
              <span className="w-6 h-6 rounded-md bg-[#fff6df] dark:bg-[#4b3b20] text-[#c47b00] dark:text-[#ffd77d] border border-[#efd58b] dark:border-[#785e32] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-3.5 h-3.5 hubnet-icon-swing" />
              </span>
            }
            rightSlot={
              <Link
                to="/inventory"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#3454d1] dark:text-[#7f9cff] hover:underline whitespace-nowrap"
              >
                Manage Stock <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
              </Link>
            }
            delay={0.26}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#f8fafc] dark:bg-[#10193a] text-[11.5px] text-[#7587a7] dark:text-[#aebbd0] border-b border-[#e2e8f0] dark:border-[#304667]">
                  <tr>
                    <th className="text-left px-3.5 py-2 font-semibold">Product</th>
                    <th className="text-left px-3.5 py-2 font-semibold">Branch</th>
                    <th className="text-right px-3.5 py-2 font-semibold">Available</th>
                    <th className="text-right px-3.5 py-2 font-semibold">Reorder</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#263257]">
                  {lowStockItems.map((item) => (
                    <tr
                      key={item.key}
                      className="hover:bg-[#fff6df]/40 dark:hover:bg-[#202f50] transition-colors"
                    >
                      <td className="px-3.5 py-1.5">
                        <p className="text-xs font-semibold text-[#19324f] dark:text-[#e7eaf3]">
                          {item.productName}
                        </p>
                        <p className="text-[11px] font-mono text-[#7587a7] dark:text-[#7587a7]">
                          {item.sku}
                        </p>
                      </td>
                      <td className="px-3.5 py-1.5 text-xs text-[#7587a7] dark:text-[#aebbd0]">
                        {item.branchName} ({item.branchCode})
                      </td>
                      <td className="px-3.5 py-1.5 text-right font-mono text-xs font-semibold text-[#ea4d4d] tabular-nums">
                        {item.quantityAvailable}
                      </td>
                      <td className="px-3.5 py-1.5 text-right font-mono text-xs text-[#7587a7] dark:text-[#aebbd0] tabular-nums">
                        {item.minimumThreshold}
                      </td>
                    </tr>
                  ))}
                  {lowStockItems.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3.5 py-5 text-center text-xs text-[#7587a7] dark:text-[#aebbd0]">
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
              <span className="w-6 h-6 rounded-md bg-[#eef1ff] dark:bg-[#273765] text-[#4f67d4] dark:text-[#b8c7ff] border border-[#cbd4ff] dark:border-[#364d7a] flex items-center justify-center shrink-0">
                <Users className="w-3.5 h-3.5 hubnet-icon-swing" />
              </span>
            }
            rightSlot={
              <Link
                to="/sales"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#3454d1] dark:text-[#7f9cff] hover:underline whitespace-nowrap"
              >
                View All <ArrowRight className="w-3 h-3 hubnet-icon-swing" />
              </Link>
            }
            delay={0.28}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#f8fafc] dark:bg-[#10193a] text-[11.5px] text-[#7587a7] dark:text-[#aebbd0] border-b border-[#e2e8f0] dark:border-[#304667]">
                  <tr>
                    <th className="text-left px-3.5 py-2 font-semibold">Receipt</th>
                    <th className="text-left px-3.5 py-2 font-semibold">Cashier</th>
                    <th className="text-left px-3.5 py-2 font-semibold">Method</th>
                    <th className="text-right px-3.5 py-2 font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#263257]">
                  {scopedSales.slice(0, 8).map((s) => (
                    <tr
                      key={s.saleId}
                      className="hover:bg-[#f8fafc] dark:hover:bg-[#202f50] transition-colors"
                    >
                      <td className="px-3.5 py-1.5 font-mono text-xs font-medium text-[#19324f] dark:text-slate-100">
                        {s.transactionNumber}
                      </td>
                      <td className="px-3.5 py-1.5 text-xs text-[#7587a7] dark:text-slate-400">
                        {s.cashierName || 'Staff'}
                      </td>
                      <td className="px-3.5 py-1.5 text-xs capitalize text-[#7587a7] dark:text-slate-400">
                        {s.paymentMethod.replace('_', ' ')}
                      </td>
                      <td className="px-3.5 py-1.5 text-right font-mono text-xs font-semibold text-[#0b9b87] dark:text-[#8de0d0] tabular-nums">
                        {formatMoney(s.totalMinor, sym)}
                      </td>
                    </tr>
                  ))}
                  {scopedSales.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3.5 py-5 text-center text-xs text-[#7587a7] dark:text-slate-400">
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
