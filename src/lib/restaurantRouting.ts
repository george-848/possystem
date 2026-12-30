import { formatDateTime } from './money';
import {
  formatPaymentMethodLabel,
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
} from './paymentBreakdown';
import { PLATFORM_RECEIPT_ATTRIBUTION } from './receiptConfig';
import type {
  InventoryLocation,
  OrderTicket,
  OrderTicketItem,
  OrderTicketType,
  PrinterStation,
  Product,
  RestaurantOrderType,
  Sale,
  SaleItem,
  StationType,
  SystemSettings,
} from '../types/pos';
import type { ThermalWidth } from './escposPrinter';

export function isRestaurantModuleEnabled(settings?: SystemSettings | null): boolean {
  return Boolean(settings?.restaurantModuleEnabled);
}

export function isRestaurantKdsActive(settings?: SystemSettings | null): boolean {
  return Boolean(settings?.restaurantModuleEnabled && settings?.restaurantKdsEnabled);
}

export function isRestaurantPrinterRoutingActive(settings?: SystemSettings | null): boolean {
  return Boolean(settings?.restaurantModuleEnabled && settings?.restaurantPrinterRoutingEnabled);
}

export function isRestaurantOrderDetailsActive(settings?: SystemSettings | null): boolean {
  return Boolean(settings?.restaurantModuleEnabled && settings?.restaurantOrderDetailsEnabled);
}

export function getKdsWarningMinutes(settings?: SystemSettings | null): number {
  const raw = Number(settings?.restaurantKdsWarningMinutes);
  if (!Number.isFinite(raw) || raw < 1) return 10;
  return Math.min(120, Math.round(raw));
}

export function getOrderTypeLabel(orderType?: RestaurantOrderType): string {
  if (orderType === 'dine_in') return 'DINE-IN';
  if (orderType === 'takeaway') return 'TAKEAWAY';
  if (orderType === 'delivery') return 'DELIVERY';
  return 'COUNTER';
}

export function getStationTypeLabel(stationType: StationType): string {
  switch (stationType) {
    case 'kitchen':
      return 'KITCHEN';
    case 'bar':
      return 'BAR';
    case 'prep':
      return 'PREP';
    case 'cashier':
      return 'CASHIER';
    default:
      return 'STATION';
  }
}

export function getStationPrefix(stationType: StationType, ticketType: OrderTicketType): string {
  if (ticketType === 'void') return 'V';
  switch (stationType) {
    case 'kitchen':
      return 'K';
    case 'bar':
      return 'B';
    case 'prep':
      return 'P';
    default:
      return 'C';
  }
}

/** Infer a sensible station type when location.stationType hasn't been explicitly set */
export function inferStationTypeFromLocation(location?: InventoryLocation | null): StationType {
  if (location?.stationType) return location.stationType;
  const label = `${location?.name || ''} ${location?.customTypeName || ''}`.toLowerCase();
  if (/\b(kitchen|grill|cook|bakery|oven|pizza|chef)\b/.test(label)) return 'kitchen';
  if (/\b(bar|drink|beverage|pub|lounge|cocktail|coffee|cafe|juice)\b/.test(label)) return 'bar';
  if (/\b(prep|station|counter|expo)\b/.test(label)) return 'prep';
  return 'cashier';
}

/**
 * Determine which branch location/station a line item routes to for KDS/printing.
 * Order of precedence: explicit line prepLocationId -> product.prepLocationId -> line locationId -> sale fallback locationId.
 */
export function resolveItemRoutingLocationId(
  item: Pick<SaleItem, 'locationId' | 'prepLocationId'>,
  product?: Pick<Product, 'prepLocationId'> | null,
  fallbackLocationId?: string
): string {
  return (
    item.prepLocationId?.trim() ||
    product?.prepLocationId?.trim() ||
    item.locationId?.trim() ||
    fallbackLocationId?.trim() ||
    ''
  );
}

/** Find active printers in the branch assigned to a specific location */
export function findPrintersForLocation(
  printers: PrinterStation[],
  branchId: string,
  locationId: string,
  options?: { includeFullReceiptCashier?: boolean }
): PrinterStation[] {
  return printers.filter((p) => {
    if (p.branchId !== branchId || p.status !== 'active') return false;
    if (p.assignedLocationIds.includes(locationId)) {
      if (p.printFullReceipt && !options?.includeFullReceiptCashier) return false;
      return true;
    }
    return false;
  });
}

/** Format a compact, price-free kitchen / bar station ticket for thermal printers */
export function formatStationTicketLines(params: {
  stationLabel: string;
  ticketNumber: string;
  transactionNumber: string;
  ticketType: OrderTicketType;
  orderType?: RestaurantOrderType;
  tableNumber?: string;
  orderNote?: string;
  cashierName?: string;
  customerName?: string;
  items: OrderTicketItem[];
  createdAt?: unknown;
  width?: ThermalWidth;
}): string[] {
  const cols = params.width === '58mm' ? 32 : 48;
  const divider = '-'.repeat(cols);
  const dblDivider = '='.repeat(cols);
  const lines: string[] = [];

  if (params.ticketType === 'void') {
    lines.push(dblDivider);
    lines.push(`*** VOID / CANCEL - ${params.stationLabel.toUpperCase()} ***`.slice(0, cols));
    lines.push(dblDivider);
  } else {
    lines.push(dblDivider);
    lines.push(`${params.stationLabel.toUpperCase()} ORDER TICKET`.slice(0, cols));
    lines.push(dblDivider);
  }

  lines.push(`Ticket: ${params.ticketNumber}  Order: ${params.transactionNumber}`.slice(0, cols));
  lines.push(`Type:   ${getOrderTypeLabel(params.orderType)}${params.tableNumber ? `  |  TABLE ${params.tableNumber}` : ''}`.slice(0, cols));
  lines.push(`Time:   ${formatDateTime(params.createdAt || new Date())}`.slice(0, cols));
  if (params.cashierName) {
    lines.push(`Staff:  ${params.cashierName}`.slice(0, cols));
  }
  if (params.customerName) {
    lines.push(`Guest:  ${params.customerName}`.slice(0, cols));
  }
  if (params.orderNote) {
    lines.push(divider);
    lines.push(`ORDER NOTE: ${params.orderNote}`.slice(0, cols));
  }

  lines.push(divider);
  for (const item of params.items) {
    const unitPart = item.unitCode ? ` ${item.unitCode}` : '';
    const prefix = params.ticketType === 'void' ? 'VOID ' : '';
    lines.push(`${prefix}${item.quantity}${unitPart} x ${item.productName}`.slice(0, cols));
    if (item.itemNote) {
      lines.push(`   >> ${item.itemNote}`.slice(0, cols));
    }
  }
  lines.push(divider);
  return lines;
}

export interface PlannedStationTicket {
  locationId: string;
  locationName: string;
  stationType: StationType;
  ticketNumber: string;
  items: OrderTicketItem[];
  matchedPrinters: PrinterStation[];
  shouldCreateKdsTicket: boolean;
}

/**
 * Group sale items by their routed prep/fulfillment location so each station
 * (Kitchen, Bar, Prep) gets only its own items, while cashier printers keep the full receipt.
 */
export function planStationTicketsForSale(params: {
  branchId: string;
  transactionNumber: string;
  saleLocationId?: string;
  items: Array<
    Pick<
      SaleItem,
      'productId' | 'productName' | 'quantity' | 'unitCode' | 'locationId' | 'itemNote' | 'prepLocationId'
    >
  >;
  productsById: Map<string, Product>;
  locations: InventoryLocation[];
  printers: PrinterStation[];
  kdsEnabled: boolean;
  printerRoutingEnabled: boolean;
  ticketType?: OrderTicketType;
}): PlannedStationTicket[] {
  const ticketType: OrderTicketType = params.ticketType || 'order';
  const locById = new Map(
    params.locations.filter((l) => l.branchId === params.branchId).map((l) => [l.locationId, l])
  );
  const grouped = new Map<string, OrderTicketItem[]>();

  for (const item of params.items) {
    const product = params.productsById.get(item.productId);
    const routeLocId = resolveItemRoutingLocationId(item, product, params.saleLocationId);
    if (!routeLocId) continue;

    const list = grouped.get(routeLocId) || [];
    list.push({
      productId: item.productId,
      productName: item.productName,
      quantity: item.quantity,
      ...(item.unitCode ? { unitCode: item.unitCode } : {}),
      ...(item.itemNote ? { itemNote: item.itemNote.trim().slice(0, 240) } : {}),
      locationId: routeLocId,
    });
    grouped.set(routeLocId, list);
  }

  const suffix = params.transactionNumber.replace(/[^a-zA-Z0-9]/g, '').slice(-4) || '0000';
  const plans: PlannedStationTicket[] = [];
  let seq = 0;

  for (const [locationId, ticketItems] of grouped.entries()) {
    const loc = locById.get(locationId);
    const stationType = inferStationTypeFromLocation(loc);
    const matchedPrinters = params.printerRoutingEnabled
      ? findPrintersForLocation(params.printers, params.branchId, locationId)
      : [];

    const hasStationPrinter = matchedPrinters.length > 0;
    const isPrepStation =
      loc?.isKdsEnabled === true ||
      stationType === 'kitchen' ||
      stationType === 'bar' ||
      stationType === 'prep';
    const shouldCreateKdsTicket = params.kdsEnabled && (isPrepStation || hasStationPrinter);

    if (!shouldCreateKdsTicket && !hasStationPrinter) {
      continue;
    }

    seq += 1;
    const prefix = getStationPrefix(stationType, ticketType);
    const ticketNumber = seq === 1 ? `${prefix}-${suffix}` : `${prefix}-${suffix}-${seq}`;

    plans.push({
      locationId,
      locationName: loc?.name || getStationTypeLabel(stationType),
      stationType,
      ticketNumber,
      items: ticketItems,
      matchedPrinters,
      shouldCreateKdsTicket,
    });
  }

  return plans;
}

export function buildTicketLinesFromTicket(ticket: OrderTicket, width: ThermalWidth): string[] {
  return formatStationTicketLines({
    stationLabel: ticket.locationName || getStationTypeLabel(ticket.stationType),
    ticketNumber: ticket.ticketNumber,
    transactionNumber: ticket.transactionNumber,
    ticketType: ticket.ticketType,
    orderType: ticket.orderType,
    tableNumber: ticket.tableNumber,
    orderNote: ticket.orderNote,
    cashierName: ticket.cashierName,
    customerName: ticket.customerName,
    items: ticket.items,
    createdAt: ticket.createdAt,
    width,
  });
}

export function buildReceiptSummaryLinesForQueue(params: {
  businessName: string;
  branchName?: string;
  sale: Pick<Sale, 'transactionNumber' | 'cashierName' | 'customerName' | 'orderType' | 'tableNumber' | 'orderNote' | 'totalMinor' | 'paymentMethod' | 'paymentBreakdown' | 'storeCreditUsedMinor' | 'giftCardUsedMinor' | 'giftCardCode' | 'creditBalanceMinor' | 'createdAt'>;
  items: Array<Pick<SaleItem, 'productName' | 'quantity' | 'unitCode' | 'itemNote' | 'lineTotalMinor'>>;
  currencySymbol: string;
  width: ThermalWidth;
  showPlatformAttribution?: boolean;
}): string[] {
  const cols = params.width === '58mm' ? 32 : 48;
  const divider = '-'.repeat(cols);
  const fmt = (minor: number) => `${params.currencySymbol}${(minor / 100).toFixed(2)}`;
  const pad = (left: string, right: string) => {
    const l = left.trim();
    const r = right.trim();
    if (l.length + r.length + 1 <= cols) return `${l}${' '.repeat(cols - l.length - r.length)}${r}`;
    return `${l.slice(0, Math.max(4, cols - r.length - 1))} ${r}`;
  };

  const lines: string[] = [params.businessName.slice(0, cols)];
  if (params.branchName) lines.push(params.branchName.slice(0, cols));
  lines.push(divider);
  lines.push(pad('Receipt:', params.sale.transactionNumber));
  lines.push(pad('Date:', formatDateTime(params.sale.createdAt || new Date()).slice(0, cols - 6)));
  if (params.sale.cashierName) lines.push(pad('Cashier:', params.sale.cashierName));
  if (params.sale.customerName) lines.push(pad('Customer:', params.sale.customerName));
  if (params.sale.orderType) {
    lines.push(
      pad(
        'Order:',
        `${getOrderTypeLabel(params.sale.orderType)}${params.sale.tableNumber ? ` T-${params.sale.tableNumber}` : ''}`
      )
    );
  }
  lines.push(divider);
  for (const item of params.items) {
    const unit = item.unitCode ? item.unitCode.trim().toLowerCase() : '';
    const qtyLabel = `${item.quantity}${unit}`;
    const amtLabel = fmt(item.lineTotalMinor);
    const cleanName = item.productName.trim();
    const leftCombined = `${cleanName} ${qtyLabel}`;
    if (leftCombined.length + 1 + amtLabel.length <= cols) {
      lines.push(pad(leftCombined, amtLabel));
    } else {
      for (let i = 0; i < Math.max(1, cleanName.length); i += cols) {
        lines.push(cleanName.slice(i, i + cols));
      }
      lines.push(pad(qtyLabel, amtLabel));
    }
    if (item.itemNote) lines.push(`  Note: ${item.itemNote}`.slice(0, cols));
  }
  lines.push(divider);
  lines.push(pad('TOTAL', fmt(params.sale.totalMinor)));
  lines.push(
    pad(
      'Method',
      formatSalePaymentSummary(params.sale, undefined, {
        uppercase: true,
        includeSplitPrefix: true,
      })
    )
  );
  const breakdown = getSalePaymentBreakdown(params.sale);
  if (breakdown.length > 1) {
    for (const entry of breakdown) {
      if (entry.method === 'credit') continue;
      const refLabel = entry.reference ? ` (${entry.reference})` : '';
      lines.push(pad(`  ${formatPaymentMethodLabel(entry.method)}${refLabel}`, fmt(entry.amountMinor)));
    }
  }
  if (params.sale.orderNote) {
    lines.push(divider);
    lines.push(`Note: ${params.sale.orderNote}`.slice(0, cols));
  }
  lines.push(divider);
  lines.push('Thank you for your business!'.slice(0, cols));
  if (params.showPlatformAttribution) {
    const attributionLine =
      cols <= 32
        ? PLATFORM_RECEIPT_ATTRIBUTION.replace(' · ', '-')
        : PLATFORM_RECEIPT_ATTRIBUTION.replace('·', '-');
    lines.push(attributionLine.slice(0, cols));
  }
  return lines;
}
