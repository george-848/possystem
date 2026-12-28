export interface HeldOrderLine {
  productId: string;
  sku: string;
  productName: string;
  unitCode?: string;
  unitName?: string;
  conversionFactor?: number;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
}

export interface HeldOrderRecord {
  holdId: string;
  referenceLabel: string;
  orderNote?: string;
  customerId: string;
  customerName?: string;
  orderDiscountInput: string;
  cashierName: string;
  createdAt: string;
  items: HeldOrderLine[];
  itemCount: number;
  totalMinor: number;
}

export function getHeldOrdersStorageKey(organizationId: string, branchId: string): string {
  return `lb_held_orders_${organizationId}_${branchId}`;
}

export function loadHeldOrders(organizationId: string, branchId: string): HeldOrderRecord[] {
  if (!organizationId || !branchId) return [];
  try {
    const raw = window.localStorage.getItem(getHeldOrdersStorageKey(organizationId, branchId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HeldOrderRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveHeldOrders(
  organizationId: string,
  branchId: string,
  orders: HeldOrderRecord[]
): void {
  if (!organizationId || !branchId) return;
  try {
    window.localStorage.setItem(
      getHeldOrdersStorageKey(organizationId, branchId),
      JSON.stringify(orders)
    );
  } catch {
    // Ignore storage quota errors gracefully
  }
}
