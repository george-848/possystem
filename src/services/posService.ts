import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  calculateLineAmounts,
  calculateOrderTotals,
  formatDateTime,
  formatMoney,
  formatTaxDisplayValue,
  getDateKey,
  resolveProductTaxCategory,
} from '../lib/money';
import { PLATFORM_RECEIPT_ATTRIBUTION, resolveReceiptFields } from '../lib/receiptConfig';
import {
  buildNetPaymentBreakdown,
  formatPaymentMethodLabel,
  formatSalePaymentSummary,
  getSalePaymentBreakdown,
} from '../lib/paymentBreakdown';
import { allocateFefoBatches } from '../lib/batchFefo';
import {
  computeBomComponentBaseQty,
  convertToBaseQty,
  normalizeProduct,
  resolveUnitConfigForProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import type {
  Branch,
  GiftCard,
  InventoryLocation,
  ManufacturingBom,
  Organization,
  PaymentMethod,
  PaymentRecord,
  PriceTier,
  Product,
  PromoCode,
  RefundItem,
  RefundMethod,
  Role,
  Sale,
  SaleItem,
  SaleItemBatchAllocation,
  SalePaymentBreakdownEntry,
  StockBatch,
  SystemSettings,
  TaxCategory,
  TenderMethod,
  UserProfile,
} from '../types/pos';
import type { ModifierGroup, ProductVariant } from '../types/extensions';
import {
  canUserAccessLocation,
  getDefaultLocationId,
  getLocationInventoryDocId,
  hasLocationPermission,
} from '../lib/multiLocationInventory';
import { apiRequest, cleanOptional, createNotification, makeId, recordAuditLog } from './auditService';
import { applyStockLedgerMutationsInTx, type LedgerMutationInput } from './inventoryEngine';
import { evaluatePromoDiscount } from './vouchersService';

export interface PosCartItemInput {
  productId: string;
  productName: string;
  sku: string;
  locationId?: string;
  locationName?: string;
  unitCode?: string;
  unitName?: string;
  conversionFactor?: number;
  quantity: number;
  discountMinor: number;
  taxCategory: TaxCategory;
  itemNote?: string;
  prepLocationId?: string;
  variantId?: string;
  modifierSelections?: Array<{ groupId: string; optionId: string }>;
}

export interface PosPaymentSplit {
  method: TenderMethod;
  amountMinor: number;
  reference?: string;
}

export interface CreateSaleInput {
  organizationId: string;
  branchId: string;
  locationId?: string;
  locationName?: string;
  terminalId?: string;
  settingId?: string;
  cashierName: string;
  cashSessionId?: string;
  customerId?: string;
  customerName?: string;
  priceTier?: PriceTier;
  loyaltyPointsUsed?: number;
  storeCreditUsedMinor?: number;
  promoCode?: string;
  giftCardCode?: string;
  quotationId?: string;
  allowCreditSale?: boolean;
  overrideApprovedBy?: string;
  orderDiscountMinor: number;
  items: PosCartItemInput[];
  payments: PosPaymentSplit[];
  idempotencyKey: string;
  saleBoms?: ManufacturingBom[];
  prefetchedBatchIdsByProduct?: Map<string, string[]>;
  prefetchedBranchProductsWithLocRows?: Set<string>;
  orderType?: 'dine_in' | 'takeaway' | 'delivery';
  tableNumber?: string;
  orderNote?: string;
}

export interface CreateSaleResult {
  saleId: string;
  transactionNumber: string;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  amountTenderedMinor: number;
  changeMinor: number;
  priceTier?: PriceTier;
  loyaltyPointsEarned?: number;
  loyaltyPointsUsed?: number;
  loyaltyDiscountMinor?: number;
  storeCreditUsedMinor?: number;
  promoCode?: string;
  promoDiscountMinor?: number;
  giftCardCode?: string;
  giftCardUsedMinor?: number;
  quotationId?: string;
  creditBalanceMinor?: number;
  overrideApprovedBy?: string;
  paymentBreakdown?: SalePaymentBreakdownEntry[];
  items: SaleItem[];
}

export interface PrefetchedSaleBranchContext {
  saleBoms?: ManufacturingBom[];
  batchIdsByProduct?: Map<string, string[]>;
  branchProductsWithLocRows?: Set<string>;
}

/**
 * Prefetches shared read-only org/branch lookup data once in parallel before
 * replaying multiple offline queued receipts so each receipt skips 3 full-collection queries.
 */
export async function prefetchSaleContextsForBranches(params: {
  organizationId: string;
  branchIds: string[];
}): Promise<Map<string, PrefetchedSaleBranchContext>> {
  const uniqueBranchIds = Array.from(new Set(params.branchIds.filter(Boolean)));
  const result = new Map<string, PrefetchedSaleBranchContext>();
  if (uniqueBranchIds.length === 0) return result;

  const [bomSnap, ...branchResults] = await Promise.all([
    getDocs(
      query(
        collection(db, 'manufacturingBoms'),
        where('organizationId', '==', params.organizationId),
        where('status', '==', 'active')
      )
    ).catch(() => null),
    ...uniqueBranchIds.map(async (branchId) => {
      const [batchSnap, locInvSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'stockBatches'),
            where('organizationId', '==', params.organizationId),
            where('branchId', '==', branchId),
            where('status', '==', 'active')
          )
        ).catch(() => null),
        getDocs(
          query(
            collection(db, 'locationInventory'),
            where('organizationId', '==', params.organizationId),
            where('branchId', '==', branchId)
          )
        ).catch(() => null),
      ]);
      let batchIdsByProduct: Map<string, string[]> | undefined;
      if (batchSnap) {
        batchIdsByProduct = new Map<string, string[]>();
        for (const d of batchSnap.docs) {
          const b = d.data() as StockBatch;
          if (!b.productId || !b.batchId) continue;
          const list = batchIdsByProduct.get(b.productId) || [];
          list.push(b.batchId);
          batchIdsByProduct.set(b.productId, list);
        }
      }
      let branchProductsWithLocRows: Set<string> | undefined;
      if (locInvSnap) {
        branchProductsWithLocRows = new Set<string>();
        for (const d of locInvSnap.docs) {
          const data = d.data() as { productId?: string };
          if (data.productId) {
            branchProductsWithLocRows.add(data.productId);
          }
        }
      }
      return { branchId, batchIdsByProduct, branchProductsWithLocRows };
    }),
  ]);

  const saleBoms = bomSnap
    ? bomSnap.docs
        .map((d) => d.data() as ManufacturingBom)
        .filter((b) => b.workflowType === 'sale_deduction')
    : undefined;

  for (const br of branchResults) {
    result.set(br.branchId, {
      ...(saleBoms !== undefined ? { saleBoms } : {}),
      ...(br.batchIdsByProduct !== undefined ? { batchIdsByProduct: br.batchIdsByProduct } : {}),
      ...(br.branchProductsWithLocRows !== undefined
        ? { branchProductsWithLocRows: br.branchProductsWithLocRows }
        : {}),
    });
  }
  return result;
}

export async function processPosSale(input: CreateSaleInput): Promise<CreateSaleResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('You must be signed in to process sales.');
  if (input.items.length === 0) throw new Error('Cart is empty.');

  const saleId = makeId('sale');
  const dateKey = getDateKey();
  const summaryId = `${input.branchId}_${dateKey}`;

  // Fetch canonical prices first to verify calculations with Express backend
  const salePath = `sales/${saleId}`;

  let resolvedTaxRateBps = 0;
  let resolvedTaxIncludedInPrice = false;
  let resolvedTaxCategories: TaxCategory[] = [];
  let lowStockNotificationsEnabled = true;
  const lowStockAlertsTriggered: Array<{ productName: string; newQty: number; threshold: number }> = [];
  const normalizedPromoCode = input.promoCode?.trim().toUpperCase() || '';
  const normalizedGiftCardCode = input.giftCardCode?.trim().toUpperCase() || '';

  // Fetch independent pre-transaction lookup datasets in parallel (or reuse prefetched queue-replay context)
  const needsBomFetch = !input.saleBoms;
  const needsBatchFetch = !input.prefetchedBatchIdsByProduct;
  const needsLocRowsFetch = !input.prefetchedBranchProductsWithLocRows;
  const cartProductSet = new Set(input.items.map((i) => i.productId));

  let activeSaleBoms = (input.saleBoms || []).filter(
    (b) => b.status === 'active' && b.workflowType === 'sale_deduction'
  );
  let promoDocId: string | null = null;
  let giftCardDocId: string | null = null;
  const candidateBatchIds: string[] = [];
  const branchProductsWithLocRows = new Set<string>(
    input.prefetchedBranchProductsWithLocRows || []
  );

  if (input.prefetchedBatchIdsByProduct) {
    for (const pid of cartProductSet) {
      const ids = input.prefetchedBatchIdsByProduct.get(pid);
      if (ids?.length) {
        candidateBatchIds.push(...ids);
      }
    }
  }

  const [bomSnap, promoSnapLookup, giftCardSnapLookup, batchSnap, locInvSnap] = await Promise.all([
    needsBomFetch
      ? getDocs(
          query(
            collection(db, 'manufacturingBoms'),
            where('organizationId', '==', input.organizationId),
            where('status', '==', 'active')
          )
        ).catch(() => null)
      : Promise.resolve(null),
    normalizedPromoCode
      ? getDocs(
          query(
            collection(db, 'promoCodes'),
            where('organizationId', '==', input.organizationId),
            where('code', '==', normalizedPromoCode)
          )
        )
      : Promise.resolve(null),
    normalizedGiftCardCode
      ? getDocs(
          query(
            collection(db, 'giftCards'),
            where('organizationId', '==', input.organizationId),
            where('code', '==', normalizedGiftCardCode)
          )
        )
      : Promise.resolve(null),
    needsBatchFetch
      ? getDocs(
          query(
            collection(db, 'stockBatches'),
            where('organizationId', '==', input.organizationId),
            where('branchId', '==', input.branchId),
            where('status', '==', 'active')
          )
        ).catch(() => null)
      : Promise.resolve(null),
    needsLocRowsFetch
      ? getDocs(
          query(
            collection(db, 'locationInventory'),
            where('organizationId', '==', input.organizationId),
            where('branchId', '==', input.branchId)
          )
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (bomSnap) {
    activeSaleBoms = bomSnap.docs
      .map((d) => d.data() as ManufacturingBom)
      .filter((b) => b.workflowType === 'sale_deduction');
  }
  const saleBomByOutputProductId = new Map<string, ManufacturingBom>();
  for (const bom of activeSaleBoms) {
    const existing = saleBomByOutputProductId.get(bom.outputProductId);
    if (!existing || bom.isDefault || (bom.version || 1) > (existing.version || 1)) {
      saleBomByOutputProductId.set(bom.outputProductId, bom);
    }
  }

  if (normalizedPromoCode) {
    if (!promoSnapLookup || promoSnapLookup.empty) {
      throw new Error(`Promo code "${normalizedPromoCode}" was not found.`);
    }
    promoDocId = (promoSnapLookup.docs[0].data() as PromoCode).promoId;
  }

  if (normalizedGiftCardCode) {
    if (!giftCardSnapLookup || giftCardSnapLookup.empty) {
      throw new Error(`Gift card "${normalizedGiftCardCode}" was not found.`);
    }
    giftCardDocId = (giftCardSnapLookup.docs[0].data() as GiftCard).giftCardId;
  }

  if (batchSnap) {
    for (const d of batchSnap.docs) {
      const b = d.data() as StockBatch;
      if (cartProductSet.has(b.productId)) {
        candidateBatchIds.push(b.batchId);
      }
    }
  }

  if (locInvSnap) {
    for (const d of locInvSnap.docs) {
      const data = d.data() as { productId?: string };
      if (data.productId) {
        branchProductsWithLocRows.add(data.productId);
      }
    }
  }

  try {
    const effectiveLocId = input.locationId?.trim() || getDefaultLocationId(input.branchId);
    const resolvedItemLocIds = input.items.map(
      (i) => i.locationId?.trim() || effectiveLocId
    );
    const distinctLocationIds = Array.from(new Set(resolvedItemLocIds));
    const hasExplicitMultiLocations = distinctLocationIds.length > 1;
    const hasAnyExplicitLineLocation = input.items.some((i) => Boolean(i.locationId?.trim()));
    const resultData = await runTransaction(db, async (tx): Promise<CreateSaleResult> => {
      const idempRef = doc(db, 'idempotencyKeys', input.idempotencyKey);
      const orgRef = doc(db, 'organizations', input.organizationId);
      const callerUserRef = doc(db, 'users', currentUser.uid);
      const locRefs = distinctLocationIds.map((lid) => doc(db, 'inventoryLocations', lid));
      const settingRef = input.settingId ? doc(db, 'systemSettings', input.settingId) : null;
      const primaryProductIds = Array.from(new Set(input.items.map((i) => i.productId)));
      const bomComponentProductIds = primaryProductIds.flatMap((pid) => {
        const bom = saleBomByOutputProductId.get(pid);
        return bom ? bom.components.map((c) => c.productId) : [];
      });
      const initialProductIds = Array.from(new Set([...primaryProductIds, ...bomComponentProductIds]));
      const locInvPairs = distinctLocationIds.flatMap((lid) =>
        initialProductIds.map((pid) => ({ lid, pid, key: getLocationInventoryDocId(lid, pid) }))
      );

      const sessionRef = input.cashSessionId
        ? doc(db, 'cashSessions', input.cashSessionId)
        : null;
      const customerRef = input.customerId ? doc(db, 'customers', input.customerId) : null;
      const summaryRef = doc(db, 'branchDailySummaries', summaryId);
      const promoRef = promoDocId ? doc(db, 'promoCodes', promoDocId) : null;
      const giftCardRef = giftCardDocId ? doc(db, 'giftCards', giftCardDocId) : null;
      const quotationRef = input.quotationId ? doc(db, 'quotations', input.quotationId) : null;
      const batchRefs = candidateBatchIds.map((bid) => doc(db, 'stockBatches', bid));

      // ALL READS FIRST
      const [
        idempSnap,
        orgSnap,
        callerUserSnap,
        settingSnap,
        sessionSnap,
        customerSnap,
        summarySnap,
        promoSnap,
        giftCardSnap,
        quotationSnap,
        ...restAndBatchSnaps
      ] = await Promise.all([
        tx.get(idempRef),
        tx.get(orgRef),
        tx.get(callerUserRef),
        settingRef ? tx.get(settingRef) : Promise.resolve(null),
        sessionRef ? tx.get(sessionRef) : Promise.resolve(null),
        customerRef ? tx.get(customerRef) : Promise.resolve(null),
        tx.get(summaryRef),
        promoRef ? tx.get(promoRef) : Promise.resolve(null),
        giftCardRef ? tx.get(giftCardRef) : Promise.resolve(null),
        quotationRef ? tx.get(quotationRef) : Promise.resolve(null),
        ...locRefs.map((r) => tx.get(r)),
        ...initialProductIds.map((pid) => tx.get(doc(db, 'branchInventory', `${input.branchId}_${pid}`))),
        ...locInvPairs.map((pair) => tx.get(doc(db, 'locationInventory', pair.key))),
        ...initialProductIds.map((pid) => tx.get(doc(db, 'products', pid))),
        ...batchRefs.map((r) => tx.get(r)),
      ]);

      if (idempSnap.exists()) {
        throw new Error('Duplicate transaction blocked by idempotency check.');
      }
      if (!orgSnap.exists()) {
        throw new Error('Organization record not found.');
      }

      const callerProfile = callerUserSnap.exists() ? (callerUserSnap.data() as UserProfile) : null;
      const callerRoleSnap =
        callerProfile && callerProfile.roleId
          ? await tx.get(doc(db, 'roles', callerProfile.roleId))
          : null;
      const callerRole =
        callerRoleSnap && callerRoleSnap.exists() ? (callerRoleSnap.data() as Role) : null;

      const locSnaps = restAndBatchSnaps.slice(0, distinctLocationIds.length);
      const afterLocSnaps = restAndBatchSnaps.slice(distinctLocationIds.length);
      const locationSnapById = new Map(
        distinctLocationIds.map((lid, idx) => [lid, locSnaps[idx]])
      );
      const locationDataById = new Map<string, InventoryLocation>();

      for (const lid of distinctLocationIds) {
        const snap = locationSnapById.get(lid);
        const ld = snap && snap.exists() ? (snap.data() as InventoryLocation) : null;
        if ((input.locationId || hasAnyExplicitLineLocation) && !ld) {
          throw new Error('Selected selling location does not exist.');
        }
        if (ld) {
          if (ld.organizationId !== input.organizationId || ld.branchId !== input.branchId) {
            throw new Error(`Selling location "${ld.name}" does not belong to this branch.`);
          }
          if (ld.status !== 'active') {
            throw new Error(`Selling location "${ld.name}" is inactive.`);
          }
          if (ld.isSellableLocation === false) {
            throw new Error(`Location "${ld.name}" is not configured for POS sales.`);
          }
          if (
            callerProfile &&
            (!canUserAccessLocation(callerProfile, callerRole, ld) ||
              !hasLocationPermission(callerProfile, callerRole, ld, 'sell'))
          ) {
            throw new Error(`You do not have permission to sell from "${ld.name}".`);
          }
          locationDataById.set(lid, ld);
        }
      }

      const singleLocId = distinctLocationIds.length === 1 ? distinctLocationIds[0] : undefined;
      const locData = singleLocId ? locationDataById.get(singleLocId) || null : null;
      const resolvedLocationName = hasExplicitMultiLocations
        ? `Multiple: ${distinctLocationIds
            .map((lid) => locationDataById.get(lid)?.name || lid)
            .join(', ')}`.slice(0, 160)
        : input.locationName?.trim().slice(0, 160) || locData?.name?.slice(0, 160) || undefined;

      const org = orgSnap.data() as Organization;
      const isNegativeAllowedForLoc = (lid: string) =>
        Boolean(org.allowNegativeInventory) || Boolean(locationDataById.get(lid)?.allowNegativeStock);
      const defaultTaxRateBps = Number(org.defaultTaxRateBps || 0);
      const defaultTaxCategory: TaxCategory =
        org.defaultTaxCategory === 'exempt' || org.defaultTaxCategory === 'zero'
          ? org.defaultTaxCategory
          : 'standard';
      const settingData =
        settingSnap &&
        settingSnap.exists() &&
        settingSnap.data().organizationId === input.organizationId
          ? settingSnap.data()
          : null;
      const taxIncludedInPrice = Boolean(settingData?.taxIncludedInPrice);
      lowStockNotificationsEnabled =
        settingData && settingData.lowStockNotificationsEnabled !== undefined
          ? Boolean(settingData.lowStockNotificationsEnabled)
          : true;
      resolvedTaxRateBps = defaultTaxRateBps;
      resolvedTaxIncludedInPrice = taxIncludedInPrice;

      const invSnapByKey = new Map(
        initialProductIds.map((pid, idx) => [`${input.branchId}_${pid}`, afterLocSnaps[idx]])
      );
      const locInvSnapByKey = new Map(
        locInvPairs.map((pair, idx) => [pair.key, afterLocSnaps[initialProductIds.length + idx]])
      );
      const prodStart = initialProductIds.length + locInvPairs.length;
      const prodSnapById = new Map(
        initialProductIds.map((pid, idx) => [pid, afterLocSnaps[prodStart + idx]])
      );
      const batchSnaps = afterLocSnaps.slice(prodStart + initialProductIds.length);
      const activeBatchesByProductId = new Map<string, StockBatch[]>();
      for (const bSnap of batchSnaps) {
        if (!bSnap.exists()) continue;
        const b = bSnap.data() as StockBatch;
        if (b.status !== 'active' || b.quantityRemaining <= 0) continue;
        const arr = activeBatchesByProductId.get(b.productId) || [];
        arr.push(b);
        activeBatchesByProductId.set(b.productId, arr);
      }

      // If any primary product is a bundle, also read any missing bundle component product/inventory docs BEFORE writes
      const missingBundleComponentIds = new Set<string>();
      for (const pid of primaryProductIds) {
        const pSnap = prodSnapById.get(pid);
        if (pSnap?.exists()) {
          const pData = pSnap.data() as Product;
          if (pData.isBundle && Array.isArray(pData.bundleItems)) {
            for (const b of pData.bundleItems) {
              if (!prodSnapById.has(b.productId)) {
                missingBundleComponentIds.add(b.productId);
              }
            }
          }
        }
      }
      if (missingBundleComponentIds.size > 0) {
        const extraIds = Array.from(missingBundleComponentIds);
        const extraLocInvPairs = distinctLocationIds.flatMap((lid) =>
          extraIds.map((pid) => ({ lid, pid, key: getLocationInventoryDocId(lid, pid) }))
        );
        const extraSnaps = await Promise.all([
          ...extraIds.map((pid) => tx.get(doc(db, 'branchInventory', `${input.branchId}_${pid}`))),
          ...extraLocInvPairs.map((pair) => tx.get(doc(db, 'locationInventory', pair.key))),
          ...extraIds.map((pid) => tx.get(doc(db, 'products', pid))),
        ]);
        extraIds.forEach((pid, idx) => {
          invSnapByKey.set(`${input.branchId}_${pid}`, extraSnaps[idx]);
          prodSnapById.set(pid, extraSnaps[extraIds.length + extraLocInvPairs.length + idx]);
        });
        extraLocInvPairs.forEach((pair, idx) => {
          locInvSnapByKey.set(pair.key, extraSnaps[extraIds.length + idx]);
        });
      }

      const needsVariantsDoc = input.items.some((item) => Boolean(item.variantId));
      const needsModifiersDoc = input.items.some(
        (item) => Array.isArray(item.modifierSelections) && item.modifierSelections.length > 0
      );
      const [variantsExtSnap, modifiersExtSnap] = await Promise.all([
        needsVariantsDoc
          ? tx.get(doc(db, 'tenantExtensionDocs', `${input.organizationId}_variants`))
          : Promise.resolve(null),
        needsModifiersDoc
          ? tx.get(doc(db, 'tenantExtensionDocs', `${input.organizationId}_modifiers`))
          : Promise.resolve(null),
      ]);
      const variantById = new Map<string, ProductVariant>();
      if (variantsExtSnap && variantsExtSnap.exists()) {
        const raw = variantsExtSnap.data()?.payloadJson;
        if (typeof raw === 'string') {
          try {
            const parsed = JSON.parse(raw) as ProductVariant[];
            if (Array.isArray(parsed)) {
              for (const v of parsed) {
                if (v && v.variantId && v.organizationId === input.organizationId && v.status === 'active') {
                  variantById.set(v.variantId, v);
                }
              }
            }
          } catch {
            // Ignore malformed extension payload
          }
        }
      }
      const modifierGroupById = new Map<string, ModifierGroup>();
      if (modifiersExtSnap && modifiersExtSnap.exists()) {
        const raw = modifiersExtSnap.data()?.payloadJson;
        if (typeof raw === 'string') {
          try {
            const parsed = JSON.parse(raw) as ModifierGroup[];
            if (Array.isArray(parsed)) {
              for (const g of parsed) {
                if (g && g.groupId && g.organizationId === input.organizationId && g.status === 'active') {
                  modifierGroupById.set(g.groupId, g);
                }
              }
            }
          } catch {
            // Ignore malformed extension payload
          }
        }
      }

      const priceTier: PriceTier = input.priceTier === 'wholesale' ? 'wholesale' : 'retail';

      // Build authoritative line items using DB-stored prices & unit conversion factors
      const preCheckBalances = new Map<string, number>();
      const getCurrentInv = (pid: string, lid: string) => {
        const balKey = `${lid}::${pid}`;
        if (preCheckBalances.has(balKey)) return preCheckBalances.get(balKey)!;
        const ld = locationDataById.get(lid);
        if (ld) {
          const locInvSnap = locInvSnapByKey.get(getLocationInventoryDocId(lid, pid));
          if (locInvSnap && locInvSnap.exists()) {
            if (locInvSnap.data()?.status === 'archived') return 0;
            return roundStockQty(Number(locInvSnap.data()?.quantityOnHand || 0));
          }
          // Fall back to branchInventory only for legacy products with no locationInventory
          // rows anywhere in this branch, and only at the branch's default location.
          if (ld.isDefault && !branchProductsWithLocRows.has(pid)) {
            const snap = invSnapByKey.get(`${input.branchId}_${pid}`);
            return snap && snap.exists() ? roundStockQty(Number(snap.data()?.quantityAvailable || 0)) : 0;
          }
          return 0;
        }
        const snap = invSnapByKey.get(`${input.branchId}_${pid}`);
        return snap && snap.exists() ? roundStockQty(Number(snap.data()?.quantityAvailable || 0)) : 0;
      };

      const calcInputs = input.items.map((item, itemIdx) => {
        const lineLocId = resolvedItemLocIds[itemIdx];
        const lineLocData = locationDataById.get(lineLocId) || null;
        const lineLocName =
          item.locationName?.trim().slice(0, 160) || lineLocData?.name?.slice(0, 160) || undefined;
        const allowNegative = isNegativeAllowedForLoc(lineLocId);
        const prodSnap = prodSnapById.get(item.productId);
        if (!prodSnap || !prodSnap.exists()) {
          throw new Error(`Product "${item.productName}" no longer exists.`);
        }
        const prod = prodSnap.data() as Product;
        if (prod.status === 'archived') {
          throw new Error(`Product "${prod.name}" is archived and cannot be sold.`);
        }
        const normProd = normalizeProduct(prod);
        if (!normProd.canSell) {
          throw new Error(
            `"${prod.name}" is classified as ${normProd.itemType.replace('_', ' ')} and cannot be sold at POS.`
          );
        }

        const invSnap = invSnapByKey.get(`${input.branchId}_${item.productId}`);
        const inv = invSnap && invSnap.exists() ? invSnap.data() : null;
        const lineLocInvSnap = locInvSnapByKey.get(
          getLocationInventoryDocId(lineLocId, item.productId)
        );
        const lineLocInv =
          lineLocInvSnap && lineLocInvSnap.exists() ? lineLocInvSnap.data() : null;
        const unitInvSource = lineLocInv ? { ...inv, ...lineLocInv } : inv;
        const unitConfig = resolveUnitConfigForProduct(
          prod,
          item.unitCode,
          input.branchId,
          unitInvSource ? (unitInvSource as never) : null
        );
        if (unitConfig.minSellQty && item.quantity < unitConfig.minSellQty) {
          throw new Error(
            `Minimum selling quantity for "${prod.name}" (${unitConfig.unitCode}) is ${unitConfig.minSellQty}.`
          );
        }

        const baseQuantity = convertToBaseQty(
          item.quantity,
          unitConfig.conversionFactor,
          normProd.allowDecimalQty
        );

        const saleBom = saleBomByOutputProductId.get(prod.productId);
        const isBundleComponents =
          Boolean(prod.isBundle && prod.bundleItems && prod.bundleItems.length > 0) &&
          prod.bundleDeductionMode !== 'assembled_stock';

        let effectiveUnitCostBaseMinor = Number(
          lineLocInv?.costPriceMinor ?? inv?.costPriceMinor ?? prod.costPriceMinor ?? 0
        );

        if (saleBom) {
          let bomBatchCost = 0;
          for (const comp of saleBom.components) {
            const compNeeded = roundStockQty(
              computeBomComponentBaseQty(comp, 1) * baseQuantity / Math.max(0.0001, saleBom.batchYieldQuantity || 1)
            );
            const cProdSnap = prodSnapById.get(comp.productId);
            const cInvSnap = invSnapByKey.get(`${input.branchId}_${comp.productId}`);
            const cProd = cProdSnap?.exists() ? (cProdSnap.data() as Product) : null;
            const cNorm = cProd ? normalizeProduct(cProd) : null;
            const cUnitCost = Number(
              cInvSnap?.data()?.costPriceMinor ?? cProd?.costPriceMinor ?? comp.unitCostMinor ?? 0
            );
            bomBatchCost += Math.round((compNeeded / Math.max(0.0001, baseQuantity)) * cUnitCost);

            if (!cNorm || cNorm.trackInventory) {
              const cur = getCurrentInv(comp.productId, lineLocId);
              const next = roundStockQty(cur - compNeeded);
              if (!comp.isOptional && !allowNegative && next < 0) {
                throw new Error(
                  `Insufficient recipe component "${comp.productName}" for "${prod.name}" at ${lineLocName || 'this location'}. Need ${compNeeded}, available: ${cur}.`
                );
              }
              if (cur >= compNeeded || !comp.isOptional) {
                preCheckBalances.set(`${lineLocId}::${comp.productId}`, next);
              }
            }
          }
          if (effectiveUnitCostBaseMinor === 0 && bomBatchCost > 0) {
            effectiveUnitCostBaseMinor = bomBatchCost;
          }
        } else if (isBundleComponents && prod.bundleItems) {
          let bundleCostMinor = 0;
          for (const bItem of prod.bundleItems) {
            const compNeeded = roundStockQty(
              item.quantity * bItem.quantity * (bItem.conversionFactor || 1)
            );
            const bProdSnap = prodSnapById.get(bItem.productId);
            const bInvSnap = invSnapByKey.get(`${input.branchId}_${bItem.productId}`);
            const bProd = bProdSnap?.exists() ? (bProdSnap.data() as Product) : null;
            const bNorm = bProd ? normalizeProduct(bProd) : null;
            const bUnitCost = Number(
              bInvSnap?.data()?.costPriceMinor ?? bProd?.costPriceMinor ?? bItem.unitCostMinor ?? 0
            );
            bundleCostMinor += Math.round((compNeeded / Math.max(0.0001, baseQuantity)) * bUnitCost);

            if (!bNorm || bNorm.trackInventory) {
              const cur = getCurrentInv(bItem.productId, lineLocId);
              const next = roundStockQty(cur - compNeeded);
              if (!allowNegative && next < 0) {
                throw new Error(
                  `Insufficient bundle component "${bItem.productName}" for "${prod.name}" at ${lineLocName || 'this location'}. Need ${compNeeded}, available: ${cur}.`
                );
              }
              preCheckBalances.set(`${lineLocId}::${bItem.productId}`, next);
            }
          }
          if (bundleCostMinor > 0) {
            effectiveUnitCostBaseMinor = bundleCostMinor;
          }
        } else if (normProd.trackInventory) {
          if (lineLocData && lineLocInv && lineLocInv.status === 'archived') {
            throw new Error(
              `"${prod.name}" is archived at ${lineLocName || 'this location'} and cannot be sold here.`
            );
          }
          if (!invSnap || !invSnap.exists()) {
            throw new Error(
              `No inventory record for "${prod.name}" at this branch. Add stock first.`
            );
          }
          if (
            lineLocData &&
            !lineLocInv &&
            (!lineLocData.isDefault || branchProductsWithLocRows.has(prod.productId)) &&
            !allowNegative
          ) {
            throw new Error(
              `"${prod.name}" is not stocked at ${lineLocName || 'this location'}. Transfer stock to this location first.`
            );
          }
          const cur = getCurrentInv(prod.productId, lineLocId);
          const next = roundStockQty(cur - baseQuantity);
          if (!allowNegative && next < 0) {
            throw new Error(
              `Insufficient stock for "${prod.name}" at ${lineLocName || 'this location'}. Available: ${cur} ${normProd.baseUnit}, requested: ${baseQuantity} ${normProd.baseUnit}.`
            );
          }
          preCheckBalances.set(`${lineLocId}::${prod.productId}`, next);
        }

        const retailUnitPriceMinor = unitConfig.sellingPriceMinor;
        const wholesaleUnitCandidate = Number(unitConfig.wholesalePriceMinor || 0);
        const wholesaleProductCandidate =
          unitConfig.conversionFactor === 1 ? Number(prod.wholesalePriceMinor || 0) : 0;
        const baseUnitPriceMinor =
          priceTier === 'wholesale' && (wholesaleUnitCandidate > 0 || wholesaleProductCandidate > 0)
            ? wholesaleUnitCandidate > 0
              ? wholesaleUnitCandidate
              : wholesaleProductCandidate
            : retailUnitPriceMinor;

        let resolvedVariantPriceMinor: number | null = null;
        let resolvedVariantCostMinor: number | null = null;
        if (item.variantId) {
          const variant = variantById.get(item.variantId);
          if (variant && variant.productId === prod.productId) {
            if (variant.sellingPriceMinor > 0) {
              resolvedVariantPriceMinor = Math.round(variant.sellingPriceMinor);
            }
            if (variant.costPriceMinor > 0) {
              resolvedVariantCostMinor = Math.round(variant.costPriceMinor);
            }
          }
        }

        let modifierDeltaMinor = 0;
        if (Array.isArray(item.modifierSelections) && item.modifierSelections.length > 0) {
          for (const sel of item.modifierSelections) {
            const grp = modifierGroupById.get(sel.groupId);
            if (!grp) continue;
            if (grp.linkedProductIds.length > 0 && !grp.linkedProductIds.includes(prod.productId)) {
              continue;
            }
            const opt = grp.options.find((o) => o.optionId === sel.optionId);
            if (opt && Number.isFinite(opt.priceDeltaMinor)) {
              modifierDeltaMinor += Math.round(opt.priceDeltaMinor);
            }
          }
        }

        const unitPriceMinor = Math.max(
          0,
          (resolvedVariantPriceMinor ?? baseUnitPriceMinor) + modifierDeltaMinor
        );
        const costPriceMinor =
          resolvedVariantCostMinor !== null
            ? resolvedVariantCostMinor
            : Math.round(effectiveUnitCostBaseMinor * unitConfig.conversionFactor);

        return {
          item,
          prod,
          normProd,
          inv,
          lineLocId,
          lineLocData,
          lineLocName,
          unitConfig,
          baseQuantity,
          saleBom,
          isBundleComponents,
          unitPriceMinor,
          costPriceMinor,
          taxCategory: resolveProductTaxCategory(prod, defaultTaxCategory),
        };
      });
      resolvedTaxCategories = calcInputs.map((c) => c.taxCategory);

      const batchRemainingOverride = new Map<string, number>();
      const batchDeductionQueue: Array<{ batchId: string; quantityRemaining: number }> = [];
      const lineBatchAllocations: SaleItemBatchAllocation[][] = calcInputs.map((entry) => {
        if (
          !entry.normProd.trackInventory ||
          !entry.prod.trackExpiryBatch ||
          entry.saleBom ||
          entry.isBundleComponents
        ) {
          return [];
        }
        const rawBatches = activeBatchesByProductId.get(entry.prod.productId) || [];
        if (rawBatches.length === 0) return [];
        const effectiveBatches = rawBatches.map((b) => ({
          ...b,
          quantityRemaining: batchRemainingOverride.has(b.batchId)
            ? batchRemainingOverride.get(b.batchId)!
            : b.quantityRemaining,
        }));
        const fefo = allocateFefoBatches({
          batches: effectiveBatches,
          requestedBaseQty: entry.baseQuantity,
          todayKey: dateKey,
        });
        for (const alloc of fefo.allocations) {
          batchRemainingOverride.set(alloc.batch.batchId, alloc.newRemaining);
          batchDeductionQueue.push({
            batchId: alloc.batch.batchId,
            quantityRemaining: alloc.newRemaining,
          });
        }
        return fefo.allocations.map((alloc) => ({
          batchId: alloc.batch.batchId,
          batchNumber: alloc.batch.batchNumber,
          expiryDate: alloc.batch.expiryDate,
          quantity: alloc.deductQty,
        }));
      });

      const baseSubtotalAfterLineDiscounts = calcInputs.reduce(
        (sum, c) =>
          sum + Math.max(0, Math.round(c.unitPriceMinor * c.item.quantity) - Math.round(c.item.discountMinor || 0)),
        0
      );

      let promoDiscountMinor = 0;
      let validatedPromo: PromoCode | null = null;
      if (promoRef) {
        if (!promoSnap || !promoSnap.exists()) {
          throw new Error(`Promo code "${normalizedPromoCode}" was not found.`);
        }
        const promoData = promoSnap.data() as PromoCode;
        const evalRes = evaluatePromoDiscount({
          promo: promoData,
          subtotalMinor: baseSubtotalAfterLineDiscounts,
          dateKey,
        });
        if (!evalRes.valid) {
          throw new Error(evalRes.reason || `Promo code "${normalizedPromoCode}" is not eligible.`);
        }
        promoDiscountMinor = evalRes.discountMinor;
        validatedPromo = promoData;
      }

      const orderTotals = calculateOrderTotals(
        calcInputs.map((c) => ({
          unitPriceMinor: c.unitPriceMinor,
          costPriceMinor: c.costPriceMinor,
          quantity: c.item.quantity,
          discountMinor: c.item.discountMinor,
          taxCategory: c.taxCategory,
        })),
        input.orderDiscountMinor + promoDiscountMinor,
        defaultTaxRateBps,
        taxIncludedInPrice
      );

      const reqLoyaltyPoints = Math.max(0, Math.round(input.loyaltyPointsUsed || 0));
      const reqStoreCreditMinor = Math.max(0, Math.round(input.storeCreditUsedMinor || 0));
      const pointValueMinor = Math.max(0, Math.round(Number(settingData?.loyaltyPointValueMinor || 0)));
      const earnRateBps = Math.max(0, Math.round(Number(settingData?.loyaltyEarnRateBps || 0)));

      const cData = customerSnap && customerSnap.exists() ? customerSnap.data() : null;
      if (reqLoyaltyPoints > 0) {
        if (!cData) throw new Error('Select a customer to redeem loyalty points.');
        if (pointValueMinor <= 0) {
          throw new Error('Loyalty point redemption value is not configured in Settings.');
        }
        const availablePoints = Math.max(0, Number(cData.loyaltyPoints || 0));
        if (reqLoyaltyPoints > availablePoints) {
          throw new Error(`Customer only has ${availablePoints} loyalty points available.`);
        }
      }
      const loyaltyDiscountMinor = Math.min(
        orderTotals.totalMinor,
        reqLoyaltyPoints * pointValueMinor
      );
      const netAfterLoyalty = Math.max(0, orderTotals.totalMinor - loyaltyDiscountMinor);

      let appliedStoreCreditMinor = 0;
      if (reqStoreCreditMinor > 0) {
        if (!cData) throw new Error('Select a customer to pay with store credit.');
        const availableCredit = Math.max(0, Number(cData.storeCreditMinor || 0));
        if (reqStoreCreditMinor > availableCredit) {
          throw new Error('Requested store credit exceeds customer balance.');
        }
        appliedStoreCreditMinor = Math.min(netAfterLoyalty, reqStoreCreditMinor);
      }
      const netAfterStoreCredit = Math.max(0, netAfterLoyalty - appliedStoreCreditMinor);

      let appliedGiftCardMinor = 0;
      let validatedGiftCard: GiftCard | null = null;
      if (giftCardRef) {
        if (!giftCardSnap || !giftCardSnap.exists()) {
          throw new Error(`Gift card "${normalizedGiftCardCode}" was not found.`);
        }
        const gcData = giftCardSnap.data() as GiftCard;
        if (gcData.status !== 'active') {
          throw new Error(`Gift card "${gcData.code}" is ${gcData.status} and cannot be redeemed.`);
        }
        if (gcData.expiryDate && dateKey > gcData.expiryDate) {
          throw new Error(`Gift card "${gcData.code}" expired on ${gcData.expiryDate}.`);
        }
        const gcBal = Math.max(0, Math.round(gcData.currentBalanceMinor || 0));
        if (gcBal <= 0) {
          throw new Error(`Gift card "${gcData.code}" has a zero balance.`);
        }
        appliedGiftCardMinor = Math.min(netAfterStoreCredit, gcBal);
        validatedGiftCard = gcData;
      }
      const remainingDueMinor = Math.max(0, netAfterStoreCredit - appliedGiftCardMinor);

      const externalPayments = input.payments.filter(
        (p) => p.method !== 'store_credit' && p.amountMinor > 0
      );
      const externalTenderedMinor = externalPayments.reduce((s, p) => s + p.amountMinor, 0);
      const rawDiff = externalTenderedMinor - remainingDueMinor;

      let creditAddedMinor = 0;
      let changeMinor = 0;
      if (rawDiff < 0) {
        if (!input.allowCreditSale || !cData) {
          throw new Error(
            `Payment tendered (${externalTenderedMinor}) is less than grand total (${remainingDueMinor}).`
          );
        }
        creditAddedMinor = Math.abs(rawDiff);
        const prevCreditBal = Math.max(0, Number(cData.creditBalanceMinor || 0));
        const creditLimit = Math.max(0, Number(cData.creditLimitMinor || 0));
        if (
          (creditLimit === 0 || prevCreditBal + creditAddedMinor > creditLimit) &&
          !input.overrideApprovedBy
        ) {
          throw new Error(
            creditLimit === 0
              ? 'Customer credit limit is 0. Supervisor PIN override is required for credit sales.'
              : 'Customer credit limit exceeded. Supervisor PIN override is required.'
          );
        }
      } else {
        changeMinor = rawDiff;
      }

      const settledExternalMinor = Math.max(0, externalTenderedMinor - changeMinor);
      const totalTenderedMinor =
        externalTenderedMinor + appliedStoreCreditMinor + appliedGiftCardMinor;
      const loyaltyPointsEarned =
        cData && earnRateBps > 0 && pointValueMinor > 0
          ? Math.floor((settledExternalMinor * earnRateBps) / (10000 * pointValueMinor))
          : 0;

      if (sessionSnap && (!sessionSnap.exists() || sessionSnap.data().status !== 'open')) {
        throw new Error('Selected cash register session is not open.');
      }

      const txnNum = `TXN-${dateKey.replace(/-/g, '')}-${saleId.slice(-6).toUpperCase()}`;
      const tenderEntries: PosPaymentSplit[] = [
        ...externalPayments,
        ...(appliedStoreCreditMinor > 0
          ? [
              {
                method: 'store_credit' as const,
                amountMinor: appliedStoreCreditMinor,
                reference: 'STORE-CREDIT',
              },
            ]
          : []),
      ];

      let paymentMethod: PaymentMethod = 'cash';
      if (creditAddedMinor > 0 && tenderEntries.length === 0 && appliedGiftCardMinor === 0) {
        paymentMethod = 'credit';
      } else if (
        tenderEntries.length > 1 ||
        (creditAddedMinor > 0 && (tenderEntries.length > 0 || appliedGiftCardMinor > 0)) ||
        (appliedGiftCardMinor > 0 && tenderEntries.length > 0)
      ) {
        paymentMethod = 'split';
      } else if (tenderEntries.length === 1) {
        paymentMethod = tenderEntries[0].method;
      } else if (appliedGiftCardMinor > 0) {
        paymentMethod = 'store_credit';
      }

      const paymentBreakdown = buildNetPaymentBreakdown({
        tenderEntries,
        changeMinor,
        giftCardUsedMinor: appliedGiftCardMinor,
        giftCardCode: validatedGiftCard ? validatedGiftCard.code : undefined,
        creditBalanceMinor: creditAddedMinor,
      });

      const paymentStatus: Sale['paymentStatus'] =
        creditAddedMinor > 0
          ? tenderEntries.length > 0 || appliedGiftCardMinor > 0
            ? 'partial'
            : 'credit'
          : 'paid';

      // WRITES BEGIN
      tx.set(idempRef, {
        keyId: input.idempotencyKey,
        organizationId: input.organizationId,
        branchId: input.branchId,
        resourceType: 'sale',
        resourceId: saleId,
        createdAt: serverTimestamp(),
      });

      tx.set(
        doc(db, 'sales', saleId),
        cleanOptional({
          saleId,
          transactionNumber: txnNum,
          idempotencyKey: input.idempotencyKey,
          organizationId: input.organizationId,
          branchId: input.branchId,
          locationId: hasExplicitMultiLocations
            ? undefined
            : locData
              ? singleLocId
              : input.locationId?.trim() || undefined,
          locationName: resolvedLocationName,
          terminalId: input.terminalId?.trim() || undefined,
          cashierId: currentUser.uid,
          cashierName: input.cashierName,
          cashSessionId: input.cashSessionId,
          customerId: input.customerId,
          customerName: input.customerName,
          itemCount: Math.max(
            1,
            Math.round(input.items.reduce((s, i) => s + i.quantity, 0))
          ),
          subtotalMinor: orderTotals.subtotalMinor,
          discountMinor: orderTotals.discountMinor,
          taxMinor: orderTotals.taxMinor,
          totalMinor: orderTotals.totalMinor,
          cogsMinor: orderTotals.cogsMinor,
          amountTenderedMinor: totalTenderedMinor,
          changeMinor,
          priceTier,
          loyaltyPointsEarned,
          loyaltyPointsUsed: reqLoyaltyPoints > 0 ? reqLoyaltyPoints : undefined,
          loyaltyDiscountMinor: loyaltyDiscountMinor > 0 ? loyaltyDiscountMinor : undefined,
          storeCreditUsedMinor: appliedStoreCreditMinor > 0 ? appliedStoreCreditMinor : undefined,
          creditBalanceMinor: creditAddedMinor > 0 ? creditAddedMinor : undefined,
          promoCode: validatedPromo ? validatedPromo.code : undefined,
          promoDiscountMinor: promoDiscountMinor > 0 ? promoDiscountMinor : undefined,
          giftCardCode: validatedGiftCard ? validatedGiftCard.code : undefined,
          giftCardUsedMinor: appliedGiftCardMinor > 0 ? appliedGiftCardMinor : undefined,
          quotationId: input.quotationId || undefined,
          overrideApprovedBy: input.overrideApprovedBy?.trim() || undefined,
          paymentMethod,
          paymentBreakdown: paymentBreakdown.length > 0 ? paymentBreakdown : undefined,
          paymentStatus,
          saleStatus: 'completed',
          ...(input.orderType ? { orderType: input.orderType } : {}),
          ...(input.tableNumber?.trim() ? { tableNumber: input.tableNumber.trim().slice(0, 40) } : {}),
          ...(input.orderNote?.trim() ? { orderNote: input.orderNote.trim().slice(0, 300) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      const builtItems: SaleItem[] = [];
      const ledgerMutations: LedgerMutationInput[] = [];

      for (let i = 0; i < calcInputs.length; i++) {
        const entry = calcInputs[i];
        const batchAllocs = lineBatchAllocations[i] || [];
        const lineCalc = calculateLineAmounts(
          {
            unitPriceMinor: entry.unitPriceMinor,
            costPriceMinor: entry.costPriceMinor,
            quantity: entry.item.quantity,
            discountMinor: entry.item.discountMinor,
            taxCategory: entry.taxCategory,
          },
          defaultTaxRateBps,
          taxIncludedInPrice
        );
        const itemId = makeId('si');
        const saleItem: SaleItem = {
          itemId,
          saleId,
          organizationId: input.organizationId,
          branchId: input.branchId,
          ...(entry.lineLocData ? { locationId: entry.lineLocId } : {}),
          productId: entry.prod.productId,
          productName: entry.prod.name,
          sku: entry.prod.sku,
          unitCode: entry.unitConfig.unitCode,
          unitName: entry.unitConfig.unitName,
          conversionFactor: entry.unitConfig.conversionFactor,
          baseQuantity: entry.baseQuantity,
          quantity: roundStockQty(entry.item.quantity),
          returnedQuantity: 0,
          unitPriceMinor: entry.unitPriceMinor,
          costPriceMinor: entry.costPriceMinor,
          discountMinor: lineCalc.discountMinor,
          taxMinor: lineCalc.taxMinor,
          lineTotalMinor: lineCalc.lineTotalMinor,
          ...(batchAllocs.length > 0 ? { batchAllocations: batchAllocs } : {}),
          ...(entry.item.itemNote?.trim() ? { itemNote: entry.item.itemNote.trim().slice(0, 240) } : {}),
          ...(entry.item.prepLocationId?.trim() ? { prepLocationId: entry.item.prepLocationId.trim().slice(0, 128) } : {}),
        };
        builtItems.push(saleItem);

        tx.set(doc(db, 'sales', saleId, 'items', itemId), cleanOptional({ ...saleItem }));

        if (entry.saleBom) {
          const yieldQty = Math.max(0.0001, entry.saleBom.batchYieldQuantity || 1);
          for (const comp of entry.saleBom.components) {
            const compQty = roundStockQty(
              (computeBomComponentBaseQty(comp, 1) * entry.baseQuantity) / yieldQty
            );
            const compInvSnap = invSnapByKey.get(`${input.branchId}_${comp.productId}`);
            const compAvail = compInvSnap?.exists()
              ? Number(compInvSnap.data()?.quantityAvailable || 0)
              : 0;
            if (comp.isOptional && compAvail < compQty) continue;
            ledgerMutations.push({
              branchId: input.branchId,
              locationId: entry.lineLocId,
              locationName: entry.lineLocName,
              productId: comp.productId,
              productName: comp.productName,
              movementType: 'bom_consumption',
              baseDelta: -compQty,
              enteredQuantity: roundStockQty(
                (comp.quantityPerUnit * entry.baseQuantity) / yieldQty
              ),
              enteredUnit: comp.unitCode || 'PCS',
              conversionFactor: comp.conversionFactor || 1,
              referenceType: 'sale',
              referenceId: saleId,
              referenceNumber: txnNum,
              reason: `POS Recipe (${entry.prod.name}) · Sale ${txnNum}`,
            });
          }
        } else if (entry.isBundleComponents && entry.prod.bundleItems) {
          for (const bItem of entry.prod.bundleItems) {
            const compQty = roundStockQty(
              entry.item.quantity * bItem.quantity * (bItem.conversionFactor || 1)
            );
            ledgerMutations.push({
              branchId: input.branchId,
              locationId: entry.lineLocId,
              locationName: entry.lineLocName,
              productId: bItem.productId,
              productName: bItem.productName,
              movementType: 'bundle_consumption',
              baseDelta: -compQty,
              enteredQuantity: roundStockQty(entry.item.quantity * bItem.quantity),
              enteredUnit: bItem.unitCode,
              conversionFactor: bItem.conversionFactor || 1,
              referenceType: 'sale',
              referenceId: saleId,
              referenceNumber: txnNum,
              reason: `Bundle "${entry.prod.name}" · Sale ${txnNum}`,
            });
          }
        } else if (entry.normProd.trackInventory) {
          const fefoNote =
            batchAllocs.length > 0
              ? ` · FEFO: ${batchAllocs.map((b) => b.batchNumber).join(', ')}`
              : '';
          ledgerMutations.push({
            branchId: input.branchId,
            locationId: entry.lineLocId,
            locationName: entry.lineLocName,
            productId: entry.prod.productId,
            productName: entry.prod.name,
            movementType: 'sale',
            baseDelta: -entry.baseQuantity,
            enteredQuantity: roundStockQty(entry.item.quantity),
            enteredUnit: entry.unitConfig.unitCode,
            baseUnit: entry.normProd.baseUnit,
            conversionFactor: entry.unitConfig.conversionFactor,
            unitCostMinor: Math.round(entry.costPriceMinor / entry.unitConfig.conversionFactor),
            referenceType: 'sale',
            referenceId: saleId,
            referenceNumber: txnNum,
            reason: `POS Sale ${txnNum} (${entry.item.quantity} ${entry.unitConfig.unitCode}${entry.lineLocName ? ` @ ${entry.lineLocName}` : ''}${fefoNote})`.slice(0, 300),
          });
        }
      }

      if (ledgerMutations.length > 0) {
        const allowNegativeSingleLoc =
          !hasExplicitMultiLocations && distinctLocationIds.some((lid) => isNegativeAllowedForLoc(lid));
        const ledgerResult = applyStockLedgerMutationsInTx({
          tx,
          organizationId: input.organizationId,
          performedBy: currentUser.uid,
          allowNegativeInventory: Boolean(org.allowNegativeInventory) || allowNegativeSingleLoc,
          invSnapByKey,
          prodSnapById,
          locInvSnapByKey,
          locationSnapById,
          mutations: ledgerMutations,
        });
        if (lowStockNotificationsEnabled) {
          for (const alert of ledgerResult.lowStockAlerts) {
            lowStockAlertsTriggered.push({
              productName: alert.productName,
              newQty: alert.newQty,
              threshold: alert.threshold,
            });
          }
        }
      }

      // Deduplicate final batch updates when multiple cart lines consume from the same batch
      const latestBatchRemById = new Map<string, number>();
      for (const bd of batchDeductionQueue) {
        latestBatchRemById.set(bd.batchId, bd.quantityRemaining);
      }
      for (const [batchId, qtyRem] of latestBatchRemById.entries()) {
        const cleanRem = Math.max(0, roundStockQty(qtyRem));
        tx.update(doc(db, 'stockBatches', batchId), {
          quantityRemaining: cleanRem,
          status: cleanRem <= 0 ? 'depleted' : 'active',
          updatedAt: serverTimestamp(),
        });
      }

      if (promoRef && validatedPromo) {
        tx.update(promoRef, {
          usedCount: Math.max(0, Math.round(validatedPromo.usedCount || 0)) + 1,
          updatedAt: serverTimestamp(),
        });
      }

      if (giftCardRef && validatedGiftCard && appliedGiftCardMinor > 0) {
        const nextGcBal = Math.max(
          0,
          Math.round(validatedGiftCard.currentBalanceMinor || 0) - appliedGiftCardMinor
        );
        tx.update(giftCardRef, {
          currentBalanceMinor: nextGcBal,
          status: nextGcBal <= 0 ? 'depleted' : 'active',
          lastUsedAt: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        });
      }

      if (quotationRef && quotationSnap && quotationSnap.exists()) {
        tx.update(quotationRef, {
          status: 'converted',
          convertedSaleId: saleId,
          updatedAt: serverTimestamp(),
        });
      }

      // Payments breakdown (net cash after change for cash component)
      let remainingChange = changeMinor;
      let cashReceivedNetMinor = 0;
      for (const p of tenderEntries) {
        const paymentId = makeId('pay');
        let netAmount = p.amountMinor;
        if (p.method === 'cash' && remainingChange > 0) {
          const deduction = Math.min(netAmount, remainingChange);
          netAmount -= deduction;
          remainingChange -= deduction;
        }
        if (p.method === 'cash') {
          cashReceivedNetMinor += netAmount;
        }
        tx.set(
          doc(db, 'payments', paymentId),
          cleanOptional({
            paymentId,
            organizationId: input.organizationId,
            branchId: input.branchId,
            saleId,
            method: p.method,
            amountMinor: netAmount,
            reference: p.reference,
            status:
              p.method === 'cash' || p.method === 'store_credit'
                ? 'settled'
                : 'manual_unintegrated',
            createdAt: serverTimestamp(),
          })
        );
      }

      if (sessionSnap && sessionSnap.exists() && cashReceivedNetMinor > 0 && sessionRef) {
        const sData = sessionSnap.data();
        const nextCashSales = Number(sData.cashSalesMinor || 0) + cashReceivedNetMinor;
        const nextExpected = Number(sData.expectedClosingBalanceMinor || 0) + cashReceivedNetMinor;
        tx.update(sessionRef, {
          cashSalesMinor: nextCashSales,
          expectedClosingBalanceMinor: nextExpected,
          updatedAt: serverTimestamp(),
        });
        const csTxId = makeId('cstx');
        tx.set(doc(db, 'cashSessions', input.cashSessionId!, 'transactions', csTxId), {
          transactionId: csTxId,
          sessionId: input.cashSessionId!,
          organizationId: input.organizationId,
          branchId: input.branchId,
          type: 'sale',
          amountMinor: cashReceivedNetMinor,
          notes: `Cash sale ${txnNum}`,
          referenceId: saleId,
          performedBy: currentUser.uid,
          createdAt: serverTimestamp(),
        });
      }

      if (customerSnap && customerSnap.exists() && customerRef) {
        const nextPoints = Math.max(
          0,
          Number(customerSnap.data().loyaltyPoints || 0) - reqLoyaltyPoints + loyaltyPointsEarned
        );
        const nextStoreCredit = Math.max(
          0,
          Number(customerSnap.data().storeCreditMinor || 0) - appliedStoreCreditMinor
        );
        const nextCreditBalance = Math.max(
          0,
          Number(customerSnap.data().creditBalanceMinor || 0) + creditAddedMinor
        );
        tx.update(customerRef, {
          totalPurchasesMinor:
            Number(customerSnap.data().totalPurchasesMinor || 0) + orderTotals.totalMinor,
          transactionCount: Number(customerSnap.data().transactionCount || 0) + 1,
          loyaltyPoints: nextPoints,
          storeCreditMinor: nextStoreCredit,
          creditBalanceMinor: nextCreditBalance,
          updatedAt: serverTimestamp(),
        });
      }

      if (summarySnap.exists()) {
        const prev = summarySnap.data();
        tx.update(summaryRef, {
          salesCount: Number(prev.salesCount || 0) + 1,
          revenueMinor: Number(prev.revenueMinor || 0) + netAfterLoyalty,
          cogsMinor: Number(prev.cogsMinor || 0) + orderTotals.cogsMinor,
          discountsMinor:
            Number(prev.discountsMinor || 0) + orderTotals.discountMinor + loyaltyDiscountMinor,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(summaryRef, {
          summaryId,
          organizationId: input.organizationId,
          branchId: input.branchId,
          dateKey,
          salesCount: 1,
          revenueMinor: netAfterLoyalty,
          cogsMinor: orderTotals.cogsMinor,
          discountsMinor: orderTotals.discountMinor + loyaltyDiscountMinor,
          refundsMinor: 0,
          expensesMinor: 0,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        saleId,
        transactionNumber: txnNum,
        subtotalMinor: orderTotals.subtotalMinor,
        discountMinor: orderTotals.discountMinor,
        taxMinor: orderTotals.taxMinor,
        totalMinor: orderTotals.totalMinor,
        amountTenderedMinor: totalTenderedMinor,
        changeMinor,
        priceTier,
        loyaltyPointsEarned,
        loyaltyPointsUsed: reqLoyaltyPoints,
        loyaltyDiscountMinor,
        storeCreditUsedMinor: appliedStoreCreditMinor,
        promoCode: validatedPromo ? validatedPromo.code : undefined,
        promoDiscountMinor: promoDiscountMinor > 0 ? promoDiscountMinor : undefined,
        giftCardCode: validatedGiftCard ? validatedGiftCard.code : undefined,
        giftCardUsedMinor: appliedGiftCardMinor > 0 ? appliedGiftCardMinor : undefined,
        quotationId: input.quotationId || undefined,
        creditBalanceMinor: creditAddedMinor,
        overrideApprovedBy: input.overrideApprovedBy,
        paymentBreakdown,
        items: builtItems,
      };
    });

    // Best-effort backend verification log + audit log
    void apiRequest('/api/pos/verify-checkout', {
      method: 'POST',
      body: JSON.stringify({
        organizationId: input.organizationId,
        branchId: input.branchId,
        locationId: input.locationId,
        locationName: input.locationName,
        defaultTaxRateBps: resolvedTaxRateBps,
        taxIncludedInPrice: resolvedTaxIncludedInPrice,
        orderDiscountMinor: input.orderDiscountMinor + (resultData.promoDiscountMinor || 0),
        loyaltyDiscountMinor: resultData.loyaltyDiscountMinor || 0,
        storeCreditUsedMinor:
          (resultData.storeCreditUsedMinor || 0) + (resultData.giftCardUsedMinor || 0),
        allowCreditSale: Boolean(input.allowCreditSale),
        items: resultData.items.map((i, idx) => ({
          productId: i.productId,
          quantity: i.quantity,
          unitPriceMinor: i.unitPriceMinor,
          costPriceMinor: i.costPriceMinor,
          discountMinor: i.discountMinor,
          taxCategory: resolvedTaxCategories[idx] || 'standard',
        })),
        payments: input.payments,
      }),
    }).catch(() => {});

    try {
      if (lowStockNotificationsEnabled && lowStockAlertsTriggered.length > 0) {
        const preview = lowStockAlertsTriggered
          .slice(0, 3)
          .map((a) => `${a.productName} (${a.newQty}/${a.threshold})`)
          .join(', ');
        void createNotification({
          organizationId: input.organizationId,
          branchId: input.branchId,
          type: 'low_stock',
          title:
            lowStockAlertsTriggered.length === 1
              ? `Low Stock Alert: ${lowStockAlertsTriggered[0].productName}`
              : `Low Stock Alert: ${lowStockAlertsTriggered.length} Products Below Threshold`,
          message: `${preview}${lowStockAlertsTriggered.length > 3 ? ` +${lowStockAlertsTriggered.length - 3} more` : ''} after sale ${resultData.transactionNumber}.`,
        });
      }

      void recordAuditLog({
        organizationId: input.organizationId,
        branchId: input.branchId,
        action: resultData.overrideApprovedBy ? 'sale.create_with_override' : 'sale.create',
        resourceType: 'sale',
        resourceId: saleId,
        details: `Completed POS Sale ${resultData.transactionNumber} (${resultData.priceTier || 'retail'}) totalMinor=${resultData.totalMinor}${resultData.promoCode ? ` promo=${resultData.promoCode}` : ''}${resultData.giftCardCode ? ` giftCard=${resultData.giftCardCode}` : ''}${resultData.quotationId ? ` quote=${resultData.quotationId}` : ''}${resultData.creditBalanceMinor ? ` credit=${resultData.creditBalanceMinor}` : ''}${resultData.overrideApprovedBy ? ` overrideBy=${resultData.overrideApprovedBy}` : ''}`,
      });
    } catch {
      // Sale transaction already committed; ignore post-commit logging errors
    }

    return resultData;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Insufficient') ||
        error.message.includes('Duplicate transaction') ||
        error.message.includes('No inventory record') ||
        error.message.includes('Payment tendered') ||
        error.message.includes('cash register session') ||
        error.message.includes('loyalty points') ||
        error.message.includes('store credit') ||
        error.message.includes('credit limit') ||
        error.message.includes('non-sellable') ||
        error.message.includes('Promo') ||
        error.message.includes('Gift card') ||
        error.message.includes('Minimum selling quantity') ||
        error.message.includes('location'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, salePath);
  }
}

export async function fetchSaleItems(
  saleId: string,
  organizationId: string
): Promise<SaleItem[]> {
  const path = `sales/${saleId}/items`;
  try {
    const snap = await getDocs(
      query(collection(db, 'sales', saleId, 'items'), where('organizationId', '==', organizationId))
    );
    return snap.docs.map((d) => d.data() as SaleItem);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchSalePayments(
  saleId: string,
  organizationId: string
): Promise<PaymentRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'payments'),
        where('organizationId', '==', organizationId),
        where('saleId', '==', saleId)
      )
    );
    return snap.docs.map((d) => d.data() as PaymentRecord);
  } catch {
    return [];
  }
}

export async function fetchRefundItems(
  refundId: string,
  organizationId: string
): Promise<RefundItem[]> {
  const path = `refunds/${refundId}/items`;
  try {
    const snap = await getDocs(
      query(collection(db, 'refunds', refundId, 'items'), where('organizationId', '==', organizationId))
    );
    return snap.docs.map((d) => d.data() as RefundItem);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createRefundRequest(params: {
  organizationId: string;
  branchId: string;
  restockLocationId?: string;
  restockLocationName?: string;
  sale: Sale;
  reason: string;
  refundMethod: RefundMethod;
  items: Array<{
    saleItem: SaleItem;
    returnQuantity: number;
    condition: 'restock' | 'damaged';
  }>;
}): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  if (params.items.length === 0) throw new Error('Select at least one item to return.');

  const refundId = makeId('ref');
  const refundNumber = `REF-${getDateKey().replace(/-/g, '')}-${refundId.slice(-5).toUpperCase()}`;
  const path = `refunds/${refundId}`;

  let refundTotalMinor = 0;
  for (const entry of params.items) {
    const remainingReturnable = entry.saleItem.quantity - (entry.saleItem.returnedQuantity || 0);
    if (entry.returnQuantity <= 0 || entry.returnQuantity > remainingReturnable) {
      throw new Error(
        `Cannot return ${entry.returnQuantity} of "${entry.saleItem.productName}". Remaining returnable: ${remainingReturnable}.`
      );
    }
    const perUnitMinor = Math.round(entry.saleItem.lineTotalMinor / entry.saleItem.quantity);
    refundTotalMinor += perUnitMinor * entry.returnQuantity;
  }

  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'refunds', refundId),
      cleanOptional({
        refundId,
        refundNumber,
        organizationId: params.organizationId,
        branchId: params.branchId,
        restockLocationId:
          params.restockLocationId?.trim() || params.sale.locationId || undefined,
        restockLocationName:
          params.restockLocationName?.trim().slice(0, 160) ||
          params.sale.locationName ||
          undefined,
        saleId: params.sale.saleId,
        transactionNumber: params.sale.transactionNumber,
        reason: params.reason.trim(),
        refundTotalMinor,
        refundMethod: params.refundMethod,
        status: 'pending',
        requestedBy: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    for (const entry of params.items) {
      const itemId = makeId('ri');
      const perUnitMinor = Math.round(entry.saleItem.lineTotalMinor / entry.saleItem.quantity);
      batch.set(doc(db, 'refunds', refundId, 'items', itemId), {
        itemId,
        refundId,
        organizationId: params.organizationId,
        branchId: params.branchId,
        saleItemId: entry.saleItem.itemId,
        productId: entry.saleItem.productId,
        productName: entry.saleItem.productName,
        quantity: entry.returnQuantity,
        condition: entry.condition,
        refundAmountMinor: perUnitMinor * entry.returnQuantity,
      });
    }
    await batch.commit();

    void createNotification({
      organizationId: params.organizationId,
      branchId: params.branchId,
      type: 'refund_request',
      title: `Refund Approval Requested: ${refundNumber}`,
      message: `Refund for sale ${params.sale.transactionNumber} requires supervisor approval.`,
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: 'refund.request',
      resourceType: 'refund',
      resourceId: refundId,
      details: `Requested refund ${refundNumber} on sale ${params.sale.transactionNumber}`,
    });

    return refundId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function processRefundDecision(params: {
  refundId: string;
  organizationId: string;
  branchId: string;
  decision: 'approve' | 'reject';
  restockLocationId?: string;
  restockLocationName?: string;
  activeCashSessionId?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Authentication required.');
  const path = `refunds/${params.refundId}`;

  const refundItems = await fetchRefundItems(params.refundId, params.organizationId);
  const dateKey = getDateKey();
  const summaryId = `${params.branchId}_${dateKey}`;

  try {
    await runTransaction(db, async (tx) => {
      const refundRef = doc(db, 'refunds', params.refundId);
      const refundSnap = await tx.get(refundRef);
      if (!refundSnap.exists()) throw new Error('Refund request not found.');
      const refundData = refundSnap.data();
      if (refundData.status !== 'pending') {
        throw new Error('This refund has already been processed.');
      }

      if (params.decision === 'reject') {
        tx.update(refundRef, {
          status: 'rejected',
          approvedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        return;
      }

      const resolvedRestockLocId =
        params.restockLocationId?.trim() ||
        (typeof refundData.restockLocationId === 'string' && refundData.restockLocationId.trim()) ||
        getDefaultLocationId(params.branchId);

      const saleRef = doc(db, 'sales', refundData.saleId);
      const restockLocRef = doc(db, 'inventoryLocations', resolvedRestockLocId);
      const saleItemRefs = refundItems.map((ri) =>
        doc(db, 'sales', refundData.saleId, 'items', ri.saleItemId)
      );
      const invRefs = refundItems.map((ri) =>
        doc(db, 'branchInventory', `${params.branchId}_${ri.productId}`)
      );
      const locInvRefs = refundItems.map((ri) =>
        doc(db, 'locationInventory', getLocationInventoryDocId(resolvedRestockLocId, ri.productId))
      );
      const sessionRef =
        refundData.refundMethod === 'cash' && params.activeCashSessionId
          ? doc(db, 'cashSessions', params.activeCashSessionId)
          : null;
      const summaryRef = doc(db, 'branchDailySummaries', summaryId);

      const [saleSnap, restockLocSnap, sessionSnap, summarySnap, ...otherSnaps] = await Promise.all([
        tx.get(saleRef),
        tx.get(restockLocRef),
        sessionRef ? tx.get(sessionRef) : Promise.resolve(null),
        tx.get(summaryRef),
        ...saleItemRefs.map((r) => tx.get(r)),
        ...invRefs.map((r) => tx.get(r)),
        ...locInvRefs.map((r) => tx.get(r)),
      ]);

      if (!saleSnap.exists()) throw new Error('Original sale not found.');
      const saleCustomerId =
        typeof saleSnap.data().customerId === 'string' && saleSnap.data().customerId
          ? String(saleSnap.data().customerId)
          : null;
      const customerRef = saleCustomerId ? doc(db, 'customers', saleCustomerId) : null;
      const customerSnap = customerRef ? await tx.get(customerRef) : null;

      if (refundData.refundMethod === 'store_credit' && (!customerSnap || !customerSnap.exists())) {
        throw new Error('Store credit refunds require a registered customer attached to the original sale.');
      }

      const restockLocData = restockLocSnap.exists()
        ? (restockLocSnap.data() as InventoryLocation)
        : null;
      const resolvedRestockLocName =
        params.restockLocationName?.trim().slice(0, 160) ||
        restockLocData?.name?.slice(0, 160) ||
        (typeof refundData.restockLocationName === 'string'
          ? refundData.restockLocationName
          : undefined);

      const saleItemSnaps = otherSnaps.slice(0, refundItems.length);
      const invSnaps = otherSnaps.slice(refundItems.length, refundItems.length * 2);
      const locInvSnaps = otherSnaps.slice(refundItems.length * 2);

      // For multi-location sales without an explicit restock location override, restock each item
      // back to the exact location it was sold from (saleItem.locationId).
      const explicitRestockOverride = Boolean(params.restockLocationId?.trim());
      const itemRestockLocIds = refundItems.map((_ri, i) => {
        if (explicitRestockOverride) return resolvedRestockLocId;
        const si = saleItemSnaps[i].exists() ? (saleItemSnaps[i].data() as SaleItem) : null;
        return si?.locationId?.trim() || resolvedRestockLocId;
      });
      const extraLocIds = Array.from(
        new Set(itemRestockLocIds.filter((lid) => lid !== resolvedRestockLocId))
      );
      const extraLocSnaps =
        extraLocIds.length > 0
          ? await Promise.all(extraLocIds.map((lid) => tx.get(doc(db, 'inventoryLocations', lid))))
          : [];
      const extraLocDataById = new Map<string, InventoryLocation>();
      extraLocIds.forEach((lid, idx) => {
        if (extraLocSnaps[idx].exists()) {
          extraLocDataById.set(lid, extraLocSnaps[idx].data() as InventoryLocation);
        }
      });
      const extraLocInvSnaps = await Promise.all(
        refundItems.map((ri, i) => {
          const itemLocId = itemRestockLocIds[i];
          if (itemLocId === resolvedRestockLocId) return Promise.resolve(locInvSnaps[i]);
          return tx.get(doc(db, 'locationInventory', getLocationInventoryDocId(itemLocId, ri.productId)));
        })
      );

      for (let i = 0; i < refundItems.length; i++) {
        const ri = refundItems[i];
        const siSnap = saleItemSnaps[i];
        const invSnap = invSnaps[i];
        const itemLocId = itemRestockLocIds[i];
        const itemLocData =
          itemLocId === resolvedRestockLocId
            ? restockLocData
            : extraLocDataById.get(itemLocId) || restockLocData;
        const itemLocName =
          itemLocId === resolvedRestockLocId
            ? resolvedRestockLocName
            : itemLocData?.name?.slice(0, 160) || resolvedRestockLocName;
        const itemLocInvRef =
          itemLocId === resolvedRestockLocId
            ? locInvRefs[i]
            : doc(db, 'locationInventory', getLocationInventoryDocId(itemLocId, ri.productId));
        const locInvSnap = extraLocInvSnaps[i];
        if (!siSnap.exists()) throw new Error(`Sale line item missing for ${ri.productName}`);
        const si = siSnap.data() as SaleItem;
        const remaining = roundStockQty(si.quantity - (si.returnedQuantity || 0));
        if (ri.quantity > remaining) {
          throw new Error(`Return quantity exceeds remaining returnable quantity for ${ri.productName}.`);
        }

        tx.update(saleItemRefs[i], {
          returnedQuantity: roundStockQty((si.returnedQuantity || 0) + ri.quantity),
        });

        const convFactor = si.conversionFactor && si.conversionFactor > 0 ? si.conversionFactor : 1;
        const baseRestoreQty = roundStockQty(ri.quantity * convFactor);
        const prevQty = invSnap.exists() ? roundStockQty(Number(invSnap.data().quantityAvailable || 0)) : 0;
        const newQty = ri.condition === 'restock' ? roundStockQty(prevQty + baseRestoreQty) : prevQty;

        if (ri.condition === 'restock' && invSnap.exists()) {
          tx.update(invRefs[i], {
            quantityAvailable: newQty,
            updatedAt: serverTimestamp(),
          });
        }

        let prevLocQty = prevQty;
        let newLocQty = newQty;
        if (itemLocData) {
          prevLocQty = locInvSnap.exists()
            ? roundStockQty(Number(locInvSnap.data().quantityOnHand || 0))
            : 0;
          newLocQty =
            ri.condition === 'restock' ? roundStockQty(prevLocQty + baseRestoreQty) : prevLocQty;
          if (ri.condition === 'restock') {
            if (locInvSnap.exists()) {
              const reservedQty = Math.max(
                0,
                roundStockQty(Number(locInvSnap.data().reservedQuantity || 0))
              );
              tx.update(itemLocInvRef, {
                quantityOnHand: newLocQty,
                availableQuantity: roundStockQty(newLocQty - reservedQty),
                updatedAt: serverTimestamp(),
              });
            } else {
              tx.set(
                itemLocInvRef,
                cleanOptional({
                  locationInventoryId: getLocationInventoryDocId(itemLocId, ri.productId),
                  organizationId: params.organizationId,
                  branchId: params.branchId,
                  locationId: itemLocId,
                  productId: ri.productId,
                  sku: si.sku || undefined,
                  quantityOnHand: newLocQty,
                  reservedQuantity: 0,
                  availableQuantity: newLocQty,
                  damagedQuantity: 0,
                  inTransitQuantity: 0,
                  expiredQuantity: 0,
                  reorderLevel: Number(invSnap.data()?.reorderLevel ?? 5),
                  costPriceMinor: Number(invSnap.data()?.costPriceMinor ?? si.costPriceMinor ?? 0),
                  sellingPriceMinor: Number(
                    invSnap.data()?.sellingPriceMinor ?? si.unitPriceMinor ?? 0
                  ),
                  updatedAt: serverTimestamp(),
                })
              );
            }
          }
        }

        const movementId = makeId('mov');
        tx.set(
          doc(db, 'stockMovements', movementId),
          cleanOptional({
            movementId,
            organizationId: params.organizationId,
            branchId: params.branchId,
            locationId: itemLocData ? itemLocId : undefined,
            locationName: itemLocName,
            destinationLocationId:
              ri.condition === 'restock' && itemLocData ? itemLocId : undefined,
            productId: ri.productId,
            movementType: ri.condition === 'restock' ? 'refund_restock' : 'refund_damaged',
            quantity: ri.condition === 'restock' ? baseRestoreQty : 0,
            previousQuantity: itemLocData ? prevLocQty : prevQty,
            newQuantity: itemLocData ? newLocQty : newQty,
            enteredQuantity: roundStockQty(ri.quantity),
            enteredUnit: si.unitCode,
            conversionFactor: convFactor,
            referenceType: 'refund',
            referenceId: params.refundId,
            referenceNumber: refundData.refundNumber,
            reason: `Refund ${refundData.refundNumber} (${ri.condition})${itemLocName ? ` @ ${itemLocName}` : ''}`,
            status: 'posted',
            performedBy: currentUser.uid,
            createdAt: serverTimestamp(),
          })
        );
      }

      const saleTotal = Number(saleSnap.data().totalMinor || 0);
      const isFullRefund = Number(refundData.refundTotalMinor || 0) >= saleTotal;
      tx.update(saleRef, {
        saleStatus: isFullRefund ? 'refunded' : 'partially_refunded',
        paymentStatus: isFullRefund ? 'refunded' : 'paid',
        updatedAt: serverTimestamp(),
      });

      tx.update(
        refundRef,
        cleanOptional({
          status: 'processed',
          approvedBy: currentUser.uid,
          restockLocationId: restockLocData ? resolvedRestockLocId : undefined,
          restockLocationName: resolvedRestockLocName,
          updatedAt: serverTimestamp(),
        })
      );

      if (refundData.refundMethod === 'store_credit' && customerSnap && customerSnap.exists() && customerRef) {
        const refundAmt = Number(refundData.refundTotalMinor || 0);
        tx.update(customerRef, {
          storeCreditMinor: Number(customerSnap.data().storeCreditMinor || 0) + refundAmt,
          updatedAt: serverTimestamp(),
        });
      }

      if (sessionSnap && sessionSnap.exists() && sessionSnap.data().status === 'open' && sessionRef) {
        const sData = sessionSnap.data();
        const refundAmt = Number(refundData.refundTotalMinor || 0);
        tx.update(sessionRef, {
          cashRefundsMinor: Number(sData.cashRefundsMinor || 0) + refundAmt,
          expectedClosingBalanceMinor: Number(sData.expectedClosingBalanceMinor || 0) - refundAmt,
          updatedAt: serverTimestamp(),
        });
      }

      if (summarySnap.exists()) {
        const prev = summarySnap.data();
        tx.update(summaryRef, {
          refundsMinor: Number(prev.refundsMinor || 0) + Number(refundData.refundTotalMinor || 0),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(summaryRef, {
          summaryId,
          organizationId: params.organizationId,
          branchId: params.branchId,
          dateKey,
          salesCount: 0,
          revenueMinor: 0,
          cogsMinor: 0,
          discountsMinor: 0,
          refundsMinor: Number(refundData.refundTotalMinor || 0),
          expensesMinor: 0,
          updatedAt: serverTimestamp(),
        });
      }
    });

    void recordAuditLog({
      organizationId: params.organizationId,
      branchId: params.branchId,
      action: `refund.${params.decision}`,
      resourceType: 'refund',
      resourceId: params.refundId,
      details: `Refund ${params.refundId} ${params.decision}ed by ${currentUser.uid}`,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Return quantity exceeds')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function downloadReceiptPdf(params: {
  organization: Organization;
  branch?: Branch | null;
  settings?: SystemSettings | null;
  sale: Sale;
  items: SaleItem[];
  paperSize?: 'thermal_80' | 'thermal_58' | 'a4_portrait';
  showPlatformAttribution?: boolean;
}): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const mode = params.paperSize || 'thermal_80';
  const sym = params.organization.currencySymbol || 'GH₵';
  const rf = resolveReceiptFields(params.settings);
  const taxInclusive = Boolean(params.settings?.taxIncludedInPrice);
  const taxTitle = `${params.organization.taxLabel || 'VAT'}${taxInclusive ? ' Incl.' : ''}`;
  const formattedTaxDisplay = formatTaxDisplayValue({
    taxMinor: params.sale.taxMinor,
    currencySymbol: sym,
    defaultTaxRateBps: params.organization.defaultTaxRateBps,
    taxDisplayMode: params.settings?.taxDisplayMode,
  });
  const logoSrc = params.organization.logoUrl?.trim();
  const isDataLogo =
    typeof logoSrc === 'string' && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(logoSrc);
  const dataLogoFmt =
    logoSrc && /image\/(jpeg|jpg)/i.test(logoSrc)
      ? 'JPEG'
      : logoSrc && /image\/webp/i.test(logoSrc)
        ? 'WEBP'
        : 'PNG';

  if (mode === 'a4_portrait') {
    const docPdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
    const pageW = docPdf.internal.pageSize.getWidth();
    const margin = 44;
    let y = 48;

    if (rf.logo && isDataLogo && logoSrc) {
      try {
        docPdf.addImage(logoSrc, dataLogoFmt, pageW / 2 - 22, y - 14, 44, 44);
        y += 42;
      } catch {
        // Ignore invalid image dimensions
      }
    }

    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(16);
    docPdf.text(params.organization.businessName, pageW / 2, y, { align: 'center' });
    y += 16;

    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(10);
    if (rf.branchInfo && params.branch) {
      docPdf.text(`${params.branch.branchName} (${params.branch.branchCode})`, pageW / 2, y, {
        align: 'center',
      });
      y += 13;
      if (params.branch.address) {
        docPdf.text(params.branch.address, pageW / 2, y, { align: 'center' });
        y += 13;
      }
      if (params.branch.contactNumber) {
        docPdf.text(`Tel: ${params.branch.contactNumber}`, pageW / 2, y, { align: 'center' });
        y += 13;
      }
    }
    if (rf.receiptHeader && params.settings?.receiptHeader) {
      docPdf.text(params.settings.receiptHeader, pageW / 2, y, { align: 'center' });
      y += 16;
    }

    docPdf.setDrawColor(203, 213, 225);
    docPdf.line(margin, y, pageW - margin, y);
    y += 18;

    docPdf.setFontSize(10);
    docPdf.text(`Receipt No: ${params.sale.transactionNumber}`, margin, y);
    if (rf.cashier) {
      docPdf.text(`Cashier: ${params.sale.cashierName || 'Staff'}`, pageW - margin, y, {
        align: 'right',
      });
    }
    y += 15;
    if (rf.date || rf.customer) {
      if (rf.date) {
        docPdf.text(`Date: ${formatDateTime(params.sale.createdAt)}`, margin, y);
      }
      if (rf.customer) {
        docPdf.text(
          `Customer: ${params.sale.customerName || 'Walk-in Customer'}`,
          rf.date ? pageW - margin : margin,
          y,
          rf.date ? { align: 'right' } : undefined
        );
      }
      y += 15;
    }
    if (rf.paymentMethod) {
      const paymentSummary = formatSalePaymentSummary(params.sale, undefined, {
        uppercase: true,
        includeSplitPrefix: true,
      });
      docPdf.text(`Payment: ${paymentSummary}`, margin, y);
      y += 14;
      const breakdown = getSalePaymentBreakdown(params.sale);
      if (breakdown.length > 1) {
        docPdf.setFontSize(8.5);
        docPdf.setTextColor(71, 85, 105);
        for (const entry of breakdown) {
          const refLabel = entry.reference ? ` (${entry.reference})` : '';
          docPdf.text(
            `  - ${formatPaymentMethodLabel(entry.method)}${refLabel}: ${formatMoney(entry.amountMinor, sym)}`,
            margin,
            y
          );
          y += 12;
        }
        docPdf.setFontSize(9.5);
        docPdf.setTextColor(15, 23, 42);
      }
      y += 4;
    } else {
      y += 6;
    }

    docPdf.setFillColor(241, 245, 249);
    docPdf.rect(margin, y, pageW - margin * 2, 22, 'F');
    docPdf.setFont('helvetica', 'bold');
    docPdf.text('Item', margin + 8, y + 15);
    docPdf.text('Total', pageW - margin - 8, y + 15, { align: 'right' });
    y += 28;

    const a4BodyFontSize = 9.5;
    const a4QtyFontSize = 7.5;
    const a4XGap = 1.4;
    const measureA4Qty = (qtyPart: string, pricePart: string) =>
      docPdf.getTextWidth(qtyPart) + a4XGap + docPdf.getTextWidth('x') + a4XGap + docPdf.getTextWidth(pricePart);
    const drawA4Qty = (qtyPart: string, pricePart: string, xStart: number, yPos: number) => {
      docPdf.text(qtyPart, xStart, yPos);
      const xPos = xStart + docPdf.getTextWidth(qtyPart) + a4XGap;
      docPdf.text('x', xPos, yPos);
      docPdf.text(pricePart, xPos + docPdf.getTextWidth('x') + a4XGap, yPos);
    };
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(a4BodyFontSize);
    for (const item of params.items) {
      if (y > 750) {
        docPdf.addPage();
        y = 48;
      }
      const itemLabel =
        rf.itemSku && item.sku ? `${item.productName} [${item.sku}]` : item.productName;
      const unitLabel = item.unitCode ? item.unitCode.trim().toLowerCase() : '';
      const qtyPart = `${item.quantity}${unitLabel}`;
      const pricePart = formatMoney(item.unitPriceMinor, sym);
      const totalText = formatMoney(item.lineTotalMinor, sym);
      const availW = pageW - margin * 2 - 16;

      docPdf.setFontSize(a4BodyFontSize);
      const labelW = docPdf.getTextWidth(itemLabel);
      const totalW = docPdf.getTextWidth(totalText);
      docPdf.setFontSize(a4QtyFontSize);
      const qtyW = rf.itemBreakdown ? measureA4Qty(qtyPart, pricePart) : 0;
      const gapAfterLabel = rf.itemBreakdown ? 6 : 0;
      const fitsOneLine = labelW + gapAfterLabel + qtyW + 10 + totalW <= availW;

      if (fitsOneLine) {
        docPdf.setFontSize(a4BodyFontSize);
        docPdf.setTextColor(15, 23, 42);
        docPdf.text(itemLabel, margin + 8, y);
        if (rf.itemBreakdown) {
          docPdf.setFontSize(a4QtyFontSize);
          docPdf.setTextColor(100, 116, 139);
          drawA4Qty(qtyPart, pricePart, margin + 8 + labelW + gapAfterLabel, y);
        }
        docPdf.setFontSize(a4BodyFontSize);
        docPdf.setTextColor(15, 23, 42);
        docPdf.text(totalText, pageW - margin - 8, y, { align: 'right' });
        y += 18;
      } else {
        docPdf.setFontSize(a4BodyFontSize);
        docPdf.setTextColor(15, 23, 42);
        const wrapped = docPdf.splitTextToSize(itemLabel, availW);
        docPdf.text(wrapped, margin + 8, y);
        y += wrapped.length * 13;
        if (rf.itemBreakdown) {
          docPdf.setFontSize(a4QtyFontSize);
          docPdf.setTextColor(100, 116, 139);
          drawA4Qty(qtyPart, pricePart, margin + 8, y);
        }
        docPdf.setFontSize(a4BodyFontSize);
        docPdf.setTextColor(15, 23, 42);
        docPdf.text(totalText, pageW - margin - 8, y, { align: 'right' });
        y += 16;
      }
    }
    docPdf.setFontSize(a4BodyFontSize);
    docPdf.setTextColor(15, 23, 42);

    y += 6;
    docPdf.line(margin, y, pageW - margin, y);
    y += 18;
    docPdf.text('Subtotal:', pageW - 200, y);
    docPdf.text(formatMoney(params.sale.subtotalMinor, sym), pageW - margin - 8, y, {
      align: 'right',
    });
    y += 15;
    if (rf.discount) {
      docPdf.text('Discount:', pageW - 200, y);
      docPdf.text(`-${formatMoney(params.sale.discountMinor, sym)}`, pageW - margin - 8, y, {
        align: 'right',
      });
      y += 15;
    }
    if ((params.sale.promoDiscountMinor || 0) > 0) {
      docPdf.text(`Incl. Promo (${params.sale.promoCode || 'PROMO'}):`, pageW - 200, y);
      docPdf.text(`-${formatMoney(params.sale.promoDiscountMinor || 0, sym)}`, pageW - margin - 8, y, {
        align: 'right',
      });
      y += 15;
    }
    if ((params.sale.loyaltyDiscountMinor || 0) > 0) {
      docPdf.text('Loyalty Redeemed:', pageW - 200, y);
      docPdf.text(`-${formatMoney(params.sale.loyaltyDiscountMinor || 0, sym)}`, pageW - margin - 8, y, {
        align: 'right',
      });
      y += 15;
    }
    if (rf.tax) {
      docPdf.text(`Tax (${taxTitle}):`, pageW - 200, y);
      docPdf.text(formattedTaxDisplay, pageW - margin - 8, y, {
        align: 'right',
      });
      y += 18;
    }
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(12);
    docPdf.text('GRAND TOTAL:', pageW - 200, y);
    docPdf.text(formatMoney(params.sale.totalMinor, sym), pageW - margin - 8, y, {
      align: 'right',
    });
    y += 18;
    if ((params.sale.storeCreditUsedMinor || 0) > 0) {
      docPdf.setFont('helvetica', 'normal');
      docPdf.setFontSize(10);
      docPdf.text('Store Credit Applied:', pageW - 200, y);
      docPdf.text(formatMoney(params.sale.storeCreditUsedMinor || 0, sym), pageW - margin - 8, y, {
        align: 'right',
      });
      y += 14;
    }
    if ((params.sale.giftCardUsedMinor || 0) > 0) {
      docPdf.setFont('helvetica', 'normal');
      docPdf.setFontSize(10);
      docPdf.text(`Gift Card (${params.sale.giftCardCode || 'CARD'}):`, pageW - 200, y);
      docPdf.text(formatMoney(params.sale.giftCardUsedMinor || 0, sym), pageW - margin - 8, y, {
        align: 'right',
      });
      y += 14;
    }
    if ((params.sale.creditBalanceMinor || 0) > 0) {
      docPdf.setFont('helvetica', 'bold');
      docPdf.setFontSize(10);
      docPdf.text('Balance Due (Credit):', pageW - 200, y);
      docPdf.text(formatMoney(params.sale.creditBalanceMinor || 0, sym), pageW - margin - 8, y, {
        align: 'right',
      });
      y += 14;
    }
    if ((params.sale.loyaltyPointsEarned || 0) > 0) {
      docPdf.setFont('helvetica', 'normal');
      docPdf.setFontSize(9);
      docPdf.text(`Points Earned: +${params.sale.loyaltyPointsEarned}`, margin, y);
      y += 14;
    }
    y += 10;

    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(9);
    if (rf.returnPolicy && params.settings?.returnPolicy) {
      const lines = docPdf.splitTextToSize(params.settings.returnPolicy, pageW - margin * 2);
      docPdf.text(lines, pageW / 2, y, { align: 'center' });
      y += lines.length * 12 + 8;
    }
    if (rf.receiptFooter && params.settings?.receiptFooter) {
      docPdf.text(params.settings.receiptFooter, pageW / 2, y, { align: 'center' });
      y += 12;
    }
    if (params.showPlatformAttribution) {
      docPdf.setFont('helvetica', 'normal');
      docPdf.setFontSize(7.5);
      docPdf.setTextColor(148, 163, 184);
      docPdf.text(PLATFORM_RECEIPT_ATTRIBUTION.replace('·', '-'), pageW / 2, y + 6, { align: 'center' });
      docPdf.setTextColor(15, 23, 42);
    }
    docPdf.save(`${params.sale.transactionNumber}.pdf`);
    return;
  }

  const widthMm = mode === 'thermal_58' ? 58 : 80;
  const centerX = widthMm / 2;
  const rightX = widthMm - 4;
  const leftX = 4;
  const maxTextWidth = widthMm - 8;
  const estimatedHeight = Math.max(170, 125 + params.items.length * 9);

  const docPdf = new jsPDF({ unit: 'mm', format: [widthMm, estimatedHeight] });
  let y = 9;

  if (rf.logo && isDataLogo && logoSrc) {
    try {
      const logoSize = mode === 'thermal_58' ? 10 : 12;
      docPdf.addImage(logoSrc, dataLogoFmt, centerX - logoSize / 2, 4, logoSize, logoSize);
      y = 4 + logoSize + 4;
    } catch {
      // Ignore invalid image data
    }
  }

  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(mode === 'thermal_58' ? 9.5 : 11);
  docPdf.text(params.organization.businessName, centerX, y, { align: 'center' });
  y += 4.5;

  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(mode === 'thermal_58' ? 7 : 8);
  if (rf.branchInfo && params.branch) {
    docPdf.text(`${params.branch.branchName} (${params.branch.branchCode})`, centerX, y, {
      align: 'center',
    });
    y += 3.8;
    if (params.branch.address) {
      docPdf.text(params.branch.address.slice(0, mode === 'thermal_58' ? 30 : 42), centerX, y, {
        align: 'center',
      });
      y += 3.8;
    }
    if (params.branch.contactNumber) {
      docPdf.text(`Tel: ${params.branch.contactNumber}`, centerX, y, { align: 'center' });
      y += 3.8;
    }
  }
  if (rf.receiptHeader && params.settings?.receiptHeader) {
    docPdf.text(
      params.settings.receiptHeader.slice(0, mode === 'thermal_58' ? 32 : 46),
      centerX,
      y,
      { align: 'center' }
    );
    y += 3.8;
  }

  const divider = mode === 'thermal_58' ? '------------------------------' : '------------------------------------------';
  y -= 0.8;
  docPdf.text(divider, centerX, y, { align: 'center' });
  y += 3.0;
  docPdf.text(`Receipt: ${params.sale.transactionNumber}`, leftX, y);
  y += 3.8;
  if (rf.date) {
    docPdf.text(`Date: ${formatDateTime(params.sale.createdAt)}`, leftX, y);
    y += 3.8;
  }
  if (rf.cashier) {
    docPdf.text(`Cashier: ${params.sale.cashierName || 'Staff'}`, leftX, y);
    y += 3.8;
  }
  if (rf.customer) {
    docPdf.text(`Customer: ${params.sale.customerName || 'Walk-in Customer'}`, leftX, y);
    y += 3.8;
  }
  y -= 0.8;
  docPdf.text(divider, centerX, y, { align: 'center' });
  y += 3.0;

  const thermalBodyFontSize = mode === 'thermal_58' ? 7 : 8;
  const thermalQtyFontSize = mode === 'thermal_58' ? 5.7 : 6.4;
  const thermalXGap = 0.4;
  const measureThermalQty = (qtyPart: string, pricePart: string) =>
    docPdf.getTextWidth(qtyPart) + thermalXGap + docPdf.getTextWidth('x') + thermalXGap + docPdf.getTextWidth(pricePart);
  const drawThermalQty = (qtyPart: string, pricePart: string, xStart: number, yPos: number) => {
    docPdf.text(qtyPart, xStart, yPos);
    const xPos = xStart + docPdf.getTextWidth(qtyPart) + thermalXGap;
    docPdf.text('x', xPos, yPos);
    docPdf.text(pricePart, xPos + docPdf.getTextWidth('x') + thermalXGap, yPos);
  };
  for (const item of params.items) {
    const title =
      rf.itemSku && item.sku ? `${item.productName} (${item.sku})` : item.productName;
    const unitLabel = item.unitCode ? item.unitCode.trim().toLowerCase() : '';
    const qtyPart = `${item.quantity}${unitLabel}`;
    const pricePart = formatMoney(item.unitPriceMinor, sym);
    const amountText = formatMoney(item.lineTotalMinor, sym);

    docPdf.setFontSize(thermalBodyFontSize);
    docPdf.setFont('helvetica', 'bold');
    const titleW = docPdf.getTextWidth(title);
    const amountW = docPdf.getTextWidth(amountText);

    if (!rf.itemBreakdown) {
      if (titleW + 2 + amountW <= maxTextWidth) {
        docPdf.text(title, leftX, y);
        docPdf.text(amountText, rightX, y, { align: 'right' });
        y += 4.2;
      } else {
        const titleLines = docPdf.splitTextToSize(title, maxTextWidth);
        docPdf.text(titleLines, leftX, y);
        y += titleLines.length * 3.4;
        docPdf.text(amountText, rightX, y, { align: 'right' });
        y += 4.2;
      }
    } else {
      docPdf.setFontSize(thermalQtyFontSize);
      docPdf.setFont('helvetica', 'normal');
      const qtyW = measureThermalQty(qtyPart, pricePart);
      const fitsOneLine = titleW + 1.4 + qtyW + 2 + amountW <= maxTextWidth;

      if (fitsOneLine) {
        docPdf.setFontSize(thermalBodyFontSize);
        docPdf.setFont('helvetica', 'bold');
        docPdf.setTextColor(0, 0, 0);
        docPdf.text(title, leftX, y);
        docPdf.setFontSize(thermalQtyFontSize);
        docPdf.setFont('helvetica', 'normal');
        docPdf.setTextColor(90, 90, 90);
        drawThermalQty(qtyPart, pricePart, leftX + titleW + 1.4, y);
        docPdf.setFontSize(thermalBodyFontSize);
        docPdf.setFont('helvetica', 'bold');
        docPdf.setTextColor(0, 0, 0);
        docPdf.text(amountText, rightX, y, { align: 'right' });
        y += 4.2;
      } else {
        docPdf.setFontSize(thermalBodyFontSize);
        docPdf.setFont('helvetica', 'bold');
        docPdf.setTextColor(0, 0, 0);
        const titleLines = docPdf.splitTextToSize(title, maxTextWidth);
        docPdf.text(titleLines, leftX, y);
        y += titleLines.length * 3.4;
        docPdf.setFontSize(thermalQtyFontSize);
        docPdf.setFont('helvetica', 'normal');
        docPdf.setTextColor(90, 90, 90);
        drawThermalQty(qtyPart, pricePart, leftX, y);
        docPdf.setFontSize(thermalBodyFontSize);
        docPdf.setFont('helvetica', 'bold');
        docPdf.setTextColor(0, 0, 0);
        docPdf.text(amountText, rightX, y, { align: 'right' });
        y += 4.3;
      }
    }
  }
  docPdf.setFontSize(thermalBodyFontSize);
  docPdf.setFont('helvetica', 'normal');
  docPdf.setTextColor(0, 0, 0);

  y -= 0.8;
  docPdf.text(divider, centerX, y, { align: 'center' });
  y += 3.0;
  docPdf.text('Subtotal:', leftX, y);
  docPdf.text(formatMoney(params.sale.subtotalMinor, sym), rightX, y, { align: 'right' });
  y += 3.8;
  if (rf.discount) {
    docPdf.text('Discount:', leftX, y);
    docPdf.text(`-${formatMoney(params.sale.discountMinor, sym)}`, rightX, y, { align: 'right' });
    y += 3.8;
  }
  if ((params.sale.promoDiscountMinor || 0) > 0) {
    docPdf.text(`Promo (${params.sale.promoCode || 'PROMO'}):`, leftX, y);
    docPdf.text(`-${formatMoney(params.sale.promoDiscountMinor || 0, sym)}`, rightX, y, { align: 'right' });
    y += 3.8;
  }
  if ((params.sale.loyaltyDiscountMinor || 0) > 0) {
    docPdf.text('Loyalty Redeemed:', leftX, y);
    docPdf.text(`-${formatMoney(params.sale.loyaltyDiscountMinor || 0, sym)}`, rightX, y, { align: 'right' });
    y += 3.8;
  }
  if (rf.tax) {
    docPdf.text(`Tax (${taxTitle}):`, leftX, y);
    docPdf.text(formattedTaxDisplay, rightX, y, { align: 'right' });
    y += 3.8;
  }
  y += 0.4;
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(mode === 'thermal_58' ? 8.5 : 10);
  docPdf.text('TOTAL:', leftX, y);
  docPdf.text(formatMoney(params.sale.totalMinor, sym), rightX, y, { align: 'right' });
  y += 4.8;

  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(mode === 'thermal_58' ? 7 : 8);
  if (rf.paymentMethod) {
    const paymentSummary = formatSalePaymentSummary(params.sale, undefined, {
      uppercase: true,
      includeSplitPrefix: true,
    });
    const summaryLines = docPdf.splitTextToSize(`Payment: ${paymentSummary}`, maxTextWidth);
    docPdf.text(summaryLines, leftX, y);
    y += summaryLines.length * 3.6;

    const breakdown = getSalePaymentBreakdown(params.sale);
    const hasMultiple = breakdown.length > 1;
    if (hasMultiple) {
      for (const entry of breakdown) {
        if (entry.method === 'credit') continue;
        const refLabel = entry.reference ? ` (${entry.reference})` : '';
        docPdf.text(`${formatPaymentMethodLabel(entry.method)}${refLabel}:`, leftX + 2, y);
        docPdf.text(formatMoney(entry.amountMinor, sym), rightX, y, { align: 'right' });
        y += 3.6;
      }
    } else {
      if ((params.sale.storeCreditUsedMinor || 0) > 0) {
        docPdf.text(`Store Credit: ${formatMoney(params.sale.storeCreditUsedMinor || 0, sym)}`, leftX, y);
        y += 3.8;
      }
      if ((params.sale.giftCardUsedMinor || 0) > 0) {
        docPdf.text(`Gift Card (${params.sale.giftCardCode || 'CARD'}): ${formatMoney(params.sale.giftCardUsedMinor || 0, sym)}`, leftX, y);
        y += 3.8;
      }
    }
    if (params.sale.amountTenderedMinor !== undefined) {
      docPdf.text(`Tendered: ${formatMoney(params.sale.amountTenderedMinor, sym)}`, leftX, y);
      y += 3.8;
      docPdf.text(`Change: ${formatMoney(params.sale.changeMinor || 0, sym)}`, leftX, y);
      y += 3.8;
    }
    if ((params.sale.creditBalanceMinor || 0) > 0) {
      docPdf.setFont('helvetica', 'bold');
      docPdf.text(`Balance Due: ${formatMoney(params.sale.creditBalanceMinor || 0, sym)}`, leftX, y);
      docPdf.setFont('helvetica', 'normal');
      y += 3.8;
    }
  }
  if ((params.sale.loyaltyPointsEarned || 0) > 0) {
    docPdf.text(`Points Earned: +${params.sale.loyaltyPointsEarned}`, leftX, y);
    y += 3.8;
  }

  if (rf.returnPolicy && params.settings?.returnPolicy) {
    y += 2;
    const lines = docPdf.splitTextToSize(params.settings.returnPolicy, maxTextWidth);
    docPdf.text(lines, leftX, y);
    y += lines.length * 3.4;
  }
  if (rf.receiptFooter && params.settings?.receiptFooter) {
    y += 2;
    const footerLines = docPdf.splitTextToSize(params.settings.receiptFooter, maxTextWidth);
    docPdf.text(footerLines, centerX, y, { align: 'center' });
    y += footerLines.length * 3.4;
  }
  if (params.showPlatformAttribution) {
    y += 2.2;
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(mode === 'thermal_58' ? 5.6 : 6.1);
    docPdf.setTextColor(148, 163, 184);
    docPdf.text(PLATFORM_RECEIPT_ATTRIBUTION.replace('·', '-'), centerX, y, { align: 'center' });
    docPdf.setTextColor(0, 0, 0);
  }

  docPdf.save(`${params.sale.transactionNumber}.pdf`);
}
