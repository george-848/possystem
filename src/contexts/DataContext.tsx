import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { timestampToDate } from '../lib/money';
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
  Invitation,
  JournalEntry,
  LeaveRequest,
  ManufacturingBom,
  PayrollRun,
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
  loadingData: boolean;
}

const DataContext = createContext<DataContextValue | undefined>(undefined);

function sortByCreatedDesc<T extends { createdAt?: unknown }>(rows: T[]): T[] {
  if (rows.length <= 1) return rows;
  return [...rows].sort(
    (a, b) => timestampToDate(b.createdAt).getTime() - timestampToDate(a.createdAt).getTime()
  );
}

export function DataProvider({ children }: { children: React.ReactNode }) {
  const { authReady, userProfile, userRole, isSuperAdmin, hasPermission } = useAuth();

  const [roles, setRoles] = useState<Role[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [unitsOfMeasure, setUnitsOfMeasure] = useState<UnitOfMeasure[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [branchInventory, setBranchInventory] = useState<BranchInventory[]>([]);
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
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    const orgId = activeOrgId;
    const allowedBranches = new Set(branchIdsKey ? branchIdsKey.split('|') : []);
    const filterBranch = <T extends { branchId: string }>(rows: T[]) =>
      isSuperAdmin ? rows : rows.filter((r) => allowedBranches.has(r.branchId));

    const unsubs: Array<() => void> = [];
    const finishLoading = () => {
      setLoadingData((prev) => (prev ? false : prev));
    };
    const safeSub = (
      colName: string,
      onData: (docs: unknown[]) => void,
      maxDocs = 400
    ) => {
      const q = query(
        collection(db, colName),
        where('organizationId', '==', orgId),
        limit(maxDocs)
      );
      unsubs.push(
        onSnapshot(
          q,
          (snap) => {
            onData(snap.docs.map((d) => d.data()));
            finishLoading();
          },
          (err) => {
            console.warn(`Listener warning on ${colName}:`, err.message);
            finishLoading();
          }
        )
      );
    };

    safeSub('roles', (d) => setRoles(d as Role[]), 100);
    safeSub('categories', (d) => setCategories(d as Category[]), 200);
    safeSub('unitsOfMeasure', (d) => setUnitsOfMeasure(d as UnitOfMeasure[]), 200);
    safeSub('products', (d) => setProducts(d as Product[]), 500);
    safeSub('branchInventory', (d) => setBranchInventory(filterBranch(d as BranchInventory[])), 800);
    safeSub('stockMovements', (d) => setStockMovements(sortByCreatedDesc(filterBranch(d as StockMovement[]))), 400);
    safeSub('stockConsumptions', (d) => setStockConsumptions(sortByCreatedDesc(filterBranch(d as StockConsumption[]))), 300);
    safeSub('stockConversions', (d) => setStockConversions(sortByCreatedDesc(filterBranch(d as StockConversion[]))), 300);
    safeSub('manufacturingBoms', (d) => setManufacturingBoms(d as ManufacturingBom[]), 200);
    safeSub('stockBatches', (d) => setStockBatches(sortByCreatedDesc(filterBranch(d as StockBatch[]))), 400);
    safeSub('stocktakes', (d) => setStocktakes(sortByCreatedDesc(filterBranch(d as StocktakeSession[]))), 200);
    safeSub('sales', (d) => setSales(sortByCreatedDesc(filterBranch(d as Sale[]))), 500);
    safeSub('customers', (d) => setCustomers(d as Customer[]), 400);
    safeSub('customerCreditPayments', (d) => setCustomerCreditPayments(sortByCreatedDesc(d as CustomerCreditPayment[])), 300);
    safeSub('stockTransfers', (d) => {
      const list = d as StockTransfer[];
      const scoped = isSuperAdmin
        ? list
        : list.filter(
            (t) =>
              allowedBranches.has(t.sourceBranchId) ||
              allowedBranches.has(t.destinationBranchId)
          );
      setStockTransfers(sortByCreatedDesc(scoped));
    }, 300);
    safeSub('refunds', (d) => setRefunds(sortByCreatedDesc(filterBranch(d as Refund[]))), 300);
    safeSub('cashSessions', (d) => {
      const list = filterBranch(d as CashSession[]);
      list.sort((a, b) => timestampToDate(b.openedAt).getTime() - timestampToDate(a.openedAt).getTime());
      setCashSessions(list);
    }, 300);
    safeSub('notifications', (d) => {
      const list = d as AppNotification[];
      const scoped = isSuperAdmin
        ? list
        : list.filter((n) => !n.branchId || allowedBranches.has(n.branchId));
      setNotifications(sortByCreatedDesc(scoped));
    }, 200);
    safeSub('branchDailySummaries', (d) => setDailySummaries(filterBranch(d as BranchDailySummary[])), 400);
    safeSub('quotations', (d) => setQuotations(sortByCreatedDesc(filterBranch(d as Quotation[]))), 300);
    safeSub('giftCards', (d) => setGiftCards(sortByCreatedDesc(d as GiftCard[])), 300);
    safeSub('promoCodes', (d) => setPromoCodes(sortByCreatedDesc(d as PromoCode[])), 200);

    if (canViewUsers) {
      safeSub('users', (d) => setUsers(d as UserProfile[]), 300);
      safeSub('invitations', (d) => setInvitations(sortByCreatedDesc(d as Invitation[])), 200);
    } else {
      setUsers([]);
      setInvitations([]);
    }

    if (canViewSuppliers) {
      safeSub('suppliers', (d) => setSuppliers(d as Supplier[]), 200);
    } else {
      setSuppliers([]);
    }

    if (canViewPurchases) {
      safeSub('purchases', (d) => setPurchases(sortByCreatedDesc(filterBranch(d as Purchase[]))), 300);
    } else {
      setPurchases([]);
    }

    if (canViewExpenses) {
      safeSub('expenses', (d) => setExpenses(sortByCreatedDesc(filterBranch(d as Expense[]))), 300);
    } else {
      setExpenses([]);
    }

    if (canViewAudit) {
      safeSub('auditLogs', (d) => setAuditLogs(sortByCreatedDesc(d as AuditLog[])), 400);
    } else {
      setAuditLogs([]);
    }

    if (canViewAccounting) {
      safeSub('accountingAccounts', (d) => setAccountingAccounts(d as AccountingAccount[]), 200);
      safeSub('journalEntries', (d) => setJournalEntries(sortByCreatedDesc(d as JournalEntry[])), 400);
      safeSub('bankReconciliations', (d) => setBankReconciliations(sortByCreatedDesc(d as BankReconciliation[])), 200);
    } else {
      setAccountingAccounts([]);
      setJournalEntries([]);
      setBankReconciliations([]);
    }

    if (canViewHr) {
      safeSub('employees', (d) => setEmployees(d as Employee[]), 300);
      safeSub('leaveRequests', (d) => setLeaveRequests(sortByCreatedDesc(d as LeaveRequest[])), 300);
      safeSub('payrollRuns', (d) => setPayrollRuns(sortByCreatedDesc(d as PayrollRun[])), 200);
    } else {
      setEmployees([]);
      setLeaveRequests([]);
      setPayrollRuns([]);
    }

    if (canViewAssets) {
      safeSub('fixedAssets', (d) => setFixedAssets(filterBranch(d as FixedAsset[])), 300);
    } else {
      setFixedAssets([]);
    }

    if (canViewStorefront) {
      safeSub('storefrontConfigs', (d) => setStorefrontConfigs(d as StorefrontConfig[]), 10);
      safeSub('storefrontOrders', (d) => setStorefrontOrders(sortByCreatedDesc(d as StorefrontOrder[])), 400);
    } else {
      setStorefrontConfigs([]);
      setStorefrontOrders([]);
    }

    if (canViewCrm) {
      safeSub('crmLeads', (d) => setCrmLeads(sortByCreatedDesc(filterBranch(d as CrmLead[]))), 300);
      safeSub('crmQuotes', (d) => setCrmQuotes(sortByCreatedDesc(filterBranch(d as CrmQuote[]))), 300);
    } else {
      setCrmLeads([]);
      setCrmQuotes([]);
    }

    if (canViewManufacturing) {
      safeSub('productionRuns', (d) => setProductionRuns(sortByCreatedDesc(filterBranch(d as ProductionRun[]))), 300);
    } else {
      setProductionRuns([]);
    }

    if (canViewReports) {
      safeSub('customReports', (d) => setCustomReports(sortByCreatedDesc(d as CustomReportTemplate[])), 100);
    } else {
      setCustomReports([]);
    }

    if (canViewIntegrations) {
      safeSub('webhookEndpoints', (d) => setWebhookEndpoints(d as WebhookEndpoint[]), 100);
      safeSub('webhookDeliveries', (d) => setWebhookDeliveries(sortByCreatedDesc(d as WebhookDelivery[])), 300);
    } else {
      setWebhookEndpoints([]);
      setWebhookDeliveries([]);
    }

    return () => {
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
