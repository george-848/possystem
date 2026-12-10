export interface CustomerDisplayLine {
  productId: string;
  productName: string;
  unitCode?: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  lineTotalMinor: number;
}

export interface CustomerDisplayPayload {
  organizationId: string;
  branchId: string;
  organizationName: string;
  branchName: string;
  currencySymbol: string;
  logoUrl?: string;
  status: 'idle' | 'active_cart' | 'completed';
  customerName?: string;
  transactionNumber?: string;
  items: CustomerDisplayLine[];
  subtotalMinor: number;
  discountMinor: number;
  promoCode?: string;
  promoDiscountMinor?: number;
  loyaltyDiscountMinor?: number;
  taxMinor: number;
  totalMinor: number;
  tenderedMinor?: number;
  changeMinor?: number;
  updatedAt: number;
}

export function getCustomerDisplayStorageKey(organizationId: string, branchId: string): string {
  return `skymaxpos_customer_display_${organizationId}_${branchId}`;
}

export function readCustomerDisplayState(
  organizationId: string,
  branchId: string
): CustomerDisplayPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getCustomerDisplayStorageKey(organizationId, branchId));
    if (!raw) return null;
    return JSON.parse(raw) as CustomerDisplayPayload;
  } catch {
    return null;
  }
}

export function publishCustomerDisplayState(payload: CustomerDisplayPayload): void {
  if (typeof window === 'undefined') return;
  const key = getCustomerDisplayStorageKey(payload.organizationId, payload.branchId);
  try {
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(key);
      channel.postMessage(payload);
      channel.close();
    } catch {
      // Ignore BroadcastChannel unavailability
    }
  }
}

export function subscribeCustomerDisplayState(
  organizationId: string,
  branchId: string,
  onUpdate: (payload: CustomerDisplayPayload) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const key = getCustomerDisplayStorageKey(organizationId, branchId);

  const initial = readCustomerDisplayState(organizationId, branchId);
  if (initial) onUpdate(initial);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(key);
      channel.onmessage = (event) => {
        if (event.data && typeof event.data === 'object') {
          onUpdate(event.data as CustomerDisplayPayload);
        }
      };
    } catch {
      channel = null;
    }
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key !== key || !event.newValue) return;
    try {
      onUpdate(JSON.parse(event.newValue) as CustomerDisplayPayload);
    } catch {
      // Ignore malformed JSON
    }
  };
  window.addEventListener('storage', onStorage);

  return () => {
    window.removeEventListener('storage', onStorage);
    if (channel) channel.close();
  };
}
