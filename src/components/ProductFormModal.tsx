import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Camera,
  ImagePlus,
  Layers,
  Package,
  Plus,
  Ruler,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useCoreData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { normalizeScannerInput } from '../lib/barcode';
import {
  computeBundleCostMarginAndAvailability,
  DEFAULT_STANDARD_UOMS,
  findDuplicateProductByName,
  getProductCapabilityDefaults,
  ITEM_CLASSIFICATION_LABELS,
  normalizeProduct,
  normalizeUomCode,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatMoney, fromMinorUnits, TAX_CATEGORY_LABELS, toMinorUnits } from '../lib/money';
import { getOrderedCategoryOptions } from '../lib/categoryHierarchy';
import { sanitizeImageSrc } from '../lib/url';
import { createProduct, updateProduct } from '../services/catalogService';
import { resolveEffectiveBranchLocation } from '../services/locationService';
import type {
  Branch,
  BranchInventory,
  BundleComponent,
  BundleDeductionMode,
  Category,
  InventoryLocation,
  ItemClassification,
  Organization,
  Product,
  ProductUnitConfig,
  TaxCategory,
  UnitOfMeasure,
} from '../types/pos';
const BarcodeScannerModal = lazy(() =>
  import('./BarcodeScannerModal').then((m) => ({ default: m.BarcodeScannerModal }))
);
import { StatusBadge } from './ui/EnterprisePrimitives';

interface ProductFormModalProps {
  open: boolean;
  onClose: () => void;
  organization: Organization;
  branches: Branch[];
  activeBranchId: string;
  branchFilter: string;
  categories: Category[];
  products: Product[];
  branchInventory: BranchInventory[];
  inventoryLocations?: InventoryLocation[];
  unitsOfMeasure: UnitOfMeasure[];
  editingProduct: Product | null;
  wholesalePlanEnabled: boolean;
  onSaved?: (availableBranchIds: string[]) => void;
}

type ModalTab = 'general' | 'units' | 'branches' | 'bundle';

interface EditableUnitRow {
  unitCode: string;
  unitName: string;
  conversionFactor: string;
  sellingPriceStr: string;
  wholesalePriceStr: string;
  minSellQtyStr: string;
  barcode: string;
  allowSelling: boolean;
  allowPurchasing: boolean;
  isDefaultSelling: boolean;
  isDefaultPurchase: boolean;
  isActive: boolean;
}

const ITEM_TYPES: ItemClassification[] = [
  'sellable',
  'raw_material',
  'consumable',
  'packaging',
  'component',
  'service',
];

export function ProductFormModal({
  open,
  onClose,
  organization,
  branches,
  activeBranchId,
  branchFilter,
  categories,
  products,
  branchInventory,
  inventoryLocations: propInventoryLocations,
  unitsOfMeasure,
  editingProduct,
  wholesalePlanEnabled,
  onSaved,
}: ProductFormModalProps) {
  const { inventoryLocations: ctxInventoryLocations } = useCoreData();
  const inventoryLocations = propInventoryLocations ?? ctxInventoryLocations;
  const { notify } = useToast();
  const sym = organization.currencySymbol || 'GH₵';

  const [tab, setTab] = useState<ModalTab>('general');
  const [saving, setSaving] = useState(false);
  const submitLockRef = useRef(false);
  const initializedKeyRef = useRef<string | null>(null);
  const [scanTarget, setScanTarget] = useState<'primary' | number | null>(null);

  // Core & Classification
  const [itemType, setItemType] = useState<ItemClassification>('sellable');
  const [canSell, setCanSell] = useState(true);
  const [trackInventory, setTrackInventory] = useState(true);
  const [canPurchase, setCanPurchase] = useState(true);
  const [isBomComponent, setIsBomComponent] = useState(true);
  const [isInternalUse, setIsInternalUse] = useState(false);
  const [allowBranchTransfer, setAllowBranchTransfer] = useState(true);
  const [trackExpiryBatch, setTrackExpiryBatch] = useState(false);
  const [allowDecimalQty, setAllowDecimalQty] = useState(false);

  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [brand, setBrand] = useState('');
  const [baseUnit, setBaseUnit] = useState('PCS');
  const [costStr, setCostStr] = useState('0.00');
  const [sellStr, setSellStr] = useState('0.00');
  const [wholesaleStr, setWholesaleStr] = useState('');
  const [taxCategory, setTaxCategory] = useState<TaxCategory>('exempt');
  const [taxCategoryOverride, setTaxCategoryOverride] = useState(false);
  const [minimumStock, setMinimumStock] = useState('5');
  const [initialQty, setInitialQty] = useState('0');
  const [initialBranchId, setInitialBranchId] = useState('');
  const [initialLocationId, setInitialLocationId] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [imagePreviewError, setImagePreviewError] = useState(false);
  const [description, setDescription] = useState('');
  const [availableBranchIds, setAvailableBranchIds] = useState<string[]>([]);

  // Packaging Units
  const [unitRows, setUnitRows] = useState<EditableUnitRow[]>([]);

  // Branch Selling Prices
  const [branchPriceStrs, setBranchPriceStrs] = useState<Record<string, string>>({});

  // Bundle / Kit
  const [isBundle, setIsBundle] = useState(false);
  const [bundleDeductionMode, setBundleDeductionMode] =
    useState<BundleDeductionMode>('components_on_sale');
  const [bundleDiscountPctStr, setBundleDiscountPctStr] = useState('0');
  const [bundleItems, setBundleItems] = useState<BundleComponent[]>([]);
  const [bundleCandidateId, setBundleCandidateId] = useState('');
  const [bundleCandidateQty, setBundleCandidateQty] = useState('1');

  const uomOptions = useMemo(() => {
    const map = new Map<string, { code: string; name: string; allowDecimal: boolean }>();
    for (const preset of DEFAULT_STANDARD_UOMS) {
      map.set(preset.code, { code: preset.code, name: preset.name, allowDecimal: preset.allowDecimal });
    }
    for (const u of unitsOfMeasure) {
      if (u.status === 'active') {
        map.set(u.code.toUpperCase(), {
          code: u.code.toUpperCase(),
          name: u.name,
          allowDecimal: u.allowDecimal,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [unitsOfMeasure]);

  const branchNameMap = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b.branchName])),
    [branches]
  );

  const stockBranchId = branchFilter === 'all' ? activeBranchId : branchFilter;

  useEffect(() => {
    if (!open) {
      initializedKeyRef.current = null;
      submitLockRef.current = false;
      setSaving(false);
      return;
    }
    const sessionKey = editingProduct?.productId || '__new__';
    if (initializedKeyRef.current === sessionKey) {
      return;
    }
    initializedKeyRef.current = sessionKey;
    submitLockRef.current = false;
    setSaving(false);
    setTab('general');

    if (editingProduct) {
      const norm = normalizeProduct(editingProduct);
      const activeInv = branchInventory.find(
        (i) => i.branchId === stockBranchId && i.productId === editingProduct.productId
      );
      const effectiveCost = activeInv?.costPriceMinor ?? editingProduct.costPriceMinor;
      const effectiveSell = activeInv?.sellingPriceMinor ?? editingProduct.sellingPriceMinor;

      setItemType(norm.itemType);
      setCanSell(norm.canSell);
      setTrackInventory(norm.trackInventory);
      setCanPurchase(norm.canPurchase);
      setIsBomComponent(norm.isBomComponent);
      setIsInternalUse(norm.isInternalUse);
      setAllowBranchTransfer(norm.allowBranchTransfer);
      setTrackExpiryBatch(norm.trackExpiryBatch);
      setAllowDecimalQty(norm.allowDecimalQty);

      setName(editingProduct.name);
      setSku(editingProduct.sku);
      setBarcode(editingProduct.barcode || '');
      setCategoryId(editingProduct.categoryId || '');
      setBrand(editingProduct.brand || '');
      setBaseUnit(norm.baseUnit);
      setCostStr(fromMinorUnits(effectiveCost).toFixed(2));
      setSellStr(fromMinorUnits(effectiveSell).toFixed(2));
      setWholesaleStr(
        editingProduct.wholesalePriceMinor !== undefined
          ? fromMinorUnits(editingProduct.wholesalePriceMinor).toFixed(2)
          : ''
      );

      const hasExplicitOverride =
        editingProduct.taxCategoryOverride === true ||
        (editingProduct.taxCategoryOverride === undefined && editingProduct.taxCategory !== 'standard');
      setTaxCategoryOverride(hasExplicitOverride);
      setTaxCategory(
        hasExplicitOverride
          ? editingProduct.taxCategory
          : organization.defaultTaxCategory || editingProduct.taxCategory || 'exempt'
      );
      setMinimumStock(String(editingProduct.minimumStock));
      setInitialQty('0');
      setImageUrl(editingProduct.imageUrl || '');
      setImagePreviewError(false);
      setDescription(editingProduct.description || '');
      setAvailableBranchIds(editingProduct.availableBranchIds || branches.map((b) => b.branchId));

      setUnitRows(
        norm.units.map((u) => ({
          unitCode: u.unitCode,
          unitName: u.unitName,
          conversionFactor: String(u.conversionFactor),
          sellingPriceStr: fromMinorUnits(u.sellingPriceMinor).toFixed(2),
          wholesalePriceStr:
            u.wholesalePriceMinor !== undefined ? fromMinorUnits(u.wholesalePriceMinor).toFixed(2) : '',
          minSellQtyStr: String(u.minSellQty ?? 1),
          barcode: u.barcode || '',
          allowSelling: u.allowSelling,
          allowPurchasing: u.allowPurchasing,
          isDefaultSelling: u.isDefaultSelling,
          isDefaultPurchase: u.isDefaultPurchase,
          isActive: u.isActive,
        }))
      );

      const nextBranchPrices: Record<string, string> = {};
      if (editingProduct.branchSellingPrices) {
        for (const [bid, minor] of Object.entries(editingProduct.branchSellingPrices)) {
          nextBranchPrices[bid] = fromMinorUnits(minor).toFixed(2);
        }
      }
      setBranchPriceStrs(nextBranchPrices);

      setIsBundle(Boolean(editingProduct.isBundle));
      setBundleDeductionMode(editingProduct.bundleDeductionMode || 'components_on_sale');
      setBundleDiscountPctStr(String(editingProduct.bundleDiscountPct ?? 0));
      setBundleItems(editingProduct.bundleItems || []);
    } else {
      const defaults = getProductCapabilityDefaults('sellable');
      setItemType('sellable');
      setCanSell(defaults.canSell);
      setTrackInventory(defaults.trackInventory);
      setCanPurchase(defaults.canPurchase);
      setIsBomComponent(defaults.isBomComponent);
      setIsInternalUse(defaults.isInternalUse);
      setAllowBranchTransfer(defaults.allowBranchTransfer);
      setTrackExpiryBatch(defaults.trackExpiryBatch);
      setAllowDecimalQty(defaults.allowDecimalQty);

      setName('');
      setSku('');
      setBarcode('');
      setCategoryId(categories[0]?.categoryId || '');
      setBrand('');
      setBaseUnit('PCS');
      setCostStr('0.00');
      setSellStr('0.00');
      setWholesaleStr('');
      setTaxCategory(organization.defaultTaxCategory || 'exempt');
      setTaxCategoryOverride(false);
      setMinimumStock('5');
      setInitialQty('0');
      setImageUrl('');
      setImagePreviewError(false);
      setDescription('');

      const defaultBranchId =
        (branchFilter !== 'all' ? branchFilter : activeBranchId) || branches[0]?.branchId || '';
      setAvailableBranchIds(defaultBranchId ? [defaultBranchId] : []);
      setInitialBranchId(defaultBranchId);
      const resolvedDefaultLoc = defaultBranchId
        ? resolveEffectiveBranchLocation({
            branchId: defaultBranchId,
            locations: inventoryLocations,
          })
        : null;
      setInitialLocationId(resolvedDefaultLoc?.location?.locationId || '');
      setUnitRows([]);
      setBranchPriceStrs({});
      setIsBundle(false);
      setBundleDeductionMode('components_on_sale');
      setBundleDiscountPctStr('0');
      setBundleItems([]);
    }
    setBundleCandidateId('');
    setBundleCandidateQty('1');
  }, [
    open,
    editingProduct,
    branchInventory,
    inventoryLocations,
    stockBranchId,
    organization.defaultTaxCategory,
    branches,
    categories,
    branchFilter,
    activeBranchId,
  ]);

  const targetInitialBranchId = useMemo(() => {
    if (initialBranchId && availableBranchIds.includes(initialBranchId)) {
      return initialBranchId;
    }
    if (activeBranchId && availableBranchIds.includes(activeBranchId)) {
      return activeBranchId;
    }
    return availableBranchIds[0] || '';
  }, [initialBranchId, availableBranchIds, activeBranchId]);

  const targetBranchActiveLocations = useMemo(
    () =>
      inventoryLocations.filter(
        (l) => l.branchId === targetInitialBranchId && l.status === 'active'
      ),
    [inventoryLocations, targetInitialBranchId]
  );

  useEffect(() => {
    if (!open || editingProduct || !targetInitialBranchId) return;
    const stillValid = targetBranchActiveLocations.some(
      (l) => l.locationId === initialLocationId
    );
    if (!stillValid) {
      const resolved = resolveEffectiveBranchLocation({
        branchId: targetInitialBranchId,
        locations: inventoryLocations,
      });
      setInitialLocationId(resolved.location?.locationId || '');
    }
  }, [
    open,
    editingProduct,
    targetInitialBranchId,
    targetBranchActiveLocations,
    initialLocationId,
    inventoryLocations,
  ]);

  const applyClassificationDefaults = (nextType: ItemClassification) => {
    setItemType(nextType);
    const d = getProductCapabilityDefaults(nextType);
    setCanSell(d.canSell);
    setTrackInventory(d.trackInventory);
    setCanPurchase(d.canPurchase);
    setIsBomComponent(d.isBomComponent);
    setIsInternalUse(d.isInternalUse);
    setAllowBranchTransfer(d.allowBranchTransfer);
    setTrackExpiryBatch(d.trackExpiryBatch);
    setAllowDecimalQty(d.allowDecimalQty);
  };

  const duplicateNameProduct = useMemo(() => {
    if (saving || submitLockRef.current) return null;
    return findDuplicateProductByName(products, name, editingProduct?.productId);
  }, [products, name, editingProduct?.productId, saving]);

  const duplicateBarcodeProduct = useMemo(() => {
    if (saving || submitLockRef.current) return null;
    const normalized = normalizeScannerInput(barcode).toLowerCase();
    if (!normalized) return null;
    return (
      products.find(
        (p) =>
          p.productId !== editingProduct?.productId &&
          p.barcode &&
          normalizeScannerInput(p.barcode).toLowerCase() === normalized
      ) || null
    );
  }, [barcode, products, editingProduct?.productId, saving]);

  const previewBundleStats = useMemo(() => {
    if (!isBundle || bundleItems.length === 0) return null;
    const mockBundle: Product = {
      productId: editingProduct?.productId || 'preview_bundle',
      organizationId: organization.organizationId,
      name: name || 'Bundle Preview',
      sku: sku || 'BUNDLE',
      costPriceMinor: toMinorUnits(costStr || '0'),
      sellingPriceMinor: toMinorUnits(sellStr || '0'),
      taxCategory,
      minimumStock: 0,
      status: 'active',
      isBundle: true,
      bundleItems,
      bundleDiscountPct: Number(bundleDiscountPctStr || '0'),
    };
    return computeBundleCostMarginAndAvailability({
      bundleProduct: mockBundle,
      products,
      branchInventory,
      branchId: stockBranchId || activeBranchId || branches[0]?.branchId || '',
    });
  }, [
    isBundle,
    bundleItems,
    editingProduct?.productId,
    organization.organizationId,
    name,
    sku,
    costStr,
    sellStr,
    taxCategory,
    bundleDiscountPctStr,
    products,
    branchInventory,
    stockBranchId,
    activeBranchId,
    branches,
  ]);

  if (!open) return null;

  const handleAddUnitRow = () => {
    const cleanBase = normalizeUomCode(baseUnit, 'PCS');
    const existingCodes = new Set(unitRows.map((r) => normalizeUomCode(r.unitCode)));
    const nextPreset =
      uomOptions.find((u) => u.code !== cleanBase && !existingCodes.has(u.code)) ||
      { code: 'PACK', name: 'Pack', allowDecimal: false };
    setUnitRows((prev) => {
      const seeded: EditableUnitRow[] =
        prev.length === 0
          ? [
              {
                unitCode: cleanBase,
                unitName: uomOptions.find((u) => u.code === cleanBase)?.name || cleanBase,
                conversionFactor: '1',
                sellingPriceStr: sellStr || '0.00',
                wholesalePriceStr: wholesaleStr || '',
                minSellQtyStr: '1',
                barcode: barcode || '',
                allowSelling: canSell,
                allowPurchasing: canPurchase,
                isDefaultSelling: true,
                isDefaultPurchase: true,
                isActive: true,
              },
            ]
          : [...prev];
      return [
        {
          unitCode: nextPreset.code,
          unitName: nextPreset.name,
          conversionFactor: '6',
          sellingPriceStr: fromMinorUnits(Math.round(toMinorUnits(sellStr || '0') * 6)).toFixed(2),
          wholesalePriceStr: '',
          minSellQtyStr: '1',
          barcode: '',
          allowSelling: canSell,
          allowPurchasing: canPurchase,
          isDefaultSelling: false,
          isDefaultPurchase: false,
          isActive: true,
        },
        ...seeded,
      ];
    });
  };

  const handleAddBundleComponent = () => {
    const prod = products.find((p) => p.productId === bundleCandidateId);
    if (!prod) return;
    const qty = roundStockQty(Number(bundleCandidateQty || '1'), 4);
    if (qty <= 0) {
      notify('error', 'Invalid Quantity', 'Bundle component quantity must be greater than 0.');
      return;
    }
    const norm = normalizeProduct(prod);
    setBundleItems((prev) => {
      const existingIdx = prev.findIndex((i) => i.productId === prod.productId);
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = {
          ...next[existingIdx],
          quantity: roundStockQty(next[existingIdx].quantity + qty, 4),
        };
        return next;
      }
      return [
        {
          productId: prod.productId,
          productName: prod.name,
          sku: prod.sku,
          unitCode: norm.baseUnit,
          conversionFactor: 1,
          quantity: qty,
          unitCostMinor: prod.costPriceMinor,
        },
        ...prev,
      ];
    });
    setBundleCandidateId('');
    setBundleCandidateQty('1');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || submitLockRef.current) return;
    if (!name.trim()) {
      setTab('general');
      notify('error', 'Name Required', 'Product name is required.');
      return;
    }
    if (duplicateNameProduct) {
      setTab('general');
      notify(
        'error',
        'Name Already Exists',
        `Name already exists: "${duplicateNameProduct.name}" (${duplicateNameProduct.sku}) is already in the catalog.`
      );
      return;
    }
    if (availableBranchIds.length === 0) {
      notify('error', 'Select Branch', 'Select at least one branch where this item is assigned.');
      return;
    }

    const trimmedImageUrl = imageUrl.trim();
    const safeImageUrl = trimmedImageUrl
      ? (sanitizeImageSrc(trimmedImageUrl) ?? undefined)
      : undefined;
    if (trimmedImageUrl && !safeImageUrl) {
      notify(
        'error',
        'Invalid Image',
        'Product image must be a valid http(s):// URL or an uploaded PNG, JPEG, or WebP image.'
      );
      return;
    }

    const cleanBaseUnit = normalizeUomCode(baseUnit, 'PCS');
    const costPriceMinor = toMinorUnits(costStr || '0');
    const sellingPriceMinor = canSell ? toMinorUnits(sellStr || '0') : 0;
    const wholesalePriceMinor =
      wholesalePlanEnabled && canSell
        ? wholesaleStr.trim()
          ? toMinorUnits(wholesaleStr)
          : undefined
        : editingProduct?.wholesalePriceMinor;

    // Validate & compile ProductUnitConfig[]
    let compiledUnits: ProductUnitConfig[] | undefined;
    if (unitRows.length > 0) {
      const seenCodes = new Set<string>();
      const built: ProductUnitConfig[] = [];
      for (const row of unitRows) {
        const uCode = normalizeUomCode(row.unitCode);
        if (!uCode) {
          notify('error', 'Invalid Unit Code', 'Every packaging unit row must have a unit code.');
          return;
        }
        if (seenCodes.has(uCode)) {
          notify('error', 'Duplicate Unit', `Duplicate packaging unit code "${uCode}".`);
          return;
        }
        seenCodes.add(uCode);

        const factor = Number(row.conversionFactor);
        if (!Number.isFinite(factor) || factor <= 0) {
          notify(
            'error',
            'Invalid Conversion Factor',
            `Conversion factor for "${uCode}" must be strictly greater than zero.`
          );
          return;
        }
        const minQty = Number(row.minSellQtyStr || '1');
        built.push({
          unitCode: uCode,
          unitName: (row.unitName || uCode).trim().slice(0, 40),
          conversionFactor: roundStockQty(factor, 4),
          sellingPriceMinor: Math.max(0, toMinorUnits(row.sellingPriceStr || '0')),
          wholesalePriceMinor: row.wholesalePriceStr
            ? Math.max(0, toMinorUnits(row.wholesalePriceStr))
            : undefined,
          minSellQty: Number.isFinite(minQty) && minQty > 0 ? roundStockQty(minQty, 4) : 1,
          barcode: row.barcode.trim() || undefined,
          allowSelling: canSell ? row.allowSelling : false,
          allowPurchasing: canPurchase ? row.allowPurchasing : false,
          isDefaultSelling: row.isDefaultSelling,
          isDefaultPurchase: row.isDefaultPurchase,
          isActive: row.isActive,
        });
      }
      compiledUnits = built;
    }

    // Branch price overrides
    const compiledBranchPrices: Record<string, number> = {};
    for (const [bid, val] of Object.entries(branchPriceStrs)) {
      const trimmed = val.trim();
      if (trimmed !== '' && availableBranchIds.includes(bid)) {
        const parsed = toMinorUnits(trimmed);
        if (parsed >= 0) compiledBranchPrices[bid] = parsed;
      }
    }

    if (isBundle && bundleItems.length === 0) {
      notify('error', 'Empty Bundle', 'Add at least one component to this bundle or turn off Bundle mode.');
      setTab('bundle');
      return;
    }

    submitLockRef.current = true;
    setSaving(true);
    try {
      const parsedMinStk = Number(minimumStock || '0');
      const minStk = Math.max(0, roundStockQty(Number.isFinite(parsedMinStk) ? parsedMinStk : 0, 4));
      const parsedDiscount = Number(bundleDiscountPctStr || '0');
      const safeBundleDiscountPct = isBundle
        ? Math.max(0, Math.min(100, Number.isFinite(parsedDiscount) ? parsedDiscount : 0))
        : undefined;
      const parsedInitialQty = Number(initialQty || '0');
      const safeInitialQty = trackInventory
        ? Math.max(0, roundStockQty(Number.isFinite(parsedInitialQty) ? parsedInitialQty : 0, 4))
        : 0;

      if (editingProduct) {
        const activeInv = branchInventory.find(
          (i) => i.branchId === stockBranchId && i.productId === editingProduct.productId
        );
        const priceChanged =
          costPriceMinor !== editingProduct.costPriceMinor ||
          sellingPriceMinor !== editingProduct.sellingPriceMinor ||
          (activeInv !== undefined &&
            (costPriceMinor !== activeInv.costPriceMinor ||
              sellingPriceMinor !== activeInv.sellingPriceMinor));

        await updateProduct(
          editingProduct.productId,
          organization.organizationId,
          {
            categoryId: categoryId || undefined,
            name: name.trim(),
            sku: sku.trim().toUpperCase(),
            barcode: barcode.trim() || undefined,
            brand: brand.trim() || undefined,
            itemType,
            canSell,
            trackInventory: itemType === 'service' ? trackInventory : trackInventory,
            canPurchase,
            isBomComponent,
            isInternalUse,
            allowBranchTransfer,
            trackExpiryBatch,
            allowDecimalQty,
            baseUnit: cleanBaseUnit,
            unit: cleanBaseUnit,
            units: compiledUnits,
            branchSellingPrices:
              Object.keys(compiledBranchPrices).length > 0 ? compiledBranchPrices : undefined,
            isBundle: isBundle || undefined,
            bundleItems: isBundle ? bundleItems : undefined,
            bundleDeductionMode: isBundle ? bundleDeductionMode : undefined,
            bundleDiscountPct: safeBundleDiscountPct,
            imageUrl: safeImageUrl,
            description: description.trim() || undefined,
            costPriceMinor,
            sellingPriceMinor,
            wholesalePriceMinor,
            taxCategory,
            taxCategoryOverride,
            minimumStock: minStk,
            availableBranchIds,
          },
          priceChanged,
          { existingProducts: products }
        );
        notify('success', 'Item Updated', `${name} saved with updated UOMs and pricing.`);
      } else {
        const selectedInitialLoc = targetBranchActiveLocations.find(
          (l) => l.locationId === initialLocationId
        );
        if (trackInventory && targetBranchActiveLocations.length > 0 && !selectedInitialLoc) {
          notify(
            'error',
            'Select Location',
            'Select a warehouse or internal location for the new product.'
          );
          submitLockRef.current = false;
          setSaving(false);
          return;
        }
        await createProduct(
          organization.organizationId,
          {
            categoryId: categoryId || undefined,
            name: name.trim(),
            sku: sku.trim().toUpperCase(),
            barcode: barcode.trim() || undefined,
            brand: brand.trim() || undefined,
            itemType,
            canSell,
            trackInventory,
            canPurchase,
            isBomComponent,
            isInternalUse,
            allowBranchTransfer,
            trackExpiryBatch,
            allowDecimalQty,
            baseUnit: cleanBaseUnit,
            unit: cleanBaseUnit,
            units: compiledUnits,
            branchSellingPrices:
              Object.keys(compiledBranchPrices).length > 0 ? compiledBranchPrices : undefined,
            isBundle: isBundle || undefined,
            bundleItems: isBundle ? bundleItems : undefined,
            bundleDeductionMode: isBundle ? bundleDeductionMode : undefined,
            bundleDiscountPct: safeBundleDiscountPct,
            imageUrl: safeImageUrl,
            description: description.trim() || undefined,
            costPriceMinor,
            sellingPriceMinor,
            wholesalePriceMinor,
            taxCategory,
            taxCategoryOverride,
            minimumStock: minStk,
            availableBranchIds,
            initialBranchId: targetInitialBranchId || undefined,
            initialLocationId: selectedInitialLoc?.locationId || undefined,
            initialLocationName: selectedInitialLoc?.name || undefined,
            initialQuantity: safeInitialQty,
          },
          { existingProducts: products }
        );
        notify('success', 'Item Created', `${name} added to catalog.`);
      }
      onSaved?.(availableBranchIds);
      onClose();
    } catch (err) {
      submitLockRef.current = false;
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/72 p-4 overflow-y-auto">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-4xl w-full max-h-[90vh] my-auto flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
              <Package className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white truncate">
                {editingProduct ? `Edit Item — ${editingProduct.name}` : 'Register New Catalog / Inventory Item'}
              </h3>
              <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5 truncate">
                Configure classification, multi-unit packaging conversions, branch prices, or bundle kits.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5"
            aria-label="Close product modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="px-6 pt-3 pb-2.5 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] flex flex-wrap items-center gap-1.5">
          {(
            [
              ['general', 'Classification & Core', SlidersHorizontal],
              ['units', `Units & Packaging (${unitRows.length || 1})`, Ruler],
              ['branches', `Branch Prices (${availableBranchIds.length})`, Building2],
              ['bundle', isBundle ? `Bundle Kit (${bundleItems.length})` : 'Bundle / Kit', Layers],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
 tab === key
 ? 'bg-[#2563EB] text-white shadow-xs'
 : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800 hover:text-[#0F172A] dark:hover:text-white'
 }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {tab === 'general' && (
            <>
              {/* Classification & Capabilities */}
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-bold text-[#0F172A] dark:text-white">
                      Item Classification
                    </label>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                      Determines POS visibility, inventory tracking, recipe usage, and branch transfers.
                    </p>
                  </div>
                  <select
                    value={itemType}
                    onChange={(e) => applyClassificationDefaults(e.target.value as ItemClassification)}
                    className="px-3 py-1.5 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-white focus:outline-none focus:border-[#2563EB]"
                  >
                    {ITEM_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {ITEM_CLASSIFICATION_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs">
                  {(
                    [
                      ['Can Sell on POS', canSell, setCanSell],
                      ['Track Inventory', trackInventory, setTrackInventory],
                      ['Can Purchase', canPurchase, setCanPurchase],
                      ['BOM / Recipe Component', isBomComponent, setIsBomComponent],
                      ['Internal Use / Issuance', isInternalUse, setIsInternalUse],
                      ['Allow Branch Transfer', allowBranchTransfer, setAllowBranchTransfer],
                      ['Expiry / Batch Tracking', trackExpiryBatch, setTrackExpiryBatch],
                      ['Allow Decimal Qty', allowDecimalQty, setAllowDecimalQty],
                    ] as const
                  ).map(([label, checked, setter]) => (
                    <label
                      key={label}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition-colors ${
 checked
 ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/60 text-[#0F172A] dark:text-slate-100'
 : 'bg-white dark:bg-[#111C2E] border-[#E2E8F0] dark:border-slate-800 text-slate-600 dark:text-slate-300'
 }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => setter(e.target.checked)}
                        className="accent-[#2563EB]"
                      />
                      <span className="text-[11px] font-medium truncate">{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Core Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Item Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={`w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none ${
 duplicateNameProduct
 ? 'border-red-500 focus:border-red-500'
 : 'border-[#E2E8F0] dark:border-slate-700 focus:border-[#2563EB]'
 }`}
                  />
                  {duplicateNameProduct && (
                    <p className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                      Name already exists: "{duplicateNameProduct.name}" ({duplicateNameProduct.sku}) is already in the catalog.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    SKU *
                  </label>
                  <input
                    type="text"
                    required
                    value={sku}
                    onChange={(e) => setSku(e.target.value.toUpperCase())}
                    placeholder="SKU-001"
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Base Unit Barcode
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.preventDefault();
                      }}
                      placeholder="Scan or type EAN / UPC"
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() => setScanTarget('primary')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-800/70 bg-blue-50/80 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300 text-xs font-semibold shrink-0 hover:bg-blue-100/80 transition-colors"
                    >
                      <Camera className="w-4 h-4" />
                      Scan
                    </button>
                  </div>
                  {duplicateBarcodeProduct && (
                    <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                      Warning: already assigned to {duplicateBarcodeProduct.name} ({duplicateBarcodeProduct.sku}).
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Category
                  </label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="">Uncategorized</option>
                    {getOrderedCategoryOptions(categories, { activeOnly: true }).map(
                      ({ category: c, label }) => (
                        <option key={c.categoryId} value={c.categoryId}>
                          {label}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Base Inventory Unit *
                  </label>
                  <select
                    value={baseUnit}
                    onChange={(e) => {
                      const nextCode = e.target.value;
                      setBaseUnit(nextCode);
                      const uomMeta = uomOptions.find((u) => u.code === nextCode);
                      if (uomMeta?.allowDecimal) setAllowDecimalQty(true);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {uomOptions.map((u) => (
                      <option key={u.code} value={u.code}>
                        {u.code} — {u.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Brand
                  </label>
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Base Cost Price ({sym}) {canPurchase ? '*' : ''}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required={canPurchase}
                    value={costStr}
                    onChange={(e) => setCostStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                {canSell && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Base Selling Price ({sym}) *
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required={canSell}
                        value={sellStr}
                        onChange={(e) => setSellStr(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Wholesale Price ({sym}){' '}
                        {!wholesalePlanEnabled && (
                          <span className="text-[10px] font-normal text-slate-400">(Business+)</span>
                        )}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={!wholesalePlanEnabled}
                        value={wholesaleStr}
                        onChange={(e) => setWholesaleStr(e.target.value)}
                        placeholder={!wholesalePlanEnabled ? 'Business plan or higher' : undefined}
                        className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] disabled:opacity-50"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Tax Category{' '}
                    <span className="text-[11px] font-normal text-slate-500">
                      ({taxCategoryOverride
                        ? 'Override'
                        : `System: ${TAX_CATEGORY_LABELS[organization.defaultTaxCategory || 'standard']}`})
                    </span>
                  </label>
                  <select
                    value={taxCategory}
                    onChange={(e) => {
                      setTaxCategory(e.target.value as TaxCategory);
                      setTaxCategoryOverride(true);
                    }}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="exempt">Tax Exempt</option>
                    <option value="standard">Standard Tax</option>
                    <option value="zero">Zero-Rated</option>
                  </select>
                </div>

                {trackInventory && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        Minimum Reorder Level ({baseUnit})
                      </label>
                      <input
                        type="number"
                        step={allowDecimalQty ? '0.0001' : '1'}
                        min="0"
                        value={minimumStock}
                        onChange={(e) => setMinimumStock(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                    {!editingProduct && (
                      <>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                            Opening Stock ({baseUnit} @{' '}
                            {branchNameMap.get(targetInitialBranchId) || 'Branch'})
                          </label>
                          <input
                            type="number"
                            step={allowDecimalQty ? '0.0001' : '1'}
                            min="0"
                            value={initialQty}
                            onChange={(e) => setInitialQty(e.target.value)}
                            className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          />
                        </div>
                        <div className={availableBranchIds.length > 1 ? 'sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3' : 'sm:col-span-2'}>
                          {availableBranchIds.length > 1 && (
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                                Initial Stock Branch *
                              </label>
                              <select
                                value={targetInitialBranchId}
                                onChange={(e) => {
                                  const nextBrId = e.target.value;
                                  setInitialBranchId(nextBrId);
                                  const resolved = resolveEffectiveBranchLocation({
                                    branchId: nextBrId,
                                    locations: inventoryLocations,
                                  });
                                  setInitialLocationId(resolved.location?.locationId || '');
                                }}
                                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                              >
                                {availableBranchIds.map((bid) => (
                                  <option key={bid} value={bid}>
                                    {branchNameMap.get(bid) || bid}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                              Warehouse / Internal Location *
                            </label>
                            <select
                              value={initialLocationId}
                              onChange={(e) => setInitialLocationId(e.target.value)}
                              className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                            >
                              {targetBranchActiveLocations.length === 0 ? (
                                <option value="">Default Branch Location</option>
                              ) : (
                                targetBranchActiveLocations.map((loc) => (
                                  <option key={loc.locationId} value={loc.locationId}>
                                    {loc.name}
                                    {loc.isDefault ? ' (Default)' : ''}
                                  </option>
                                ))
                              )}
                            </select>
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Product Image (URL or Upload from Device — Optional)
                  </label>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="w-14 h-14 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden shrink-0">
                      {sanitizeImageSrc(imageUrl) && !imagePreviewError ? (
                        <img
                          src={sanitizeImageSrc(imageUrl)!}
                          alt={name || 'Product preview'}
                          referrerPolicy="no-referrer"
                          onError={() => setImagePreviewError(true)}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Package className="w-5 h-5 text-slate-400" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap transition-colors">
                          <ImagePlus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          Upload from Device
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
                                notify(
                                  'error',
                                  'Unsupported Image Format',
                                  'Please upload a PNG, JPEG, or WebP image file.'
                                );
                                return;
                              }
                              const reader = new FileReader();
                              reader.onload = () => {
                                const img = new Image();
                                img.onload = () => {
                                  const maxDim = 280;
                                  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                                  const targetW = Math.max(1, Math.round(img.width * scale));
                                  const targetH = Math.max(1, Math.round(img.height * scale));
                                  const canvas = document.createElement('canvas');
                                  canvas.width = targetW;
                                  canvas.height = targetH;
                                  const ctx = canvas.getContext('2d');
                                  if (!ctx) return;
                                  ctx.drawImage(img, 0, 0, targetW, targetH);

                                  let encoded = canvas.toDataURL('image/webp', 0.84);
                                  if (!encoded.startsWith('data:image/webp') || encoded.length > 60000) {
                                    encoded = canvas.toDataURL('image/jpeg', 0.82);
                                  }
                                  if (encoded.length > 60000) {
                                    encoded = canvas.toDataURL('image/jpeg', 0.68);
                                  }
                                  if (encoded.length > 64000) {
                                    notify(
                                      'error',
                                      'Image Too Large',
                                      'Even after compression the image exceeds 64 KB. Please pick a smaller or simpler image.'
                                    );
                                    return;
                                  }
                                  setImageUrl(encoded);
                                  setImagePreviewError(false);
                                };
                                img.onerror = () => {
                                  notify('error', 'Invalid Image', 'Could not decode the selected image file.');
                                };
                                img.src = String(reader.result || '');
                              };
                              reader.readAsDataURL(file);
                            }}
                            className="sr-only"
                          />
                        </label>
                        {imageUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setImageUrl('');
                              setImagePreviewError(false);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-800 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={imageUrl.startsWith('data:') ? '' : imageUrl}
                        onChange={(e) => {
                          setImageUrl(e.target.value);
                          setImagePreviewError(false);
                        }}
                        placeholder={
                          imageUrl.startsWith('data:')
                            ? 'Device image uploaded (or paste an https:// URL to replace)'
                            : 'Or paste an https:// image URL...'
                        }
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                      />
                    </div>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Description / Notes
                  </label>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Branch Availability *
                    </label>
                    <div className="flex items-center gap-2 text-[11px]">
                      {activeBranchId && (
                        <button
                          type="button"
                          onClick={() => setAvailableBranchIds([activeBranchId])}
                          className="text-[#2563EB] dark:text-blue-400 hover:underline font-medium"
                        >
                          Active Branch Only
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setAvailableBranchIds(branches.map((b) => b.branchId))}
                        className="text-slate-600 dark:text-slate-400 hover:underline"
                      >
                        All Branches
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {branches.map((b) => (
                      <label
                        key={b.branchId}
                        className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300"
                      >
                        <input
                          type="checkbox"
                          className="accent-[#2563EB]"
                          checked={availableBranchIds.includes(b.branchId)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setAvailableBranchIds((prev) => [...prev, b.branchId]);
                            } else {
                              setAvailableBranchIds((prev) => prev.filter((id) => id !== b.branchId));
                            }
                          }}
                        />
                        {b.branchName}
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'units' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-3.5">
                <div>
                  <h4 className="text-xs font-bold text-[#0F172A] dark:text-white">
                    Product-Specific Selling & Purchase Packaging Units
                  </h4>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Define how Pack, Box, Carton, Strip, or Bag convert into your base unit ({baseUnit}). Each unit can have its own price and barcode.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddUnitRow}
                  disabled={unitRows.length >= 20}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Packaging Unit
                </button>
              </div>

              {unitRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E2E8F0] dark:border-slate-700 p-6 text-center text-xs text-slate-600 dark:text-slate-400">
                  Using single base unit <strong className="font-mono text-[#0F172A] dark:text-white">{baseUnit}</strong>{' '}
                  (1 {baseUnit} = 1 {baseUnit}). Click "Add Packaging Unit" to configure multi-unit pricing or unit-specific barcodes.
                </div>
              ) : (
                <div className="space-y-3">
                  {unitRows.map((row, idx) => (
                    <div
                      key={`${row.unitCode}-${idx}`}
                      className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-[#111C2E] p-3.5 space-y-2.5"
                    >
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Unit Code
                          </label>
                          <select
                            value={row.unitCode}
                            onChange={(e) => {
                              const nextCode = e.target.value;
                              const meta = uomOptions.find((u) => u.code === nextCode);
                              setUnitRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, unitCode: nextCode, unitName: meta?.name || nextCode }
                                    : r
                                )
                              );
                            }}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
                          >
                            {uomOptions.map((u) => (
                              <option key={u.code} value={u.code}>
                                {u.code}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Label
                          </label>
                          <input
                            type="text"
                            value={row.unitName}
                            onChange={(e) =>
                              setUnitRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, unitName: e.target.value } : r))
                              )
                            }
                            className="w-full px-2 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            = {baseUnit} Factor
                          </label>
                          <input
                            type="number"
                            step="0.0001"
                            min="0.0001"
                            value={row.conversionFactor}
                            onChange={(e) =>
                              setUnitRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, conversionFactor: e.target.value } : r
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Selling ({sym})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.sellingPriceStr}
                            onChange={(e) =>
                              setUnitRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, sellingPriceStr: e.target.value } : r
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Min Sell Qty
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={row.minSellQtyStr}
                            onChange={(e) =>
                              setUnitRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, minSellQtyStr: e.target.value } : r
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Unit Barcode
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={row.barcode}
                              onChange={(e) =>
                                setUnitRows((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, barcode: e.target.value } : r))
                                )
                              }
                              placeholder="Barcode"
                              className="w-full px-2 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
                            />
                            <button
                              type="button"
                              onClick={() => setScanTarget(idx)}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 shrink-0"
                              title="Scan unit barcode"
                            >
                              <Camera className="w-3.5 h-3.5 text-[#2563EB]" />
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                        <div className="flex flex-wrap items-center gap-3 text-slate-700 dark:text-slate-300">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={row.allowSelling}
                              onChange={(e) =>
                                setUnitRows((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, allowSelling: e.target.checked } : r
                                  )
                                )
                              }
                              className="accent-[#2563EB]"
                            />
                            Sell on POS
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={row.allowPurchasing}
                              onChange={(e) =>
                                setUnitRows((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, allowPurchasing: e.target.checked } : r
                                  )
                                )
                              }
                              className="accent-[#2563EB]"
                            />
                            Allow Purchasing
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name="defaultSellingUnit"
                              checked={row.isDefaultSelling}
                              onChange={() =>
                                setUnitRows((prev) =>
                                  prev.map((r, i) => ({ ...r, isDefaultSelling: i === idx }))
                                )
                              }
                              className="accent-[#2563EB]"
                            />
                            Default Sell
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name="defaultPurchaseUnit"
                              checked={row.isDefaultPurchase}
                              onChange={() =>
                                setUnitRows((prev) =>
                                  prev.map((r, i) => ({ ...r, isDefaultPurchase: i === idx }))
                                )
                              }
                              className="accent-[#2563EB]"
                            />
                            Default Purchase
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={row.isActive}
                              onChange={(e) =>
                                setUnitRows((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, isActive: e.target.checked } : r
                                  )
                                )
                              }
                              className="accent-[#2563EB]"
                            />
                            Active
                          </label>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setUnitRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline font-medium"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'branches' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Optional branch-specific selling prices for base unit <strong className="font-mono">{baseUnit}</strong>.
                Leave blank to inherit the central catalog selling price ({sym}{' '}
                {Number(sellStr || '0').toFixed(2)}).
              </p>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 border border-[#E2E8F0] dark:border-slate-800 rounded-xl bg-white dark:bg-[#111C2E]">
                {branches
                  .filter((b) => availableBranchIds.includes(b.branchId))
                  .map((b) => (
                    <div key={b.branchId} className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-[#0F172A] dark:text-white">{b.branchName}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-slate-500">{sym}</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder={sellStr || '0.00'}
                          value={branchPriceStrs[b.branchId] || ''}
                          onChange={(e) =>
                            setBranchPriceStrs((prev) => ({ ...prev, [b.branchId]: e.target.value }))
                          }
                          className="w-32 px-2.5 py-1.5 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-white text-right"
                        />
                      </div>
                    </div>
                  ))}
                {availableBranchIds.length === 0 && (
                  <div className="p-4 text-xs text-slate-500 text-center">
                    Assign at least one branch in the Core tab first.
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'bundle' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-4 flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2.5 text-xs font-bold text-[#0F172A] dark:text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isBundle}
                    onChange={(e) => setIsBundle(e.target.checked)}
                    className="accent-[#2563EB] w-4 h-4"
                  />
                  Configure this item as a Product Bundle / Combo Kit
                </label>
                {isBundle && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={bundleDeductionMode}
                      onChange={(e) => setBundleDeductionMode(e.target.value as BundleDeductionMode)}
                      className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0F172A] text-[#0F172A] dark:text-white"
                    >
                      <option value="components_on_sale">Deduct Components Automatically on POS Sale</option>
                      <option value="assembled_stock">Deduct Pre-Assembled Bundle Stock</option>
                    </select>
                  </div>
                )}
              </div>

              {isBundle && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-7">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Add Component Product
                      </label>
                      <select
                        value={bundleCandidateId}
                        onChange={(e) => setBundleCandidateId(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
                      >
                        <option value="">Select product to include...</option>
                        {products
                          .filter(
                            (p) =>
                              p.status === 'active' &&
                              p.productId !== editingProduct?.productId &&
                              !p.isBundle
                          )
                          .map((p) => (
                            <option key={p.productId} value={p.productId}>
                              {p.name} ({p.sku}) · {p.baseUnit || p.unit || 'PCS'}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Qty per Bundle
                      </label>
                      <input
                        type="number"
                        step="0.0001"
                        min="0.0001"
                        value={bundleCandidateQty}
                        onChange={(e) => setBundleCandidateQty(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="button"
                        disabled={!bundleCandidateId}
                        onClick={handleAddBundleComponent}
                        className="w-full inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    </div>
                  </div>

                  <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111C2E]">
                    <table className="w-full text-xs">
                      <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800">
                        <tr>
                          <th className="text-left px-3 py-2 font-semibold">Component</th>
                          <th className="text-right px-3 py-2 font-semibold">Qty</th>
                          <th className="text-left px-3 py-2 font-semibold">Unit</th>
                          <th className="text-right px-3 py-2 font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                        {bundleItems.map((item, idx) => (
                          <tr key={item.productId}>
                            <td className="px-3 py-2 font-medium text-[#0F172A] dark:text-white">
                              {item.productName}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {item.quantity}
                            </td>
                            <td className="px-3 py-2 font-mono">{item.unitCode}</td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setBundleItems((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-rose-600 dark:text-rose-400 hover:underline"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))}
                        {bundleItems.length === 0 && (
                          <tr>
                            <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                              No components added to this bundle yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {previewBundleStats && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] text-xs">
                      <div>
                        <p className="text-[11px] text-slate-500">Component Cost</p>
                        <p className="font-bold text-[#0F172A] dark:text-white tabular-nums">
                          {formatMoney(previewBundleStats.totalComponentCostMinor, sym)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">Standalone Value</p>
                        <p className="font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                          {formatMoney(previewBundleStats.totalStandaloneSellingMinor, sym)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">Bundle Margin</p>
                        <p className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatMoney(previewBundleStats.marginMinor, sym)} ({previewBundleStats.marginPct.toFixed(1)}%)
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">Available to Sell</p>
                        <div className="mt-0.5">
                          <StatusBadge
                            tone={previewBundleStats.maxBundlesAvailable > 0 ? 'success' : 'danger'}
                          >
                            {previewBundleStats.maxBundlesAvailable} bundles
                          </StatusBadge>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800">
          <div className="text-[11px] text-slate-600 dark:text-slate-400">
            Type: <strong>{ITEM_CLASSIFICATION_LABELS[itemType]}</strong> · Base Unit:{' '}
            <strong className="font-mono">{baseUnit}</strong>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || availableBranchIds.length === 0}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Item'}
            </button>
          </div>
        </div>
      </form>

      {scanTarget !== null && (
        <Suspense fallback={null}>
          <BarcodeScannerModal
            open={scanTarget !== null}
            onClose={() => setScanTarget(null)}
            onDetected={(raw) => {
              const clean = normalizeScannerInput(raw);
              if (!clean) return false;
              if (scanTarget === 'primary') {
                setBarcode(clean);
                notify('success', 'Barcode Captured', `Primary barcode set to ${clean}.`);
              } else if (typeof scanTarget === 'number') {
                setUnitRows((prev) =>
                  prev.map((r, i) => (i === scanTarget ? { ...r, barcode: clean } : r))
                );
                notify('success', 'Unit Barcode Captured', `Unit barcode set to ${clean}.`);
              }
              return true;
            }}
            mode="capture"
            singleScan
            title="Scan Item Barcode"
            subtitle="Scan barcode to populate this field automatically"
          />
        </Suspense>
      )}
    </div>
  );
}
