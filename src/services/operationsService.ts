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
import type {
  BranchInventory,
  CashDenominationEntry,
  ExpenseApprovalStatus,
  ExpensePaymentSource,
  PriceTier,
  Product,
  Purchase,
  PurchaseItem,
  SinglePaymentMethod,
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
export async function createPurchaseOrder(params: {
  organizationId: string;
  branchId: string;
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

  // Receive Goods atomically into branchInventory (supports partial PO receiving & backorders)
  const poItems = await fetchPurchaseItems(params.purchaseId, params.organizationId);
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
      const poItemRefs = linePlans.map((l) =>
        doc(db, 'purchases', params.purchaseId, 'items', l.item.itemId)
      );
      const invRefs = linePlans.map((l) =>
        doc(db, 'branchInventory', `${params.branchId}_${l.item.productId}`)
      );
      const prodRefs = linePlans.map((l) => doc(db, 'products', l.item.productId));

      const [poSnap, ...otherSnaps] = await Promise.all([
        tx.get(poRef),
        ...poItemRefs.map((r) => tx.get(r)),
        ...invRefs.map((r) => tx.get(r)),
        ...prodRefs.map((r) => tx.get(r)),
      ]);

      if (!poSnap.exists()) throw new Error('Purchase order not found.');
      const po = poSnap.data();
      if (po.status !== 'approved' && po.status !== 'partially_received') {
        throw new Error('Only approved or partially received purchase orders can be received.');
      }

      const poItemSnaps = otherSnaps.slice(0, linePlans.length);
      const invSnaps = otherSnaps.slice(linePlans.length, linePlans.length * 2);
      const prodSnaps = otherSnaps.slice(linePlans.length * 2);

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
            productId: item.productId,
            movementType: 'purchase_receipt',
            quantity: baseAddQty,
            previousQuantity: prevQty,
            newQuantity: newQty,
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
                ? `Goods received for ${po.purchaseNumber} (${receiveNowQty} ${item.unitCode || normProd?.baseUnit || 'PCS'}${partialNote}, incl. landed cost)`
                : `Goods received for ${po.purchaseNumber} (${receiveNowQty} ${item.unitCode || normProd?.baseUnit || 'PCS'}${partialNote})`,
            status: 'posted',
            performedBy: currentUser.uid,
            createdAt: serverTimestamp(),
          })
        );
      }

      nextPoStatus = allLinesCompleted ? 'received' : 'partially_received';
      tx.update(poRef, {
        status: nextPoStatus,
        landedCostMinor: Number(po.landedCostMinor || 0) + safeLandedCost,
        receivedBy: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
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
    if (error instanceof Error && error.message.includes('Quantity')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// INTER-BRANCH STOCK TRANSFERS
// ============================================================================
export async function createStockTransfer(params: {
  organizationId: string;
  sourceBranchId: string;
  destinationBranchId: string;
  sourceLocation?: string;
  destinationLocation?: string;
  currentTransitLocation?: string;
  dispatchCarrier?: string;
  estimatedArrival?: string;
  notes?: string;
  submitForApproval: boolean;
  items: Array<{
    productId: string;
    productName: string;
    unitCode?: string;
    unitName?: string;
    conversionFactor?: number;
    requestedQuantity: number;
    sourceLocation?: string;
    destinationLocation?: string;
  }>;
}): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  if (params.sourceBranchId === params.destinationBranchId) {
    throw new Error('Source and destination branches must be different.');
  }
  if (params.items.length === 0) throw new Error('Select at least one product to transfer.');

  await enforceServerEntitlement({
    organizationId: params.organizationId,
    featureKey: 'stock_transfers',
  });

  const transferId = makeId('trf');
  const transferNumber = `TRF-${getDateKey().replace(/-/g, '')}-${transferId.slice(-5).toUpperCase()}`;
  const path = `stockTransfers/${transferId}`;

  const sourceLoc = params.sourceLocation?.trim().slice(0, 120) || undefined;
  const destLoc = params.destinationLocation?.trim().slice(0, 120) || undefined;
  const transitLoc = params.currentTransitLocation?.trim().slice(0, 160) || undefined;
  const carrier = params.dispatchCarrier?.trim().slice(0, 120) || undefined;
  const eta = params.estimatedArrival?.trim().slice(0, 64) || undefined;

  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'stockTransfers', transferId),
      cleanOptional({
        transferId,
        transferNumber,
        organizationId: params.organizationId,
        sourceBranchId: params.sourceBranchId,
        destinationBranchId: params.destinationBranchId,
        sourceLocation: sourceLoc,
        destinationLocation: destLoc,
        currentTransitLocation: transitLoc,
        dispatchCarrier: carrier,
        estimatedArrival: eta,
        status: params.submitForApproval ? 'pending_approval' : 'draft',
        notes: params.notes?.trim().slice(0, 400),
        requestedBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    for (const item of params.items) {
      const itemId = makeId('tri');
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
          conversionFactor:
            item.conversionFactor && item.conversionFactor > 0
              ? roundStockQty(item.conversionFactor)
              : 1,
          sourceLocation: (item.sourceLocation || sourceLoc)?.trim().slice(0, 80) || undefined,
          destinationLocation: (item.destinationLocation || destLoc)?.trim().slice(0, 80) || undefined,
          requestedQuantity: roundStockQty(item.requestedQuantity),
          receivedQuantity: 0,
          damagedQuantity: 0,
        })
      );
    }

    await batch.commit();

    const routeDesc = `${sourceLoc ? `${params.sourceBranchId} (${sourceLoc})` : params.sourceBranchId} -> ${destLoc ? `${params.destinationBranchId} (${destLoc})` : params.destinationBranchId}`;

    void createNotification({
      organizationId: params.organizationId,
      branchId: params.destinationBranchId,
      type: 'stock_transfer',
      title: `New Stock Transfer ${transferNumber}`,
      message: `Transfer request created: ${routeDesc}.`,
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.sourceBranchId,
      action: 'transfer.create',
      resourceType: 'stockTransfer',
      resourceId: transferId,
      details: `Created transfer ${transferNumber} (${routeDesc})`,
    });

    return transferId;
  } catch (error) {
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
  action: 'submit' | 'approve' | 'reject' | 'cancel' | 'dispatch' | 'update_location' | 'receive';
  sourceLocation?: string;
  destinationLocation?: string;
  currentTransitLocation?: string;
  dispatchCarrier?: string;
  estimatedArrival?: string;
  notes?: string;
  receipts?: Array<{
    itemId: string;
    receivedQuantity: number;
    damagedQuantity: number;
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
    try {
      const updates: Record<string, unknown> = {
        status: statusMap[params.action],
        updatedAt: serverTimestamp(),
      };
      if (params.action === 'approve' || params.action === 'reject') {
        updates.approvedBy = currentUser.uid;
      }
      await updateDoc(doc(db, 'stockTransfers', params.transferId), updates);
      void recordAuditLog({
        organizationId: params.organizationId,
        action: `transfer.${params.action}`,
        resourceType: 'stockTransfer',
        resourceId: params.transferId,
        details: `Stock transfer ${params.transferId} -> ${statusMap[params.action]}`,
      });
      return;
    } catch (error) {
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
  if (params.action === 'receive') {
    const preTrfSnap = await getDoc(doc(db, 'stockTransfers', params.transferId));
    const preDestBranchId = preTrfSnap.exists()
      ? (preTrfSnap.data().destinationBranchId as string | undefined)
      : undefined;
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
      const trf = trfSnap.data();

      if (params.action === 'dispatch') {
        if (trf.status !== 'approved') {
          throw new Error('Only approved transfers can be dispatched.');
        }
        const orgRef = doc(db, 'organizations', params.organizationId);
        const invRefs = items.map((it) =>
          doc(db, 'branchInventory', `${trf.sourceBranchId}_${it.productId}`)
        );
        const prodRefs = items.map((it) => doc(db, 'products', it.productId));
        const [orgSnap, ...restSnaps] = await Promise.all([
          tx.get(orgRef),
          ...invRefs.map((r) => tx.get(r)),
          ...prodRefs.map((r) => tx.get(r)),
        ]);
        const invSnaps = restSnaps.slice(0, items.length);
        const prodSnaps = restSnaps.slice(items.length);
        const allowNegative = Boolean(orgSnap.data()?.allowNegativeInventory);

        const resolvedSourceLoc =
          params.sourceLocation?.trim().slice(0, 120) ||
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

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const factor = item.conversionFactor && item.conversionFactor > 0 ? item.conversionFactor : 1;
          const enteredReqQty = roundStockQty(Number(item.requestedQuantity || 0));
          const reqBaseQty = roundStockQty(enteredReqQty * factor);
          const invSnap = invSnaps[i];
          const prod = prodSnaps[i].exists() ? (prodSnaps[i].data() as Product) : null;
          const normProd = prod ? normalizeProduct(prod) : null;
          if (normProd && !normProd.allowBranchTransfer) {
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
          const movementId = makeId('mov');
          const reasonSuffix = resolvedSourceLoc ? ` from ${resolvedSourceLoc}` : '';
          tx.set(
            doc(db, 'stockMovements', movementId),
            cleanOptional({
              movementId,
              organizationId: params.organizationId,
              branchId: trf.sourceBranchId,
              productId: item.productId,
              movementType: 'transfer_out',
              quantity: -reqBaseQty,
              previousQuantity: prevQty,
              newQuantity: newQty,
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
            status: 'dispatched',
            dispatchedBy: currentUser.uid,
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
          throw new Error('Transfer must be dispatched before confirming receipt.');
        }

        const orgActiveProductById = new Map(orgActiveProducts.map((p) => [p.productId, p]));
        const resolutions = items.map((it) =>
          resolveDestinationBranchProduct({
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

        const destInvRefByProdId = new Map(
          Array.from(new Set(effectiveTargetProductIds)).map((pid) => [
            pid,
            doc(db, 'branchInventory', `${trf.destinationBranchId}_${pid}`),
          ])
        );
        const prodRefById = new Map(
          uniqueExistingProductIds.map((pid) => [pid, doc(db, 'products', pid)])
        );

        const [destInvSnapsArr, prodSnapsArr] = await Promise.all([
          Promise.all(
            uniqueExistingDestProductIds.map((pid) => tx.get(destInvRefByProdId.get(pid)!))
          ),
          Promise.all(uniqueExistingProductIds.map((pid) => tx.get(prodRefById.get(pid)!))),
        ]);

        const destInvSnapByProdId = new Map(
          uniqueExistingDestProductIds.map((pid, idx) => [pid, destInvSnapsArr[idx]])
        );
        const prodSnapById = new Map(
          uniqueExistingProductIds.map((pid, idx) => [pid, prodSnapsArr[idx]])
        );

        const resolvedHeaderDestLoc =
          params.destinationLocation?.trim().slice(0, 120) ||
          (typeof trf.destinationLocation === 'string' ? trf.destinationLocation : undefined);

        let allFullyReceived = true;
        let totalProcessedNow = 0;
        const runningQtyByDestProdId = new Map<string, number>();
        const pendingDestWrites = new Map<
          string,
          { exists: boolean; newQty: number; putAwayBin?: string; prodData: Record<string, unknown> | null }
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
          const remainingQty = Math.max(0, roundStockQty(item.requestedQuantity - prevRec - prevDmg));

          const recEntry = params.receipts?.find((r) => r.itemId === item.itemId);
          const recQty = Math.max(
            0,
            roundStockQty(recEntry ? recEntry.receivedQuantity : remainingQty)
          );
          const dmgQty = Math.max(0, roundStockQty(recEntry ? recEntry.damagedQuantity : 0));

          if (roundStockQty(recQty + dmgQty) > roundStockQty(remainingQty + 0.0001)) {
            throw new Error(
              `${item.productName}: receipt (${recQty}) + damaged (${dmgQty}) exceeds remaining dispatched quantity (${remainingQty}).`
            );
          }

          totalProcessedNow += recQty + dmgQty;
          const totalRec = roundStockQty(prevRec + recQty);
          const totalDmg = roundStockQty(prevDmg + dmgQty);
          const recBaseQty = roundStockQty(recQty * factor);

          const putAwayBin =
            recEntry?.destinationLocation?.trim().slice(0, 80) ||
            item.destinationLocation?.trim().slice(0, 80) ||
            resolvedHeaderDestLoc?.slice(0, 80);

          if (roundStockQty(totalRec + totalDmg) < roundStockQty(item.requestedQuantity)) {
            allFullyReceived = false;
          }

          if (recQty > 0) {
            const destSnap = destInvSnapByProdId.get(targetProductId);
            const destExists = Boolean(destSnap?.exists());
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

            // When a transferred item does not yet exist in the receiving branch,
            // create a branch-marked product strictly for destinationBranchId
            // instead of marking the source product across multiple branches.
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
              resolution.matchType === 'matched_by_name' && resolution.matchedProduct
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
                productId: targetProductId,
                movementType: 'transfer_in',
                quantity: roundStockQty(recQty * factor),
                previousQuantity: baseQty,
                newQuantity: roundStockQty(baseQty + recQty * factor),
                enteredQuantity: recQty,
                enteredUnit: item.unitCode || undefined,
                conversionFactor: factor,
                referenceType: 'stockTransfer',
                referenceId: params.transferId,
                referenceNumber: trf.transferNumber,
                reason: `Received transfer ${trf.transferNumber}${binNote}${matchNote} (damaged/shortage: ${dmgQty})`.slice(
                  0,
                  300
                ),
                status: 'posted',
                performedBy: currentUser.uid,
                createdAt: serverTimestamp(),
              })
            );
          }

          if (recQty > 0 || dmgQty > 0 || (putAwayBin && putAwayBin !== item.destinationLocation)) {
            tx.update(
              doc(db, 'stockTransfers', params.transferId, 'items', item.itemId),
              cleanOptional({
                receivedQuantity: totalRec,
                damagedQuantity: totalDmg,
                destinationLocation: putAwayBin || undefined,
              })
            );
          }
        }

        if (totalProcessedNow <= 0) {
          throw new Error('Enter at least 1 received or damaged unit to confirm receipt.');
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

        const deliveryStatusLabel = allFullyReceived ? 'Delivered' : 'Partially Delivered';
        const finalTransit = `${deliveryStatusLabel} · ${resolvedHeaderDestLoc || 'Destination Branch'}`.slice(
          0,
          160
        );

        tx.update(
          trfRef,
          cleanOptional({
            status: allFullyReceived ? 'received' : 'partially_received',
            receivedBy: currentUser.uid,
            destinationLocation: resolvedHeaderDestLoc,
            currentTransitLocation: finalTransit,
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
    if (error instanceof Error && error.message.includes('Insufficient source branch stock')) {
      throw error;
    }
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
