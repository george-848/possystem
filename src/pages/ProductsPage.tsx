import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Archive,
  Camera,
  Edit3,
  FolderPlus,
  Package,
  Plus,
  Search,
  Tags,
  Upload,
  X,
} from 'lucide-react';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { QuotaStatusBar } from '../components/FeatureGate';
import { ProductImportModal } from '../components/ProductImportModal';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAssignedToBranch, normalizeScannerInput } from '../lib/barcode';
import { formatMoney, fromMinorUnits, TAX_CATEGORY_LABELS, toMinorUnits } from '../lib/money';
import { sanitizeHttpUrl } from '../lib/url';
import {
  createCategory,
  createProduct,
  updateProduct,
} from '../services/catalogService';
import {
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import type { Product, TaxCategory } from '../types/pos';

export function ProductsPage() {
  const { organization, branches, activeBranchId, hasPermission } = useAuth();
  const { products, categories, branchInventory } = useData();
  const { checkQuota, hasFeature } = useEntitlements();
  const { notify } = useToast();
  const productQuotaAllowed = checkQuota('products', 1).allowed;
  const wholesalePlanEnabled = hasFeature('wholesale_pricing');
  const [searchParams] = useSearchParams();
  const categoryParam = searchParams.get('category') || 'all';
  const queryParam = searchParams.get('q') || '';

  const [search, setSearch] = useState(queryParam);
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
  const [scannerContext, setScannerContext] = useState<'form' | 'lookup' | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [showCatModal, setShowCatModal] = useState(false);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');

  // Form states
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState('pcs');
  const [costStr, setCostStr] = useState('');
  const [sellStr, setSellStr] = useState('');
  const [wholesaleStr, setWholesaleStr] = useState('');
  const [taxCategory, setTaxCategory] = useState<TaxCategory>('exempt');
  const [taxCategoryOverride, setTaxCategoryOverride] = useState(false);
  const [minimumStock, setMinimumStock] = useState('5');
  const [initialQty, setInitialQty] = useState('0');
  const [imageUrl, setImageUrl] = useState('');
  const [description, setDescription] = useState('');
  const [availableBranchIds, setAvailableBranchIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const sym = organization?.currencySymbol || 'GH₵';
  const canCreate = hasPermission('products.create');
  const canEdit = hasPermission('products.edit');
  const canArchive = hasPermission('products.delete');
  const canAdjustStock = hasPermission('inventory.adjust');

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.categoryId, c.name])),
    [categories]
  );

  const branchCodeMap = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b.branchCode])),
    [branches]
  );

  const branchNameMap = useMemo(
    () => new Map(branches.map((b) => [b.branchId, `${b.branchCode} — ${b.branchName}`])),
    [branches]
  );

  const stockBranchId = branchFilter === 'all' ? activeBranchId : branchFilter;

  const stockInBranch = useMemo(() => {
    const map = new Map<string, number>();
    for (const i of branchInventory) {
      if (i.branchId === stockBranchId) map.set(i.productId, i.quantityAvailable);
    }
    return map;
  }, [branchInventory, stockBranchId]);

  const branchInvInBranch = useMemo(() => {
    const map = new Map<string, (typeof branchInventory)[number]>();
    for (const i of branchInventory) {
      if (i.branchId === stockBranchId) map.set(i.productId, i);
    }
    return map;
  }, [branchInventory, stockBranchId]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (branchFilter !== 'all' && !isProductAssignedToBranch(p, branchFilter)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.brand && p.brand.toLowerCase().includes(q))
      );
    });
  }, [products, statusFilter, catFilter, branchFilter, search]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, catFilter, branchFilter]);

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
      if (p.status === 'active') activeCount += 1;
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
    setName('');
    setSku('');
    setBarcode('');
    setCategoryId(categories[0]?.categoryId || '');
    setBrand('');
    setUnit('pcs');
    setCostStr('');
    setSellStr('');
    setWholesaleStr('');
    setTaxCategory('exempt');
    setTaxCategoryOverride(false);
    setMinimumStock('5');
    setInitialQty('0');
    setImageUrl('');
    setDescription('');
    const defaultBranchId =
      (branchFilter !== 'all' ? branchFilter : activeBranchId) || branches[0]?.branchId || '';
    setAvailableBranchIds(defaultBranchId ? [defaultBranchId] : []);
    setShowProductModal(true);
  };

  const openEditModal = (p: Product) => {
    const activeInv = branchInvInBranch.get(p.productId);
    const effectiveCost = activeInv?.costPriceMinor ?? p.costPriceMinor;
    const effectiveSell = activeInv?.sellingPriceMinor ?? p.sellingPriceMinor;
    setEditingProduct(p);
    setName(p.name);
    setSku(p.sku);
    setBarcode(p.barcode || '');
    setCategoryId(p.categoryId || '');
    setBrand(p.brand || '');
    setUnit(p.unit || 'pcs');
    setCostStr(fromMinorUnits(effectiveCost).toFixed(2));
    setSellStr(fromMinorUnits(effectiveSell).toFixed(2));
    setWholesaleStr(
      p.wholesalePriceMinor !== undefined
        ? fromMinorUnits(p.wholesalePriceMinor).toFixed(2)
        : ''
    );
    const hasExplicitOverride =
      p.taxCategoryOverride === true ||
      (p.taxCategoryOverride === undefined && p.taxCategory !== 'standard');
    setTaxCategoryOverride(hasExplicitOverride);
    setTaxCategory(
      hasExplicitOverride
        ? p.taxCategory
        : (organization?.defaultTaxCategory || p.taxCategory || 'exempt')
    );
    setMinimumStock(String(p.minimumStock));
    setImageUrl(p.imageUrl || '');
    setDescription(p.description || '');
    setAvailableBranchIds(p.availableBranchIds || branches.map((b) => b.branchId));
    setShowProductModal(true);
  };

  const duplicateBarcodeProduct = useMemo(() => {
    const normalized = normalizeScannerInput(barcode).toLowerCase();
    if (!normalized) return null;
    return (
      products.find(
        (p) =>
          p.productId !== editingProduct?.productId &&
          p.barcode &&
          normalizeScannerInput(p.barcode).toLowerCase() === normalized &&
          (availableBranchIds.length === 0 ||
            !p.availableBranchIds ||
            p.availableBranchIds.some((bid) => availableBranchIds.includes(bid)))
      ) || null
    );
  }, [barcode, products, editingProduct?.productId, availableBranchIds]);

  const handleCameraBarcodeDetected = (rawCode: string): boolean => {
    const cleanCode = normalizeScannerInput(rawCode);
    if (!cleanCode) return false;

    if (scannerContext === 'form') {
      setBarcode(cleanCode);
      const conflict = products.find(
        (p) =>
          p.productId !== editingProduct?.productId &&
          p.barcode &&
          normalizeScannerInput(p.barcode).toLowerCase() === cleanCode.toLowerCase() &&
          (availableBranchIds.length === 0 ||
            !p.availableBranchIds ||
            p.availableBranchIds.some((bid) => availableBranchIds.includes(bid)))
      );
      if (conflict) {
        notify(
          'info',
          'Barcode Already Exists',
          `Scanned ${cleanCode}, which is currently assigned to "${conflict.name}".`
        );
      } else {
        notify('success', 'Barcode Captured', `Barcode set to ${cleanCode}.`);
      }
      return true;
    }

    // Catalog lookup mode: open existing product if matched, otherwise pre-fill New Product modal
    const existing = products.find(
      (p) =>
        (p.barcode && normalizeScannerInput(p.barcode).toLowerCase() === cleanCode.toLowerCase()) ||
        normalizeScannerInput(p.sku).toLowerCase() === cleanCode.toLowerCase()
    );
    if (existing) {
      setSearch(cleanCode);
      notify(
        'info',
        'Product Already in Catalog',
        `Matched "${existing.name}" (${existing.sku}).`
      );
      return true;
    }

    if (canCreate && productQuotaAllowed) {
      openCreateModal();
      setBarcode(cleanCode);
      notify(
        'success',
        'New Barcode Ready',
        `No existing product matched ${cleanCode}. Fill in name and prices to save.`
      );
      return true;
    }

    setSearch(cleanCode);
    notify('info', 'No Match Found', `No catalog product matched barcode ${cleanCode}.`);
    return true;
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    if (availableBranchIds.length === 0) {
      notify('error', 'Select Branch', 'Select at least one branch where this product should appear.');
      return;
    }
    const trimmedImageUrl = imageUrl.trim();
    const safeImageUrl = trimmedImageUrl
      ? (sanitizeHttpUrl(trimmedImageUrl) ?? undefined)
      : undefined;
    if (trimmedImageUrl && !safeImageUrl) {
      notify('error', 'Invalid Image URL', 'Product image URL must start with http:// or https://.');
      return;
    }

    setSaving(true);
    try {
      const costPriceMinor = toMinorUnits(costStr);
      const sellingPriceMinor = toMinorUnits(sellStr);
      const wholesalePriceMinor = wholesalePlanEnabled
        ? wholesaleStr
          ? toMinorUnits(wholesaleStr)
          : undefined
        : editingProduct?.wholesalePriceMinor;
      const minStk = Math.max(0, Number.parseInt(minimumStock || '0', 10));

      if (editingProduct) {
        const activeInv = branchInvInBranch.get(editingProduct.productId);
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
            unit: unit.trim() || 'pcs',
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
          priceChanged
        );
        notify('success', 'Product Updated', `${name} and branch inventory prices saved.`);
      } else {
        const targetInitialBranchId = availableBranchIds.includes(activeBranchId)
          ? activeBranchId
          : availableBranchIds[0];

        await createProduct(organization.organizationId, {
          categoryId: categoryId || undefined,
          name,
          sku,
          barcode,
          brand,
          unit,
          imageUrl: safeImageUrl,
          description,
          costPriceMinor,
          sellingPriceMinor,
          wholesalePriceMinor,
          taxCategory,
          taxCategoryOverride,
          minimumStock: minStk,
          availableBranchIds,
          initialBranchId: targetInitialBranchId,
          initialQuantity: Math.max(0, Number.parseInt(initialQty || '0', 10)),
        });
        notify('success', 'Product Created', `${name} added to catalog.`);
      }
      if (branchFilter !== 'all' && !availableBranchIds.includes(branchFilter)) {
        setBranchFilter(availableBranchIds[0]);
      }
      setShowProductModal(false);
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveToggle = async (p: Product) => {
    if (!organization) return;
    const nextStatus = p.status === 'active' ? 'archived' : 'active';
    try {
      await updateProduct(p.productId, organization.organizationId, { status: nextStatus });
      notify('info', 'Product Status Updated', `${p.name} marked ${nextStatus}.`);
    } catch (err) {
      notify('error', 'Error', err instanceof Error ? err.message : 'Action failed');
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
        title="Central Product Catalog"
        subtitle="Manage master SKUs, pricing tiers, tax rules, barcodes, and multi-branch availability."
        icon={<Package className="w-5 h-5" />}
        actions={
          <>
            <Link
              to="/categories"
              className="api-pill-btn px-3.5 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap"
            >
              <Tags className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              Categories ({categories.length})
            </Link>
            {canCreate && (
              <>
                <button
                  type="button"
                  onClick={() => setShowCatModal(true)}
                  className="api-pill-btn px-3.5 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                  Add Category
                </button>
                <button
                  type="button"
                  onClick={() => setShowImportModal(true)}
                  className="api-pill-btn px-3.5 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                  Import Excel / CSV
                </button>
                <button
                  type="button"
                  disabled={!productQuotaAllowed}
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 enterprise-swing" />
                  New Product
                </button>
              </>
            )}
          </>
        }
      />

      {/* Global Real-Time Search Bar */}
      <div className="api-glass-card p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search products in real-time by product name or SKU (also matches barcode & brand)..."
            aria-label="Global product search by product name or SKU"
            className="w-full pl-10 pr-9 py-2 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-500 rounded-xl focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#172033]"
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
        <span className="text-xs font-mono tabular-nums text-[#64748B] dark:text-slate-400 px-1">
          {filteredProducts.length} / {products.length} products
        </span>
        <button
          type="button"
          onClick={() => setScannerContext('lookup')}
          className="api-pill-btn px-3.5 py-2 text-xs font-semibold text-[#172033] dark:text-slate-200 whitespace-nowrap cursor-pointer"
          title="Scan a barcode by camera to find an existing product or start registering a new one"
        >
          <Camera className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
          <span className="hidden sm:inline">Scan Barcode</span>
        </button>
      </div>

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
          subtitle={branchFilter === 'all' ? 'Active branch units' : (branchNameMap.get(branchFilter) || 'Branch units')}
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

      <QuotaStatusBar resource="products" label="Product Catalog SKUs" />

      {/* Table Filters */}
      <div className="api-glass-card p-3 flex flex-wrap items-center justify-between gap-2.5">
        <p className="text-xs text-[#64748B] dark:text-slate-400">
          Showing <strong className="font-mono tabular-nums text-[#172033] dark:text-white">{filteredProducts.length}</strong> matching catalog SKU(s)
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="px-3.5 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="all">All Branches</option>
            {branches.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.branchCode} — {b.branchName}
              </option>
            ))}
          </select>
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="px-3.5 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.categoryId} value={c.categoryId}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'active' | 'archived' | 'all')}
            className="px-3.5 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="active">Active Only</option>
            <option value="archived">Archived</option>
            <option value="all">All Products</option>
          </select>
        </div>
      </div>

      {/* Products Table */}
      <div className="api-glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="api-glass-header-strip text-xs text-slate-700 dark:text-slate-200">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Product</th>
                <th className="text-left px-4 py-3 font-semibold">SKU / Barcode</th>
                <th className="text-left px-4 py-3 font-semibold">Category</th>
                <th className="text-left px-4 py-3 font-semibold">Branches</th>
                <th className="text-right px-4 py-3 font-semibold">Cost</th>
                <th className="text-right px-4 py-3 font-semibold">Selling</th>
                <th className="text-right px-4 py-3 font-semibold">Branch Stock</th>
                <th className="text-left px-4 py-3 font-semibold">Status</th>
                <th className="text-right px-4 py-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {paginatedProducts.map((p) => {
                const branchLabels = !p.availableBranchIds
                  ? branchFilter !== 'all'
                    ? branchNameMap.get(branchFilter) || branchCodeMap.get(branchFilter) || branchFilter
                    : 'All Branches'
                  : p.availableBranchIds.length === 0
                    ? 'Unassigned'
                    : p.availableBranchIds.length === 1
                      ? branchNameMap.get(p.availableBranchIds[0]) ||
                        branchCodeMap.get(p.availableBranchIds[0]) ||
                        p.availableBranchIds[0]
                      : branchFilter !== 'all' && p.availableBranchIds.includes(branchFilter)
                        ? branchNameMap.get(branchFilter) || branchCodeMap.get(branchFilter) || branchFilter
                        : p.availableBranchIds.map((id) => branchCodeMap.get(id) || id).join(', ');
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
                      <div className="api-medallion w-9 h-9 shrink-0 overflow-hidden text-[#2563EB] dark:text-blue-400">
                        {(() => {
                          const safeImg = sanitizeHttpUrl(p.imageUrl);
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
                        <p className="text-xs font-bold text-[#172033] dark:text-slate-100">{p.name}</p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          {p.brand || 'Generic'} · {p.unit || 'pcs'}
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
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                    {formatMoney(
                      (branchFilter !== 'all'
                        ? branchInvInBranch.get(p.productId)?.costPriceMinor
                        : undefined) ?? p.costPriceMinor,
                      sym
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums font-bold text-[#172033] dark:text-slate-100">
                    {formatMoney(
                      (branchFilter !== 'all'
                        ? branchInvInBranch.get(p.productId)?.sellingPriceMinor
                        : undefined) ?? p.sellingPriceMinor,
                      sym
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                    {stockInBranch.get(p.productId) ?? 0}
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
                          onClick={() => openEditModal(p)}
                          className="api-pill-btn p-1.5 cursor-pointer"
                          title="Edit Product"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                        </button>
                      )}
                      {canArchive && (
                        <button
                          type="button"
                          onClick={() => void handleArchiveToggle(p)}
                          className="api-pill-btn p-1.5 cursor-pointer"
                          title={p.status === 'active' ? 'Archive Product' : 'Restore Product'}
                        >
                          <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
              })}
              {filteredProducts.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No products found for this branch filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={page}
          pageSize={pageSize}
          totalItems={filteredProducts.length}
          onPageChange={setPage}
        />
      </div>

      {/* Product Modal */}
      {showProductModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleSaveProduct(e)}
            className="api-glass-card rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-[#172033] dark:text-white">
                {editingProduct ? 'Edit Product' : 'Register New Product'}
              </h3>
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Product Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">SKU *</label>
                <input
                  type="text"
                  required
                  value={sku}
                  onChange={(e) => setSku(e.target.value.toUpperCase())}
                  placeholder="SKU-001"
                  className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Barcode</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Scan or type EAN / UPC"
                    className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
                  />
                  <button
                    type="button"
                    onClick={() => setScannerContext('form')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#AFC4FF] dark:border-blue-800/70 bg-[#EEF3FA] dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300 hover:bg-[#E2E8F0] dark:hover:bg-blue-900/60 text-xs font-semibold shrink-0 transition-colors"
                    title="Scan barcode with device camera"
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
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Category</label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Uncategorized</option>
                  {categories
                    .filter((c) => c.status === 'active')
                    .map((c) => (
                      <option key={c.categoryId} value={c.categoryId}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Brand</label>
                <input
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Cost Price ({sym}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={costStr}
                  onChange={(e) => setCostStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Selling Price ({sym}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={sellStr}
                  onChange={(e) => setSellStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Wholesale Price ({sym}){' '}
                  {!wholesalePlanEnabled && (
                    <span className="text-[10px] font-normal text-slate-400 dark:text-slate-500">
                      (Business+)
                    </span>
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
                  className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400 disabled:bg-slate-50 dark:disabled:bg-slate-800/50 disabled:text-slate-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Tax Category{' '}
                  <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    ({taxCategoryOverride
                      ? 'Product Override'
                      : `System: ${TAX_CATEGORY_LABELS[organization?.defaultTaxCategory || 'standard']}`})
                  </span>
                </label>
                <select
                  value={taxCategory}
                  onChange={(e) => {
                    setTaxCategory(e.target.value as TaxCategory);
                    setTaxCategoryOverride(true);
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="exempt">Tax Exempt</option>
                  <option value="standard">Standard Tax</option>
                  <option value="zero">Zero-Rated</option>
                </select>
                <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={taxCategoryOverride}
                    onChange={(e) => setTaxCategoryOverride(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 accent-indigo-600"
                  />
                  <span>
                    {taxCategoryOverride
                      ? 'Explicitly overriding System Settings for this product'
                      : `Follows System Settings (${TAX_CATEGORY_LABELS[organization?.defaultTaxCategory || 'standard']})`}
                  </span>
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Unit</label>
                <input
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="pcs, box, kg"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Minimum Reorder Level
                </label>
                <input
                  type="number"
                  min="0"
                  value={minimumStock}
                  onChange={(e) => setMinimumStock(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
                />
              </div>
              {!editingProduct && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Initial Stock (
                    {branchNameMap.get(
                      availableBranchIds.includes(activeBranchId)
                        ? activeBranchId
                        : availableBranchIds[0] || ''
                    ) || 'Selected Branch'}
                    )
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={initialQty}
                    onChange={(e) => setInitialQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
                  />
                </div>
              )}
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Product Image URL (Optional)
                </label>
                <input
                  type="url"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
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
                        className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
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
                    <label key={b.branchId} className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        className="accent-indigo-600"
                        checked={availableBranchIds.includes(b.branchId)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setAvailableBranchIds((prev) => [...prev, b.branchId]);
                          } else {
                            setAvailableBranchIds((prev) =>
                              prev.filter((id) => id !== b.branchId)
                            );
                          }
                        }}
                      />
                      {b.branchCode} — {b.branchName}
                    </label>
                  ))}
                </div>
                {availableBranchIds.length === 0 && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                    Select at least one branch where this product should appear.
                  </p>
                )}
              </div>
              {editingProduct && (
                <div className="sm:col-span-2 rounded-xl bg-blue-50/80 dark:bg-blue-950/35 border border-blue-200 dark:border-blue-800/60 px-3 py-2 text-[11px] text-blue-950 dark:text-blue-200">
                  Saving updates catalog prices, reorder threshold, and branch inventory cost/selling prices across all assigned branches (including prices set via Purchase Orders).
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#1E293B] dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || availableBranchIds.length === 0}
                className="px-5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl shadow-xs transition-colors disabled:opacity-50"
              >
                {saving ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Category Modal */}
      {showCatModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleCreateCategory(e)}
            className="api-glass-card rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">New Product Category</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Name *</label>
              <input
                type="text"
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#172033] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Description</label>
              <input
                type="text"
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#172033] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                className="api-pill-btn px-4 py-1.5 text-xs font-semibold text-[#172033] dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl shadow-xs transition-colors"
              >
                Save Category
              </button>
            </div>
          </form>
        </div>
      )}

      {organization && (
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
      )}

      <BarcodeScannerModal
        open={scannerContext !== null}
        onClose={() => setScannerContext(null)}
        onDetected={handleCameraBarcodeDetected}
        mode="capture"
        singleScan
        title={
          scannerContext === 'form'
            ? 'Scan Product Barcode'
            : 'Scan Barcode to Find or Add Product'
        }
        subtitle={
          scannerContext === 'form'
            ? 'Point camera at the item barcode to fill the Barcode field automatically'
            : 'Scan an item to locate it in catalog or pre-fill a new product'
        }
      />
    </div>
  );
}
