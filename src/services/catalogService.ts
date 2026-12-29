import {
  collection,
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
import { sanitizeOptionalImageUrl } from '../lib/url';
import {
  getProductCapabilityDefaults,
  normalizeProduct,
  normalizeProductNameKey,
  normalizeUomCode,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import type {
  BranchInventory,
  BundleComponent,
  BundleDeductionMode,
  Category,
  InventoryLocation,
  ItemClassification,
  LocationInventory,
  ManufacturingBom,
  Product,
  ProductUnitConfig,
  StockMovementType,
} from '../types/pos';
import { cleanOptional, createNotification, makeId, recordAuditLog } from './auditService';
import { enforceServerEntitlement } from './saasService';
import { getDefaultLocationId, getLocationInventoryDocId } from '../lib/multiLocationInventory';

export async function createCategory(
  organizationId: string,
  data: { name: string; description?: string; parentCategoryId?: string }
): Promise<string> {
  const categoryId = makeId('cat');
  const path = `categories/${categoryId}`;
  try {
    await setDoc(
      doc(db, 'categories', categoryId),
      cleanOptional({
        categoryId,
        organizationId,
        name: data.name.trim(),
        description: data.description?.trim(),
        parentCategoryId: data.parentCategoryId?.trim() || undefined,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    void recordAuditLog({
      organizationId,
      action: 'category.create',
      resourceType: 'category',
      resourceId: categoryId,
      details: data.parentCategoryId?.trim()
        ? `Created subcategory "${data.name}" under ${data.parentCategoryId.trim()}`
        : `Created product category "${data.name}"`,
    });
    return categoryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCategory(
  categoryId: string,
  organizationId: string,
  updates: Partial<Pick<Category, 'name' | 'description' | 'parentCategoryId' | 'status'>>
): Promise<void> {
  const path = `categories/${categoryId}`;
  try {
    const payload = cleanOptional({
      name: updates.name !== undefined ? updates.name.trim() : undefined,
      description:
        updates.description !== undefined ? updates.description.trim() || deleteField() : undefined,
      parentCategoryId:
        updates.parentCategoryId !== undefined
          ? updates.parentCategoryId.trim() || deleteField()
          : undefined,
      status: updates.status,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'categories', categoryId), payload);
    void recordAuditLog({
      organizationId,
      action: 'category.update',
      resourceType: 'category',
      resourceId: categoryId,
      details: `Updated category ${categoryId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteArchivedCategory(params: {
  categoryId: string;
  organizationId: string;
}): Promise<{ clearedProductsCount: number; promotedSubcategoriesCount: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `categories/${params.categoryId}`;

  const catRef = doc(db, 'categories', params.categoryId);
  const catSnap = await getDoc(catRef);
  if (!catSnap.exists()) {
    throw new Error('Category record not found.');
  }
  const cat = catSnap.data() as Category;
  if (cat.organizationId !== params.organizationId) {
    throw new Error('Category does not belong to the active organization.');
  }
  if (cat.status !== 'archived') {
    throw new Error('Archive this category before permanently deleting it.');
  }

  try {
    const [linkedProductsSnap, childCatsSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'products'),
          where('organizationId', '==', params.organizationId),
          where('categoryId', '==', params.categoryId)
        )
      ),
      getDocs(
        query(
          collection(db, 'categories'),
          where('organizationId', '==', params.organizationId),
          where('parentCategoryId', '==', params.categoryId)
        )
      ),
    ]);
    const linkedDocs = linkedProductsSnap.docs;
    const childDocs = childCatsSnap.docs;
    const allUpdates: Array<{
      ref: typeof catRef;
      data: Record<string, unknown>;
    }> = [
      ...linkedDocs.map((pDoc) => ({
        ref: pDoc.ref,
        data: { categoryId: deleteField(), updatedAt: serverTimestamp() },
      })),
      ...childDocs.map((cDoc) => ({
        ref: cDoc.ref,
        data: { parentCategoryId: deleteField(), updatedAt: serverTimestamp() },
      })),
    ];

    if (allUpdates.length === 0) {
      const batch = writeBatch(db);
      batch.delete(catRef);
      await batch.commit();
    } else {
      for (let i = 0; i < allUpdates.length; i += 400) {
        const chunk = allUpdates.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const u of chunk) {
          batch.update(u.ref, u.data);
        }
        if (i + 400 >= allUpdates.length) {
          batch.delete(catRef);
        }
        await batch.commit();
      }
    }

    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'category.delete',
      resourceType: 'category',
      resourceId: params.categoryId,
      details: `Permanently deleted archived category "${cat.name}" (cleared from ${linkedDocs.length} product(s), promoted ${childDocs.length} subcategory(ies))`,
    });

    return {
      clearedProductsCount: linkedDocs.length,
      promotedSubcategoriesCount: childDocs.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface ProductInput {
  categoryId?: string;
  name: string;
  sku: string;
  barcode?: string;
  description?: string;
  brand?: string;
  itemType?: ItemClassification;
  canSell?: boolean;
  trackInventory?: boolean;
  canPurchase?: boolean;
  isBomComponent?: boolean;
  isInternalUse?: boolean;
  allowBranchTransfer?: boolean;
  trackExpiryBatch?: boolean;
  allowDecimalQty?: boolean;
  baseUnit?: string;
  unit?: string;
  packUnit?: string;
  unitsPerPack?: number;
  units?: ProductUnitConfig[];
  branchSellingPrices?: Record<string, number>;
  isBundle?: boolean;
  bundleItems?: BundleComponent[];
  bundleDeductionMode?: BundleDeductionMode;
  bundleDiscountPct?: number;
  imageUrl?: string;
  costPriceMinor: number;
  sellingPriceMinor: number;
  wholesalePriceMinor?: number;
  taxCategory: 'standard' | 'exempt' | 'zero';
  taxCategoryOverride?: boolean;
  minimumStock: number;
  availableBranchIds?: string[];
  initialBranchId?: string;
  initialLocationId?: string;
  initialLocationName?: string;
  initialQuantity?: number;
}

export async function createProduct(
  organizationId: string,
  input: ProductInput,
  options?: { existingProducts?: Array<Pick<Product, 'productId' | 'name'>> }
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const trimmedName = input.name?.trim() || '';
  if (!trimmedName) {
    throw new Error('Product name is required.');
  }
  if (input.availableBranchIds && input.availableBranchIds.length === 0) {
    throw new Error('Select at least one branch where this product is available.');
  }

  const targetNameKey = normalizeProductNameKey(trimmedName);
  if (options?.existingProducts) {
    const duplicateLocal = options.existingProducts.find(
      (p) => typeof p.name === 'string' && normalizeProductNameKey(p.name) === targetNameKey
    );
    if (duplicateLocal) {
      throw new Error(
        `Name already exists: "${duplicateLocal.name.trim()}" is already in the catalog.`
      );
    }
  } else {
    const existingSnap = await getDocs(
      query(collection(db, 'products'), where('organizationId', '==', organizationId))
    );
    const duplicateDoc = existingSnap.docs.find((d) => {
      const data = d.data() as Partial<Product>;
      return typeof data.name === 'string' && normalizeProductNameKey(data.name) === targetNameKey;
    });
    if (duplicateDoc) {
      const existingName = String(duplicateDoc.data().name || trimmedName).trim();
      throw new Error(`Name already exists: "${existingName}" is already in the catalog.`);
    }
  }

  await enforceServerEntitlement({
    organizationId,
    quotaResource: 'products',
    increment: 1,
  });
  const productId = makeId('prd');
  const path = `products/${productId}`;

  const safeImageUrl = sanitizeOptionalImageUrl(input.imageUrl);
  if (input.imageUrl?.trim() && !safeImageUrl) {
    throw new Error('Product image must be a valid http(s):// URL or an uploaded PNG, JPEG, or WebP image (under 64 KB).');
  }

  const itemType: ItemClassification = input.itemType || 'sellable';
  const defaults = getProductCapabilityDefaults(itemType);
  const baseUnit = normalizeUomCode(input.baseUnit || input.unit, 'PCS');
  const trackInventory =
    itemType === 'service'
      ? Boolean(input.trackInventory ?? false)
      : input.trackInventory !== undefined
        ? Boolean(input.trackInventory)
        : defaults.trackInventory;

  const safeCostMinor = Math.max(
    0,
    Math.round(Number.isFinite(input.costPriceMinor) ? input.costPriceMinor : 0)
  );
  const safeSellMinor = Math.max(
    0,
    Math.round(Number.isFinite(input.sellingPriceMinor) ? input.sellingPriceMinor : 0)
  );
  const safeMinStock = Math.max(
    0,
    roundStockQty(Number.isFinite(input.minimumStock) ? input.minimumStock : 0)
  );

  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'products', productId),
      cleanOptional({
        productId,
        organizationId,
        categoryId: input.categoryId,
        name: trimmedName,
        sku: input.sku.trim().toUpperCase(),
        barcode: input.barcode?.trim(),
        description: input.description?.trim(),
        brand: input.brand?.trim(),
        itemType,
        canSell: input.canSell !== undefined ? Boolean(input.canSell) : defaults.canSell,
        trackInventory,
        canPurchase:
          input.canPurchase !== undefined ? Boolean(input.canPurchase) : defaults.canPurchase,
        isBomComponent:
          input.isBomComponent !== undefined ? Boolean(input.isBomComponent) : defaults.isBomComponent,
        isInternalUse:
          input.isInternalUse !== undefined ? Boolean(input.isInternalUse) : defaults.isInternalUse,
        allowBranchTransfer:
          input.allowBranchTransfer !== undefined
            ? Boolean(input.allowBranchTransfer)
            : defaults.allowBranchTransfer,
        trackExpiryBatch:
          input.trackExpiryBatch !== undefined
            ? Boolean(input.trackExpiryBatch)
            : defaults.trackExpiryBatch,
        allowDecimalQty:
          input.allowDecimalQty !== undefined
            ? Boolean(input.allowDecimalQty)
            : defaults.allowDecimalQty,
        baseUnit,
        unit: input.unit?.trim() || baseUnit,
        packUnit: input.packUnit?.trim() || undefined,
        unitsPerPack:
          input.unitsPerPack && input.unitsPerPack >= 1
            ? Math.min(10000, Math.round(input.unitsPerPack))
            : undefined,
        units: input.units && input.units.length > 0 ? input.units.slice(0, 20) : undefined,
        branchSellingPrices:
          input.branchSellingPrices && Object.keys(input.branchSellingPrices).length > 0
            ? input.branchSellingPrices
            : undefined,
        isBundle: input.isBundle ? true : undefined,
        bundleItems:
          input.isBundle && input.bundleItems && input.bundleItems.length > 0
            ? input.bundleItems.slice(0, 30)
            : undefined,
        bundleDeductionMode: input.isBundle ? input.bundleDeductionMode || 'components_on_sale' : undefined,
        bundleDiscountPct:
          input.isBundle &&
          input.bundleDiscountPct !== undefined &&
          Number.isFinite(Number(input.bundleDiscountPct))
            ? Math.max(0, Math.min(100, Number(input.bundleDiscountPct)))
            : undefined,
        imageUrl: safeImageUrl,
        costPriceMinor: safeCostMinor,
        sellingPriceMinor: safeSellMinor,
        wholesalePriceMinor:
          input.wholesalePriceMinor !== undefined && Number.isFinite(input.wholesalePriceMinor)
            ? Math.max(0, Math.round(input.wholesalePriceMinor))
            : undefined,
        taxCategory: input.taxCategory,
        taxCategoryOverride: input.taxCategoryOverride,
        minimumStock: safeMinStock,
        availableBranchIds: input.availableBranchIds,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    const canInitAtBranch =
      trackInventory &&
      Boolean(input.initialBranchId) &&
      (!input.availableBranchIds ||
        input.availableBranchIds.includes(input.initialBranchId as string));

    const safeInitialQty = Math.max(
      0,
      roundStockQty(Number.isFinite(input.initialQuantity) ? Number(input.initialQuantity) : 0)
    );
    if (canInitAtBranch && input.initialBranchId) {
      let effectiveLocId = input.initialLocationId?.trim() || '';
      let effectiveLocName = input.initialLocationName?.trim() || undefined;
      let locExists = false;
      try {
        if (effectiveLocId) {
          const locSnap = await getDoc(doc(db, 'inventoryLocations', effectiveLocId));
          if (locSnap.exists()) {
            locExists = true;
            if (!effectiveLocName) {
              effectiveLocName = String(locSnap.data()?.name || '');
            }
          }
        } else {
          const locQuerySnap = await getDocs(
            query(
              collection(db, 'inventoryLocations'),
              where('organizationId', '==', organizationId),
              where('branchId', '==', input.initialBranchId)
            )
          );
          const activeLocs = locQuerySnap.docs
            .map((d) => d.data() as InventoryLocation)
            .filter((l) => l.status === 'active');
          const defaultLoc =
            activeLocs.find((l) => l.isDefault) || activeLocs[0] || null;
          if (defaultLoc) {
            effectiveLocId = defaultLoc.locationId;
            effectiveLocName = effectiveLocName || defaultLoc.name;
            locExists = true;
          } else {
            effectiveLocId = getDefaultLocationId(input.initialBranchId);
            const fallbackSnap = await getDoc(doc(db, 'inventoryLocations', effectiveLocId));
            if (fallbackSnap.exists()) {
              locExists = true;
              effectiveLocName = effectiveLocName || String(fallbackSnap.data()?.name || '');
            }
          }
        }
      } catch {
        locExists = false;
      }

      const inventoryId = `${input.initialBranchId}_${productId}`;
      const movementId = makeId('mov');
      batch.set(
        doc(db, 'branchInventory', inventoryId),
        cleanOptional({
          inventoryId,
          organizationId,
          branchId: input.initialBranchId,
          productId,
          quantityAvailable: safeInitialQty,
          reorderLevel: safeMinStock,
          costPriceMinor: safeCostMinor,
          sellingPriceMinor: safeSellMinor,
          storageLocation: effectiveLocName,
          updatedAt: serverTimestamp(),
        })
      );
      if (locExists) {
        const locInvId = getLocationInventoryDocId(effectiveLocId, productId);
        batch.set(
          doc(db, 'locationInventory', locInvId),
          cleanOptional({
            locationInventoryId: locInvId,
            organizationId,
            branchId: input.initialBranchId,
            locationId: effectiveLocId,
            productId,
            sku: input.sku.trim().toUpperCase(),
            quantityOnHand: safeInitialQty,
            reservedQuantity: 0,
            availableQuantity: safeInitialQty,
            damagedQuantity: 0,
            inTransitQuantity: 0,
            expiredQuantity: 0,
            reorderLevel: safeMinStock,
            costPriceMinor: safeCostMinor,
            sellingPriceMinor: safeSellMinor,
            updatedAt: serverTimestamp(),
          })
        );
      }
      batch.set(
        doc(db, 'stockMovements', movementId),
        cleanOptional({
          movementId,
          organizationId,
          branchId: input.initialBranchId,
          locationId: locExists ? effectiveLocId : undefined,
          locationName: locExists ? effectiveLocName : undefined,
          destinationLocationId: locExists ? effectiveLocId : undefined,
          productId,
          movementType: 'opening_stock',
          quantity: safeInitialQty,
          previousQuantity: 0,
          newQuantity: safeInitialQty,
          baseUnit,
          unitCostMinor: safeCostMinor,
          referenceType: 'manual_adjustment',
          referenceId: inventoryId,
          reason: 'Initial opening stock upon product creation',
          status: 'posted',
          performedBy: currentUser.uid,
          createdAt: serverTimestamp(),
        })
      );
    }

    await batch.commit();

    if (canInitAtBranch && input.initialBranchId && safeInitialQty <= safeMinStock) {
      void createNotification({
        organizationId,
        branchId: input.initialBranchId,
        type: 'low_stock',
        title: `Low Stock Alert: ${trimmedName}`,
        message: `Stock is at ${safeInitialQty} units (reorder threshold: ${safeMinStock}).`,
      });
    }

    void recordAuditLog({
      organizationId,
      branchId: input.initialBranchId,
      action: 'product.create',
      resourceType: 'product',
      resourceId: productId,
      details: `Created ${itemType} ${trimmedName} (SKU: ${input.sku})`,
    });

    return productId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function syncProductPricesToBranchInventory(params: {
  organizationId: string;
  productId: string;
  costPriceMinor?: number;
  sellingPriceMinor?: number;
  reorderLevel?: number;
}): Promise<void> {
  const hasPriceOrReorderUpdate =
    params.costPriceMinor !== undefined ||
    params.sellingPriceMinor !== undefined ||
    params.reorderLevel !== undefined;
  if (!hasPriceOrReorderUpdate) return;

  const invSnap = await getDocs(
    query(
      collection(db, 'branchInventory'),
      where('organizationId', '==', params.organizationId),
      where('productId', '==', params.productId)
    )
  );
  if (invSnap.empty) return;

  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (params.costPriceMinor !== undefined && Number.isFinite(params.costPriceMinor)) {
    patch.costPriceMinor = Math.max(0, Math.round(params.costPriceMinor));
  }
  if (params.sellingPriceMinor !== undefined && Number.isFinite(params.sellingPriceMinor)) {
    patch.sellingPriceMinor = Math.max(0, Math.round(params.sellingPriceMinor));
  }
  if (params.reorderLevel !== undefined && Number.isFinite(params.reorderLevel)) {
    patch.reorderLevel = Math.max(0, roundStockQty(params.reorderLevel));
  }
  if (Object.keys(patch).length <= 1) return;

  for (let i = 0; i < invSnap.docs.length; i += 400) {
    const batch = writeBatch(db);
    for (const invDoc of invSnap.docs.slice(i, i + 400)) {
      batch.update(invDoc.ref, patch);
    }
    await batch.commit();
  }
}

export async function updateProduct(
  productId: string,
  organizationId: string,
  updates: Partial<
    Pick<
      Product,
      | 'categoryId'
      | 'name'
      | 'sku'
      | 'barcode'
      | 'description'
      | 'brand'
      | 'itemType'
      | 'canSell'
      | 'trackInventory'
      | 'canPurchase'
      | 'isBomComponent'
      | 'isInternalUse'
      | 'allowBranchTransfer'
      | 'trackExpiryBatch'
      | 'allowDecimalQty'
      | 'baseUnit'
      | 'unit'
      | 'packUnit'
      | 'unitsPerPack'
      | 'units'
      | 'branchSellingPrices'
      | 'isBundle'
      | 'bundleItems'
      | 'bundleDeductionMode'
      | 'bundleDiscountPct'
      | 'imageUrl'
      | 'costPriceMinor'
      | 'sellingPriceMinor'
      | 'wholesalePriceMinor'
      | 'taxCategory'
      | 'taxCategoryOverride'
      | 'minimumStock'
      | 'availableBranchIds'
      | 'status'
    >
  >,
  priceChanged = false,
  options?: { existingProducts?: Array<Pick<Product, 'productId' | 'name'>> }
): Promise<void> {
  const path = `products/${productId}`;
  const sanitizedUpdates: Record<string, unknown> = { ...updates };
  if ('name' in updates && updates.name !== undefined) {
    const trimmedName = updates.name.trim();
    if (!trimmedName) {
      throw new Error('Product name is required.');
    }
    const targetNameKey = normalizeProductNameKey(trimmedName);
    if (options?.existingProducts) {
      const duplicateLocal = options.existingProducts.find(
        (p) =>
          p.productId !== productId &&
          typeof p.name === 'string' &&
          normalizeProductNameKey(p.name) === targetNameKey
      );
      if (duplicateLocal) {
        throw new Error(
          `Name already exists: "${duplicateLocal.name.trim()}" is already in the catalog.`
        );
      }
    } else {
      const existingSnap = await getDocs(
        query(collection(db, 'products'), where('organizationId', '==', organizationId))
      );
      const duplicateDoc = existingSnap.docs.find((d) => {
        if (d.id === productId) return false;
        const data = d.data() as Partial<Product>;
        return typeof data.name === 'string' && normalizeProductNameKey(data.name) === targetNameKey;
      });
      if (duplicateDoc) {
        const existingName = String(duplicateDoc.data().name || trimmedName).trim();
        throw new Error(`Name already exists: "${existingName}" is already in the catalog.`);
      }
    }
    sanitizedUpdates.name = trimmedName;
  }
  if ('categoryId' in updates) {
    sanitizedUpdates.categoryId = updates.categoryId?.trim() || deleteField();
  }
  if ('barcode' in updates) {
    sanitizedUpdates.barcode = updates.barcode?.trim() || deleteField();
  }
  if ('brand' in updates) {
    sanitizedUpdates.brand = updates.brand?.trim() || deleteField();
  }
  if ('description' in updates) {
    sanitizedUpdates.description = updates.description?.trim() || deleteField();
  }
  if ('costPriceMinor' in updates && updates.costPriceMinor !== undefined) {
    sanitizedUpdates.costPriceMinor = Math.max(
      0,
      Math.round(Number.isFinite(updates.costPriceMinor) ? updates.costPriceMinor : 0)
    );
  }
  if ('sellingPriceMinor' in updates && updates.sellingPriceMinor !== undefined) {
    sanitizedUpdates.sellingPriceMinor = Math.max(
      0,
      Math.round(Number.isFinite(updates.sellingPriceMinor) ? updates.sellingPriceMinor : 0)
    );
  }
  if ('minimumStock' in updates && updates.minimumStock !== undefined) {
    sanitizedUpdates.minimumStock = Math.max(
      0,
      roundStockQty(Number.isFinite(updates.minimumStock) ? updates.minimumStock : 0)
    );
  }
  if ('wholesalePriceMinor' in updates) {
    sanitizedUpdates.wholesalePriceMinor =
      updates.wholesalePriceMinor !== undefined && Number.isFinite(updates.wholesalePriceMinor)
        ? Math.max(0, Math.round(updates.wholesalePriceMinor))
        : deleteField();
  }
  if ('imageUrl' in updates) {
    const trimmed = updates.imageUrl?.trim() || '';
    const safeUrl = sanitizeOptionalImageUrl(trimmed);
    if (trimmed && !safeUrl) {
      throw new Error('Product image must be a valid http(s):// URL or an uploaded PNG, JPEG, or WebP image (under 64 KB).');
    }
    sanitizedUpdates.imageUrl = safeUrl || deleteField();
  }
  if ('packUnit' in updates) {
    const cleanPack = updates.packUnit?.trim();
    sanitizedUpdates.packUnit = cleanPack || deleteField();
  }
  if ('unitsPerPack' in updates) {
    sanitizedUpdates.unitsPerPack =
      updates.unitsPerPack && Number.isFinite(updates.unitsPerPack) && updates.unitsPerPack >= 1
        ? Math.min(10000, Math.round(updates.unitsPerPack))
        : deleteField();
  }
  if ('baseUnit' in updates && updates.baseUnit) {
    sanitizedUpdates.baseUnit = normalizeUomCode(updates.baseUnit);
  }
  if ('units' in updates) {
    sanitizedUpdates.units =
      updates.units && updates.units.length > 0 ? updates.units.slice(0, 20) : deleteField();
  }
  if ('branchSellingPrices' in updates) {
    sanitizedUpdates.branchSellingPrices =
      updates.branchSellingPrices && Object.keys(updates.branchSellingPrices).length > 0
        ? updates.branchSellingPrices
        : deleteField();
  }
  if ('isBundle' in updates && !updates.isBundle) {
    sanitizedUpdates.isBundle = deleteField();
    sanitizedUpdates.bundleItems = deleteField();
    sanitizedUpdates.bundleDeductionMode = deleteField();
    sanitizedUpdates.bundleDiscountPct = deleteField();
  } else {
    if ('bundleItems' in updates) {
      sanitizedUpdates.bundleItems =
        updates.bundleItems && updates.bundleItems.length > 0
          ? updates.bundleItems.slice(0, 30)
          : deleteField();
    }
    if ('bundleDiscountPct' in updates) {
      sanitizedUpdates.bundleDiscountPct =
        updates.bundleDiscountPct !== undefined && Number.isFinite(Number(updates.bundleDiscountPct))
          ? Math.max(0, Math.min(100, Number(updates.bundleDiscountPct)))
          : deleteField();
    }
  }

  try {
    await updateDoc(doc(db, 'products', productId), {
      ...cleanOptional(sanitizedUpdates),
      updatedAt: serverTimestamp(),
    });
    if (priceChanged || updates.minimumStock !== undefined) {
      await syncProductPricesToBranchInventory({
        organizationId,
        productId,
        costPriceMinor: updates.costPriceMinor,
        sellingPriceMinor: updates.sellingPriceMinor,
        reorderLevel: updates.minimumStock,
      });
    }
    if ('status' in updates && updates.status !== undefined) {
      const locInvSnap = await getDocs(
        query(
          collection(db, 'locationInventory'),
          where('organizationId', '==', organizationId),
          where('productId', '==', productId)
        )
      );
      const docsToSync = locInvSnap.docs.filter((d) => {
        const current = d.data().status === 'archived' ? 'archived' : 'active';
        return current !== updates.status;
      });
      for (let i = 0; i < docsToSync.length; i += 400) {
        const chunk = docsToSync.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const locDoc of chunk) {
          batch.update(locDoc.ref, {
            status: updates.status,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    }
    void recordAuditLog({
      organizationId,
      action: priceChanged ? 'product.price_change' : 'product.update',
      resourceType: 'product',
      resourceId: productId,
      details: `Updated product ${productId}: ${Object.keys(sanitizedUpdates).join(', ')}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface DuplicateProductResult {
  productId: string;
  copiedLocationIds: string[];
  copiedLocationNames: string[];
}

export async function duplicateProduct(
  source: Product,
  organizationId: string
): Promise<DuplicateProductResult> {
  const [existingSnap, sourceLocInvSnap, sourceBranchInvSnap, orgLocationsSnap] = await Promise.all([
    getDocs(query(collection(db, 'products'), where('organizationId', '==', organizationId))),
    getDocs(
      query(
        collection(db, 'locationInventory'),
        where('organizationId', '==', organizationId),
        where('productId', '==', source.productId)
      )
    ),
    getDocs(
      query(
        collection(db, 'branchInventory'),
        where('organizationId', '==', organizationId),
        where('productId', '==', source.productId)
      )
    ),
    getDocs(
      query(collection(db, 'inventoryLocations'), where('organizationId', '==', organizationId))
    ),
  ]);

  const existingNameKeys = new Set(
    existingSnap.docs
      .map((d) => (typeof d.data().name === 'string' ? normalizeProductNameKey(d.data().name) : ''))
      .filter(Boolean)
  );
  const baseTitle = source.name.trim().slice(0, 165);
  let candidateName = `${baseTitle} (Copy)`;
  let counter = 2;
  while (existingNameKeys.has(normalizeProductNameKey(candidateName))) {
    candidateName = `${baseTitle.slice(0, 160)} (Copy ${counter})`;
    counter += 1;
  }
  const randomSuffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const newSku = `${source.sku.trim().toUpperCase()}-COPY-${randomSuffix}`;

  const locationsById = new Map<string, InventoryLocation>();
  const locationsByBranch = new Map<string, InventoryLocation[]>();
  for (const locDoc of orgLocationsSnap.docs) {
    const loc = locDoc.data() as InventoryLocation;
    if (!loc.locationId) continue;
    locationsById.set(loc.locationId, loc);
    const branchList = locationsByBranch.get(loc.branchId);
    if (branchList) {
      branchList.push(loc);
    } else {
      locationsByBranch.set(loc.branchId, [loc]);
    }
  }

  const allowedBranchSet =
    source.availableBranchIds && source.availableBranchIds.length > 0
      ? new Set(source.availableBranchIds)
      : null;

  const sourceBranchInvByBranch = new Map<string, BranchInventory>();
  for (const biDoc of sourceBranchInvSnap.docs) {
    const bi = biDoc.data() as BranchInventory;
    if (!bi.branchId) continue;
    if (allowedBranchSet && !allowedBranchSet.has(bi.branchId)) continue;
    sourceBranchInvByBranch.set(bi.branchId, bi);
  }

  const safeNonNegInt = (value: unknown, fallback: number): number => {
    const num = Number(value);
    const fb = Number.isFinite(fallback) ? fallback : 0;
    return Math.max(0, Math.round(Number.isFinite(num) ? num : fb));
  };
  const safeNonNegStock = (value: unknown, fallback: number): number => {
    const num = Number(value);
    const fb = Number.isFinite(fallback) ? fallback : 0;
    return Math.max(0, roundStockQty(Number.isFinite(num) ? num : fb));
  };

  interface CopiedLocationEntry {
    locationId: string;
    locationName: string;
    branchId: string;
    isDefault: boolean;
    reorderLevel: number;
    costPriceMinor: number;
    sellingPriceMinor: number;
    binLabel?: string;
  }

  const copiedLocMap = new Map<string, CopiedLocationEntry>();
  for (const liDoc of sourceLocInvSnap.docs) {
    const li = liDoc.data() as LocationInventory;
    if (li.status === 'archived') continue;
    if (!li.locationId || !li.branchId) continue;
    if (allowedBranchSet && !allowedBranchSet.has(li.branchId)) continue;
    const loc = locationsById.get(li.locationId);
    if (!loc) continue;
    copiedLocMap.set(li.locationId, {
      locationId: loc.locationId,
      locationName: loc.name || loc.locationId,
      branchId: loc.branchId,
      isDefault: Boolean(loc.isDefault),
      reorderLevel: safeNonNegStock(li.reorderLevel, source.minimumStock),
      costPriceMinor: safeNonNegInt(li.costPriceMinor, source.costPriceMinor),
      sellingPriceMinor: safeNonNegInt(li.sellingPriceMinor, source.sellingPriceMinor),
      binLabel: li.binLabel?.trim() || undefined,
    });
  }

  // Fallback for legacy products that only have branchInventory without locationInventory rows.
  if (copiedLocMap.size === 0 && sourceBranchInvByBranch.size > 0) {
    for (const [branchId, bi] of sourceBranchInvByBranch.entries()) {
      const branchLocs = (locationsByBranch.get(branchId) || []).filter(
        (l) => l.status === 'active'
      );
      const defaultLoc =
        branchLocs.find((l) => l.isDefault) ||
        branchLocs[0] ||
        locationsById.get(getDefaultLocationId(branchId));
      if (!defaultLoc) continue;
      copiedLocMap.set(defaultLoc.locationId, {
        locationId: defaultLoc.locationId,
        locationName: defaultLoc.name || defaultLoc.locationId,
        branchId: defaultLoc.branchId,
        isDefault: Boolean(defaultLoc.isDefault),
        reorderLevel: safeNonNegStock(bi.reorderLevel, source.minimumStock),
        costPriceMinor: safeNonNegInt(bi.costPriceMinor, source.costPriceMinor),
        sellingPriceMinor: safeNonNegInt(bi.sellingPriceMinor, source.sellingPriceMinor),
      });
    }
  }

  const copiedLocations = Array.from(copiedLocMap.values()).sort((a, b) => {
    if (a.branchId !== b.branchId) return a.branchId.localeCompare(b.branchId);
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.locationName.localeCompare(b.locationName);
  });

  // Intentionally omit initialBranchId so createProduct does not write an opening_stock movement
  // or attach the copy to an unintended default location.
  const newProductId = await createProduct(organizationId, {
    categoryId: source.categoryId,
    name: candidateName,
    sku: newSku,
    description: source.description,
    brand: source.brand,
    itemType: source.itemType,
    canSell: source.canSell,
    trackInventory: source.trackInventory,
    canPurchase: source.canPurchase,
    isBomComponent: source.isBomComponent,
    isInternalUse: source.isInternalUse,
    allowBranchTransfer: source.allowBranchTransfer,
    trackExpiryBatch: source.trackExpiryBatch,
    allowDecimalQty: source.allowDecimalQty,
    baseUnit: source.baseUnit || source.unit,
    unit: source.unit,
    packUnit: source.packUnit,
    unitsPerPack: source.unitsPerPack,
    units: source.units?.map((u) => ({ ...u, barcode: undefined })),
    branchSellingPrices: source.branchSellingPrices,
    isBundle: source.isBundle,
    bundleItems: source.bundleItems,
    bundleDeductionMode: source.bundleDeductionMode,
    bundleDiscountPct: source.bundleDiscountPct,
    imageUrl: source.imageUrl,
    costPriceMinor: source.costPriceMinor,
    sellingPriceMinor: source.sellingPriceMinor,
    wholesalePriceMinor: source.wholesalePriceMinor,
    taxCategory: source.taxCategory,
    taxCategoryOverride: source.taxCategoryOverride,
    minimumStock: source.minimumStock,
    availableBranchIds: source.availableBranchIds,
  });

  if (copiedLocations.length > 0 || sourceBranchInvByBranch.size > 0) {
    const primaryLocationByBranch = new Map<string, CopiedLocationEntry>();
    for (const loc of copiedLocations) {
      if (!primaryLocationByBranch.has(loc.branchId)) {
        primaryLocationByBranch.set(loc.branchId, loc);
      }
    }

    const branchIdsToWrite = new Set<string>([
      ...primaryLocationByBranch.keys(),
      ...sourceBranchInvByBranch.keys(),
    ]);

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    for (const branchId of branchIdsToWrite) {
      const sourceBi = sourceBranchInvByBranch.get(branchId);
      const primaryLoc = primaryLocationByBranch.get(branchId);
      const inventoryId = `${branchId}_${newProductId}`;
      const rawStorage = primaryLoc?.locationName || sourceBi?.storageLocation?.trim();
      const storageLocation = rawStorage ? rawStorage.slice(0, 80) : undefined;
      ops.push((batch) => {
        batch.set(
          doc(db, 'branchInventory', inventoryId),
          cleanOptional({
            inventoryId,
            organizationId,
            branchId,
            productId: newProductId,
            quantityAvailable: 0,
            reorderLevel: safeNonNegStock(
              sourceBi?.reorderLevel ?? primaryLoc?.reorderLevel,
              source.minimumStock
            ),
            costPriceMinor: safeNonNegInt(
              sourceBi?.costPriceMinor ?? primaryLoc?.costPriceMinor,
              source.costPriceMinor
            ),
            sellingPriceMinor: safeNonNegInt(
              sourceBi?.sellingPriceMinor ?? primaryLoc?.sellingPriceMinor,
              source.sellingPriceMinor
            ),
            storageLocation,
            updatedAt: serverTimestamp(),
          })
        );
      });
    }

    for (const loc of copiedLocations) {
      const locInvId = getLocationInventoryDocId(loc.locationId, newProductId);
      ops.push((batch) => {
        batch.set(
          doc(db, 'locationInventory', locInvId),
          cleanOptional({
            locationInventoryId: locInvId,
            organizationId,
            branchId: loc.branchId,
            locationId: loc.locationId,
            productId: newProductId,
            sku: newSku,
            quantityOnHand: 0,
            reservedQuantity: 0,
            availableQuantity: 0,
            damagedQuantity: 0,
            inTransitQuantity: 0,
            expiredQuantity: 0,
            reorderLevel: loc.reorderLevel,
            costPriceMinor: loc.costPriceMinor,
            sellingPriceMinor: loc.sellingPriceMinor,
            binLabel: loc.binLabel,
            status: 'active',
            updatedAt: serverTimestamp(),
          })
        );
      });
    }

    try {
      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        for (const apply of ops.slice(i, i + 400)) {
          apply(batch);
        }
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `locationInventory/${newProductId}`);
    }
  }

  return {
    productId: newProductId,
    copiedLocationIds: copiedLocations.map((l) => l.locationId),
    copiedLocationNames: copiedLocations.map((l) => l.locationName),
  };
}

export async function safeArchiveProduct(params: {
  productId: string;
  organizationId: string;
  hasMovementHistory?: boolean;
}): Promise<void> {
  await updateProduct(params.productId, params.organizationId, { status: 'archived' });
}

export async function deleteArchivedProduct(params: {
  productId: string;
  organizationId: string;
}): Promise<{ removedInventoryDocs: number; removedLocationInventoryDocs: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `products/${params.productId}`;

  const prodRef = doc(db, 'products', params.productId);
  const prodSnap = await getDoc(prodRef);
  if (!prodSnap.exists()) {
    throw new Error('Product record not found.');
  }
  const prod = prodSnap.data() as Product;
  if (prod.organizationId !== params.organizationId) {
    throw new Error('Product does not belong to the active organization.');
  }
  if (prod.status !== 'archived') {
    throw new Error('Archive this product before permanently deleting it.');
  }

  const [bomsSnap, orgProductsSnap, invSnap, locInvSnap] = await Promise.all([
    getDocs(
      query(collection(db, 'manufacturingBoms'), where('organizationId', '==', params.organizationId))
    ),
    getDocs(
      query(collection(db, 'products'), where('organizationId', '==', params.organizationId))
    ),
    getDocs(
      query(
        collection(db, 'branchInventory'),
        where('organizationId', '==', params.organizationId),
        where('productId', '==', params.productId)
      )
    ),
    getDocs(
      query(
        collection(db, 'locationInventory'),
        where('organizationId', '==', params.organizationId),
        where('productId', '==', params.productId)
      )
    ),
  ]);

  const blockingBom = bomsSnap.docs
    .map((d) => d.data() as ManufacturingBom)
    .find(
      (b) =>
        b.outputProductId === params.productId ||
        b.components?.some((c) => c.productId === params.productId)
    );
  if (blockingBom) {
    throw new Error(
      `Cannot delete "${prod.name}" because it is referenced in BOM recipe "${blockingBom.outputProductName}". Remove or delete that BOM recipe first.`
    );
  }

  const blockingBundle = orgProductsSnap.docs
    .map((d) => d.data() as Product)
    .find(
      (other) =>
        other.productId !== params.productId &&
        Boolean(other.isBundle) &&
        other.bundleItems?.some((bi) => bi.productId === params.productId)
    );
  if (blockingBundle) {
    throw new Error(
      `Cannot delete "${prod.name}" because it is included in bundle "${blockingBundle.name}". Remove it from that bundle first.`
    );
  }

  try {
    const invDocs = invSnap.docs;
    const locInvDocs = locInvSnap.docs;
    const refsToDelete = [...locInvDocs.map((d) => d.ref), ...invDocs.map((d) => d.ref), prodRef];

    // Delete location/branch inventory records and product in safe chunks (product last)
    for (let i = 0; i < refsToDelete.length; i += 400) {
      const chunk = refsToDelete.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    void recordAuditLog({
      organizationId: params.organizationId,
      action: 'product.delete',
      resourceType: 'product',
      resourceId: params.productId,
      details: `Permanently deleted archived item "${prod.name}" (SKU: ${prod.sku}), ${invDocs.length} branch inventory record(s), and ${locInvDocs.length} location inventory record(s)`,
    });

    return {
      removedInventoryDocs: invDocs.length,
      removedLocationInventoryDocs: locInvDocs.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adjustBranchInventory(params: {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  productId: string;
  productName: string;
  movementType: StockMovementType;
  quantityDelta: number;
  setExactQuantity?: number;
  enteredQuantity?: number;
  enteredUnit?: string;
  conversionFactor?: number;
  reorderLevel?: number;
  costPriceMinor?: number;
  sellingPriceMinor?: number;
  storageLocation?: string;
  reason?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');

  const inventoryId = `${params.branchId}_${params.productId}`;
  const effectiveLocId = params.locationId?.trim() || getDefaultLocationId(params.branchId);
  const locInvId = getLocationInventoryDocId(effectiveLocId, params.productId);
  const movementId = makeId('mov');
  const path = `branchInventory/${inventoryId}`;

  try {
    let finalNewQty = 0;
    let finalReorder = params.reorderLevel ?? 5;
    let prevQty = 0;
    let isTrackedProduct = true;

    await runTransaction(db, async (tx) => {
      const orgRef = doc(db, 'organizations', params.organizationId);
      const invRef = doc(db, 'branchInventory', inventoryId);
      const locRef = doc(db, 'inventoryLocations', effectiveLocId);
      const locInvRef = doc(db, 'locationInventory', locInvId);
      const prodRef = doc(db, 'products', params.productId);
      const movRef = doc(db, 'stockMovements', movementId);

      const [orgSnap, invSnap, locSnap, locInvSnap, prodSnap] = await Promise.all([
        tx.get(orgRef),
        tx.get(invRef),
        tx.get(locRef),
        tx.get(locInvRef),
        tx.get(prodRef),
      ]);

      if (!orgSnap.exists()) throw new Error('Organization not found.');
      const allowNegative = Boolean(orgSnap.data().allowNegativeInventory);
      const locAllowNegative = Boolean(locSnap.exists() && locSnap.data()?.allowNegativeStock);
      const resolvedLocName =
        params.locationName?.trim() ||
        (locSnap.exists() ? String(locSnap.data()?.name || effectiveLocId) : undefined);
      const prodData = prodSnap.exists() ? (prodSnap.data() as Product) : null;
      isTrackedProduct = prodData ? normalizeProduct(prodData).trackInventory : true;

      prevQty = invSnap.exists() ? roundStockQty(Number(invSnap.data().quantityAvailable || 0)) : 0;
      const locExists = locSnap.exists();
      const prevLocQty = locInvSnap.exists()
        ? roundStockQty(Number(locInvSnap.data().quantityOnHand || 0))
        : 0;

      const newLocQty =
        params.setExactQuantity !== undefined
          ? roundStockQty(params.setExactQuantity)
          : roundStockQty(prevLocQty + roundStockQty(params.quantityDelta));

      if (locExists && !allowNegative && !locAllowNegative && newLocQty < 0) {
        throw new Error(
          `Negative stock prevented at ${resolvedLocName || effectiveLocId} for "${params.productName}". Available: ${prevLocQty}, attempted new balance: ${newLocQty}.`
        );
      }

      const locDelta = roundStockQty(newLocQty - prevLocQty);
      const newQty =
        locExists && params.locationId
          ? roundStockQty(prevQty + locDelta)
          : params.setExactQuantity !== undefined
            ? roundStockQty(params.setExactQuantity)
            : roundStockQty(prevQty + roundStockQty(params.quantityDelta));

      if (!allowNegative && newQty < 0) {
        throw new Error(
          `Negative stock prevented for "${params.productName}". Available: ${prevQty}, attempted new balance: ${newQty}.`
        );
      }

      finalNewQty = newQty;
      finalReorder =
        params.reorderLevel ??
        (invSnap.exists() ? Number(invSnap.data().reorderLevel) : prodData?.minimumStock ?? 5);

      const costPriceMinor =
        params.costPriceMinor ??
        (invSnap.exists() ? Number(invSnap.data().costPriceMinor) : prodData?.costPriceMinor ?? 0);
      const sellingPriceMinor =
        params.sellingPriceMinor ??
        (invSnap.exists()
          ? Number(invSnap.data().sellingPriceMinor)
          : prodData?.sellingPriceMinor ?? 0);

      const normalizedStorageLocation =
        params.storageLocation !== undefined
          ? params.storageLocation.trim().slice(0, 80)
          : undefined;

      if (invSnap.exists()) {
        const updatePayload: Record<string, unknown> = {
          quantityAvailable: newQty,
          reorderLevel: finalReorder,
          costPriceMinor,
          sellingPriceMinor,
          updatedAt: serverTimestamp(),
        };
        if (normalizedStorageLocation !== undefined) {
          updatePayload.storageLocation =
            normalizedStorageLocation === '' ? deleteField() : normalizedStorageLocation;
        }
        tx.update(invRef, updatePayload);
      } else {
        tx.set(
          invRef,
          cleanOptional({
            inventoryId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            productId: params.productId,
            quantityAvailable: newQty,
            reorderLevel: finalReorder,
            costPriceMinor,
            sellingPriceMinor,
            storageLocation: normalizedStorageLocation || undefined,
            updatedAt: serverTimestamp(),
          })
        );
      }

      if (locExists) {
        const locReserved = locInvSnap.exists() ? Number(locInvSnap.data().reservedQuantity || 0) : 0;
        const locAvailable = roundStockQty(newLocQty - locReserved);
        if (locInvSnap.exists()) {
          const locUpdatePayload: Record<string, unknown> = {
            quantityOnHand: newLocQty,
            availableQuantity: locAvailable,
            reorderLevel: params.reorderLevel ?? Number(locInvSnap.data().reorderLevel ?? finalReorder),
            costPriceMinor,
            sellingPriceMinor,
            updatedAt: serverTimestamp(),
          };
          if (normalizedStorageLocation !== undefined) {
            locUpdatePayload.binLabel =
              normalizedStorageLocation === '' ? deleteField() : normalizedStorageLocation;
          }
          tx.update(locInvRef, locUpdatePayload);
        } else {
          tx.set(
            locInvRef,
            cleanOptional({
              locationInventoryId: locInvId,
              organizationId: params.organizationId,
              branchId: params.branchId,
              locationId: effectiveLocId,
              productId: params.productId,
              sku: prodData?.sku,
              quantityOnHand: newLocQty,
              reservedQuantity: 0,
              availableQuantity: locAvailable,
              damagedQuantity: 0,
              inTransitQuantity: 0,
              expiredQuantity: 0,
              reorderLevel: finalReorder,
              costPriceMinor,
              sellingPriceMinor,
              binLabel: normalizedStorageLocation || undefined,
              updatedAt: serverTimestamp(),
            })
          );
        }
      }

      const deltaQty = locExists ? locDelta : roundStockQty(newQty - prevQty);
      tx.set(
        movRef,
        cleanOptional({
          movementId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          locationId: locExists ? effectiveLocId : undefined,
          locationName: locExists ? resolvedLocName : undefined,
          productId: params.productId,
          movementType: params.movementType,
          quantity: deltaQty,
          previousQuantity: locExists ? prevLocQty : prevQty,
          newQuantity: locExists ? newLocQty : newQty,
          enteredQuantity:
            params.enteredQuantity !== undefined
              ? roundStockQty(params.enteredQuantity)
              : undefined,
          enteredUnit: params.enteredUnit?.slice(0, 24),
          baseUnit: prodData?.baseUnit || prodData?.unit || 'PCS',
          conversionFactor:
            params.conversionFactor !== undefined
              ? roundStockQty(params.conversionFactor)
              : undefined,
          unitCostMinor: Math.max(0, Math.round(costPriceMinor)),
          referenceType: 'manual_adjustment',
          referenceId: locExists ? locInvId : inventoryId,
          reason: params.reason?.trim() || 'Inventory adjustment',
          status: 'posted',
          performedBy: currentUser.uid,
          createdAt: serverTimestamp(),
        })
      );
    });

    if (isTrackedProduct && finalNewQty <= finalReorder) {
      void createNotification({
        organizationId: params.organizationId,
        branchId: params.branchId,
        type: 'low_stock',
        title: `Low Stock Alert: ${params.productName}`,
        message: `Stock is at ${finalNewQty} units (reorder threshold: ${finalReorder}).`,
      });
    }

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: `inventory.${params.movementType}`,
      resourceType: 'branchInventory',
      resourceId: inventoryId,
      details: `${params.productName}: ${prevQty} -> ${finalNewQty} (${params.reason || params.movementType})`,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Negative stock prevented') || error.message.includes('Insufficient stock'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface BulkStockAdjustmentItemInput {
  productId: string;
  productName: string;
  sku?: string;
  locationId?: string;
  movementType: StockMovementType;
  quantityDelta: number;
  setExactQuantity?: number;
  reorderLevel?: number;
  costPriceMinor?: number;
  sellingPriceMinor?: number;
  storageLocation?: string;
}

export interface BulkStockAdjustmentResult {
  updatedCount: number;
  lowStockCount: number;
  failedItems: Array<{ productId: string; productName: string; error: string }>;
}

export async function bulkAdjustBranchInventory(params: {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  items: BulkStockAdjustmentItemInput[];
  reason: string;
}): Promise<BulkStockAdjustmentResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  if (params.items.length === 0) throw new Error('Select at least one item to adjust.');

  const trimmedReason = params.reason.trim() || 'Bulk inventory adjustment';
  const result: BulkStockAdjustmentResult = {
    updatedCount: 0,
    lowStockCount: 0,
    failedItems: [],
  };
  const lowStockAlerts: Array<{ productName: string; newQty: number; reorder: number }> = [];
  const auditSummaries: string[] = [];

  const CHUNK_SIZE = 15;
  for (let start = 0; start < params.items.length; start += CHUNK_SIZE) {
    const chunk = params.items.slice(start, start + CHUNK_SIZE);
    const chunkRefId = `${params.branchId}_${chunk[0].productId}`;

    try {
      const chunkLowAlerts: Array<{ productName: string; newQty: number; reorder: number }> = [];
      const chunkSummaries: string[] = [];

      await runTransaction(db, async (tx) => {
        const orgRef = doc(db, 'organizations', params.organizationId);
        const invRefs = chunk.map((item) =>
          doc(db, 'branchInventory', `${params.branchId}_${item.productId}`)
        );
        const prodRefs = chunk.map((item) => doc(db, 'products', item.productId));
        const itemLocIds = chunk.map(
          (item) => item.locationId?.trim() || params.locationId?.trim() || getDefaultLocationId(params.branchId)
        );
        const uniqueLocIds = Array.from(new Set(itemLocIds));
        const locRefs = uniqueLocIds.map((lid) => doc(db, 'inventoryLocations', lid));
        const locInvRefs = chunk.map((item, idx) =>
          doc(db, 'locationInventory', getLocationInventoryDocId(itemLocIds[idx], item.productId))
        );

        const [orgSnap, ...otherSnaps] = await Promise.all([
          tx.get(orgRef),
          ...invRefs.map((r) => tx.get(r)),
          ...prodRefs.map((r) => tx.get(r)),
          ...locRefs.map((r) => tx.get(r)),
          ...locInvRefs.map((r) => tx.get(r)),
        ]);

        if (!orgSnap.exists()) throw new Error('Organization not found.');
        const allowNegative = Boolean(orgSnap.data().allowNegativeInventory);
        const invSnaps = otherSnaps.slice(0, chunk.length);
        const prodSnaps = otherSnaps.slice(chunk.length, chunk.length * 2);
        const locSnaps = otherSnaps.slice(chunk.length * 2, chunk.length * 2 + uniqueLocIds.length);
        const locInvSnaps = otherSnaps.slice(chunk.length * 2 + uniqueLocIds.length);
        const locSnapMap = new Map(uniqueLocIds.map((lid, idx) => [lid, locSnaps[idx]]));

        const prepared = chunk.map((item, idx) => {
          const invSnap = invSnaps[idx];
          const prodSnap = prodSnaps[idx];
          const effLocId = itemLocIds[idx];
          const locSnap = locSnapMap.get(effLocId);
          const locInvSnap = locInvSnaps[idx];
          const locExists = Boolean(locSnap?.exists());
          const locAllowNegative = Boolean(locSnap?.exists() && locSnap.data()?.allowNegativeStock);
          const resolvedLocName =
            params.locationName?.trim() ||
            (locSnap?.exists() ? String(locSnap.data()?.name || effLocId) : undefined);

          const prodData = prodSnap.exists() ? (prodSnap.data() as Product) : null;
          const prevQty = invSnap.exists()
            ? roundStockQty(Number(invSnap.data().quantityAvailable || 0))
            : 0;
          const prevLocQty = locInvSnap.exists()
            ? roundStockQty(Number(locInvSnap.data().quantityOnHand || 0))
            : 0;
          const newLocQty =
            item.setExactQuantity !== undefined
              ? roundStockQty(item.setExactQuantity)
              : roundStockQty(prevLocQty + roundStockQty(item.quantityDelta));

          if (locExists && !allowNegative && !locAllowNegative && newLocQty < 0) {
            throw new Error(
              `Negative stock prevented at ${resolvedLocName || effLocId} for "${item.productName}" (current: ${prevLocQty}, attempted: ${newLocQty}).`
            );
          }

          const locDelta = roundStockQty(newLocQty - prevLocQty);
          const newQty =
            locExists && (item.locationId || params.locationId)
              ? roundStockQty(prevQty + locDelta)
              : item.setExactQuantity !== undefined
                ? roundStockQty(item.setExactQuantity)
                : roundStockQty(prevQty + roundStockQty(item.quantityDelta));

          if (!allowNegative && newQty < 0) {
            throw new Error(
              `Negative stock prevented for "${item.productName}" (current: ${prevQty}, attempted: ${newQty}).`
            );
          }

          const finalReorder =
            item.reorderLevel ??
            (invSnap.exists()
              ? Number(invSnap.data().reorderLevel)
              : prodData?.minimumStock ?? 5);
          const costPriceMinor =
            item.costPriceMinor ??
            (invSnap.exists()
              ? Number(invSnap.data().costPriceMinor)
              : prodData?.costPriceMinor ?? 0);
          const sellingPriceMinor =
            item.sellingPriceMinor ??
            (invSnap.exists()
              ? Number(invSnap.data().sellingPriceMinor)
              : prodData?.sellingPriceMinor ?? 0);

          return {
            item,
            invRef: invRefs[idx],
            invExists: invSnap.exists(),
            prevQty,
            newQty,
            effLocId,
            resolvedLocName,
            locExists,
            locInvRef: locInvRefs[idx],
            locInvExists: locInvSnap.exists(),
            locReserved: locInvSnap.exists() ? Number(locInvSnap.data().reservedQuantity || 0) : 0,
            prevLocQty,
            newLocQty,
            locDelta,
            isTracked: prodData ? normalizeProduct(prodData).trackInventory : true,
            sku: prodData?.sku || item.sku,
            finalReorder,
            costPriceMinor,
            sellingPriceMinor,
          };
        });

        for (const row of prepared) {
          const inventoryId = `${params.branchId}_${row.item.productId}`;
          const locInvId = getLocationInventoryDocId(row.effLocId, row.item.productId);
          const normalizedLoc =
            row.item.storageLocation !== undefined
              ? row.item.storageLocation.trim().slice(0, 80)
              : undefined;
          if (row.invExists) {
            const bulkUpdatePayload: Record<string, unknown> = {
              quantityAvailable: row.newQty,
              reorderLevel: row.finalReorder,
              costPriceMinor: row.costPriceMinor,
              sellingPriceMinor: row.sellingPriceMinor,
              updatedAt: serverTimestamp(),
            };
            if (normalizedLoc !== undefined) {
              bulkUpdatePayload.storageLocation =
                normalizedLoc === '' ? deleteField() : normalizedLoc;
            }
            tx.update(row.invRef, bulkUpdatePayload);
          } else {
            tx.set(
              row.invRef,
              cleanOptional({
                inventoryId,
                organizationId: params.organizationId,
                branchId: params.branchId,
                productId: row.item.productId,
                quantityAvailable: row.newQty,
                reorderLevel: row.finalReorder,
                costPriceMinor: row.costPriceMinor,
                sellingPriceMinor: row.sellingPriceMinor,
                storageLocation: normalizedLoc || undefined,
                updatedAt: serverTimestamp(),
              })
            );
          }

          if (row.locExists) {
            const locAvail = roundStockQty(row.newLocQty - row.locReserved);
            if (row.locInvExists) {
              const locUpd: Record<string, unknown> = {
                quantityOnHand: row.newLocQty,
                availableQuantity: locAvail,
                reorderLevel: row.finalReorder,
                costPriceMinor: row.costPriceMinor,
                sellingPriceMinor: row.sellingPriceMinor,
                updatedAt: serverTimestamp(),
              };
              if (normalizedLoc !== undefined) {
                locUpd.binLabel = normalizedLoc === '' ? deleteField() : normalizedLoc;
              }
              tx.update(row.locInvRef, locUpd);
            } else {
              tx.set(
                row.locInvRef,
                cleanOptional({
                  locationInventoryId: locInvId,
                  organizationId: params.organizationId,
                  branchId: params.branchId,
                  locationId: row.effLocId,
                  productId: row.item.productId,
                  sku: row.sku,
                  quantityOnHand: row.newLocQty,
                  reservedQuantity: 0,
                  availableQuantity: locAvail,
                  damagedQuantity: 0,
                  inTransitQuantity: 0,
                  expiredQuantity: 0,
                  reorderLevel: row.finalReorder,
                  costPriceMinor: row.costPriceMinor,
                  sellingPriceMinor: row.sellingPriceMinor,
                  binLabel: normalizedLoc || undefined,
                  updatedAt: serverTimestamp(),
                })
              );
            }
          }

          const movementId = makeId('mov');
          tx.set(
            doc(db, 'stockMovements', movementId),
            cleanOptional({
              movementId,
              organizationId: params.organizationId,
              branchId: params.branchId,
              locationId: row.locExists ? row.effLocId : undefined,
              locationName: row.locExists ? row.resolvedLocName : undefined,
              productId: row.item.productId,
              movementType: row.item.movementType,
              quantity: row.locExists ? row.locDelta : row.newQty - row.prevQty,
              previousQuantity: row.locExists ? row.prevLocQty : row.prevQty,
              newQuantity: row.locExists ? row.newLocQty : row.newQty,
              referenceType: 'bulk_adjustment',
              referenceId: row.locExists ? locInvId : inventoryId,
              reason: trimmedReason,
              performedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            })
          );

          chunkSummaries.push(`${row.item.sku || row.item.productName}: ${row.prevQty}->${row.newQty}`);
          if (row.isTracked && row.newQty <= row.finalReorder) {
            chunkLowAlerts.push({
              productName: row.item.productName,
              newQty: row.newQty,
              reorder: row.finalReorder,
            });
          }
        }
      });

      result.updatedCount += chunk.length;
      lowStockAlerts.push(...chunkLowAlerts);
      auditSummaries.push(...chunkSummaries);
    } catch (chunkErr) {
      if (chunk.length === 1) {
        result.failedItems.push({
          productId: chunk[0].productId,
          productName: chunk[0].productName,
          error:
            chunkErr instanceof Error ? chunkErr.message : 'Unable to adjust stock for item.',
        });
      } else {
        // Retry individually so valid items still succeed and exact failing SKU is reported
        for (const singleItem of chunk) {
          try {
            await adjustBranchInventory({
              organizationId: params.organizationId,
              branchId: params.branchId,
              locationId: singleItem.locationId || params.locationId,
              locationName: params.locationName,
              productId: singleItem.productId,
              productName: singleItem.productName,
              movementType: singleItem.movementType,
              quantityDelta: singleItem.quantityDelta,
              setExactQuantity: singleItem.setExactQuantity,
              reorderLevel: singleItem.reorderLevel,
              costPriceMinor: singleItem.costPriceMinor,
              sellingPriceMinor: singleItem.sellingPriceMinor,
              storageLocation: singleItem.storageLocation,
              reason: trimmedReason,
            });
            result.updatedCount += 1;
            auditSummaries.push(`${singleItem.sku || singleItem.productName}: adjusted`);
          } catch (singleErr) {
            result.failedItems.push({
              productId: singleItem.productId,
              productName: singleItem.productName,
              error:
                singleErr instanceof Error
                  ? singleErr.message
                  : `Unable to adjust stock (${chunkRefId}).`,
            });
          }
        }
      }
    }
  }

  result.lowStockCount = lowStockAlerts.length;
  if (lowStockAlerts.length > 0) {
    const previewNames = lowStockAlerts
      .slice(0, 4)
      .map((a) => `${a.productName} (${a.newQty})`)
      .join(', ');
    void createNotification({
      organizationId: params.organizationId,
      branchId: params.branchId,
      type: 'low_stock',
      title: `Bulk Adjustment: ${lowStockAlerts.length} Low Stock Alert(s)`,
      message: `${previewNames}${lowStockAlerts.length > 4 ? ` +${lowStockAlerts.length - 4} more` : ''} reached reorder level.`,
    });
  }

  if (result.updatedCount > 0) {
    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'inventory.bulk_adjust',
      resourceType: 'branchInventory',
      resourceId: params.branchId,
      details: `Bulk adjusted ${result.updatedCount} item(s) (${trimmedReason}): ${auditSummaries.slice(0, 12).join('; ')}`.slice(
        0,
        950
      ),
    });
  }

  return result;
}

export interface BulkImportRowInput {
  rowNumber: number;
  action: 'create' | 'update';
  existingProductId?: string;
  categoryId?: string;
  categoryName?: string;
  name: string;
  sku: string;
  barcode?: string;
  description?: string;
  brand?: string;
  itemType?: ItemClassification;
  canSell?: boolean;
  trackInventory?: boolean;
  baseUnit?: string;
  unit?: string;
  units?: ProductUnitConfig[];
  imageUrl?: string;
  costPriceMinor: number;
  sellingPriceMinor: number;
  wholesalePriceMinor?: number;
  taxCategory: 'standard' | 'exempt' | 'zero';
  taxCategoryOverride?: boolean;
  minimumStock: number;
  initialStock: number;
  status: 'active' | 'archived';
}

export interface BulkProductImportResult {
  createdCount: number;
  updatedCount: number;
  categoriesCreatedCount: number;
  stockInitializedCount: number;
  failedRows: Array<{ rowNumber: number; sku: string; name: string; error: string }>;
}

export async function importProductsBatch(params: {
  organizationId: string;
  rows: BulkImportRowInput[];
  availableBranchIds: string[];
  initialBranchId?: string;
  allowOpeningStock: boolean;
  createMissingCategories: boolean;
  fileName: string;
  onProgress?: (completed: number, total: number) => void;
}): Promise<BulkProductImportResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  if (params.availableBranchIds.length === 0) {
    throw new Error('Select at least one branch for imported products.');
  }

  const result: BulkProductImportResult = {
    createdCount: 0,
    updatedCount: 0,
    categoriesCreatedCount: 0,
    stockInitializedCount: 0,
    failedRows: [],
  };

  const createdCategoryIds = new Map<string, string>();
  const existingSnap = await getDocs(
    query(collection(db, 'products'), where('organizationId', '==', params.organizationId))
  );
  const existingNameKeysById = new Map<string, string>();
  for (const d of existingSnap.docs) {
    const rawName = d.data().name;
    if (typeof rawName === 'string' && rawName.trim()) {
      existingNameKeysById.set(d.id, normalizeProductNameKey(rawName));
    }
  }
  const total = params.rows.length;

  for (let idx = 0; idx < total; idx++) {
    const row = params.rows[idx];
    try {
      const targetNameKey = normalizeProductNameKey(row.name || '');
      if (!targetNameKey) {
        result.failedRows.push({
          rowNumber: row.rowNumber,
          sku: row.sku,
          name: row.name,
          error: 'Product name is required.',
        });
        params.onProgress?.(idx + 1, total);
        continue;
      }
      let duplicateNameFound = false;
      for (const [pid, nKey] of existingNameKeysById.entries()) {
        if (nKey === targetNameKey && (row.action !== 'update' || pid !== row.existingProductId)) {
          duplicateNameFound = true;
          break;
        }
      }
      if (duplicateNameFound) {
        result.failedRows.push({
          rowNumber: row.rowNumber,
          sku: row.sku,
          name: row.name,
          error: `Name already exists: "${row.name.trim()}" is already in the catalog.`,
        });
        params.onProgress?.(idx + 1, total);
        continue;
      }

      let resolvedCategoryId = row.categoryId;
      if (!resolvedCategoryId && row.categoryName && params.createMissingCategories) {
        const catKey = row.categoryName.trim().toLowerCase();
        const existingNewId = createdCategoryIds.get(catKey);
        if (existingNewId) {
          resolvedCategoryId = existingNewId;
        } else {
          const newCatId = makeId('cat');
          const catPath = `categories/${newCatId}`;
          try {
            await setDoc(
              doc(db, 'categories', newCatId),
              cleanOptional({
                categoryId: newCatId,
                organizationId: params.organizationId,
                name: row.categoryName.trim().slice(0, 100),
                status: 'active',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );
            createdCategoryIds.set(catKey, newCatId);
            resolvedCategoryId = newCatId;
            result.categoriesCreatedCount += 1;
          } catch (catError) {
            handleFirestoreError(catError, OperationType.CREATE, catPath);
          }
        }
      }

      const itemType: ItemClassification = row.itemType || 'sellable';
      const defaults = getProductCapabilityDefaults(itemType);
      const baseUnit = normalizeUomCode(row.baseUnit || row.unit, 'PCS');
      const resolvedTrackInv =
        row.trackInventory !== undefined ? row.trackInventory : defaults.trackInventory;
      const resolvedCanSell = row.canSell !== undefined ? row.canSell : defaults.canSell;

      const safeCostMinor = Math.max(
        0,
        Math.round(Number.isFinite(row.costPriceMinor) ? row.costPriceMinor : 0)
      );
      const safeSellingMinor = Math.max(
        0,
        Math.round(Number.isFinite(row.sellingPriceMinor) ? row.sellingPriceMinor : 0)
      );
      const safeWholesaleMinor =
        row.wholesalePriceMinor !== undefined && Number.isFinite(row.wholesalePriceMinor)
          ? Math.max(0, Math.round(row.wholesalePriceMinor))
          : undefined;
      const safeMinimumStock = Math.max(
        0,
        roundStockQty(Number.isFinite(row.minimumStock) ? row.minimumStock : 0)
      );
      const safeInitialStock = Math.max(
        0,
        roundStockQty(Number.isFinite(row.initialStock) ? row.initialStock : 0)
      );

      if (row.action === 'update' && row.existingProductId) {
        const productPath = `products/${row.existingProductId}`;
        try {
          await updateDoc(
            doc(db, 'products', row.existingProductId),
            cleanOptional({
              categoryId: resolvedCategoryId,
              name: row.name.trim(),
              sku: row.sku.trim().toUpperCase(),
              barcode: row.barcode?.trim(),
              description: row.description?.trim(),
              brand: row.brand?.trim(),
              itemType,
              canSell: resolvedCanSell,
              trackInventory: resolvedTrackInv,
              baseUnit,
              unit: row.unit?.trim() || baseUnit,
              units: row.units && row.units.length > 0 ? row.units : undefined,
              imageUrl: sanitizeOptionalImageUrl(row.imageUrl),
              costPriceMinor: safeCostMinor,
              sellingPriceMinor: safeSellingMinor,
              wholesalePriceMinor: safeWholesaleMinor,
              taxCategory: row.taxCategory,
              taxCategoryOverride: row.taxCategoryOverride,
              minimumStock: safeMinimumStock,
              availableBranchIds: params.availableBranchIds,
              status: row.status,
              updatedAt: serverTimestamp(),
            })
          );
          await syncProductPricesToBranchInventory({
            organizationId: params.organizationId,
            productId: row.existingProductId,
            costPriceMinor: safeCostMinor,
            sellingPriceMinor: safeSellingMinor,
            reorderLevel: safeMinimumStock,
          });
          result.updatedCount += 1;
          existingNameKeysById.set(row.existingProductId, targetNameKey);
        } catch (updateErr) {
          handleFirestoreError(updateErr, OperationType.UPDATE, productPath);
        }
      } else {
        const productId = makeId('prd');
        const productPath = `products/${productId}`;
        try {
          await setDoc(
            doc(db, 'products', productId),
            cleanOptional({
              productId,
              organizationId: params.organizationId,
              categoryId: resolvedCategoryId,
              name: row.name.trim(),
              sku: row.sku.trim().toUpperCase(),
              barcode: row.barcode?.trim(),
              description: row.description?.trim(),
              brand: row.brand?.trim(),
              itemType,
              canSell: resolvedCanSell,
              trackInventory: resolvedTrackInv,
              canPurchase: defaults.canPurchase,
              isBomComponent: defaults.isBomComponent,
              isInternalUse: defaults.isInternalUse,
              allowBranchTransfer: defaults.allowBranchTransfer,
              trackExpiryBatch: defaults.trackExpiryBatch,
              allowDecimalQty: defaults.allowDecimalQty,
              baseUnit,
              unit: row.unit?.trim() || baseUnit,
              units: row.units && row.units.length > 0 ? row.units : undefined,
              imageUrl: sanitizeOptionalImageUrl(row.imageUrl),
              costPriceMinor: safeCostMinor,
              sellingPriceMinor: safeSellingMinor,
              wholesalePriceMinor: safeWholesaleMinor,
              taxCategory: row.taxCategory,
              taxCategoryOverride: row.taxCategoryOverride,
              minimumStock: safeMinimumStock,
              availableBranchIds: params.availableBranchIds,
              status: row.status,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
          result.createdCount += 1;
          existingNameKeysById.set(productId, targetNameKey);
        } catch (createErr) {
          handleFirestoreError(createErr, OperationType.CREATE, productPath);
        }

        if (
          resolvedTrackInv &&
          params.allowOpeningStock &&
          params.initialBranchId &&
          params.availableBranchIds.includes(params.initialBranchId) &&
          safeInitialStock > 0
        ) {
          await adjustBranchInventory({
            organizationId: params.organizationId,
            branchId: params.initialBranchId,
            productId,
            productName: row.name.trim(),
            movementType: 'opening_stock',
            quantityDelta: safeInitialStock,
            reorderLevel: safeMinimumStock,
            costPriceMinor: safeCostMinor,
            sellingPriceMinor: safeSellingMinor,
            reason: `Imported opening stock from ${params.fileName}`,
          });
          result.stockInitializedCount += 1;
        }
      }
    } catch (err) {
      result.failedRows.push({
        rowNumber: row.rowNumber,
        sku: row.sku,
        name: row.name,
        error: err instanceof Error ? err.message : 'Unable to save product.',
      });
    }
    params.onProgress?.(idx + 1, total);
  }

  void recordAuditLog({
    organizationId: params.organizationId,
    branchId: params.initialBranchId,
    action: 'product.bulk_import',
    resourceType: 'product',
    resourceId: params.organizationId,
    details: `Imported ${params.fileName}: ${result.createdCount} created, ${result.updatedCount} updated, ${result.categoriesCreatedCount} categories added, ${result.failedRows.length} failed`,
  });

  return result;
}
