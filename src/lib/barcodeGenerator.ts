import * as zxingModule from '@zxing/library';

const zxing = ((zxingModule as unknown as { default?: typeof zxingModule }).default || zxingModule) as typeof zxingModule;

export type BarcodeSymbology =
  | 'auto'
  | 'ean8'
  | 'upca'
  | 'ean13'
  | 'itf14'
  | 'code128_16'
  | 'code128'
  | 'code39'
  | 'qr';

export type EncodedBarcodeFormat =
  | 'CODE_128'
  | 'CODE_128_16'
  | 'EAN_13'
  | 'EAN_8'
  | 'UPC_A'
  | 'ITF_14'
  | 'CODE_39'
  | 'QR_CODE';

export interface EncodedBarcode {
  format: EncodedBarcodeFormat;
  displayValue: string;
  /** Binary bar-module pattern where '1' = black bar and '0' = white space (empty for QR_CODE) */
  modules: string;
  /** 2D square module grid for QR_CODE (true = dark module) */
  qrMatrix?: boolean[][];
  warning?: string;
}

export interface BarcodeFormatOption {
  value: BarcodeSymbology;
  label: string;
  shortLabel: string;
  hint: string;
  placeholder: string;
  is2D?: boolean;
  numericOnly?: boolean;
  exactDigits?: number;
  maxLength?: number;
}

export const BARCODE_FORMAT_OPTIONS: BarcodeFormatOption[] = [
  {
    value: 'auto',
    label: 'Auto (EAN-8 / UPC-A / EAN-13 / ITF-14 / Code 128)',
    shortLabel: 'Auto',
    hint: 'Automatically selects EAN-8 (8), UPC-A (12), EAN-13 (13), ITF-14 (14), or Code 128 (up to 16+ chars).',
    placeholder: 'e.g., 5449000000996 or 1234567890123456',
    maxLength: 48,
  },
  {
    value: 'ean8',
    label: 'EAN-8 (8 Digits)',
    shortLabel: 'EAN-8',
    hint: 'Compact retail barcode · 7 digits + auto check digit (8 digits total).',
    placeholder: 'e.g., 96385074',
    numericOnly: true,
    exactDigits: 8,
    maxLength: 8,
  },
  {
    value: 'upca',
    label: 'UPC-A (12 Digits)',
    shortLabel: 'UPC-A',
    hint: 'North American retail standard · 11 digits + auto check digit (12 digits total).',
    placeholder: 'e.g., 036000291452',
    numericOnly: true,
    exactDigits: 12,
    maxLength: 12,
  },
  {
    value: 'ean13',
    label: 'EAN-13 (13 Digits)',
    shortLabel: 'EAN-13',
    hint: 'Global retail barcode · 12 digits + auto check digit (13 digits total).',
    placeholder: 'e.g., 5449000000996',
    numericOnly: true,
    exactDigits: 13,
    maxLength: 13,
  },
  {
    value: 'itf14',
    label: 'ITF-14 / Carton (14 Digits)',
    shortLabel: 'ITF-14',
    hint: 'Interleaved 2 of 5 logistics/carton code · 13 digits + auto check digit (14 digits total).',
    placeholder: 'e.g., 10012345678902',
    numericOnly: true,
    exactDigits: 14,
    maxLength: 14,
  },
  {
    value: 'code128_16',
    label: '16-Digit Code 128 (Up to 16 Digits)',
    shortLabel: '16-Digit',
    hint: 'High-capacity numeric barcode · supports up to 16 digits with GS1-style check digit generation.',
    placeholder: 'e.g., 2026041893725148',
    numericOnly: true,
    exactDigits: 16,
    maxLength: 16,
  },
  {
    value: 'code128',
    label: 'Code 128 (Alphanumeric / Any Length)',
    shortLabel: 'Code 128',
    hint: 'Flexible letters, numbers, and hyphens for SKUs or codes of any length.',
    placeholder: 'e.g., SKU-COLA-500',
    maxLength: 48,
  },
  {
    value: 'code39',
    label: 'Code 39 (Uppercase Alphanumeric)',
    shortLabel: 'Code 39',
    hint: 'Industrial barcode supporting 0–9, A–Z, hyphen, dot, slash, plus, and space.',
    placeholder: 'e.g., POS-492018',
    maxLength: 24,
  },
  {
    value: 'qr',
    label: 'QR Code (2D Matrix)',
    shortLabel: 'QR Code',
    hint: 'Scannable 2D square matrix for barcodes, SKUs, URLs, or product IDs.',
    placeholder: 'e.g., PROD-84920174 or https://...',
    is2D: true,
    maxLength: 160,
  },
];

export function getBarcodeFormatOption(symbology: BarcodeSymbology): BarcodeFormatOption {
  return BARCODE_FORMAT_OPTIONS.find((opt) => opt.value === symbology) || BARCODE_FORMAT_OPTIONS[0];
}

// Standard ISO/IEC 15417 Code 128 patterns (index 0..106)
// Index 104 = Start B, Index 106 = Stop (13 modules)
const CODE128_PATTERNS: string[] = [
  '11011001100', '11001101100', '11001100110', '10010011000', '10010001100',
  '10001001100', '10011001000', '10011000100', '10001100100', '11001001000',
  '11001000100', '11000100100', '10110011100', '10011011100', '10011001110',
  '10111001100', '10011101100', '10011100110', '11001110010', '11001011100',
  '11001001110', '11011100100', '11001110100', '11101101110', '11101001100',
  '11100101100', '11100100110', '11101100100', '11100110100', '11100110010',
  '11011011000', '11011000110', '11000110110', '10100011000', '10001011000',
  '10001000110', '10110001000', '10001101000', '10001100010', '11010001000',
  '11000101000', '11000100010', '10110111000', '10110001110', '10001101110',
  '10111011000', '10111000110', '10001110110', '11101110110', '11010001110',
  '11000101110', '11011101000', '11011100010', '11011101110', '11101011000',
  '11101000110', '11100010110', '11101101000', '11101100010', '11100011010',
  '11101111010', '11001000010', '11110001010', '10100110000', '10100001100',
  '10010110000', '10010000110', '10000101100', '10000100110', '10110010000',
  '10110000100', '10011010000', '10011000010', '10000110100', '10000110010',
  '11000010010', '11001010000', '11110111010', '11000010100', '10001111010',
  '10100111100', '10010111100', '10010011110', '10111100100', '10011110100',
  '10011110010', '11110100100', '11110010100', '11110010010', '11011011110',
  '11011110110', '11110110110', '10101111000', '10100011110', '10001011110',
  '10111101000', '10111100010', '11110101000', '11110100010', '10111011110',
  '10111101110', '11101011110', '11110101110', '11010000100', '11010010000',
  '11010011100', '1100011101011',
];

// EAN-13 / EAN-8 / UPC-A encoding tables
const EAN_PARITY: string[] = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
];

const EAN_L_CODES: string[] = [
  '0001101', '0011001', '0010011', '0111101', '0100011',
  '0110001', '0101111', '0111011', '0110111', '0001011',
];

const EAN_G_CODES: string[] = [
  '0100111', '0110011', '0011011', '0100001', '0011101',
  '0111001', '0000101', '0010001', '0001001', '0010111',
];

const EAN_R_CODES: string[] = [
  '1110010', '1100110', '1101100', '1000010', '1011100',
  '1001110', '1010000', '1000100', '1001000', '1110100',
];

// ISO/IEC 16390 Interleaved 2 of 5 (ITF) digit weights ('N' = narrow, 'W' = wide)
const ITF_PATTERNS: string[] = [
  'NNWWN', // 0
  'WNNNW', // 1
  'NWNNW', // 2
  'WWNNN', // 3
  'NNWNW', // 4
  'WNWNN', // 5
  'NWWNN', // 6
  'NNNWW', // 7
  'WNNWN', // 8
  'NWNWN', // 9
];

// ISO/IEC 16388 Code 39 character table (9 elements: alternating bar/space starting with bar)
const CODE39_PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', A: 'wnnnnwnnw', B: 'nnwnnwnnw',
  C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn',
  G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn',
  K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww',
  O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn',
  S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw',
  W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn', '*': 'nwnnwnwnn',
};

/**
 * Standard GS1 Mod-10 check digit calculation (rightmost payload digit gets weight 3).
 * Works for EAN-8 (7), UPC-A (11), EAN-13 (12), ITF-14 (13), and 16-digit codes (15).
 */
export function computeMod10CheckDigit(payloadDigits: string): number {
  let sum = 0;
  for (let i = 0; i < payloadDigits.length; i++) {
    const digit = Number(payloadDigits[payloadDigits.length - 1 - i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

export function computeEan13CheckDigit(first12Digits: string): number {
  return computeMod10CheckDigit(first12Digits.slice(0, 12));
}

export function encodeCode128B(rawValue: string): EncodedBarcode {
  const sanitized = Array.from(rawValue.trim())
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code <= 126;
    })
    .join('');

  const payload = sanitized || '000000';
  const startCode = 104; // Start Code B
  let checksum = startCode;
  const patterns: string[] = [CODE128_PATTERNS[startCode]];

  for (let i = 0; i < payload.length; i++) {
    const value = payload.charCodeAt(i) - 32;
    checksum += value * (i + 1);
    patterns.push(CODE128_PATTERNS[value]);
  }

  const checkIndex = checksum % 103;
  patterns.push(CODE128_PATTERNS[checkIndex]);
  patterns.push(CODE128_PATTERNS[106]); // Stop

  return {
    format: 'CODE_128',
    displayValue: payload,
    modules: patterns.join(''),
    warning:
      sanitized !== rawValue.trim()
        ? 'Unsupported non-ASCII characters omitted for Code 128.'
        : undefined,
  };
}

export function encodeCode128_16(rawValue: string): EncodedBarcode {
  const digits = rawValue.replace(/\D/g, '');
  if (!digits) {
    return {
      ...encodeCode128B(rawValue),
      format: 'CODE_128_16',
      warning: '16-digit format expects numbers; encoded original text as Code 128.',
    };
  }

  let normalized = digits;
  let warning: string | undefined;
  if (digits.length > 16) {
    normalized = digits.slice(0, 16);
    warning = 'Trimmed to 16 digits for 16-digit barcode format.';
  } else if (digits.length !== rawValue.trim().length) {
    warning = 'Non-digit characters stripped for 16-digit numeric barcode.';
  }

  const encoded = encodeCode128B(normalized);
  return {
    ...encoded,
    format: 'CODE_128_16',
    displayValue: normalized,
    warning,
  };
}

export function encodeEan13(rawValue: string): EncodedBarcode {
  const digits = rawValue.replace(/\D/g, '');
  let normalized13 = '';
  let warning: string | undefined;

  if (digits.length === 12) {
    normalized13 = `${digits}${computeEan13CheckDigit(digits)}`;
  } else if (digits.length === 13) {
    const expectedCheck = computeEan13CheckDigit(digits.slice(0, 12));
    if (Number(digits[12]) !== expectedCheck) {
      normalized13 = `${digits.slice(0, 12)}${expectedCheck}`;
      warning = `Check digit adjusted to ${expectedCheck} for valid EAN-13.`;
    } else {
      normalized13 = digits;
    }
  } else {
    return {
      ...encodeCode128B(rawValue),
      warning: 'EAN-13 requires 12 or 13 digits; encoded as Code 128 instead.',
    };
  }

  const firstDigit = Number(normalized13[0]);
  const parityPattern = EAN_PARITY[firstDigit];
  const parts: string[] = ['101']; // Start guard

  for (let i = 1; i <= 6; i++) {
    const d = Number(normalized13[i]);
    parts.push(parityPattern[i - 1] === 'L' ? EAN_L_CODES[d] : EAN_G_CODES[d]);
  }

  parts.push('01010'); // Center guard

  for (let i = 7; i <= 12; i++) {
    const d = Number(normalized13[i]);
    parts.push(EAN_R_CODES[d]);
  }

  parts.push('101'); // End guard

  return {
    format: 'EAN_13',
    displayValue: normalized13,
    modules: parts.join(''),
    warning,
  };
}

export function encodeEan8(rawValue: string): EncodedBarcode {
  const digits = rawValue.replace(/\D/g, '');
  let normalized8 = '';
  let warning: string | undefined;

  if (digits.length === 7) {
    normalized8 = `${digits}${computeMod10CheckDigit(digits)}`;
  } else if (digits.length === 8) {
    const expected = computeMod10CheckDigit(digits.slice(0, 7));
    if (Number(digits[7]) !== expected) {
      normalized8 = `${digits.slice(0, 7)}${expected}`;
      warning = `Check digit adjusted to ${expected} for valid EAN-8.`;
    } else {
      normalized8 = digits;
    }
  } else {
    return {
      ...encodeCode128B(rawValue),
      warning: 'EAN-8 requires 7 or 8 digits; encoded as Code 128 instead.',
    };
  }

  const parts: string[] = ['101']; // Start guard
  for (let i = 0; i < 4; i++) {
    parts.push(EAN_L_CODES[Number(normalized8[i])]);
  }
  parts.push('01010'); // Center guard
  for (let i = 4; i < 8; i++) {
    parts.push(EAN_R_CODES[Number(normalized8[i])]);
  }
  parts.push('101'); // End guard

  return {
    format: 'EAN_8',
    displayValue: normalized8,
    modules: parts.join(''),
    warning,
  };
}

export function encodeUpcA(rawValue: string): EncodedBarcode {
  const digits = rawValue.replace(/\D/g, '');
  let normalized12 = '';
  let warning: string | undefined;

  if (digits.length === 11) {
    normalized12 = `${digits}${computeMod10CheckDigit(digits)}`;
  } else if (digits.length === 12) {
    const expected = computeMod10CheckDigit(digits.slice(0, 11));
    if (Number(digits[11]) !== expected) {
      normalized12 = `${digits.slice(0, 11)}${expected}`;
      warning = `Check digit adjusted to ${expected} for valid UPC-A.`;
    } else {
      normalized12 = digits;
    }
  } else {
    return {
      ...encodeCode128B(rawValue),
      warning: 'UPC-A requires 11 or 12 digits; encoded as Code 128 instead.',
    };
  }

  // UPC-A is structurally identical to EAN-13 with leading '0' (parity LLLLLL)
  const parts: string[] = ['101'];
  for (let i = 0; i < 6; i++) {
    parts.push(EAN_L_CODES[Number(normalized12[i])]);
  }
  parts.push('01010');
  for (let i = 6; i < 12; i++) {
    parts.push(EAN_R_CODES[Number(normalized12[i])]);
  }
  parts.push('101');

  return {
    format: 'UPC_A',
    displayValue: normalized12,
    modules: parts.join(''),
    warning,
  };
}

export function encodeItf14(rawValue: string): EncodedBarcode {
  const digits = rawValue.replace(/\D/g, '');
  let normalized14 = '';
  let warning: string | undefined;

  if (digits.length === 13) {
    normalized14 = `${digits}${computeMod10CheckDigit(digits)}`;
  } else if (digits.length === 14) {
    const expected = computeMod10CheckDigit(digits.slice(0, 13));
    if (Number(digits[13]) !== expected) {
      normalized14 = `${digits.slice(0, 13)}${expected}`;
      warning = `Check digit adjusted to ${expected} for valid ITF-14.`;
    } else {
      normalized14 = digits;
    }
  } else if (digits.length > 0 && digits.length < 13) {
    const padded13 = digits.padStart(13, '0');
    normalized14 = `${padded13}${computeMod10CheckDigit(padded13)}`;
    warning = 'Padded with leading zeros to 14 digits for ITF-14.';
  } else {
    return {
      ...encodeCode128B(rawValue),
      warning: 'ITF-14 requires 13 or 14 digits; encoded as Code 128 instead.',
    };
  }

  // Wide:Narrow ratio = 3:1
  const parts: string[] = ['1010']; // ITF start pattern (N bar, N space, N bar, N space)
  for (let i = 0; i < normalized14.length; i += 2) {
    const barPattern = ITF_PATTERNS[Number(normalized14[i])];
    const spacePattern = ITF_PATTERNS[Number(normalized14[i + 1])];
    for (let j = 0; j < 5; j++) {
      parts.push(barPattern[j] === 'W' ? '111' : '1');
      parts.push(spacePattern[j] === 'W' ? '000' : '0');
    }
  }
  parts.push('11101'); // ITF stop pattern (W bar, N space, N bar)

  return {
    format: 'ITF_14',
    displayValue: normalized14,
    modules: parts.join(''),
    warning,
  };
}

export function encodeCode39(rawValue: string): EncodedBarcode {
  const upper = rawValue.trim().toUpperCase().replace(/\*/g, '');
  const sanitized = Array.from(upper)
    .filter((ch) => Boolean(CODE39_PATTERNS[ch]))
    .join('');
  const payload = sanitized || '000000';
  const full = `*${payload}*`;

  const parts: string[] = [];
  for (let i = 0; i < full.length; i++) {
    const pat = CODE39_PATTERNS[full[i]];
    let encodedChar = '';
    for (let j = 0; j < pat.length; j++) {
      const isBar = j % 2 === 0;
      const isWide = pat[j] === 'w';
      encodedChar += isBar ? (isWide ? '111' : '1') : isWide ? '000' : '0';
    }
    parts.push(encodedChar);
  }

  return {
    format: 'CODE_39',
    displayValue: payload,
    modules: parts.join('0'), // narrow inter-character space
    warning:
      sanitized !== upper
        ? 'Unsupported characters omitted for Code 39.'
        : undefined,
  };
}

const qrWriterInstance = new zxing.QRCodeWriter();

export function encodeQrCode(rawValue: string): EncodedBarcode {
  const payload = rawValue.trim() || 'NO-CODE';
  const hints = new Map<zxingModule.EncodeHintType, unknown>();
  hints.set(zxing.EncodeHintType.MARGIN, 1);
  hints.set(
    zxing.EncodeHintType.ERROR_CORRECTION,
    zxing.QRCodeDecoderErrorCorrectionLevel.M
  );

  const matrix = qrWriterInstance.encode(payload, zxing.BarcodeFormat.QR_CODE, 0, 0, hints);
  const w = matrix.getWidth();
  const h = matrix.getHeight();
  const qrMatrix: boolean[][] = [];
  for (let y = 0; y < h; y++) {
    const row: boolean[] = [];
    for (let x = 0; x < w; x++) {
      row.push(Boolean(matrix.get(x, y)));
    }
    qrMatrix.push(row);
  }

  return {
    format: 'QR_CODE',
    displayValue: payload,
    modules: '',
    qrMatrix,
  };
}

export function encodeBarcodeValue(
  rawValue: string,
  symbology: BarcodeSymbology = 'auto'
): EncodedBarcode {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return symbology === 'qr' ? encodeQrCode('NO-CODE') : encodeCode128B('NO-CODE');
  }

  switch (symbology) {
    case 'qr':
      return encodeQrCode(trimmed);
    case 'ean8':
      return encodeEan8(trimmed);
    case 'upca':
      return encodeUpcA(trimmed);
    case 'ean13':
      return encodeEan13(trimmed);
    case 'itf14':
      return encodeItf14(trimmed);
    case 'code128_16':
      return encodeCode128_16(trimmed);
    case 'code39':
      return encodeCode39(trimmed);
    case 'code128':
      return encodeCode128B(trimmed);
    case 'auto':
    default:
      if (/^\d{8}$/.test(trimmed)) return encodeEan8(trimmed);
      if (/^\d{12,13}$/.test(trimmed)) return encodeEan13(trimmed);
      if (/^\d{14}$/.test(trimmed)) return encodeItf14(trimmed);
      if (/^\d{15,16}$/.test(trimmed)) return encodeCode128_16(trimmed);
      return encodeCode128B(trimmed);
  }
}

function randomDigits(length: number): string {
  const buf = new Uint8Array(length);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < length; i++) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String(buf[i] % 10);
  }
  return out;
}

/**
 * Generates a valid, check-digit-verified barcode or QR payload tailored to the selected format.
 * Uses GS1 in-store prefix '200' for EAN-13 so generated internal codes never collide with retail brands.
 */
export function generateBarcodeNumberForFormat(
  symbology: BarcodeSymbology,
  options?: { seed?: string }
): string {
  switch (symbology) {
    case 'ean8': {
      const body7 = `20${randomDigits(5)}`;
      return `${body7}${computeMod10CheckDigit(body7)}`;
    }
    case 'upca': {
      const body11 = `0${randomDigits(10)}`;
      return `${body11}${computeMod10CheckDigit(body11)}`;
    }
    case 'ean13':
    case 'auto': {
      const body12 = `200${randomDigits(9)}`;
      return `${body12}${computeMod10CheckDigit(body12)}`;
    }
    case 'itf14': {
      const body13 = `1${randomDigits(12)}`;
      return `${body13}${computeMod10CheckDigit(body13)}`;
    }
    case 'code128_16': {
      const body15 = `20${randomDigits(13)}`;
      return `${body15}${computeMod10CheckDigit(body15)}`;
    }
    case 'code39':
      return `POS-${randomDigits(6)}`;
    case 'code128':
      return `SKU-${randomDigits(8)}`;
    case 'qr': {
      const cleanSeed = options?.seed?.trim();
      if (cleanSeed) return cleanSeed;
      return `QR-${randomDigits(10)}`;
    }
  }
}

/**
 * Converts a binary bar module string ('1'/'0') into contiguous black bar runs
 * [startModuleIndex, moduleSpanWidth] for crisp SVG and vector PDF rendering.
 */
export function getBarcodeBarRuns(modules: string): Array<{ x: number; w: number }> {
  const runs: Array<{ x: number; w: number }> = [];
  let i = 0;
  while (i < modules.length) {
    if (modules[i] === '1') {
      const start = i;
      while (i < modules.length && modules[i] === '1') {
        i += 1;
      }
      runs.push({ x: start, w: i - start });
    } else {
      i += 1;
    }
  }
  return runs;
}
