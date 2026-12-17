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
  Transaction,
  updateDoc,
  where,
  writeBatch,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  computeWeightedAverageCostMinor,
  convertToBaseQty,
  DEFAULT_STANDARD_UOMS,
  normalizeProduct,
  normalizeUomCode,
  roundCurrencyMinor,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { getDateKey } from '../lib/money';
import type {
  Product,
  StockConsumptionOperationType,
  StockConversionLineItem,
  StockConversionType,
  StockMovementType,
  UnitOfMeasure,
  UomCategory,
} from '../types/pos';
import { cleanOptional, createNotification, makeId, recordAuditLog } from './auditService';
import { getDefaultLocationId, getLocationInventoryDocId } from '../lib/multiLocationInventory';

export interface LedgerMutationInput {
  branchId: string;
  locationId?: string;
  locationName?: string;
  sourceLocationId?: string;
  destinationLocationId?: string;
  productId: string;
  productName?: string;
  movementType: StockMovementType;
  baseDelta: number;
  enteredQuantity?: number;
  enteredUnit?: string;
  baseUnit?: string;
  conversionFactor?: number;
  unitCostMinor?: number;
  overrideReorderLevel?: number;
  overrideSellingPriceMinor?: number;
  overrideCostPriceMinor?: number;
  storageLocation?: string;
  referenceType: string;
  referenceId: string;
  referenceNumber?: string;
  reason: string;
}

/**
 * Centralized atomic Firestore inventory ledger writer for use inside `runTransaction`.
 * Caller MUST have already fetched `orgSnap`, all relevant `branchInventory` snapshots,
 * any relevant `locationInventory` & `inventoryLocations` snapshots, and `products` snapshots
 * before calling this helper (Firestore rule: all reads before writes).
 */
export function applyStockLedgerMutationsInTx(params: {
  tx: Transaction;
  organizationId: string;
  performedBy: string;
  allowNegativeInventory: boolean;
  invSnapByKey: Map<string, DocumentSnapshot>;
  prodSnapById: Map<string, DocumentSnapshot>;
  locInvSnapByKey?: Map<string, DocumentSnapshot>;
  locationSnapById?: Map<string, DocumentSnapshot>;
  mutations: LedgerMutationInput[];
}): {
  updatedBalances: Map<string, number>;
  updatedLocationBalances: Map<string, number>;
  lowStockAlerts: Array<{ branchId: string; productId: string; productName: string; newQty: number; threshold: number }>;
} {
  const {
    tx,
    organizationId,
    performedBy,
    allowNegativeInventory,
    invSnapByKey,
    prodSnapById,
    locInvSnapByKey,
    locationSnapById,
    mutations,
  } = params;

  const runningBalance = new Map<string, number>();
  const runningLocationBalance = new Map<string, number>();
  const aggregatedMeta = new Map<
    string,
    {
      branchId: string;
      productId: string;
      invExists: boolean;
      reorderLevel: number;
      costPriceMinor: number;
      sellingPriceMinor: number;
      storageLocation?: string;
    }
  >();
  const aggregatedLocMeta = new Map<
    string,
    {
      branchId: string;
      locationId: string;
      productId: string;
      sku?: string;
      locInvExists: boolean;
      reservedQuantity: number;
      damagedQuantity: number;
      inTransitQuantity: number;
      expiredQuantity: number;
      reorderLevel: number;
      costPriceMinor: number;
      sellingPriceMinor: number;
      binLabel?: string;
    }
  >();
  const updatedBalances = new Map<string, number>();
  const updatedLocationBalances = new Map<string, number>();
  const lowStockAlerts: Array<{
    branchId: string;
    productId: string;
    productName: string;
    newQty: number;
    threshold: number;
  }> = [];

  for (const mut of mutations) {
    const key = `${mut.branchId}_${mut.productId}`;
    const prodSnap = prodSnapById.get(mut.productId);
    const rawProd = prodSnap && prodSnap.exists() ? (prodSnap.data() as Product) : null;
    const normProd = rawProd ? normalizeProduct(rawProd) : null;

    if (normProd && !normProd.trackInventory) {
      continue;
    }

    const invSnap = invSnapByKey.get(key);
    const invExists = Boolean(invSnap && invSnap.exists());
    const prevQty = runningBalance.has(key)
      ? runningBalance.get(key)!
      : invExists
        ? roundStockQty(Number(invSnap!.data()?.quantityAvailable || 0))
        : 0;

    const delta = roundStockQty(mut.baseDelta);
    const newQty = roundStockQty(prevQty + delta);

    const locId = mut.locationId?.trim();
    const locKey = locId ? getLocationInventoryDocId(locId, mut.productId) : '';
    const locDocSnap = locId && locationSnapById ? locationSnapById.get(locId) : undefined;
    const locDocExists = locId ? (locationSnapById ? Boolean(locDocSnap?.exists()) : true) : false;
    const shouldTrackLocation = Boolean(locId && locInvSnapByKey && locInvSnapByKey.has(locKey) && locDocExists);

    let prevLocQty = prevQty;
    let newLocQty = newQty;
    if (shouldTrackLocation && locInvSnapByKey) {
      const locInvSnap = locInvSnapByKey.get(locKey);
      const locInvExists = Boolean(locInvSnap && locInvSnap.exists());
      prevLocQty = runningLocationBalance.has(locKey)
        ? runningLocationBalance.get(locKey)!
        : locInvExists
          ? roundStockQty(Number(locInvSnap!.data()?.quantityOnHand || 0))
          : 0;
      newLocQty = roundStockQty(prevLocQty + delta);

      const locAllowNegative = Boolean(locDocSnap?.exists() && locDocSnap.data()?.allowNegativeStock);
      if (!allowNegativeInventory && !locAllowNegative && newLocQty < 0) {
        const label = mut.productName || rawProd?.name || mut.productId;
        const locLabel = mut.locationName || (locDocSnap?.exists() ? String(locDocSnap.data()?.name || locId) : locId);
        throw new Error(
          `Insufficient stock at ${locLabel} for "${label}". Available: ${prevLocQty}, change requested: ${delta}.`
        );
      }

      runningLocationBalance.set(locKey, newLocQty);
      updatedLocationBalances.set(locKey, newLocQty);

      const existingLocMeta = aggregatedLocMeta.get(locKey);
      const locInvData = locInvExists ? locInvSnap!.data() : null;
      const invDataForFallback = invExists ? invSnap!.data() : null;
      const locReorderLevel =
        mut.overrideReorderLevel ??
        existingLocMeta?.reorderLevel ??
        Number(locInvData?.reorderLevel ?? invDataForFallback?.reorderLevel ?? rawProd?.minimumStock ?? 5);
      const locCostMinor =
        mut.overrideCostPriceMinor ??
        existingLocMeta?.costPriceMinor ??
        Number(locInvData?.costPriceMinor ?? invDataForFallback?.costPriceMinor ?? rawProd?.costPriceMinor ?? 0);
      const locSellMinor =
        mut.overrideSellingPriceMinor ??
        existingLocMeta?.sellingPriceMinor ??
        Number(locInvData?.sellingPriceMinor ?? invDataForFallback?.sellingPriceMinor ?? rawProd?.sellingPriceMinor ?? 0);

      aggregatedLocMeta.set(locKey, {
        branchId: mut.branchId,
        locationId: locId!,
        productId: mut.productId,
        sku: rawProd?.sku || (locInvData?.sku ? String(locInvData.sku) : undefined),
        locInvExists,
        reservedQuantity: Number(locInvData?.reservedQuantity ?? 0),
        damagedQuantity: Number(locInvData?.damagedQuantity ?? 0),
        inTransitQuantity: Number(locInvData?.inTransitQuantity ?? 0),
        expiredQuantity: Number(locInvData?.expiredQuantity ?? 0),
        reorderLevel: Math.max(0, roundStockQty(locReorderLevel)),
        costPriceMinor: Math.max(0, roundCurrencyMinor(locCostMinor)),
        sellingPriceMinor: Math.max(0, roundCurrencyMinor(locSellMinor)),
        binLabel:
          mut.storageLocation !== undefined
            ? mut.storageLocation
            : existingLocMeta?.binLabel ?? (locInvData?.binLabel ? String(locInvData.binLabel) : undefined),
      });
    }

    if (!allowNegativeInventory && newQty < 0) {
      const label = mut.productName || rawProd?.name || mut.productId;
      throw new Error(
        `Insufficient stock for "${label}". Available: ${prevQty}, change requested: ${delta}.`
      );
    }

    runningBalance.set(key, newQty);
    updatedBalances.set(key, newQty);

    const existingMeta = aggregatedMeta.get(key);
    const invData = invExists ? invSnap!.data() : null;
    const reorderLevel =
      mut.overrideReorderLevel ??
      existingMeta?.reorderLevel ??
      Number(invData?.reorderLevel ?? rawProd?.minimumStock ?? 5);
    const costPriceMinor =
      mut.overrideCostPriceMinor ??
      existingMeta?.costPriceMinor ??
      Number(invData?.costPriceMinor ?? rawProd?.costPriceMinor ?? 0);
    const sellingPriceMinor =
      mut.overrideSellingPriceMinor ??
      existingMeta?.sellingPriceMinor ??
      Number(invData?.sellingPriceMinor ?? rawProd?.sellingPriceMinor ?? 0);
    const storageLocation =
      mut.storageLocation !== undefined
        ? mut.storageLocation
        : existingMeta?.storageLocation;

    aggregatedMeta.set(key, {
      branchId: mut.branchId,
      productId: mut.productId,
      invExists,
      reorderLevel: Math.max(0, roundStockQty(reorderLevel)),
      costPriceMinor: Math.max(0, roundCurrencyMinor(costPriceMinor)),
      sellingPriceMinor: Math.max(0, roundCurrencyMinor(sellingPriceMinor)),
      storageLocation,
    });

    const movementId = makeId('mov');
    tx.set(
      doc(db, 'stockMovements', movementId),
      cleanOptional({
        movementId,
        organizationId,
        branchId: mut.branchId,
        locationId: locId || undefined,
        locationName: mut.locationName?.trim().slice(0, 160) || undefined,
        sourceLocationId: mut.sourceLocationId?.trim().slice(0, 128) || undefined,
        destinationLocationId: mut.destinationLocationId?.trim().slice(0, 128) || undefined,
        productId: mut.productId,
        movementType: mut.movementType,
        quantity: delta,
        previousQuantity: shouldTrackLocation ? prevLocQty : prevQty,
        newQuantity: shouldTrackLocation ? newLocQty : newQty,
        enteredQuantity:
          mut.enteredQuantity !== undefined ? roundStockQty(mut.enteredQuantity) : undefined,
        enteredUnit: mut.enteredUnit?.slice(0, 24),
        baseUnit: (mut.baseUnit || normProd?.baseUnit || rawProd?.unit || 'PCS').slice(0, 24),
        conversionFactor:
          mut.conversionFactor !== undefined ? roundStockQty(mut.conversionFactor) : undefined,
        unitCostMinor:
          mut.unitCostMinor !== undefined
            ? Math.max(0, roundCurrencyMinor(mut.unitCostMinor))
            : Math.max(0, roundCurrencyMinor(costPriceMinor)),
        referenceType: mut.referenceType.slice(0, 60),
        referenceId: mut.referenceId.slice(0, 128),
        referenceNumber: mut.referenceNumber?.slice(0, 64),
        reason: mut.reason.trim().slice(0, 300),
        status: 'posted',
        performedBy,
        createdAt: serverTimestamp(),
      })
    );
  }

  for (const [key, finalQty] of runningBalance.entries()) {
    const meta = aggregatedMeta.get(key)!;
    const invRef = doc(db, 'branchInventory', key);
    if (meta.invExists) {
      const updatePayload: Record<string, unknown> = {
        quantityAvailable: finalQty,
        reorderLevel: meta.reorderLevel,
        costPriceMinor: meta.costPriceMinor,
        sellingPriceMinor: meta.sellingPriceMinor,
        updatedAt: serverTimestamp(),
      };
      if (meta.storageLocation !== undefined) {
        updatePayload.storageLocation =
          meta.storageLocation.trim() === '' ? deleteField() : meta.storageLocation.trim().slice(0, 80);
      }
      tx.update(invRef, updatePayload);
    } else {
      tx.set(
        invRef,
        cleanOptional({
          inventoryId: key,
          organizationId,
          branchId: meta.branchId,
          productId: meta.productId,
          quantityAvailable: finalQty,
          reorderLevel: meta.reorderLevel,
          costPriceMinor: meta.costPriceMinor,
          sellingPriceMinor: meta.sellingPriceMinor,
          storageLocation: meta.storageLocation?.trim().slice(0, 80) || undefined,
          updatedAt: serverTimestamp(),
        })
      );
    }

    const prodSnap = prodSnapById.get(meta.productId);
    const prodName = prodSnap?.exists() ? String(prodSnap.data().name || meta.productId) : meta.productId;
    if (finalQty <= meta.reorderLevel) {
      lowStockAlerts.push({
        branchId: meta.branchId,
        productId: meta.productId,
        productName: prodName,
        newQty: finalQty,
        threshold: meta.reorderLevel,
      });
    }
  }

  for (const [locKey, finalLocQty] of runningLocationBalance.entries()) {
    const locMeta = aggregatedLocMeta.get(locKey)!;
    const locInvRef = doc(db, 'locationInventory', locKey);
    const availableQty = roundStockQty(finalLocQty - locMeta.reservedQuantity);
    if (locMeta.locInvExists) {
      const locUpdatePayload: Record<string, unknown> = {
        quantityOnHand: finalLocQty,
        availableQuantity: availableQty,
        reorderLevel: locMeta.reorderLevel,
        costPriceMinor: locMeta.costPriceMinor,
        sellingPriceMinor: locMeta.sellingPriceMinor,
        updatedAt: serverTimestamp(),
      };
      if (locMeta.sku) locUpdatePayload.sku = locMeta.sku;
      if (locMeta.binLabel !== undefined) {
        locUpdatePayload.binLabel =
          locMeta.binLabel.trim() === '' ? deleteField() : locMeta.binLabel.trim().slice(0, 80);
      }
      tx.update(locInvRef, locUpdatePayload);
    } else {
      tx.set(
        locInvRef,
        cleanOptional({
          locationInventoryId: locKey,
          organizationId,
          branchId: locMeta.branchId,
          locationId: locMeta.locationId,
          productId: locMeta.productId,
          sku: locMeta.sku?.slice(0, 64) || undefined,
          quantityOnHand: finalLocQty,
          reservedQuantity: 0,
          availableQuantity: availableQty,
          damagedQuantity: 0,
          inTransitQuantity: 0,
          expiredQuantity: 0,
          reorderLevel: locMeta.reorderLevel,
          costPriceMinor: locMeta.costPriceMinor,
          sellingPriceMinor: locMeta.sellingPriceMinor,
          binLabel: locMeta.binLabel?.trim().slice(0, 80) || undefined,
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  return { updatedBalances, updatedLocationBalances, lowStockAlerts };
}

// ============================================================================
// UNITS OF MEASUREMENT (UOM) REGISTRY
// ============================================================================

export async function seedDefaultUnitsOfMeasure(
  organizationId: string,
  existingUoms: UnitOfMeasure[] = []
): Promise<number> {
  const existingCodes = new Set(existingUoms.map((u) => u.code.toUpperCase()));
  const existingIds = new Set(existingUoms.map((u) => u.uomId));

  try {
    if (existingCodes.size === 0) {
      const snap = await getDocs(
        query(collection(db, 'unitsOfMeasure'), where('organizationId', '==', organizationId))
      );
      for (const d of snap.docs) {
        existingIds.add(d.id);
        const code = String(d.data().code || '').toUpperCase();
        if (code) existingCodes.add(code);
      }
    }

    const missing = DEFAULT_STANDARD_UOMS.filter((u) => {
      const uomId = `uom_${organizationId}_${u.code.toLowerCase()}`;
      return !existingCodes.has(u.code) && !existingIds.has(uomId);
    });
    if (missing.length === 0) return 0;

    const batch = writeBatch(db);
    for (const preset of missing) {
      const uomId = `uom_${organizationId}_${preset.code.toLowerCase()}`;
      batch.set(doc(db, 'unitsOfMeasure', uomId), {
        uomId,
        organizationId,
        code: preset.code,
        name: preset.name,
        category: preset.category,
        allowDecimal: preset.allowDecimal,
        isSystem: true,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    void recordAuditLog({
      organizationId,
      action: 'uom.seed',
      resourceType: 'unitOfMeasure',
      resourceId: organizationId,
      details: `Loaded ${missing.length} standard unit(s) of measurement`,
    });
    return missing.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'unitsOfMeasure');
  }
}

export async function createCustomUnitOfMeasure(params: {
  organizationId: string;
  code: string;
  name: string;
  category: UomCategory;
  allowDecimal: boolean;
}): Promise<string> {
  const code = normalizeUomCode(params.code);
  if (code.length < 1 || code.length > 24) {
    throw new Error('Unit code must be 1-24 characters.');
  }
  const uomId = makeId('uom');
  const path = `unitsOfMeasure/${uomId}`;
  try {
    await setDoc(doc(db, 'unitsOfMeasure', uomId), {
      uomId,
      organizationId: params.organizationId,
      code,
      name: params.name.trim().slice(0, 60),
      category: params.category,
      allowDecimal: Boolean(params.allowDecimal),
      isSystem: false,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'uom.create',
      resourceType: 'unitOfMeasure',
      resourceId: uomId,
      details: `Created custom UOM ${code} (${params.name.trim()})`,
    });
    return uomId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateUnitOfMeasure(
  uomId: string,
  organizationId: string,
  updates: Partial<{ name: string; category: UomCategory; allowDecimal: boolean; status: 'active' | 'inactive' }>
): Promise<void> {
  const path = `unitsOfMeasure/${uomId}`;
  try {
    await updateDoc(
      doc(db, 'unitsOfMeasure', uomId),
      cleanOptional({
        name: updates.name !== undefined ? updates.name.trim().slice(0, 60) : undefined,
        category: updates.category,
        allowDecimal: updates.allowDecimal,
        status: updates.status,
        updatedAt: serverTimestamp(),
      })
    );
    void recordAuditLog({
      organizationId,
      action: 'uom.update',
      resourceType: 'unitOfMeasure',
      resourceId: uomId,
      details: `Updated UOM ${uomId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInactiveUnitOfMeasure(params: {
  uomId: string;
  organizationId: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `unitsOfMeasure/${params.uomId}`;

  const uomRef = doc(db, 'unitsOfMeasure', params.uomId);
  const uomSnap = await getDoc(uomRef);
  if (!uomSnap.exists()) {
    throw new Error('Unit of measurement not found.');
  }
  const uom = uomSnap.data() as UnitOfMeasure;
  if (uom.organizationId !== params.organizationId) {
    throw new Error('Unit of measurement does not belong to the active organization.');
  }
  if (uom.status !== 'inactive') {
    throw new Error('Deactivate this unit of measurement before permanently deleting it.');
  }

  try {
    await deleteDoc(uomRef);
    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'uom.delete',
      resourceType: 'unitOfMeasure',
      resourceId: params.uomId,
      details: `Permanently deleted inactive UOM ${uom.code} (${uom.name})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// NON-SELLABLE INVENTORY, CONSUMABLES & INTERNAL ISSUANCE
// ============================================================================

export async function postInternalStockConsumption(params: {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  operationType: StockConsumptionOperationType;
  productId: string;
  productName: string;
  sku?: string;
  unitCode: string;
  conversionFactor: number;
  enteredQuantity: number;
  department?: string;
  destination?: string;
  reason: string;
  requireApproval?: boolean;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const enteredQty = roundStockQty(params.enteredQuantity);
  if (enteredQty <= 0) throw new Error('Quantity must be greater than zero.');

  const baseQty = convertToBaseQty(enteredQty, params.conversionFactor);
  const consumptionId = makeId('con');
  const referenceNumber = `ISS-${getDateKey().replace(/-/g, '')}-${consumptionId.slice(-5).toUpperCase()}`;
  const path = `stockConsumptions/${consumptionId}`;
  const effectiveLocId = params.locationId?.trim() || getDefaultLocationId(params.branchId);
  const locInvKey = getLocationInventoryDocId(effectiveLocId, params.productId);

  try {
    await runTransaction(db, async (tx) => {
      const orgRef = doc(db, 'organizations', params.organizationId);
      const invRef = doc(db, 'branchInventory', `${params.branchId}_${params.productId}`);
      const locRef = doc(db, 'inventoryLocations', effectiveLocId);
      const locInvRef = doc(db, 'locationInventory', locInvKey);
      const prodRef = doc(db, 'products', params.productId);

      const [orgSnap, invSnap, locSnap, locInvSnap, prodSnap] = await Promise.all([
        tx.get(orgRef),
        tx.get(invRef),
        tx.get(locRef),
        tx.get(locInvRef),
        tx.get(prodRef),
      ]);

      if (!orgSnap.exists()) throw new Error('Organization not found.');
      const allowNegative = Boolean(orgSnap.data().allowNegativeInventory);
      const resolvedLocName =
        params.locationName?.trim() ||
        (locSnap.exists() ? String(locSnap.data()?.name || '') : undefined);

      const isAddition =
        params.operationType === 'opening_stock' || params.operationType === 'stock_return';
      const baseDelta = isAddition ? baseQty : -baseQty;

      if (!params.requireApproval) {
        const movementTypeMap: Record<StockConsumptionOperationType, StockMovementType> = {
          opening_stock: 'opening_stock',
          internal_issuance: 'internal_issuance',
          internal_consumption: 'internal_consumption',
          damaged: 'damaged',
          expired: 'expired',
          stock_return: 'adjustment_add',
        };
        const invMap = new Map([[`${params.branchId}_${params.productId}`, invSnap]]);
        const prodMap = new Map([[params.productId, prodSnap]]);
        const locInvMap = new Map([[locInvKey, locInvSnap]]);
        const locMap = new Map([[effectiveLocId, locSnap]]);
        applyStockLedgerMutationsInTx({
          tx,
          organizationId: params.organizationId,
          performedBy: uid,
          allowNegativeInventory: allowNegative,
          invSnapByKey: invMap,
          prodSnapById: prodMap,
          locInvSnapByKey: locInvMap,
          locationSnapById: locMap,
          mutations: [
            {
              branchId: params.branchId,
              locationId: effectiveLocId,
              locationName: resolvedLocName,
              productId: params.productId,
              productName: params.productName,
              movementType: movementTypeMap[params.operationType],
              baseDelta,
              enteredQuantity: enteredQty,
              enteredUnit: params.unitCode,
              conversionFactor: params.conversionFactor,
              referenceType: 'stock_consumption',
              referenceId: consumptionId,
              referenceNumber,
              reason: `${params.operationType.replace(/_/g, ' ')}${params.department ? ` (${params.department})` : ''}: ${params.reason}`,
            },
          ],
        });
      }

      tx.set(
        doc(db, 'stockConsumptions', consumptionId),
        cleanOptional({
          consumptionId,
          referenceNumber,
          organizationId: params.organizationId,
          branchId: params.branchId,
          locationId: locSnap.exists() ? effectiveLocId : params.locationId?.trim() || undefined,
          locationName: resolvedLocName,
          operationType: params.operationType,
          productId: params.productId,
          productName: params.productName.trim().slice(0, 180),
          sku: params.sku?.trim().slice(0, 64),
          unitCode: normalizeUomCode(params.unitCode),
          conversionFactor: roundStockQty(params.conversionFactor),
          enteredQuantity: enteredQty,
          baseQuantity: baseQty,
          department: params.department?.trim().slice(0, 100) || undefined,
          destination: params.destination?.trim().slice(0, 120) || undefined,
          reason: params.reason.trim().slice(0, 300),
          status: params.requireApproval ? 'pending_approval' : 'completed',
          issuedBy: uid,
          approvedBy: params.requireApproval ? undefined : uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: `inventory.${params.operationType}`,
      resourceType: 'stockConsumption',
      resourceId: consumptionId,
      details: `${referenceNumber}: ${params.operationType} ${enteredQty} ${params.unitCode} (${baseQty} base) of ${params.productName}`,
    });

    return consumptionId;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Insufficient stock')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function decideStockConsumption(params: {
  consumptionId: string;
  organizationId: string;
  decision: 'approve' | 'reject';
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const path = `stockConsumptions/${params.consumptionId}`;

  try {
    await runTransaction(db, async (tx) => {
      const conRef = doc(db, 'stockConsumptions', params.consumptionId);
      const conSnap = await tx.get(conRef);
      if (!conSnap.exists()) throw new Error('Issuance record not found.');
      const con = conSnap.data();
      if (con.status !== 'pending_approval') {
        throw new Error('This issuance request has already been processed.');
      }

      if (params.decision === 'reject') {
        tx.update(conRef, {
          status: 'rejected',
          approvedBy: uid,
          updatedAt: serverTimestamp(),
        });
        return;
      }

      const effectiveLocId =
        typeof con.locationId === 'string' && con.locationId.trim()
          ? con.locationId.trim()
          : getDefaultLocationId(con.branchId);
      const locInvKey = getLocationInventoryDocId(effectiveLocId, con.productId);
      const orgRef = doc(db, 'organizations', params.organizationId);
      const invKey = `${con.branchId}_${con.productId}`;
      const invRef = doc(db, 'branchInventory', invKey);
      const locRef = doc(db, 'inventoryLocations', effectiveLocId);
      const locInvRef = doc(db, 'locationInventory', locInvKey);
      const prodRef = doc(db, 'products', con.productId);
      const [orgSnap, invSnap, locSnap, locInvSnap, prodSnap] = await Promise.all([
        tx.get(orgRef),
        tx.get(invRef),
        tx.get(locRef),
        tx.get(locInvRef),
        tx.get(prodRef),
      ]);
      if (!orgSnap.exists()) throw new Error('Organization not found.');
      const allowNegative = Boolean(orgSnap.data().allowNegativeInventory);
      const resolvedLocName =
        (typeof con.locationName === 'string' && con.locationName.trim()) ||
        (locSnap.exists() ? String(locSnap.data()?.name || '') : undefined);

      const op = con.operationType as StockConsumptionOperationType;
      const isAddition = op === 'opening_stock' || op === 'stock_return';
      const movementTypeMap: Record<StockConsumptionOperationType, StockMovementType> = {
        opening_stock: 'opening_stock',
        internal_issuance: 'internal_issuance',
        internal_consumption: 'internal_consumption',
        damaged: 'damaged',
        expired: 'expired',
        stock_return: 'adjustment_add',
      };

      applyStockLedgerMutationsInTx({
        tx,
        organizationId: params.organizationId,
        performedBy: uid,
        allowNegativeInventory: allowNegative,
        invSnapByKey: new Map([[invKey, invSnap]]),
        prodSnapById: new Map([[con.productId, prodSnap]]),
        locInvSnapByKey: new Map([[locInvKey, locInvSnap]]),
        locationSnapById: new Map([[effectiveLocId, locSnap]]),
        mutations: [
          {
            branchId: con.branchId,
            locationId: effectiveLocId,
            locationName: resolvedLocName,
            productId: con.productId,
            productName: con.productName,
            movementType: movementTypeMap[op],
            baseDelta: isAddition ? Number(con.baseQuantity) : -Number(con.baseQuantity),
            enteredQuantity: Number(con.enteredQuantity),
            enteredUnit: con.unitCode,
            conversionFactor: Number(con.conversionFactor || 1),
            referenceType: 'stock_consumption',
            referenceId: params.consumptionId,
            referenceNumber: con.referenceNumber,
            reason: `Approved ${op.replace(/_/g, ' ')}: ${con.reason}`,
          },
        ],
      });

      tx.update(conRef, {
        status: 'completed',
        approvedBy: uid,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Insufficient stock')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// STOCK CONVERSION, REPACKING & TRANSFORMATION
// ============================================================================

export async function executeStockConversion(params: {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  conversionType: StockConversionType;
  sourceItems: StockConversionLineItem[];
  targetItems: StockConversionLineItem[];
  packagingItems?: StockConversionLineItem[];
  wastageQuantity?: number;
  conversionCostMinor?: number;
  notes?: string;
  requireApproval?: boolean;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  if (params.sourceItems.length === 0 || params.targetItems.length === 0) {
    throw new Error('Select at least one source item and one target item.');
  }

  const conversionId = makeId('cnv');
  const referenceNumber = `CNV-${getDateKey().replace(/-/g, '')}-${conversionId.slice(-5).toUpperCase()}`;
  const path = `stockConversions/${conversionId}`;
  const effectiveLocId = params.locationId?.trim() || getDefaultLocationId(params.branchId);

  const allProductIds = Array.from(
    new Set([
      ...params.sourceItems.map((s) => s.productId),
      ...params.targetItems.map((t) => t.productId),
      ...(params.packagingItems || []).map((p) => p.productId),
    ])
  );

  try {
    await runTransaction(db, async (tx) => {
      const orgSnap = await tx.get(doc(db, 'organizations', params.organizationId));
      if (!orgSnap.exists()) throw new Error('Organization not found.');
      const allowNegative = Boolean(orgSnap.data().allowNegativeInventory);

      const invKeys = allProductIds.map((pid) => `${params.branchId}_${pid}`);
      const locInvKeys = allProductIds.map((pid) => getLocationInventoryDocId(effectiveLocId, pid));
      const [locSnap, invSnaps, locInvSnaps, prodSnaps] = await Promise.all([
        tx.get(doc(db, 'inventoryLocations', effectiveLocId)),
        Promise.all(invKeys.map((k) => tx.get(doc(db, 'branchInventory', k)))),
        Promise.all(locInvKeys.map((k) => tx.get(doc(db, 'locationInventory', k)))),
        Promise.all(allProductIds.map((pid) => tx.get(doc(db, 'products', pid)))),
      ]);

      const resolvedLocName =
        params.locationName?.trim() ||
        (locSnap.exists() ? String(locSnap.data()?.name || '') : undefined);
      const invSnapByKey = new Map(invKeys.map((k, idx) => [k, invSnaps[idx]]));
      const locInvSnapByKey = new Map(locInvKeys.map((k, idx) => [k, locInvSnaps[idx]]));
      const locationSnapById = new Map([[effectiveLocId, locSnap]]);
      const prodSnapById = new Map(allProductIds.map((pid, idx) => [pid, prodSnaps[idx]]));

      // Compute total input value across source + packaging + extra conversion cost
      let totalSourceCostMinor = Math.max(0, roundCurrencyMinor(params.conversionCostMinor || 0));
      for (const s of params.sourceItems) {
        const invSnap = invSnapByKey.get(`${params.branchId}_${s.productId}`);
        const prodSnap = prodSnapById.get(s.productId);
        const unitCost = Number(
          invSnap?.data()?.costPriceMinor ?? prodSnap?.data()?.costPriceMinor ?? s.unitCostMinor ?? 0
        );
        totalSourceCostMinor += Math.round(s.baseQuantity * unitCost);
      }
      for (const pkg of params.packagingItems || []) {
        const invSnap = invSnapByKey.get(`${params.branchId}_${pkg.productId}`);
        const prodSnap = prodSnapById.get(pkg.productId);
        const unitCost = Number(
          invSnap?.data()?.costPriceMinor ?? prodSnap?.data()?.costPriceMinor ?? pkg.unitCostMinor ?? 0
        );
        totalSourceCostMinor += Math.round(pkg.baseQuantity * unitCost);
      }

      const totalTargetBaseQty = params.targetItems.reduce((sum, t) => sum + t.baseQuantity, 0);
      const computedTargetUnitCostMinor =
        totalTargetBaseQty > 0 ? Math.round(totalSourceCostMinor / totalTargetBaseQty) : 0;

      if (!params.requireApproval) {
        const mutations: LedgerMutationInput[] = [];
        for (const s of params.sourceItems) {
          mutations.push({
            branchId: params.branchId,
            locationId: effectiveLocId,
            locationName: resolvedLocName,
            productId: s.productId,
            productName: s.productName,
            movementType: 'conversion_out',
            baseDelta: -s.baseQuantity,
            enteredQuantity: s.enteredQuantity,
            enteredUnit: s.unitCode,
            conversionFactor: s.conversionFactor,
            referenceType: 'stock_conversion',
            referenceId: conversionId,
            referenceNumber,
            reason: `${params.conversionType.replace(/_/g, ' ')} out -> ${referenceNumber}`,
          });
        }
        for (const pkg of params.packagingItems || []) {
          mutations.push({
            branchId: params.branchId,
            locationId: effectiveLocId,
            locationName: resolvedLocName,
            productId: pkg.productId,
            productName: pkg.productName,
            movementType: 'conversion_out',
            baseDelta: -pkg.baseQuantity,
            enteredQuantity: pkg.enteredQuantity,
            enteredUnit: pkg.unitCode,
            conversionFactor: pkg.conversionFactor,
            referenceType: 'stock_conversion',
            referenceId: conversionId,
            referenceNumber,
            reason: `Packaging consumed in ${referenceNumber}`,
          });
        }
        for (const t of params.targetItems) {
          const invSnap = invSnapByKey.get(`${params.branchId}_${t.productId}`);
          const prodSnap = prodSnapById.get(t.productId);
          const existingQty = invSnap?.exists() ? Number(invSnap.data()?.quantityAvailable || 0) : 0;
          const existingCost = Number(
            invSnap?.data()?.costPriceMinor ?? prodSnap?.data()?.costPriceMinor ?? 0
          );
          const targetCost =
            t.unitCostMinor > 0 ? t.unitCostMinor : computedTargetUnitCostMinor;
          const nextWac = computeWeightedAverageCostMinor({
            existingQty,
            existingUnitCostMinor: existingCost,
            receivedBaseQty: t.baseQuantity,
            totalReceivedCostMinor: Math.round(t.baseQuantity * targetCost),
          });
          mutations.push({
            branchId: params.branchId,
            locationId: effectiveLocId,
            locationName: resolvedLocName,
            productId: t.productId,
            productName: t.productName,
            movementType: 'conversion_in',
            baseDelta: t.baseQuantity,
            enteredQuantity: t.enteredQuantity,
            enteredUnit: t.unitCode,
            conversionFactor: t.conversionFactor,
            unitCostMinor: targetCost,
            overrideCostPriceMinor: nextWac,
            referenceType: 'stock_conversion',
            referenceId: conversionId,
            referenceNumber,
            reason: `${params.conversionType.replace(/_/g, ' ')} output <- ${referenceNumber}`,
          });
        }

        applyStockLedgerMutationsInTx({
          tx,
          organizationId: params.organizationId,
          performedBy: uid,
          allowNegativeInventory: allowNegative,
          invSnapByKey,
          prodSnapById,
          locInvSnapByKey,
          locationSnapById,
          mutations,
        });
      }

      tx.set(
        doc(db, 'stockConversions', conversionId),
        cleanOptional({
          conversionId,
          referenceNumber,
          organizationId: params.organizationId,
          branchId: params.branchId,
          locationId: locSnap.exists() ? effectiveLocId : params.locationId?.trim() || undefined,
          locationName: resolvedLocName,
          conversionType: params.conversionType,
          status: params.requireApproval ? 'pending_approval' : 'completed',
          sourceItems: params.sourceItems,
          targetItems: params.targetItems,
          packagingItems:
            params.packagingItems && params.packagingItems.length > 0
              ? params.packagingItems
              : undefined,
          wastageQuantity:
            params.wastageQuantity && params.wastageQuantity > 0
              ? roundStockQty(params.wastageQuantity)
              : undefined,
          conversionCostMinor: Math.max(0, roundCurrencyMinor(params.conversionCostMinor || 0)),
          notes: params.notes?.trim().slice(0, 400) || undefined,
          performedBy: uid,
          approvedBy: params.requireApproval ? undefined : uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: `inventory.conversion_${params.conversionType}`,
      resourceType: 'stockConversion',
      resourceId: conversionId,
      details: `${referenceNumber}: ${params.sourceItems.length} source -> ${params.targetItems.length} target (${params.requireApproval ? 'pending approval' : 'completed'})`,
    });

    return conversionId;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Insufficient stock')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function decideStockConversion(params: {
  conversionId: string;
  organizationId: string;
  decision: 'complete' | 'cancel';
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const path = `stockConversions/${params.conversionId}`;

  try {
    await runTransaction(db, async (tx) => {
      const cnvRef = doc(db, 'stockConversions', params.conversionId);
      const cnvSnap = await tx.get(cnvRef);
      if (!cnvSnap.exists()) throw new Error('Conversion record not found.');
      const cnv = cnvSnap.data();
      if (cnv.status === 'completed' || cnv.status === 'cancelled') {
        throw new Error('This stock conversion is already finalized.');
      }

      if (params.decision === 'cancel') {
        tx.update(cnvRef, {
          status: 'cancelled',
          approvedBy: uid,
          updatedAt: serverTimestamp(),
        });
        return;
      }

      const sourceItems = (cnv.sourceItems || []) as StockConversionLineItem[];
      const targetItems = (cnv.targetItems || []) as StockConversionLineItem[];
      const packagingItems = (cnv.packagingItems || []) as StockConversionLineItem[];
      const allPids = Array.from(
        new Set([
          ...sourceItems.map((s) => s.productId),
          ...targetItems.map((t) => t.productId),
          ...packagingItems.map((p) => p.productId),
        ])
      );

      const effectiveLocId =
        typeof cnv.locationId === 'string' && cnv.locationId.trim()
          ? cnv.locationId.trim()
          : getDefaultLocationId(cnv.branchId);
      const orgSnap = await tx.get(doc(db, 'organizations', params.organizationId));
      if (!orgSnap.exists()) throw new Error('Organization not found.');
      const allowNegative = Boolean(orgSnap.data().allowNegativeInventory);

      const invKeys = allPids.map((pid) => `${cnv.branchId}_${pid}`);
      const locInvKeys = allPids.map((pid) => getLocationInventoryDocId(effectiveLocId, pid));
      const [locSnap, invSnaps, locInvSnaps, prodSnaps] = await Promise.all([
        tx.get(doc(db, 'inventoryLocations', effectiveLocId)),
        Promise.all(invKeys.map((k) => tx.get(doc(db, 'branchInventory', k)))),
        Promise.all(locInvKeys.map((k) => tx.get(doc(db, 'locationInventory', k)))),
        Promise.all(allPids.map((pid) => tx.get(doc(db, 'products', pid)))),
      ]);

      const resolvedLocName =
        (typeof cnv.locationName === 'string' && cnv.locationName.trim()) ||
        (locSnap.exists() ? String(locSnap.data()?.name || '') : undefined);
      const invSnapByKey = new Map(invKeys.map((k, idx) => [k, invSnaps[idx]]));
      const locInvSnapByKey = new Map(locInvKeys.map((k, idx) => [k, locInvSnaps[idx]]));
      const locationSnapById = new Map([[effectiveLocId, locSnap]]);
      const prodSnapById = new Map(allPids.map((pid, idx) => [pid, prodSnaps[idx]]));

      const mutations: LedgerMutationInput[] = [];
      for (const s of sourceItems) {
        mutations.push({
          branchId: cnv.branchId,
          locationId: effectiveLocId,
          locationName: resolvedLocName,
          productId: s.productId,
          productName: s.productName,
          movementType: 'conversion_out',
          baseDelta: -s.baseQuantity,
          enteredQuantity: s.enteredQuantity,
          enteredUnit: s.unitCode,
          conversionFactor: s.conversionFactor,
          referenceType: 'stock_conversion',
          referenceId: params.conversionId,
          referenceNumber: cnv.referenceNumber,
          reason: `Approved conversion out (${cnv.referenceNumber})`,
        });
      }
      for (const pkg of packagingItems) {
        mutations.push({
          branchId: cnv.branchId,
          locationId: effectiveLocId,
          locationName: resolvedLocName,
          productId: pkg.productId,
          productName: pkg.productName,
          movementType: 'conversion_out',
          baseDelta: -pkg.baseQuantity,
          enteredQuantity: pkg.enteredQuantity,
          enteredUnit: pkg.unitCode,
          conversionFactor: pkg.conversionFactor,
          referenceType: 'stock_conversion',
          referenceId: params.conversionId,
          referenceNumber: cnv.referenceNumber,
          reason: `Packaging consumed (${cnv.referenceNumber})`,
        });
      }
      for (const t of targetItems) {
        mutations.push({
          branchId: cnv.branchId,
          locationId: effectiveLocId,
          locationName: resolvedLocName,
          productId: t.productId,
          productName: t.productName,
          movementType: 'conversion_in',
          baseDelta: t.baseQuantity,
          enteredQuantity: t.enteredQuantity,
          enteredUnit: t.unitCode,
          conversionFactor: t.conversionFactor,
          unitCostMinor: t.unitCostMinor,
          referenceType: 'stock_conversion',
          referenceId: params.conversionId,
          referenceNumber: cnv.referenceNumber,
          reason: `Approved conversion output (${cnv.referenceNumber})`,
        });
      }

      applyStockLedgerMutationsInTx({
        tx,
        organizationId: params.organizationId,
        performedBy: uid,
        allowNegativeInventory: allowNegative,
        invSnapByKey,
        prodSnapById,
        locInvSnapByKey,
        locationSnapById,
        mutations,
      });

      tx.update(cnvRef, {
        status: 'completed',
        approvedBy: uid,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Insufficient stock')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// PURCHASE RETURN
// ============================================================================

export async function recordPurchaseReturn(params: {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  purchaseId: string;
  purchaseNumber: string;
  productId: string;
  productName: string;
  unitCode: string;
  conversionFactor: number;
  returnQuantity: number;
  reason: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  const baseQty = convertToBaseQty(params.returnQuantity, params.conversionFactor);
  const invKey = `${params.branchId}_${params.productId}`;
  const effectiveLocId = params.locationId?.trim() || getDefaultLocationId(params.branchId);
  const locInvKey = getLocationInventoryDocId(effectiveLocId, params.productId);

  try {
    await runTransaction(db, async (tx) => {
      const [orgSnap, invSnap, locSnap, locInvSnap, prodSnap] = await Promise.all([
        tx.get(doc(db, 'organizations', params.organizationId)),
        tx.get(doc(db, 'branchInventory', invKey)),
        tx.get(doc(db, 'inventoryLocations', effectiveLocId)),
        tx.get(doc(db, 'locationInventory', locInvKey)),
        tx.get(doc(db, 'products', params.productId)),
      ]);
      if (!orgSnap.exists()) throw new Error('Organization not found.');
      const allowNegative = Boolean(orgSnap.data().allowNegativeInventory);
      const resolvedLocName =
        params.locationName?.trim() ||
        (locSnap.exists() ? String(locSnap.data()?.name || '') : undefined);

      applyStockLedgerMutationsInTx({
        tx,
        organizationId: params.organizationId,
        performedBy: uid,
        allowNegativeInventory: allowNegative,
        invSnapByKey: new Map([[invKey, invSnap]]),
        prodSnapById: new Map([[params.productId, prodSnap]]),
        locInvSnapByKey: new Map([[locInvKey, locInvSnap]]),
        locationSnapById: new Map([[effectiveLocId, locSnap]]),
        mutations: [
          {
            branchId: params.branchId,
            locationId: effectiveLocId,
            locationName: resolvedLocName,
            productId: params.productId,
            productName: params.productName,
            movementType: 'purchase_return',
            baseDelta: -baseQty,
            enteredQuantity: params.returnQuantity,
            enteredUnit: params.unitCode,
            conversionFactor: params.conversionFactor,
            referenceType: 'purchase_return',
            referenceId: params.purchaseId,
            referenceNumber: params.purchaseNumber,
            reason: `Purchase return (${params.purchaseNumber}): ${params.reason}`,
          },
        ],
      });
    });

    void createNotification({
      organizationId: params.organizationId,
      branchId: params.branchId,
      type: 'purchase_completed',
      title: `Purchase Return Logged: ${params.purchaseNumber}`,
      message: `Returned ${params.returnQuantity} ${params.unitCode} (${baseQty} base) of ${params.productName}.`,
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'purchase.return',
      resourceType: 'purchase',
      resourceId: params.purchaseId,
      details: `Returned ${params.returnQuantity} ${params.unitCode} of ${params.productName} (${params.reason})`,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Insufficient stock')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `purchases/${params.purchaseId}`);
  }
}
