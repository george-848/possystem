import type {
  AlertExecutionLog,
  AlertScheduleConfig,
  BackupSnapshotMeta,
  CustomerPaymentConfig,
  DiningTable,
  MessagingProviderConfig,
  ModifierGroup,
  PaymentVerificationRecord,
  ProductVariant,
  ScopedApiKey,
  SerialUnitRecord,
  StaffTipRecord,
  StorefrontEnhancements,
  TableSplitShare,
  WarrantyClaim,
} from '../types/extensions';

const PREFIX = 'skymaxpos_ext_v1_';

function safeRead<T>(organizationId: string, namespace: string, fallback: T): T {
  const orgId = (organizationId || '').trim();
  if (!orgId || typeof window === 'undefined' || !window.localStorage) {
    return fallback;
  }
  try {
    const raw = window.localStorage.getItem(`${PREFIX}${orgId}_${namespace}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function safeWrite<T>(organizationId: string, namespace: string, value: T): void {
  const orgId = (organizationId || '').trim();
  if (!orgId || typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(`${PREFIX}${orgId}_${namespace}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota restrictions
  }
}

function makeExtId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

// ---------------------------------------------------------------------------
// 1. Product Variants & Restaurant Modifiers
// ---------------------------------------------------------------------------

export function loadProductVariants(orgId: string): ProductVariant[] {
  return safeRead<ProductVariant[]>(orgId, 'variants', []).filter(
    (v) => v.organizationId === orgId
  );
}

export function saveProductVariants(orgId: string, list: ProductVariant[]): void {
  safeWrite(
    orgId,
    'variants',
    list.filter((v) => v.organizationId === orgId)
  );
}

export function generateVariantCombinations(
  axes: Array<{ name: string; values: string[] }>
): Array<Record<string, string>> {
  const cleanAxes = axes
    .map((a) => ({
      name: a.name.trim(),
      values: Array.from(new Set(a.values.map((v) => v.trim()).filter(Boolean))),
    }))
    .filter((a) => a.name && a.values.length > 0);

  if (cleanAxes.length === 0) return [];

  let acc: Array<Record<string, string>> = [{}];
  for (const axis of cleanAxes) {
    const next: Array<Record<string, string>> = [];
    for (const row of acc) {
      for (const val of axis.values) {
        next.push({ ...row, [axis.name]: val });
      }
    }
    acc = next;
  }
  return acc;
}

export function buildVariantSku(baseSku: string, attributes: Record<string, string>): string {
  const suffix = Object.values(attributes)
    .map((v) => v.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4))
    .filter(Boolean)
    .join('-');
  return `${baseSku.trim().toUpperCase()}${suffix ? `-${suffix}` : ''}`;
}

export function loadModifierGroups(orgId: string): ModifierGroup[] {
  return safeRead<ModifierGroup[]>(orgId, 'modifiers', []).filter(
    (g) => g.organizationId === orgId
  );
}

export function saveModifierGroups(orgId: string, list: ModifierGroup[]): void {
  safeWrite(
    orgId,
    'modifiers',
    list.filter((g) => g.organizationId === orgId)
  );
}

// ---------------------------------------------------------------------------
// 2. Serial Number / IMEI & Warranty Tracking
// ---------------------------------------------------------------------------

export function loadSerialUnits(orgId: string): SerialUnitRecord[] {
  return safeRead<SerialUnitRecord[]>(orgId, 'serial_units', []).filter(
    (s) => s.organizationId === orgId
  );
}

export function saveSerialUnits(orgId: string, list: SerialUnitRecord[]): void {
  safeWrite(
    orgId,
    'serial_units',
    list.filter((s) => s.organizationId === orgId)
  );
}

export function loadWarrantyClaims(orgId: string): WarrantyClaim[] {
  return safeRead<WarrantyClaim[]>(orgId, 'warranty_claims', []).filter(
    (c) => c.organizationId === orgId
  );
}

export function saveWarrantyClaims(orgId: string, list: WarrantyClaim[]): void {
  safeWrite(
    orgId,
    'warranty_claims',
    list.filter((c) => c.organizationId === orgId)
  );
}

export function computeWarrantyExpiryDate(soldIso: string, warrantyMonths: number): string {
  const base = new Date(soldIso);
  if (Number.isNaN(base.getTime()) || warrantyMonths <= 0) return '';
  const target = new Date(base.getTime());
  target.setMonth(target.getMonth() + Math.round(warrantyMonths));
  return target.toISOString().slice(0, 10);
}

export function getWarrantyRemainingDays(expiryDate?: string, now = new Date()): number | null {
  if (!expiryDate) return null;
  const end = Date.parse(`${expiryDate}T23:59:59Z`);
  if (!Number.isFinite(end)) return null;
  return Math.ceil((end - now.getTime()) / (24 * 60 * 60 * 1000));
}

// ---------------------------------------------------------------------------
// 3. Integrated Customer Payments Config & Verification Log
// ---------------------------------------------------------------------------

export function loadCustomerPaymentConfig(orgId: string): CustomerPaymentConfig {
  return safeRead<CustomerPaymentConfig>(orgId, 'customer_payments', {
    organizationId: orgId,
    paystackEnabled: false,
    momoEnabled: true,
    momoProviderLabel: 'MTN MoMo / Telecel Cash',
    cardEnabled: true,
    autoVerifyStorefront: false,
    allowManualFallback: true,
    updatedAtIso: new Date().toISOString(),
  });
}

export function saveCustomerPaymentConfig(orgId: string, cfg: CustomerPaymentConfig): void {
  safeWrite(orgId, 'customer_payments', { ...cfg, organizationId: orgId });
}

export function loadPaymentVerifications(orgId: string): PaymentVerificationRecord[] {
  return safeRead<PaymentVerificationRecord[]>(orgId, 'payment_verifications', []).filter(
    (v) => v.organizationId === orgId
  );
}

export function savePaymentVerifications(
  orgId: string,
  list: PaymentVerificationRecord[]
): void {
  safeWrite(
    orgId,
    'payment_verifications',
    list.filter((v) => v.organizationId === orgId).slice(0, 300)
  );
}

// ---------------------------------------------------------------------------
// 4. Storefront Delivery Zones, Tracking & Rider Dispatch
// ---------------------------------------------------------------------------

export function loadStorefrontEnhancements(orgId: string): StorefrontEnhancements {
  return safeRead<StorefrontEnhancements>(orgId, 'storefront_enhancements', {
    organizationId: orgId,
    deliveryZones: [],
    allowPromoCodes: true,
    allowGiftCards: true,
    requireOnlinePaymentForDelivery: false,
    orderDispatchByOrderId: {},
  });
}

export function saveStorefrontEnhancements(
  orgId: string,
  data: StorefrontEnhancements
): void {
  safeWrite(orgId, 'storefront_enhancements', { ...data, organizationId: orgId });
}

export function generateTrackingCode(orderNumber?: string): string {
  const clean = (orderNumber || 'ORD').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(-4);
  const rand = Math.random().toString(36).toUpperCase().slice(2, 6);
  return `TRK-${clean}-${rand}`;
}

export function resolveDeliveryZoneFee(
  baseFeeMinor: number,
  subtotalMinor: number,
  zone?: { feeMinor: number; freeAboveMinor?: number } | null
): number {
  if (!zone) return Math.max(0, Math.round(baseFeeMinor || 0));
  if (zone.freeAboveMinor && zone.freeAboveMinor > 0 && subtotalMinor >= zone.freeAboveMinor) {
    return 0;
  }
  return Math.max(0, Math.round(zone.feeMinor || 0));
}

// ---------------------------------------------------------------------------
// 5. Integrations: Scoped API Keys & Messaging Provider Config
// ---------------------------------------------------------------------------

export function loadScopedApiKeys(orgId: string): ScopedApiKey[] {
  return safeRead<ScopedApiKey[]>(orgId, 'api_keys', []).filter(
    (k) => k.organizationId === orgId
  );
}

export function saveScopedApiKeys(orgId: string, list: ScopedApiKey[]): void {
  safeWrite(
    orgId,
    'api_keys',
    list.filter((k) => k.organizationId === orgId)
  );
}

export function loadMessagingConfig(orgId: string): MessagingProviderConfig {
  return safeRead<MessagingProviderConfig>(orgId, 'messaging_config', {
    organizationId: orgId,
    smsProvider: 'disabled',
    smsSenderId: 'SkymaxPOS',
    whatsappMode: 'wa_me',
    updatedAtIso: new Date().toISOString(),
  });
}

export function saveMessagingConfig(orgId: string, cfg: MessagingProviderConfig): void {
  safeWrite(orgId, 'messaging_config', { ...cfg, organizationId: orgId });
}

// ---------------------------------------------------------------------------
// 6. Automated Alerts & Scheduled Reports
// ---------------------------------------------------------------------------

export function loadAlertScheduleConfig(orgId: string): AlertScheduleConfig {
  return safeRead<AlertScheduleConfig>(orgId, 'alert_schedule', {
    organizationId: orgId,
    eodReportEnabled: true,
    eodReportTime: '21:00',
    eodRecipients: '',
    lowStockDigestEnabled: true,
    lowStockDigestTime: '08:00',
    lowStockRecipients: '',
    expiryWarningDays: 30,
    debtReminderEnabled: false,
    debtReminderMinMinor: 5000,
    debtReminderDaysOverdue: 7,
    channels: { email: true, whatsapp: true, sms: false },
    updatedAtIso: new Date().toISOString(),
  });
}

export function saveAlertScheduleConfig(orgId: string, cfg: AlertScheduleConfig): void {
  safeWrite(orgId, 'alert_schedule', { ...cfg, organizationId: orgId });
}

export function loadAlertExecutionLogs(orgId: string): AlertExecutionLog[] {
  return safeRead<AlertExecutionLog[]>(orgId, 'alert_logs', []).filter(
    (l) => l.organizationId === orgId
  );
}

export function appendAlertExecutionLog(orgId: string, entry: Omit<AlertExecutionLog, 'logId' | 'organizationId' | 'createdAtIso'>): AlertExecutionLog[] {
  const prev = loadAlertExecutionLogs(orgId);
  const next: AlertExecutionLog[] = [
    {
      ...entry,
      logId: makeExtId('alrt'),
      organizationId: orgId,
      createdAtIso: new Date().toISOString(),
    },
    ...prev,
  ].slice(0, 100);
  safeWrite(orgId, 'alert_logs', next);
  return next;
}

// ---------------------------------------------------------------------------
// 7. Tenant Backup Metadata
// ---------------------------------------------------------------------------

export function loadBackupHistory(orgId: string): BackupSnapshotMeta[] {
  return safeRead<BackupSnapshotMeta[]>(orgId, 'backup_history', []).filter(
    (b) => b.organizationId === orgId
  );
}

export function appendBackupHistory(orgId: string, entry: BackupSnapshotMeta): BackupSnapshotMeta[] {
  const prev = loadBackupHistory(orgId);
  const next = [entry, ...prev].slice(0, 30);
  safeWrite(orgId, 'backup_history', next);
  return next;
}

// ---------------------------------------------------------------------------
// 8. Restaurant Table Map, Split Bills & Tips
// ---------------------------------------------------------------------------

export function loadDiningTables(orgId: string): DiningTable[] {
  return safeRead<DiningTable[]>(orgId, 'dining_tables', []).filter(
    (t) => t.organizationId === orgId
  );
}

export function saveDiningTables(orgId: string, list: DiningTable[]): void {
  safeWrite(
    orgId,
    'dining_tables',
    list.filter((t) => t.organizationId === orgId)
  );
}

export function loadStaffTips(orgId: string): StaffTipRecord[] {
  return safeRead<StaffTipRecord[]>(orgId, 'staff_tips', []).filter(
    (t) => t.organizationId === orgId
  );
}

export function saveStaffTips(orgId: string, list: StaffTipRecord[]): void {
  safeWrite(
    orgId,
    'staff_tips',
    list.filter((t) => t.organizationId === orgId).slice(0, 500)
  );
}

export function computeEqualBillSplits(
  totalMinor: number,
  parts: number
): TableSplitShare[] {
  const safeTotal = Math.max(0, Math.round(totalMinor || 0));
  const safeParts = Math.max(1, Math.min(20, Math.round(parts || 1)));
  const base = Math.floor(safeTotal / safeParts);
  const remainder = safeTotal - base * safeParts;

  return Array.from({ length: safeParts }, (_, idx) => ({
    shareId: `seat_${idx + 1}`,
    label: `Guest ${idx + 1}`,
    amountMinor: base + (idx < remainder ? 1 : 0),
    paid: false,
  }));
}

// ---------------------------------------------------------------------------
// Deterministic SVG Barcode Pattern Helper (for Shelf-Label Designer)
// ---------------------------------------------------------------------------

export function encodeBarcodeBars(value: string): boolean[] {
  const clean = (value || '000000').trim().toUpperCase();
  const bars: boolean[] = [true, false, true, false]; // start guard
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    for (let bit = 6; bit >= 0; bit--) {
      const isOne = ((code >> bit) & 1) === 1;
      bars.push(isOne);
      if (isOne) bars.push(true);
    }
    bars.push(false);
  }
  bars.push(true, false, true); // stop guard
  return bars;
}
