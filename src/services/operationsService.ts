import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { allocateLandedCostMinor } from '../lib/inventoryForecast';
import { getDateKey } from '../lib/money';
import {
  computeWeightedAverageCostMinor,
  convertToBaseQty,
  normalizeProduct,
  normalizeUomCode,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import {
  normalizeProductNameKey,
  resolveDestinationBranchProduct,
} from '../lib/transferLocations';
import {
  getDefaultLocationId,
  getLocationInventoryDocId,
  validateProductLocationAssignment,
} from '../lib/multiLocationInventory';
import type {
  BranchInventory,
  CashDenominationEntry,
  ExpenseApprovalStatus,
  ExpensePaymentSource,
  InventoryLocation,
  PriceTier,
  Product,
  Purchase,
  PurchaseItem,
  SinglePaymentMethod,
  StockTransfer,
  Supplier,
  TransferItem,
} from '../types/pos';
import { cleanOptional, createNotification, makeId, recordAuditLog } from './auditService';
import { enforceServerEntitlement } from './saasService';

function addDaysToDateKey(dateKey: string, days: number): string {
  const safeDays = Math.max(0, Math.round(days));
  const [y, m, d] = dateKey.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + safeDays);
  return dt.toISOString().slice(0, 10);
}

// ============================================================================
// CUSTOMERS
// ============================================================================
export async function createCustomer(
  organizationId: string,
  branchId: string,
  data: {
    fullName: string;
    phone?: string;
    email?: string;
    address?: string;
    priceTier?: PriceTier;
    creditLimitMinor?: number;
  }
): Promise<string> {
  const customerId = makeId('cus');
  const path = `customers/${customerId}`;
  try {
    await setDoc(
      doc(db, 'customers', customerId),
      cleanOptional({
        customerId,
        organizationId,
        branchId,
        fullName: data.fullName.trim(),
        phone: data.phone?.trim(),
        email: data.email?.trim(),
        address: data.address?.trim(),
        priceTier: data.priceTier || 'retail',
        loyaltyPoints: 0,
        storeCreditMinor: 0,
        creditLimitMinor: Math.max(0, Math.round(data.creditLimitMinor || 0)),
        creditBalanceMinor: 0,
        totalPurchasesMinor: 0,
        transactionCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    void recordAuditLog({
      organizationId,
      branchId,
      action: 'customer.create',
      resourceType: 'customer',
      resourceId: customerId,
      details: `Registered customer ${data.fullName}`,
    });
    return customerId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomer(
  customerId: string,
  organizationId: string,
  updates: {
    fullName: string;
    phone?: string;
    email?: string;
    address?: string;
    priceTier?: PriceTier;
    creditLimitMinor?: number;
  }
): Promise<void> {
  const path = `customers/${customerId}`;
  try {
    await updateDoc(doc(db, 'customers', customerId), {
      fullName: updates.fullName.trim(),
      phone: updates.phone?.trim() || '',
      email: updates.email?.trim() || '',
      address: updates.address?.trim() || '',
      priceTier: updates.priceTier || 'retail',
      creditLimitMinor: Math.max(0, Math.round(updates.creditLimitMinor || 0)),
      updatedAt: serverTimestamp(),
    });
    void recordAuditLog({
      organizationId,
      action: 'customer.update',
      resourceType: 'customer',
      resourceId: customerId,
      details: `Updated customer ${updates.fullName}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordCustomerCreditPayment(params: {
  organizationId: string;
  branchId: string;
  customerId: string;
  customerName: string;
  amountMinor: number;
  paymentMethod: SinglePaymentMethod;
  reference?: string;
  notes?: string;
  cashSessionId?: string;
}): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const safeAmount = Math.max(0, Math.round(params.amountMinor));
  if (safeAmount <= 0) throw new Error('Repayment amount must be greater than zero.');

  const creditPaymentId = makeId('ccp');
  const path = `customerCreditPayments/${creditPaymentId}`;

  try {
    await runTransaction(db, async (tx) => {
      const custRef = doc(db, 'customers', params.customerId);
      const sessionRef =
        params.paymentMethod === 'cash' && params.cashSessionId
          ? doc(db, 'cashSessions', params.cashSessionId)
          : null;

      const [custSnap, sessionSnap] = await Promise.all([
        tx.get(custRef),
        sessionRef ? tx.get(sessionRef) : Promise.resolve(null),
      ]);

      if (!custSnap.exists()) throw new Error('Customer record not found.');
      const cust = custSnap.data();
      const prevDebt = Math.max(0, Number(cust.creditBalanceMinor || 0));
      if (safeAmount > prevDebt) {
        throw new Error('Repayment amount exceeds customer outstanding balance.');
      }

      tx.update(custRef, {
        creditBalanceMinor: prevDebt - safeAmount,
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'customerCreditPayments', creditPaymentId),
        cleanOptional({
          creditPaymentId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          customerId: params.customerId,
          customerName: params.customerName.trim(),
          amountMinor: safeAmount,
          paymentMethod: params.paymentMethod,
          reference: params.reference?.trim() || undefined,
          notes: params.notes?.trim() || undefined,
          cashSessionId:
            sessionSnap && sessionSnap.exists() && sessionSnap.data().status === 'open'
              ? params.cashSessionId
              : undefined,
          collectedBy: currentUser.uid,
          createdAt: serverTimestamp(),
        })
      );

      if (sessionRef && sessionSnap && sessionSnap.exists() && sessionSnap.data().status === 'open') {
        const sData = sessionSnap.data();
        const nextDeposits = Number(sData.cashDepositsMinor || 0) + safeAmount;
        const nextExpected = Number(sData.expectedClosingBalanceMinor || 0) + safeAmount;
        tx.update(sessionRef, {
          cashDepositsMinor: nextDeposits,
          expectedClosingBalanceMinor: nextExpected,
          updatedAt: serverTimestamp(),
        });
        const csTxId = makeId('cstx');
        tx.set(doc(db, 'cashSessions', params.cashSessionId!, 'transactions', csTxId), {
          transactionId: csTxId,
          sessionId: params.cashSessionId!,
          organizationId: params.organizationId,
          branchId: params.branchId,
          type: 'deposit',
          amountMinor: safeAmount,
          referenceId: creditPaymentId,
          notes: `Credit payment from ${params.customerName}`.slice(0, 300),
          performedBy: currentUser.uid,
          createdAt: serverTimestamp(),
        });
      }
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'customer.credit_payment',
      resourceType: 'customerCreditPayment',
      resourceId: creditPaymentId,
      details: `Collected ${safeAmount} minor (${params.paymentMethod}) from ${params.customerName}`,
    });

    return creditPaymentId;
  } catch (error) {
    if (error instanceof Error && error.message.includes('outstanding balance')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================================
// SUPPLIERS
// ============================================================================
export async function createSupplier(
  organizationId: string,
  data: {
    name: string;
    contactPerson?: string;
    phone?: string;
    email?: string;
    address?: string;
    taxId?: string;
  }
): Promise<string> {
  await enforceServerEntitlement({ organizationId, featureKey: 'purchasing' });
  const supplierId = makeId('sup');
  const path = `suppliers/${supplierId}`;
  try {
    await setDoc(
      doc(db, 'suppliers', supplierId),
      cleanOptional({
        supplierId,
        organizationId,
        name: data.name.trim(),
        contactPerson: data.contactPerson?.trim(),
        phone: data.phone?.trim(),
        email: data.email?.trim(),
        address: data.address?.trim(),
        taxId: data.taxId?.trim(),
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    void recordAuditLog({
      organizationId,
      action: 'supplier.create',
      resourceType: 'supplier',
      resourceId: supplierId,
      details: `Created supplier ${data.name}`,
    });
    return supplierId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSupplier(
  supplierId: string,
  organizationId: string,
  updates: Partial<{
    name: string;
    contactPerson: string;
    phone: string;
    email: string;
    address: string;
    taxId: string;
    status: 'active' | 'inactive';
  }>
): Promise<void> {
  const path = `suppliers/${supplierId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if ('name' in updates && updates.name !== undefined) {
    payload.name = updates.name.trim().slice(0, 160);
  }
  if ('contactPerson' in updates) {
    payload.contactPerson = updates.contactPerson?.trim().slice(0, 120) || deleteField();
  }
  if ('phone' in updates) {
    payload.phone = updates.phone?.trim().slice(0, 40) || deleteField();
  }
  if ('email' in updates) {
    payload.email = updates.email?.trim().slice(0, 160) || deleteField();
  }
  if ('address' in updates) {
    payload.address = updates.address?.trim().slice(0, 300) || deleteField();
  }
  if ('taxId' in updates) {
    payload.taxId = updates.taxId?.trim().slice(0, 64) || deleteField();
  }
  if ('status' in updates && updates.status !== undefined) {
    payload.status = updates.status;
  }

  try {
    await updateDoc(doc(db, 'suppliers', supplierId), cleanOptional(payload));
    void recordAuditLog({
      organizationId,
      action: 'supplier.update',
      resourceType: 'supplier',
      resourceId: supplierId,
      details: `Updated supplier ${supplierId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInactiveSupplier(params: {
  supplierId: string;
  organizationId: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `suppliers/${params.supplierId}`;

  const supRef = doc(db, 'suppliers', params.supplierId);
  const supSnap = await getDoc(supRef);
  if (!supSnap.exists()) {
    throw new Error('Supplier record not found.');
  }
  const sup = supSnap.data() as Supplier;
  if (sup.organizationId !== params.organizationId) {
    throw new Error('Supplier does not belong to the active organization.');
  }
  if (sup.status !== 'inactive') {
    throw new Error('Deactivate this supplier before permanently deleting it.');
  }

  const poSnap = await getDocs(
    query(
      collection(db, 'purchases'),
      where('organizationId', '==', params.organizationId),
      where('supplierId', '==', params.supplierId)
    )
  );
  const hasUnpaidBalance = poSnap.docs.some((d) => {
    const po = d.data() as Purchase;
    return po.status !== 'rejected' && Math.max(0, po.totalMinor - po.paidMinor) > 0;
  });
  if (hasUnpaidBalance) {
    throw new Error(
      `Cannot permanently delete "${sup.name}" because they still have an unpaid purchase balance.`
    );
  }

  try {
    await deleteDoc(supRef);
    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'supplier.delete',
      resourceType: 'supplier',
      resourceId: params.supplierId,
      details: `Permanently deleted inactive supplier "${sup.name}"`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// PURCHASES & GOODS RECEIVING
// ============================================================================
async function assertPurchaseProductsMatchLocation(params: {
  organizationId: string;
  branchId: string;
  destinationLocationId?: string;
  destinationLocationName?: string;
  items: Array<{ productId: string; productName: string }>;
}): Promise<void> {
  const targetLocId = (params.destinationLocationId || '').trim();
  if (!targetLocId || params.items.length === 0) return;

  const [productsSnap, locInvSnap, locationsSnap] = await Promise.all([
    getDocs(query(collection(db, 'products'), where('organizationId', '==', params.organizationId))),
    getDocs(
      query(
        collection(db, 'locationInventory'),
        where('organizationId', '==', params.organizationId)
      )
    ),
    getDocs(
      query(
        collection(db, 'inventoryLocations'),
        where('organizationId', '==', params.organizationId)
      )
    ),
  ]);

  const orgProducts = productsSnap.docs.map((d) => d.data() as Product);
  const productById = new Map(orgProducts.map((p) => [p.productId, p]));
  const branchLocInv = locInvSnap.docs
    .map((d) => d.data() as { branchId: string; locationId: string; productId: string; status?: 'active' | 'archived' })
    .filter((row) => row.branchId === params.branchId);
  const branchLocations = locationsSnap.docs
    .map((d) => d.data() as InventoryLocation)
    .filter((l) => l.branchId === params.branchId);

  // If the resolved location ID doesn't exist in this branch (e.g. legacy branch without location docs), skip
  const targetLocExists = branchLocations.some((l) => l.locationId === targetLocId);
  if (!targetLocExists) return;

  for (const item of params.items) {
    const prod = productById.get(item.productId);
    if (prod && !normalizeProduct(prod).trackInventory) continue;
    const check = validateProductLocationAssignment({
      branchId: params.branchId,
      targetLocationId: targetLocId,
      targetLocationName: params.destinationLocationName,
      productId: item.productId,
      productName: prod?.name || item.productName,
      products: orgProducts,
      locationInventory: branchLocInv,
      locations: branchLocations,
    });
    if (!check.allowed) {
      throw new Error(
        check.message ||
          `Product "${prod?.name || item.productName}" already belongs to another location.`
      );
    }
  }
}

export async function createPurchaseOrder(params: {
  organizationId: string;
  branchId: string;
  destinationLocationId?: string;
  destinationLocationName?: string;
  supplierId: string;
  supplierName: string;
  invoiceNumber?: string;
  supplierPaymentTermsDays?: number;
  dueDate?: string;
  submitForApproval: boolean;
  items: Array<{
    productId: string;
    productName: string;
    unitCode?: string;
    unitName?: string;
    conversionFactor?: number;
    quantity: number;
    unitCostMinor: number;
    discountMinor: number;
    taxMinor: number;
  }>;
}): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  if (params.items.length === 0) throw new Error('Add at least one item to purchase order.');
  await enforceServerEntitlement({
    organizationId: params.organizationId,
    featureKey: 'purchasing',
  });

  if (params.destinationLocationId?.trim()) {
    await assertPurchaseProductsMatchLocation({
      organizationId: params.organizationId,
      branchId: params.branchId,
      destinationLocationId: params.destinationLocationId.trim(),
      destinationLocationName: params.destinationLocationName,
      items: params.items.map((i) => ({ productId: i.productId, productName: i.productName })),
    });
  }

  const purchaseId = makeId('po');
  const todayKey = getDateKey();
  const purchaseNumber = `PO-${todayKey.replace(/-/g, '')}-${purchaseId.slice(-5).toUpperCase()}`;
  const path = `purchases/${purchaseId}`;

  const termsDays =
    params.supplierPaymentTermsDays !== undefined && Number.isFinite(params.supplierPaymentTermsDays)
      ? Math.max(0, Math.round(params.supplierPaymentTermsDays))
      : undefined;
  const computedDueDate =
    params.dueDate?.trim() || (termsDays !== undefined ? addDaysToDateKey(todayKey, termsDays) : undefined);

  let subtotalMinor = 0;
  let discountMinor = 0;
  let taxMinor = 0;
  for (const i of params.items) {
    subtotalMinor += Math.round(i.quantity * i.unitCostMinor);
    discountMinor += Math.round(i.discountMinor);
    taxMinor += Math.round(i.taxMinor);
  }
  const totalMinor = Math.max(0, subtotalMinor - discountMinor + taxMinor);

  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'purchases', purchaseId),
      cleanOptional({
        purchaseId,
        purchaseNumber,
        organizationId: params.organizationId,
        branchId: params.branchId,
        destinationLocationId: params.destinationLocationId?.trim() || undefined,
        destinationLocationName: params.destinationLocationName?.trim().slice(0, 160) || undefined,
        supplierId: params.supplierId,
        supplierName: params.supplierName,
        invoiceNumber: params.invoiceNumber?.trim(),
        supplierPaymentTermsDays: termsDays,
        dueDate: computedDueDate,
        subtotalMinor,
        discountMinor,
        taxMinor,
        totalMinor,
        paidMinor: 0,
        status: params.submitForApproval ? 'pending_approval' : 'draft',
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    for (const i of params.items) {
      const itemId = makeId('poi');
      const factor = i.conversionFactor && i.conversionFactor > 0 ? roundStockQty(i.conversionFactor) : 1;
      const qty = roundStockQty(i.quantity);
      const baseQty = convertToBaseQty(qty, factor);
      const lineTotalMinor = Math.max(0, Math.round(qty * i.unitCostMinor) - i.discountMinor + i.taxMinor);
      batch.set(
        doc(db, 'purchases', purchaseId, 'items', itemId),
        cleanOptional({
          itemId,
          purchaseId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          productId: i.productId,
          productName: i.productName,
          unitCode: i.unitCode ? normalizeUomCode(i.unitCode) : undefined,
          unitName: i.unitName?.trim() || undefined,
          conversionFactor: factor,
          baseQuantity: baseQty,
          quantity: qty,
          receivedQuantity: 0,
          unitCostMinor: Math.round(i.unitCostMinor),
          discountMinor: Math.round(i.discountMinor),
          taxMinor: Math.round(i.taxMinor),
          lineTotalMinor,
        })
      );
    }

    await batch.commit();

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'purchase.create',
      resourceType: 'purchase',
      resourceId: purchaseId,
      details: `Created PO ${purchaseNumber} for ${params.supplierName}`,
    });

    return purchaseId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchPurchaseItems(
  purchaseId: string,
  organizationId: string
): Promise<PurchaseItem[]> {
  const path = `purchases/${purchaseId}/items`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'purchases', purchaseId, 'items'),
        where('organizationId', '==', organizationId)
      )
    );
    return snap.docs.map((d) => d.data() as PurchaseItem);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updatePurchaseWorkflow(params: {
  purchaseId: string;
  organizationId: string;
  branchId: string;
  action: 'submit' | 'approve' | 'reject' | 'receive' | 'record_payment';
  paidMinor?: number;
  landedCostMinor?: number;
  destinationLocationId?: string;
  destinationLocationName?: string;
  receivedItems?: Array<{ itemId: string; receiveNowQty: number }>;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `purchases/${params.purchaseId}`;

  if (params.action !== 'receive') {
    try {
      const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (params.action === 'submit') updates.status = 'pending_approval';
      if (params.action === 'approve') {
        updates.status = 'approved';
        updates.approvedBy = currentUser.uid;
      }
      if (params.action === 'reject') {
        updates.status = 'rejected';
        updates.approvedBy = currentUser.uid;
      }
      if (params.action === 'record_payment' && params.paidMinor !== undefined) {
        if (!Number.isFinite(params.paidMinor)) {
          throw new Error('Invalid supplier payment amount.');
        }
        updates.paidMinor = Math.max(0, Math.round(params.paidMinor));
      }
      await updateDoc(doc(db, 'purchases', params.purchaseId), updates);
      void recordAuditLog({
        organizationId: params.organizationId,
        branchId: params.branchId,
        action: `purchase.${params.action}`,
        resourceType: 'purchase',
        resourceId: params.purchaseId,
        details: `Purchase ${params.purchaseId} action: ${params.action}`,
      });
      return;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  // Receive Goods atomically into locationInventory & consolidated branchInventory
  const [poItems, prePoSnap] = await Promise.all([
    fetchPurchaseItems(params.purchaseId, params.organizationId),
    getDoc(doc(db, 'purchases', params.purchaseId)),
  ]);
  const prePoDestLocId = prePoSnap.exists()
    ? String(prePoSnap.data()?.destinationLocationId || '').trim()
    : '';
  const resolvedDestLocId =
    params.destinationLocationId?.trim() || prePoDestLocId || getDefaultLocationId(params.branchId);

  const requestedQtyByItemId = new Map<string, number>();
  const hasExplicitLineQuantities = Array.isArray(params.receivedItems) && params.receivedItems.length > 0;
  if (hasExplicitLineQuantities) {
    for (const entry of params.receivedItems!) {
      requestedQtyByItemId.set(entry.itemId, Math.max(0, roundStockQty(entry.receiveNowQty)));
    }
  }

  const linePlans = poItems.map((item) => {
    const alreadyReceived = Math.max(0, roundStockQty(Number(item.receivedQuantity || 0)));
    const remaining = Math.max(0, roundStockQty(item.quantity - alreadyReceived));
    const requestedNow = hasExplicitLineQuantities
      ? Math.min(remaining, requestedQtyByItemId.get(item.itemId) || 0)
      : remaining;
    return {
      item,
      alreadyReceived,
      remaining,
      receiveNowQty: roundStockQty(requestedNow),
    };
  });

  const totalReceiveNow = linePlans.reduce((s, l) => s + l.receiveNowQty, 0);
  if (totalReceiveNow <= 0) {
    throw new Error('Enter a quantity greater than 0 to receive.');
  }

  await assertPurchaseProductsMatchLocation({
    organizationId: params.organizationId,
    branchId: params.branchId,
    destinationLocationId: resolvedDestLocId,
    destinationLocationName: params.destinationLocationName,
    items: linePlans
      .filter((l) => l.receiveNowQty > 0)
      .map((l) => ({ productId: l.item.productId, productName: l.item.productName })),
  });

  const safeLandedCost = Math.max(0, Math.round(params.landedCostMinor || 0));
  const syntheticReceiveLines = linePlans.map((l) => ({
    ...l.item,
    quantity: l.receiveNowQty,
  }));
  const landedUnitCosts = allocateLandedCostMinor(syntheticReceiveLines, safeLandedCost);

  try {
    let nextPoStatus: 'received' | 'partially_received' = 'received';
    await runTransaction(db, async (tx) => {
      const poRef = doc(db, 'purchases', params.purchaseId);
      const locRef = doc(db, 'inventoryLocations', resolvedDestLocId);
      const poItemRefs = linePlans.map((l) =>
        doc(db, 'purchases', params.purchaseId, 'items', l.item.itemId)
      );
      const invRefs = linePlans.map((l) =>
        doc(db, 'branchInventory', `${params.branchId}_${l.item.productId}`)
      );
      const locInvRefs = linePlans.map((l) =>
        doc(db, 'locationInventory', getLocationInventoryDocId(resolvedDestLocId, l.item.productId))
      );
      const prodRefs = linePlans.map((l) => doc(db, 'products', l.item.productId));

      const [poSnap, locSnap, ...otherSnaps] = await Promise.all([
        tx.get(poRef),
        tx.get(locRef),
        ...poItemRefs.map((r) => tx.get(r)),
        ...invRefs.map((r) => tx.get(r)),
        ...locInvRefs.map((r) => tx.get(r)),
        ...prodRefs.map((r) => tx.get(r)),
      ]);

      if (!poSnap.exists()) throw new Error('Purchase order not found.');
      const po = poSnap.data();
      if (po.status !== 'approved' && po.status !== 'partially_received') {
        throw new Error('Only approved or partially received purchase orders can be received.');
      }

      const locData = locSnap.exists() ? (locSnap.data() as InventoryLocation) : null;
      if (locData) {
        if (locData.organizationId !== params.organizationId || locData.branchId !== params.branchId) {
          throw new Error('Receiving warehouse location does not belong to this branch.');
        }
        if (locData.status !== 'active') {
          throw new Error(`Receiving location "${locData.name}" is inactive.`);
        }
      }
      const resolvedDestLocName =
        params.destinationLocationName?.trim() ||
        locData?.name ||
        (typeof po.destinationLocationName === 'string' ? po.destinationLocationName : undefined);

      const poItemSnaps = otherSnaps.slice(0, linePlans.length);
      const invSnaps = otherSnaps.slice(linePlans.length, linePlans.length * 2);
      const locInvSnaps = otherSnaps.slice(linePlans.length * 2, linePlans.length * 3);
      const prodSnaps = otherSnaps.slice(linePlans.length * 3);

      let allLinesCompleted = true;

      for (let i = 0; i < linePlans.length; i++) {
        const plan = linePlans[i];
        const item = plan.item;
        const freshPoItem = poItemSnaps[i].exists()
          ? (poItemSnaps[i].data() as PurchaseItem)
          : item;
        const alreadyReceived = Math.max(
          0,
          roundStockQty(Number(freshPoItem.receivedQuantity || 0))
        );
        const remaining = Math.max(0, roundStockQty(freshPoItem.quantity - alreadyReceived));
        const receiveNowQty = Math.min(remaining, plan.receiveNowQty);
        const newReceivedTotal = roundStockQty(alreadyReceived + receiveNowQty);

        if (newReceivedTotal < roundStockQty(freshPoItem.quantity)) {
          allLinesCompleted = false;
        }

        if (receiveNowQty <= 0) {
          continue;
        }

        tx.update(poItemRefs[i], {
          receivedQuantity: newReceivedTotal,
        });

        const invSnap = invSnaps[i];
        const locInvSnap = locInvSnaps[i];
        const prodSnap = prodSnaps[i];
        const prod = prodSnap.exists() ? (prodSnap.data() as Product) : null;
        const normProd = prod ? normalizeProduct(prod) : null;
        if (normProd && !normProd.trackInventory) {
          continue;
        }

        const factor =
          item.conversionFactor && item.conversionFactor > 0 ? item.conversionFactor : 1;
        const baseAddQty = roundStockQty(receiveNowQty * factor);

        const prevQty = invSnap.exists()
          ? roundStockQty(Number(invSnap.data().quantityAvailable || 0))
          : 0;
        const newQty = roundStockQty(prevQty + baseAddQty);
        const totalLineReceivedCostMinor =
          safeLandedCost > 0
            ? Math.round((landedUnitCosts[i] ?? item.unitCostMinor) * receiveNowQty)
            : Math.round(item.unitCostMinor * receiveNowQty);
        const perBaseCostMinor =
          baseAddQty > 0 ? Math.round(totalLineReceivedCostMinor / baseAddQty) : item.unitCostMinor;
        const prevCostMinor = invSnap.exists()
          ? Number(invSnap.data().costPriceMinor || 0)
          : Number(prod?.costPriceMinor ?? 0);
        const effectiveCostMinor = computeWeightedAverageCostMinor({
          existingQty: prevQty,
          existingUnitCostMinor: prevCostMinor,
          receivedBaseQty: baseAddQty,
          totalReceivedCostMinor: totalLineReceivedCostMinor,
        });

        if (invSnap.exists()) {
          tx.update(invRefs[i], {
            quantityAvailable: newQty,
            costPriceMinor: effectiveCostMinor,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(invRefs[i], {
            inventoryId: `${params.branchId}_${item.productId}`,
            organizationId: params.organizationId,
            branchId: params.branchId,
            productId: item.productId,
            quantityAvailable: newQty,
            reorderLevel: Number(prod?.minimumStock ?? 5),
            costPriceMinor: effectiveCostMinor,
            sellingPriceMinor:
              prod && prod.sellingPriceMinor !== undefined
                ? Number(prod.sellingPriceMinor)
                : effectiveCostMinor,
            updatedAt: serverTimestamp(),
          });
        }

        let prevLocQty = prevQty;
        let newLocQty = newQty;
        if (locData) {
          prevLocQty = locInvSnap.exists()
            ? roundStockQty(Number(locInvSnap.data().quantityOnHand || 0))
            : 0;
          newLocQty = roundStockQty(prevLocQty + baseAddQty);
          const reservedQty = locInvSnap.exists()
            ? Math.max(0, roundStockQty(Number(locInvSnap.data().reservedQuantity || 0)))
            : 0;
          const availLocQty = roundStockQty(newLocQty - reservedQty);
          const locCostMinor = computeWeightedAverageCostMinor({
            existingQty: prevLocQty,
            existingUnitCostMinor: locInvSnap.exists()
              ? Number(locInvSnap.data().costPriceMinor || 0)
              : Number(prod?.costPriceMinor ?? 0),
            receivedBaseQty: baseAddQty,
            totalReceivedCostMinor: totalLineReceivedCostMinor,
          });
          if (locInvSnap.exists()) {
            tx.update(locInvRefs[i], {
              quantityOnHand: newLocQty,
              availableQuantity: availLocQty,
              costPriceMinor: locCostMinor,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(
              locInvRefs[i],
              cleanOptional({
                locationInventoryId: getLocationInventoryDocId(resolvedDestLocId, item.productId),
                organizationId: params.organizationId,
                branchId: params.branchId,
                locationId: resolvedDestLocId,
                productId: item.productId,
                sku: prod?.sku || undefined,
                quantityOnHand: newLocQty,
                reservedQuantity: 0,
                availableQuantity: availLocQty,
                damagedQuantity: 0,
                inTransitQuantity: 0,
                expiredQuantity: 0,
                reorderLevel: Number(prod?.minimumStock ?? 5),
                costPriceMinor: locCostMinor,
                sellingPriceMinor:
                  prod && prod.sellingPriceMinor !== undefined
                    ? Number(prod.sellingPriceMinor)
                    : locCostMinor,
                updatedAt: serverTimestamp(),
              })
            );
          }
        }

        const movementId = makeId('mov');
        const partialNote =
          newReceivedTotal < roundStockQty(freshPoItem.quantity)
            ? ` (partial ${newReceivedTotal}/${freshPoItem.quantity})`
            : '';
        tx.set(
          doc(db, 'stockMovements', movementId),
          cleanOptional({
            movementId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            locationId: locData ? resolvedDestLocId : undefined,
            locationName: resolvedDestLocName,
            destinationLocationId: locData ? resolvedDestLocId : undefined,
            productId: item.productId,
            movementType: 'purchase_receipt',
            quantity: baseAddQty,
            previousQuantity: locData ? prevLocQty : prevQty,
            newQuantity: locData ? newLocQty : newQty,
            enteredQuantity: receiveNowQty,
            enteredUnit: item.unitCode || normProd?.baseUnit || 'PCS',
            baseUnit: normProd?.baseUnit || 'PCS',
            conversionFactor: factor,
            unitCostMinor: perBaseCostMinor,
            referenceType: 'purchase',
            referenceId: params.purchaseId,
            referenceNumber: po.purchaseNumber,
            reason:
              safeLandedCost > 0
                ? `Goods received for ${po.purchaseNumber}${resolvedDestLocName ? ` @ ${resolvedDestLocName}` : ''} (${receiveNowQty} ${item.unitCode || normProd?.baseUnit || 'PCS'}${partialNote}, incl. landed cost)`.slice(0, 300)
                : `Goods received for ${po.purchaseNumber}${resolvedDestLocName ? ` @ ${resolvedDestLocName}` : ''} (${receiveNowQty} ${item.unitCode || normProd?.baseUnit || 'PCS'}${partialNote})`.slice(0, 300),
            status: 'posted',
            performedBy: currentUser.uid,
            createdAt: serverTimestamp(),
          })
        );
      }

      nextPoStatus = allLinesCompleted ? 'received' : 'partially_received';
      tx.update(
        poRef,
        cleanOptional({
          status: nextPoStatus,
          landedCostMinor: Number(po.landedCostMinor || 0) + safeLandedCost,
          destinationLocationId: locData ? resolvedDestLocId : undefined,
          destinationLocationName: resolvedDestLocName,
          receivedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        })
      );
    });

    void createNotification({
      organizationId: params.organizationId,
      branchId: params.branchId,
      type: 'purchase_completed',
      title:
        nextPoStatus === 'received'
          ? 'Purchase Goods Received'
          : 'Partial Purchase Goods Received',
      message:
        nextPoStatus === 'received'
          ? `Purchase order ${params.purchaseId} fully received into branch stock.`
          : `Purchase order ${params.purchaseId} partially received; remaining items stay on backorder.`,
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'purchase.receive',
      resourceType: 'purchase',
      resourceId: params.purchaseId,
      details: `Received ${totalReceiveNow} units (${nextPoStatus}) into branch ${params.branchId}${safeLandedCost > 0 ? ` with landedCostMinor=${safeLandedCost}` : ''}`,
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Quantity') || error.message.includes('location'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// INTER-BRANCH & INTRA-BRANCH STOCK TRANSFERS
// ============================================================================
export async function createStockTransfer(params: {
  organizationId: string;
  transferType?: 'inter_branch' | 'intra_branch';
  sourceBranchId: string;
  destinationBranchId: string;
  sourceLocationId?: string;
  destinationLocationId?: string;
  sourceLocationCode?: string;
  destinationLocationCode?: string;
  sourceLocation?: string;
  destinationLocation?: string;
  currentTransitLocation?: string;
  dispatchCarrier?: string;
  transferDate?: string;
  expectedArrivalDate?: string;
  estimatedArrival?: string;
  notes?: string;
  idempotencyKey?: string;
  submitForApproval: boolean;
  completeImmediately?: boolean;
  items: Array<{
    productId: string;
    productName: string;
    unitCode?: string;
    unitName?: string;
    conversionFactor?: number;
    requestedQuantity: number;
    sourceLocationId?: string;
    destinationLocationId?: string;
    sourceLocation?: string;
    destinationLocation?: string;
  }>;
}): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  if (params.items.length === 0) throw new Error('Select at least one product to transfer.');

  const resolvedType: 'inter_branch' | 'intra_branch' =
    params.transferType === 'intra_branch' ||
    (params.sourceBranchId === params.destinationBranchId &&
      Boolean(params.sourceLocationId) &&
      Boolean(params.destinationLocationId))
      ? 'intra_branch'
      : 'inter_branch';

  if (resolvedType === 'intra_branch') {
    if (params.sourceBranchId !== params.destinationBranchId) {
      throw new Error('Intra-branch transfers require source and destination locations in the same branch.');
    }
    if (!params.sourceLocationId || !params.destinationLocationId) {
      throw new Error('Select both source and destination warehouse locations.');
    }
    if (params.sourceLocationId === params.destinationLocationId) {
      throw new Error('Source and destination locations cannot be the same.');
    }
  } else if (params.sourceBranchId === params.destinationBranchId) {
    throw new Error('Inter-branch transfers require different branches. Use Intra-Branch for locations in the same branch.');
  }

  if (resolvedType === 'inter_branch') {
    await enforceServerEntitlement({
      organizationId: params.organizationId,
      featureKey: 'stock_transfers',
    });
  }

  if (params.idempotencyKey?.trim()) {
    const existingSnap = await getDocs(
      query(
        collection(db, 'stockTransfers'),
        where('organizationId', '==', params.organizationId),
        where('idempotencyKey', '==', params.idempotencyKey.trim())
      )
    );
    if (!existingSnap.empty) {
      return existingSnap.docs[0].id;
    }
  }

  let resolvedSrcLocName = params.sourceLocation?.trim().slice(0, 120) || undefined;
  let resolvedDestLocName = params.destinationLocation?.trim().slice(0, 120) || undefined;
  let resolvedSrcLocCode = params.sourceLocationCode?.trim().slice(0, 40) || undefined;
  let resolvedDestLocCode = params.destinationLocationCode?.trim().slice(0, 40) || undefined;

  if (params.sourceLocationId || params.destinationLocationId) {
    const [srcLocSnap, destLocSnap] = await Promise.all([
      params.sourceLocationId
        ? getDoc(doc(db, 'inventoryLocations', params.sourceLocationId))
        : Promise.resolve(null),
      params.destinationLocationId
        ? getDoc(doc(db, 'inventoryLocations', params.destinationLocationId))
        : Promise.resolve(null),
    ]);

    if (params.sourceLocationId) {
      if (!srcLocSnap || !srcLocSnap.exists()) {
        throw new Error('Source inventory location was not found.');
      }
      const sLoc = srcLocSnap.data() as InventoryLocation;
      if (sLoc.organizationId !== params.organizationId) {
        throw new Error('Cross-organization stock transfers are strictly prohibited.');
      }
      if (sLoc.branchId !== params.sourceBranchId) {
        throw new Error('Source location does not belong to the selected source branch.');
      }
      if (sLoc.status !== 'active') {
        throw new Error(`Source location "${sLoc.name}" is inactive.`);
      }
      resolvedSrcLocName = resolvedSrcLocName || sLoc.name.slice(0, 120);
      resolvedSrcLocCode = resolvedSrcLocCode || sLoc.code.slice(0, 40);
    }

    if (params.destinationLocationId) {
      if (!destLocSnap || !destLocSnap.exists()) {
        throw new Error('Destination inventory location was not found.');
      }
      const dLoc = destLocSnap.data() as InventoryLocation;
      if (dLoc.organizationId !== params.organizationId) {
        throw new Error('Cross-organization stock transfers are strictly prohibited.');
      }
      if (dLoc.branchId !== params.destinationBranchId) {
        throw new Error('Destination location does not belong to the selected destination branch.');
      }
      if (dLoc.status !== 'active') {
        throw new Error(`Destination location "${dLoc.name}" is inactive.`);
      }
      resolvedDestLocName = resolvedDestLocName || dLoc.name.slice(0, 120);
      resolvedDestLocCode = resolvedDestLocCode || dLoc.code.slice(0, 40);
    }
  }

  const transferId = makeId('trf');
  const prefix = resolvedType === 'intra_branch' ? 'ITR' : 'TRF';
  const transferNumber = `${prefix}-${getDateKey().replace(/-/g, '')}-${transferId.slice(-5).toUpperCase()}`;
  const path = `stockTransfers/${transferId}`;

  const transitLoc = params.currentTransitLocation?.trim().slice(0, 160) || undefined;
  const carrier = params.dispatchCarrier?.trim().slice(0, 120) || undefined;
  const expectedArrivalDate = params.expectedArrivalDate?.trim().slice(0, 32) || undefined;
  const eta = params.estimatedArrival?.trim().slice(0, 64) || expectedArrivalDate || undefined;
  const transferDate = params.transferDate?.trim().slice(0, 32) || getDateKey();
  const shouldCompleteImmediately =
    resolvedType === 'intra_branch' && Boolean(params.completeImmediately);

  try {
    if (shouldCompleteImmediately) {
      const srcLocId = params.sourceLocationId!.trim();
      const dstLocId = params.destinationLocationId!.trim();
      const nowIso = new Date().toISOString();

      await runTransaction(db, async (tx) => {
        const uniqueProdIds = Array.from(new Set(params.items.map((it) => it.productId)));
        const orgRef = doc(db, 'organizations', params.organizationId);
        const srcLocRef = doc(db, 'inventoryLocations', srcLocId);
        const dstLocRef = doc(db, 'inventoryLocations', dstLocId);

        const srcLocInvRefByPid = new Map(
          uniqueProdIds.map((pid) => [
            pid,
            doc(db, 'locationInventory', getLocationInventoryDocId(srcLocId, pid)),
          ])
        );
        const dstLocInvRefByPid = new Map(
          uniqueProdIds.map((pid) => [
            pid,
            doc(db, 'locationInventory', getLocationInventoryDocId(dstLocId, pid)),
          ])
        );
        const branchInvRefByPid = new Map(
          uniqueProdIds.map((pid) => [
            pid,
            doc(db, 'branchInventory', `${params.sourceBranchId}_${pid}`),
          ])
        );
        const prodRefByPid = new Map(uniqueProdIds.map((pid) => [pid, doc(db, 'products', pid)]));

        const [orgSnap, srcLocSnap, dstLocSnap, srcLocInvSnaps, dstLocInvSnaps, branchInvSnaps, prodSnaps] =
          await Promise.all([
            tx.get(orgRef),
            tx.get(srcLocRef),
            tx.get(dstLocRef),
            Promise.all(uniqueProdIds.map((pid) => tx.get(srcLocInvRefByPid.get(pid)!))),
            Promise.all(uniqueProdIds.map((pid) => tx.get(dstLocInvRefByPid.get(pid)!))),
            Promise.all(uniqueProdIds.map((pid) => tx.get(branchInvRefByPid.get(pid)!))),
            Promise.all(uniqueProdIds.map((pid) => tx.get(prodRefByPid.get(pid)!))),
          ]);

        if (!orgSnap.exists()) throw new Error('Organization not found.');
        if (!srcLocSnap.exists()) throw new Error('Source inventory location was not found.');
        if (!dstLocSnap.exists()) throw new Error('Destination inventory location was not found.');

        const srcLocData = srcLocSnap.data() as InventoryLocation;
        const dstLocData = dstLocSnap.data() as InventoryLocation;

        if (
          srcLocData.organizationId !== params.organizationId ||
          srcLocData.branchId !== params.sourceBranchId ||
          dstLocData.organizationId !== params.organizationId ||
          dstLocData.branchId !== params.destinationBranchId
        ) {
          throw new Error('Location does not belong to the selected branch and organization.');
        }
        if (srcLocData.status !== 'active') {
          throw new Error(`Source location "${srcLocData.name}" is inactive.`);
        }
        if (dstLocData.status !== 'active') {
          throw new Error(`Destination location "${dstLocData.name}" is inactive.`);
        }

        const allowNegativeOrg = Boolean(orgSnap.data()?.allowNegativeInventory);
        const srcLocInvSnapByPid = new Map(
          uniqueProdIds.map((pid, idx) => [pid, srcLocInvSnaps[idx]])
        );
        const dstLocInvSnapByPid = new Map(
          uniqueProdIds.map((pid, idx) => [pid, dstLocInvSnaps[idx]])
        );
        const branchInvSnapByPid = new Map(
          uniqueProdIds.map((pid, idx) => [pid, branchInvSnaps[idx]])
        );
        const prodSnapByPid = new Map(uniqueProdIds.map((pid, idx) => [pid, prodSnaps[idx]]));

        const runningSrcQty = new Map<string, number>();
        const runningDstQty = new Map<string, number>();

        const finalSrcLabel = resolvedSrcLocName || srcLocData.name.slice(0, 120);
        const finalDstLabel = resolvedDestLocName || dstLocData.name.slice(0, 120);

        tx.set(
          doc(db, 'stockTransfers', transferId),
          cleanOptional({
            transferId,
            transferNumber,
            organizationId: params.organizationId,
            transferType: 'intra_branch',
            sourceBranchId: params.sourceBranchId,
            destinationBranchId: params.destinationBranchId,
            sourceLocationId: srcLocId,
            destinationLocationId: dstLocId,
            sourceLocationCode: resolvedSrcLocCode || srcLocData.code.slice(0, 40),
            destinationLocationCode: resolvedDestLocCode || dstLocData.code.slice(0, 40),
            sourceLocation: finalSrcLabel,
            destinationLocation: finalDstLabel,
            currentTransitLocation: 'Completed · Direct Internal Transfer',
            transferDate,
            status: 'completed',
            discrepancyStatus: 'none',
            idempotencyKey: params.idempotencyKey?.trim() || undefined,
            notes: params.notes?.trim().slice(0, 400),
            requestedBy: currentUser.uid,
            approvedBy: currentUser.uid,
            dispatchedBy: currentUser.uid,
            receivedBy: currentUser.uid,
            completedBy: currentUser.uid,
            dispatchedAt: nowIso,
            receivedAt: nowIso,
            completedAt: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );

        for (const item of params.items) {
          const factor =
            item.conversionFactor && item.conversionFactor > 0
              ? roundStockQty(item.conversionFactor)
              : 1;
          const reqQty = roundStockQty(item.requestedQuantity);
          if (!Number.isFinite(reqQty) || reqQty <= 0) {
            throw new Error(`Quantity must be greater than zero for ${item.productName}.`);
          }
          const baseReqQty = roundStockQty(reqQty * factor);

          const prod = prodSnapByPid.get(item.productId)?.exists()
            ? (prodSnapByPid.get(item.productId)!.data() as Product)
            : null;
          const normProd = prod ? normalizeProduct(prod) : null;
          if (normProd && normProd.itemType === 'service' && !normProd.trackInventory) {
            throw new Error(`Service item "${item.productName}" does not track inventory for transfers.`);
          }

          const srcSnap = srcLocInvSnapByPid.get(item.productId)!;
          const dstSnap = dstLocInvSnapByPid.get(item.productId)!;
          const branchInvSnap = branchInvSnapByPid.get(item.productId);
          const legacyBranchQty =
            branchInvSnap && branchInvSnap.exists()
              ? roundStockQty(Number(branchInvSnap.data().quantityAvailable || 0))
              : 0;

          const prevSrcQty = runningSrcQty.has(item.productId)
            ? runningSrcQty.get(item.productId)!
            : srcSnap.exists()
              ? roundStockQty(Number(srcSnap.data().quantityOnHand || 0))
              : srcLocData.isDefault
                ? legacyBranchQty
                : 0;
          const nextSrcQty = roundStockQty(prevSrcQty - baseReqQty);

          if (!allowNegativeOrg && !srcLocData.allowNegativeStock && nextSrcQty < 0) {
            throw new Error(
              `Insufficient stock at ${srcLocData.name} for ${item.productName} (available ${prevSrcQty}, requested ${baseReqQty}).`
            );
          }
          runningSrcQty.set(item.productId, nextSrcQty);

          const prevDstQty = runningDstQty.has(item.productId)
            ? runningDstQty.get(item.productId)!
            : dstSnap.exists()
              ? roundStockQty(Number(dstSnap.data().quantityOnHand || 0))
              : dstLocData.isDefault
                ? legacyBranchQty
                : 0;
          const nextDstQty = roundStockQty(prevDstQty + baseReqQty);
          runningDstQty.set(item.productId, nextDstQty);

          const itemId = makeId('tri');
          tx.set(
            doc(db, 'stockTransfers', transferId, 'items', itemId),
            cleanOptional({
              itemId,
              transferId,
              organizationId: params.organizationId,
              productId: item.productId,
              productName: item.productName,
              unitCode: item.unitCode ? normalizeUomCode(item.unitCode) : undefined,
              unitName: item.unitName?.trim() || undefined,
              conversionFactor: factor,
              sourceLocationId: srcLocId,
              destinationLocationId: dstLocId,
              sourceLocation: finalSrcLabel,
              destinationLocation: finalDstLabel,
              requestedQuantity: reqQty,
              receivedQuantity: reqQty,
              damagedQuantity: 0,
              missingQuantity: 0,
              inTransitQuantity: 0,
              baseRequestedQty: baseReqQty,
              baseReceivedQty: baseReqQty,
            })
          );

          const outMovId = makeId('mov');
          tx.set(
            doc(db, 'stockMovements', outMovId),
            cleanOptional({
              movementId: outMovId,
              organizationId: params.organizationId,
              branchId: params.sourceBranchId,
              locationId: srcLocId,
              locationName: finalSrcLabel,
              sourceLocationId: srcLocId,
              destinationLocationId: dstLocId,
              productId: item.productId,
              movementType: 'transfer_out',
              quantity: -baseReqQty,
              previousQuantity: prevSrcQty,
              newQuantity: nextSrcQty,
              enteredQuantity: reqQty,
              enteredUnit: item.unitCode || normProd?.baseUnit || 'PCS',
              baseUnit: normProd?.baseUnit || 'PCS',
              conversionFactor: factor,
              referenceType: 'stockTransfer',
              referenceId: transferId,
              referenceNumber: transferNumber,
              reason: `Internal transfer ${transferNumber}: ${finalSrcLabel} -> ${finalDstLabel}`.slice(
                0,
                300
              ),
              status: 'posted',
              performedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            })
          );

          const inMovId = makeId('mov');
          tx.set(
            doc(db, 'stockMovements', inMovId),
            cleanOptional({
              movementId: inMovId,
              organizationId: params.organizationId,
              branchId: params.destinationBranchId,
              locationId: dstLocId,
              locationName: finalDstLabel,
              sourceLocationId: srcLocId,
              destinationLocationId: dstLocId,
              productId: item.productId,
              movementType: 'transfer_in',
              quantity: baseReqQty,
              previousQuantity: prevDstQty,
              newQuantity: nextDstQty,
              enteredQuantity: reqQty,
              enteredUnit: item.unitCode || normProd?.baseUnit || 'PCS',
              baseUnit: normProd?.baseUnit || 'PCS',
              conversionFactor: factor,
              referenceType: 'stockTransfer',
              referenceId: transferId,
              referenceNumber: transferNumber,
              reason: `Internal transfer ${transferNumber}: ${finalSrcLabel} -> ${finalDstLabel}`.slice(
                0,
                300
              ),
              status: 'posted',
              performedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            })
          );
        }

        for (const [pid, newSrcQty] of runningSrcQty.entries()) {
          const srcSnap = srcLocInvSnapByPid.get(pid)!;
          const srcRef = srcLocInvRefByPid.get(pid)!;
          const prod = prodSnapByPid.get(pid)?.exists()
            ? (prodSnapByPid.get(pid)!.data() as Product)
            : null;
          const reserved = srcSnap.exists()
            ? Math.max(0, roundStockQty(Number(srcSnap.data().reservedQuantity || 0)))
            : 0;
          const avail = roundStockQty(newSrcQty - reserved);
          if (srcSnap.exists()) {
            tx.update(srcRef, {
              quantityOnHand: newSrcQty,
              availableQuantity: avail,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(
              srcRef,
              cleanOptional({
                locationInventoryId: getLocationInventoryDocId(srcLocId, pid),
                organizationId: params.organizationId,
                branchId: params.sourceBranchId,
                locationId: srcLocId,
                productId: pid,
                sku: prod?.sku || undefined,
                quantityOnHand: newSrcQty,
                reservedQuantity: 0,
                availableQuantity: avail,
                damagedQuantity: 0,
                inTransitQuantity: 0,
                expiredQuantity: 0,
                reorderLevel: Math.max(0, roundStockQty(Number(prod?.minimumStock ?? 5))),
                costPriceMinor: Math.max(0, Math.round(Number(prod?.costPriceMinor ?? 0))),
                sellingPriceMinor: Math.max(0, Math.round(Number(prod?.sellingPriceMinor ?? 0))),
                updatedAt: serverTimestamp(),
              })
            );
          }
        }

        for (const [pid, newDstQty] of runningDstQty.entries()) {
          const dstSnap = dstLocInvSnapByPid.get(pid)!;
          const dstRef = dstLocInvRefByPid.get(pid)!;
          const prod = prodSnapByPid.get(pid)?.exists()
            ? (prodSnapByPid.get(pid)!.data() as Product)
            : null;
          const reserved = dstSnap.exists()
            ? Math.max(0, roundStockQty(Number(dstSnap.data().reservedQuantity || 0)))
            : 0;
          const avail = roundStockQty(newDstQty - reserved);
          if (dstSnap.exists()) {
            tx.update(dstRef, {
              quantityOnHand: newDstQty,
              availableQuantity: avail,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(
              dstRef,
              cleanOptional({
                locationInventoryId: getLocationInventoryDocId(dstLocId, pid),
                organizationId: params.organizationId,
                branchId: params.destinationBranchId,
                locationId: dstLocId,
                productId: pid,
                sku: prod?.sku || undefined,
                quantityOnHand: newDstQty,
                reservedQuantity: 0,
                availableQuantity: avail,
                damagedQuantity: 0,
                inTransitQuantity: 0,
                expiredQuantity: 0,
                reorderLevel: Math.max(0, roundStockQty(Number(prod?.minimumStock ?? 5))),
                costPriceMinor: Math.max(0, Math.round(Number(prod?.costPriceMinor ?? 0))),
                sellingPriceMinor: Math.max(0, Math.round(Number(prod?.sellingPriceMinor ?? 0))),
                updatedAt: serverTimestamp(),
              })
            );
          }
        }
      });

      const routeDesc = `${resolvedSrcLocName || params.sourceBranchId} -> ${resolvedDestLocName || params.destinationBranchId}`;

      void createNotification({
        organizationId: params.organizationId,
        branchId: params.destinationBranchId,
        type: 'stock_transfer',
        title: `Internal Transfer Completed ${transferNumber}`,
        message: `Moved stock directly: ${routeDesc}.`,
      });

      void recordAuditLog({
        organizationId: params.organizationId,
        branchId: params.sourceBranchId,
        action: 'transfer.complete_intra',
        resourceType: 'stockTransfer',
        resourceId: transferId,
        details: `Completed direct intra-branch transfer ${transferNumber} (${routeDesc})`,
      });

      return transferId;
    }

    const batch = writeBatch(db);
    batch.set(
      doc(db, 'stockTransfers', transferId),
      cleanOptional({
        transferId,
        transferNumber,
        organizationId: params.organizationId,
        transferType: resolvedType,
        sourceBranchId: params.sourceBranchId,
        destinationBranchId: params.destinationBranchId,
        sourceLocationId: params.sourceLocationId?.trim() || undefined,
        destinationLocationId: params.destinationLocationId?.trim() || undefined,
        sourceLocationCode: resolvedSrcLocCode,
        destinationLocationCode: resolvedDestLocCode,
        sourceLocation: resolvedSrcLocName,
        destinationLocation: resolvedDestLocName,
        currentTransitLocation: transitLoc,
        dispatchCarrier: carrier,
        transferDate,
        expectedArrivalDate,
        estimatedArrival: eta,
        status: params.submitForApproval ? 'pending_approval' : 'draft',
        discrepancyStatus: 'none',
        idempotencyKey: params.idempotencyKey?.trim() || undefined,
        notes: params.notes?.trim().slice(0, 400),
        requestedBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    for (const item of params.items) {
      const itemId = makeId('tri');
      const factor =
        item.conversionFactor && item.conversionFactor > 0
          ? roundStockQty(item.conversionFactor)
          : 1;
      const reqQty = roundStockQty(item.requestedQuantity);
      batch.set(
        doc(db, 'stockTransfers', transferId, 'items', itemId),
        cleanOptional({
          itemId,
          transferId,
          organizationId: params.organizationId,
          productId: item.productId,
          productName: item.productName,
          unitCode: item.unitCode ? normalizeUomCode(item.unitCode) : undefined,
          unitName: item.unitName?.trim() || undefined,
          conversionFactor: factor,
          sourceLocationId: (item.sourceLocationId || params.sourceLocationId)?.trim() || undefined,
          destinationLocationId:
            (item.destinationLocationId || params.destinationLocationId)?.trim() || undefined,
          sourceLocation: (item.sourceLocation || resolvedSrcLocName)?.trim().slice(0, 120) || undefined,
          destinationLocation:
            (item.destinationLocation || resolvedDestLocName)?.trim().slice(0, 120) || undefined,
          requestedQuantity: reqQty,
          receivedQuantity: 0,
          damagedQuantity: 0,
          missingQuantity: 0,
          inTransitQuantity: 0,
          baseRequestedQty: roundStockQty(reqQty * factor),
          baseReceivedQty: 0,
        })
      );
    }

    await batch.commit();

    const routeDesc = `${resolvedSrcLocName || params.sourceBranchId} -> ${resolvedDestLocName || params.destinationBranchId}`;

    void createNotification({
      organizationId: params.organizationId,
      branchId: params.destinationBranchId,
      type: 'stock_transfer',
      title:
        resolvedType === 'intra_branch'
          ? `New Internal Transfer ${transferNumber}`
          : `New Stock Transfer ${transferNumber}`,
      message: `Transfer request created: ${routeDesc}.`,
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.sourceBranchId,
      action: resolvedType === 'intra_branch' ? 'transfer.create_intra' : 'transfer.create',
      resourceType: 'stockTransfer',
      resourceId: transferId,
      details: `Created ${resolvedType} transfer ${transferNumber} (${routeDesc})`,
    });

    return transferId;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Insufficient') ||
        error.message.includes('disallow') ||
        error.message.includes('inactive') ||
        error.message.includes('location') ||
        error.message.includes('Location') ||
        error.message.includes('greater than zero'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchTransferItems(
  transferId: string,
  organizationId: string
): Promise<TransferItem[]> {
  const path = `stockTransfers/${transferId}/items`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'stockTransfers', transferId, 'items'),
        where('organizationId', '==', organizationId)
      )
    );
    return snap.docs.map((d) => d.data() as TransferItem);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function transitionStockTransfer(params: {
  transferId: string;
  organizationId: string;
  action: 'submit' | 'approve' | 'reject' | 'cancel' | 'dispatch' | 'update_location' | 'receive' | 'complete_intra';
  sourceLocation?: string;
  destinationLocation?: string;
  destinationLocationId?: string;
  currentTransitLocation?: string;
  dispatchCarrier?: string;
  estimatedArrival?: string;
  rejectionReason?: string;
  discrepancyNotes?: string;
  notes?: string;
  receipts?: Array<{
    itemId: string;
    receivedQuantity: number;
    damagedQuantity: number;
    missingQuantity?: number;
    destinationLocation?: string;
  }>;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `stockTransfers/${params.transferId}`;

  if (['submit', 'approve', 'reject', 'cancel'].includes(params.action)) {
    const statusMap: Record<string, string> = {
      submit: 'pending_approval',
      approve: 'approved',
      reject: 'rejected',
      cancel: 'cancelled',
    };
    const trimmedReason = params.rejectionReason?.trim().slice(0, 400);
    if (params.action === 'reject' && !trimmedReason) {
      throw new Error('Please provide a reason for rejecting this transfer.');
    }

    try {
      await runTransaction(db, async (tx) => {
        const trfRef = doc(db, 'stockTransfers', params.transferId);
        const trfSnap = await tx.get(trfRef);
        if (!trfSnap.exists()) throw new Error('Stock transfer not found.');
        const trf = trfSnap.data() as StockTransfer;

        if (params.action === 'submit' && trf.status !== 'draft') {
          throw new Error('Only draft transfers can be submitted for approval.');
        }
        if (params.action === 'approve' && trf.status !== 'pending_approval' && trf.status !== 'draft') {
          throw new Error('Only draft or pending transfers can be approved.');
        }
        if (params.action === 'reject' && trf.status !== 'pending_approval' && trf.status !== 'draft') {
          throw new Error('Only draft or pending transfers can be rejected.');
        }
        if (
          params.action === 'cancel' &&
          ['dispatched', 'in_transit', 'partially_received', 'received', 'completed', 'cancelled'].includes(
            trf.status
          )
        ) {
          throw new Error(`Cannot cancel a transfer that is already ${trf.status.replace('_', ' ')}.`);
        }

        const updates: Record<string, unknown> = {
          status: statusMap[params.action],
          updatedAt: serverTimestamp(),
        };
        if (params.action === 'approve' || params.action === 'reject') {
          updates.approvedBy = currentUser.uid;
        }
        if (params.action === 'reject' && trimmedReason) {
          updates.rejectionReason = trimmedReason;
        }
        tx.update(trfRef, updates);
      });

      void recordAuditLog({
        organizationId: params.organizationId,
        action: `transfer.${params.action}`,
        resourceType: 'stockTransfer',
        resourceId: params.transferId,
        details: `Stock transfer ${params.transferId} -> ${statusMap[params.action]}${trimmedReason ? ` (${trimmedReason})` : ''}`,
      });
      return;
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('Only ') ||
          error.message.includes('Cannot cancel') ||
          error.message.includes('reason'))
      ) {
        throw error;
      }
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  if (params.action === 'update_location') {
    try {
      const updates = cleanOptional({
        sourceLocation: params.sourceLocation?.trim().slice(0, 120),
        destinationLocation: params.destinationLocation?.trim().slice(0, 120),
        currentTransitLocation: params.currentTransitLocation?.trim().slice(0, 160),
        dispatchCarrier: params.dispatchCarrier?.trim().slice(0, 120),
        estimatedArrival: params.estimatedArrival?.trim().slice(0, 64),
        notes: params.notes?.trim().slice(0, 400),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'stockTransfers', params.transferId), updates);
      void recordAuditLog({
        organizationId: params.organizationId,
        action: 'transfer.location_update',
        resourceType: 'stockTransfer',
        resourceId: params.transferId,
        details: `Updated transfer location checkpoint: ${params.currentTransitLocation || params.destinationLocation || 'route details'}`,
      });
      return;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  const items = await fetchTransferItems(params.transferId, params.organizationId);
  let orgActiveProducts: Product[] = [];
  let destBranchInventory: BranchInventory[] = [];
  let preTrfData: StockTransfer | null = null;
  if (params.action === 'receive') {
    const preTrfSnap = await getDoc(doc(db, 'stockTransfers', params.transferId));
    preTrfData = preTrfSnap.exists() ? (preTrfSnap.data() as StockTransfer) : null;
    const preDestBranchId = preTrfData?.destinationBranchId;
    const [prodListSnap, destInvListSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'products'),
          where('organizationId', '==', params.organizationId),
          where('status', '==', 'active')
        )
      ),
      preDestBranchId
        ? getDocs(
            query(
              collection(db, 'branchInventory'),
              where('organizationId', '==', params.organizationId),
              where('branchId', '==', preDestBranchId)
            )
          )
        : Promise.resolve(null),
    ]);
    orgActiveProducts = prodListSnap.docs.map((d) => d.data() as Product);
    destBranchInventory = destInvListSnap
      ? destInvListSnap.docs.map((d) => d.data() as BranchInventory)
      : [];
  }

  try {
    await runTransaction(db, async (tx) => {
      const trfRef = doc(db, 'stockTransfers', params.transferId);
      const trfSnap = await tx.get(trfRef);
      if (!trfSnap.exists()) throw new Error('Stock transfer not found.');
      const trf = trfSnap.data() as StockTransfer;

      if (params.action === 'dispatch') {
        if (trf.status !== 'approved') {
          throw new Error('Only approved transfers can be dispatched.');
        }
        const resolvedSourceLocId =
          (typeof trf.sourceLocationId === 'string' && trf.sourceLocationId.trim()) ||
          getDefaultLocationId(trf.sourceBranchId);
        const orgRef = doc(db, 'organizations', params.organizationId);
        const srcLocRef = doc(db, 'inventoryLocations', resolvedSourceLocId);
        const invRefs = items.map((it) =>
          doc(db, 'branchInventory', `${trf.sourceBranchId}_${it.productId}`)
        );
        const srcLocInvRefs = items.map((it) =>
          doc(db, 'locationInventory', getLocationInventoryDocId(resolvedSourceLocId, it.productId))
        );
        const prodRefs = items.map((it) => doc(db, 'products', it.productId));

        const [orgSnap, srcLocSnap, ...restSnaps] = await Promise.all([
          tx.get(orgRef),
          tx.get(srcLocRef),
          ...invRefs.map((r) => tx.get(r)),
          ...srcLocInvRefs.map((r) => tx.get(r)),
          ...prodRefs.map((r) => tx.get(r)),
        ]);
        const invSnaps = restSnaps.slice(0, items.length);
        const srcLocInvSnaps = restSnaps.slice(items.length, items.length * 2);
        const prodSnaps = restSnaps.slice(items.length * 2);
        const allowNegative = Boolean(orgSnap.data()?.allowNegativeInventory);
        const srcLocData = srcLocSnap.exists() ? (srcLocSnap.data() as InventoryLocation) : null;
        if (srcLocData) {
          if (
            srcLocData.organizationId !== params.organizationId ||
            srcLocData.branchId !== trf.sourceBranchId
          ) {
            throw new Error('Source location does not belong to the source branch.');
          }
          if (srcLocData.status !== 'active') {
            throw new Error(`Source location "${srcLocData.name}" is inactive.`);
          }
        }

        const resolvedSourceLoc =
          params.sourceLocation?.trim().slice(0, 120) ||
          srcLocData?.name?.slice(0, 120) ||
          (typeof trf.sourceLocation === 'string' ? trf.sourceLocation : undefined);
        const resolvedTransit =
          params.currentTransitLocation?.trim().slice(0, 160) ||
          `Dispatched from ${resolvedSourceLoc || trf.sourceBranchId}`.slice(0, 160);
        const resolvedCarrier =
          params.dispatchCarrier?.trim().slice(0, 120) ||
          (typeof trf.dispatchCarrier === 'string' ? trf.dispatchCarrier : undefined);
        const resolvedEta =
          params.estimatedArrival?.trim().slice(0, 64) ||
          (typeof trf.estimatedArrival === 'string' ? trf.estimatedArrival : undefined);
        const dispatchedAtIso = new Date().toISOString();

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const factor = item.conversionFactor && item.conversionFactor > 0 ? item.conversionFactor : 1;
          const enteredReqQty = roundStockQty(Number(item.requestedQuantity || 0));
          const reqBaseQty = roundStockQty(enteredReqQty * factor);
          const invSnap = invSnaps[i];
          const srcLocInvSnap = srcLocInvSnaps[i];
          const prod = prodSnaps[i].exists() ? (prodSnaps[i].data() as Product) : null;
          const normProd = prod ? normalizeProduct(prod) : null;
          const isIntraTransfer =
            trf.transferType === 'intra_branch' || trf.sourceBranchId === trf.destinationBranchId;
          if (isIntraTransfer) {
            if (normProd && normProd.itemType === 'service' && !normProd.trackInventory) {
              throw new Error(`Service item "${item.productName}" does not track inventory for transfers.`);
            }
          } else if (normProd && !normProd.allowBranchTransfer) {
            throw new Error(`Item "${item.productName}" is configured to disallow branch transfers.`);
          }

          const prevQty = invSnap.exists()
            ? roundStockQty(Number(invSnap.data().quantityAvailable || 0))
            : 0;
          const newQty = roundStockQty(prevQty - reqBaseQty);
          if (!allowNegative && newQty < 0) {
            throw new Error(
              `Insufficient source branch stock for ${item.productName} (available ${prevQty}, requested ${reqBaseQty}).`
            );
          }

          let prevLocQty = prevQty;
          let newLocQty = newQty;
          if (srcLocData) {
            prevLocQty = srcLocInvSnap.exists()
              ? roundStockQty(Number(srcLocInvSnap.data().quantityOnHand || 0))
              : srcLocData.isDefault
                ? prevQty
                : 0;
            newLocQty = roundStockQty(prevLocQty - reqBaseQty);
            if (!allowNegative && !srcLocData.allowNegativeStock && newLocQty < 0) {
              throw new Error(
                `Insufficient stock at ${srcLocData.name} for ${item.productName} (available ${prevLocQty}, requested ${reqBaseQty}).`
              );
            }
            const reservedQty = srcLocInvSnap.exists()
              ? Math.max(0, roundStockQty(Number(srcLocInvSnap.data().reservedQuantity || 0)))
              : 0;
            const availQty = roundStockQty(newLocQty - reservedQty);
            if (srcLocInvSnap.exists()) {
              tx.update(srcLocInvRefs[i], {
                quantityOnHand: newLocQty,
                availableQuantity: availQty,
                updatedAt: serverTimestamp(),
              });
            } else {
              tx.set(
                srcLocInvRefs[i],
                cleanOptional({
                  locationInventoryId: getLocationInventoryDocId(resolvedSourceLocId, item.productId),
                  organizationId: params.organizationId,
                  branchId: trf.sourceBranchId,
                  locationId: resolvedSourceLocId,
                  productId: item.productId,
                  sku: prod?.sku || undefined,
                  quantityOnHand: newLocQty,
                  reservedQuantity: 0,
                  availableQuantity: availQty,
                  damagedQuantity: 0,
                  inTransitQuantity: 0,
                  expiredQuantity: 0,
                  reorderLevel: Math.max(0, roundStockQty(Number(prod?.minimumStock ?? 5))),
                  costPriceMinor: Math.max(0, Math.round(Number(prod?.costPriceMinor ?? 0))),
                  sellingPriceMinor: Math.max(0, Math.round(Number(prod?.sellingPriceMinor ?? 0))),
                  updatedAt: serverTimestamp(),
                })
              );
            }
          }

          if (invSnap.exists()) {
            tx.update(invRefs[i], {
              quantityAvailable: newQty,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(
              invRefs[i],
              cleanOptional({
                inventoryId: `${trf.sourceBranchId}_${item.productId}`,
                organizationId: params.organizationId,
                branchId: trf.sourceBranchId,
                productId: item.productId,
                quantityAvailable: newQty,
                reorderLevel: Math.max(0, roundStockQty(Number(prod?.minimumStock ?? 5))),
                costPriceMinor: Math.max(0, Math.round(Number(prod?.costPriceMinor ?? 0))),
                sellingPriceMinor: Math.max(0, Math.round(Number(prod?.sellingPriceMinor ?? 0))),
                updatedAt: serverTimestamp(),
              })
            );
          }

          tx.update(doc(db, 'stockTransfers', params.transferId, 'items', item.itemId), {
            inTransitQuantity: reqBaseQty,
          });

          const movementId = makeId('mov');
          const reasonSuffix = resolvedSourceLoc ? ` from ${resolvedSourceLoc}` : '';
          tx.set(
            doc(db, 'stockMovements', movementId),
            cleanOptional({
              movementId,
              organizationId: params.organizationId,
              branchId: trf.sourceBranchId,
              locationId: srcLocData ? resolvedSourceLocId : undefined,
              locationName: resolvedSourceLoc,
              sourceLocationId: srcLocData ? resolvedSourceLocId : undefined,
              destinationLocationId: trf.destinationLocationId || undefined,
              productId: item.productId,
              movementType: 'transfer_out',
              quantity: -reqBaseQty,
              previousQuantity: srcLocData ? prevLocQty : prevQty,
              newQuantity: srcLocData ? newLocQty : newQty,
              enteredQuantity: enteredReqQty,
              enteredUnit: item.unitCode || normProd?.baseUnit || 'PCS',
              baseUnit: normProd?.baseUnit || 'PCS',
              conversionFactor: factor,
              referenceType: 'stockTransfer',
              referenceId: params.transferId,
              referenceNumber: trf.transferNumber,
              reason: `Dispatched transfer ${trf.transferNumber}${reasonSuffix}`.slice(0, 300),
              status: 'posted',
              performedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            })
          );
        }

        tx.update(
          trfRef,
          cleanOptional({
            status: 'in_transit',
            dispatchedBy: currentUser.uid,
            dispatchedAt: dispatchedAtIso,
            sourceLocation: resolvedSourceLoc,
            currentTransitLocation: resolvedTransit,
            dispatchCarrier: resolvedCarrier,
            estimatedArrival: resolvedEta,
            updatedAt: serverTimestamp(),
          })
        );
        return;
      }

      if (params.action === 'receive') {
        if (
          trf.status !== 'dispatched' &&
          trf.status !== 'in_transit' &&
          trf.status !== 'partially_received'
        ) {
          throw new Error('Transfer must be in transit before confirming receipt.');
        }

        const resolvedDestLocId =
          params.destinationLocationId?.trim() ||
          (typeof trf.destinationLocationId === 'string' && trf.destinationLocationId.trim()) ||
          getDefaultLocationId(trf.destinationBranchId);

        const isIntraBranch = trf.transferType === 'intra_branch' || trf.sourceBranchId === trf.destinationBranchId;
        const orgActiveProductById = new Map(orgActiveProducts.map((p) => [p.productId, p]));
        const resolutions = items.map((it) =>
          isIntraBranch
            ? { targetProductId: it.productId, matchType: 'exact_id' as const }
            : resolveDestinationBranchProduct({
                sourceProductId: it.productId,
                sourceProductName: it.productName,
                destinationBranchId: trf.destinationBranchId,
                products: orgActiveProducts,
                branchInventory: destBranchInventory,
              })
        );

        const newBranchProductIdByKey = new Map<string, string>();
        const newProductIdSet = new Set<string>();
        const effectiveTargetProductIds = resolutions.map((res, idx) => {
          if (res.matchType !== 'new_to_branch') {
            return res.targetProductId;
          }
          const it = items[idx];
          const srcProd = orgActiveProductById.get(it.productId);
          const dedupeKey =
            normalizeProductNameKey(srcProd?.name || it.productName) || it.productId;
          let allocatedId = newBranchProductIdByKey.get(dedupeKey);
          if (!allocatedId) {
            allocatedId = makeId('prd');
            newBranchProductIdByKey.set(dedupeKey, allocatedId);
            newProductIdSet.add(allocatedId);
          }
          return allocatedId;
        });

        const uniqueExistingDestProductIds = Array.from(
          new Set(effectiveTargetProductIds.filter((pid) => !newProductIdSet.has(pid)))
        );
        const uniqueExistingProductIds = Array.from(
          new Set([...items.map((it) => it.productId), ...uniqueExistingDestProductIds])
        );

        const destLocRef = doc(db, 'inventoryLocations', resolvedDestLocId);
        const destInvRefByProdId = new Map(
          Array.from(new Set(effectiveTargetProductIds)).map((pid) => [
            pid,
            doc(db, 'branchInventory', `${trf.destinationBranchId}_${pid}`),
          ])
        );
        const destLocInvRefByProdId = new Map(
          Array.from(new Set(effectiveTargetProductIds)).map((pid) => [
            pid,
            doc(db, 'locationInventory', getLocationInventoryDocId(resolvedDestLocId, pid)),
          ])
        );
        const prodRefById = new Map(
          uniqueExistingProductIds.map((pid) => [pid, doc(db, 'products', pid)])
        );

        const [destLocSnap, destInvSnapsArr, destLocInvSnapsArr, prodSnapsArr] = await Promise.all([
          tx.get(destLocRef),
          Promise.all(
            uniqueExistingDestProductIds.map((pid) => tx.get(destInvRefByProdId.get(pid)!))
          ),
          Promise.all(
            uniqueExistingDestProductIds.map((pid) => tx.get(destLocInvRefByProdId.get(pid)!))
          ),
          Promise.all(uniqueExistingProductIds.map((pid) => tx.get(prodRefById.get(pid)!))),
        ]);

        const destLocData = destLocSnap.exists() ? (destLocSnap.data() as InventoryLocation) : null;
        if (destLocData) {
          if (
            destLocData.organizationId !== params.organizationId ||
            destLocData.branchId !== trf.destinationBranchId
          ) {
            throw new Error('Destination location does not belong to the receiving branch.');
          }
          if (destLocData.status !== 'active') {
            throw new Error(`Destination location "${destLocData.name}" is inactive.`);
          }
        }

        const destInvSnapByProdId = new Map(
          uniqueExistingDestProductIds.map((pid, idx) => [pid, destInvSnapsArr[idx]])
        );
        const destLocInvSnapByProdId = new Map(
          uniqueExistingDestProductIds.map((pid, idx) => [pid, destLocInvSnapsArr[idx]])
        );
        const prodSnapById = new Map(
          uniqueExistingProductIds.map((pid, idx) => [pid, prodSnapsArr[idx]])
        );

        const resolvedHeaderDestLoc =
          params.destinationLocation?.trim().slice(0, 120) ||
          destLocData?.name?.slice(0, 120) ||
          (typeof trf.destinationLocation === 'string' ? trf.destinationLocation : undefined);

        let allFullyReceived = true;
        let hasAnyDiscrepancy = false;
        let totalProcessedNow = 0;
        const runningQtyByDestProdId = new Map<string, number>();
        const runningLocQtyByDestProdId = new Map<string, number>();
        const pendingDestWrites = new Map<
          string,
          { exists: boolean; newQty: number; putAwayBin?: string; prodData: Record<string, unknown> | null }
        >();
        const pendingDestLocWrites = new Map<
          string,
          {
            exists: boolean;
            newQty: number;
            reservedQty: number;
            putAwayBin?: string;
            prodData: Record<string, unknown> | null;
          }
        >();
        const createdBranchProductIds = new Set<string>();

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const resolution = resolutions[i];
          const targetProductId = effectiveTargetProductIds[i];
          const isNewBranchProduct = newProductIdSet.has(targetProductId);
          const factor = item.conversionFactor && item.conversionFactor > 0 ? item.conversionFactor : 1;
          const prevRec = Math.max(0, roundStockQty(Number(item.receivedQuantity || 0)));
          const prevDmg = Math.max(0, roundStockQty(Number(item.damagedQuantity || 0)));
          const prevMiss = Math.max(0, roundStockQty(Number(item.missingQuantity || 0)));
          const remainingQty = Math.max(
            0,
            roundStockQty(item.requestedQuantity - prevRec - prevDmg - prevMiss)
          );

          const recEntry = params.receipts?.find((r) => r.itemId === item.itemId);
          const recQty = Math.max(
            0,
            roundStockQty(recEntry ? recEntry.receivedQuantity : remainingQty)
          );
          const dmgQty = Math.max(0, roundStockQty(recEntry ? recEntry.damagedQuantity : 0));
          const missQty = Math.max(0, roundStockQty(recEntry?.missingQuantity ?? 0));

          if (roundStockQty(recQty + dmgQty + missQty) > roundStockQty(remainingQty + 0.0001)) {
            throw new Error(
              `${item.productName}: received (${recQty}) + damaged (${dmgQty}) + missing (${missQty}) exceeds remaining dispatched quantity (${remainingQty}).`
            );
          }

          totalProcessedNow += recQty + dmgQty + missQty;
          const totalRec = roundStockQty(prevRec + recQty);
          const totalDmg = roundStockQty(prevDmg + dmgQty);
          const totalMiss = roundStockQty(prevMiss + missQty);
          const recBaseQty = roundStockQty(recQty * factor);
          const remainingAfter = Math.max(
            0,
            roundStockQty(item.requestedQuantity - totalRec - totalDmg - totalMiss)
          );
          const remainingInTransitBaseQty = roundStockQty(remainingAfter * factor);

          const putAwayBin =
            recEntry?.destinationLocation?.trim().slice(0, 80) ||
            item.destinationLocation?.trim().slice(0, 80) ||
            resolvedHeaderDestLoc?.slice(0, 80);

          if (remainingAfter > 0.0001) {
            allFullyReceived = false;
          }
          if (totalDmg > 0 || totalMiss > 0 || remainingAfter > 0.0001) {
            hasAnyDiscrepancy = true;
          }

          if (recQty > 0) {
            const destSnap = destInvSnapByProdId.get(targetProductId);
            const destExists = Boolean(destSnap?.exists());
            const destLocInvSnap = destLocInvSnapByProdId.get(targetProductId);
            const destLocInvExists = Boolean(destLocInvSnap?.exists());
            const targetProdSnap = prodSnapById.get(targetProductId);
            const sourceProdSnap = prodSnapById.get(item.productId);
            const targetProdData = targetProdSnap?.exists() ? targetProdSnap.data() : null;
            const sourceProdData = sourceProdSnap?.exists() ? sourceProdSnap.data() : null;
            const effectiveProdData = targetProdData || sourceProdData;

            const baseQty = runningQtyByDestProdId.has(targetProductId)
              ? runningQtyByDestProdId.get(targetProductId)!
              : destExists
                ? roundStockQty(Number(destSnap?.data()?.quantityAvailable || 0))
                : 0;
            const newQty = roundStockQty(baseQty + recBaseQty);
            runningQtyByDestProdId.set(targetProductId, newQty);

            pendingDestWrites.set(targetProductId, {
              exists: destExists,
              newQty,
              putAwayBin: putAwayBin || pendingDestWrites.get(targetProductId)?.putAwayBin,
              prodData: effectiveProdData || null,
            });

            let baseLocQty = baseQty;
            let newLocQty = newQty;
            if (destLocData) {
              baseLocQty = runningLocQtyByDestProdId.has(targetProductId)
                ? runningLocQtyByDestProdId.get(targetProductId)!
                : destLocInvExists
                  ? roundStockQty(Number(destLocInvSnap?.data()?.quantityOnHand || 0))
                  : 0;
              newLocQty = roundStockQty(baseLocQty + recBaseQty);
              runningLocQtyByDestProdId.set(targetProductId, newLocQty);
              pendingDestLocWrites.set(targetProductId, {
                exists: destLocInvExists,
                newQty: newLocQty,
                reservedQty: destLocInvExists
                  ? Math.max(0, roundStockQty(Number(destLocInvSnap?.data()?.reservedQuantity || 0)))
                  : 0,
                putAwayBin: putAwayBin || pendingDestLocWrites.get(targetProductId)?.putAwayBin,
                prodData: effectiveProdData || null,
              });
            }

            if (isNewBranchProduct && !createdBranchProductIds.has(targetProductId)) {
              createdBranchProductIds.add(targetProductId);
              const trimOpt = (val: unknown, maxLen: number): string | undefined => {
                if (typeof val !== 'string') return undefined;
                const trimmed = val.trim().slice(0, maxLen);
                return trimmed.length > 0 ? trimmed : undefined;
              };
              const rawTax = sourceProdData?.taxCategory;
              const taxCategory =
                rawTax === 'standard' || rawTax === 'exempt' || rawTax === 'zero'
                  ? rawTax
                  : 'exempt';
              const rawUnitsPerPack = Number(sourceProdData?.unitsPerPack);
              const unitsPerPack =
                Number.isFinite(rawUnitsPerPack) &&
                Math.round(rawUnitsPerPack) >= 1 &&
                Math.round(rawUnitsPerPack) <= 10000
                  ? Math.round(rawUnitsPerPack)
                  : undefined;
              const rawWholesale = sourceProdData?.wholesalePriceMinor;
              const wholesalePriceMinor =
                typeof rawWholesale === 'number' && Number.isFinite(rawWholesale) && rawWholesale >= 0
                  ? Math.round(rawWholesale)
                  : undefined;

              tx.set(
                doc(db, 'products', targetProductId),
                cleanOptional({
                  productId: targetProductId,
                  organizationId: params.organizationId,
                  categoryId: trimOpt(sourceProdData?.categoryId, 128),
                  name:
                    trimOpt(sourceProdData?.name, 180) ||
                    trimOpt(item.productName, 180) ||
                    'Transferred Product',
                  sku:
                    trimOpt(sourceProdData?.sku, 64) ||
                    targetProductId.slice(0, 16).toUpperCase(),
                  barcode: trimOpt(sourceProdData?.barcode, 64),
                  description: trimOpt(sourceProdData?.description, 600),
                  brand: trimOpt(sourceProdData?.brand, 100),
                  itemType:
                    typeof sourceProdData?.itemType === 'string'
                      ? sourceProdData.itemType
                      : undefined,
                  canSell:
                    typeof sourceProdData?.canSell === 'boolean'
                      ? sourceProdData.canSell
                      : undefined,
                  trackInventory:
                    typeof sourceProdData?.trackInventory === 'boolean'
                      ? sourceProdData.trackInventory
                      : undefined,
                  canPurchase:
                    typeof sourceProdData?.canPurchase === 'boolean'
                      ? sourceProdData.canPurchase
                      : undefined,
                  isBomComponent:
                    typeof sourceProdData?.isBomComponent === 'boolean'
                      ? sourceProdData.isBomComponent
                      : undefined,
                  isInternalUse:
                    typeof sourceProdData?.isInternalUse === 'boolean'
                      ? sourceProdData.isInternalUse
                      : undefined,
                  allowBranchTransfer:
                    typeof sourceProdData?.allowBranchTransfer === 'boolean'
                      ? sourceProdData.allowBranchTransfer
                      : undefined,
                  trackExpiryBatch:
                    typeof sourceProdData?.trackExpiryBatch === 'boolean'
                      ? sourceProdData.trackExpiryBatch
                      : undefined,
                  allowDecimalQty:
                    typeof sourceProdData?.allowDecimalQty === 'boolean'
                      ? sourceProdData.allowDecimalQty
                      : undefined,
                  unit: trimOpt(sourceProdData?.unit, 40) || 'pcs',
                  baseUnit: trimOpt(sourceProdData?.baseUnit, 24),
                  units: Array.isArray(sourceProdData?.units) ? sourceProdData.units : undefined,
                  packUnit: trimOpt(sourceProdData?.packUnit, 40),
                  unitsPerPack,
                  imageUrl: trimOpt(sourceProdData?.imageUrl, 65536),
                  costPriceMinor: Math.max(0, Math.round(Number(sourceProdData?.costPriceMinor ?? 0))),
                  sellingPriceMinor: Math.max(
                    0,
                    Math.round(Number(sourceProdData?.sellingPriceMinor ?? 0))
                  ),
                  wholesalePriceMinor,
                  taxCategory,
                  taxCategoryOverride:
                    typeof sourceProdData?.taxCategoryOverride === 'boolean'
                      ? sourceProdData.taxCategoryOverride
                      : undefined,
                  minimumStock: Math.max(0, Math.round(Number(sourceProdData?.minimumStock ?? 5))),
                  availableBranchIds: [trf.destinationBranchId],
                  status: 'active',
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                })
              );
            }

            const movementId = makeId('mov');
            const binNote = putAwayBin ? ` -> ${putAwayBin}` : '';
            const matchNote =
              'matchedProduct' in resolution && resolution.matchedProduct
                ? ` -> matched existing "${resolution.matchedProduct.name}"`
                : isNewBranchProduct
                  ? ' -> created product for receiving branch'
                  : '';
            tx.set(
              doc(db, 'stockMovements', movementId),
              cleanOptional({
                movementId,
                organizationId: params.organizationId,
                branchId: trf.destinationBranchId,
                locationId: destLocData ? resolvedDestLocId : undefined,
                locationName: resolvedHeaderDestLoc,
                sourceLocationId: trf.sourceLocationId || undefined,
                destinationLocationId: destLocData ? resolvedDestLocId : undefined,
                productId: targetProductId,
                movementType: 'transfer_in',
                quantity: recBaseQty,
                previousQuantity: destLocData ? baseLocQty : baseQty,
                newQuantity: destLocData ? newLocQty : newQty,
                enteredQuantity: recQty,
                enteredUnit: item.unitCode || undefined,
                conversionFactor: factor,
                referenceType: 'stockTransfer',
                referenceId: params.transferId,
                referenceNumber: trf.transferNumber,
                reason: `Received transfer ${trf.transferNumber}${binNote}${matchNote}${dmgQty > 0 || missQty > 0 ? ` (damaged: ${dmgQty}, missing: ${missQty})` : ''}`.slice(
                  0,
                  300
                ),
                status: 'posted',
                performedBy: currentUser.uid,
                createdAt: serverTimestamp(),
              })
            );
          }

          if (
            recQty > 0 ||
            dmgQty > 0 ||
            missQty > 0 ||
            (putAwayBin && putAwayBin !== item.destinationLocation) ||
            item.inTransitQuantity !== remainingInTransitBaseQty
          ) {
            tx.update(
              doc(db, 'stockTransfers', params.transferId, 'items', item.itemId),
              cleanOptional({
                receivedQuantity: totalRec,
                damagedQuantity: totalDmg,
                missingQuantity: totalMiss,
                baseReceivedQty: roundStockQty(totalRec * factor),
                inTransitQuantity: remainingInTransitBaseQty,
                destinationLocation: putAwayBin || undefined,
              })
            );
          }
        }

        if (totalProcessedNow <= 0) {
          throw new Error('Enter at least 1 received, damaged, or missing unit to confirm receipt.');
        }

        for (const [targetProductId, writeInfo] of pendingDestWrites.entries()) {
          const destInvRef = destInvRefByProdId.get(targetProductId)!;
          if (writeInfo.exists) {
            tx.update(
              destInvRef,
              cleanOptional({
                quantityAvailable: writeInfo.newQty,
                storageLocation: writeInfo.putAwayBin || undefined,
                updatedAt: serverTimestamp(),
              })
            );
          } else {
            tx.set(
              destInvRef,
              cleanOptional({
                inventoryId: `${trf.destinationBranchId}_${targetProductId}`,
                organizationId: params.organizationId,
                branchId: trf.destinationBranchId,
                productId: targetProductId,
                quantityAvailable: writeInfo.newQty,
                reorderLevel: Math.max(0, Math.round(Number(writeInfo.prodData?.minimumStock ?? 5))),
                costPriceMinor: Math.max(
                  0,
                  Math.round(Number(writeInfo.prodData?.costPriceMinor ?? 0))
                ),
                sellingPriceMinor: Math.max(
                  0,
                  Math.round(Number(writeInfo.prodData?.sellingPriceMinor ?? 0))
                ),
                storageLocation: writeInfo.putAwayBin || undefined,
                updatedAt: serverTimestamp(),
              })
            );
          }
        }

        if (destLocData) {
          for (const [targetProductId, locWrite] of pendingDestLocWrites.entries()) {
            const destLocInvRef = destLocInvRefByProdId.get(targetProductId)!;
            const availQty = roundStockQty(locWrite.newQty - locWrite.reservedQty);
            if (locWrite.exists) {
              tx.update(
                destLocInvRef,
                cleanOptional({
                  quantityOnHand: locWrite.newQty,
                  availableQuantity: availQty,
                  binLabel: locWrite.putAwayBin || undefined,
                  updatedAt: serverTimestamp(),
                })
              );
            } else {
              tx.set(
                destLocInvRef,
                cleanOptional({
                  locationInventoryId: getLocationInventoryDocId(resolvedDestLocId, targetProductId),
                  organizationId: params.organizationId,
                  branchId: trf.destinationBranchId,
                  locationId: resolvedDestLocId,
                  productId: targetProductId,
                  sku:
                    typeof locWrite.prodData?.sku === 'string'
                      ? locWrite.prodData.sku.slice(0, 64)
                      : undefined,
                  quantityOnHand: locWrite.newQty,
                  reservedQuantity: 0,
                  availableQuantity: availQty,
                  damagedQuantity: 0,
                  inTransitQuantity: 0,
                  expiredQuantity: 0,
                  reorderLevel: Math.max(
                    0,
                    Math.round(Number(locWrite.prodData?.minimumStock ?? 5))
                  ),
                  costPriceMinor: Math.max(
                    0,
                    Math.round(Number(locWrite.prodData?.costPriceMinor ?? 0))
                  ),
                  sellingPriceMinor: Math.max(
                    0,
                    Math.round(Number(locWrite.prodData?.sellingPriceMinor ?? 0))
                  ),
                  binLabel: locWrite.putAwayBin || undefined,
                  updatedAt: serverTimestamp(),
                })
              );
            }
          }
        }

        const isCleanComplete = allFullyReceived && !hasAnyDiscrepancy;
        const deliveryStatusLabel = isCleanComplete ? 'Completed' : 'Partially Received';
        const finalTransit = `${deliveryStatusLabel} · ${resolvedHeaderDestLoc || 'Destination Location'}`.slice(
          0,
          160
        );
        const nowIso = new Date().toISOString();

        tx.update(
          trfRef,
          cleanOptional({
            status: isCleanComplete ? 'completed' : 'partially_received',
            receivedBy: currentUser.uid,
            receivedAt: nowIso,
            completedBy: isCleanComplete ? currentUser.uid : undefined,
            completedAt: isCleanComplete ? nowIso : undefined,
            discrepancyStatus: isCleanComplete ? 'none' : 'open',
            discrepancyNotes:
              !isCleanComplete && (params.discrepancyNotes?.trim() || params.notes?.trim())
                ? (params.discrepancyNotes?.trim() || params.notes?.trim() || '').slice(0, 400)
                : undefined,
            destinationLocation: resolvedHeaderDestLoc,
            currentTransitLocation: finalTransit,
            updatedAt: serverTimestamp(),
          })
        );
      }

      if (params.action === 'complete_intra') {
        const isIntra =
          trf.transferType === 'intra_branch' || trf.sourceBranchId === trf.destinationBranchId;
        if (!isIntra) {
          throw new Error('Direct completion is only supported for intra-branch transfers.');
        }
        if (!['draft', 'pending_approval', 'approved'].includes(trf.status)) {
          throw new Error('Only draft, pending, or approved intra-branch transfers can be completed directly.');
        }
        const srcLocId =
          (typeof trf.sourceLocationId === 'string' && trf.sourceLocationId.trim()) || '';
        const dstLocId =
          (typeof trf.destinationLocationId === 'string' && trf.destinationLocationId.trim()) || '';
        if (!srcLocId || !dstLocId || srcLocId === dstLocId) {
          throw new Error('Intra-branch transfers require two distinct locations.');
        }

        const uniqueProdIds = Array.from(new Set(items.map((it) => it.productId)));
        const orgRef = doc(db, 'organizations', params.organizationId);
        const srcLocRef = doc(db, 'inventoryLocations', srcLocId);
        const dstLocRef = doc(db, 'inventoryLocations', dstLocId);

        const srcLocInvRefByPid = new Map(
          uniqueProdIds.map((pid) => [
            pid,
            doc(db, 'locationInventory', getLocationInventoryDocId(srcLocId, pid)),
          ])
        );
        const dstLocInvRefByPid = new Map(
          uniqueProdIds.map((pid) => [
            pid,
            doc(db, 'locationInventory', getLocationInventoryDocId(dstLocId, pid)),
          ])
        );
        const branchInvRefByPid = new Map(
          uniqueProdIds.map((pid) => [
            pid,
            doc(db, 'branchInventory', `${trf.sourceBranchId}_${pid}`),
          ])
        );
        const prodRefByPid = new Map(uniqueProdIds.map((pid) => [pid, doc(db, 'products', pid)]));

        const [orgSnap, srcLocSnap, dstLocSnap, srcLocInvSnaps, dstLocInvSnaps, branchInvSnaps, prodSnaps] =
          await Promise.all([
            tx.get(orgRef),
            tx.get(srcLocRef),
            tx.get(dstLocRef),
            Promise.all(uniqueProdIds.map((pid) => tx.get(srcLocInvRefByPid.get(pid)!))),
            Promise.all(uniqueProdIds.map((pid) => tx.get(dstLocInvRefByPid.get(pid)!))),
            Promise.all(uniqueProdIds.map((pid) => tx.get(branchInvRefByPid.get(pid)!))),
            Promise.all(uniqueProdIds.map((pid) => tx.get(prodRefByPid.get(pid)!))),
          ]);

        if (!orgSnap.exists()) throw new Error('Organization not found.');
        if (!srcLocSnap.exists()) throw new Error('Source inventory location was not found.');
        if (!dstLocSnap.exists()) throw new Error('Destination inventory location was not found.');

        const srcLocData = srcLocSnap.data() as InventoryLocation;
        const dstLocData = dstLocSnap.data() as InventoryLocation;
        if (srcLocData.status !== 'active') {
          throw new Error(`Source location "${srcLocData.name}" is inactive.`);
        }
        if (dstLocData.status !== 'active') {
          throw new Error(`Destination location "${dstLocData.name}" is inactive.`);
        }

        const allowNegativeOrg = Boolean(orgSnap.data()?.allowNegativeInventory);
        const srcLocInvSnapByPid = new Map(
          uniqueProdIds.map((pid, idx) => [pid, srcLocInvSnaps[idx]])
        );
        const dstLocInvSnapByPid = new Map(
          uniqueProdIds.map((pid, idx) => [pid, dstLocInvSnaps[idx]])
        );
        const branchInvSnapByPid = new Map(
          uniqueProdIds.map((pid, idx) => [pid, branchInvSnaps[idx]])
        );
        const prodSnapByPid = new Map(uniqueProdIds.map((pid, idx) => [pid, prodSnaps[idx]]));

        const runningSrcQty = new Map<string, number>();
        const runningDstQty = new Map<string, number>();
        const srcLabel = trf.sourceLocation || srcLocData.name;
        const dstLabel = trf.destinationLocation || dstLocData.name;

        for (const item of items) {
          const factor =
            item.conversionFactor && item.conversionFactor > 0
              ? roundStockQty(item.conversionFactor)
              : 1;
          const reqQty = roundStockQty(Number(item.requestedQuantity || 0));
          const baseReqQty = roundStockQty(reqQty * factor);

          const prod = prodSnapByPid.get(item.productId)?.exists()
            ? (prodSnapByPid.get(item.productId)!.data() as Product)
            : null;
          const normProd = prod ? normalizeProduct(prod) : null;
          if (normProd && normProd.itemType === 'service' && !normProd.trackInventory) {
            throw new Error(`Service item "${item.productName}" does not track inventory for transfers.`);
          }

          const srcSnap = srcLocInvSnapByPid.get(item.productId)!;
          const dstSnap = dstLocInvSnapByPid.get(item.productId)!;
          const branchInvSnap = branchInvSnapByPid.get(item.productId);
          const legacyBranchQty =
            branchInvSnap && branchInvSnap.exists()
              ? roundStockQty(Number(branchInvSnap.data().quantityAvailable || 0))
              : 0;

          const prevSrcQty = runningSrcQty.has(item.productId)
            ? runningSrcQty.get(item.productId)!
            : srcSnap.exists()
              ? roundStockQty(Number(srcSnap.data().quantityOnHand || 0))
              : srcLocData.isDefault
                ? legacyBranchQty
                : 0;
          const nextSrcQty = roundStockQty(prevSrcQty - baseReqQty);

          if (!allowNegativeOrg && !srcLocData.allowNegativeStock && nextSrcQty < 0) {
            throw new Error(
              `Insufficient stock at ${srcLocData.name} for ${item.productName} (available ${prevSrcQty}, requested ${baseReqQty}).`
            );
          }
          runningSrcQty.set(item.productId, nextSrcQty);

          const prevDstQty = runningDstQty.has(item.productId)
            ? runningDstQty.get(item.productId)!
            : dstSnap.exists()
              ? roundStockQty(Number(dstSnap.data().quantityOnHand || 0))
              : dstLocData.isDefault
                ? legacyBranchQty
                : 0;
          const nextDstQty = roundStockQty(prevDstQty + baseReqQty);
          runningDstQty.set(item.productId, nextDstQty);

          tx.update(doc(db, 'stockTransfers', params.transferId, 'items', item.itemId), {
            receivedQuantity: reqQty,
            damagedQuantity: 0,
            missingQuantity: 0,
            inTransitQuantity: 0,
            baseReceivedQty: baseReqQty,
          });

          const outMovId = makeId('mov');
          tx.set(
            doc(db, 'stockMovements', outMovId),
            cleanOptional({
              movementId: outMovId,
              organizationId: params.organizationId,
              branchId: trf.sourceBranchId,
              locationId: srcLocId,
              locationName: srcLabel,
              sourceLocationId: srcLocId,
              destinationLocationId: dstLocId,
              productId: item.productId,
              movementType: 'transfer_out',
              quantity: -baseReqQty,
              previousQuantity: prevSrcQty,
              newQuantity: nextSrcQty,
              enteredQuantity: reqQty,
              enteredUnit: item.unitCode || normProd?.baseUnit || 'PCS',
              baseUnit: normProd?.baseUnit || 'PCS',
              conversionFactor: factor,
              referenceType: 'stockTransfer',
              referenceId: params.transferId,
              referenceNumber: trf.transferNumber,
              reason: `Internal transfer ${trf.transferNumber}: ${srcLabel} -> ${dstLabel}`.slice(
                0,
                300
              ),
              status: 'posted',
              performedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            })
          );

          const inMovId = makeId('mov');
          tx.set(
            doc(db, 'stockMovements', inMovId),
            cleanOptional({
              movementId: inMovId,
              organizationId: params.organizationId,
              branchId: trf.destinationBranchId,
              locationId: dstLocId,
              locationName: dstLabel,
              sourceLocationId: srcLocId,
              destinationLocationId: dstLocId,
              productId: item.productId,
              movementType: 'transfer_in',
              quantity: baseReqQty,
              previousQuantity: prevDstQty,
              newQuantity: nextDstQty,
              enteredQuantity: reqQty,
              enteredUnit: item.unitCode || normProd?.baseUnit || 'PCS',
              baseUnit: normProd?.baseUnit || 'PCS',
              conversionFactor: factor,
              referenceType: 'stockTransfer',
              referenceId: params.transferId,
              referenceNumber: trf.transferNumber,
              reason: `Internal transfer ${trf.transferNumber}: ${srcLabel} -> ${dstLabel}`.slice(
                0,
                300
              ),
              status: 'posted',
              performedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            })
          );
        }

        for (const [pid, newSrcQty] of runningSrcQty.entries()) {
          const srcSnap = srcLocInvSnapByPid.get(pid)!;
          const srcRef = srcLocInvRefByPid.get(pid)!;
          const prod = prodSnapByPid.get(pid)?.exists()
            ? (prodSnapByPid.get(pid)!.data() as Product)
            : null;
          const reserved = srcSnap.exists()
            ? Math.max(0, roundStockQty(Number(srcSnap.data().reservedQuantity || 0)))
            : 0;
          const avail = roundStockQty(newSrcQty - reserved);
          if (srcSnap.exists()) {
            tx.update(srcRef, {
              quantityOnHand: newSrcQty,
              availableQuantity: avail,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(
              srcRef,
              cleanOptional({
                locationInventoryId: getLocationInventoryDocId(srcLocId, pid),
                organizationId: params.organizationId,
                branchId: trf.sourceBranchId,
                locationId: srcLocId,
                productId: pid,
                sku: prod?.sku || undefined,
                quantityOnHand: newSrcQty,
                reservedQuantity: 0,
                availableQuantity: avail,
                damagedQuantity: 0,
                inTransitQuantity: 0,
                expiredQuantity: 0,
                reorderLevel: Math.max(0, roundStockQty(Number(prod?.minimumStock ?? 5))),
                costPriceMinor: Math.max(0, Math.round(Number(prod?.costPriceMinor ?? 0))),
                sellingPriceMinor: Math.max(0, Math.round(Number(prod?.sellingPriceMinor ?? 0))),
                updatedAt: serverTimestamp(),
              })
            );
          }
        }

        for (const [pid, newDstQty] of runningDstQty.entries()) {
          const dstSnap = dstLocInvSnapByPid.get(pid)!;
          const dstRef = dstLocInvRefByPid.get(pid)!;
          const prod = prodSnapByPid.get(pid)?.exists()
            ? (prodSnapByPid.get(pid)!.data() as Product)
            : null;
          const reserved = dstSnap.exists()
            ? Math.max(0, roundStockQty(Number(dstSnap.data().reservedQuantity || 0)))
            : 0;
          const avail = roundStockQty(newDstQty - reserved);
          if (dstSnap.exists()) {
            tx.update(dstRef, {
              quantityOnHand: newDstQty,
              availableQuantity: avail,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(
              dstRef,
              cleanOptional({
                locationInventoryId: getLocationInventoryDocId(dstLocId, pid),
                organizationId: params.organizationId,
                branchId: trf.destinationBranchId,
                locationId: dstLocId,
                productId: pid,
                sku: prod?.sku || undefined,
                quantityOnHand: newDstQty,
                reservedQuantity: 0,
                availableQuantity: avail,
                damagedQuantity: 0,
                inTransitQuantity: 0,
                expiredQuantity: 0,
                reorderLevel: Math.max(0, roundStockQty(Number(prod?.minimumStock ?? 5))),
                costPriceMinor: Math.max(0, Math.round(Number(prod?.costPriceMinor ?? 0))),
                sellingPriceMinor: Math.max(0, Math.round(Number(prod?.sellingPriceMinor ?? 0))),
                updatedAt: serverTimestamp(),
              })
            );
          }
        }

        const nowIso = new Date().toISOString();
        tx.update(
          trfRef,
          cleanOptional({
            status: 'completed',
            approvedBy: trf.approvedBy || currentUser.uid,
            dispatchedBy: trf.dispatchedBy || currentUser.uid,
            receivedBy: currentUser.uid,
            completedBy: currentUser.uid,
            dispatchedAt: trf.dispatchedAt || nowIso,
            receivedAt: nowIso,
            completedAt: nowIso,
            discrepancyStatus: 'none',
            currentTransitLocation: 'Completed · Direct Internal Transfer',
            updatedAt: serverTimestamp(),
          })
        );
      }
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      action: `transfer.${params.action}`,
      resourceType: 'stockTransfer',
      resourceId: params.transferId,
      details: `Executed ${params.action} on transfer ${params.transferId}`,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Insufficient') ||
        error.message.includes('Transfer must') ||
        error.message.includes('Only ') ||
        error.message.includes('Direct completion') ||
        error.message.includes('Intra-branch') ||
        error.message.includes('inactive') ||
        error.message.includes('location'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function resolveTransferDiscrepancy(params: {
  transferId: string;
  organizationId: string;
  action: 'write_off' | 'return_to_source' | 'accept_variance';
  notes?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `stockTransfers/${params.transferId}`;
  const items = await fetchTransferItems(params.transferId, params.organizationId);

  try {
    await runTransaction(db, async (tx) => {
      const trfRef = doc(db, 'stockTransfers', params.transferId);
      const trfSnap = await tx.get(trfRef);
      if (!trfSnap.exists()) throw new Error('Stock transfer not found.');
      const trf = trfSnap.data() as StockTransfer;
      if (trf.organizationId !== params.organizationId) {
        throw new Error('Transfer does not belong to this organization.');
      }
      if (trf.status !== 'partially_received' && trf.status !== 'received') {
        throw new Error('Only partially received or open-discrepancy transfers can be resolved.');
      }

      const resolvedSourceLocId =
        (typeof trf.sourceLocationId === 'string' && trf.sourceLocationId.trim()) ||
        getDefaultLocationId(trf.sourceBranchId);

      const srcLocRef = doc(db, 'inventoryLocations', resolvedSourceLocId);
      const srcInvRefs = items.map((it) =>
        doc(db, 'branchInventory', `${trf.sourceBranchId}_${it.productId}`)
      );
      const srcLocInvRefs = items.map((it) =>
        doc(db, 'locationInventory', getLocationInventoryDocId(resolvedSourceLocId, it.productId))
      );

      const [srcLocSnap, ...otherSnaps] = await Promise.all([
        tx.get(srcLocRef),
        ...srcInvRefs.map((r) => tx.get(r)),
        ...srcLocInvRefs.map((r) => tx.get(r)),
      ]);
      const srcInvSnaps = otherSnaps.slice(0, items.length);
      const srcLocInvSnaps = otherSnaps.slice(items.length);
      const srcLocData = srcLocSnap.exists() ? (srcLocSnap.data() as InventoryLocation) : null;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const factor = item.conversionFactor && item.conversionFactor > 0 ? item.conversionFactor : 1;
        const reqBase = roundStockQty((item.requestedQuantity || 0) * factor);
        const recBase = roundStockQty((item.receivedQuantity || 0) * factor);
        const varianceBase = Math.max(0, roundStockQty(reqBase - recBase));

        if (varianceBase > 0 && params.action === 'return_to_source') {
          const srcInvSnap = srcInvSnaps[i];
          const prevBranchQty = srcInvSnap.exists()
            ? roundStockQty(Number(srcInvSnap.data().quantityAvailable || 0))
            : 0;
          const nextBranchQty = roundStockQty(prevBranchQty + varianceBase);
          if (srcInvSnap.exists()) {
            tx.update(srcInvRefs[i], {
              quantityAvailable: nextBranchQty,
              updatedAt: serverTimestamp(),
            });
          }

          let prevLocQty = prevBranchQty;
          let nextLocQty = nextBranchQty;
          if (srcLocData) {
            const srcLocInvSnap = srcLocInvSnaps[i];
            prevLocQty = srcLocInvSnap.exists()
              ? roundStockQty(Number(srcLocInvSnap.data().quantityOnHand || 0))
              : 0;
            nextLocQty = roundStockQty(prevLocQty + varianceBase);
            const reservedQty = srcLocInvSnap.exists()
              ? Math.max(0, roundStockQty(Number(srcLocInvSnap.data().reservedQuantity || 0)))
              : 0;
            if (srcLocInvSnap.exists()) {
              tx.update(srcLocInvRefs[i], {
                quantityOnHand: nextLocQty,
                availableQuantity: roundStockQty(nextLocQty - reservedQty),
                updatedAt: serverTimestamp(),
              });
            }
          }

          const movementId = makeId('mov');
          tx.set(
            doc(db, 'stockMovements', movementId),
            cleanOptional({
              movementId,
              organizationId: params.organizationId,
              branchId: trf.sourceBranchId,
              locationId: srcLocData ? resolvedSourceLocId : undefined,
              locationName: srcLocData?.name || trf.sourceLocation,
              destinationLocationId: srcLocData ? resolvedSourceLocId : undefined,
              productId: item.productId,
              movementType: 'transfer_return',
              quantity: varianceBase,
              previousQuantity: srcLocData ? prevLocQty : prevBranchQty,
              newQuantity: srcLocData ? nextLocQty : nextBranchQty,
              baseUnit: item.unitCode || 'PCS',
              conversionFactor: factor,
              referenceType: 'stockTransfer',
              referenceId: params.transferId,
              referenceNumber: trf.transferNumber,
              reason: `Discrepancy returned to source (${trf.transferNumber})${params.notes ? `: ${params.notes}` : ''}`.slice(0, 300),
              status: 'posted',
              performedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            })
          );
        } else if (varianceBase > 0) {
          const srcLocInvSnap = srcLocInvSnaps[i];
          const srcInvSnap = srcInvSnaps[i];
          const currQty = srcLocInvSnap?.exists()
            ? roundStockQty(Number(srcLocInvSnap.data().quantityOnHand || 0))
            : srcInvSnap?.exists()
              ? roundStockQty(Number(srcInvSnap.data().quantityAvailable || 0))
              : 0;
          const movementId = makeId('mov');
          tx.set(
            doc(db, 'stockMovements', movementId),
            cleanOptional({
              movementId,
              organizationId: params.organizationId,
              branchId: trf.destinationBranchId,
              locationId: trf.destinationLocationId || undefined,
              locationName: trf.destinationLocation || undefined,
              productId: item.productId,
              movementType: 'transfer_discrepancy_writeoff',
              quantity: 0,
              previousQuantity: currQty,
              newQuantity: currQty,
              baseUnit: item.unitCode || 'PCS',
              conversionFactor: factor,
              referenceType: 'stockTransfer',
              referenceId: params.transferId,
              referenceNumber: trf.transferNumber,
              reason: `${params.action === 'write_off' ? 'Written off' : 'Variance accepted'} for ${trf.transferNumber} (${varianceBase} base)${params.notes ? `: ${params.notes}` : ''}`.slice(0, 300),
              status: 'posted',
              performedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            })
          );
        }

        if ((item.inTransitQuantity || 0) !== 0) {
          tx.update(doc(db, 'stockTransfers', params.transferId, 'items', item.itemId), {
            inTransitQuantity: 0,
          });
        }
      }

      const nowIso = new Date().toISOString();
      tx.update(
        trfRef,
        cleanOptional({
          status: 'completed',
          discrepancyStatus: 'resolved',
          discrepancyResolutionAction: params.action,
          discrepancyResolvedBy: currentUser.uid,
          discrepancyResolvedAt: nowIso,
          discrepancyNotes: params.notes?.trim().slice(0, 400) || trf.discrepancyNotes,
          completedBy: currentUser.uid,
          completedAt: nowIso,
          updatedAt: serverTimestamp(),
        })
      );
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'transfer.resolve_discrepancy',
      resourceType: 'stockTransfer',
      resourceId: params.transferId,
      details: `Resolved discrepancy on transfer ${params.transferId} via ${params.action}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// CASH REGISTER SESSIONS
// ============================================================================
export async function openCashSession(params: {
  organizationId: string;
  branchId: string;
  cashierName: string;
  openingBalanceMinor: number;
}): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const sessionId = makeId('cs');
  const path = `cashSessions/${sessionId}`;

  const safeOpeningMinor = Math.max(0, Math.round(Number(params.openingBalanceMinor) || 0));

  try {
    await setDoc(
      doc(db, 'cashSessions', sessionId),
      cleanOptional({
        sessionId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        cashierId: currentUser.uid,
        cashierName: params.cashierName?.trim() || undefined,
        openingBalanceMinor: safeOpeningMinor,
        cashSalesMinor: 0,
        cashRefundsMinor: 0,
        cashDepositsMinor: 0,
        cashWithdrawalsMinor: 0,
        expectedClosingBalanceMinor: safeOpeningMinor,
        status: 'open',
        openedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'cashSession.open',
      resourceType: 'cashSession',
      resourceId: sessionId,
      details: `Opened cash shift with opening float ${params.openingBalanceMinor}`,
    });
    return sessionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function recordCashMovement(params: {
  sessionId: string;
  organizationId: string;
  branchId: string;
  type: 'deposit' | 'withdrawal';
  amountMinor: number;
  notes?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `cashSessions/${params.sessionId}`;
  const txId = makeId('cstx');

  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'cashSessions', params.sessionId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Cash session not found.');
      const data = snap.data();
      if (data.status !== 'open') throw new Error('Cash session is already closed.');

      const amt = Math.max(0, Math.round(params.amountMinor));
      const nextDeposits =
        Number(data.cashDepositsMinor || 0) + (params.type === 'deposit' ? amt : 0);
      const nextWithdrawals =
        Number(data.cashWithdrawalsMinor || 0) + (params.type === 'withdrawal' ? amt : 0);
      const nextExpected =
        Number(data.expectedClosingBalanceMinor || 0) +
        (params.type === 'deposit' ? amt : -amt);

      tx.update(ref, {
        cashDepositsMinor: nextDeposits,
        cashWithdrawalsMinor: nextWithdrawals,
        expectedClosingBalanceMinor: nextExpected,
        updatedAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'cashSessions', params.sessionId, 'transactions', txId),
        cleanOptional({
          transactionId: txId,
          sessionId: params.sessionId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          type: params.type,
          amountMinor: amt,
          notes: params.notes?.trim(),
          performedBy: currentUser.uid,
          createdAt: serverTimestamp(),
        })
      );
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function closeCashSession(params: {
  sessionId: string;
  organizationId: string;
  branchId: string;
  actualClosingBalanceMinor: number;
  blindClose?: boolean;
  closingDenominations?: CashDenominationEntry[];
}): Promise<{ differenceMinor: number }> {
  const path = `cashSessions/${params.sessionId}`;
  let diff = 0;

  const sanitizedDenoms = params.closingDenominations
    ?.filter((d) => d.count > 0 && d.unitValueMinor > 0)
    .slice(0, 30)
    .map((d) => ({
      label: d.label.trim().slice(0, 32),
      unitValueMinor: Math.max(0, Math.round(d.unitValueMinor)),
      count: Math.max(0, Math.round(d.count)),
      totalMinor: Math.max(0, Math.round(d.unitValueMinor * d.count)),
    }));

  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'cashSessions', params.sessionId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Cash session not found.');
      const data = snap.data();
      if (data.status !== 'open') throw new Error('Cash session is already closed.');

      const actual = Math.max(0, Math.round(params.actualClosingBalanceMinor));
      const expected = Number(data.expectedClosingBalanceMinor || 0);
      diff = actual - expected;

      tx.update(
        ref,
        cleanOptional({
          actualClosingBalanceMinor: actual,
          differenceMinor: diff,
          blindClose: params.blindClose !== undefined ? Boolean(params.blindClose) : undefined,
          closingDenominations:
            sanitizedDenoms && sanitizedDenoms.length > 0 ? sanitizedDenoms : undefined,
          status: 'closed',
          closedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    if (diff !== 0) {
      void createNotification({
        organizationId: params.organizationId,
        branchId: params.branchId,
        type: 'cash_discrepancy',
        title: 'Cash Drawer Discrepancy Detected',
        message: `Shift ${params.sessionId} closed with variance of ${diff} minor units.`,
      });
    }

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'cashSession.close',
      resourceType: 'cashSession',
      resourceId: params.sessionId,
      details: `Closed cash session${params.blindClose ? ' (blind count)' : ''} with differenceMinor=${diff}`,
    });

    return { differenceMinor: diff };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function approveCashSession(
  sessionId: string,
  organizationId: string,
  branchId: string
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `cashSessions/${sessionId}`;
  try {
    await updateDoc(doc(db, 'cashSessions', sessionId), {
      status: 'approved',
      approvedBy: currentUser.uid,
      updatedAt: serverTimestamp(),
    });
    void recordAuditLog({
      organizationId,
      branchId,
      action: 'cashSession.approve',
      resourceType: 'cashSession',
      resourceId: sessionId,
      details: `Supervisor approved closed cash session ${sessionId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reopenCashSession(params: {
  sessionId: string;
  organizationId: string;
  branchId: string;
  reason?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `cashSessions/${params.sessionId}`;
  const trimmedReason = params.reason?.trim().slice(0, 300);

  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'cashSessions', params.sessionId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Cash session not found.');
      const data = snap.data();
      if (data.status === 'approved') {
        throw new Error('Approved cash sessions are locked and cannot be reopened.');
      }
      if (data.status !== 'closed') {
        throw new Error('Only closed cash sessions can be reopened.');
      }

      const nextReopenCount = Number(data.reopenCount || 0) + 1;
      tx.update(ref, {
        status: 'open',
        reopenedBy: currentUser.uid,
        reopenedAt: serverTimestamp(),
        reopenCount: nextReopenCount,
        reopenReason: trimmedReason ? trimmedReason : deleteField(),
        actualClosingBalanceMinor: deleteField(),
        differenceMinor: deleteField(),
        blindClose: deleteField(),
        closingDenominations: deleteField(),
        closedAt: deleteField(),
        updatedAt: serverTimestamp(),
      });
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'cashSession.reopen',
      resourceType: 'cashSession',
      resourceId: params.sessionId,
      details: trimmedReason
        ? `Reopened closed cash session ${params.sessionId}: ${trimmedReason}`
        : `Reopened closed cash session ${params.sessionId}`,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('cannot be reopened') ||
        error.message.includes('Only closed cash sessions') ||
        error.message.includes('Cash session not found'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCashSessionOpeningBalance(params: {
  sessionId: string;
  organizationId: string;
  branchId: string;
  openingBalanceMinor: number;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `cashSessions/${params.sessionId}`;
  const safeOpening = Math.max(0, Math.round(Number(params.openingBalanceMinor) || 0));
  let previousOpening = 0;

  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'cashSessions', params.sessionId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Cash session not found.');
      const data = snap.data();
      if (data.status !== 'open') {
        throw new Error('Cash session must be open to edit its opening balance.');
      }

      previousOpening = Number(data.openingBalanceMinor || 0);
      const nextExpected =
        safeOpening +
        Number(data.cashSalesMinor || 0) -
        Number(data.cashRefundsMinor || 0) +
        Number(data.cashDepositsMinor || 0) -
        Number(data.cashWithdrawalsMinor || 0);

      tx.update(ref, {
        openingBalanceMinor: safeOpening,
        expectedClosingBalanceMinor: nextExpected,
        updatedAt: serverTimestamp(),
      });
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'cashSession.editOpening',
      resourceType: 'cashSession',
      resourceId: params.sessionId,
      details: `Updated opening float from ${previousOpening} to ${safeOpening} minor units`,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('must be open') || error.message.includes('Cash session not found'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// EXPENSES
// ============================================================================
export async function createExpense(params: {
  organizationId: string;
  branchId: string;
  category: string;
  description: string;
  amountMinor: number;
  expenseDate: string;
  attachmentNote?: string;
  paymentSource?: ExpensePaymentSource;
  cashSessionId?: string;
  autoApprove?: boolean;
  deductFromCashNow?: boolean;
}): Promise<{
  expenseId: string;
  approvalStatus: ExpenseApprovalStatus;
  cashDeducted: boolean;
}> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const expenseId = makeId('exp');
  const path = `expenses/${expenseId}`;
  const safeAmount = Math.max(0, Math.round(Number(params.amountMinor) || 0));
  const paymentSource: ExpensePaymentSource =
    params.paymentSource || (params.cashSessionId ? 'cash_drawer' : 'petty_cash');
  const shouldAutoApprove = Boolean(params.autoApprove);
  const approvalStatus: ExpenseApprovalStatus = shouldAutoApprove ? 'approved' : 'pending';
  const shouldDeductCash = Boolean(
    paymentSource === 'cash_drawer' &&
      params.cashSessionId &&
      (shouldAutoApprove || params.deductFromCashNow)
  );
  const dateKey = params.expenseDate || getDateKey();
  const summaryId = `${params.branchId}_${dateKey}`;
  const txId = shouldDeductCash ? makeId('cstx') : '';

  try {
    await runTransaction(db, async (tx) => {
      const expRef = doc(db, 'expenses', expenseId);
      const sessionRef =
        shouldDeductCash && params.cashSessionId
          ? doc(db, 'cashSessions', params.cashSessionId)
          : null;
      const sumRef = shouldAutoApprove ? doc(db, 'branchDailySummaries', summaryId) : null;

      const [sessionSnap, sumSnap] = await Promise.all([
        sessionRef ? tx.get(sessionRef) : Promise.resolve(null),
        sumRef ? tx.get(sumRef) : Promise.resolve(null),
      ]);

      if (shouldDeductCash) {
        if (!sessionSnap || !sessionSnap.exists()) {
          throw new Error('Selected cash register shift was not found.');
        }
        const sData = sessionSnap.data();
        if (sData.status !== 'open') {
          throw new Error('Selected cash register shift is closed. Reopen it or choose another payment source.');
        }
        if (sData.organizationId !== params.organizationId || sData.branchId !== params.branchId) {
          throw new Error('Selected cash register shift belongs to a different branch.');
        }

        const nextWithdrawals = Number(sData.cashWithdrawalsMinor || 0) + safeAmount;
        const nextExpected = Number(sData.expectedClosingBalanceMinor || 0) - safeAmount;

        tx.update(sessionRef!, {
          cashWithdrawalsMinor: nextWithdrawals,
          expectedClosingBalanceMinor: nextExpected,
          updatedAt: serverTimestamp(),
        });

        tx.set(
          doc(db, 'cashSessions', params.cashSessionId!, 'transactions', txId),
          cleanOptional({
            transactionId: txId,
            sessionId: params.cashSessionId!,
            organizationId: params.organizationId,
            branchId: params.branchId,
            type: 'withdrawal',
            amountMinor: safeAmount,
            referenceId: expenseId,
            notes: `Expense: ${params.category.trim()} — ${params.description.trim()}`.slice(0, 300),
            performedBy: currentUser.uid,
            createdAt: serverTimestamp(),
          })
        );
      }

      tx.set(
        expRef,
        cleanOptional({
          expenseId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          category: params.category.trim(),
          description: params.description.trim(),
          amountMinor: safeAmount,
          expenseDate: dateKey,
          attachmentNote: params.attachmentNote?.trim(),
          paymentSource,
          cashSessionId: params.cashSessionId || undefined,
          cashDeducted: shouldDeductCash,
          submittedBy: currentUser.uid,
          approvalStatus,
          approvedBy: shouldAutoApprove ? currentUser.uid : undefined,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      if (shouldAutoApprove && sumRef) {
        if (sumSnap && sumSnap.exists()) {
          const prev = sumSnap.data();
          tx.update(sumRef, {
            expensesMinor: Number(prev.expensesMinor || 0) + safeAmount,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(sumRef, {
            summaryId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            dateKey,
            salesCount: 0,
            revenueMinor: 0,
            cogsMinor: 0,
            discountsMinor: 0,
            refundsMinor: 0,
            expensesMinor: safeAmount,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: shouldAutoApprove ? 'expense.create_approved' : 'expense.create',
      resourceType: 'expense',
      resourceId: expenseId,
      details: `${shouldAutoApprove ? 'Recorded & approved' : 'Submitted'} ${params.category} expense (${paymentSource}${shouldDeductCash ? ', deducted from cash register' : ''}): ${params.description}`,
    });

    return { expenseId, approvalStatus, cashDeducted: shouldDeductCash };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('cash register shift') ||
        error.message.includes('Authentication required'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function decideExpense(params: {
  expenseId: string;
  organizationId: string;
  branchId: string;
  decision: 'approved' | 'rejected';
  amountMinor: number;
}): Promise<{ cashDeductedNow: boolean; cashSessionClosed: boolean }> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `expenses/${params.expenseId}`;
  let cashDeductedNow = false;
  let cashSessionClosed = false;

  try {
    await runTransaction(db, async (tx) => {
      const expRef = doc(db, 'expenses', params.expenseId);
      const expSnap = await tx.get(expRef);
      if (!expSnap.exists()) throw new Error('Expense not found.');
      const expData = expSnap.data();
      if (expData.approvalStatus !== 'pending') {
        throw new Error('Expense decision already recorded.');
      }

      const dateKey =
        typeof expData.expenseDate === 'string' && expData.expenseDate.length >= 8
          ? expData.expenseDate
          : getDateKey();
      const summaryId = `${params.branchId}_${dateKey}`;
      const sumRef = doc(db, 'branchDailySummaries', summaryId);
      const safeAmount = Math.max(0, Math.round(Number(expData.amountMinor ?? params.amountMinor) || 0));

      const linkedSessionId =
        typeof expData.cashSessionId === 'string' && expData.cashSessionId
          ? expData.cashSessionId
          : null;
      const needsDrawerCheck =
        params.decision === 'approved' &&
        expData.paymentSource === 'cash_drawer' &&
        Boolean(linkedSessionId) &&
        !expData.cashDeducted;

      const sessionRef =
        needsDrawerCheck && linkedSessionId
          ? doc(db, 'cashSessions', linkedSessionId)
          : null;

      const [sumSnap, sessionSnap] = await Promise.all([
        params.decision === 'approved' ? tx.get(sumRef) : Promise.resolve(null),
        sessionRef ? tx.get(sessionRef) : Promise.resolve(null),
      ]);

      const expUpdate: Record<string, unknown> = {
        approvalStatus: params.decision,
        approvedBy: currentUser.uid,
        updatedAt: serverTimestamp(),
      };

      if (needsDrawerCheck && sessionRef && sessionSnap && sessionSnap.exists()) {
        const sData = sessionSnap.data();
        if (sData.status === 'open') {
          const txId = makeId('cstx');
          tx.update(sessionRef, {
            cashWithdrawalsMinor: Number(sData.cashWithdrawalsMinor || 0) + safeAmount,
            expectedClosingBalanceMinor: Number(sData.expectedClosingBalanceMinor || 0) - safeAmount,
            updatedAt: serverTimestamp(),
          });
          tx.set(
            doc(db, 'cashSessions', linkedSessionId!, 'transactions', txId),
            cleanOptional({
              transactionId: txId,
              sessionId: linkedSessionId!,
              organizationId: params.organizationId,
              branchId: params.branchId,
              type: 'withdrawal',
              amountMinor: safeAmount,
              referenceId: params.expenseId,
              notes: `Expense: ${String(expData.category || 'Expense')} — ${String(expData.description || '')}`.slice(0, 300),
              performedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            })
          );
          expUpdate.cashDeducted = true;
          cashDeductedNow = true;
        } else {
          cashSessionClosed = true;
        }
      } else if (needsDrawerCheck) {
        cashSessionClosed = true;
      }

      tx.update(expRef, expUpdate);

      if (params.decision === 'approved') {
        if (sumSnap && sumSnap.exists()) {
          const prev = sumSnap.data();
          tx.update(sumRef, {
            expensesMinor: Number(prev.expensesMinor || 0) + safeAmount,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(sumRef, {
            summaryId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            dateKey,
            salesCount: 0,
            revenueMinor: 0,
            cogsMinor: 0,
            discountsMinor: 0,
            refundsMinor: 0,
            expensesMinor: safeAmount,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: `expense.${params.decision}`,
      resourceType: 'expense',
      resourceId: params.expenseId,
      details: `Expense ${params.expenseId} ${params.decision}${cashDeductedNow ? ' (deducted from cash register)' : ''}`,
    });

    return { cashDeductedNow, cashSessionClosed };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Expense not found') ||
        error.message.includes('already recorded'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
