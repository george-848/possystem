export interface DevicePin {
  organizationId: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  terminalId: string;
  terminalCode: string;
  terminalName: string;
  pinnedAt: string;
  pinnedByUid: string;
  pinnedByName: string;
}

const STORAGE_PREFIX = 'skymax_device_pin:';
const CHANGE_EVENT = 'skymax:device-pin-changed';

function getStorageKey(organizationId: string): string {
  return `${STORAGE_PREFIX}${organizationId}`;
}

function isValidDevicePin(raw: unknown, expectedOrgId: string): raw is DevicePin {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.organizationId === expectedOrgId &&
    typeof obj.branchId === 'string' &&
    obj.branchId.trim().length > 0 &&
    typeof obj.terminalId === 'string' &&
    obj.terminalId.trim().length > 0 &&
    typeof obj.branchCode === 'string' &&
    typeof obj.branchName === 'string' &&
    typeof obj.terminalCode === 'string' &&
    typeof obj.terminalName === 'string' &&
    typeof obj.pinnedAt === 'string'
  );
}

export function loadDevicePin(organizationId: string | undefined | null): DevicePin | null {
  if (!organizationId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getStorageKey(organizationId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return isValidDevicePin(parsed, organizationId) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveDevicePin(pin: DevicePin): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getStorageKey(pin.organizationId), JSON.stringify(pin));
    window.dispatchEvent(
      new CustomEvent(CHANGE_EVENT, { detail: { organizationId: pin.organizationId } })
    );
  } catch {
    throw new Error('Unable to save device pin in this browser (storage may be blocked or full).');
  }
}

export function clearDevicePin(organizationId: string | undefined | null): void {
  if (!organizationId || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getStorageKey(organizationId));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { organizationId } }));
  } catch {
    // Ignore storage errors when clearing
  }
}

export function subscribeDevicePin(
  organizationId: string | undefined | null,
  onChange: (pin: DevicePin | null) => void
): () => void {
  if (!organizationId || typeof window === 'undefined') return () => {};
  const key = getStorageKey(organizationId);

  const handleStorage = (e: StorageEvent) => {
    if (e.key === key || e.key === null) {
      onChange(loadDevicePin(organizationId));
    }
  };

  const handleCustom = (e: Event) => {
    const detail = (e as CustomEvent<{ organizationId?: string }>).detail;
    if (!detail || detail.organizationId === organizationId) {
      onChange(loadDevicePin(organizationId));
    }
  };

  window.addEventListener('storage', handleStorage);
  window.addEventListener(CHANGE_EVENT, handleCustom);
  return () => {
    window.removeEventListener('storage', handleStorage);
    window.removeEventListener(CHANGE_EVENT, handleCustom);
  };
}
