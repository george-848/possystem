import React, { createContext, startTransition, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { migrateOrganizationToMultiLocation } from '../services/locationService';
import type {
  AccountingAccount,
  AppNotification,
  AuditLog,
  BankReconciliation,
  BranchDailySummary,
  BranchInventory,
  CashSession,
  Category,
  CrmLead,
  CrmQuote,
  Customer,
  CustomerCreditPayment,
  CustomReportTemplate,
  Employee,
  Expense,
  FixedAsset,
  GiftCard,
  InventoryLocation,
  Invitation,
  JournalEntry,
  LeaveRequest,
  LocationInventory,
  ManufacturingBom,
  OrderTicket,
  PaymentRecord,
  PayrollRun,
  PrinterStation,
  PrintJob,
  Product,
  ProductionRun,
  PromoCode,
  Purchase,
  Quotation,
  Refund,
  Role,
  Sale,
  StockBatch,
  StockConsumption,
  StockConversion,
  StockMovement,
  StocktakeSession,
  StockTransfer,
  StorefrontConfig,
  StorefrontOrder,
  Supplier,
  UnitOfMeasure,
  UserProfile,
  WebhookDelivery,
  WebhookEndpoint,
} from '../types/pos';
import { useAuth } from './AuthContext';

export interface CoreDataContextValue {
  roles: Role[];
  users: UserProfile[];
  categories: Category[];
  unitsOfMeasure: UnitOfMeasure[];
  products: Product[];
  branchInventory: BranchInventory[];
  inventoryLocations: InventoryLocation[];
  locationInventory: LocationInventory[];
  stockMovements: StockMovement[];
  stockConsumptions: StockConsumption[];
  stockConversions: StockConversion[];
  stockBatches: StockBatch[];
  stocktakes: StocktakeSession[];
  sales: Sale[];
  payments: PaymentRecord[];
  customers: Customer[];
  customerCreditPayments: CustomerCreditPayment[];
  suppliers: Supplier[];
  purchases: Purchase[];
  stockTransfers: StockTransfer[];
  refunds: Refund[];
  cashSessions: CashSession[];
  expenses: Expense[];
  notifications: AppNotification[];
  dailySummaries: BranchDailySummary[];
  quotations: Quotation[];
  giftCards: GiftCard[];
  promoCodes: PromoCode[];
  manufacturingBoms: ManufacturingBom[];
  printers: PrinterStation[];
  orderTickets: OrderTicket[];
  printJobs: PrintJob[];
  loadingData: boolean;
}

export interface BackOfficeDataContextValue {
  invitations: Invitation[];
  auditLogs: AuditLog[];
  accountingAccounts: AccountingAccount[];
  journalEntries: JournalEntry[];
  bankReconciliations: BankReconciliation[];
  employees: Employee[];
  leaveRequests: LeaveRequest[];
  payrollRuns: PayrollRun[];
  fixedAssets: FixedAsset[];
  storefrontConfigs: StorefrontConfig[];
  storefrontOrders: StorefrontOrder[];
  crmLeads: CrmLead[];
  crmQuotes: CrmQuote[];
  productionRuns: ProductionRun[];
  customReports: CustomReportTemplate[];
  webhookEndpoints: WebhookEndpoint[];
  webhookDeliveries: WebhookDelivery[];
}

export type DataContextValue = CoreDataContextValue & BackOfficeDataContextValue;

type BackOfficeGroup =
  | 'users_admin'
  | 'audit'
  | 'accounting'
  | 'hr'
  | 'payroll'
  | 'assets'
  | 'storefront'
  | 'crm'
  | 'manufacturing'
  | 'custom_reports'
  | 'integrations';

const ALL_BACKOFFICE_GROUPS: readonly BackOfficeGroup[] = [
  'users_admin',
  'audit',
  'accounting',
  'hr',
  'payroll',
  'assets',
  'storefront',
  'crm',
  'manufacturing',
  'custom_reports',
  'integrations',
];

function getRequiredBackOfficeGroups(pathname: string): BackOfficeGroup[] {
  const path = pathname.toLowerCase();
  if (path.startsWith('/backup')) {
    return [...ALL_BACKOFFICE_GROUPS];
  }
  const groups: BackOfficeGroup[] = [];
  if (path.startsWith('/users')) groups.push('users_admin');
  if (path.startsWith('/audit-logs') || path.startsWith('/dashboard') || path.startsWith('/reports')) {
    groups.push('audit');
  }
  if (path.startsWith('/accounting')) groups.push('accounting');
  if (path.startsWith('/hr')) {
    groups.push('hr', 'payroll');
  } else if (path.startsWith('/reports')) {
    groups.push('payroll');
  }
  if (path.startsWith('/assets')) groups.push('assets');
  if (path.startsWith('/storefront')) groups.push('storefront');
  if (path.startsWith('/crm')) groups.push('crm');
  if (path.startsWith('/manufacturing') || path.startsWith('/reports')) groups.push('manufacturing');
  if (path.startsWith('/reports')) groups.push('custom_reports');
  if (path.startsWith('/integrations')) groups.push('integrations');
  return groups;
}

const CoreDataContext = createContext<CoreDataContextValue | undefined>(undefined);
const BackOfficeDataContext = createContext<BackOfficeDataContextValue | undefined>(undefined);

// Remember collections whose composite index isn't deployed yet (persisted for 24h)
// so reloads skip doomed ordered queries and avoid wasted 300-800ms error round-trips.
const UNORDERED_FALLBACK_KEY = 'lb_firestore_unordered_cols_v1';
const UNORDERED_FALLBACK_TTL_MS = 24 * 60 * 60 * 1000;

function loadUnorderedFallbackCols(): Set<string> {
  if (typeof window === 'undefined') return new Set<string>();
  try {
    const raw = window.localStorage.getItem(UNORDERED_FALLBACK_KEY);
    if (!raw) return new Set<string>();
    const parsed = JSON.parse(raw) as { expiresAt?: number; cols?: string[] };
    if (!parsed || typeof parsed.expiresAt !== 'number' || Date.now() > parsed.expiresAt) {
      window.localStorage.removeItem(UNORDERED_FALLBACK_KEY);
      return new Set<string>();
    }
    return new Set(Array.isArray(parsed.cols) ? parsed.cols : []);
  } catch {
    return new Set<string>();
  }
}

function saveUnorderedFallbackCol(colName: string): void {
  unorderedFallbackCols.add(colName);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      UNORDERED_FALLBACK_KEY,
      JSON.stringify({
        expiresAt: Date.now() + UNORDERED_FALLBACK_TTL_MS,
        cols: Array.from(unorderedFallbackCols),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

const unorderedFallbackCols = loadUnorderedFallbackCols();

function isMissingIndexError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '');
  const message = String((err as { message?: unknown }).message || '').toLowerCase();
  return code === 'failed-precondition' || message.includes('requires an index');
}

function getTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'string') return Date.parse(val) || 0;
  if (typeof val === 'object') {
    const ts = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.seconds === 'number') {
      return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1_000_000);
    }
  }
  return 0;
}

function sortByCreatedDesc<T extends { createdAt?: unknown }>(rows: T[]): T[] {
  if (rows.length <= 1) return rows;
  const keyed = rows.map((item) => ({ item, ms: getTimestampMs(item.createdAt) }));
  keyed.sort((a, b) => b.ms - a.ms);
  return keyed.map((k) => k.item);
}

export function DataProvider({ children }: { children: React.ReactNode }) {
  const { authReady, userProfile, userRole, organization, systemSettings, branches, isSuperAdmin, hasPermission } = useAuth();
  const location = useLocation();

  // Core / Operational state
  const [roles, setRoles] = useState<Role[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [unitsOfMeasure, setUnitsOfMeasure] = useState<UnitOfMeasure[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [branchInventory, setBranchInventory] = useState<BranchInventory[]>([]);
  const [inventoryLocations, setInventoryLocations] = useState<InventoryLocation[]>([]);
  const [locationInventory, setLocationInventory] = useState<LocationInventory[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [stockConsumptions, setStockConsumptions] = useState<StockConsumption[]>([]);
  const [stockConversions, setStockConversions] = useState<StockConversion[]>([]);
  const [stockBatches, setStockBatches] = useState<StockBatch[]>([]);
  const [stocktakes, setStocktakes] = useState<StocktakeSession[]>([]);
  const [rawSales, setSales] = useState<Sale[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerCreditPayments, setCustomerCreditPayments] = useState<CustomerCreditPayment[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [stockTransfers, setStockTransfers] = useState<StockTransfer[]>([]);
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [cashSessions, setCashSessions] = useState<CashSession[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [dailySummaries, setDailySummaries] = useState<BranchDailySummary[]>([]);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [giftCards, setGiftCards] = useState<GiftCard[]>([]);
  const [promoCodes, setPromoCodes] = useState<PromoCode[]>([]);
  const [manufacturingBoms, setManufacturingBoms] = useState<ManufacturingBom[]>([]);
  const [printers, setPrinters] = useState<PrinterStation[]>([]);
  const [orderTickets, setOrderTickets] = useState<OrderTicket[]>([]);
  const [printJobs, setPrintJobs] = useState<PrintJob[]>([]);

  // Back-Office (route-activated, sticky per org scope) state
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [accountingAccounts, setAccountingAccounts] = useState<AccountingAccount[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [bankReconciliations, setBankReconciliations] = useState<BankReconciliation[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [payrollRuns, setPayrollRuns] = useState<PayrollRun[]>([]);
  const [fixedAssets, setFixedAssets] = useState<FixedAsset[]>([]);
  const [storefrontConfigs, setStorefrontConfigs] = useState<StorefrontConfig[]>([]);
  const [storefrontOrders, setStorefrontOrders] = useState<StorefrontOrder[]>([]);
  const [crmLeads, setCrmLeads] = useState<CrmLead[]>([]);
  const [crmQuotes, setCrmQuotes] = useState<CrmQuote[]>([]);
  const [productionRuns, setProductionRuns] = useState<ProductionRun[]>([]);
  const [customReports, setCustomReports] = useState<CustomReportTemplate[]>([]);
  const [webhookEndpoints, setWebhookEndpoints] = useState<WebhookEndpoint[]>([]);
  const [webhookDeliveries, setWebhookDeliveries] = useState<WebhookDelivery[]>([]);

  const [loadingData, setLoadingData] = useState(false);
  const [inventoryLocationsLoaded, setInventoryLocationsLoaded] = useState(false);

  const canViewUsers = hasPermission('users.view');
  const canViewAudit = hasPermission('auditLogs.view');
  const canViewSuppliers = hasPermission('suppliers.view') || hasPermission('purchases.view');
  const canViewPurchases = hasPermission('purchases.view');
  const canViewExpenses = hasPermission('expenses.view');
  const canViewAccounting = hasPermission('accounting.view');
  const canViewHr = hasPermission('hr.view');
  const canViewAssets = hasPermission('assets.view');
  const canViewStorefront = hasPermission('storefront.view');
  const canViewCrm = hasPermission('crm.view');
  const canViewManufacturing = hasPermission('manufacturing.view');
  const canViewReports = hasPermission('reports.view');
  const canViewIntegrations = hasPermission('integrations.view');
  const restaurantModuleEnabled = Boolean(systemSettings?.restaurantModuleEnabled);

  const activeOrgId = userProfile?.organizationId || '';
  const activeAccountStatus = userProfile?.accountStatus || '';
  const activeRoleId = userRole?.roleId || '';
  const branchIdsKey = (userProfile?.branchIds || []).join('|');
  const scopeKey =
    authReady && activeAccountStatus === 'active' && activeOrgId && activeRoleId
      ? `${activeOrgId}::${isSuperAdmin ? 'all' : branchIdsKey}`
      : '';

  // Active set of back-office groups needed for the current route (unsubscribes idle listeners on leave)
  const [activeGroups, setActiveGroups] = useState<Set<BackOfficeGroup>>(() => new Set());
  const auditMaxDocs = location.pathname.toLowerCase().startsWith('/dashboard') ? 25 : 400;

  useEffect(() => {
    if (!scopeKey) {
      setActiveGroups((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    const needed = getRequiredBackOfficeGroups(location.pathname);
    setActiveGroups((prev) => {
      if (prev.size === needed.length && needed.every((g) => prev.has(g))) {
        return prev;
      }
      return new Set(needed);
    });
  }, [scopeKey, location.pathname]);

  const subsRef = useRef<Map<string, () => void>>(new Map());
  const subLimitsRef = useRef<Map<string, number>>(new Map());
  const receivedColsRef = useRef<Set<string>>(new Set());
  const activeScopeKeyRef = useRef<string>('');
  const secondaryReadyRef = useRef<boolean>(false);

  const setList = <T,>(
    setter: React.Dispatch<React.SetStateAction<T[]>>,
    next: T[]
  ) => {
    setter((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
  };

  // Tear down & reset all collections only when auth/org/branch scope changes
  useEffect(() => {
    const subs = subsRef.current;

    if (!scopeKey) {
      for (const u of subs.values()) u();
      subs.clear();
      subLimitsRef.current.clear();
      receivedColsRef.current.clear();
      activeScopeKeyRef.current = '';
      secondaryReadyRef.current = false;
      setList(setRoles, []);
      setList(setUsers, []);
      setList(setInvitations, []);
      setList(setCategories, []);
      setList(setUnitsOfMeasure, []);
      setList(setProducts, []);
      setList(setBranchInventory, []);
      setList(setInventoryLocations, []);
      setList(setLocationInventory, []);
      setList(setStockMovements, []);
      setList(setStockConsumptions, []);
      setList(setStockConversions, []);
      setList(setStockBatches, []);
      setList(setStocktakes, []);
      setList(setSales, []);
      setList(setPayments, []);
      setList(setCustomers, []);
      setList(setCustomerCreditPayments, []);
      setList(setSuppliers, []);
      setList(setPurchases, []);
      setList(setStockTransfers, []);
      setList(setRefunds, []);
      setList(setCashSessions, []);
      setList(setExpenses, []);
      setList(setAuditLogs, []);
      setList(setNotifications, []);
      setList(setDailySummaries, []);
      setList(setAccountingAccounts, []);
      setList(setJournalEntries, []);
      setList(setBankReconciliations, []);
      setList(setEmployees, []);
      setList(setLeaveRequests, []);
      setList(setPayrollRuns, []);
      setList(setFixedAssets, []);
      setList(setStorefrontConfigs, []);
      setList(setStorefrontOrders, []);
      setList(setCrmLeads, []);
      setList(setCrmQuotes, []);
      setList(setQuotations, []);
      setList(setGiftCards, []);
      setList(setPromoCodes, []);
      setList(setManufacturingBoms, []);
      setList(setProductionRuns, []);
      setList(setCustomReports, []);
      setList(setWebhookEndpoints, []);
      setList(setWebhookDeliveries, []);
      setList(setPrinters, []);
      setList(setOrderTickets, []);
      setList(setPrintJobs, []);
      setInventoryLocationsLoaded(false);
      setLoadingData(false);
      return;
    }

    for (const u of subs.values()) u();
    subs.clear();
    subLimitsRef.current.clear();
    receivedColsRef.current.clear();
    activeScopeKeyRef.current = scopeKey;
    secondaryReadyRef.current = false;

    setLoadingData(true);
    setInventoryLocationsLoaded(false);
    const orgId = activeOrgId;
    const allowedBranchList = branchIdsKey ? branchIdsKey.split('|').filter(Boolean) : [];
    const allowedBranches = new Set(allowedBranchList);
    const filterBranch = <T extends { branchId: string }>(rows: T[]) =>
      isSuperAdmin ? rows : rows.filter((r) => allowedBranches.has(r.branchId));

    const getBranchConstraint = () => {
      if (isSuperAdmin) return null;
      if (allowedBranchList.length === 1) return where('branchId', '==', allowedBranchList[0]);
      if (allowedBranchList.length >= 2 && allowedBranchList.length <= 30) {
        return where('branchId', 'in', allowedBranchList);
      }
      return null;
    };

    let disposed = false;

    const finishLoading = () => {
      setLoadingData((prev) => (prev ? false : prev));
    };

    const loadingFailsafeTimer = setTimeout(() => {
      finishLoading();
    }, 180);

    const safeSub = (
      colName: string,
      onData: (docs: unknown[]) => void,
      maxDocs = 400,
      useTransition = false,
      orderByField?: string,
      branchScoped = false
    ) => {
      if (disposed || subs.has(colName)) return;

      if (branchScoped && !isSuperAdmin && allowedBranchList.length === 0) {
        onData([]);
        finishLoading();
        return;
      }

      const branchConstraint = branchScoped ? getBranchConstraint() : null;
      const orderFallbackKey = branchConstraint ? `${colName}__branch` : colName;

      const attach = (useOrder: boolean) => {
        if (disposed) return;
        const baseConstraints = branchConstraint
          ? [where('organizationId', '==', orgId), branchConstraint]
          : [where('organizationId', '==', orgId)];
        const constraints =
          useOrder && orderByField
            ? [...baseConstraints, orderBy(orderByField, 'desc'), limit(maxDocs)]
            : [...baseConstraints, limit(maxDocs)];
        const q = query(collection(db, colName), ...constraints);
        subs.set(
          colName,
          onSnapshot(
            q,
            (snap) => {
              const hasReceived = receivedColsRef.current.has(colName);
              if (hasReceived && snap.docChanges().length === 0) {
                return;
              }
              receivedColsRef.current.add(colName);
              const docs = snap.empty ? [] : snap.docs.map((d) => d.data());
              if (useTransition) {
                startTransition(() => {
                  onData(docs);
                });
              } else {
                onData(docs);
              }
              finishLoading();
            },
            (err) => {
              if (useOrder && orderByField && isMissingIndexError(err)) {
                saveUnorderedFallbackCol(orderFallbackKey);
                receivedColsRef.current.delete(colName);
                const prevUnsub = subs.get(colName);
                if (prevUnsub) {
                  prevUnsub();
                  subs.delete(colName);
                }
                attach(false);
                return;
              }
              console.warn(`Listener warning on ${colName}:`, err.message);
              finishLoading();
            }
          )
        );
      };

      attach(Boolean(orderByField && !unorderedFallbackCols.has(orderFallbackKey)));
    };

    const initialPath = location.pathname.toLowerCase();
    const needsLocationsImmediately =
      initialPath.startsWith('/pos') ||
      initialPath.startsWith('/inventory') ||
      initialPath.startsWith('/locations');

    const attachLocations = (useTransition: boolean) => {
      safeSub(
        'inventoryLocations',
        (d) => {
          setList(setInventoryLocations, filterBranch(d as InventoryLocation[]));
          setInventoryLocationsLoaded(true);
        },
        200,
        useTransition,
        undefined,
        true
      );
      safeSub(
        'locationInventory',
        (d) => setList(setLocationInventory, filterBranch(d as LocationInventory[])),
        1000,
        useTransition,
        undefined,
        true
      );
    };

    // Tier 1: Critical-path POS, Dashboard, & Header Search data attached immediately
    safeSub('roles', (d) => setList(setRoles, d as Role[]), 100);
    safeSub('categories', (d) => setList(setCategories, d as Category[]), 200);
    safeSub('unitsOfMeasure', (d) => setList(setUnitsOfMeasure, d as UnitOfMeasure[]), 200);
    safeSub('products', (d) => setList(setProducts, d as Product[]), 500);
    safeSub('branchInventory', (d) => setList(setBranchInventory, filterBranch(d as BranchInventory[])), 800, false, undefined, true);
    if (needsLocationsImmediately) {
      attachLocations(true);
    }
    safeSub('sales', (d) => setList(setSales, sortByCreatedDesc(filterBranch(d as Sale[]))), 500, false, 'createdAt', true);
    safeSub('customers', (d) => setList(setCustomers, d as Customer[]), 400);
    safeSub(
      'cashSessions',
      (d) => {
        const list = filterBranch(d as CashSession[]);
        const keyed = list.map((item) => ({ item, ms: getTimestampMs(item.openedAt) }));
        keyed.sort((a, b) => b.ms - a.ms);
        setList(setCashSessions, keyed.map((k) => k.item));
      },
      300,
      false,
      'openedAt',
      true
    );
    safeSub(
      'notifications',
      (d) => {
        const list = d as AppNotification[];
        const scoped = isSuperAdmin
          ? list
          : list.filter((n) => !n.branchId || allowedBranches.has(n.branchId));
        setList(setNotifications, sortByCreatedDesc(scoped));
      },
      200,
      false,
      'createdAt'
    );

    // Tier 2A: operational collections needed soon after POS / Dashboard paint
    const attachBaseSecondary = () => {
      if (disposed) return;
      secondaryReadyRef.current = true;
      if (!needsLocationsImmediately) {
        attachLocations(true);
      }
      safeSub('stockBatches', (d) => setList(setStockBatches, sortByCreatedDesc(filterBranch(d as StockBatch[]))), 400, true, undefined, true);
      safeSub('manufacturingBoms', (d) => setList(setManufacturingBoms, d as ManufacturingBom[]), 200, true);
      safeSub('stockMovements', (d) => setList(setStockMovements, sortByCreatedDesc(filterBranch(d as StockMovement[]))), 400, true, 'createdAt', true);
      safeSub(
        'stockTransfers',
        (d) => {
          const list = d as StockTransfer[];
          const scoped = isSuperAdmin
            ? list
            : list.filter(
                (t) =>
                  allowedBranches.has(t.sourceBranchId) ||
                  allowedBranches.has(t.destinationBranchId)
              );
          setList(setStockTransfers, sortByCreatedDesc(scoped));
        },
        300,
        true,
        'createdAt'
      );
      safeSub('payments', (d) => setList(setPayments, filterBranch(d as PaymentRecord[])), 1200, true, 'createdAt', true);
      safeSub('refunds', (d) => setList(setRefunds, sortByCreatedDesc(filterBranch(d as Refund[]))), 300, true, 'createdAt', true);
      safeSub('branchDailySummaries', (d) => setList(setDailySummaries, filterBranch(d as BranchDailySummary[])), 400, true, undefined, true);
    };

    // Tier 2B: lower-frequency operational collections deferred further so startup & login stay silky smooth
    const attachDeferredOperational = () => {
      if (disposed) return;
      safeSub('stockConsumptions', (d) => setList(setStockConsumptions, sortByCreatedDesc(filterBranch(d as StockConsumption[]))), 300, true, undefined, true);
      safeSub('stockConversions', (d) => setList(setStockConversions, sortByCreatedDesc(filterBranch(d as StockConversion[]))), 300, true, undefined, true);
      safeSub('stocktakes', (d) => setList(setStocktakes, sortByCreatedDesc(filterBranch(d as StocktakeSession[]))), 200, true, undefined, true);
      safeSub('customerCreditPayments', (d) => setList(setCustomerCreditPayments, sortByCreatedDesc(d as CustomerCreditPayment[])), 300, true);
      safeSub('quotations', (d) => setList(setQuotations, sortByCreatedDesc(filterBranch(d as Quotation[]))), 300, true, undefined, true);
      safeSub('giftCards', (d) => setList(setGiftCards, sortByCreatedDesc(d as GiftCard[])), 300, true);
      safeSub('promoCodes', (d) => setList(setPromoCodes, sortByCreatedDesc(d as PromoCode[])), 200, true);
    };

    const win = typeof window !== 'undefined'
      ? (window as Window & {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
          cancelIdleCallback?: (id: number) => void;
        })
      : null;
    let idleId: number | null = null;
    let idleId2: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackTimer2: ReturnType<typeof setTimeout> | null = null;
    if (win && typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(attachBaseSecondary, { timeout: 600 });
      idleId2 = win.requestIdleCallback(attachDeferredOperational, { timeout: 1800 });
    } else {
      fallbackTimer = setTimeout(attachBaseSecondary, 280);
      fallbackTimer2 = setTimeout(attachDeferredOperational, 1100);
    }

    return () => {
      disposed = true;
      clearTimeout(loadingFailsafeTimer);
      if (idleId !== null && win?.cancelIdleCallback) win.cancelIdleCallback(idleId);
      if (idleId2 !== null && win?.cancelIdleCallback) win.cancelIdleCallback(idleId2);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (fallbackTimer2) clearTimeout(fallbackTimer2);
      for (const u of subs.values()) u();
      subs.clear();
      subLimitsRef.current.clear();
      receivedColsRef.current.clear();
      secondaryReadyRef.current = false;
    };
  }, [scopeKey, activeOrgId, branchIdsKey, isSuperAdmin]);

  // Incrementally sync core permission-gated & route-activated back-office listeners
  // WITHOUT tearing down existing listeners when navigating or toggling permissions.
  useEffect(() => {
    if (!scopeKey || activeScopeKeyRef.current !== scopeKey) return;

    const subs = subsRef.current;
    const orgId = activeOrgId;
    const allowedBranchList = branchIdsKey ? branchIdsKey.split('|').filter(Boolean) : [];
    const allowedBranches = new Set(allowedBranchList);
    const filterBranch = <T extends { branchId: string }>(rows: T[]) =>
      isSuperAdmin ? rows : rows.filter((r) => allowedBranches.has(r.branchId));

    const getBranchConstraint = () => {
      if (isSuperAdmin) return null;
      if (allowedBranchList.length === 1) return where('branchId', '==', allowedBranchList[0]);
      if (allowedBranchList.length >= 2 && allowedBranchList.length <= 30) {
        return where('branchId', 'in', allowedBranchList);
      }
      return null;
    };

    let disposed = false;

    const syncListener = <T,>(
      enabled: boolean,
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      transform: (docs: unknown[]) => T[],
      maxDocs = 300,
      useTransition = true,
      orderByField?: string,
      options?: { branchScoped?: boolean; preserveCacheOnPause?: boolean }
    ) => {
      if (!enabled) {
        const existing = subs.get(colName);
        if (existing) {
          existing();
          subs.delete(colName);
          subLimitsRef.current.delete(colName);
          receivedColsRef.current.delete(colName);
        }
        if (!options?.preserveCacheOnPause) {
          setList(setter, []);
        }
        return;
      }
      if (options?.branchScoped && !isSuperAdmin && allowedBranchList.length === 0) {
        setList(setter, []);
        return;
      }
      if (disposed) return;
      if (subs.has(colName)) {
        const currentLimit = subLimitsRef.current.get(colName) ?? 0;
        if (maxDocs <= currentLimit) return;
        const prevUnsub = subs.get(colName);
        if (prevUnsub) prevUnsub();
        subs.delete(colName);
        subLimitsRef.current.delete(colName);
        receivedColsRef.current.delete(colName);
      }

      const branchConstraint = options?.branchScoped ? getBranchConstraint() : null;
      const orderFallbackKey = branchConstraint ? `${colName}__branch` : colName;

      const attach = (useOrder: boolean) => {
        if (disposed) return;
        const baseConstraints = branchConstraint
          ? [where('organizationId', '==', orgId), branchConstraint]
          : [where('organizationId', '==', orgId)];
        const constraints =
          useOrder && orderByField
            ? [...baseConstraints, orderBy(orderByField, 'desc'), limit(maxDocs)]
            : [...baseConstraints, limit(maxDocs)];
        const q = query(collection(db, colName), ...constraints);
        subLimitsRef.current.set(colName, maxDocs);
        subs.set(
          colName,
          onSnapshot(
            q,
            (snap) => {
              const hasReceived = receivedColsRef.current.has(colName);
              if (hasReceived && snap.docChanges().length === 0) {
                return;
              }
              receivedColsRef.current.add(colName);
              const docs = snap.empty ? [] : snap.docs.map((d) => d.data());
              const next = transform(docs);
              if (useTransition) {
                startTransition(() => {
                  setList(setter, next);
                });
              } else {
                setList(setter, next);
              }
            },
            (err) => {
              if (useOrder && orderByField && isMissingIndexError(err)) {
                saveUnorderedFallbackCol(orderFallbackKey);
                receivedColsRef.current.delete(colName);
                const prevUnsub = subs.get(colName);
                if (prevUnsub) {
                  prevUnsub();
                  subs.delete(colName);
                  subLimitsRef.current.delete(colName);
                }
                attach(false);
                return;
              }
              console.warn(`Listener warning on ${colName}:`, err.message);
            }
          )
        );
      };

      attach(Boolean(orderByField && !unorderedFallbackCols.has(orderFallbackKey)));
    };

    const runSync = () => {
      if (disposed) return;
      // Core permission-gated operational data (used in Header search / Dashboard / POS / Refunds)
      syncListener(canViewUsers, 'users', setUsers, (d) => d as UserProfile[], 300);
      syncListener(canViewSuppliers, 'suppliers', setSuppliers, (d) => d as Supplier[], 200);
      syncListener(canViewPurchases, 'purchases', setPurchases, (d) => sortByCreatedDesc(filterBranch(d as Purchase[])), 300, true, 'createdAt', { branchScoped: true });
      syncListener(canViewExpenses, 'expenses', setExpenses, (d) => sortByCreatedDesc(filterBranch(d as Expense[])), 300, true, 'createdAt', { branchScoped: true });
      syncListener(restaurantModuleEnabled, 'printers', setPrinters, (d) => filterBranch(d as PrinterStation[]), 100, false, undefined, { branchScoped: true });
      syncListener(restaurantModuleEnabled, 'orderTickets', setOrderTickets, (d) => sortByCreatedDesc(filterBranch(d as OrderTicket[])), 200, false, undefined, { branchScoped: true });
      syncListener(restaurantModuleEnabled, 'printJobs', setPrintJobs, (d) => sortByCreatedDesc(filterBranch(d as PrintJob[])), 200, true, undefined, { branchScoped: true });

      // Route-scoped Back-Office listeners: attach while on matching route, detach on leave (preserve cached state)
      syncListener(canViewUsers && activeGroups.has('users_admin'), 'invitations', setInvitations, (d) => sortByCreatedDesc(d as Invitation[]), 200, true, undefined, { preserveCacheOnPause: canViewUsers });
      syncListener(canViewAudit && activeGroups.has('audit'), 'auditLogs', setAuditLogs, (d) => sortByCreatedDesc(d as AuditLog[]), auditMaxDocs, true, 'createdAt', { preserveCacheOnPause: canViewAudit });
      syncListener(canViewAccounting && activeGroups.has('accounting'), 'accountingAccounts', setAccountingAccounts, (d) => d as AccountingAccount[], 200, true, undefined, { preserveCacheOnPause: canViewAccounting });
      syncListener(canViewAccounting && activeGroups.has('accounting'), 'journalEntries', setJournalEntries, (d) => sortByCreatedDesc(d as JournalEntry[]), 400, true, 'createdAt', { preserveCacheOnPause: canViewAccounting });
      syncListener(canViewAccounting && activeGroups.has('accounting'), 'bankReconciliations', setBankReconciliations, (d) => sortByCreatedDesc(d as BankReconciliation[]), 200, true, undefined, { preserveCacheOnPause: canViewAccounting });
      syncListener(canViewHr && activeGroups.has('hr'), 'employees', setEmployees, (d) => d as Employee[], 300, true, undefined, { preserveCacheOnPause: canViewHr });
      syncListener(canViewHr && activeGroups.has('hr'), 'leaveRequests', setLeaveRequests, (d) => sortByCreatedDesc(d as LeaveRequest[]), 300, true, undefined, { preserveCacheOnPause: canViewHr });
      syncListener((canViewHr || canViewReports) && activeGroups.has('payroll'), 'payrollRuns', setPayrollRuns, (d) => sortByCreatedDesc(d as PayrollRun[]), 200, true, undefined, { preserveCacheOnPause: canViewHr || canViewReports });
      syncListener(canViewAssets && activeGroups.has('assets'), 'fixedAssets', setFixedAssets, (d) => filterBranch(d as FixedAsset[]), 300, true, undefined, { branchScoped: true, preserveCacheOnPause: canViewAssets });
      syncListener(canViewStorefront && activeGroups.has('storefront'), 'storefrontConfigs', setStorefrontConfigs, (d) => d as StorefrontConfig[], 10, true, undefined, { preserveCacheOnPause: canViewStorefront });
      syncListener(canViewStorefront && activeGroups.has('storefront'), 'storefrontOrders', setStorefrontOrders, (d) => sortByCreatedDesc(d as StorefrontOrder[]), 400, true, 'createdAt', { preserveCacheOnPause: canViewStorefront });
      syncListener(canViewCrm && activeGroups.has('crm'), 'crmLeads', setCrmLeads, (d) => sortByCreatedDesc(filterBranch(d as CrmLead[])), 300, true, undefined, { branchScoped: true, preserveCacheOnPause: canViewCrm });
      syncListener(canViewCrm && activeGroups.has('crm'), 'crmQuotes', setCrmQuotes, (d) => sortByCreatedDesc(filterBranch(d as CrmQuote[])), 300, true, undefined, { preserveCacheOnPause: canViewCrm });
      syncListener((canViewManufacturing || canViewReports) && activeGroups.has('manufacturing'), 'productionRuns', setProductionRuns, (d) => sortByCreatedDesc(filterBranch(d as ProductionRun[])), 300, true, 'createdAt', { branchScoped: true, preserveCacheOnPause: canViewManufacturing || canViewReports });
      syncListener(canViewReports && activeGroups.has('custom_reports'), 'customReports', setCustomReports, (d) => sortByCreatedDesc(d as CustomReportTemplate[]), 100, true, undefined, { preserveCacheOnPause: canViewReports });
      syncListener(canViewIntegrations && activeGroups.has('integrations'), 'webhookEndpoints', setWebhookEndpoints, (d) => d as WebhookEndpoint[], 100, true, undefined, { preserveCacheOnPause: canViewIntegrations });
      syncListener(canViewIntegrations && activeGroups.has('integrations'), 'webhookDeliveries', setWebhookDeliveries, (d) => sortByCreatedDesc(d as WebhookDelivery[]), 300, true, 'createdAt', { preserveCacheOnPause: canViewIntegrations });
    };

    const timer = secondaryReadyRef.current ? null : setTimeout(runSync, 220);
    if (secondaryReadyRef.current) {
      runSync();
    }

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [
    scopeKey,
    activeOrgId,
    branchIdsKey,
    isSuperAdmin,
    canViewUsers,
    canViewAudit,
    canViewSuppliers,
    canViewPurchases,
    canViewExpenses,
    canViewAccounting,
    canViewHr,
    canViewAssets,
    canViewStorefront,
    canViewCrm,
    canViewManufacturing,
    canViewReports,
    canViewIntegrations,
    restaurantModuleEnabled,
    activeGroups,
    auditMaxDocs,
  ]);

  const migratedOrgsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (
      !authReady ||
      activeAccountStatus !== 'active' ||
      !isSuperAdmin ||
      !organization ||
      !activeOrgId ||
      branches.length === 0 ||
      loadingData ||
      !inventoryLocationsLoaded
    ) {
      return;
    }
    if (migratedOrgsRef.current.has(activeOrgId)) return;

    const branchesWithLocations = new Set(inventoryLocations.map((l) => l.branchId));
    const missingBranchLocation = branches.some((b) => !branchesWithLocations.has(b.branchId));
    if (!missingBranchLocation) {
      migratedOrgsRef.current.add(activeOrgId);
      return;
    }

    const timer = setTimeout(() => {
      if (migratedOrgsRef.current.has(activeOrgId)) return;
      migratedOrgsRef.current.add(activeOrgId);
      void migrateOrganizationToMultiLocation({
        organizationId: activeOrgId,
        branches,
      }).catch((err) => {
        migratedOrgsRef.current.delete(activeOrgId);
        console.warn('Multi-location migration deferred:', err);
      });
    }, 3000);
    return () => clearTimeout(timer);
  }, [
    authReady,
    activeAccountStatus,
    isSuperAdmin,
    organization,
    activeOrgId,
    branches,
    inventoryLocations,
    inventoryLocationsLoaded,
    loadingData,
  ]);

  const sales = useMemo<Sale[]>(() => {
    if (rawSales.length === 0 || payments.length === 0) return rawSales;
    const bySaleId = new Map<string, PaymentRecord[]>();
    for (const p of payments) {
      if (!p.saleId || p.amountMinor <= 0) continue;
      const list = bySaleId.get(p.saleId);
      if (list) list.push(p);
      else bySaleId.set(p.saleId, [p]);
    }
    let anyChanged = false;
    const enriched = rawSales.map((s) => {
      if (Array.isArray(s.paymentBreakdown) && s.paymentBreakdown.length > 0) return s;
      const rows = bySaleId.get(s.saleId);
      if (!rows || rows.length === 0) return s;
      const needsEnrich =
        s.paymentMethod === 'split' ||
        rows.length > 1 ||
        (s.giftCardUsedMinor || 0) > 0 ||
        (s.creditBalanceMinor || 0) > 0;
      if (!needsEnrich) return s;
      const breakdown: NonNullable<Sale['paymentBreakdown']> = rows.map((r) => ({
        method: r.method,
        amountMinor: r.amountMinor,
        ...(r.reference ? { reference: r.reference } : {}),
      }));
      if ((s.giftCardUsedMinor || 0) > 0) {
        breakdown.push({
          method: 'gift_card',
          amountMinor: s.giftCardUsedMinor || 0,
          ...(s.giftCardCode ? { reference: s.giftCardCode } : {}),
        });
      }
      if ((s.creditBalanceMinor || 0) > 0) {
        breakdown.push({
          method: 'credit',
          amountMinor: s.creditBalanceMinor || 0,
        });
      }
      anyChanged = true;
      return { ...s, paymentBreakdown: breakdown };
    });
    return anyChanged ? enriched : rawSales;
  }, [rawSales, payments]);

  const coreValue = useMemo<CoreDataContextValue>(
    () => ({
      roles,
      users,
      categories,
      unitsOfMeasure,
      products,
      branchInventory,
      inventoryLocations,
      locationInventory,
      stockMovements,
      stockConsumptions,
      stockConversions,
      stockBatches,
      stocktakes,
      sales,
      payments,
      customers,
      customerCreditPayments,
      suppliers,
      purchases,
      stockTransfers,
      refunds,
      cashSessions,
      expenses,
      notifications,
      dailySummaries,
      quotations,
      giftCards,
      promoCodes,
      manufacturingBoms,
      printers,
      orderTickets,
      printJobs,
      loadingData,
    }),
    [
      roles,
      users,
      categories,
      unitsOfMeasure,
      products,
      branchInventory,
      inventoryLocations,
      locationInventory,
      stockMovements,
      stockConsumptions,
      stockConversions,
      stockBatches,
      stocktakes,
      sales,
      payments,
      customers,
      customerCreditPayments,
      suppliers,
      purchases,
      stockTransfers,
      refunds,
      cashSessions,
      expenses,
      notifications,
      dailySummaries,
      quotations,
      giftCards,
      promoCodes,
      manufacturingBoms,
      printers,
      orderTickets,
      printJobs,
      loadingData,
    ]
  );

  const backOfficeValue = useMemo<BackOfficeDataContextValue>(
    () => ({
      invitations,
      auditLogs,
      accountingAccounts,
      journalEntries,
      bankReconciliations,
      employees,
      leaveRequests,
      payrollRuns,
      fixedAssets,
      storefrontConfigs,
      storefrontOrders,
      crmLeads,
      crmQuotes,
      productionRuns,
      customReports,
      webhookEndpoints,
      webhookDeliveries,
    }),
    [
      invitations,
      auditLogs,
      accountingAccounts,
      journalEntries,
      bankReconciliations,
      employees,
      leaveRequests,
      payrollRuns,
      fixedAssets,
      storefrontConfigs,
      storefrontOrders,
      crmLeads,
      crmQuotes,
      productionRuns,
      customReports,
      webhookEndpoints,
      webhookDeliveries,
    ]
  );

  return (
    <CoreDataContext.Provider value={coreValue}>
      <BackOfficeDataContext.Provider value={backOfficeValue}>
        {children}
      </BackOfficeDataContext.Provider>
    </CoreDataContext.Provider>
  );
}

/** Hot operational POS / Catalog / Inventory / Sales data — immune to back-office updates. */
export function useCoreData(): CoreDataContextValue {
  const ctx = useContext(CoreDataContext);
  if (!ctx) throw new Error('useCoreData must be used within DataProvider');
  return ctx;
}

/** Route-activated back-office collections (Accounting, HR, CRM, Audit, Storefront, etc.). */
export function useBackOfficeData(): BackOfficeDataContextValue {
  const ctx = useContext(BackOfficeDataContext);
  if (!ctx) throw new Error('useBackOfficeData must be used within DataProvider');
  return ctx;
}

/** Backwards-compatible combined hook merging core + back-office contexts. */
export function useData(): DataContextValue {
  const core = useCoreData();
  const backOffice = useBackOfficeData();
  return useMemo(() => ({ ...core, ...backOffice }), [core, backOffice]);
}
