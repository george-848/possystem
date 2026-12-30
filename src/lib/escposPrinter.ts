import { formatDateTime, formatMoney } from './money';
import {
  formatPaymentMethodLabel,
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
} from './paymentBreakdown';
import { PLATFORM_RECEIPT_ATTRIBUTION } from './receiptConfig';
import type { Branch, Organization, Sale, SaleItem, SystemSettings } from '../types/pos';

export type ThermalWidth = '58mm' | '80mm';

export const ESC_INIT = new Uint8Array([0x1b, 0x40]);
export const ESC_ALIGN_LEFT = new Uint8Array([0x1b, 0x61, 0x00]);
export const ESC_ALIGN_CENTER = new Uint8Array([0x1b, 0x61, 0x01]);
export const ESC_BOLD_ON = new Uint8Array([0x1b, 0x45, 0x01]);
export const ESC_BOLD_OFF = new Uint8Array([0x1b, 0x45, 0x00]);
export const ESC_PARTIAL_CUT = new Uint8Array([0x1d, 0x56, 0x42, 0x00]);
/** Standard RJ11 Pin-2 cash drawer kick pulse (ESC p 0 25 250) */
export const CASH_DRAWER_KICK_COMMAND = new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);

interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable?: WritableStream<Uint8Array>;
}

interface UsbDeviceLike {
  configuration: {
    configurationValue: number;
    interfaces: Array<{
      interfaceNumber: number;
      alternate: {
        endpoints: Array<{ direction: string; endpointNumber: number }>;
      };
    }>;
  } | null;
  open(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<{ status: string }>;
  close(): Promise<void>;
}

interface NavigatorWithHardware extends Navigator {
  serial?: {
    requestPort(): Promise<SerialPortLike>;
    getPorts(): Promise<SerialPortLike[]>;
  };
  usb?: {
    requestDevice(options: { filters: Array<{ classCode?: number }> }): Promise<UsbDeviceLike>;
    getDevices(): Promise<UsbDeviceLike[]>;
  };
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function isWebUsbSupported(): boolean {
  return typeof navigator !== 'undefined' && 'usb' in navigator;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function encodeAsciiLine(text: string): Uint8Array {
  const sanitized = `${text}\n`.replace(/[^\x20-\x7e\n]/g, (ch) => {
    if (ch === '₵') return 'GHS';
    if (ch === '€') return 'EUR';
    if (ch === '£') return 'GBP';
    if (ch === '·') return '-';
    return ' ';
  });
  const encoder = new TextEncoder();
  return encoder.encode(sanitized);
}

function padTwoColumns(left: string, right: string, width: number): string {
  const cleanLeft = left.trim();
  const cleanRight = right.trim();
  if (cleanLeft.length + cleanRight.length + 1 <= width) {
    const spaces = width - cleanLeft.length - cleanRight.length;
    return `${cleanLeft}${' '.repeat(spaces)}${cleanRight}`;
  }
  const maxLeft = Math.max(4, width - cleanRight.length - 1);
  return `${cleanLeft.slice(0, maxLeft)} ${cleanRight}`;
}

export function formatEscPosReceiptLines(params: {
  organization: Organization;
  branch?: Branch | null;
  settings?: SystemSettings | null;
  sale: Sale;
  items: SaleItem[];
  width?: ThermalWidth;
  showPlatformAttribution?: boolean;
}): { headerLines: string[]; bodyLines: string[]; footerLines: string[]; cols: number } {
  const cols = params.width === '58mm' ? 32 : 48;
  const divider = '-'.repeat(cols);
  const sym = params.organization.currencySymbol || 'GHS ';
  const money = (minor: number) => formatMoney(minor, sym).replace(/GH₵/g, 'GHS ');

  const headerLines: string[] = [params.organization.businessName.slice(0, cols)];
  if (params.branch) {
    headerLines.push(params.branch.branchName.slice(0, cols));
    if (params.branch.address) headerLines.push(params.branch.address.slice(0, cols));
    if (params.branch.contactNumber) headerLines.push(`Tel: ${params.branch.contactNumber}`.slice(0, cols));
  }
  if (params.settings?.receiptHeader) {
    headerLines.push(params.settings.receiptHeader.slice(0, cols));
  }

  const bodyLines: string[] = [
    divider,
    padTwoColumns('Receipt:', params.sale.transactionNumber, cols),
    padTwoColumns('Date:', formatDateTime(params.sale.createdAt).slice(0, cols - 6), cols),
    padTwoColumns('Cashier:', (params.sale.cashierName || 'Staff').slice(0, cols - 9), cols),
  ];
  if (params.sale.customerName) {
    bodyLines.push(padTwoColumns('Customer:', params.sale.customerName.slice(0, cols - 10), cols));
  }
  bodyLines.push(divider);

  for (const item of params.items) {
    const unitLabel = item.unitCode ? item.unitCode.trim().toLowerCase() : '';
    const qtyPrice = `${item.quantity}${unitLabel} x ${money(item.unitPriceMinor)}`;
    const right = money(item.lineTotalMinor);
    const cleanName = item.productName.trim();
    const leftCombined = `${cleanName} ${qtyPrice}`;
    if (leftCombined.length + 1 + right.length <= cols) {
      bodyLines.push(padTwoColumns(leftCombined, right, cols));
    } else {
      for (let i = 0; i < Math.max(1, cleanName.length); i += cols) {
        bodyLines.push(cleanName.slice(i, i + cols));
      }
      bodyLines.push(padTwoColumns(qtyPrice, right, cols));
    }
  }

  bodyLines.push(divider);
  bodyLines.push(padTwoColumns('Subtotal', money(params.sale.subtotalMinor), cols));
  if (params.sale.discountMinor > 0) {
    bodyLines.push(padTwoColumns('Discount', `-${money(params.sale.discountMinor)}`, cols));
  }
  if ((params.sale.promoDiscountMinor || 0) > 0) {
    bodyLines.push(
      padTwoColumns(
        `Promo (${params.sale.promoCode || 'CODE'})`,
        `-${money(params.sale.promoDiscountMinor || 0)}`,
        cols
      )
    );
  }
  if ((params.sale.loyaltyDiscountMinor || 0) > 0) {
    bodyLines.push(
      padTwoColumns('Loyalty Redeemed', `-${money(params.sale.loyaltyDiscountMinor || 0)}`, cols)
    );
  }
  bodyLines.push(
    padTwoColumns(
      `Tax (${params.organization.taxLabel || 'VAT'})`,
      money(params.sale.taxMinor),
      cols
    )
  );
  bodyLines.push(divider);
  bodyLines.push(padTwoColumns('TOTAL', money(params.sale.totalMinor), cols));
  bodyLines.push(
    padTwoColumns(
      'Method',
      formatSalePaymentSummary(params.sale, undefined, {
        uppercase: true,
        includeSplitPrefix: true,
      }).slice(0, Math.max(12, cols - 8)),
      cols
    )
  );
  const escBreakdown = getSalePaymentBreakdown(params.sale);
  if (escBreakdown.length > 1) {
    for (const entry of escBreakdown) {
      if (entry.method === 'credit') continue;
      const refLabel = entry.reference ? ` (${entry.reference})` : '';
      bodyLines.push(
        padTwoColumns(
          `  ${formatPaymentMethodLabel(entry.method)}${refLabel}`,
          money(entry.amountMinor),
          cols
        )
      );
    }
  } else if ((params.sale.giftCardUsedMinor || 0) > 0) {
    bodyLines.push(
      padTwoColumns(
        `Gift Card (${params.sale.giftCardCode || 'GC'})`,
        money(params.sale.giftCardUsedMinor || 0),
        cols
      )
    );
  }
  if (params.sale.amountTenderedMinor !== undefined) {
    bodyLines.push(padTwoColumns('Tendered', money(params.sale.amountTenderedMinor), cols));
    bodyLines.push(padTwoColumns('Change', money(params.sale.changeMinor || 0), cols));
  }
  if ((params.sale.creditBalanceMinor || 0) > 0) {
    bodyLines.push(padTwoColumns('Balance Due', money(params.sale.creditBalanceMinor || 0), cols));
  }

  const footerLines: string[] = [divider];
  if (params.settings?.returnPolicy) {
    footerLines.push(params.settings.returnPolicy.slice(0, cols));
  }
  footerLines.push((params.settings?.receiptFooter || 'Thank you for shopping with us!').slice(0, cols));
  if (params.showPlatformAttribution) {
    const attributionLine =
      cols <= 32
        ? PLATFORM_RECEIPT_ATTRIBUTION.replace(' · ', '-')
        : PLATFORM_RECEIPT_ATTRIBUTION.replace('·', '-');
    footerLines.push(attributionLine.slice(0, cols));
  }

  return { headerLines, bodyLines, footerLines, cols };
}

export function buildEscPosReceiptBytes(params: {
  organization: Organization;
  branch?: Branch | null;
  settings?: SystemSettings | null;
  sale: Sale;
  items: SaleItem[];
  width?: ThermalWidth;
  openDrawer?: boolean;
  showPlatformAttribution?: boolean;
}): Uint8Array {
  const { headerLines, bodyLines, footerLines } = formatEscPosReceiptLines(params);
  const chunks: Uint8Array[] = [ESC_INIT, ESC_ALIGN_CENTER, ESC_BOLD_ON];

  headerLines.forEach((line, idx) => {
    chunks.push(encodeAsciiLine(line));
    if (idx === 0) chunks.push(ESC_BOLD_OFF);
  });

  chunks.push(ESC_ALIGN_LEFT);
  for (const line of bodyLines) {
    chunks.push(encodeAsciiLine(line));
  }

  chunks.push(ESC_ALIGN_CENTER);
  for (const line of footerLines) {
    chunks.push(encodeAsciiLine(line));
  }

  chunks.push(encodeAsciiLine('\n\n'));
  chunks.push(ESC_PARTIAL_CUT);
  if (params.openDrawer) {
    chunks.push(CASH_DRAWER_KICK_COMMAND);
  }

  return concatBytes(chunks);
}

async function sendBytesOverWebSerial(bytes: Uint8Array, baudRate = 9600): Promise<void> {
  const nav = navigator as NavigatorWithHardware;
  if (!nav.serial) {
    throw new Error('Web Serial is not supported in this browser. Use Chrome or Edge on desktop.');
  }
  const existingPorts = await nav.serial.getPorts().catch(() => []);
  const port = existingPorts[0] || (await nav.serial.requestPort());
  await port.open({ baudRate });
  try {
    if (!port.writable) throw new Error('Selected serial printer port is not writable.');
    const writer = port.writable.getWriter();
    try {
      await writer.write(bytes);
    } finally {
      writer.releaseLock();
    }
  } finally {
    await port.close().catch(() => {});
  }
}

async function sendBytesOverWebUsb(bytes: Uint8Array): Promise<void> {
  const nav = navigator as NavigatorWithHardware;
  if (!nav.usb) {
    throw new Error('WebUSB is not supported in this browser. Use Chrome or Edge on desktop.');
  }
  const devices = await nav.usb.getDevices().catch(() => []);
  const device =
    devices[0] ||
    (await nav.usb.requestDevice({
      filters: [{ classCode: 7 }], // USB Printer class
    }));
  await device.open();
  try {
    if (!device.configuration) {
      await device.selectConfiguration(1);
    }
    const iface = device.configuration?.interfaces[0];
    if (!iface) throw new Error('No USB printer interface detected.');
    await device.claimInterface(iface.interfaceNumber);
    const outEp = iface.alternate.endpoints.find((ep) => ep.direction === 'out');
    if (!outEp) throw new Error('USB printer OUT endpoint not found.');
    await device.transferOut(outEp.endpointNumber, new Uint8Array(bytes));
  } finally {
    await device.close().catch(() => {});
  }
}

export async function dispatchEscPosBytes(
  bytes: Uint8Array,
  transport: 'serial' | 'usb'
): Promise<void> {
  if (transport === 'serial') {
    await sendBytesOverWebSerial(bytes);
  } else {
    await sendBytesOverWebUsb(bytes);
  }
}

export async function printEscPosReceipt(params: {
  organization: Organization;
  branch?: Branch | null;
  settings?: SystemSettings | null;
  sale: Sale;
  items: SaleItem[];
  width?: ThermalWidth;
  transport: 'serial' | 'usb';
  openDrawer?: boolean;
  showPlatformAttribution?: boolean;
}): Promise<void> {
  const bytes = buildEscPosReceiptBytes(params);
  await dispatchEscPosBytes(bytes, params.transport);
}

export async function openCashDrawerEscPos(transport: 'serial' | 'usb'): Promise<void> {
  const payload = concatBytes([ESC_INIT, CASH_DRAWER_KICK_COMMAND]);
  await dispatchEscPosBytes(payload, transport);
}

/** Build raw ESC/POS bytes from pre-formatted ticket/receipt lines (used for Kitchen/Bar chits & test prints) */
export function buildEscPosLinesBytes(params: {
  lines: string[];
  boldHeaderCount?: number;
  copies?: number;
}): Uint8Array {
  const copies = Math.min(5, Math.max(1, Math.round(params.copies || 1)));
  const boldCount = params.boldHeaderCount ?? 3;
  const chunks: Uint8Array[] = [];

  for (let c = 0; c < copies; c += 1) {
    chunks.push(ESC_INIT, ESC_ALIGN_LEFT);
    params.lines.forEach((line, idx) => {
      if (idx < boldCount) chunks.push(ESC_BOLD_ON);
      chunks.push(encodeAsciiLine(line));
      if (idx < boldCount) chunks.push(ESC_BOLD_OFF);
    });
    chunks.push(encodeAsciiLine('\n\n\n'));
    chunks.push(ESC_PARTIAL_CUT);
  }

  return concatBytes(chunks);
}

export async function printEscPosLines(params: {
  lines: string[];
  transport: 'serial' | 'usb';
  boldHeaderCount?: number;
  copies?: number;
}): Promise<void> {
  const bytes = buildEscPosLinesBytes(params);
  await dispatchEscPosBytes(bytes, params.transport);
}

/** Print pre-formatted monospace ticket lines through a hidden iframe using the browser print dialog */
export function printLinesViaBrowser(params: {
  title: string;
  lines: string[];
  width?: ThermalWidth;
}): void {
  if (typeof document === 'undefined') return;
  const mm = params.width === '58mm' ? '58mm' : '80mm';
  const safeTitle = params.title.replace(/[<>&"]/g, '');
  const escapedText = params.lines
    .map((line) =>
      line
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
    )
    .join('\n');

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(`<!doctype html><html><head><title>${safeTitle}</title>
<style>
  @page { size: ${mm} auto; margin: 2mm; }
  body { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; line-height: 1.35; margin: 0; padding: 2mm; white-space: pre-wrap; color: #000; }
</style></head><body><pre style="margin:0;font-family:inherit;white-space:pre-wrap;">${escapedText}</pre></body></html>`);
  doc.close();

  const win = iframe.contentWindow;
  setTimeout(() => {
    try {
      win?.focus();
      win?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  }, 150);
}

