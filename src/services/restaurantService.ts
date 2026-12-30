import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  buildReceiptSummaryLinesForQueue,
  buildTicketLinesFromTicket,
  formatStationTicketLines,
  getStationTypeLabel,
  isRestaurantKdsActive,
  isRestaurantPrinterRoutingActive,
  planStationTicketsForSale,
} from '../lib/restaurantRouting';
import type {
  InventoryLocation,
  OrderTicket,
  OrderTicketStatus,
  PrinterConnectionType,
  PrinterStation,
  PrintJob,
  PrintJobStatus,
  Product,
  RestaurantOrderType,
  Sale,
  SaleItem,
  StationType,
  SystemSettings,
} from '../types/pos';
import { cleanOptional, makeId, recordAuditLog } from './auditService';

export interface SavePrinterStationInput {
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
}

export async function createPrinterStation(input: SavePrinterStationInput): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const printerId = makeId('prt');
  const payload: Record<string, unknown> = {
    printerId,
    organizationId: input.organizationId,
    branchId: input.branchId,
    name: input.name.trim().slice(0, 120),
    stationType: input.stationType,
    width: input.width,
    connectionType: input.connectionType,
    assignedLocationIds: Array.from(new Set(input.assignedLocationIds)).slice(0, 50),
    printFullReceipt: Boolean(input.printFullReceipt),
    copies: Math.min(5, Math.max(1, Math.round(input.copies || 1))),
    status: input.status,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.connectionType === 'network_bridge') {
    if (input.host?.trim()) payload.host = input.host.trim().slice(0, 120);
    payload.port = Math.min(65535, Math.max(1, Math.round(input.port || 9100)));
  }

  try {
    await setDoc(doc(db, 'printers', printerId), cleanOptional(payload));
    void recordAuditLog({
      organizationId: input.organizationId,
      branchId: input.branchId,
      action: 'printer.create',
      resourceType: 'printer',
      resourceId: printerId,
      details: `Added ${input.stationType} printer station "${input.name.trim()}" (${input.connectionType}).`,
    });
    return printerId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `printers/${printerId}`);
    throw error;
  }
}

export async function updatePrinterStation(
  printerId: string,
  organizationId: string,
  branchId: string,
  updates: Partial<Omit<SavePrinterStationInput, 'organizationId' | 'branchId'>>
): Promise<void> {
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.name !== undefined) payload.name = updates.name.trim().slice(0, 120);
  if (updates.stationType !== undefined) payload.stationType = updates.stationType;
  if (updates.width !== undefined) payload.width = updates.width;
  if (updates.connectionType !== undefined) payload.connectionType = updates.connectionType;
  if (updates.assignedLocationIds !== undefined) {
    payload.assignedLocationIds = Array.from(new Set(updates.assignedLocationIds)).slice(0, 50);
  }
  if (updates.printFullReceipt !== undefined) payload.printFullReceipt = Boolean(updates.printFullReceipt);
  if (updates.copies !== undefined) payload.copies = Math.min(5, Math.max(1, Math.round(updates.copies || 1)));
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.host !== undefined) payload.host = updates.host.trim().slice(0, 120);
  if (updates.port !== undefined) {
    payload.port = Math.min(65535, Math.max(1, Math.round(updates.port || 9100)));
  }

  try {
    await updateDoc(doc(db, 'printers', printerId), cleanOptional(payload));
    void recordAuditLog({
      organizationId,
      branchId,
      action: 'printer.update',
      resourceType: 'printer',
      resourceId: printerId,
      details: `Updated printer station ${printerId}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `printers/${printerId}`);
    throw error;
  }
}

export async function deletePrinterStation(
  printerId: string,
  organizationId: string,
  branchId: string,
  printerName: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'printers', printerId));
    void recordAuditLog({
      organizationId,
      branchId,
      action: 'printer.delete',
      resourceType: 'printer',
      resourceId: printerId,
      details: `Removed printer station "${printerName}".`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `printers/${printerId}`);
    throw error;
  }
}

export async function queueTestPrintJob(params: {
  printer: PrinterStation;
  businessName: string;
  branchName?: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const jobId = makeId('pjob');
  const cols = params.printer.width === '58mm' ? 32 : 48;
  const divider = '='.repeat(cols);
  const lines = [
    divider,
    `${params.printer.name} - TEST PRINT`.slice(0, cols),
    divider,
    `Business: ${params.businessName}`.slice(0, cols),
    ...(params.branchName ? [`Branch:   ${params.branchName}`.slice(0, cols)] : []),
    `Station:  ${getStationTypeLabel(params.printer.stationType)}`.slice(0, cols),
    `Width:    ${params.printer.width}`.slice(0, cols),
    `Mode:     ${params.printer.connectionType}`.slice(0, cols),
    ...(params.printer.host
      ? [`Target:   ${params.printer.host}:${params.printer.port || 9100}`.slice(0, cols)]
      : []),
    `Status:   ROUTING TEST OK`.slice(0, cols),
    divider,
  ];

  const docData: Record<string, unknown> = {
    jobId,
    organizationId: params.printer.organizationId,
    branchId: params.printer.branchId,
    printerId: params.printer.printerId,
    printerName: params.printer.name,
    saleId: jobId,
    transactionNumber: 'TEST-PRINT',
    jobType: 'test_print',
    width: params.printer.width,
    connectionType: params.printer.connectionType,
    ...(params.printer.host ? { targetHost: params.printer.host } : {}),
    ...(params.printer.port ? { targetPort: params.printer.port } : {}),
    title: `Test Print - ${params.printer.name}`.slice(0, 160),
    lines,
    copies: 1,
    status: 'queued',
    attempts: 0,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'printJobs', jobId), cleanOptional(docData));
    return jobId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `printJobs/${jobId}`);
    throw error;
  }
}

export async function dispatchStationTicketsAfterSale(params: {
  organizationId: string;
  businessName: string;
  branchId: string;
  branchName?: string;
  currencySymbol: string;
  settings?: SystemSettings | null;
  sale: Pick<
    Sale,
    | 'saleId'
    | 'transactionNumber'
    | 'locationId'
    | 'cashierName'
    | 'customerName'
    | 'orderType'
    | 'tableNumber'
    | 'orderNote'
    | 'totalMinor'
    | 'paymentMethod'
  >;
  items: Array<
    Pick<
      SaleItem,
      | 'productId'
      | 'productName'
      | 'quantity'
      | 'unitCode'
      | 'locationId'
      | 'itemNote'
      | 'prepLocationId'
      | 'lineTotalMinor'
    >
  >;
  products: Product[];
  locations: InventoryLocation[];
  printers: PrinterStation[];
  ticketType?: 'order' | 'void';
  includeFullReceiptPrinters?: boolean;
  showPlatformAttribution?: boolean;
}): Promise<{ ticketsCreated: number; printJobsCreated: number; stationNames: string[] }> {
  const kdsEnabled = isRestaurantKdsActive(params.settings);
  const printerRoutingEnabled = isRestaurantPrinterRoutingActive(params.settings);
  if (!kdsEnabled && !printerRoutingEnabled) {
    return { ticketsCreated: 0, printJobsCreated: 0, stationNames: [] };
  }

  const user = auth.currentUser;
  if (!user) return { ticketsCreated: 0, printJobsCreated: 0, stationNames: [] };

  const productsById = new Map(params.products.map((p) => [p.productId, p]));
  const plans = planStationTicketsForSale({
    branchId: params.branchId,
    transactionNumber: params.sale.transactionNumber,
    saleLocationId: params.sale.locationId,
    items: params.items,
    productsById,
    locations: params.locations,
    printers: params.printers,
    kdsEnabled,
    printerRoutingEnabled,
    ticketType: params.ticketType || 'order',
  });

  const fullReceiptPrinters =
    printerRoutingEnabled && params.includeFullReceiptPrinters !== false && (params.ticketType || 'order') === 'order'
      ? params.printers.filter(
          (p) => p.branchId === params.branchId && p.status === 'active' && Boolean(p.printFullReceipt)
        )
      : [];

  if (plans.length === 0 && fullReceiptPrinters.length === 0) {
    return { ticketsCreated: 0, printJobsCreated: 0, stationNames: [] };
  }

  const batch = writeBatch(db);
  let ticketsCreated = 0;
  let printJobsCreated = 0;
  const stationNames: string[] = [];

  for (const plan of plans) {
    const ticketId = makeId('tkt');
    stationNames.push(plan.locationName);

    if (plan.shouldCreateKdsTicket) {
      const ticketData: Record<string, unknown> = {
        ticketId,
        ticketNumber: plan.ticketNumber,
        organizationId: params.organizationId,
        branchId: params.branchId,
        locationId: plan.locationId,
        locationName: plan.locationName.slice(0, 160),
        stationType: plan.stationType,
        saleId: params.sale.saleId,
        transactionNumber: params.sale.transactionNumber.slice(0, 64),
        ticketType: params.ticketType || 'order',
        ...(params.sale.orderType ? { orderType: params.sale.orderType } : {}),
        ...(params.sale.tableNumber ? { tableNumber: params.sale.tableNumber.slice(0, 40) } : {}),
        ...(params.sale.orderNote ? { orderNote: params.sale.orderNote.slice(0, 300) } : {}),
        ...(params.sale.cashierName ? { cashierName: params.sale.cashierName.slice(0, 160) } : {}),
        ...(params.sale.customerName ? { customerName: params.sale.customerName.slice(0, 160) } : {}),
        items: plan.items.slice(0, 100),
        status: params.ticketType === 'void' ? 'cancelled' : 'pending',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'orderTickets', ticketId), cleanOptional(ticketData));
      ticketsCreated += 1;
    }

    for (const printer of plan.matchedPrinters) {
      const jobId = makeId('pjob');
      const lines = formatStationTicketLines({
        stationLabel: plan.locationName,
        ticketNumber: plan.ticketNumber,
        transactionNumber: params.sale.transactionNumber,
        ticketType: params.ticketType || 'order',
        orderType: params.sale.orderType as RestaurantOrderType | undefined,
        tableNumber: params.sale.tableNumber,
        orderNote: params.sale.orderNote,
        cashierName: params.sale.cashierName,
        customerName: params.sale.customerName,
        items: plan.items,
        width: printer.width,
      });
      const jobData: Record<string, unknown> = {
        jobId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        printerId: printer.printerId,
        printerName: printer.name.slice(0, 120),
        ...(plan.shouldCreateKdsTicket ? { ticketId } : {}),
        saleId: params.sale.saleId,
        transactionNumber: params.sale.transactionNumber.slice(0, 64),
        jobType: (params.ticketType || 'order') === 'void' ? 'void_ticket' : 'station_ticket',
        width: printer.width,
        connectionType: printer.connectionType,
        ...(printer.host ? { targetHost: printer.host.slice(0, 120) } : {}),
        ...(printer.port ? { targetPort: printer.port } : {}),
        title: `${plan.ticketNumber} - ${plan.locationName}`.slice(0, 160),
        lines: lines.slice(0, 200),
        copies: Math.min(5, Math.max(1, Math.round(printer.copies || 1))),
        status: 'queued',
        attempts: 0,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'printJobs', jobId), cleanOptional(jobData));
      printJobsCreated += 1;
    }
  }

  for (const printer of fullReceiptPrinters) {
    const jobId = makeId('pjob');
    const lines = buildReceiptSummaryLinesForQueue({
      businessName: params.businessName,
      branchName: params.branchName,
      sale: params.sale,
      items: params.items,
      currencySymbol: params.currencySymbol,
      width: printer.width,
      showPlatformAttribution: params.showPlatformAttribution,
    });
    const jobData: Record<string, unknown> = {
      jobId,
      organizationId: params.organizationId,
      branchId: params.branchId,
      printerId: printer.printerId,
      printerName: printer.name.slice(0, 120),
      saleId: params.sale.saleId,
      transactionNumber: params.sale.transactionNumber.slice(0, 64),
      jobType: 'customer_receipt',
      width: printer.width,
      connectionType: printer.connectionType,
      ...(printer.host ? { targetHost: printer.host.slice(0, 120) } : {}),
      ...(printer.port ? { targetPort: printer.port } : {}),
      title: `Receipt ${params.sale.transactionNumber}`.slice(0, 160),
      lines: lines.slice(0, 200),
      copies: Math.min(5, Math.max(1, Math.round(printer.copies || 1))),
      status: 'queued',
      attempts: 0,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    batch.set(doc(db, 'printJobs', jobId), cleanOptional(jobData));
    printJobsCreated += 1;
  }

  try {
    await batch.commit();
    return { ticketsCreated, printJobsCreated, stationNames };
  } catch (error) {
    console.warn('Station ticket dispatch warning:', error);
    return { ticketsCreated: 0, printJobsCreated: 0, stationNames: [] };
  }
}

export async function updateOrderTicketStatus(
  ticketId: string,
  status: OrderTicketStatus
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  try {
    await updateDoc(doc(db, 'orderTickets', ticketId), {
      status,
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orderTickets/${ticketId}`);
    throw error;
  }
}

export async function reprintOrderTicket(params: {
  ticket: OrderTicket;
  printers: PrinterStation[];
}): Promise<number> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');

  const matched = params.printers.filter(
    (p) =>
      p.branchId === params.ticket.branchId &&
      p.status === 'active' &&
      p.assignedLocationIds.includes(params.ticket.locationId) &&
      !p.printFullReceipt
  );

  if (matched.length === 0) return 0;

  const batch = writeBatch(db);
  for (const printer of matched) {
    const jobId = makeId('pjob');
    const lines = buildTicketLinesFromTicket(params.ticket, printer.width);
    batch.set(
      doc(db, 'printJobs', jobId),
      cleanOptional({
        jobId,
        organizationId: params.ticket.organizationId,
        branchId: params.ticket.branchId,
        printerId: printer.printerId,
        printerName: printer.name.slice(0, 120),
        ticketId: params.ticket.ticketId,
        saleId: params.ticket.saleId,
        transactionNumber: params.ticket.transactionNumber.slice(0, 64),
        jobType: params.ticket.ticketType === 'void' ? 'void_ticket' : 'station_ticket',
        width: printer.width,
        connectionType: printer.connectionType,
        ...(printer.host ? { targetHost: printer.host.slice(0, 120) } : {}),
        ...(printer.port ? { targetPort: printer.port } : {}),
        title: `REPRINT ${params.ticket.ticketNumber} - ${params.ticket.locationName}`.slice(0, 160),
        lines: lines.slice(0, 200),
        copies: 1,
        status: 'queued',
        attempts: 0,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }
  await batch.commit();
  return matched.length;
}

export async function updatePrintJobStatus(
  jobId: string,
  status: PrintJobStatus,
  attempts: number,
  lastError?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'printJobs', jobId), cleanOptional({
      status,
      attempts: Math.min(20, Math.max(0, Math.round(attempts))),
      ...(lastError ? { lastError: lastError.slice(0, 400) } : {}),
      updatedAt: serverTimestamp(),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `printJobs/${jobId}`);
    throw error;
  }
}

export type { PrintJob };
