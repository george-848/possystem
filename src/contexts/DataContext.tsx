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

  useEffect(() => {
    if (!authReady || activeAccountStatus !== 'active' || !activeOrgId || !activeRoleId) {
      setRoles([]);
      setUsers([]);
      setInvitations([]);
      setCategories([]);
      setUnitsOfMeasure([]);
      setProducts([]);
      setBranchInventory([]);
      setInventoryLocations([]);
      setLocationInventory([]);
      setStockMovements([]);
      setStockConsumptions([]);
      setStockConversions([]);
      setStockBatches([]);
      setStocktakes([]);
      setSales([]);
      setCustomers([]);
      setCustomerCreditPayments([]);
      setSuppliers([]);
      setPurchases([]);
      setStockTransfers([]);
      setRefunds([]);
      setCashSessions([]);
      setExpenses([]);
      setAuditLogs([]);
      setNotifications([]);
      setDailySummaries([]);
      setAccountingAccounts([]);
      setJournalEntries([]);
      setBankReconciliations([]);
      setEmployees([]);
      setLeaveRequests([]);
      setPayrollRuns([]);
      setFixedAssets([]);
      setStorefrontConfigs([]);
      setStorefrontOrders([]);
      setCrmLeads([]);
      setCrmQuotes([]);
      setQuotations([]);
      setGiftCards([]);
      setPromoCodes([]);
      setManufacturingBoms([]);
      setProductionRuns([]);
      setCustomReports([]);
      setWebhookEndpoints([]);
      setWebhookDeliveries([]);
      setPrinters([]);
      setOrderTickets([]);
      setPrintJobs([]);
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    const orgId = activeOrgId;
    const allowedBranches = new Set(branchIdsKey ? branchIdsKey.split('|') : []);
    const filterBranch = <T extends { branchId: string }>(rows: T[]) =>
      isSuperAdmin ? rows : rows.filter((r) => allowedBranches.has(r.branchId));

    const unsubs: Array<() => void> = [];
    let disposed = false;
    let secondaryTimer: ReturnType<typeof setTimeout> | null = null;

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
      if (disposed) return;
      const q = query(
        collection(db, colName),
        where('organizationId', '==', orgId),
        limit(maxDocs)
      );
      unsubs.push(
        onSnapshot(
          q,
          (snap) => {
            const docs = snap.docs.map((d) => d.data());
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
    safeSub('roles', (d) => setRoles(d as Role[]), 100);
    safeSub('categories', (d) => setCategories(d as Category[]), 200);
    safeSub('unitsOfMeasure', (d) => setUnitsOfMeasure(d as UnitOfMeasure[]), 200);
    safeSub('products', (d) => setProducts(d as Product[]), 500);
    safeSub('branchInventory', (d) => setBranchInventory(filterBranch(d as BranchInventory[])), 800);
    safeSub('inventoryLocations', (d) => setInventoryLocations(filterBranch(d as InventoryLocation[])), 200);
    safeSub('locationInventory', (d) => setLocationInventory(filterBranch(d as LocationInventory[])), 1000);
    safeSub('sales', (d) => setSales(sortByCreatedDesc(filterBranch(d as Sale[]))), 500);
    safeSub('customers', (d) => setCustomers(d as Customer[]), 400);
    safeSub(
      'cashSessions',
      (d) => {
        const list = filterBranch(d as CashSession[]);
        const keyed = list.map((item) => ({ item, ms: getTimestampMs(item.openedAt) }));
        keyed.sort((a, b) => b.ms - a.ms);
        setCashSessions(keyed.map((k) => k.item));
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
        setNotifications(sortByCreatedDesc(scoped));
      },
      200
    );

    // Tier 2: Secondary operational & module collections deferred past first paint and updated in transitions
    const attachSecondaryListeners = () => {
      if (disposed) return;

      safeSub('stockMovements', (d) => setStockMovements(sortByCreatedDesc(filterBranch(d as StockMovement[]))), 400, true);
      safeSub('stockConsumptions', (d) => setStockConsumptions(sortByCreatedDesc(filterBranch(d as StockConsumption[]))), 300, true);
      safeSub('stockConversions', (d) => setStockConversions(sortByCreatedDesc(filterBranch(d as StockConversion[]))), 300, true);
      safeSub('manufacturingBoms', (d) => setManufacturingBoms(d as ManufacturingBom[]), 200, true);
      safeSub('stockBatches', (d) => setStockBatches(sortByCreatedDesc(filterBranch(d as StockBatch[]))), 400, true);
      safeSub('stocktakes', (d) => setStocktakes(sortByCreatedDesc(filterBranch(d as StocktakeSession[]))), 200, true);
      safeSub('customerCreditPayments', (d) => setCustomerCreditPayments(sortByCreatedDesc(d as CustomerCreditPayment[])), 300, true);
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
          setStockTransfers(sortByCreatedDesc(scoped));
        },
        300,
        true
      );
      safeSub('refunds', (d) => setRefunds(sortByCreatedDesc(filterBranch(d as Refund[]))), 300, true);
      safeSub('branchDailySummaries', (d) => setDailySummaries(filterBranch(d as BranchDailySummary[])), 400, true);
      safeSub('quotations', (d) => setQuotations(sortByCreatedDesc(filterBranch(d as Quotation[]))), 300, true);
      safeSub('giftCards', (d) => setGiftCards(sortByCreatedDesc(d as GiftCard[])), 300, true);
      safeSub('promoCodes', (d) => setPromoCodes(sortByCreatedDesc(d as PromoCode[])), 200, true);

      if (canViewUsers) {
        safeSub('users', (d) => setUsers(d as UserProfile[]), 300, true);
        safeSub('invitations', (d) => setInvitations(sortByCreatedDesc(d as Invitation[])), 200, true);
      } else {
        setUsers([]);
        setInvitations([]);
      }

      if (canViewSuppliers) {
        safeSub('suppliers', (d) => setSuppliers(d as Supplier[]), 200, true);
      } else {
        setSuppliers([]);
      }

      if (canViewPurchases) {
        safeSub('purchases', (d) => setPurchases(sortByCreatedDesc(filterBranch(d as Purchase[]))), 300, true);
      } else {
        setPurchases([]);
      }

      if (canViewExpenses) {
        safeSub('expenses', (d) => setExpenses(sortByCreatedDesc(filterBranch(d as Expense[]))), 300, true);
      } else {
        setExpenses([]);
      }

      if (canViewAudit) {
        safeSub('auditLogs', (d) => setAuditLogs(sortByCreatedDesc(d as AuditLog[])), 400, true);
      } else {
        setAuditLogs([]);
      }

      if (canViewAccounting) {
        safeSub('accountingAccounts', (d) => setAccountingAccounts(d as AccountingAccount[]), 200, true);
        safeSub('journalEntries', (d) => setJournalEntries(sortByCreatedDesc(d as JournalEntry[])), 400, true);
        safeSub('bankReconciliations', (d) => setBankReconciliations(sortByCreatedDesc(d as BankReconciliation[])), 200, true);
      } else {
        setAccountingAccounts([]);
        setJournalEntries([]);
        setBankReconciliations([]);
      }

      if (canViewHr) {
        safeSub('employees', (d) => setEmployees(d as Employee[]), 300, true);
        safeSub('leaveRequests', (d) => setLeaveRequests(sortByCreatedDesc(d as LeaveRequest[])), 300, true);
        safeSub('payrollRuns', (d) => setPayrollRuns(sortByCreatedDesc(d as PayrollRun[])), 200, true);
      } else {
        setEmployees([]);
        setLeaveRequests([]);
        setPayrollRuns([]);
      }

      if (canViewAssets) {
        safeSub('fixedAssets', (d) => setFixedAssets(filterBranch(d as FixedAsset[])), 300, true);
      } else {
        setFixedAssets([]);
      }

      if (canViewStorefront) {
        safeSub('storefrontConfigs', (d) => setStorefrontConfigs(d as StorefrontConfig[]), 10, true);
        safeSub('storefrontOrders', (d) => setStorefrontOrders(sortByCreatedDesc(d as StorefrontOrder[])), 400, true);
      } else {
        setStorefrontConfigs([]);
        setStorefrontOrders([]);
      }

      if (canViewCrm) {
        safeSub('crmLeads', (d) => setCrmLeads(sortByCreatedDesc(filterBranch(d as CrmLead[]))), 300, true);
        safeSub('crmQuotes', (d) => setCrmQuotes(sortByCreatedDesc(filterBranch(d as CrmQuote[]))), 300, true);
      } else {
        setCrmLeads([]);
        setCrmQuotes([]);
      }

      if (canViewManufacturing) {
        safeSub('productionRuns', (d) => setProductionRuns(sortByCreatedDesc(filterBranch(d as ProductionRun[]))), 300, true);
      } else {
        setProductionRuns([]);
      }

      if (canViewReports) {
        safeSub('customReports', (d) => setCustomReports(sortByCreatedDesc(d as CustomReportTemplate[])), 100, true);
      } else {
        setCustomReports([]);
      }

      if (canViewIntegrations) {
        safeSub('webhookEndpoints', (d) => setWebhookEndpoints(d as WebhookEndpoint[]), 100, true);
        safeSub('webhookDeliveries', (d) => setWebhookDeliveries(sortByCreatedDesc(d as WebhookDelivery[])), 300, true);
      } else {
        setWebhookEndpoints([]);
        setWebhookDeliveries([]);
      }

      if (restaurantModuleEnabled) {
        safeSub('printers', (d) => setPrinters(filterBranch(d as PrinterStation[])), 100);
        safeSub('orderTickets', (d) => setOrderTickets(sortByCreatedDesc(filterBranch(d as OrderTicket[]))), 200);
        safeSub('printJobs', (d) => setPrintJobs(sortByCreatedDesc(filterBranch(d as PrintJob[]))), 200, true);
      } else {
        setPrinters([]);
        setOrderTickets([]);
        setPrintJobs([]);
      }
    };

    secondaryTimer = setTimeout(attachSecondaryListeners, 65);

    return () => {
      disposed = true;
      clearTimeout(loadingFailsafeTimer);
      if (secondaryTimer) clearTimeout(secondaryTimer);
      for (const u of unsubs) u();
    };
  }, [
    authReady,
    activeOrgId,
    activeAccountStatus,
    activeRoleId,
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
