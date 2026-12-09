import type { Product } from '../types/pos';

export interface ParsedScanInput {
  code: string;
  quantity: number;
}

export type ScannerTerminatorMode = 'enter_or_tab' | 'enter' | 'tab' | 'idle_only';

export interface ScannerInputConfig {
  wedgeEnabled: boolean;
  prefixStrip: string;
  suffixStrip: string;
  interKeyDelayMs: number;
  autoSubmitDelayMs: number;
  terminatorKey: ScannerTerminatorMode;
  minScanLength: number;
  stripLeadingZeros: boolean;
  soundEnabled: boolean;
  autoFocusAfterScan: boolean;
}

export const DEFAULT_SCANNER_CONFIG: ScannerInputConfig = {
  wedgeEnabled: true,
  prefixStrip: '',
  suffixStrip: '',
  interKeyDelayMs: 75,
  autoSubmitDelayMs: 0,
  terminatorKey: 'enter_or_tab',
  minScanLength: 3,
  stripLeadingZeros: false,
  soundEnabled: true,
  autoFocusAfterScan: true,
};

export interface ScannerSpeedPreset {
  id: string;
  label: string;
  description: string;
  patch: Partial<ScannerInputConfig>;
}

export const SCANNER_SPEED_PRESETS: ScannerSpeedPreset[] = [
  {
    id: 'usb_fast',
    label: 'Fast USB Wedge (35ms)',
    description: 'Wired USB scanners with Enter/Tab suffix',
    patch: {
      interKeyDelayMs: 35,
      autoSubmitDelayMs: 0,
      terminatorKey: 'enter_or_tab',
    },
  },
  {
    id: 'balanced',
    label: 'Balanced Standard (75ms)',
    description: 'Default for mixed USB & handheld scanners',
    patch: {
      interKeyDelayMs: 75,
      autoSubmitDelayMs: 0,
      terminatorKey: 'enter_or_tab',
    },
  },
  {
    id: 'bluetooth',
    label: 'Bluetooth / Wireless (150ms)',
    description: 'Higher delay window for wireless scanners',
    patch: {
      interKeyDelayMs: 150,
      autoSubmitDelayMs: 0,
      terminatorKey: 'enter_or_tab',
    },
  },
  {
    id: 'no_terminator',
    label: 'Auto-Flush (No Enter Key)',
    description: 'Submits automatically 110ms after scan burst ends',
    patch: {
      interKeyDelayMs: 90,
      autoSubmitDelayMs: 110,
      terminatorKey: 'idle_only',
    },
  },
];

export function getScannerConfigStorageKey(organizationId: string, branchId: string): string {
  return `lb_scanner_config_${organizationId || 'default'}_${branchId || 'default'}`;
}

export function loadScannerConfig(organizationId: string, branchId: string): ScannerInputConfig {
  if (typeof window === 'undefined') return DEFAULT_SCANNER_CONFIG;
  try {
    const raw = window.localStorage.getItem(getScannerConfigStorageKey(organizationId, branchId));
    if (!raw) return DEFAULT_SCANNER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<ScannerInputConfig>;
    return {
      wedgeEnabled:
        typeof parsed.wedgeEnabled === 'boolean'
          ? parsed.wedgeEnabled
          : DEFAULT_SCANNER_CONFIG.wedgeEnabled,
      prefixStrip: typeof parsed.prefixStrip === 'string' ? parsed.prefixStrip : '',
      suffixStrip: typeof parsed.suffixStrip === 'string' ? parsed.suffixStrip : '',
      interKeyDelayMs: clampInt(parsed.interKeyDelayMs, 20, 300, DEFAULT_SCANNER_CONFIG.interKeyDelayMs),
      autoSubmitDelayMs: clampInt(parsed.autoSubmitDelayMs, 0, 500, DEFAULT_SCANNER_CONFIG.autoSubmitDelayMs),
      terminatorKey:
        parsed.terminatorKey === 'enter' ||
        parsed.terminatorKey === 'tab' ||
        parsed.terminatorKey === 'idle_only' ||
        parsed.terminatorKey === 'enter_or_tab'
          ? parsed.terminatorKey
          : DEFAULT_SCANNER_CONFIG.terminatorKey,
      minScanLength: clampInt(parsed.minScanLength, 1, 16, DEFAULT_SCANNER_CONFIG.minScanLength),
      stripLeadingZeros: Boolean(parsed.stripLeadingZeros),
      soundEnabled:
        typeof parsed.soundEnabled === 'boolean'
          ? parsed.soundEnabled
          : DEFAULT_SCANNER_CONFIG.soundEnabled,
      autoFocusAfterScan:
        typeof parsed.autoFocusAfterScan === 'boolean'
          ? parsed.autoFocusAfterScan
          : DEFAULT_SCANNER_CONFIG.autoFocusAfterScan,
    };
  } catch {
    return DEFAULT_SCANNER_CONFIG;
  }
}

export function saveScannerConfig(
  organizationId: string,
  branchId: string,
  config: ScannerInputConfig
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getScannerConfigStorageKey(organizationId, branchId),
      JSON.stringify(config)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Normalizes scanner payload by trimming control whitespace and stripping
 * configured prefix/suffix tokens (supports comma-separated lists).
 */
export function normalizeScannerInput(
  raw: string,
  config?: Partial<Pick<ScannerInputConfig, 'prefixStrip' | 'suffixStrip' | 'stripLeadingZeros'>>
): string {
  let cleaned = raw.replace(/[\r\n\t\x02\x03]+/g, '').trim();
  if (!cleaned) return '';

  const prefixes = (config?.prefixStrip || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  for (const prefix of prefixes) {
    if (cleaned.startsWith(prefix)) {
      cleaned = cleaned.slice(prefix.length).trim();
      break;
    }
  }

  const suffixes = (config?.suffixStrip || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  for (const suffix of suffixes) {
    if (cleaned.endsWith(suffix)) {
      cleaned = cleaned.slice(0, cleaned.length - suffix.length).trim();
      break;
    }
  }

  if (config?.stripLeadingZeros && /^0+\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(/^0+(?=\d)/, '');
  }

  return cleaned;
}

/**
 * Parses scanner or cashier keyboard input.
 * Supports optional scanner prefix/suffix stripping and quantity multipliers
 * such as "3*89012345" or "2xSKU-001".
 */
export function parseScanInput(
  raw: string,
  config?: Partial<Pick<ScannerInputConfig, 'prefixStrip' | 'suffixStrip' | 'stripLeadingZeros'>>
): ParsedScanInput {
  const cleaned = normalizeScannerInput(raw, config);
  if (!cleaned) {
    return { code: '', quantity: 1 };
  }

  const multiplierMatch = cleaned.match(/^(\d{1,3})\s*[*xX]\s*(.+)$/);
  if (multiplierMatch) {
    const qty = Number.parseInt(multiplierMatch[1], 10);
    const code = normalizeScannerInput(multiplierMatch[2], config);
    if (qty >= 1 && code.length > 0) {
      return { code, quantity: qty };
    }
  }

  return { code: cleaned, quantity: 1 };
}

/**
 * Checks whether a product is assigned to the specified branch (regardless of active/archived status).
 * Legacy products with undefined `availableBranchIds` are treated as available at all branches.
 */
export function isProductAssignedToBranch(product: Product, branchId: string): boolean {
  if (!branchId) return true;
  if (product.availableBranchIds === undefined) return true;
  return product.availableBranchIds.includes(branchId);
}

/**
 * Checks whether a product is active and permitted for sale/stock at the specified branch.
 */
export function isProductAvailableAtBranch(product: Product, branchId: string): boolean {
  if (product.status !== 'active') return false;
  return isProductAssignedToBranch(product, branchId);
}

/**
 * Resolves a scanned barcode or SKU to an active, branch-eligible product.
 * Exact barcode matches take precedence over SKU matches, followed by
 * EAN-13 <-> UPC-A 12/13-digit leading-zero equivalence.
 */
export function findProductByScanCode(
  products: Product[],
  activeBranchId: string,
  rawCode: string
): Product | null {
  const normalized = rawCode.trim().toLowerCase();
  if (!normalized) return null;

  const eligible = products.filter((p) => isProductAvailableAtBranch(p, activeBranchId));

  for (const p of eligible) {
    if (p.units?.some((u) => u.isActive !== false && u.barcode && u.barcode.trim().toLowerCase() === normalized)) {
      return p;
    }
  }

  const barcodeMatch = eligible.find(
    (p) => p.barcode && p.barcode.trim().toLowerCase() === normalized
  );
  if (barcodeMatch) return barcodeMatch;

  const skuMatch = eligible.find((p) => p.sku.trim().toLowerCase() === normalized);
  if (skuMatch) return skuMatch;

  if (/^\d{12,13}$/.test(normalized)) {
    const ean13Equivalent = normalized.length === 12 ? `0${normalized}` : normalized;
    const upc12Equivalent = normalized.length === 13 && normalized.startsWith('0')
      ? normalized.slice(1)
      : normalized;

    const eanUpcMatch = eligible.find((p) => {
      if (
        p.units?.some((u) => {
          const uBc = u.barcode?.trim();
          if (!uBc || !/^\d{12,13}$/.test(uBc)) return false;
          const uAs13 = uBc.length === 12 ? `0${uBc}` : uBc;
          return uAs13 === ean13Equivalent || uBc === upc12Equivalent;
        })
      ) {
        return true;
      }
      const bc = p.barcode?.trim();
      if (!bc || !/^\d{12,13}$/.test(bc)) return false;
      const bcAs13 = bc.length === 12 ? `0${bc}` : bc;
      return bcAs13 === ean13Equivalent || bc === upc12Equivalent;
    });
    if (eanUpcMatch) return eanUpcMatch;
  }

  return null;
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Emits a crisp POS terminal beep on scan success or a brief low buzz on error.
 */
export function playScannerTone(kind: 'success' | 'error'): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (kind === 'success') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1180, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.12, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.095);
    } else {
      [0, 0.11].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(220, now + offset);
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.14, now + offset + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.085);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.09);
      });
    }
  } catch {
    // Ignore audio errors when autoplay/audio policy blocks sound
  }
}
