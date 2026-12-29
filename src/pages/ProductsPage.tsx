import React, { Suspense, lazy, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Archive,
  Camera,
  Copy,
  Edit3,
  FolderPlus,
  Package,
  Plus,
  RotateCcw,
  Ruler,
  Search,
  Tags,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { isCashierOnlyRole } from '../lib/permissions';
const BarcodeScannerModal = lazy(() =>
  import('../components/BarcodeScannerModal').then((m) => ({ default: m.BarcodeScannerModal }))
);
import { ConfirmDialog } from '../components/ConfirmDialog';
import { QuotaStatusBar } from '../components/FeatureGate';
import { ManageUomsModal } from '../components/ManageUomsModal';
import { ProductFormModal } from '../components/ProductFormModal';
const ProductImportModal = lazy(() =>
  import('../components/ProductImportModal').then((m) => ({ default: m.ProductImportModal }))
);
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAssignedToBranch, normalizeScannerInput } from '../lib/barcode';
import {
  ITEM_CLASSIFICATION_LABELS,
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { computeConsolidatedBranchStock } from '../lib/multiLocationInventory';
import { formatMoney } from '../lib/money';
import {
  buildCategoryLabelMap,
  getCategoryFilterIds,
  getOrderedCategoryOptions,
} from '../lib/categoryHierarchy';
import { sanitizeImageSrc } from '../lib/url';
import {
  createCategory,
  deleteArchivedProduct,
  duplicateProduct,
  safeArchiveProduct,
  updateProduct,
} from '../services/catalogService';
import {
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import type { ItemClassification, Product } from '../types/pos';

type ClassificationFilterTab = 'all' | ItemClassification | 'bundle';

const CLASSIFICATION_TABS: Array<{ key: ClassificationFilterTab; label: string }> = [
  { key: 'all', label: 'All Items' },
  { key: 'sellable', label: 'Sellable' },
  { key: 'raw_material', label: 'Raw Materials' },
  { key: 'consumable', label: 'Consumables' },
  { key: 'packaging', label: 'Packaging' },
  { key: 'component', label: 'Components' },
  { key: 'service', label: 'Services' },
  { key: 'bundle', label: 'Bundles & Kits' },
];

export function ProductsPage() {
  const { organization, branches, activeBranchId, hasPermission, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const {
    products,
    categories,
    branchInventory,
    inventoryLocations,
    locationInventory,
    unitsOfMeasure,
    stockMovements,
  } = useCoreData();
  const { checkQuota, hasFeature } = useEntitlements();
  const { notify } = useToast();
  const productQuotaAllowed = checkQuota('products', 1).allowed;
  const wholesalePlanEnabled = hasFeature('wholesale_pricing');
  const [searchParams] = useSearchParams();
  const categoryParam = searchParams.get('category') || 'all';
  const queryParam = searchParams.get('q') || '';

  const [search, setSearch] = useState(queryParam);
  const deferredSearch = useDeferredValue(search);
  const [classFilter, setClassFilter] = useState<ClassificationFilterTab>('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [catFilter, setCatFilter] = useState(categoryParam);
  const [branchFilter, setBranchFilter] = useState<string>(activeBranchId || 'all');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  useEffect(() => {
    setCatFilter(categoryParam);
  }, [categoryParam]);

  useEffect(() => {
    if (queryParam) setSearch(queryParam);
  }, [queryParam]);

  useEffect(() => {
    if (activeBranchId) {
      setBranchFilter(activeBranchId);
    }
  }, [activeBranchId]);

  const [showProductModal, setShowProductModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showUomModal, setShowUomModal] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deletingProduct, setDeletingProduct] = useState(false);
  const [showCatModal, setShowCatModal] = useState(false);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');

  const sym = organization?.currencySymbol || 'GH₵';
  const canCreate = hasPermission('products.create');
  const canEdit = hasPermission('products.edit');
  const canArchive = hasPermission('products.delete');
  const canAdjustStock = hasPermission('inventory.adjust');

  const categoryMap = useMemo(() => buildCategoryLabelMap(categories), [categories]);

  const orderedCategoryOptions = useMemo(
    () => getOrderedCategoryOptions(categories),
    [categories]
  );

  const branchCodeMap = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b.branchName])),
    [branches]
  );

  const branchNameMap = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b.branchName])),
    [branches]
  );

  const locationsById = useMemo(
    () => new Map(inventoryLocations.map((l) => [l.locationId, l])),
    [inventoryLocations]
  );

  const productLocationsMap = useMemo(() => {
    const map = new Map<
      string,
      Array<{
        locationId: string;
        locationName: string;
        branchId: string;
        branchCode: string;
        qty: number;
        status: 'active' | 'archived';
      }>
    >();
    for (const li of locationInventory) {
      if (branchFilter !== 'all' && li.branchId !== branchFilter) continue;
      const loc = locationsById.get(li.locationId);
      const entry = {
        locationId: li.locationId,
        locationName: loc?.name || 'Location',
        branchId: li.branchId,
        branchCode: branchCodeMap.get(li.branchId) || 'Branch',
        qty: roundStockQty(Number(li.quantityOnHand || 0), 4),
        status: li.status === 'archived' ? ('archived' as const) : ('active' as const),
      };
      const existing = map.get(li.productId);
      if (existing) {
        existing.push(entry);
      } else {
        map.set(li.productId, [entry]);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        return a.locationName.localeCompare(b.locationName);
      });
    }
    return map;
  }, [locationInventory, branchFilter, locationsById, branchCodeMap]);

  const stockBranchId = branchFilter === 'all' ? activeBranchId : branchFilter;

  const stockInBranch = useMemo(() => {
    const map = new Map<string, number>();
    const branchIdsByProduct = new Map<string, Set<string>>();

    const addBranchForProduct = (productId: string, branchId: string) => {
      if (!branchId) return;
      let set = branchIdsByProduct.get(productId);
      if (!set) {
        set = new Set<string>();
        branchIdsByProduct.set(productId, set);
      }
      set.add(branchId);
    };

    for (const li of locationInventory) {
      if (branchFilter !== 'all' && li.branchId !== branchFilter) continue;
      addBranchForProduct(li.productId, li.branchId);
    }
    for (const bi of branchInventory) {
      if (branchFilter !== 'all' && bi.branchId !== branchFilter) continue;
      addBranchForProduct(bi.productId, bi.branchId);
    }

    for (const p of products) {
      if (branchFilter !== 'all') {
        const consolidated = computeConsolidatedBranchStock({
          branchId: branchFilter,
          productId: p.productId,
          locationInventory,
          branchInventory,
        });
        map.set(p.productId, consolidated.totalOnHand);
      } else {
        const productBranchIds = branchIdsByProduct.get(p.productId);
        if (!productBranchIds || productBranchIds.size === 0) {
          map.set(p.productId, 0);
          continue;
        }
        let total = 0;
        for (const brId of productBranchIds) {
          total += computeConsolidatedBranchStock({
            branchId: brId,
            productId: p.productId,
            locationInventory,
            branchInventory,
          }).totalOnHand;
        }
        map.set(p.productId, roundStockQty(total, 4));
      }
    }
    return map;
  }, [products, locationInventory, branchInventory, branchFilter]);

  const branchInvInBranch = useMemo(() => {
    const map = new Map<string, (typeof branchInventory)[number]>();
    for (const i of branchInventory) {
      if (i.branchId === stockBranchId) map.set(i.productId, i);
    }
    return map;
  }, [branchInventory, stockBranchId]);

  const filteredProducts = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return products.filter((p) => {
      const norm = normalizeProduct(p);
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (catFilter !== 'all') {
        const matchIds = getCategoryFilterIds(catFilter, categories);
        if (!p.categoryId || !matchIds.has(p.categoryId)) return false;
      }
      if (branchFilter !== 'all' && !isProductAssignedToBranch(p, branchFilter)) return false;
      if (classFilter === 'bundle') {
        if (!p.isBundle) return false;
      } else if (classFilter !== 'all' && norm.itemType !== classFilter) {
        return false;
      }
      if (!q) return true;
      const locMatch = (productLocationsMap.get(p.productId) || []).some((l) =>
        l.locationName.toLowerCase().includes(q)
      );
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.brand && p.brand.toLowerCase().includes(q)) ||
        norm.units.some((u) => u.barcode && u.barcode.toLowerCase().includes(q)) ||
        locMatch
      );
    });
  }, [products, categories, statusFilter, catFilter, branchFilter, classFilter, deferredSearch, productLocationsMap]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, catFilter, branchFilter, classFilter]);

  const paginatedProducts = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredProducts.slice(start, start + pageSize);
  }, [filteredProducts, page]);

  const catalogKpis = useMemo(() => {
    let activeCount = 0;
    let totalStockUnits = 0;
    let inventoryCostMinor = 0;
    let lowStockCount = 0;
    for (const p of filteredProducts) {
      const norm = normalizeProduct(p);
      if (p.status === 'active') activeCount += 1;
      if (!norm.trackInventory) continue;
      const qty = stockInBranch.get(p.productId) ?? 0;
      const inv = branchInvInBranch.get(p.productId);
      const cost = (branchFilter !== 'all' ? inv?.costPriceMinor : undefined) ?? p.costPriceMinor;
      const reorder = inv?.reorderLevel ?? p.minimumStock;
      totalStockUnits += Math.max(0, qty);
      inventoryCostMinor += Math.max(0, qty) * cost;
      if (p.status === 'active' && qty <= reorder) lowStockCount += 1;
    }
    return {
      totalCount: filteredProducts.length,
      activeCount,
      totalStockUnits,
      inventoryCostMinor,
      lowStockCount,
    };
  }, [filteredProducts, stockInBranch, branchInvInBranch, branchFilter]);

  const openCreateModal = () => {
    setEditingProduct(null);
    setShowProductModal(true);
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setShowProductModal(true);
  };

  const handleDuplicate = async (p: Product) => {
    if (!organization) return;
    try {
      const result = await duplicateProduct(p, organization.organizationId);
      const locationSuffix =
        result.copiedLocationNames.length > 0
          ? ` in ${result.copiedLocationNames.join(', ')}`
          : '';
      notify('success', 'Item Duplicated', `Created copy of "${p.name}"${locationSuffix}.`);
    } catch (err) {
      notify('error', 'Duplicate Failed', err instanceof Error ? err.message : 'Unable to duplicate item.');
    }
  };

  const handleCameraBarcodeDetected = (rawCode: string): boolean => {
    const cleanCode = normalizeScannerInput(rawCode);
    if (!cleanCode) return false;
    const lower = cleanCode.toLowerCase();
    const isUpcOrEan = /^\d{12,13}$/.test(cleanCode);
    const ean13Eq = isUpcOrEan && cleanCode.length === 12 ? `0${cleanCode}` : cleanCode;
    const upc12Eq =
      isUpcOrEan && cleanCode.length === 13 && cleanCode.startsWith('0')
        ? cleanCode.slice(1)
        : cleanCode;

    const barcodeMatches = (candidate?: string): boolean => {
      if (!candidate) return false;
      const norm = normalizeScannerInput(candidate);
      if (!norm) return false;
      if (norm.toLowerCase() === lower) return true;
      if (isUpcOrEan && /^\d{12,13}$/.test(norm)) {
        const as13 = norm.length === 12 ? `0${norm}` : norm;
        return as13 === ean13Eq || norm === upc12Eq;
      }
      return false;
    };

    const existing = products.find(
      (p) =>
        barcodeMatches(p.barcode) ||
        normalizeScannerInput(p.sku).toLowerCase() === lower ||
        p.units?.some((u) => u.isActive !== false && barcodeMatches(u.barcode))
    );
    if (existing) {
      setSearch(existing.barcode || existing.sku);
      notify('info', 'Item Found', `Matched "${existing.name}" (${existing.sku}).`);
      return true;
    }

    setSearch(cleanCode);
    notify('info', 'No Match Found', `No catalog item matched barcode ${cleanCode}.`);
    return true;
  };

  const handleArchiveToggle = async (p: Product) => {
    if (!organization) return;
    const nextStatus = p.status === 'active' ? 'archived' : 'active';
    try {
      if (nextStatus === 'archived') {
        const hasHistory = stockMovements.some((m) => m.productId === p.productId);
        await safeArchiveProduct({
          productId: p.productId,
          organizationId: organization.organizationId,
          hasMovementHistory: hasHistory,
        });
      } else {
        await updateProduct(p.productId, organization.organizationId, { status: 'active' });
      }
      notify('info', 'Item Status Updated', `${p.name} marked ${nextStatus}.`);
    } catch (err) {
      notify('error', 'Error', err instanceof Error ? err.message : 'Action failed');
    }
  };

  const deleteTargetRemainingUnits = useMemo(() => {
    if (!deleteTarget) return 0;
    const targetLocRows = locationInventory.filter((li) => li.productId === deleteTarget.productId);
    if (targetLocRows.length > 0) {
      return roundStockQty(
        targetLocRows.reduce((sum, li) => sum + Math.max(0, Number(li.quantityOnHand || 0)), 0),
        4
      );
    }
    return roundStockQty(
      branchInventory
        .filter((inv) => inv.productId === deleteTarget.productId)
        .reduce((sum, inv) => sum + Math.max(0, inv.quantityAvailable || 0), 0),
      4
    );
  }, [deleteTarget, locationInventory, branchInventory]);

  const handleConfirmDeleteProduct = async () => {
    if (!organization || !deleteTarget) return;
    setDeletingProduct(true);
    try {
      await deleteArchivedProduct({
        productId: deleteTarget.productId,
        organizationId: organization.organizationId,
      });
      if (selectedProductId === deleteTarget.productId) {
        setSelectedProductId(null);
      }
      notify('success', 'Product Deleted', `"${deleteTarget.name}" has been permanently deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      notify(
        'error',
        'Delete Failed',
        err instanceof Error ? err.message : 'Unable to permanently delete product.'
      );
    } finally {
      setDeletingProduct(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !catName.trim()) return;
    try {
      await createCategory(organization.organizationId, { name: catName, description: catDesc });
      setCatName('');
      setCatDesc('');
      setShowCatModal(false);
      notify('success', 'Category Added', `${catName} is now available.`);
    } catch (err) {
      notify('error', 'Error', err instanceof Error ? err.message : 'Failed to create category');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Inventory / Catalog"
        title="Products"
        subtitle="Manage products, prices, barcodes, and stock by branch."
        icon={<Package className="w-5 h-5" />}
        actions={
          <>
            <button
              type="button"
              onClick={() => setShowUomModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:border-[#2563EB]/60 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors whitespace-nowrap"
            >
              <Ruler className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
              Manage UOMs ({unitsOfMeasure.length})
            </button>
            {canCreate && (
              <>
                <button
                  type="button"
                  onClick={() => setShowCatModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:border-[#2563EB]/60 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                  Add Category
                </button>
                <button
                  type="button"
                  onClick={() => setShowImportModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:border-[#2563EB]/60 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                  Import Excel / CSV
                </button>
                <button
                  type="button"
                  disabled={!productQuotaAllowed}
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-bold shadow-sm shadow-blue-700/25 transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Item
                </button>
              </>
            )}
          </>
        }
      />

      {/* Unified Search, Classification Tabs & Filters */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search items by name, SKU, barcode, brand, or location..."
              aria-label="Global product search by product name or SKU"
              className="w-full pl-9 pr-8 py-1.5 text-xs bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear product search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-semibold bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
          >
            <option value="all">All Branches</option>
            {branches.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.branchName}
              </option>
            ))}
          </select>
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-semibold bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
          >
            <option value="all">All Categories</option>
            {orderedCategoryOptions.map(({ category: c, label }) => (
              <option key={c.categoryId} value={c.categoryId}>
                {label}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'active' | 'archived' | 'all')}
            className="px-3 py-1.5 text-xs font-semibold bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
          >
            <option value="active">Active Only</option>
            <option value="archived">Archived</option>
            <option value="all">All Products</option>
          </select>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
            title="Scan a barcode by camera to find an existing item"
          >
            <Camera className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
            <span className="hidden sm:inline">Scan</span>
          </button>
          <span className="text-xs tabular-nums text-[#64748B] dark:text-slate-400 px-1">
            {filteredProducts.length} / {products.length}
          </span>
        </div>
        <div className="flex items-center gap-1 overflow-x-auto pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
          {CLASSIFICATION_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setClassFilter(t.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                classFilter === t.key
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          title="Matching SKUs"
          value={catalogKpis.totalCount}
          icon={<Package className="w-4 h-4" />}
          iconTone="blue"
          subtitle={`${catalogKpis.activeCount} active in filter`}
        />
        <KpiCard
          title="Units On Hand"
          value={catalogKpis.totalStockUnits.toLocaleString()}
          icon={<Tags className="w-4 h-4" />}
          iconTone="teal"
          subtitle={branchFilter === 'all' ? 'Across all branches & locations' : (branchNameMap.get(branchFilter) || 'Branch units')}
        />
        <KpiCard
          title="Stock Cost Value"
          value={formatMoney(catalogKpis.inventoryCostMinor, sym)}
          icon={<Package className="w-4 h-4" />}
          iconTone="navy"
          subtitle="Cost valuation of matching SKUs"
        />
        <KpiCard
          title="Low Stock Alerts"
          value={catalogKpis.lowStockCount}
          icon={<Archive className="w-4 h-4" />}
          iconTone={catalogKpis.lowStockCount > 0 ? 'warning' : 'success'}
          subtitle={catalogKpis.lowStockCount > 0 ? 'At or below reorder threshold' : 'All filtered SKUs healthy'}
        />
      </div>
      )}

      <QuotaStatusBar resource="products" label="Product Catalog SKUs" />

      {/* Products Table */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/70 border-b border-[#E2E8F0] dark:border-slate-800 text-[11px] uppercase tracking-wider text-[#64748B] dark:text-slate-400">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Product</th>
                <th className="text-left px-4 py-3 font-semibold">SKU / Barcode</th>
                <th className="text-left px-4 py-3 font-semibold">Category</th>
                <th className="text-left px-4 py-3 font-semibold">Branches</th>
                <th className="text-left px-4 py-3 font-semibold">Locations</th>
                <th className="text-right px-4 py-3 font-semibold">Cost</th>
                <th className="text-right px-4 py-3 font-semibold">Selling</th>
                <th className="text-right px-4 py-3 font-semibold">
                  {branchFilter === 'all' ? 'Total Stock' : 'Branch Stock'}
                </th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
                <th className="text-right px-4 py-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {paginatedProducts.map((p) => {
                const branchLabels = !p.availableBranchIds
                  ? branchFilter !== 'all'
                    ? branchNameMap.get(branchFilter) || 'Branch'
                    : 'All Branches'
                  : p.availableBranchIds.length === 0
                    ? 'Unassigned'
                    : p.availableBranchIds.length === 1
                      ? branchNameMap.get(p.availableBranchIds[0]) || 'Branch'
                      : branchFilter !== 'all' && p.availableBranchIds.includes(branchFilter)
                        ? branchNameMap.get(branchFilter) || 'Branch'
                        : p.availableBranchIds
                            .map((id) => branchNameMap.get(id))
                            .filter(Boolean)
                            .join(', ') || 'Assigned';
                const isRowActive =
                  editingProduct?.productId === p.productId || selectedProductId === p.productId;
                return (
                <tr
                  key={p.productId}
                  data-active={isRowActive ? 'true' : undefined}
                  aria-selected={isRowActive}
                  onClick={() => setSelectedProductId(p.productId)}
                  className="group cursor-pointer transition-colors"
                >
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-9 h-9 shrink-0 overflow-hidden text-[#2563EB] dark:text-blue-400">
                        {(() => {
                          const safeImg = sanitizeImageSrc(p.imageUrl);
                          return safeImg ? (
                            <img
                              src={safeImg}
                              alt={p.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Package className="w-4 h-4" />
                          );
                        })()}
                      </div>
                      <div>
                        <p className="text-xs font-bold text-[#0F172A] dark:text-slate-100">{p.name}</p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          {(() => {
                            const norm = normalizeProduct(p);
                            return (
                              <>
                                {ITEM_CLASSIFICATION_LABELS[norm.itemType]} · {norm.baseUnit}
                                {norm.units.length > 1 ? ` (${norm.units.length} units)` : ''}
                                {p.isBundle ? ' · Bundle' : ''}
                                {!norm.canSell ? ' · Non-POS' : ''}
                              </>
                            );
                          })()}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-800 dark:text-slate-200">
                    <div>{p.sku}</div>
                    {p.barcode && <div className="text-[11px] text-slate-600 dark:text-slate-400">{p.barcode}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300">
                    {(p.categoryId && categoryMap.get(p.categoryId)) || 'Uncategorized'}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-700 dark:text-slate-300">
                    {branchLabels}
                  </td>
                  <td className="px-4 py-2.5 text-xs">
                    {(() => {
                      const locs = productLocationsMap.get(p.productId) || [];
                      if (locs.length === 0) {
                        return (
                          <span className="text-slate-400 dark:text-slate-500">—</span>
                        );
                      }
                      const norm = normalizeProduct(p);
                      return (
                        <div className="flex flex-wrap gap-1 max-w-[260px]">
                          {locs.map((loc) => (
                            <Link
                              key={`${p.productId}_${loc.locationId}`}
                              to={`/locations/${loc.locationId}`}
                              onClick={(e) => e.stopPropagation()}
                              title={`${loc.locationName} — ${loc.qty} ${norm.baseUnit}${loc.status === 'archived' ? ' (archived)' : ''}`}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap transition-colors ${
                                loc.status === 'archived'
                                  ? 'border-dashed border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-950/60'
                                  : 'border-[#DCE4F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0E1829] text-[#0F172A] dark:text-slate-200 hover:border-teal-400 dark:hover:border-teal-500'
                              }`}
                            >
                              <span>{loc.locationName}</span>
                              {norm.trackInventory && (
                                <span className="tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                                  ({loc.qty})
                                </span>
                              )}
                              {loc.status === 'archived' && (
                                <span className="text-[10px] italic">archived</span>
                              )}
                            </Link>
                          ))}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-4 py-2.5 text-right text-xs tabular-nums text-slate-700 dark:text-slate-300">
                    {formatMoney(
                      (branchFilter !== 'all'
                        ? branchInvInBranch.get(p.productId)?.costPriceMinor
                        : undefined) ?? p.costPriceMinor,
                      sym
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right text-xs tabular-nums font-bold text-[#0F172A] dark:text-slate-100">
                    {normalizeProduct(p).canSell
                      ? formatMoney(
                          (branchFilter !== 'all'
                            ? branchInvInBranch.get(p.productId)?.sellingPriceMinor
                            : undefined) ?? p.sellingPriceMinor,
                          sym
                        )
                      : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right text-xs tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                    {normalizeProduct(p).trackInventory
                      ? `${stockInBranch.get(p.productId) ?? 0} ${normalizeProduct(p).baseUnit}`
                      : 'Service'}
                  </td>
                  <td className="px-4 py-2.5 text-xs capitalize">
                    <StatusBadge tone={p.status === 'active' ? 'success' : 'neutral'}>
                      {p.status}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditModal(p);
                          }}
                          className="p-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#EFF6FF] dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                          title="Edit Item"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                        </button>
                      )}
                      {canCreate && productQuotaAllowed && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDuplicate(p);
                          }}
                          className="p-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#0D9488] hover:bg-teal-50 dark:hover:bg-teal-950/40 transition-colors cursor-pointer"
                          title="Duplicate Item"
                        >
                          <Copy className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                        </button>
                      )}
                      {canArchive && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleArchiveToggle(p);
                            }}
                            className="p-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors cursor-pointer"
                            title={p.status === 'active' ? 'Archive Item' : 'Restore Item'}
                          >
                            {p.status === 'active' ? (
                              <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                            )}
                          </button>
                          {p.status === 'archived' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteTarget(p);
                              }}
                              className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-[#0B1320] hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
                              title="Delete Permanently"
                              aria-label={`Delete ${p.name} permanently`}
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
              })}
              {filteredProducts.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No catalog items match your current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
          {paginatedProducts.map((p) => {
            const norm = normalizeProduct(p);
            const priceMinor = (branchFilter !== 'all' ? branchInvInBranch.get(p.productId)?.sellingPriceMinor : undefined) ?? p.sellingPriceMinor;
            return (
              <div key={p.productId} onClick={() => setSelectedProductId(p.productId)} className="p-3.5 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-[#0F172A] dark:text-white truncate">{p.name}</p>
                    <p className="font-mono text-[11px] text-slate-500">{p.sku} · {(p.categoryId && categoryMap.get(p.categoryId)) || 'Uncategorized'}</p>
                  </div>
                  <StatusBadge tone={p.status === 'active' ? 'success' : 'neutral'}>{p.status}</StatusBadge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-sm text-[#0F172A] dark:text-white">
                      {norm.canSell ? formatMoney(priceMinor, sym) : 'Non-POS'}
                    </span>
                    <span className="ml-2 font-mono text-slate-500">
                      {norm.trackInventory ? `${stockInBranch.get(p.productId) ?? 0} ${norm.baseUnit}` : 'Service'}
                    </span>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(p);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-[11px] font-semibold text-[#334155] dark:text-slate-200 transition-colors"
                    >
                      Edit
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {filteredProducts.length === 0 && (
            <p className="p-6 text-center text-xs text-slate-500">No catalog items match your current filter.</p>
          )}
        </div>
        <TablePagination
          page={page}
          pageSize={pageSize}
          totalItems={filteredProducts.length}
          onPageChange={setPage}
        />
      </div>

      {/* Upgraded Multi-Section Product Modal */}
      {organization && (
        <ProductFormModal
          open={showProductModal}
          onClose={() => setShowProductModal(false)}
          organization={organization}
          branches={branches}
          activeBranchId={activeBranchId}
          branchFilter={branchFilter}
          categories={categories}
          products={products}
          branchInventory={branchInventory}
          inventoryLocations={inventoryLocations}
          unitsOfMeasure={unitsOfMeasure}
          editingProduct={editingProduct}
          wholesalePlanEnabled={wholesalePlanEnabled}
          onSaved={(savedBranches) => {
            if (
              branchFilter !== 'all' &&
              savedBranches.length > 0 &&
              !savedBranches.includes(branchFilter)
            ) {
              setBranchFilter(savedBranches[0]);
            }
          }}
        />
      )}

      {/* Manage UOMs Modal */}
      {organization && (
        <ManageUomsModal
          open={showUomModal}
          onClose={() => setShowUomModal(false)}
          organizationId={organization.organizationId}
          unitsOfMeasure={unitsOfMeasure}
          canManage={canCreate || canEdit || canArchive}
        />
      )}

      {/* Category Modal */}
      {showCatModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/70 p-4"
          onClick={() => setShowCatModal(false)}
        >
          <form
            onSubmit={(e) => void handleCreateCategory(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 overflow-hidden shadow-[0_24px_64px_-20px_rgba(15,23,42,0.45)]"
          >
            <div className="px-4 py-3 bg-gradient-to-r from-[#0F1F38] to-[#1E3352] text-white flex items-center justify-between gap-2 border-b border-white/10">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-[#2563EB] shadow-sm shadow-blue-900/40 text-white flex items-center justify-center shrink-0">
                  <FolderPlus className="w-4 h-4" />
                </span>
                <h3 className="text-[13.5px] font-bold tracking-tight text-white truncate">
                  New Product Category
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                aria-label="Close category dialog"
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Name <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 rounded-xl text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Description
                </label>
                <input
                  type="text"
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 rounded-xl text-[#0F172A] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0E1729] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                className="h-9 px-4 rounded-xl border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-bold shadow-sm shadow-blue-700/25 transition-colors"
              >
                Save Category
              </button>
            </div>
          </form>
        </div>
      )}

      {organization && showImportModal && (
        <Suspense fallback={null}>
          <ProductImportModal
            open={showImportModal}
            onClose={() => setShowImportModal(false)}
            organizationId={organization.organizationId}
            currencySymbol={sym}
            branches={branches}
            activeBranchId={activeBranchId}
            products={products}
            categories={categories}
            canEditProducts={canEdit}
            canAdjustStock={canAdjustStock}
            onImported={(importedBranches) => {
              if (
                branchFilter !== 'all' &&
                importedBranches.length > 0 &&
                !importedBranches.includes(branchFilter)
              ) {
                setBranchFilter(importedBranches[0]);
              }
            }}
          />
        </Suspense>
      )}

      {scannerOpen && (
        <Suspense fallback={null}>
          <BarcodeScannerModal
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            onDetected={handleCameraBarcodeDetected}
            mode="capture"
            singleScan
            title="Scan Barcode to Find Item"
            subtitle="Scan a base or unit barcode to locate it in the catalog"
          />
        </Suspense>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        destructive
        loading={deletingProduct}
        confirmLabel="Delete Permanently"
        title={deleteTarget ? `Permanently Delete "${deleteTarget.name}"?` : 'Delete Product?'}
        description={
          deleteTarget
            ? `This will permanently remove "${deleteTarget.name}" (${deleteTarget.sku}) from Products & Catalog, branch stock records, and all warehouse/store locations${
                deleteTargetRemainingUnits > 0
                  ? ` (${deleteTargetRemainingUnits} remaining unit(s) across branches)`
                  : ''
              }. Historical sales, purchases, and movement logs remain preserved. This action cannot be undone.`
            : ''
        }
        onConfirm={() => void handleConfirmDeleteProduct()}
        onCancel={() => {
          if (!deletingProduct) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
