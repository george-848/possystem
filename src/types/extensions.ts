export interface ProductVariant {
  variantId: string;
  organizationId: string;
  productId: string;
  productName: string;
  sku: string;
  barcode?: string;
  attributes: Record<string, string>; // e.g., { Size: 'M', Color: 'Blue' }
  costPriceMinor: number;
  sellingPriceMinor: number;
  stockQty: number;
  status: 'active' | 'inactive';
  createdAtIso: string;
}

export interface ModifierOption {
  optionId: string;
  name: string;
  priceDeltaMinor: number;
  isDefault?: boolean;
}

export interface ModifierGroup {
  groupId: string;
  organizationId: string;
  name: string;
  selectionMode: 'single' | 'multiple';
  required: boolean;
  minSelections: number;
  maxSelections: number;
  options: ModifierOption[];
  linkedProductIds: string[];
  status: 'active' | 'inactive';
  createdAtIso: string;
}

export type SerialUnitStatus =
  | 'in_stock'
  | 'reserved'
  | 'sold'
  | 'returned'
  | 'warranty_repair'
  | 'scrapped';

export interface SerialUnitRecord {
  serialId: string;
  organizationId: string;
  branchId: string;
  productId: string;
  productName: string;
  sku?: string;
  serialNumber: string; // Serial or IMEI
  imei2?: string;
  status: SerialUnitStatus;
  warrantyMonths: number;
  warrantyExpiresAt?: string; // YYYY-MM-DD
  soldAtIso?: string;
  saleId?: string;
  transactionNumber?: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface WarrantyClaim {
  claimId: string;
  organizationId: string;
  serialId: string;
  serialNumber: string;
  productName: string;
  customerName: string;
  issueDescription: string;
  resolution?: string;
  status: 'open' | 'in_repair' | 'replaced' | 'resolved' | 'rejected';
  createdAtIso: string;
  updatedAtIso: string;
}

export interface CustomerPaymentConfig {
  organizationId: string;
  paystackEnabled: boolean;
  paystackPublicKeyHint?: string;
  momoEnabled: boolean;
  momoMerchantCode?: string;
  momoProviderLabel?: string;
  cardEnabled: boolean;
  autoVerifyStorefront: boolean;
  allowManualFallback: boolean;
  updatedAtIso: string;
}

export interface PaymentVerificationRecord {
  verificationId: string;
  organizationId: string;
  branchId?: string;
  source: 'pos' | 'storefront';
  reference: string;
  provider: 'paystack' | 'momo' | 'card' | 'manual';
  amountMinor: number;
  currency: string;
  customerEmail?: string;
  customerPhone?: string;
  status: 'pending' | 'verified' | 'failed';
  channel?: string;
  note?: string;
  createdAtIso: string;
  verifiedAtIso?: string;
}

export interface DeliveryZone {
  zoneId: string;
  name: string;
  feeMinor: number;
  etaMinutes: string;
  freeAboveMinor?: number;
}

export interface StorefrontEnhancements {
  organizationId: string;
  deliveryZones: DeliveryZone[];
  allowPromoCodes: boolean;
  allowGiftCards: boolean;
  requireOnlinePaymentForDelivery: boolean;
  orderDispatchByOrderId: Record<
    string,
    {
      trackingCode: string;
      riderName?: string;
      riderPhone?: string;
      zoneName?: string;
      paymentStatus?: 'unpaid' | 'paid' | 'pending';
      paymentRef?: string;
      promoCode?: string;
      discountMinor?: number;
      updatedAtIso: string;
    }
  >;
}

export interface ScopedApiKey {
  keyId: string;
  organizationId: string;
  name: string;
  keyPrefix: string; // e.g., sk_live_a1b2...
  keyHash: string;
  scopes: string[];
  status: 'active' | 'revoked';
  lastUsedAtIso?: string;
  createdAtIso: string;
}

export interface MessagingProviderConfig {
  organizationId: string;
  smsProvider: 'disabled' | 'arkesel' | 'hubtel' | 'twilio' | 'termii';
  smsSenderId: string;
  smsConfiguredHint?: string;
  whatsappMode: 'wa_me' | 'cloud_api';
  whatsappPhoneNumberIdHint?: string;
  whatsappBusinessAccountId?: string;
  updatedAtIso: string;
}

export interface AlertScheduleConfig {
  organizationId: string;
  eodReportEnabled: boolean;
  eodReportTime: string; // HH:mm
  eodRecipients: string;
  lowStockDigestEnabled: boolean;
  lowStockDigestTime: string;
  lowStockRecipients: string;
  expiryWarningDays: number;
  debtReminderEnabled: boolean;
  debtReminderMinMinor: number;
  debtReminderDaysOverdue: number;
  channels: {
    email: boolean;
    whatsapp: boolean;
    sms: boolean;
  };
  updatedAtIso: string;
}

export interface AlertExecutionLog {
  logId: string;
  organizationId: string;
  alertType: 'eod_report' | 'low_stock' | 'expiry_digest' | 'debt_reminder';
  channel: 'email' | 'whatsapp' | 'sms' | 'in_app';
  recipientSummary: string;
  subject: string;
  status: 'sent' | 'preview' | 'failed';
  detail?: string;
  createdAtIso: string;
}

export interface BackupSnapshotMeta {
  backupId: string;
  organizationId: string;
  filename: string;
  recordCount: number;
  sizeBytes: number;
  includedModules: string[];
  createdBy: string;
  createdAtIso: string;
}

export type DiningTableStatus = 'available' | 'occupied' | 'bill_requested' | 'reserved';

export interface DiningTable {
  tableId: string;
  organizationId: string;
  branchId: string;
  tableNumber: string;
  zone: string;
  capacity: number;
  status: DiningTableStatus;
  activeGuestCount?: number;
  serverName?: string;
  currentOrderTotalMinor?: number;
  openedAtIso?: string;
  notes?: string;
}

export interface TableSplitShare {
  shareId: string;
  label: string;
  amountMinor: number;
  paid: boolean;
  method?: 'cash' | 'mobile_money' | 'card' | 'bank_transfer';
}

export interface StaffTipRecord {
  tipId: string;
  organizationId: string;
  branchId: string;
  tableNumber?: string;
  serverName: string;
  amountMinor: number;
  paymentMethod: 'cash' | 'mobile_money' | 'card' | 'bank_transfer';
  createdAtIso: string;
}
