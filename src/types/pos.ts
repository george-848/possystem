export type AccountStatus = 'active' | 'suspended' | 'invited';
export type RecordStatus = 'active' | 'suspended';
export type ProductStatus = 'active' | 'archived';
export type TaxCategory = 'standard' | 'exempt' | 'zero';
export type PaymentMethod =
  | 'cash'
  | 'mobile_money'
  | 'card'
  | 'bank_transfer'
  | 'split'
  | 'credit'
  | 'store_credit';
export type SinglePaymentMethod = 'cash' | 'mobile_money' | 'card' | 'bank_transfer';
export type TenderMethod = SinglePaymentMethod | 'store_credit';
export type SalePaymentBreakdownMethod = PaymentMethod | 'gift_card';
export interface SalePaymentBreakdownEntry {
  method: SalePaymentBreakdownMethod;
  amountMinor: number;
  reference?: string;
}
export interface PaymentRecord {
  paymentId: string;
  organizationId: string;
  branchId: string;
  saleId: string;
  method: TenderMethod;
  amountMinor: number;
  reference?: string;
  status: 'settled' | 'manual_unintegrated' | 'refunded';
  createdAt?: unknown;
}
export type RefundMethod = SinglePaymentMethod | 'store_credit';
export type PriceTier = 'retail' | 'wholesale';
export type SaleStatus = 'completed' | 'cancelled' | 'refunded' | 'partially_refunded';
export type PurchaseStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'partially_received'
  | 'received'
  | 'rejected';
export type TransferStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'dispatched'
  | 'in_transit'
  | 'partially_received'
  | 'received'
  | 'completed'
  | 'rejected'
  | 'cancelled';
export type TransferType = 'inter_branch' | 'intra_branch';
export type TransferDiscrepancyStatus = 'none' | 'open' | 'resolved';
export type PresetLocationType =
  | 'main_warehouse'
  | 'secondary_warehouse'
  | 'retail_store'
  | 'sales_floor'
  | 'stockroom'
  | 'cold_room'
  | 'storage_room'
  | 'distribution_centre'
  | 'other';
export type LocationStatus = 'active' | 'inactive';
export type LocationPermissionAction = 'view' | 'adjust' | 'transfer' | 'receive' | 'approve' | 'sell';
export type RefundStatus = 'pending' | 'approved' | 'processed' | 'rejected';
export type CashSessionStatus = 'open' | 'closed' | 'approved';
export type ExpenseApprovalStatus = 'pending' | 'approved' | 'rejected';
export type ExpensePaymentSource =
  | 'cash_drawer'
  | 'petty_cash'
  | 'bank_transfer'
  | 'mobile_money'
  | 'card';
export type StockMovementType =
  | 'sale'
  | 'sale_return'
  | 'purchase_receipt'
  | 'purchase_return'
  | 'adjustment_add'
  | 'adjustment_reduce'
  | 'stock_count'
  | 'damaged'
  | 'expired'
  | 'transfer_out'
  | 'transfer_in'
  | 'transfer_in_transit'
  | 'transfer_discrepancy_writeoff'
  | 'transfer_return'
  | 'refund_restock'
  | 'refund_damaged'
  | 'opening_stock'
  | 'internal_issuance'
  | 'internal_consumption'
  | 'bom_consumption'
  | 'bundle_consumption'
  | 'conversion_out'
  | 'conversion_in'
  | 'production_consumption'
  | 'production_output'
  | 'wastage';

export type ItemClassification =
  | 'sellable'
  | 'raw_material'
  | 'consumable'
  | 'packaging'
  | 'component'
  | 'service';

export interface ProductCapabilityFlags {
  canSell: boolean;
  trackInventory: boolean;
  canPurchase: boolean;
  isBomComponent: boolean;
  isInternalUse: boolean;
  allowBranchTransfer: boolean;
  trackExpiryBatch: boolean;
  allowDecimalQty: boolean;
}

export type UomCategory = 'count' | 'weight' | 'volume' | 'length' | 'packaging';

export interface UnitOfMeasure {
  uomId: string;
  organizationId: string;
  code: string;
  name: string;
  category: UomCategory;
  allowDecimal: boolean;
  isSystem?: boolean;
  status: 'active' | 'inactive';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductUnitConfig {
  unitCode: string;
  unitName: string;
  conversionFactor: number; // Number of base units in 1 of this unit
  sellingPriceMinor: number;
  wholesalePriceMinor?: number;
  minSellQty?: number;
  barcode?: string;
  allowSelling: boolean;
  allowPurchasing: boolean;
  isDefaultSelling: boolean;
  isDefaultPurchase: boolean;
  isActive: boolean;
}

export type BundleDeductionMode = 'components_on_sale' | 'assembled_stock';

export interface BundleComponent {
  productId: string;
  productName: string;
  sku?: string;
  unitCode: string;
  conversionFactor: number;
  quantity: number;
  unitCostMinor: number;
}

export interface Organization {
  organizationId: string;
  businessName: string;
  registrationNumber?: string;
  logoUrl?: string;
  email?: string;
  phone?: string;
  address?: string;
  country?: string;
  currency: string;
  currencySymbol: string;
  timezone: string;
  defaultTaxRateBps: number;
  taxLabel?: string;
  defaultTaxCategory?: TaxCategory;
  allowNegativeInventory: boolean;
  customLocationTypes?: string[];
  requireTransferApproval?: boolean;
  status: RecordStatus;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Branch {
  branchId: string;
  organizationId: string;
  branchCode: string;
  branchName: string;
  address?: string;
  city?: string;
  region?: string;
  country?: string;
  contactNumber?: string;
  email?: string;
  managerName?: string;
  operatingHours?: string;
  storageLocations?: string[];
  status: RecordStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  fullName: string;
  email: string;
  phone?: string;
  organizationId: string;
  branchIds: string[];
  defaultBranchId: string;
  assignedLocationIds?: string[];
  defaultLocationId?: string;
  roleId: string;
  grantedPermissions: string[];
  deniedPermissions: string[];
  accountStatus: AccountStatus;
  createdByAdmin?: boolean;
  invitationId?: string;
  lastLogin?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Role {
  roleId: string;
  organizationId: string;
  name: string;
  description?: string;
  scope: 'organization' | 'branch';
  permissions: string[];
  isSystem: boolean;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PermissionDefinition {
  permissionId: string;
  organizationId: string;
  module: string;
  action: string;
  label: string;
  description?: string;
}

export interface Invitation {
  invitationId: string;
  organizationId: string;
  email: string;
  fullName: string;
  phone?: string;
  roleId: string;
  branchIds: string[];
  defaultBranchId: string;
  status: 'pending' | 'accepted' | 'revoked';
  invitedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Category {
  categoryId: string;
  organizationId: string;
  name: string;
  description?: string;
  parentCategoryId?: string;
  status: ProductStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  productId: string;
  organizationId: string;
  categoryId?: string;
  name: string;
  sku: string;
  barcode?: string;
  description?: string;
  brand?: string;
  itemType?: ItemClassification;
  canSell?: boolean;
  trackInventory?: boolean;
  canPurchase?: boolean;
  isBomComponent?: boolean;
  isInternalUse?: boolean;
  allowBranchTransfer?: boolean;
  trackExpiryBatch?: boolean;
  allowDecimalQty?: boolean;
  baseUnit?: string;
  unit?: string;
  packUnit?: string;
  unitsPerPack?: number;
  units?: ProductUnitConfig[];
  branchSellingPrices?: Record<string, number>;
  isBundle?: boolean;
  bundleItems?: BundleComponent[];
  bundleDeductionMode?: BundleDeductionMode;
  bundleDiscountPct?: number;
  imageUrl?: string;
  costPriceMinor: number;
  sellingPriceMinor: number;
  wholesalePriceMinor?: number;
  taxCategory: TaxCategory;
  taxCategoryOverride?: boolean;
  minimumStock: number;
  availableBranchIds?: string[];
  prepLocationId?: string;
  status: ProductStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BranchInventory {
  inventoryId: string;
  organizationId: string;
  branchId: string;
  productId: string;
  quantityAvailable: number;
  reorderLevel: number;
  costPriceMinor: number;
  sellingPriceMinor: number;
  storageLocation?: string;
  updatedAt?: unknown;
}

export interface InventoryLocation {
  locationId: string;
  organizationId: string;
  branchId: string;
  name: string;
  code: string;
  locationType: PresetLocationType;
  customTypeName?: string;
  isDefault: boolean;
  isSellableLocation?: boolean;
  allowNegativeStock?: boolean;
  description?: string;
  address?: string;
  managerUserId?: string;
  managerName?: string;
  assignedUserIds?: string[];
  locationPermissions?: Record<string, string[]>;
  stationType?: StationType;
  isKdsEnabled?: boolean;
  defaultPrinterId?: string;
  status: LocationStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LocationInventory {
  locationInventoryId: string; // `${locationId}_${productId}`
  organizationId: string;
  branchId: string;
  locationId: string;
  productId: string;
  sku?: string;
  quantityOnHand: number;
  reservedQuantity: number;
  availableQuantity: number;
  damagedQuantity: number;
  inTransitQuantity: number;
  expiredQuantity: number;
  reorderLevel: number;
  costPriceMinor: number;
  sellingPriceMinor: number;
  binLabel?: string;
  status?: 'active' | 'archived';
  updatedAt?: unknown;
}

export interface StockMovement {
  movementId: string;
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  sourceLocationId?: string;
  destinationLocationId?: string;
  productId: string;
  movementType: StockMovementType;
  quantity: number;
  previousQuantity: number;
  newQuantity: number;
  enteredQuantity?: number;
  enteredUnit?: string;
  baseUnit?: string;
  conversionFactor?: number;
  unitCostMinor?: number;
  referenceType?: string;
  referenceId?: string;
  referenceNumber?: string;
  reason?: string;
  status?: 'posted' | 'reversed';
  reversalOfMovementId?: string;
  performedBy: string;
  createdAt?: unknown;
}

export interface Sale {
  saleId: string;
  transactionNumber: string;
  idempotencyKey: string;
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  terminalId?: string;
  cashierId: string;
  cashierName?: string;
  cashSessionId?: string;
  customerId?: string;
  customerName?: string;
  itemCount: number;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  cogsMinor: number;
  amountTenderedMinor?: number;
  changeMinor?: number;
  priceTier?: PriceTier;
  loyaltyPointsEarned?: number;
  loyaltyPointsUsed?: number;
  loyaltyDiscountMinor?: number;
  storeCreditUsedMinor?: number;
  creditBalanceMinor?: number;
  promoCode?: string;
  promoDiscountMinor?: number;
  giftCardCode?: string;
  giftCardUsedMinor?: number;
  quotationId?: string;
  overrideApprovedBy?: string;
  paymentMethod: PaymentMethod;
  paymentBreakdown?: SalePaymentBreakdownEntry[];
  paymentStatus: 'paid' | 'partial' | 'credit' | 'refunded';
  saleStatus: SaleStatus;
  orderType?: RestaurantOrderType;
  tableNumber?: string;
  orderNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SaleItemBatchAllocation {
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
}

export interface SaleItem {
  itemId: string;
  saleId: string;
  organizationId: string;
  branchId: string;
  locationId?: string;
  productId: string;
  productName: string;
  sku?: string;
  unitCode?: string;
  unitName?: string;
  conversionFactor?: number;
  baseQuantity?: number;
  quantity: number;
  returnedQuantity: number;
  unitPriceMinor: number;
  costPriceMinor: number;
  discountMinor: number;
  taxMinor: number;
  lineTotalMinor: number;
  batchAllocations?: SaleItemBatchAllocation[];
  itemNote?: string;
  prepLocationId?: string;
}

export interface Payment {
  paymentId: string;
  organizationId: string;
  branchId: string;
  saleId: string;
  method: TenderMethod;
  amountMinor: number;
  reference?: string;
  status: 'settled' | 'manual_unintegrated' | 'refunded';
  createdAt?: unknown;
}

export interface Customer {
  customerId: string;
  organizationId: string;
  branchId: string;
  fullName: string;
  phone?: string;
  email?: string;
  address?: string;
  priceTier?: PriceTier;
  loyaltyPoints?: number;
  storeCreditMinor?: number;
  creditLimitMinor?: number;
  creditBalanceMinor?: number;
  totalPurchasesMinor: number;
  transactionCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Supplier {
  supplierId: string;
  organizationId: string;
  name: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  taxId?: string;
  status: 'active' | 'inactive';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Purchase {
  purchaseId: string;
  purchaseNumber: string;
  organizationId: string;
  branchId: string;
  destinationLocationId?: string;
  destinationLocationName?: string;
  supplierId: string;
  supplierName?: string;
  invoiceNumber?: string;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  landedCostMinor?: number;
  supplierPaymentTermsDays?: number;
  dueDate?: string; // YYYY-MM-DD
  status: PurchaseStatus;
  createdBy: string;
  approvedBy?: string;
  receivedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurchaseItem {
  itemId: string;
  purchaseId: string;
  organizationId: string;
  branchId: string;
  productId: string;
  productName: string;
  unitCode?: string;
  unitName?: string;
  conversionFactor?: number;
  baseQuantity?: number;
  quantity: number;
  receivedQuantity?: number;
  unitCostMinor: number;
  discountMinor: number;
  taxMinor: number;
  lineTotalMinor: number;
}

export interface StockTransfer {
  transferId: string;
  transferNumber: string;
  organizationId: string;
  transferType?: TransferType;
  sourceBranchId: string;
  destinationBranchId: string;
  sourceLocationId?: string;
  destinationLocationId?: string;
  sourceLocationCode?: string;
  destinationLocationCode?: string;
  sourceLocation?: string;
  destinationLocation?: string;
  currentTransitLocation?: string;
  dispatchCarrier?: string;
  transferDate?: string;
  expectedArrivalDate?: string;
  estimatedArrival?: string;
  status: TransferStatus;
  notes?: string;
  rejectionReason?: string;
  discrepancyStatus?: TransferDiscrepancyStatus;
  discrepancyNotes?: string;
  discrepancyResolutionAction?: 'write_off' | 'return_to_source' | 'accept_variance';
  discrepancyResolvedBy?: string;
  discrepancyResolvedAt?: string;
  idempotencyKey?: string;
  dispatchedAt?: string;
  receivedAt?: string;
  completedBy?: string;
  completedAt?: string;
  requestedBy: string;
  approvedBy?: string;
  dispatchedBy?: string;
  receivedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TransferItem {
  itemId: string;
  transferId: string;
  organizationId: string;
  productId: string;
  productName: string;
  unitCode?: string;
  unitName?: string;
  conversionFactor?: number;
  sourceLocationId?: string;
  destinationLocationId?: string;
  sourceLocation?: string;
  destinationLocation?: string;
  requestedQuantity: number;
  receivedQuantity: number;
  damagedQuantity: number;
  missingQuantity?: number;
  inTransitQuantity?: number;
  baseRequestedQty?: number;
  baseReceivedQty?: number;
}

export interface Refund {
  refundId: string;
  refundNumber: string;
  organizationId: string;
  branchId: string;
  restockLocationId?: string;
  restockLocationName?: string;
  saleId: string;
  transactionNumber?: string;
  reason: string;
  refundTotalMinor: number;
  refundMethod: RefundMethod;
  status: RefundStatus;
  requestedBy: string;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RefundItem {
  itemId: string;
  refundId: string;
  organizationId: string;
  branchId: string;
  saleItemId: string;
  productId: string;
  productName: string;
  quantity: number;
  condition: 'restock' | 'damaged';
  refundAmountMinor: number;
}

export interface CashDenominationEntry {
  label: string;
  unitValueMinor: number;
  count: number;
  totalMinor: number;
}

export interface CashSession {
  sessionId: string;
  organizationId: string;
  branchId: string;
  cashierId: string;
  cashierName?: string;
  openingBalanceMinor: number;
  cashSalesMinor: number;
  cashRefundsMinor: number;
  cashDepositsMinor: number;
  cashWithdrawalsMinor: number;
  expectedClosingBalanceMinor: number;
  actualClosingBalanceMinor?: number;
  differenceMinor?: number;
  blindClose?: boolean;
  closingDenominations?: CashDenominationEntry[];
  status: CashSessionStatus;
  approvedBy?: string;
  reopenedBy?: string;
  reopenedAt?: unknown;
  reopenCount?: number;
  reopenReason?: string;
  offlinePendingCount?: number;
  openedAt?: unknown;
  closedAt?: unknown;
  updatedAt?: unknown;
}

export interface CashSessionTransaction {
  transactionId: string;
  sessionId: string;
  organizationId: string;
  branchId: string;
  type: 'sale' | 'refund' | 'deposit' | 'withdrawal';
  amountMinor: number;
  notes?: string;
  referenceId?: string;
  performedBy: string;
  createdAt?: unknown;
}

export interface Expense {
  expenseId: string;
  organizationId: string;
  branchId: string;
  category: string;
  description: string;
  amountMinor: number;
  expenseDate: string;
  attachmentNote?: string;
  paymentSource?: ExpensePaymentSource;
  cashSessionId?: string;
  cashDeducted?: boolean;
  submittedBy: string;
  approvalStatus: ExpenseApprovalStatus;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  logId: string;
  userId: string;
  userEmail?: string;
  organizationId: string;
  branchId?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  requestId?: string;
  details?: string;
  createdAt?: unknown;
}

export interface BranchDailySummary {
  summaryId: string;
  organizationId: string;
  branchId: string;
  dateKey: string;
  salesCount: number;
  revenueMinor: number;
  cogsMinor: number;
  discountsMinor: number;
  refundsMinor: number;
  expensesMinor: number;
  updatedAt?: unknown;
}

export type ReceiptFieldKey =
  | 'logo'
  | 'branchInfo'
  | 'receiptHeader'
  | 'date'
  | 'cashier'
  | 'customer'
  | 'itemSku'
  | 'itemBreakdown'
  | 'discount'
  | 'tax'
  | 'paymentMethod'
  | 'returnPolicy'
  | 'receiptFooter';

export type TaxDisplayMode = 'amount' | 'percentage';

export interface SystemSettings {
  settingId: string;
  organizationId: string;
  receiptHeader: string;
  receiptFooter: string;
  returnPolicy?: string;
  receiptVisibleFields?: ReceiptFieldKey[];
  supportedPaymentMethods: SinglePaymentMethod[];
  maxCashierDiscountPct: number;
  expenseApprovalLimitMinor: number;
  refundWindowDays: number;
  lowStockNotificationsEnabled: boolean;
  taxIncludedInPrice?: boolean;
  taxDisplayMode?: TaxDisplayMode;
  whatsappDefaultCountryCode?: string;
  whatsappBusinessPhone?: string;
  whatsappSendMode?: 'wa_me' | 'cloud_api';
  whatsappPhoneNumberId?: string;
  whatsappReceiptFooter?: string;
  whatsappReceiptTemplate?: string;
  whatsappQuoteTemplate?: string;
  whatsappOrderTemplate?: string;
  whatsappDebtReminderTemplate?: string;
  supervisorOverridePinHash?: string;
  loyaltyEarnRateBps?: number;
  loyaltyPointValueMinor?: number;
  autoPostAccounting?: boolean;
  blindCloseEnabled?: boolean;
  restaurantModuleEnabled?: boolean;
  restaurantKdsEnabled?: boolean;
  restaurantPrinterRoutingEnabled?: boolean;
  restaurantOrderDetailsEnabled?: boolean;
  restaurantKdsWarningMinutes?: number;
  updatedAt?: unknown;
}

export type RestaurantOrderType = 'dine_in' | 'takeaway' | 'delivery';
export type StationType = 'cashier' | 'kitchen' | 'bar' | 'prep';
export type PrinterConnectionType = 'network_bridge' | 'usb' | 'serial' | 'browser';
export type OrderTicketStatus = 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled';
export type OrderTicketType = 'order' | 'void';
export type PrintJobType = 'station_ticket' | 'customer_receipt' | 'void_ticket' | 'test_print';
export type PrintJobStatus = 'queued' | 'printing' | 'printed' | 'failed';

export interface PrinterStation {
  printerId: string;
  organizationId: string;
  branchId: string;
  name: string;
  stationType: StationType;
  width: '58mm' | '80mm';
  connectionType: PrinterConnectionType;
  host?: string;
  port?: number;
  assignedLocationIds: string[];
  printFullReceipt?: boolean;
  copies?: number;
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderTicketItem {
  productId: string;
  productName: string;
  quantity: number;
  unitCode?: string;
  itemNote?: string;
  locationId?: string;
}

export interface OrderTicket {
  ticketId: string;
  ticketNumber: string;
  organizationId: string;
  branchId: string;
  locationId: string;
  locationName: string;
  stationType: StationType;
  saleId: string;
  transactionNumber: string;
  ticketType: OrderTicketType;
  orderType?: RestaurantOrderType;
  tableNumber?: string;
  orderNote?: string;
  cashierName?: string;
  customerName?: string;
  items: OrderTicketItem[];
  status: OrderTicketStatus;
  createdBy: string;
  updatedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PrintJob {
  jobId: string;
  organizationId: string;
  branchId: string;
  printerId: string;
  printerName: string;
  ticketId?: string;
  saleId: string;
  transactionNumber: string;
  jobType: PrintJobType;
  width: '58mm' | '80mm';
  connectionType: PrinterConnectionType;
  targetHost?: string;
  targetPort?: number;
  title: string;
  lines: string[];
  copies?: number;
  status: PrintJobStatus;
  attempts: number;
  lastError?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AppNotification {
  notificationId: string;
  organizationId: string;
  branchId?: string;
  type:
    | 'low_stock'
    | 'pending_approval'
    | 'stock_transfer'
    | 'purchase_completed'
    | 'refund_request'
    | 'cash_discrepancy'
    | 'invitation'
    | 'system_alert';
  title: string;
  message: string;
  readBy: string[];
  createdAt?: unknown;
}

// ============================================================================
// Multi-Tenant SaaS, Subscription Plans, Entitlements & Billing Types
// ============================================================================

export type PlanId = 'starter' | 'professional' | 'business' | 'enterprise' | 'tailored';

export type BillingCycle = 'monthly' | 'annual';

export type SubscriptionStatus =
  | 'trial'
  | 'active'
  | 'grace_period'
  | 'past_due'
  | 'expired'
  | 'suspended'
  | 'cancelled';

export type FeatureKey =
  | 'basic_pos'
  | 'basic_reports'
  | 'multi_branch'
  | 'stock_transfers'
  | 'advanced_inventory'
  | 'purchasing'
  | 'loyalty_credit'
  | 'advanced_analytics'
  | 'advanced_permissions'
  | 'audit_logs'
  | 'multi_business'
  | 'warehouse_management'
  | 'wholesale_pricing'
  | 'custom_branding'
  | 'custom_reports'
  | 'accounting_hr_assets'
  | 'online_storefront'
  | 'custom_integrations'
  | 'priority_support'
  | 'crm_manufacturing'
  | 'bom_manufacturing'
  | 'advanced_security';

export type QuotaResourceKey = 'branches' | 'terminals' | 'staff' | 'products';

export interface PlanLimits {
  maxBranches: number | null; // null => custom/unlimited
  maxTerminals: number | null;
  maxStaff: number | null;
  maxProducts: number | null; // null => unlimited under fair use
  fairUseProductCap?: number;
}

export interface SubscriptionPlan {
  planId: PlanId | string;
  name: string;
  tagline: string;
  description: string;
  currency: string;
  monthlyPriceMinor: number;
  annualPriceMinor: number;
  trialDays: number;
  gracePeriodDays: number;
  limits: PlanLimits;
  features: Record<FeatureKey, boolean>;
  isCustomPricing?: boolean;
  sortOrder: number;
  status: 'active' | 'archived';
  updatedAt?: unknown;
}

export interface Tenant {
  tenantId: string;
  organizationId: string; // Equals tenantId for backward compatibility with POS collections
  businessName: string;
  ownerUid: string;
  ownerEmail: string;
  contactPhone?: string;
  country?: string;
  currency: string;
  currencySymbol: string;
  status: RecordStatus;
  currentPlanId: string;
  subscriptionId: string;
  deploymentMode?: 'shared' | 'dedicated';
  customDomain?: string;
  branding?: {
    primaryColor?: string;
    logoUrl?: string;
    receiptTagline?: string;
  };
  suspensionReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenantMembership {
  membershipId: string; // `${tenantId}_${uid}`
  tenantId: string;
  uid: string;
  email: string;
  fullName: string;
  roleId: string;
  branchIds: string[];
  defaultBranchId: string;
  isOwner: boolean;
  status: AccountStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PosTerminal {
  terminalId: string;
  organizationId: string;
  branchId: string;
  defaultLocationId?: string;
  defaultLocationName?: string;
  terminalCode: string;
  name: string;
  deviceLabel?: string;
  status: RecordStatus;
  lastActiveAt?: unknown;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenantSubscription {
  subscriptionId: string;
  tenantId: string;
  planId: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  trialEndsAt?: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  gracePeriodEndsAt?: string;
  cancelAtPeriodEnd?: boolean;
  pendingPlanId?: string;
  pendingBillingCycle?: BillingCycle;
  paymentProvider: 'paystack' | 'manual' | 'trial';
  paystackCustomerCode?: string;
  paystackSubscriptionCode?: string;
  lastPaymentReference?: string;
  lastPaymentStatus?: 'succeeded' | 'failed' | 'pending';
  lastRenewalReminderAt?: string;
  customLimits?: Partial<PlanLimits>;
  assignedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SubscriptionPayment {
  paymentId: string;
  tenantId: string;
  subscriptionId: string;
  planId: string;
  billingCycle: BillingCycle;
  amountMinor: number;
  currency: string;
  provider: 'paystack' | 'manual';
  channel: 'card' | 'mobile_money' | 'bank_transfer' | 'manual';
  mobileMoneyNetwork?: 'mtn' | 'telecel' | 'airteltigo' | 'unknown';
  reference: string;
  paystackTransactionId?: string;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded';
  failureReason?: string;
  initiatedBy?: string;
  verifiedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UsageTracking {
  tenantId: string;
  branchCount: number;
  terminalCount: number;
  staffCount: number;
  productCount: number;
  updatedAt?: unknown;
}

export interface FeatureOverride {
  overrideId: string;
  tenantId: string;
  featureKey?: FeatureKey;
  enabled?: boolean;
  limitOverrides?: Partial<PlanLimits>;
  reason: string;
  expiresAt: string; // ISO timestamp
  status: 'active' | 'revoked';
  grantedBy: string;
  grantedByEmail?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformAdmin {
  uid: string;
  email: string;
  fullName: string;
  role: 'platform_owner' | 'platform_support' | 'billing_admin';
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformAuditLog {
  logId: string;
  actorUid: string;
  actorEmail?: string;
  targetTenantId?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details: string;
  createdAt?: unknown;
}

export interface SupportTicket {
  ticketId: string;
  tenantId: string;
  tenantName: string;
  subject: string;
  category: 'billing' | 'technical' | 'entitlements' | 'onboarding' | 'other';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  message: string;
  adminNotes?: string;
  createdBy: string;
  createdByEmail?: string;
  assignedTo?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// ============================================================================
// SkymaxPOS Feature Expansion: Batches, Accounting, HR/Payroll, Assets,
// Storefront, CRM, Manufacturing, Custom Reports, and Outbound Webhooks
// ============================================================================

export type BatchStatus = 'active' | 'depleted' | 'written_off';

export interface StockBatch {
  batchId: string;
  organizationId: string;
  branchId: string;
  productId: string;
  productName: string;
  sku?: string;
  batchNumber: string;
  manufactureDate?: string;
  expiryDate: string; // YYYY-MM-DD
  quantityInitial: number;
  quantityRemaining: number;
  costPriceMinor: number;
  supplierName?: string;
  notes?: string;
  status: BatchStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export interface AccountingAccount {
  accountId: string;
  organizationId: string;
  code: string;
  name: string;
  type: AccountType;
  subType?: string;
  description?: string;
  isSystem?: boolean;
  isActive: boolean;
  openingBalanceMinor: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface JournalEntryLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  debitMinor: number;
  creditMinor: number;
  memo?: string;
}

export type JournalSourceModule =
  | 'manual'
  | 'pos_sale'
  | 'expense'
  | 'payroll'
  | 'purchase'
  | 'asset_depreciation'
  | 'bank_reconciliation';

export interface JournalEntry {
  entryId: string;
  organizationId: string;
  branchId?: string;
  entryNumber: string;
  entryDate: string; // YYYY-MM-DD
  description: string;
  sourceModule: JournalSourceModule;
  referenceId?: string;
  lines: JournalEntryLine[];
  totalDebitMinor: number;
  totalCreditMinor: number;
  status: 'posted' | 'void';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BankReconciliation {
  reconciliationId: string;
  organizationId: string;
  accountId: string;
  accountName: string;
  statementDate: string; // YYYY-MM-DD
  statementEndingBalanceMinor: number;
  bookBalanceMinor: number;
  differenceMinor: number;
  notes?: string;
  status: 'reconciled' | 'variance';
  reconciledBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type EmployeeStatus = 'active' | 'on_leave' | 'terminated';

export interface Employee {
  employeeId: string;
  organizationId: string;
  branchId: string;
  staffCode: string;
  fullName: string;
  email?: string;
  phone?: string;
  department: string;
  jobTitle: string;
  employmentType: 'full_time' | 'part_time' | 'contract';
  hireDate: string; // YYYY-MM-DD
  basicSalaryMinor: number;
  allowancesMinor: number;
  ssnitNumber?: string;
  tinNumber?: string;
  bankName?: string;
  bankAccountNumber?: string;
  momoNumber?: string;
  status: EmployeeStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type LeaveType = 'annual' | 'sick' | 'maternity' | 'paternity' | 'unpaid';
export type LeaveStatus = 'pending' | 'approved' | 'rejected';

export interface LeaveRequest {
  leaveId: string;
  organizationId: string;
  branchId: string;
  employeeId: string;
  employeeName: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  daysCount: number;
  reason?: string;
  status: LeaveStatus;
  approvedBy?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PayrollRunLine {
  employeeId: string;
  employeeName: string;
  staffCode: string;
  department: string;
  basicSalaryMinor: number;
  allowancesMinor: number;
  grossPayMinor: number;
  ssnitEmployeeMinor: number; // 5.5%
  ssnitEmployerMinor: number; // 13%
  taxableIncomeMinor: number;
  payeTaxMinor: number;
  otherDeductionsMinor: number;
  netPayMinor: number;
}

export type PayrollRunStatus = 'draft' | 'approved' | 'paid';

export interface PayrollRun {
  payrollRunId: string;
  organizationId: string;
  branchId?: string;
  periodLabel: string; // e.g., 2026-11
  payDate: string; // YYYY-MM-DD
  employeeCount: number;
  totalGrossMinor: number;
  totalSsnitEmployeeMinor: number;
  totalSsnitEmployerMinor: number;
  totalPayeMinor: number;
  totalNetPayMinor: number;
  lines: PayrollRunLine[];
  status: PayrollRunStatus;
  createdBy: string;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type DepreciationMethod = 'straight_line' | 'declining_balance';
export type FixedAssetStatus = 'active' | 'fully_depreciated' | 'disposed';

export interface FixedAsset {
  assetId: string;
  organizationId: string;
  branchId: string;
  assetCode: string;
  name: string;
  category: string;
  purchaseDate: string; // YYYY-MM-DD
  costMinor: number;
  salvageValueMinor: number;
  usefulLifeMonths: number;
  depreciationMethod: DepreciationMethod;
  accumulatedDepreciationMinor: number;
  lastDepreciationMonth?: string; // YYYY-MM
  serialNumber?: string;
  assignedTo?: string;
  status: FixedAssetStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StorefrontCatalogItem {
  productId: string;
  name: string;
  sku?: string;
  categoryName?: string;
  sellingPriceMinor: number;
  availableQty: number;
  trackInventory?: boolean;
}

export interface StorefrontConfig {
  configId: string;
  organizationId: string;
  isPublished: boolean;
  storeName: string;
  tagline?: string;
  primaryColor: string;
  whatsappOrderPhone: string;
  deliveryFeeMinor: number;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  defaultBranchId: string;
  featuredCategoryIds?: string[];
  publishedCatalog?: StorefrontCatalogItem[];
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StorefrontOrderItem {
  productId: string;
  productName: string;
  sku?: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export type StorefrontOrderStatus =
  | 'pending'
  | 'confirmed'
  | 'dispatched'
  | 'completed'
  | 'cancelled';

export interface StorefrontOrder {
  orderId: string;
  orderNumber: string;
  organizationId: string;
  branchId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  fulfillmentType: 'pickup' | 'delivery';
  deliveryAddress?: string;
  notes?: string;
  items: StorefrontOrderItem[];
  subtotalMinor: number;
  deliveryFeeMinor: number;
  totalMinor: number;
  status: StorefrontOrderStatus;
  handledBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CrmLeadStage =
  | 'new'
  | 'contacted'
  | 'qualified'
  | 'proposal'
  | 'won'
  | 'lost';

export interface CrmLead {
  leadId: string;
  organizationId: string;
  branchId: string;
  fullName: string;
  companyName?: string;
  phone?: string;
  email?: string;
  source: 'walk_in' | 'whatsapp' | 'storefront' | 'referral' | 'other';
  stage: CrmLeadStage;
  estimatedValueMinor: number;
  notes?: string;
  assignedToName?: string;
  convertedCustomerId?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CrmQuoteItem {
  productId?: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export type CrmQuoteStatus = 'draft' | 'sent' | 'accepted' | 'declined' | 'expired';

export interface CrmQuote {
  quoteId: string;
  quoteNumber: string;
  organizationId: string;
  branchId: string;
  leadId?: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  validUntil: string; // YYYY-MM-DD
  items: CrmQuoteItem[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  notes?: string;
  status: CrmQuoteStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BomComponent {
  productId: string;
  productName: string;
  sku?: string;
  unitCode?: string;
  conversionFactor?: number;
  quantityPerUnit: number;
  unitCostMinor: number;
  isOptional?: boolean;
}

export type BomWorkflowType = 'sale_deduction' | 'production_bom';

export interface ManufacturingBom {
  bomId: string;
  organizationId: string;
  outputProductId: string;
  outputProductName: string;
  outputSku?: string;
  outputUnitCode?: string;
  workflowType?: BomWorkflowType;
  version?: number;
  effectiveDate?: string;
  isDefault?: boolean;
  batchYieldQuantity: number;
  overheadCostMinor: number;
  components: BomComponent[];
  estimatedUnitCostMinor: number;
  notes?: string;
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ProductionRunStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'planned'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export interface ProductionRun {
  runId: string;
  runNumber: string;
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  bomId: string;
  outputProductId: string;
  outputProductName: string;
  plannedQuantity?: number;
  quantityProduced: number;
  wastageQuantity?: number;
  unitCode?: string;
  materialCostMinor: number;
  overheadCostMinor: number;
  totalCostMinor: number;
  batchNumber?: string;
  expiryDate?: string;
  notes?: string;
  approvedBy?: string;
  status: ProductionRunStatus;
  performedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type StockConsumptionOperationType =
  | 'opening_stock'
  | 'internal_issuance'
  | 'internal_consumption'
  | 'damaged'
  | 'expired'
  | 'stock_return';

export type StockConsumptionStatus = 'pending_approval' | 'approved' | 'rejected' | 'completed';

export interface StockConsumption {
  consumptionId: string;
  referenceNumber: string;
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  operationType: StockConsumptionOperationType;
  productId: string;
  productName: string;
  sku?: string;
  unitCode: string;
  conversionFactor: number;
  enteredQuantity: number;
  baseQuantity: number;
  department?: string;
  destination?: string;
  reason: string;
  status: StockConsumptionStatus;
  issuedBy: string;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type StockConversionType = 'carton_break' | 'repack' | 'transformation';
export type StockConversionStatus = 'draft' | 'pending_approval' | 'completed' | 'cancelled';

export interface StockConversionLineItem {
  productId: string;
  productName: string;
  sku?: string;
  unitCode: string;
  conversionFactor: number;
  enteredQuantity: number;
  baseQuantity: number;
  unitCostMinor: number;
}

export interface StockConversion {
  conversionId: string;
  referenceNumber: string;
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  conversionType: StockConversionType;
  status: StockConversionStatus;
  sourceItems: StockConversionLineItem[];
  targetItems: StockConversionLineItem[];
  packagingItems?: StockConversionLineItem[];
  wastageQuantity?: number;
  conversionCostMinor: number;
  notes?: string;
  performedBy: string;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CustomReportDataset =
  | 'sales'
  | 'inventory'
  | 'expenses'
  | 'customers'
  | 'batches'
  | 'payroll';

export interface CustomReportTemplate {
  reportId: string;
  organizationId: string;
  name: string;
  dataset: CustomReportDataset;
  selectedColumns: string[];
  groupBy?: string;
  sortBy?: string;
  sortDirection: 'asc' | 'desc';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WebhookEventType =
  | 'sale.completed'
  | 'inventory.low_stock'
  | 'inventory.batch_expiring'
  | 'storefront.order_created'
  | 'payroll.approved'
  | 'purchase.received';

export interface WebhookEndpoint {
  endpointId: string;
  organizationId: string;
  name: string;
  targetUrl: string;
  events: WebhookEventType[];
  secretPreview: string;
  isActive: boolean;
  lastStatusCode?: number;
  lastDeliveredAt?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WebhookDelivery {
  deliveryId: string;
  organizationId: string;
  endpointId: string;
  endpointName: string;
  event: WebhookEventType | string;
  status: 'success' | 'failed';
  httpStatus?: number;
  responsePreview?: string;
  payloadSummary: string;
  createdAt?: unknown;
}

export type StocktakeStatus = 'in_progress' | 'pending_approval' | 'approved' | 'rejected';

export interface StocktakeItem {
  productId: string;
  productName: string;
  sku: string;
  barcode?: string;
  expectedQty: number;
  countedQty: number;
  varianceQty: number;
  unitCostMinor: number;
  varianceValueMinor: number;
  lastScannedAt?: string;
}

export interface StocktakeSession {
  stocktakeId: string;
  stocktakeNumber: string;
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  status: StocktakeStatus;
  items: StocktakeItem[];
  totalExpectedQty: number;
  totalCountedQty: number;
  totalVarianceQty: number;
  varianceValueMinor: number;
  notes?: string;
  createdBy: string;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerCreditPayment {
  creditPaymentId: string;
  organizationId: string;
  branchId: string;
  customerId: string;
  customerName: string;
  amountMinor: number;
  paymentMethod: SinglePaymentMethod;
  reference?: string;
  notes?: string;
  cashSessionId?: string;
  collectedBy: string;
  createdAt?: unknown;
}

export type QuotationStatus =
  | 'draft'
  | 'sent'
  | 'accepted'
  | 'converted'
  | 'declined'
  | 'expired';

export interface QuotationItem {
  productId: string;
  productName: string;
  sku?: string;
  unitCode?: string;
  unitName?: string;
  conversionFactor?: number;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  taxCategory: TaxCategory;
  lineTotalMinor: number;
}

export interface Quotation {
  quotationId: string;
  quoteNumber: string;
  organizationId: string;
  branchId: string;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  priceTier?: PriceTier;
  validUntil: string; // YYYY-MM-DD
  items: QuotationItem[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  notes?: string;
  status: QuotationStatus;
  convertedSaleId?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type GiftCardStatus = 'active' | 'depleted' | 'disabled' | 'expired';

export interface GiftCard {
  giftCardId: string;
  organizationId: string;
  branchId?: string;
  code: string;
  initialBalanceMinor: number;
  currentBalanceMinor: number;
  issuedToCustomerId?: string;
  issuedToCustomerName?: string;
  expiryDate?: string; // YYYY-MM-DD
  notes?: string;
  status: GiftCardStatus;
  createdBy: string;
  lastUsedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PromoDiscountType = 'percentage' | 'fixed';

export interface PromoCode {
  promoId: string;
  organizationId: string;
  code: string;
  description?: string;
  discountType: PromoDiscountType;
  discountValue: number; // 1-100 (%) for percentage, minor currency for fixed
  minSpendMinor?: number;
  maxDiscountMinor?: number;
  maxUses?: number;
  usedCount: number;
  startsAt?: string; // YYYY-MM-DD
  endsAt?: string; // YYYY-MM-DD
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}



