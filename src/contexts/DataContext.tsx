import React, { createContext, startTransition, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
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

interface DataContextValue {
  roles: Role[];
  users: UserProfile[];
  invitations: Invitation[];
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
  customers: Customer[];
  customerCreditPayments: CustomerCreditPayment[];
  suppliers: Supplier[];
  purchases: Purchase[];
  stockTransfers: StockTransfer[];
  refunds: Refund[];
  cashSessions: CashSession[];
  expenses: Expense[];
  auditLogs: AuditLog[];
  notifications: AppNotification[];
  dailySummaries: BranchDailySummary[];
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
  quotations: Quotation[];
  giftCards: GiftCard[];
  promoCodes: PromoCode[];
  manufacturingBoms: ManufacturingBom[];
  productionRuns: ProductionRun[];
  customReports: CustomReportTemplate[];
  webhookEndpoints: WebhookEndpoint[];
  webhookDeliveries: WebhookDelivery[];
  printers: PrinterStation[];
  orderTickets: OrderTicket[];
  printJobs: PrintJob[];
  loadingData: boolean;
}

const DataContext = createContext<DataContextValue | undefined>(undefined);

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

  const [roles, setRoles] = useState<Role[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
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
  const [sales, setSales] = useState<Sale[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerCreditPayments, setCustomerCreditPayments] = useState<CustomerCreditPayment[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [stockTransfers, setStockTransfers] = useState<StockTransfer[]>([]);
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [cashSessions, setCashSessions] = useState<CashSession[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [dailySummaries, setDailySummaries] = useState<BranchDailySummary[]>([]);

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
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [giftCards, setGiftCards] = useState<GiftCard[]>([]);
  const [promoCodes, setPromoCodes] = useState<PromoCode[]>([]);
  const [manufacturingBoms, setManufacturingBoms] = useState<ManufacturingBom[]>([]);
  const [productionRuns, setProductionRuns] = useState<ProductionRun[]>([]);
  const [customReports, setCustomReports] = useState<CustomReportTemplate[]>([]);
  const [webhookEndpoints, setWebhookEndpoints] = useState<WebhookEndpoint[]>([]);
  const [webhookDeliveries, setWebhookDeliveries] = useState<WebhookDelivery[]>([]);
  const [printers, setPrinters] = useState<PrinterStation[]>([]);
  const [orderTickets, setOrderTickets] = useState<OrderTicket[]>([]);
  const [printJobs, setPrintJobs] = useState<PrintJob[]>([]);

  const [loadingData, setLoadingData] = useState(false);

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

  const subsRef = useRef<Map<string, () => void>>(new Map());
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
      setLoadingData(false);
      return;
    }

    for (const u of subs.values()) u();
    subs.clear();
    activeScopeKeyRef.current = scopeKey;
    secondaryReadyRef.current = false;

    setLoadingData(true);
    const orgId = activeOrgId;
    const allowedBranches = new Set(branchIdsKey ? branchIdsKey.split('|') : []);
    const filterBranch = <T extends { branchId: string }>(rows: T[]) =>
      isSuperAdmin ? rows : rows.filter((r) => allowedBranches.has(r.branchId));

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
      useTransition = false
    ) => {
      if (disposed || subs.has(colName)) return;
      const q = query(
        collection(db, colName),
        where('organizationId', '==', orgId),
        limit(maxDocs)
      );
      subs.set(
        colName,
        onSnapshot(
          q,
          (snap) => {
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
            console.warn(`Listener warning on ${colName}:`, err.message);
            finishLoading();
          }
        )
      );
    };

    // Tier 1: Critical-path POS, Dashboard, & Header Search data attached immediately
    safeSub('roles', (d) => setList(setRoles, d as Role[]), 100);
    safeSub('categories', (d) => setList(setCategories, d as Category[]), 200);
    safeSub('unitsOfMeasure', (d) => setList(setUnitsOfMeasure, d as UnitOfMeasure[]), 200);
    safeSub('products', (d) => setList(setProducts, d as Product[]), 500);
    safeSub('branchInventory', (d) => setList(setBranchInventory, filterBranch(d as BranchInventory[])), 800);
    safeSub('inventoryLocations', (d) => setList(setInventoryLocations, filterBranch(d as InventoryLocation[])), 200);
    safeSub('locationInventory', (d) => setList(setLocationInventory, filterBranch(d as LocationInventory[])), 1000);
    safeSub('sales', (d) => setList(setSales, sortByCreatedDesc(filterBranch(d as Sale[]))), 500);
    safeSub('customers', (d) => setList(setCustomers, d as Customer[]), 400);
    safeSub(
      'cashSessions',
      (d) => {
        const list = filterBranch(d as CashSession[]);
        const keyed = list.map((item) => ({ item, ms: getTimestampMs(item.openedAt) }));
        keyed.sort((a, b) => b.ms - a.ms);
        setList(setCashSessions, keyed.map((k) => k.item));
      },
      300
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
      200
    );

    // Tier 2 base collections deferred past first paint so POS/Dashboard render immediately
    const attachBaseSecondary = () => {
      if (disposed) return;
      secondaryReadyRef.current = true;
      safeSub('stockMovements', (d) => setList(setStockMovements, sortByCreatedDesc(filterBranch(d as StockMovement[]))), 400, true);
      safeSub('stockConsumptions', (d) => setList(setStockConsumptions, sortByCreatedDesc(filterBranch(d as StockConsumption[]))), 300, true);
      safeSub('stockConversions', (d) => setList(setStockConversions, sortByCreatedDesc(filterBranch(d as StockConversion[]))), 300, true);
      safeSub('manufacturingBoms', (d) => setList(setManufacturingBoms, d as ManufacturingBom[]), 200, true);
      safeSub('stockBatches', (d) => setList(setStockBatches, sortByCreatedDesc(filterBranch(d as StockBatch[]))), 400, true);
      safeSub('stocktakes', (d) => setList(setStocktakes, sortByCreatedDesc(filterBranch(d as StocktakeSession[]))), 200, true);
      safeSub('customerCreditPayments', (d) => setList(setCustomerCreditPayments, sortByCreatedDesc(d as CustomerCreditPayment[])), 300, true);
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
        true
      );
      safeSub('refunds', (d) => setList(setRefunds, sortByCreatedDesc(filterBranch(d as Refund[]))), 300, true);
      safeSub('branchDailySummaries', (d) => setList(setDailySummaries, filterBranch(d as BranchDailySummary[])), 400, true);
      safeSub('quotations', (d) => setList(setQuotations, sortByCreatedDesc(filterBranch(d as Quotation[]))), 300, true);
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
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    if (win && typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(attachBaseSecondary, { timeout: 600 });
    } else {
      fallbackTimer = setTimeout(attachBaseSecondary, 200);
    }

    return () => {
      disposed = true;
      clearTimeout(loadingFailsafeTimer);
      if (idleId !== null && win?.cancelIdleCallback) win.cancelIdleCallback(idleId);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      for (const u of subs.values()) u();
      subs.clear();
      secondaryReadyRef.current = false;
    };
  }, [scopeKey, activeOrgId, branchIdsKey, isSuperAdmin]);

  // Incrementally sync permission- and module-gated listeners WITHOUT tearing down existing ones
  useEffect(() => {
    if (!scopeKey || activeScopeKeyRef.current !== scopeKey) return;

    const subs = subsRef.current;
    const orgId = activeOrgId;
    const allowedBranches = new Set(branchIdsKey ? branchIdsKey.split('|') : []);
    const filterBranch = <T extends { branchId: string }>(rows: T[]) =>
      isSuperAdmin ? rows : rows.filter((r) => allowedBranches.has(r.branchId));

    let disposed = false;

    const syncListener = <T,>(
      enabled: boolean,
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      transform: (docs: unknown[]) => T[],
      maxDocs = 300,
      useTransition = true
    ) => {
      if (!enabled) {
        const existing = subs.get(colName);
        if (existing) {
          existing();
          subs.delete(colName);
        }
        setList(setter, []);
        return;
      }
      if (disposed || subs.has(colName)) return;
      const q = query(
        collection(db, colName),
        where('organizationId', '==', orgId),
        limit(maxDocs)
      );
      subs.set(
        colName,
        onSnapshot(
          q,
          (snap) => {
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
            console.warn(`Listener warning on ${colName}:`, err.message);
          }
        )
      );
    };

    const runSync = () => {
      if (disposed) return;
      syncListener(canViewUsers, 'users', setUsers, (d) => d as UserProfile[], 300);
      syncListener(canViewUsers, 'invitations', setInvitations, (d) => sortByCreatedDesc(d as Invitation[]), 200);
      syncListener(canViewSuppliers, 'suppliers', setSuppliers, (d) => d as Supplier[], 200);
      syncListener(canViewPurchases, 'purchases', setPurchases, (d) => sortByCreatedDesc(filterBranch(d as Purchase[])), 300);
      syncListener(canViewExpenses, 'expenses', setExpenses, (d) => sortByCreatedDesc(filterBranch(d as Expense[])), 300);
      syncListener(canViewAudit, 'auditLogs', setAuditLogs, (d) => sortByCreatedDesc(d as AuditLog[]), 400);
      syncListener(canViewAccounting, 'accountingAccounts', setAccountingAccounts, (d) => d as AccountingAccount[], 200);
      syncListener(canViewAccounting, 'journalEntries', setJournalEntries, (d) => sortByCreatedDesc(d as JournalEntry[]), 400);
      syncListener(canViewAccounting, 'bankReconciliations', setBankReconciliations, (d) => sortByCreatedDesc(d as BankReconciliation[]), 200);
      syncListener(canViewHr, 'employees', setEmployees, (d) => d as Employee[], 300);
      syncListener(canViewHr, 'leaveRequests', setLeaveRequests, (d) => sortByCreatedDesc(d as LeaveRequest[]), 300);
      syncListener(canViewHr, 'payrollRuns', setPayrollRuns, (d) => sortByCreatedDesc(d as PayrollRun[]), 200);
      syncListener(canViewAssets, 'fixedAssets', setFixedAssets, (d) => filterBranch(d as FixedAsset[]), 300);
      syncListener(canViewStorefront, 'storefrontConfigs', setStorefrontConfigs, (d) => d as StorefrontConfig[], 10);
      syncListener(canViewStorefront, 'storefrontOrders', setStorefrontOrders, (d) => sortByCreatedDesc(d as StorefrontOrder[]), 400);
      syncListener(canViewCrm, 'crmLeads', setCrmLeads, (d) => sortByCreatedDesc(filterBranch(d as CrmLead[])), 300);
      syncListener(canViewCrm, 'crmQuotes', setCrmQuotes, (d) => sortByCreatedDesc(filterBranch(d as CrmQuote[])), 300);
      syncListener(canViewManufacturing, 'productionRuns', setProductionRuns, (d) => sortByCreatedDesc(filterBranch(d as ProductionRun[])), 300);
      syncListener(canViewReports, 'customReports', setCustomReports, (d) => sortByCreatedDesc(d as CustomReportTemplate[]), 100);
      syncListener(canViewIntegrations, 'webhookEndpoints', setWebhookEndpoints, (d) => d as WebhookEndpoint[], 100);
      syncListener(canViewIntegrations, 'webhookDeliveries', setWebhookDeliveries, (d) => sortByCreatedDesc(d as WebhookDelivery[]), 300);
      syncListener(restaurantModuleEnabled, 'printers', setPrinters, (d) => filterBranch(d as PrinterStation[]), 100, false);
      syncListener(restaurantModuleEnabled, 'orderTickets', setOrderTickets, (d) => sortByCreatedDesc(filterBranch(d as OrderTicket[])), 200, false);
      syncListener(restaurantModuleEnabled, 'printJobs', setPrintJobs, (d) => sortByCreatedDesc(filterBranch(d as PrintJob[])), 200, true);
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
      loadingData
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

    migratedOrgsRef.current.add(activeOrgId);
    void migrateOrganizationToMultiLocation({
      organizationId: activeOrgId,
      branches,
    }).catch((err) => {
      migratedOrgsRef.current.delete(activeOrgId);
      console.warn('Multi-location migration deferred:', err);
    });
  }, [
    authReady,
    activeAccountStatus,
    isSuperAdmin,
    organization,
    activeOrgId,
    branches,
    inventoryLocations,
    products,
    loadingData,
  ]);

  const contextValue = useMemo<DataContextValue>(
    () => ({
      roles,
      users,
      invitations,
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
      customers,
      customerCreditPayments,
      suppliers,
      purchases,
      stockTransfers,
      refunds,
      cashSessions,
      expenses,
      auditLogs,
      notifications,
      dailySummaries,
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
      quotations,
      giftCards,
      promoCodes,
      manufacturingBoms,
      productionRuns,
      customReports,
      webhookEndpoints,
      webhookDeliveries,
      printers,
      orderTickets,
      printJobs,
      loadingData,
    }),
    [
      roles,
      users,
      invitations,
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
      customers,
      customerCreditPayments,
      suppliers,
      purchases,
      stockTransfers,
      refunds,
      cashSessions,
      expenses,
      auditLogs,
      notifications,
      dailySummaries,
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
      quotations,
      giftCards,
      promoCodes,
      manufacturingBoms,
      productionRuns,
      customReports,
      webhookEndpoints,
      webhookDeliveries,
      printers,
      orderTickets,
      printJobs,
      loadingData,
    ]
  );

  return (
    <DataContext.Provider value={contextValue}>
      {children}
    </DataContext.Provider>
  );
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used within DataProvider');
  return ctx;
}
