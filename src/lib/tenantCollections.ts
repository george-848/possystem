import type { DomainMappingSummary } from './customDomains';
import type { Organization, Tenant } from '../types/pos';

export const PARENT_SUBCOLLECTIONS: Record<string, string> = {
  sales: 'items',
  purchases: 'items',
  stockTransfers: 'items',
  refunds: 'items',
  cashSessions: 'transactions',
};

export const TENANT_OPERATIONAL_ORG_COLLECTIONS = [
  'sales',
  'payments',
  'refunds',
  'purchases',
  'suppliers',
  'customers',
  'customerCreditPayments',
  'cashSessions',
  'expenses',
  'stockMovements',
  'stockBatches',
  'stockTransfers',
  'stocktakes',
  'branchDailySummaries',
  'notifications',
  'auditLogs',
  'idempotencyKeys',
  'accountingAccounts',
  'journalEntries',
  'bankReconciliations',
  'employees',
  'leaveRequests',
  'payrollRuns',
  'fixedAssets',
  'storefrontOrders',
  'crmLeads',
  'crmQuotes',
  'productionRuns',
  'customReports',
  'webhookDeliveries',
] as const;

export const TENANT_CATALOG_ORG_COLLECTIONS = [
  'categories',
  'products',
  'branchInventory',
  'inventoryLocations',
  'locationInventory',
  'manufacturingBoms',
  'storefrontConfigs',
  'publicStorefrontSettings',
  'webhookEndpoints',
  'apiKeys',
  'tenantExtensionDocs',
] as const;

export const TENANT_IDENTITY_ORG_COLLECTIONS = [
  'branches',
  'terminals',
  'roles',
  'permissions',
  'systemSettings',
  'invitations',
] as const;

export const TENANT_SAAS_TENANTID_COLLECTIONS = [
  'tenantMemberships',
  'subscriptions',
  'subscriptionPayments',
  'featureOverrides',
  'supportTickets',
] as const;

export type TenantCleanScope = 'operational' | 'all_data';

export type DatabaseCleanMode =
  | 'orphans_and_stale'
  | 'operational_all_tenants'
  | 'full_wipe';

export interface TenantInspectionResult {
  tenant: Tenant | null;
  organization: Organization | null;
  domainMapping?: DomainMappingSummary | null;
  counts: {
    operational: number;
    catalog: number;
    identity: number;
    saas: number;
    users: number;
    total: number;
    breakdown: Record<string, number>;
  };
}

export interface DatabaseStatsResult {
  tenants: number;
  organizations: number;
  users: number;
  products: number;
  sales: number;
  auditLogs: number;
  platformAuditLogs: number;
  orphanedDocs: number;
  totalEstimatedDocs: number;
}

export interface CleanOperationResult {
  deletedDocs: number;
  reassignedUsers?: number;
  deletedUsers?: number;
  preservedTenantId?: string;
  collectionsAffected: number;
}
