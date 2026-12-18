import {
  collection,
  doc,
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
import { normalizeProduct, roundStockQty } from '../lib/inventoryEngineMath';
import {
  buildLocationMigrationPlan,
  generateLocationCode,
  getDefaultLocationId,
  getLocationInventoryDocId,
  PRESET_LOCATION_TYPES,
} from '../lib/multiLocationInventory';
import type {
  Branch,
  BranchInventory,
  InventoryLocation,
  LocationInventory,
  LocationPermissionAction,
  PresetLocationType,
  Product,
  StockMovementType,
} from '../types/pos';
import { cleanOptional, createNotification, makeId, recordAuditLog } from './auditService';

export interface CreateInventoryLocationInput {
  organizationId: string;
  branchId: string;
  branchCode: string;
  name: string;
  code?: string;
  locationType: PresetLocationType;
  customTypeName?: string;
  isDefault?: boolean;
  isSellableLocation?: boolean;
  allowNegativeStock?: boolean;
  description?: string;
  address?: string;
  managerUserId?: string;
  managerName?: string;
  assignedUserIds?: string[];
  locationPermissions?: Record<string, LocationPermissionAction[]>;
  status?: 'active' | 'inactive';
}

export async function createInventoryLocation(
  input: CreateInventoryLocationInput,
  existingLocations: InventoryLocation[] = []
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');

  const trimmedName = input.name.trim().slice(0, 160);
  if (trimmedName.length < 2) {
    throw new Error('Location name must be at least 2 characters.');
  }

  let orgLocs = existingLocations.filter((l) => l.organizationId === input.organizationId);
  if (orgLocs.length === 0) {
    const snap = await getDocs(
      query(collection(db, 'inventoryLocations'), where('organizationId', '==', input.organizationId))
    );
    orgLocs = snap.docs.map((d) => d.data() as InventoryLocation);
  }

  const existingCodes = orgLocs.map((l) => l.code.trim().toUpperCase());
  const normalizedCode = (
    input.code?.trim() ||
    generateLocationCode(input.branchCode, input.locationType, existingCodes)
  )
    .toUpperCase()
    .slice(0, 40);

  if (normalizedCode.length < 2) {
    throw new Error('Location code must be at least 2 characters.');
  }
  if (existingCodes.includes(normalizedCode)) {
    throw new Error(`Location code "${normalizedCode}" already exists in this organization.`);
  }

  const branchHasLocations = orgLocs.some((l) => l.branchId === input.branchId);
  const isDefault = input.isDefault ?? !branchHasLocations;
  const locationId = makeId('loc');
  const path = `inventoryLocations/${locationId}`;
  const typeMeta = PRESET_LOCATION_TYPES.find((t) => t.value === input.locationType);
  const isSellableLocation =
    input.isSellableLocation !== undefined
      ? Boolean(input.isSellableLocation)
      : (typeMeta?.defaultSellable ?? false);

  try {
    const batch = writeBatch(db);
    if (isDefault) {
      for (const loc of orgLocs.filter((l) => l.branchId === input.branchId && l.isDefault)) {
        batch.update(doc(db, 'inventoryLocations', loc.locationId), {
          isDefault: false,
          updatedAt: serverTimestamp(),
        });
      }
    }

    batch.set(
      doc(db, 'inventoryLocations', locationId),
      cleanOptional({
        locationId,
        organizationId: input.organizationId,
        branchId: input.branchId,
        name: trimmedName,
        code: normalizedCode,
        locationType: input.locationType,
        customTypeName:
          input.locationType === 'other' && input.customTypeName?.trim()
            ? input.customTypeName.trim().slice(0, 80)
            : undefined,
        isDefault,
        isSellableLocation,
        allowNegativeStock: Boolean(input.allowNegativeStock),
        description: input.description?.trim().slice(0, 300) || undefined,
        address: input.address?.trim().slice(0, 300) || undefined,
        managerUserId: input.managerUserId?.trim() || undefined,
        managerName: input.managerName?.trim().slice(0, 120) || undefined,
        assignedUserIds: (input.assignedUserIds || []).slice(0, 150),
        locationPermissions: input.locationPermissions || {},
        status: input.status || 'active',
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await batch.commit();

    void recordAuditLog({
      organizationId: input.organizationId,
      branchId: input.branchId,
      action: 'location.create',
      resourceType: 'inventoryLocation',
      resourceId: locationId,
      details: `Created inventory location "${trimmedName}" (${normalizedCode}, ${input.locationType})`,
    });

    return locationId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInventoryLocation(params: {
  locationId: string;
  organizationId: string;
  branchId: string;
  updates: Partial<
    Pick<
      InventoryLocation,
      | 'name'
      | 'code'
      | 'locationType'
      | 'customTypeName'
      | 'isDefault'
      | 'isSellableLocation'
      | 'allowNegativeStock'
      | 'description'
      | 'address'
      | 'managerUserId'
      | 'managerName'
      | 'assignedUserIds'
      | 'locationPermissions'
      | 'status'
    >
  >;
  existingLocations?: InventoryLocation[];
}): Promise<void> {
  const path = `inventoryLocations/${params.locationId}`;
  const updates = params.updates;

  if (updates.name !== undefined && updates.name.trim().length < 2) {
    throw new Error('Location name must be at least 2 characters.');
  }

  let orgLocs = (params.existingLocations || []).filter(
    (l) => l.organizationId === params.organizationId
  );
  if (updates.code !== undefined || updates.isDefault) {
    if (orgLocs.length === 0) {
      const snap = await getDocs(
        query(collection(db, 'inventoryLocations'), where('organizationId', '==', params.organizationId))
      );
      orgLocs = snap.docs.map((d) => d.data() as InventoryLocation);
    }
  }

  if (updates.code !== undefined) {
    const cleanCode = updates.code.trim().toUpperCase().slice(0, 40);
    if (cleanCode.length < 2) {
      throw new Error('Location code must be at least 2 characters.');
    }
    const conflict = orgLocs.find(
      (l) => l.locationId !== params.locationId && l.code.trim().toUpperCase() === cleanCode
    );
    if (conflict) {
      throw new Error(`Location code "${cleanCode}" is already used by "${conflict.name}".`);
    }
  }

  try {
    const batch = writeBatch(db);
    if (updates.isDefault === true) {
      for (const other of orgLocs.filter(
        (l) => l.branchId === params.branchId && l.locationId !== params.locationId && l.isDefault
      )) {
        batch.update(doc(db, 'inventoryLocations', other.locationId), {
          isDefault: false,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.name !== undefined) payload.name = updates.name.trim().slice(0, 160);
    if (updates.code !== undefined) payload.code = updates.code.trim().toUpperCase().slice(0, 40);
    if (updates.locationType !== undefined) payload.locationType = updates.locationType;
    if (updates.customTypeName !== undefined) {
      payload.customTypeName = updates.customTypeName.trim().slice(0, 80);
    }
    if (updates.isDefault !== undefined) payload.isDefault = Boolean(updates.isDefault);
    if (updates.isSellableLocation !== undefined) {
      payload.isSellableLocation = Boolean(updates.isSellableLocation);
    }
    if (updates.allowNegativeStock !== undefined) {
      payload.allowNegativeStock = Boolean(updates.allowNegativeStock);
    }
    if (updates.description !== undefined) payload.description = updates.description.trim().slice(0, 300);
    if (updates.address !== undefined) payload.address = updates.address.trim().slice(0, 300);
    if (updates.managerUserId !== undefined) payload.managerUserId = updates.managerUserId.trim();
    if (updates.managerName !== undefined) payload.managerName = updates.managerName.trim().slice(0, 120);
    if (updates.assignedUserIds !== undefined) {
      payload.assignedUserIds = updates.assignedUserIds.slice(0, 150);
    }
    if (updates.locationPermissions !== undefined) {
      payload.locationPermissions = updates.locationPermissions;
    }
    if (updates.status !== undefined) payload.status = updates.status;

    batch.update(doc(db, 'inventoryLocations', params.locationId), cleanOptional(payload));
    await batch.commit();

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'location.update',
      resourceType: 'inventoryLocation',
      resourceId: params.locationId,
      details: `Updated location ${params.locationId}: ${Object.keys(updates).join(', ')}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleInventoryLocationStatus(params: {
  location: InventoryLocation;
  nextStatus: 'active' | 'inactive';
  branchLocations?: InventoryLocation[];
}): Promise<void> {
  const { location, nextStatus, branchLocations } = params;
  if (nextStatus === 'inactive') {
    const activeSiblings = (branchLocations || []).filter(
      (l) =>
        l.branchId === location.branchId &&
        l.locationId !== location.locationId &&
        l.status === 'active'
    );
    if (branchLocations && activeSiblings.length === 0) {
      throw new Error(
        'Each branch must keep at least one active inventory location. Activate another location before deactivating this one.'
      );
    }
  }
  await updateInventoryLocation({
    locationId: location.locationId,
    organizationId: location.organizationId,
    branchId: location.branchId,
    updates: { status: nextStatus },
  });
}

export async function updateLocationAccessConfig(params: {
  location: InventoryLocation;
  managerUserId?: string;
  managerName?: string;
  assignedUserIds: string[];
  locationPermissions: Record<string, LocationPermissionAction[]>;
}): Promise<void> {
  await updateInventoryLocation({
    locationId: params.location.locationId,
    organizationId: params.location.organizationId,
    branchId: params.location.branchId,
    updates: {
      managerUserId: params.managerUserId || '',
      managerName: params.managerName || '',
      assignedUserIds: Array.from(new Set(params.assignedUserIds)).slice(0, 150),
      locationPermissions: params.locationPermissions,
    },
  });
}

export async function addCustomLocationType(params: {
  organizationId: string;
  currentCustomTypes?: string[];
  newTypeName: string;
}): Promise<string[]> {
  const cleanName = params.newTypeName.trim().slice(0, 60);
  if (cleanName.length < 2) {
    throw new Error('Custom location type must be at least 2 characters.');
  }
  const existing = (params.currentCustomTypes || []).map((t) => t.trim()).filter(Boolean);
  if (existing.some((t) => t.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`Location type "${cleanName}" already exists.`);
  }
  const next = [...existing, cleanName].slice(0, 30);
  try {
    await updateDoc(doc(db, 'organizations', params.organizationId), {
      customLocationTypes: next,
      updatedAt: serverTimestamp(),
    });
    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'location.custom_type_add',
      resourceType: 'organization',
      resourceId: params.organizationId,
      details: `Added custom inventory location type "${cleanName}"`,
    });
    return next;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `organizations/${params.organizationId}`);
  }
}

export async function migrateOrganizationToMultiLocation(params: {
  organizationId: string;
  branches: Branch[];
  existingLocations?: InventoryLocation[];
  branchInventory?: BranchInventory[];
  existingLocationInventory?: LocationInventory[];
}): Promise<{
  locationsCreated: number;
  inventoryRowsMigrated: number;
  movementsLogged: number;
}> {
  const uid = auth.currentUser?.uid || 'system_migration';

  const [locSnap, brInvSnap, locInvSnap] = await Promise.all([
    params.existingLocations
      ? Promise.resolve(null)
      : getDocs(
          query(
            collection(db, 'inventoryLocations'),
            where('organizationId', '==', params.organizationId)
          )
        ),
    params.branchInventory
      ? Promise.resolve(null)
      : getDocs(
          query(
            collection(db, 'branchInventory'),
            where('organizationId', '==', params.organizationId)
          )
        ),
    params.existingLocationInventory
      ? Promise.resolve(null)
      : getDocs(
          query(
            collection(db, 'locationInventory'),
            where('organizationId', '==', params.organizationId)
          )
        ),
  ]);

  const existingLocations =
    params.existingLocations ?? (locSnap?.docs.map((d) => d.data() as InventoryLocation) || []);
  const branchInventory =
    params.branchInventory ?? (brInvSnap?.docs.map((d) => d.data() as BranchInventory) || []);
  const existingLocationInventory =
    params.existingLocationInventory ??
    (locInvSnap?.docs.map((d) => d.data() as LocationInventory) || []);

  const plan = buildLocationMigrationPlan({
    organizationId: params.organizationId,
    branches: params.branches,
    existingLocations,
    branchInventory,
    existingLocationInventory,
    performedBy: uid,
  });

  if (
    plan.locationsToCreate.length === 0 &&
    plan.locationInventoryToCreate.length === 0 &&
    plan.movementsToCreate.length === 0
  ) {
    return { locationsCreated: 0, inventoryRowsMigrated: 0, movementsLogged: 0 };
  }

  try {
    // Commit new locations first so locationInventory rules see existing inventoryLocations docs
    if (plan.locationsToCreate.length > 0) {
      for (let i = 0; i < plan.locationsToCreate.length; i += 400) {
        const batch = writeBatch(db);
        for (const loc of plan.locationsToCreate.slice(i, i + 400)) {
          batch.set(
            doc(db, 'inventoryLocations', loc.locationId),
            cleanOptional({
              ...loc,
              address: loc.address?.trim() || undefined,
              managerName: loc.managerName?.trim() || undefined,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
        }
        await batch.commit();
      }
    }

    // Then commit locationInventory & opening migration movements
    type WriteOp =
      | { kind: 'locInv'; data: Omit<LocationInventory, 'updatedAt'> }
      | { kind: 'mov'; data: (typeof plan.movementsToCreate)[number] };
    const ops: WriteOp[] = [
      ...plan.locationInventoryToCreate.map((data) => ({ kind: 'locInv' as const, data })),
      ...plan.movementsToCreate.map((data) => ({ kind: 'mov' as const, data })),
    ];

    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + 400)) {
        if (op.kind === 'locInv') {
          batch.set(
            doc(db, 'locationInventory', op.data.locationInventoryId),
            cleanOptional({
              ...op.data,
              binLabel: op.data.binLabel?.trim() || undefined,
              updatedAt: serverTimestamp(),
            })
          );
        } else {
          batch.set(
            doc(db, 'stockMovements', op.data.movementId),
            cleanOptional({
              ...op.data,
              createdAt: serverTimestamp(),
            })
          );
        }
      }
      await batch.commit();
    }

    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'location.migration',
      resourceType: 'organization',
      resourceId: params.organizationId,
      details: `Migrated multi-location inventory: ${plan.locationsToCreate.length} default location(s), ${plan.locationInventoryToCreate.length} stock record(s)`,
    });

    return {
      locationsCreated: plan.locationsToCreate.length,
      inventoryRowsMigrated: plan.locationInventoryToCreate.length,
      movementsLogged: plan.movementsToCreate.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'locationInventory');
  }
}

export async function adjustLocationInventory(params: {
  organizationId: string;
  branchId: string;
  locationId: string;
  locationName?: string;
  productId: string;
  productName: string;
  sku?: string;
  movementType: StockMovementType;
  quantityDelta: number;
  setExactQuantity?: number;
  enteredQuantity?: number;
  enteredUnit?: string;
  conversionFactor?: number;
  reorderLevel?: number;
  costPriceMinor?: number;
  sellingPriceMinor?: number;
  binLabel?: string;
  reason?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');

  const locInvId = getLocationInventoryDocId(params.locationId, params.productId);
  const branchInvId = `${params.branchId}_${params.productId}`;
  const movementId = makeId('mov');
  const path = `locationInventory/${locInvId}`;

  try {
    let finalNewLocQty = 0;
    let finalReorder = params.reorderLevel ?? 5;
    let prevLocQty = 0;
    let isTrackedProduct = true;

    await runTransaction(db, async (tx) => {
      const orgRef = doc(db, 'organizations', params.organizationId);
      const locRef = doc(db, 'inventoryLocations', params.locationId);
      const locInvRef = doc(db, 'locationInventory', locInvId);
      const brInvRef = doc(db, 'branchInventory', branchInvId);
      const prodRef = doc(db, 'products', params.productId);

      const [orgSnap, locSnap, locInvSnap, brInvSnap, prodSnap] = await Promise.all([
        tx.get(orgRef),
        tx.get(locRef),
        tx.get(locInvRef),
        tx.get(brInvRef),
        tx.get(prodRef),
      ]);

      if (!orgSnap.exists()) throw new Error('Organization not found.');
      if (!locSnap.exists()) throw new Error('Target inventory location was not found.');
      const loc = locSnap.data() as InventoryLocation;
      if (loc.organizationId !== params.organizationId || loc.branchId !== params.branchId) {
        throw new Error('Location does not belong to the selected branch and organization.');
      }

      const allowNegative = Boolean(orgSnap.data().allowNegativeInventory);
      const prodData = prodSnap.exists() ? (prodSnap.data() as Product) : null;
      isTrackedProduct = prodData ? normalizeProduct(prodData).trackInventory : true;

      prevLocQty = locInvSnap.exists()
        ? roundStockQty(Number(locInvSnap.data().quantityOnHand || 0))
        : 0;
      const newLocQty =
        params.setExactQuantity !== undefined
          ? roundStockQty(params.setExactQuantity)
          : roundStockQty(prevLocQty + roundStockQty(params.quantityDelta));

      if (!allowNegative && newLocQty < 0) {
        throw new Error(
          `Negative stock prevented at ${loc.name} for "${params.productName}". Available: ${prevLocQty}, attempted new balance: ${newLocQty}.`
        );
      }

      const deltaQty = roundStockQty(newLocQty - prevLocQty);
      const prevBranchQty = brInvSnap.exists()
        ? roundStockQty(Number(brInvSnap.data().quantityAvailable || 0))
        : 0;
      const newBranchQty = roundStockQty(prevBranchQty + deltaQty);
      if (!allowNegative && newBranchQty < 0) {
        throw new Error(
          `Negative consolidated branch stock prevented for "${params.productName}". Available: ${prevBranchQty}.`
        );
      }

      finalNewLocQty = newLocQty;
      finalReorder =
        params.reorderLevel ??
        (locInvSnap.exists()
          ? Number(locInvSnap.data().reorderLevel)
          : brInvSnap.exists()
            ? Number(brInvSnap.data().reorderLevel)
            : prodData?.minimumStock ?? 5);

      const costPriceMinor = Math.max(
        0,
        Math.round(
          params.costPriceMinor ??
            (locInvSnap.exists()
              ? Number(locInvSnap.data().costPriceMinor)
              : brInvSnap.exists()
                ? Number(brInvSnap.data().costPriceMinor)
                : prodData?.costPriceMinor ?? 0)
        )
      );
      const sellingPriceMinor = Math.max(
        0,
        Math.round(
          params.sellingPriceMinor ??
            (locInvSnap.exists()
              ? Number(locInvSnap.data().sellingPriceMinor)
              : brInvSnap.exists()
                ? Number(brInvSnap.data().sellingPriceMinor)
                : prodData?.sellingPriceMinor ?? 0)
        )
      );

      const existingReserved = locInvSnap.exists()
        ? Math.max(0, roundStockQty(Number(locInvSnap.data().reservedQuantity || 0)))
        : 0;
      const availableQty = roundStockQty(newLocQty - existingReserved);
      const binLabel =
        params.binLabel !== undefined ? params.binLabel.trim().slice(0, 80) : undefined;

      if (locInvSnap.exists()) {
        tx.update(
          locInvRef,
          cleanOptional({
            quantityOnHand: newLocQty,
            availableQuantity: availableQty,
            reorderLevel: Math.max(0, finalReorder),
            costPriceMinor,
            sellingPriceMinor,
            binLabel: binLabel || undefined,
            status: locInvSnap.data().status === 'archived' ? 'active' : undefined,
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        tx.set(
          locInvRef,
          cleanOptional({
            locationInventoryId: locInvId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            locationId: params.locationId,
            productId: params.productId,
            sku: params.sku?.trim().slice(0, 64) || prodData?.sku || undefined,
            quantityOnHand: newLocQty,
            reservedQuantity: 0,
            availableQuantity: newLocQty,
            damagedQuantity: 0,
            inTransitQuantity: 0,
            expiredQuantity: 0,
            reorderLevel: Math.max(0, finalReorder),
            costPriceMinor,
            sellingPriceMinor,
            binLabel: binLabel || undefined,
            updatedAt: serverTimestamp(),
          })
        );
      }

      if (brInvSnap.exists()) {
        tx.update(brInvRef, {
          quantityAvailable: newBranchQty,
          reorderLevel: Math.max(0, finalReorder),
          costPriceMinor,
          sellingPriceMinor,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(
          brInvRef,
          cleanOptional({
            inventoryId: branchInvId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            productId: params.productId,
            quantityAvailable: newBranchQty,
            reorderLevel: Math.max(0, finalReorder),
            costPriceMinor,
            sellingPriceMinor,
            storageLocation: params.locationName?.slice(0, 80) || loc.name.slice(0, 80),
            updatedAt: serverTimestamp(),
          })
        );
      }

      tx.set(
        doc(db, 'stockMovements', movementId),
        cleanOptional({
          movementId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          locationId: params.locationId,
          locationName: params.locationName || loc.name,
          productId: params.productId,
          movementType: params.movementType,
          quantity: deltaQty,
          previousQuantity: prevLocQty,
          newQuantity: newLocQty,
          enteredQuantity:
            params.enteredQuantity !== undefined ? roundStockQty(params.enteredQuantity) : undefined,
          enteredUnit: params.enteredUnit?.slice(0, 24),
          baseUnit: prodData?.baseUnit || prodData?.unit || 'PCS',
          conversionFactor:
            params.conversionFactor !== undefined ? roundStockQty(params.conversionFactor) : undefined,
          unitCostMinor: costPriceMinor,
          referenceType: 'location_adjustment',
          referenceId: locInvId,
          reason: `${loc.name}: ${params.reason?.trim() || 'Location stock adjustment'}`.slice(0, 300),
          status: 'posted',
          performedBy: currentUser.uid,
          createdAt: serverTimestamp(),
        })
      );
    });

    if (isTrackedProduct && finalNewLocQty <= finalReorder) {
      void createNotification({
        organizationId: params.organizationId,
        branchId: params.branchId,
        type: 'low_stock',
        title: `Low Stock Alert (${params.locationName || params.locationId}): ${params.productName}`,
        message: `Location stock is ${finalNewLocQty} units (reorder threshold: ${finalReorder}).`,
      });
    }

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: `location.${params.movementType}`,
      resourceType: 'locationInventory',
      resourceId: locInvId,
      details: `${params.productName} at ${params.locationName || params.locationId}: ${prevLocQty} -> ${finalNewLocQty}`,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Negative')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function setLocationProductArchiveStatus(params: {
  organizationId: string;
  branchId: string;
  locationId: string;
  locationName?: string;
  productId: string;
  productName: string;
  nextStatus: 'archived' | 'active';
  reason?: string;
}): Promise<{ quantityAffected: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');

  const locInvId = getLocationInventoryDocId(params.locationId, params.productId);
  const branchInvId = `${params.branchId}_${params.productId}`;
  const path = `locationInventory/${locInvId}`;

  try {
    let quantityAffected = 0;
    let resolvedLocName = params.locationName || params.locationId;

    await runTransaction(db, async (tx) => {
      const locRef = doc(db, 'inventoryLocations', params.locationId);
      const locInvRef = doc(db, 'locationInventory', locInvId);
      const brInvRef = doc(db, 'branchInventory', branchInvId);
      const prodRef = doc(db, 'products', params.productId);

      const [locSnap, locInvSnap, brInvSnap, prodSnap] = await Promise.all([
        tx.get(locRef),
        tx.get(locInvRef),
        tx.get(brInvRef),
        tx.get(prodRef),
      ]);

      if (!locSnap.exists()) throw new Error('Target inventory location was not found.');
      const loc = locSnap.data() as InventoryLocation;
      if (loc.organizationId !== params.organizationId || loc.branchId !== params.branchId) {
        throw new Error('Location does not belong to the selected branch and organization.');
      }
      resolvedLocName = loc.name;

      if (!locInvSnap.exists()) {
        throw new Error('This product is no longer listed at the selected location.');
      }
      const locInv = locInvSnap.data() as LocationInventory;
      const currentStatus = locInv.status === 'archived' ? 'archived' : 'active';
      if (currentStatus === params.nextStatus) {
        quantityAffected = 0;
        return;
      }

      const prevLocQty = roundStockQty(Number(locInv.quantityOnHand || 0));
      const reservedQty = Math.max(0, roundStockQty(Number(locInv.reservedQuantity || 0)));
      const inTransitQty = Math.max(0, roundStockQty(Number(locInv.inTransitQuantity || 0)));

      if (params.nextStatus === 'archived' && (reservedQty > 0 || inTransitQty > 0)) {
        throw new Error(
          'Release reserved stock or complete in-transit transfers before archiving this product from the location.'
        );
      }

      quantityAffected = prevLocQty;
      const prodData = prodSnap.exists() ? (prodSnap.data() as Product) : null;

      if (prevLocQty !== 0) {
        const deltaForBranch =
          params.nextStatus === 'archived' ? roundStockQty(-prevLocQty) : prevLocQty;

        if (brInvSnap.exists()) {
          const prevBranchQty = roundStockQty(Number(brInvSnap.data().quantityAvailable || 0));
          const newBranchQty = Math.max(0, roundStockQty(prevBranchQty + deltaForBranch));
          tx.update(brInvRef, {
            quantityAvailable: newBranchQty,
            updatedAt: serverTimestamp(),
          });
        } else if (params.nextStatus === 'active') {
          tx.set(
            brInvRef,
            cleanOptional({
              inventoryId: branchInvId,
              organizationId: params.organizationId,
              branchId: params.branchId,
              productId: params.productId,
              quantityAvailable: Math.max(0, prevLocQty),
              reorderLevel: Math.max(0, roundStockQty(Number(locInv.reorderLevel ?? prodData?.minimumStock ?? 5))),
              costPriceMinor: Math.max(0, Math.round(Number(locInv.costPriceMinor ?? prodData?.costPriceMinor ?? 0))),
              sellingPriceMinor: Math.max(0, Math.round(Number(locInv.sellingPriceMinor ?? prodData?.sellingPriceMinor ?? 0))),
              storageLocation: loc.name.slice(0, 80),
              updatedAt: serverTimestamp(),
            })
          );
        }

        const movementId = makeId('mov');
        tx.set(
          doc(db, 'stockMovements', movementId),
          cleanOptional({
            movementId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            locationId: params.locationId,
            locationName: loc.name,
            productId: params.productId,
            movementType:
              params.nextStatus === 'archived'
                ? prevLocQty > 0
                  ? 'adjustment_reduce'
                  : 'adjustment_add'
                : prevLocQty > 0
                  ? 'adjustment_add'
                  : 'adjustment_reduce',
            quantity: deltaForBranch,
            previousQuantity: params.nextStatus === 'archived' ? prevLocQty : 0,
            newQuantity: params.nextStatus === 'archived' ? 0 : prevLocQty,
            baseUnit: prodData?.baseUnit || prodData?.unit || 'PCS',
            unitCostMinor: Math.max(
              0,
              Math.round(Number(locInv.costPriceMinor ?? prodData?.costPriceMinor ?? 0))
            ),
            referenceType: 'location_adjustment',
            referenceId: locInvId,
            reason: `${loc.name}: ${
              params.reason?.trim() ||
              (params.nextStatus === 'archived'
                ? 'Product archived at location'
                : 'Product restored at location')
            }`.slice(0, 300),
            status: 'posted',
            performedBy: currentUser.uid,
            createdAt: serverTimestamp(),
          })
        );
      }

      tx.update(locInvRef, {
        status: params.nextStatus,
        updatedAt: serverTimestamp(),
      });
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action:
        params.nextStatus === 'archived'
          ? 'location.archive_product'
          : 'location.restore_product',
      resourceType: 'locationInventory',
      resourceId: locInvId,
      details: `${params.nextStatus === 'archived' ? 'Archived' : 'Restored'} "${params.productName}" at ${resolvedLocName}${quantityAffected !== 0 ? ` (${quantityAffected} on hand)` : ''}`,
    });

    return { quantityAffected };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('reserved') ||
        error.message.includes('in-transit') ||
        error.message.includes('no longer listed') ||
        error.message.includes('Location'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteArchivedLocationProduct(params: {
  organizationId: string;
  branchId: string;
  locationId: string;
  locationName?: string;
  productId: string;
  productName: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');

  const locInvId = getLocationInventoryDocId(params.locationId, params.productId);
  const path = `locationInventory/${locInvId}`;

  try {
    let resolvedLocName = params.locationName || params.locationId;

    await runTransaction(db, async (tx) => {
      const locRef = doc(db, 'inventoryLocations', params.locationId);
      const locInvRef = doc(db, 'locationInventory', locInvId);

      const [locSnap, locInvSnap] = await Promise.all([
        tx.get(locRef),
        tx.get(locInvRef),
      ]);

      if (!locSnap.exists()) throw new Error('Target inventory location was not found.');
      const loc = locSnap.data() as InventoryLocation;
      if (loc.organizationId !== params.organizationId || loc.branchId !== params.branchId) {
        throw new Error('Location does not belong to the selected branch and organization.');
      }
      resolvedLocName = loc.name;

      if (!locInvSnap.exists()) {
        throw new Error('This product is already deleted from the selected location.');
      }
      const locInv = locInvSnap.data() as LocationInventory;
      if (locInv.status !== 'archived') {
        throw new Error('Archive this product at the location before permanently deleting it.');
      }
      const reservedQty = Math.max(0, roundStockQty(Number(locInv.reservedQuantity || 0)));
      const inTransitQty = Math.max(0, roundStockQty(Number(locInv.inTransitQuantity || 0)));
      if (reservedQty > 0 || inTransitQty > 0) {
        throw new Error(
          'Release reserved stock or complete in-transit transfers before deleting this product from the location.'
        );
      }

      tx.delete(locInvRef);
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'location.delete_archived_product',
      resourceType: 'locationInventory',
      resourceId: locInvId,
      details: `Permanently deleted archived "${params.productName}" from ${resolvedLocName}`,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Archive this product') ||
        error.message.includes('reserved') ||
        error.message.includes('in-transit') ||
        error.message.includes('already deleted') ||
        error.message.includes('Location'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function resolveEffectiveBranchLocation(params: {
  branchId: string;
  preferredLocationId?: string;
  locations: InventoryLocation[];
  requireSellable?: boolean;
}): { locationId: string; locationName: string; location: InventoryLocation | null } {
  const branchLocs = params.locations.filter(
    (l) =>
      l.branchId === params.branchId &&
      l.status === 'active' &&
      (!params.requireSellable || l.isSellableLocation !== false)
  );
  const preferred = params.preferredLocationId
    ? branchLocs.find((l) => l.locationId === params.preferredLocationId)
    : undefined;
  const fallback =
    preferred ||
    branchLocs.find((l) => l.isDefault) ||
    branchLocs[0] ||
    null;

  return {
    locationId: fallback?.locationId || getDefaultLocationId(params.branchId),
    locationName: fallback?.name || 'Main Warehouse',
    location: fallback,
  };
}
