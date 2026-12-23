import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownUp,
  ArrowRightLeft,
  Barcode,
  Boxes,
  CalendarClock,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  EyeOff,
  Layers,
  MapPin,
  Minus,
  PackageCheck,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConsumablesIssuanceTab } from '../components/ConsumablesIssuanceTab';
import { FeatureGate } from '../components/FeatureGate';
import { PrintOptionsModal, type PrintDocumentPayload } from '../components/PrintOptionsModal';
import { StockConversionsTab } from '../components/StockConversionsTab';
import { StockAdjustmentModal } from '../components/inventory/StockAdjustmentModal';
import {
  BulkStockAdjustmentModal,
  type BulkAdjustRowState,
} from '../components/inventory/BulkStockAdjustmentModal';
import { LogBatchModal } from '../components/inventory/LogBatchModal';
import { FullCountPickerModal } from '../components/inventory/FullCountPickerModal';
import { StocktakeModal } from '../components/inventory/StocktakeModal';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { downloadCsvFile } from '../lib/csv';
import { isProductAvailableAtBranch, normalizeScannerInput } from '../lib/barcode';
import {
  getBatchExpiryClassification,
  sortBatchesFEFO,
  summarizeExpiringBatches,
} from '../lib/batchExpiry';
import {
  convertToBaseQty,
  ITEM_CLASSIFICATION_LABELS,
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatDateTime, formatMoney, getDateKey, toMinorUnits } from '../lib/money';
import {
  canUserAccessLocation,
  computeConsolidatedBranchStock,
} from '../lib/multiLocationInventory';
import { getBranchStorageLocations } from '../lib/transferLocations';
import {
  adjustBranchInventory,
  bulkAdjustBranchInventory,
} from '../services/catalogService';
import {
  createStockBatch,
  createStocktakeSession,
  decideStocktakeSession,
  updateStocktakeSession,
  writeOffExpiredBatch,
} from '../services/enterpriseService';
import {
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import type { ItemClassification, StockMovementType, StocktakeItem, StocktakeSession } from '../types/pos';


export function InventoryPage() {
  const { userProfile, userRole, organization, activeBranchId, activeBranch, hasPermission } = useAuth();
  const {
    products,
    categories,
    branchInventory,
    inventoryLocations,
    locationInventory,
    stockMovements,
    stockConsumptions,
    stockConversions,
    stockBatches,
    stocktakes,
    stockTransfers,
  } = useData();
  const { hasFeature } = useEntitlements();
  const { notify } = useToast();

  const [searchParams] = useSearchParams();
  const resolveTabParam = (
    raw: string | null
  ): 'stock' | 'consumables' | 'conversions' | 'movements' | 'batches' | 'stocktakes' => {
    if (
      raw === 'consumables' ||
      raw === 'conversions' ||
      raw === 'movements' ||
      raw === 'batches' ||
      raw === 'stocktakes'
    ) {
      return raw;
    }
    return 'stock';
  };
  const [tab, setTab] = useState<
    'stock' | 'consumables' | 'conversions' | 'movements' | 'batches' | 'stocktakes'
  >(() => resolveTabParam(searchParams.get('tab')));
  useEffect(() => {
    const param = searchParams.get('tab');
    if (param) {
      setTab(resolveTabParam(param));
    }
  }, [searchParams]);
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [classificationFilter, setClassificationFilter] = useState<'all' | ItemClassification>('all');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [stockPage, setStockPage] = useState(1);
  const [movementsPage, setMovementsPage] = useState(1);
  const pageSize = 25;

  // Stock Adjustment Modal
  const [selectedStockProductId, setSelectedStockProductId] = useState<string | null>(null);
  const [showAdjust, setShowAdjust] = useState(false);
  const [adjLocationId, setAdjLocationId] = useState('');
  const [adjProductId, setAdjProductId] = useState('');
  const [adjUnitCode, setAdjUnitCode] = useState('PCS');
  const [adjType, setAdjType] = useState<StockMovementType>('adjustment_add');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReorder, setAdjReorder] = useState('5');
  const [adjStorageLocation, setAdjStorageLocation] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [saving, setSaving] = useState(false);

  // Batch Logging Modal
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchLocationId, setBatchLocationId] = useState('');
  const [batchProductId, setBatchProductId] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [batchMfgDate, setBatchMfgDate] = useState('');
  const [batchExpiryDate, setBatchExpiryDate] = useState('');
  const [batchQty, setBatchQty] = useState('10');
  const [batchCostStr, setBatchCostStr] = useState('');
  const [batchSupplierName, setBatchSupplierName] = useState('');
  const [batchNotes, setBatchNotes] = useState('');
  const [batchAlsoReceive, setBatchAlsoReceive] = useState(true);
  const [savingBatch, setSavingBatch] = useState(false);
  const [writingOffBatchId, setWritingOffBatchId] = useState<string | null>(null);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);

  // Bulk Stock Adjustment Modal
  const [showBulkAdjust, setShowBulkAdjust] = useState(false);
  const [bulkLocationId, setBulkLocationId] = useState('');
  const [bulkRows, setBulkRows] = useState<BulkAdjustRowState[]>([]);
  const [activeBulkProductId, setActiveBulkProductId] = useState<string | null>(null);
  const [bulkGlobalMode, setBulkGlobalMode] = useState<StockMovementType>('adjustment_add');
  const [bulkReason, setBulkReason] = useState('');
  const [bulkAddProductId, setBulkAddProductId] = useState('');
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);

  // Cycle Counting / Stocktake Modal
  const [showStocktakeModal, setShowStocktakeModal] = useState(false);
  const [editingStocktake, setEditingStocktake] = useState<StocktakeSession | null>(null);
  const [stocktakeLocationId, setStocktakeLocationId] = useState('');
  const [stocktakeItems, setStocktakeItems] = useState<StocktakeItem[]>([]);
  const [activeStocktakeProductId, setActiveStocktakeProductId] = useState<string | null>(null);
  const [stocktakeNotes, setStocktakeNotes] = useState('');
  const [stocktakeScanCode, setStocktakeScanCode] = useState('');
  const [stocktakeSheetQuery, setStocktakeSheetQuery] = useState('');
  const [stocktakeVarianceFilter, setStocktakeVarianceFilter] = useState<
    'all' | 'variance' | 'shortage' | 'overage' | 'matched'
  >('all');
  const [stocktakeBlindMode, setStocktakeBlindMode] = useState(false);
  const [stocktakeStatusFilter, setStocktakeStatusFilter] = useState<
    'all' | 'in_progress' | 'pending_approval' | 'approved' | 'rejected'
  >('all');
  const [stocktakeLocationFilter, setStocktakeLocationFilter] = useState<string>('all');
  const [confirmStocktakeDecision, setConfirmStocktakeDecision] = useState<{
    stk: StocktakeSession;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const stocktakeScanInputRef = useRef<HTMLInputElement | null>(null);
  const [showStocktakeScanner, setShowStocktakeScanner] = useState(false);
  const [savingStocktake, setSavingStocktake] = useState(false);
  const [decidingStocktakeId, setDecidingStocktakeId] = useState<string | null>(null);

  // Full Branch Count Tracked-Product Checklist Picker
  const [showFullCountPicker, setShowFullCountPicker] = useState(false);
  const [fullCountQuery, setFullCountQuery] = useState('');
  const [fullCountFilter, setFullCountFilter] = useState<'all' | 'low' | 'out'>('all');
  const [fullCountSelectedIds, setFullCountSelectedIds] = useState<Set<string>>(() => new Set());
  const [countPrintDoc, setCountPrintDoc] = useState<PrintDocumentPayload | null>(null);

  const sym = organization?.currencySymbol || 'GH₵';
  const currencyCode = organization?.currency || sym;
  const canAdjust = hasPermission('inventory.adjust');
  const canIssueConsumables = hasPermission('inventory.issue') || canAdjust;
  const canConvertStock = hasPermission('inventory.convert') || canAdjust;
  const canPerformStocktake = hasPermission('inventory.stocktake') || hasPermission('inventory.adjust');
  const canApproveStocktake = hasPermission('inventory.approve');
  const canExport = hasPermission('inventory.export') || hasPermission('reports.export');
  const stocktakesPlanEnabled = hasFeature('advanced_inventory');

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.categoryId, c.name])),
    [categories]
  );

  const locationById = useMemo(
    () => new Map(inventoryLocations.map((l) => [l.locationId, l])),
    [inventoryLocations]
  );

  const branchLocations = useMemo(
    () =>
      inventoryLocations.filter(
        (l) => l.branchId === activeBranchId && canUserAccessLocation(userProfile, userRole, l)
      ),
    [inventoryLocations, activeBranchId, userProfile, userRole]
  );

  const activeBranchLocations = useMemo(
    () => branchLocations.filter((l) => l.status === 'active'),
    [branchLocations]
  );

  const defaultBranchLocation = useMemo(
    () => activeBranchLocations.find((l) => l.isDefault) || activeBranchLocations[0] || null,
    [activeBranchLocations]
  );

  React.useEffect(() => {
    setLocationFilter('all');
    setStocktakeLocationFilter('all');
  }, [activeBranchId]);

  const getScopedLocationQty = (productId: string, locId: string): number => {
    if (!locId) {
      return computeConsolidatedBranchStock({
        branchId: activeBranchId,
        productId,
        locationInventory,
        branchInventory,
      }).totalOnHand;
    }
    const row = locationInventory.find(
      (li) => li.branchId === activeBranchId && li.locationId === locId && li.productId === productId
    );
    if (row) return Number(row.quantityOnHand || 0);
    if (defaultBranchLocation && locId === defaultBranchLocation.locationId) {
      const hasAnyLocRow = locationInventory.some(
        (li) => li.branchId === activeBranchId && li.productId === productId
      );
      if (!hasAnyLocRow) {
        const legacy = branchInventory.find(
          (i) => i.branchId === activeBranchId && i.productId === productId
        );
        return Number(legacy?.quantityAvailable || 0);
      }
    }
    return 0;
  };

  const allBranchStockRows = useMemo(() => {
    const invMap = new Map(
      branchInventory
        .filter((i) => i.branchId === activeBranchId)
        .map((i) => [i.productId, i])
    );
    const locInvMap = new Map(
      locationInventory
        .filter((li) => li.branchId === activeBranchId && li.locationId === locationFilter)
        .map((li) => [li.productId, li])
    );

    return products
      .filter((p) => isProductAvailableAtBranch(p, activeBranchId))
      .map((p) => {
        const norm = normalizeProduct(p);
        const inv = invMap.get(p.productId);
        const locInv = locationFilter !== 'all' ? locInvMap.get(p.productId) : undefined;
        const consolidated =
          locationFilter === 'all'
            ? computeConsolidatedBranchStock({
                branchId: activeBranchId,
                productId: p.productId,
                locationInventory,
                branchInventory,
              })
            : null;
        const qty = norm.trackInventory
          ? consolidated
            ? consolidated.totalOnHand
            : Number(locInv?.quantityOnHand ?? 0)
          : 0;
        const reorder = locInv?.reorderLevel ?? inv?.reorderLevel ?? p.minimumStock;
        const costMinor = locInv?.costPriceMinor ?? inv?.costPriceMinor ?? p.costPriceMinor;
        const sellMinor = locInv?.sellingPriceMinor ?? inv?.sellingPriceMinor ?? p.sellingPriceMinor;
        const locationBreakdown = consolidated
          ? consolidated.byLocation.length > 0
            ? consolidated.byLocation
                .map((li) => `${locationById.get(li.locationId)?.name || li.locationId}: ${li.quantityOnHand}`)
                .join(' · ')
            : inv?.storageLocation || ''
          : locInv?.binLabel || locationById.get(locationFilter)?.name || '';

        return {
          product: p,
          norm,
          inventory: inv,
          locationInventory: locInv,
          locationBreakdown,
          qty,
          reorder,
          isLow: norm.trackInventory ? qty <= reorder : false,
          isOut: norm.trackInventory ? qty <= 0 : false,
          costMinor,
          sellMinor,
          valuationMinor: norm.trackInventory ? Math.max(0, qty) * costMinor : 0,
        };
      });
  }, [products, branchInventory, locationInventory, locationFilter, locationById, activeBranchId]);

  const trackedBranchStockRows = useMemo(
    () => allBranchStockRows.filter((row) => row.norm.trackInventory),
    [allBranchStockRows]
  );

  const branchStockRowByProductId = useMemo(
    () => new Map(allBranchStockRows.map((row) => [row.product.productId, row])),
    [allBranchStockRows]
  );

  const branchStorageZones = useMemo(
    () => getBranchStorageLocations(activeBranch),
    [activeBranch]
  );

  const currentBranchStock = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return allBranchStockRows.filter((row) => {
      if (classificationFilter !== 'all' && row.norm.itemType !== classificationFilter) return false;
      if (onlyLowStock && !row.isLow) return false;
      if (!q) return true;
      return (
        row.product.name.toLowerCase().includes(q) ||
        row.product.sku.toLowerCase().includes(q) ||
        (row.product.barcode && row.product.barcode.toLowerCase().includes(q)) ||
        (row.inventory?.storageLocation &&
          row.inventory.storageLocation.toLowerCase().includes(q))
      );
    });
  }, [allBranchStockRows, classificationFilter, deferredSearch, onlyLowStock]);

  const pendingTransfersCount = useMemo(
    () =>
      stockTransfers.filter(
        (t) =>
          (t.sourceBranchId === activeBranchId || t.destinationBranchId === activeBranchId) &&
          (t.status === 'in_transit' ||
            t.status === 'dispatched' ||
            t.status === 'approved' ||
            t.status === 'pending_approval')
      ).length,
    [stockTransfers, activeBranchId]
  );

  const stockStats = useMemo(() => {
    let lowCount = 0;
    let outCount = 0;
    let sellableCount = 0;
    let nonSellableCount = 0;
    let valuationMinor = 0;
    for (const row of allBranchStockRows) {
      if (row.norm.canSell) sellableCount += 1;
      else nonSellableCount += 1;
      if (row.isLow) lowCount += 1;
      if (row.isOut) outCount += 1;
      valuationMinor += row.valuationMinor;
    }
    return {
      totalSkus: allBranchStockRows.length,
      sellableCount,
      nonSellableCount,
      lowCount,
      outCount,
      valuationMinor,
    };
  }, [allBranchStockRows]);

  const branchMovements = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return stockMovements.filter((m) => {
      if (m.branchId !== activeBranchId) return false;
      if (
        locationFilter !== 'all' &&
        m.locationId !== locationFilter &&
        m.sourceLocationId !== locationFilter &&
        m.destinationLocationId !== locationFilter
      ) {
        return false;
      }
      if (!q) return true;
      const prod = productMap.get(m.productId);
      const locName = m.locationName || (m.locationId ? locationById.get(m.locationId)?.name || '' : '');
      return (
        Boolean(prod?.name.toLowerCase().includes(q)) ||
        Boolean(prod?.sku.toLowerCase().includes(q)) ||
        (prod?.barcode ? prod.barcode.toLowerCase().includes(q) : false) ||
        m.movementType.toLowerCase().includes(q) ||
        (locName ? locName.toLowerCase().includes(q) : false) ||
        (m.reason ? m.reason.toLowerCase().includes(q) : false)
      );
    });
  }, [stockMovements, activeBranchId, locationFilter, deferredSearch, productMap, locationById]);

  const paginatedStock = useMemo(() => {
    const start = (stockPage - 1) * pageSize;
    return currentBranchStock.slice(start, start + pageSize);
  }, [currentBranchStock, stockPage]);

  const paginatedMovements = useMemo(() => {
    const start = (movementsPage - 1) * pageSize;
    return branchMovements.slice(start, start + pageSize);
  }, [branchMovements, movementsPage]);

  React.useEffect(() => {
    setStockPage(1);
  }, [search, classificationFilter, onlyLowStock, activeBranchId, locationFilter]);

  React.useEffect(() => {
    setMovementsPage(1);
  }, [search, activeBranchId, locationFilter]);

  const branchBatches = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const list = stockBatches.filter((b) => {
      if (b.branchId !== activeBranchId) return false;
      if (!q) return true;
      return (
        b.productName.toLowerCase().includes(q) ||
        b.batchNumber.toLowerCase().includes(q) ||
        (b.sku && b.sku.toLowerCase().includes(q)) ||
        (b.supplierName && b.supplierName.toLowerCase().includes(q))
      );
    });
    return sortBatchesFEFO(list);
  }, [stockBatches, activeBranchId, deferredSearch]);

  const batchExpirySummary = useMemo(
    () =>
      summarizeExpiringBatches(
        stockBatches.filter((b) => b.branchId === activeBranchId)
      ),
    [stockBatches, activeBranchId]
  );

  const allBranchStocktakes = useMemo(
    () => stocktakes.filter((s) => s.branchId === activeBranchId),
    [stocktakes, activeBranchId]
  );

  const branchStocktakes = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return allBranchStocktakes.filter((s) => {
      if (stocktakeStatusFilter !== 'all' && s.status !== stocktakeStatusFilter) return false;
      if (stocktakeLocationFilter === 'consolidated' && s.locationId) return false;
      if (
        stocktakeLocationFilter !== 'all' &&
        stocktakeLocationFilter !== 'consolidated' &&
        s.locationId !== stocktakeLocationFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        s.stocktakeNumber.toLowerCase().includes(q) ||
        (s.locationName ? s.locationName.toLowerCase().includes(q) : false) ||
        (s.notes ? s.notes.toLowerCase().includes(q) : false) ||
        s.items.some(
          (it) =>
            it.productName.toLowerCase().includes(q) ||
            it.sku.toLowerCase().includes(q) ||
            (it.barcode ? it.barcode.toLowerCase().includes(q) : false)
        )
      );
    });
  }, [allBranchStocktakes, deferredSearch, stocktakeStatusFilter, stocktakeLocationFilter]);

  const stocktakeSummary = useMemo(() => {
    let openCount = 0;
    let pendingApprovalCount = 0;
    let approvedCount = 0;
    let rejectedCount = 0;
    let netVarianceMinor = 0;
    let shortageMinor = 0;
    let surplusMinor = 0;
    for (const stk of allBranchStocktakes) {
      if (stk.status === 'in_progress') openCount += 1;
      if (stk.status === 'pending_approval') pendingApprovalCount += 1;
      if (stk.status === 'rejected') rejectedCount += 1;
      if (stk.status === 'approved') {
        approvedCount += 1;
        netVarianceMinor += stk.varianceValueMinor;
        for (const it of stk.items) {
          const val = Math.round((it.countedQty - it.expectedQty) * it.unitCostMinor);
          if (val < 0) shortageMinor += val;
          else if (val > 0) surplusMinor += val;
        }
      }
    }
    return {
      openCount,
      pendingApprovalCount,
      approvedCount,
      rejectedCount,
      netVarianceMinor,
      shortageMinor,
      surplusMinor,
    };
  }, [allBranchStocktakes]);

  const fullCountFilteredTrackedRows = useMemo(() => {
    const q = fullCountQuery.trim().toLowerCase();
    return trackedBranchStockRows.filter((row) => {
      if (fullCountFilter === 'low' && !row.isLow) return false;
      if (fullCountFilter === 'out' && !row.isOut) return false;
      if (!q) return true;
      return (
        row.product.name.toLowerCase().includes(q) ||
        row.product.sku.toLowerCase().includes(q) ||
        (row.product.barcode ? row.product.barcode.toLowerCase().includes(q) : false) ||
        (row.inventory?.storageLocation
          ? row.inventory.storageLocation.toLowerCase().includes(q)
          : false)
      );
    });
  }, [trackedBranchStockRows, fullCountQuery, fullCountFilter]);

  const stocktakeLookupMatches = useMemo(() => {
    const q = stocktakeScanCode.trim().toLowerCase();
    if (!q) return [];
    return trackedBranchStockRows
      .filter(
        (r) =>
          r.product.name.toLowerCase().includes(q) ||
          r.product.sku.toLowerCase().includes(q) ||
          (r.product.barcode ? r.product.barcode.toLowerCase().includes(q) : false)
      )
      .slice(0, 8);
  }, [trackedBranchStockRows, stocktakeScanCode]);

  const stocktakeModalStats = useMemo(() => {
    let matchedCount = 0;
    let shortageCount = 0;
    let overageCount = 0;
    let shortageUnits = 0;
    let overageUnits = 0;
    let shortageMinor = 0;
    let overageMinor = 0;
    for (const it of stocktakeItems) {
      const diff = roundStockQty(it.countedQty - it.expectedQty);
      const val = Math.round(diff * it.unitCostMinor);
      if (diff === 0) {
        matchedCount += 1;
      } else if (diff < 0) {
        shortageCount += 1;
        shortageUnits = roundStockQty(shortageUnits + diff);
        shortageMinor += val;
      } else {
        overageCount += 1;
        overageUnits = roundStockQty(overageUnits + diff);
        overageMinor += val;
      }
    }
    return {
      totalItems: stocktakeItems.length,
      matchedCount,
      varianceCount: shortageCount + overageCount,
      shortageCount,
      overageCount,
      shortageUnits,
      overageUnits,
      shortageMinor,
      overageMinor,
      netUnits: roundStockQty(shortageUnits + overageUnits),
      netMinor: shortageMinor + overageMinor,
    };
  }, [stocktakeItems]);

  const visibleStocktakeItems = useMemo(() => {
    const q = stocktakeSheetQuery.trim().toLowerCase();
    return stocktakeItems.filter((it) => {
      if (!stocktakeBlindMode && stocktakeVarianceFilter !== 'all') {
        const diff = roundStockQty(it.countedQty - it.expectedQty);
        if (stocktakeVarianceFilter === 'variance' && diff === 0) return false;
        if (stocktakeVarianceFilter === 'shortage' && diff >= 0) return false;
        if (stocktakeVarianceFilter === 'overage' && diff <= 0) return false;
        if (stocktakeVarianceFilter === 'matched' && diff !== 0) return false;
      }
      if (!q) return true;
      return (
        it.productName.toLowerCase().includes(q) ||
        it.sku.toLowerCase().includes(q) ||
        (it.barcode ? it.barcode.toLowerCase().includes(q) : false)
      );
    });
  }, [stocktakeItems, stocktakeSheetQuery, stocktakeVarianceFilter, stocktakeBlindMode]);

  const makeStocktakeItemFromRow = (
    row: (typeof allBranchStockRows)[number],
    locIdOverride?: string
  ): StocktakeItem => {
    const expected = roundStockQty(
      locIdOverride ? getScopedLocationQty(row.product.productId, locIdOverride) : row.qty
    );
    return {
      productId: row.product.productId,
      productName: row.product.name,
      sku: row.product.sku,
      barcode: row.product.barcode,
      expectedQty: expected,
      countedQty: expected,
      varianceQty: 0,
      unitCostMinor: row.costMinor,
      varianceValueMinor: 0,
    };
  };

  const focusStocktakeScanInput = () => {
    window.setTimeout(() => {
      stocktakeScanInputRef.current?.focus();
    }, 80);
  };

  const openNewStocktakeModal = (scope: 'all' | 'low' | 'empty') => {
    const initLocId = locationFilter !== 'all' ? locationFilter : defaultBranchLocation?.locationId || '';
    if (scope === 'all') {
      if (trackedBranchStockRows.length === 0) {
        notify(
          'error',
          'No Tracked Products',
          'This branch has no inventory-tracked products available to count.'
        );
        return;
      }
      setStocktakeLocationId(initLocId);
      setFullCountQuery('');
      setFullCountFilter('all');
      setFullCountSelectedIds(
        new Set(trackedBranchStockRows.slice(0, 300).map((r) => r.product.productId))
      );
      setShowFullCountPicker(true);
      return;
    }

    setEditingStocktake(null);
    setStocktakeLocationId(initLocId);
    setStocktakeNotes(scope === 'low' ? 'Low-Stock Shelf Audit' : '');
    setStocktakeScanCode('');
    setStocktakeSheetQuery('');
    setStocktakeVarianceFilter('all');
    const source =
      scope === 'low' ? trackedBranchStockRows.filter((r) => r.isLow).slice(0, 300) : [];
    setStocktakeItems(
      source.map((row) => makeStocktakeItemFromRow(row, initLocId))
    );
    setActiveStocktakeProductId(source[0]?.product.productId || null);
    setShowStocktakeModal(true);
    if (scope === 'empty') {
      focusStocktakeScanInput();
    }
  };

  const handleStartFullBranchCount = () => {
    const chosen = trackedBranchStockRows
      .filter((r) => fullCountSelectedIds.has(r.product.productId))
      .slice(0, 300);
    if (chosen.length === 0) {
      notify('error', 'No Products Selected', 'Select at least one tracked product to begin.');
      return;
    }
    const chosenLocId = stocktakeLocationId || '';
    const locName = chosenLocId ? locationById.get(chosenLocId)?.name : 'Branch Consolidated';
    setEditingStocktake(null);
    setStocktakeNotes(`Full Count — ${locName || 'Branch'} (${chosen.length} tracked SKUs)`);
    setStocktakeScanCode('');
    setStocktakeSheetQuery('');
    setStocktakeVarianceFilter('all');
    setStocktakeItems(chosen.map((row) => makeStocktakeItemFromRow(row, chosenLocId)));
    setActiveStocktakeProductId(chosen[0]?.product.productId || null);
    setShowFullCountPicker(false);
    setShowStocktakeModal(true);
  };

  const openEditStocktakeModal = (stk: StocktakeSession) => {
    setEditingStocktake(stk);
    setStocktakeLocationId(stk.locationId || '');
    setStocktakeItems(stk.items.map((it) => ({ ...it })));
    setActiveStocktakeProductId(stk.items[0]?.productId || null);
    setStocktakeNotes(stk.notes || '');
    setStocktakeScanCode('');
    setStocktakeSheetQuery('');
    setStocktakeVarianceFilter('all');
    setShowStocktakeModal(true);
  };

  const openPhysicalCountPrintSheet = (params: {
    title: string;
    subtitle: string;
    filename: string;
    locationLabel?: string;
    blind?: boolean;
    includeRecordedCounts?: boolean;
    rows: Array<{
      productName: string;
      sku: string;
      barcode?: string;
      zone?: string;
      unit?: string;
      expectedQty: number;
      countedQty?: number;
    }>;
  }) => {
    if (params.rows.length === 0) {
      notify('error', 'Nothing to Print', 'Select or load at least one tracked product to print.');
      return;
    }

    const branchLabel = activeBranch
      ? `${activeBranch.branchName} (${activeBranch.branchCode})`
      : 'Active Branch';
    const includeCounts = Boolean(params.includeRecordedCounts);
    const hideExpected = Boolean(params.blind) && !includeCounts;

    setCountPrintDoc({
      kind: 'report',
      title: params.title,
      subtitle: hideExpected ? `${params.subtitle} · Blind Count` : params.subtitle,
      organizationName: organization?.businessName || 'SkymaxPOS',
      branchLabel,
      summaryItems: [
        { label: 'Branch', value: branchLabel },
        { label: 'Location', value: params.locationLabel || 'Branch Consolidated' },
        { label: 'Tracked SKUs', value: String(params.rows.length) },
        { label: 'Counted By', value: '____________________' },
        { label: 'Supervisor Sign-Off', value: '____________________' },
      ],
      tableData: {
        filename: params.filename,
        headers: includeCounts
          ? ['#', 'Product Name', 'SKU / Barcode', 'Zone / Bin', 'Unit', 'Expected', 'Counted', 'Variance', 'Notes']
          : hideExpected
            ? ['#', 'Product Name', 'SKU / Barcode', 'Zone / Bin', 'Unit', 'Physical Count', 'Notes']
            : ['#', 'Product Name', 'SKU / Barcode', 'Zone / Bin', 'Unit', 'Expected Qty', 'Physical Count', 'Notes'],
        rows: params.rows.map((it, idx) => {
          const codeLabel = `${it.sku}${it.barcode ? ` · ${it.barcode}` : ''}`;
          if (includeCounts) {
            const counted = it.countedQty ?? it.expectedQty;
            const variance = roundStockQty(counted - it.expectedQty);
            return [
              idx + 1,
              it.productName,
              codeLabel,
              it.zone || '—',
              it.unit || 'pc',
              it.expectedQty,
              counted,
              variance > 0 ? `+${variance}` : variance,
              '',
            ];
          }
          if (hideExpected) {
            return [
              idx + 1,
              it.productName,
              codeLabel,
              it.zone || '—',
              it.unit || 'pc',
              '____________',
              '________________',
            ];
          }
          return [
            idx + 1,
            it.productName,
            codeLabel,
            it.zone || '—',
            it.unit || 'pc',
            it.expectedQty,
            '____________',
            '________________',
          ];
        }),
        footerNote: hideExpected
          ? 'BLIND COUNT: Record the exact physical quantity counted on the shelf for every SKU, initial, and return to supervisor for reconciliation.'
          : 'Verify SKU/barcode on shelf, record actual physical count in the Physical Count column, initial, and return for reconciliation.',
      },
    });
  };

  const handlePrintFullCountSelection = () => {
    const selectedRows =
      fullCountSelectedIds.size > 0
        ? trackedBranchStockRows.filter((r) => fullCountSelectedIds.has(r.product.productId))
        : fullCountFilteredTrackedRows;
    const scopeLabel =
      fullCountSelectedIds.size > 0
        ? `Selected Tracked Products (${selectedRows.length} SKUs)`
        : `Shown Tracked Products (${selectedRows.length} SKUs)`;
    const locLabel = stocktakeLocationId
      ? locationById.get(stocktakeLocationId)?.name || 'Selected Location'
      : 'Branch Consolidated';

    openPhysicalCountPrintSheet({
      title: 'Physical Inventory Count Sheet',
      subtitle: scopeLabel,
      locationLabel: locLabel,
      blind: stocktakeBlindMode,
      filename: `physical_count_sheet_${activeBranch?.branchCode || 'branch'}_${getDateKey()}`,
      rows: selectedRows.map((row) => ({
        productName: row.product.name,
        sku: row.product.sku,
        barcode: row.product.barcode,
        zone: row.inventory?.storageLocation,
        unit: row.norm.baseUnit,
        expectedQty: stocktakeLocationId
          ? getScopedLocationQty(row.product.productId, stocktakeLocationId)
          : row.qty,
      })),
    });
  };

  const handlePrintAllTrackedSheet = () => {
    const activeLocId = locationFilter !== 'all' ? locationFilter : '';
    const locLabel = activeLocId
      ? locationById.get(activeLocId)?.name || 'Selected Location'
      : 'Branch Consolidated';
    openPhysicalCountPrintSheet({
      title: 'Physical Inventory Count Sheet',
      subtitle: `All Tracked Branch Products (${trackedBranchStockRows.length} SKUs)`,
      locationLabel: locLabel,
      blind: stocktakeBlindMode,
      filename: `full_branch_count_sheet_${activeBranch?.branchCode || 'branch'}_${getDateKey()}`,
      rows: trackedBranchStockRows.map((row) => ({
        productName: row.product.name,
        sku: row.product.sku,
        barcode: row.product.barcode,
        zone: row.inventory?.storageLocation,
        unit: row.norm.baseUnit,
        expectedQty: activeLocId ? getScopedLocationQty(row.product.productId, activeLocId) : row.qty,
      })),
    });
  };

  const handlePrintStocktakeSheet = (
    items: StocktakeItem[],
    stk?: StocktakeSession | null
  ) => {
    const isSubmittedOrFinal =
      stk?.status === 'pending_approval' ||
      stk?.status === 'approved' ||
      stk?.status === 'rejected';
    const locId = stk ? stk.locationId || '' : stocktakeLocationId;
    const locLabel =
      stk?.locationName ||
      (locId ? locationById.get(locId)?.name : undefined) ||
      'Branch Consolidated';

    openPhysicalCountPrintSheet({
      title: stk
        ? `Physical Count Sheet — ${stk.stocktakeNumber}`
        : 'Cycle Count Physical Sheet',
      subtitle:
        stk?.notes?.trim() ||
        stocktakeNotes.trim() ||
        `${items.length} tracked SKU(s) for physical counting`,
      locationLabel: locLabel,
      blind: stocktakeBlindMode,
      filename: `${(stk?.stocktakeNumber || 'cycle_count').toLowerCase()}_${getDateKey()}`,
      includeRecordedCounts: isSubmittedOrFinal,
      rows: items.map((it) => {
        const stockRow = branchStockRowByProductId.get(it.productId);
        return {
          productName: it.productName,
          sku: it.sku,
          barcode: it.barcode,
          zone: stockRow?.inventory?.storageLocation,
          unit: stockRow?.norm.baseUnit,
          expectedQty: it.expectedQty,
          countedQty: it.countedQty,
        };
      }),
    });
  };

  const handleExportStocktakeCsv = (
    items: StocktakeItem[],
    stk?: StocktakeSession | null
  ) => {
    if (items.length === 0) return;
    const sessionCode = stk?.stocktakeNumber || 'DRAFT';
    const locId = stk ? stk.locationId || '' : stocktakeLocationId;
    const locLabel =
      stk?.locationName ||
      (locId ? locationById.get(locId)?.name : undefined) ||
      'Branch Consolidated';
    const branchLabel = activeBranch?.branchName || 'Active Branch';
    const headers = [
      'Stocktake #',
      'Status',
      'Branch',
      'Location',
      'Product Name',
      'SKU',
      'Barcode',
      'Expected Qty',
      'Counted Qty',
      'Variance Qty',
      `Unit Cost (${currencyCode})`,
      `Variance Value (${currencyCode})`,
      'Last Scanned At',
    ];
    const rows = items.map((it) => {
      const varianceQty = roundStockQty(it.countedQty - it.expectedQty);
      const varianceValMinor = Math.round(varianceQty * it.unitCostMinor);
      return [
        sessionCode,
        stk?.status || 'draft',
        branchLabel,
        locLabel,
        it.productName,
        it.sku,
        it.barcode || '',
        it.expectedQty,
        it.countedQty,
        varianceQty,
        (it.unitCostMinor / 100).toFixed(2),
        (varianceValMinor / 100).toFixed(2),
        it.lastScannedAt || '',
      ];
    });
    downloadCsvFile(
      `${sessionCode.toLowerCase()}_variance_${activeBranch?.branchCode || 'branch'}_${getDateKey()}.csv`,
      headers,
      rows
    );
    notify('success', 'CSV Exported', `Exported ${items.length} row(s) from ${sessionCode}.`);
  };

  const updateStocktakeItemCount = (productId: string, rawQty: number) => {
    const nextQty = Math.max(0, roundStockQty(Number.isFinite(rawQty) ? rawQty : 0));
    setStocktakeItems((prev) =>
      prev.map((row) => {
        if (row.productId !== productId) return row;
        const varianceQty = roundStockQty(nextQty - row.expectedQty);
        return {
          ...row,
          countedQty: nextQty,
          varianceQty,
          varianceValueMinor: Math.round(varianceQty * row.unitCostMinor),
        };
      })
    );
  };

  const removeStocktakeRow = (productId: string) => {
    setStocktakeItems((prev) => prev.filter((row) => row.productId !== productId));
  };

  const applyStocktakeBulkCount = (mode: 'match' | 'zero') => {
    setStocktakeItems((prev) =>
      prev.map((row) => {
        const nextQty = mode === 'match' ? row.expectedQty : 0;
        const varianceQty = roundStockQty(nextQty - row.expectedQty);
        return {
          ...row,
          countedQty: nextQty,
          varianceQty,
          varianceValueMinor: Math.round(varianceQty * row.unitCostMinor),
        };
      })
    );
    notify(
      'info',
      mode === 'match' ? 'Matched Expected Stock' : 'Counts Reset to 0',
      mode === 'match'
        ? 'All rows set to current expected quantity.'
        : 'All rows reset to 0 for fresh physical entry.'
    );
  };

  const addOrIncrementStocktakeRow = (matchedRow: (typeof allBranchStockRows)[number]) => {
    const nowIso = new Date().toISOString();
    const scopedExpectedQty = roundStockQty(
      getScopedLocationQty(matchedRow.product.productId, stocktakeLocationId)
    );
    setStocktakeItems((prev) => {
      const idx = prev.findIndex((it) => it.productId === matchedRow.product.productId);
      if (idx >= 0) {
        return prev.map((it, i) => {
          if (i !== idx) return it;
          const nextCount = roundStockQty(it.countedQty + 1);
          const varianceQty = roundStockQty(nextCount - it.expectedQty);
          return {
            ...it,
            countedQty: nextCount,
            varianceQty,
            varianceValueMinor: Math.round(varianceQty * it.unitCostMinor),
            lastScannedAt: nowIso,
          };
        });
      }
      const nextCount = 1;
      const varianceQty = roundStockQty(nextCount - scopedExpectedQty);
      return [
        {
          productId: matchedRow.product.productId,
          productName: matchedRow.product.name,
          sku: matchedRow.product.sku,
          barcode: matchedRow.product.barcode,
          expectedQty: scopedExpectedQty,
          countedQty: nextCount,
          varianceQty,
          unitCostMinor: matchedRow.costMinor,
          varianceValueMinor: Math.round(varianceQty * matchedRow.costMinor),
          lastScannedAt: nowIso,
        },
        ...prev,
      ];
    });
    setActiveStocktakeProductId(matchedRow.product.productId);
    notify('success', 'Counted +1', `${matchedRow.product.name} (${matchedRow.product.sku})`);
  };

  const handleStocktakeCountScan = (rawCode: string): boolean => {
    const clean = normalizeScannerInput(rawCode);
    if (!clean) return false;
    const norm = clean.toLowerCase();
    const exactMatch = trackedBranchStockRows.find(
      (r) =>
        r.product.sku.toLowerCase() === norm ||
        (r.product.barcode && normalizeScannerInput(r.product.barcode).toLowerCase() === norm) ||
        r.product.name.toLowerCase() === norm
    );
    if (exactMatch) {
      addOrIncrementStocktakeRow(exactMatch);
      return true;
    }

    const nameMatches = trackedBranchStockRows.filter(
      (r) =>
        r.product.name.toLowerCase().includes(norm) ||
        r.product.sku.toLowerCase().includes(norm) ||
        (r.product.barcode ? r.product.barcode.toLowerCase().includes(norm) : false)
    );
    if (nameMatches.length === 1) {
      addOrIncrementStocktakeRow(nameMatches[0]);
      return true;
    }
    if (nameMatches.length > 1) {
      notify(
        'info',
        `${nameMatches.length} Products Match "${clean}"`,
        'Click the exact product from the dropdown suggestions below.'
      );
      return false;
    }
    notify('error', 'Product Not Found', `No tracked branch product matches "${clean}".`);
    return false;
  };

  const handleSaveStocktake = async (submitForApproval: boolean) => {
    if (!organization || !activeBranchId) return;
    if (stocktakeItems.length === 0) {
      notify('error', 'No Items', 'Scan or load at least one product before saving.');
      return;
    }
    setSavingStocktake(true);
    try {
      const nextStatus = submitForApproval ? 'pending_approval' : 'in_progress';
      if (editingStocktake) {
        await updateStocktakeSession({
          stocktakeId: editingStocktake.stocktakeId,
          status: nextStatus,
          items: stocktakeItems,
          notes: stocktakeNotes,
        });
        notify(
          'success',
          submitForApproval ? 'Stocktake Submitted' : 'Progress Saved',
          `Updated ${editingStocktake.stocktakeNumber}.`
        );
      } else {
        const stkLoc = stocktakeLocationId ? locationById.get(stocktakeLocationId) : undefined;
        await createStocktakeSession({
          organizationId: organization.organizationId,
          branchId: activeBranchId,
          locationId: stkLoc?.locationId || undefined,
          locationName: stkLoc?.name || undefined,
          status: nextStatus,
          items: stocktakeItems,
          notes: stocktakeNotes,
        });
        notify(
          'success',
          submitForApproval ? 'Stocktake Submitted for Approval' : 'Stocktake Started',
          `Recorded ${stocktakeItems.length} item(s).`
        );
      }
      setShowStocktakeModal(false);
    } catch (err) {
      notify('error', 'Stocktake Save Failed', err instanceof Error ? err.message : 'Unable to save stocktake.');
    } finally {
      setSavingStocktake(false);
    }
  };

  const handleDecideStocktake = async (stk: StocktakeSession, decision: 'approved' | 'rejected') => {
    if (!organization) return;
    setDecidingStocktakeId(stk.stocktakeId);
    try {
      await decideStocktakeSession({
        stocktakeId: stk.stocktakeId,
        organizationId: organization.organizationId,
        branchId: stk.branchId,
        decision,
      });
      notify(
        decision === 'approved' ? 'success' : 'info',
        decision === 'approved' ? 'Stocktake Approved & Posted' : 'Stocktake Rejected',
        decision === 'approved'
          ? `${stk.stocktakeNumber} variances have updated branch inventory.`
          : `${stk.stocktakeNumber} was rejected with no stock changes.`
      );
    } catch (err) {
      notify('error', 'Decision Failed', err instanceof Error ? err.message : 'Failed to process stocktake.');
    } finally {
      setDecidingStocktakeId(null);
      setConfirmStocktakeDecision(null);
    }
  };

  const openLogBatchModal = () => {
    const first = allBranchStockRows[0];
    setBatchLocationId(locationFilter !== 'all' ? locationFilter : defaultBranchLocation?.locationId || '');
    setBatchProductId(first?.product.productId || '');
    setBatchNumber(`BAT-${Date.now().toString(36).toUpperCase().slice(-6)}`);
    setBatchMfgDate('');
    setBatchExpiryDate('');
    setBatchQty('10');
    setBatchCostStr(first ? ((first.costMinor || 0) / 100).toFixed(2) : '0.00');
    setBatchSupplierName('');
    setBatchNotes('');
    setBatchAlsoReceive(true);
    setShowBatchModal(true);
  };

  const handleLogBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId) return;
    const match = allBranchStockRows.find((r) => r.product.productId === batchProductId);
    if (!match) {
      notify('error', 'Product Required', 'Select a branch product for this batch.');
      return;
    }
    if (!batchNumber.trim() || !batchExpiryDate.trim()) {
      notify('error', 'Missing Batch Details', 'Enter batch number and expiry date.');
      return;
    }
    const qty = Math.max(0, Number.parseInt(batchQty || '0', 10) || 0);
    if (qty <= 0) {
      notify('error', 'Invalid Quantity', 'Batch quantity must be greater than zero.');
      return;
    }

    const batchLoc = batchLocationId ? locationById.get(batchLocationId) : undefined;
    setSavingBatch(true);
    try {
      await createStockBatch({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        locationId: batchAlsoReceive ? batchLoc?.locationId || undefined : undefined,
        locationName: batchAlsoReceive ? batchLoc?.name || undefined : undefined,
        productId: match.product.productId,
        productName: match.product.name,
        sku: match.product.sku,
        batchNumber: batchNumber.trim(),
        manufactureDate: batchMfgDate || undefined,
        expiryDate: batchExpiryDate,
        quantity: qty,
        costPriceMinor: toMinorUnits(batchCostStr || '0'),
        supplierName: batchSupplierName.trim() || undefined,
        notes: batchNotes.trim() || undefined,
        alsoReceiveStock: batchAlsoReceive,
      });
      notify(
        'success',
        'Batch Logged',
        `Batch ${batchNumber.trim()} (${qty} ${match.product.unit || 'pcs'}) tracked with expiry ${batchExpiryDate}.`
      );
      setShowBatchModal(false);
    } catch (err) {
      notify('error', 'Batch Creation Failed', err instanceof Error ? err.message : 'Failed');
    } finally {
      setSavingBatch(false);
    }
  };

  const handleWriteOffBatch = async (batchId: string, batchNo: string) => {
    if (!organization) return;
    setWritingOffBatchId(batchId);
    try {
      await writeOffExpiredBatch({
        organizationId: organization.organizationId,
        batchId,
        reason: `Expired/Unsaleable batch ${batchNo} write-off`,
      });
      notify('success', 'Batch Written Off', `Removed remaining units of batch ${batchNo} from sellable stock.`);
    } catch (err) {
      notify('error', 'Write-Off Failed', err instanceof Error ? err.message : 'Unable to write off batch.');
    } finally {
      setWritingOffBatchId(null);
    }
  };

  const openAdjustFor = (productId: string, reorderLevel: number, storageLocation = '') => {
    const prod = productMap.get(productId);
    const norm = prod ? normalizeProduct(prod) : null;
    setSelectedStockProductId(productId);
    setAdjLocationId(locationFilter !== 'all' ? locationFilter : defaultBranchLocation?.locationId || '');
    setAdjProductId(productId);
    setAdjUnitCode(norm?.baseUnit || 'PCS');
    setAdjType('adjustment_add');
    setAdjQty('1');
    setAdjReorder(String(reorderLevel));
    setAdjStorageLocation(storageLocation);
    setAdjReason('');
    setShowAdjust(true);
  };

  const handleExportCsv = () => {
    if (!canExport) return;
    if (currentBranchStock.length === 0) {
      notify('info', 'Nothing to Export', 'No inventory items match the current branch and filters.');
      return;
    }

    const branchCode = activeBranch?.branchCode || activeBranchId || 'branch';
    const branchName = activeBranch?.branchName || 'Selected Branch';
    const branchSlug = branchCode
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'branch';
    const filename = `inventory_${branchSlug}_${onlyLowStock ? 'low_stock_' : ''}${getDateKey()}`;

    const headers = [
      'Branch Code',
      'Branch Name',
      'Storage Location',
      'Product Name',
      'SKU',
      'Barcode',
      'Category',
      'Unit',
      'Available Qty',
      'Reorder Level',
      'Stock Status',
      `Unit Cost (${currencyCode})`,
      `Selling Price (${currencyCode})`,
      `Cost Valuation (${currencyCode})`,
    ];

    const rows = currentBranchStock.map((row) => {
      const status = !row.norm.trackInventory
        ? 'Untracked'
        : row.isOut
          ? 'Out of Stock'
          : row.isLow
            ? 'Low Stock'
            : 'In Stock';
      return [
        branchCode,
        branchName,
        row.inventory?.storageLocation || '',
        row.product.name,
        row.product.sku,
        row.product.barcode || '',
        categoryMap.get(row.product.categoryId || '') || '',
        row.product.unit || 'pcs',
        row.norm.trackInventory ? row.qty : 'Untracked',
        row.norm.trackInventory ? row.reorder : '—',
        status,
        (row.costMinor / 100).toFixed(2),
        (row.sellMinor / 100).toFixed(2),
        (row.valuationMinor / 100).toFixed(2),
      ];
    });

    downloadCsvFile(filename, headers, rows);
    notify(
      'success',
      'Inventory Exported',
      `Exported ${currentBranchStock.length} item(s) for ${branchName} to ${filename}.csv.`
    );
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId) return;
    const prod = productMap.get(adjProductId);
    if (!prod) return;

    const norm = normalizeProduct(prod);
    const unitCfg =
      norm.units.find((u) => u.unitCode === adjUnitCode) ||
      norm.units.find((u) => u.conversionFactor === 1) ||
      norm.units[0];
    const parsedQty = Math.max(0, Number.parseFloat(adjQty || '0') || 0);
    const enteredQty = norm.allowDecimalQty ? roundStockQty(parsedQty, 4) : Math.round(parsedQty);
    const baseQty =
      enteredQty > 0
        ? convertToBaseQty(enteredQty, unitCfg.conversionFactor, norm.allowDecimalQty)
        : 0;

    const delta =
      adjType === 'adjustment_add'
        ? baseQty
        : adjType === 'stock_count'
          ? 0
          : -baseQty;

    const adjLoc = adjLocationId ? locationById.get(adjLocationId) : undefined;
    setSaving(true);
    try {
      await adjustBranchInventory({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        locationId: adjLoc?.locationId || undefined,
        locationName: adjLoc?.name || undefined,
        productId: prod.productId,
        productName: prod.name,
        movementType: adjType,
        quantityDelta: delta,
        setExactQuantity: adjType === 'stock_count' ? baseQty : undefined,
        enteredQuantity: enteredQty,
        enteredUnit: unitCfg.unitCode,
        conversionFactor: unitCfg.conversionFactor,
        reorderLevel: Math.max(0, roundStockQty(Number.parseFloat(adjReorder || '5') || 0, 4)),
        storageLocation: adjStorageLocation,
        reason: adjReason,
      });
      notify('success', 'Inventory Updated', `Stock movement recorded for ${prod.name}.`);
      setShowAdjust(false);
    } catch (err) {
      notify('error', 'Adjustment Rejected', err instanceof Error ? err.message : 'Failed');
    } finally {
      setSaving(false);
    }
  };

  const toBulkRowState = (
    row: (typeof allBranchStockRows)[number],
    mode: StockMovementType,
    locIdOverride?: string
  ): BulkAdjustRowState => {
    const scopedQty = locIdOverride ? getScopedLocationQty(row.product.productId, locIdOverride) : row.qty;
    return {
      productId: row.product.productId,
      productName: row.product.name,
      sku: row.product.sku,
      unit: row.product.unit || 'pcs',
      currentQty: scopedQty,
      costPriceMinor: row.costMinor,
      sellingPriceMinor: row.sellMinor,
      movementType: mode,
      qtyInput: mode === 'stock_count' ? String(scopedQty) : '0',
      reorderInput: String(row.reorder),
      storageLocation: row.inventory?.storageLocation || '',
    };
  };

  const openBulkAdjustModal = () => {
    const initialSource =
      currentBranchStock.length > 0 ? currentBranchStock : allBranchStockRows;
    const defaultMode: StockMovementType = 'adjustment_add';
    const initLocId = locationFilter !== 'all' ? locationFilter : defaultBranchLocation?.locationId || '';
    setBulkLocationId(initLocId);
    setBulkGlobalMode(defaultMode);
    const seededRows = initialSource.slice(0, 25).map((r) => toBulkRowState(r, defaultMode, initLocId));
    setBulkRows(seededRows);
    setActiveBulkProductId(seededRows[0]?.productId || null);
    setBulkAddProductId(allBranchStockRows[0]?.product.productId || '');
    setBulkReason('');
    setBulkSearch('');
    setShowBulkAdjust(true);
  };

  const bulkSelectedIds = useMemo(
    () => new Set(bulkRows.map((r) => r.productId)),
    [bulkRows]
  );

  const availableBulkCandidates = useMemo(() => {
    const q = bulkSearch.trim().toLowerCase();
    return allBranchStockRows.filter((row) => {
      if (bulkSelectedIds.has(row.product.productId)) return false;
      if (!q) return true;
      return (
        row.product.name.toLowerCase().includes(q) ||
        row.product.sku.toLowerCase().includes(q) ||
        Boolean(row.product.barcode?.toLowerCase().includes(q))
      );
    });
  }, [allBranchStockRows, bulkSelectedIds, bulkSearch]);

  const computeBulkNextQty = (row: BulkAdjustRowState): number => {
    const num = Math.max(0, Number.parseInt(row.qtyInput || '0', 10) || 0);
    if (row.movementType === 'stock_count') return num;
    if (row.movementType === 'adjustment_add') return row.currentQty + num;
    return row.currentQty - num;
  };

  const allowNegativeStock = Boolean(organization?.allowNegativeInventory);

  const negativeViolationsCount = useMemo(() => {
    if (allowNegativeStock) return 0;
    return bulkRows.filter((row) => computeBulkNextQty(row) < 0).length;
  }, [allowNegativeStock, bulkRows]);

  const handleBulkAddSingleProduct = () => {
    const targetId = bulkAddProductId || availableBulkCandidates[0]?.product.productId;
    if (!targetId) return;
    const match = allBranchStockRows.find((r) => r.product.productId === targetId);
    if (!match || bulkSelectedIds.has(match.product.productId)) return;
    setBulkRows((prev) => [toBulkRowState(match, bulkGlobalMode, bulkLocationId), ...prev]);
    setActiveBulkProductId(match.product.productId);
  };

  const handleBulkLoadSubset = (subset: 'low' | 'filtered') => {
    const source =
      subset === 'low'
        ? allBranchStockRows.filter((r) => r.isLow)
        : currentBranchStock;
    if (source.length === 0) {
      notify(
        'info',
        'No Matching Items',
        subset === 'low'
          ? 'No low-stock products found at this branch.'
          : 'No products match the current inventory filter.'
      );
      return;
    }
    setBulkRows((prev) => {
      const existing = new Set(prev.map((r) => r.productId));
      const additions = source
        .filter((s) => !existing.has(s.product.productId))
        .map((s) => toBulkRowState(s, bulkGlobalMode, bulkLocationId));
      return [...additions, ...prev];
    });
  };

  const handleBulkApplyModeToAll = () => {
    setBulkRows((prev) =>
      prev.map((r) => ({
        ...r,
        movementType: bulkGlobalMode,
        qtyInput:
          bulkGlobalMode === 'stock_count'
            ? String(r.currentQty)
            : r.qtyInput,
      }))
    );
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId) return;
    if (bulkRows.length === 0) {
      notify('error', 'No Items Selected', 'Add at least one product to adjust in bulk.');
      return;
    }
    if (negativeViolationsCount > 0) {
      notify(
        'error',
        'Negative Stock Prevented',
        `${negativeViolationsCount} item(s) would drop below 0 while negative inventory is disabled.`
      );
      return;
    }

    const bulkLoc = bulkLocationId ? locationById.get(bulkLocationId) : undefined;
    setBulkSaving(true);
    try {
      const res = await bulkAdjustBranchInventory({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        locationId: bulkLoc?.locationId || undefined,
        locationName: bulkLoc?.name || undefined,
        reason: bulkReason,
        items: bulkRows.map((row) => {
          const numericQty = Math.max(0, Number.parseInt(row.qtyInput || '0', 10) || 0);
          const reorder = Math.max(0, Number.parseInt(row.reorderInput || '0', 10) || 0);
          const delta =
            row.movementType === 'adjustment_add'
              ? numericQty
              : row.movementType === 'stock_count'
                ? 0
                : -numericQty;

          return {
            productId: row.productId,
            productName: row.productName,
            sku: row.sku,
            locationId: bulkLoc?.locationId || undefined,
            movementType: row.movementType,
            quantityDelta: delta,
            setExactQuantity: row.movementType === 'stock_count' ? numericQty : undefined,
            reorderLevel: reorder,
            costPriceMinor: row.costPriceMinor,
            sellingPriceMinor: row.sellingPriceMinor,
            storageLocation: row.storageLocation,
          };
        }),
      });

      if (res.failedItems.length === 0) {
        notify(
          'success',
          'Bulk Adjustment Recorded',
          `Updated ${res.updatedCount} item(s)${res.lowStockCount > 0 ? ` · ${res.lowStockCount} low-stock alert(s)` : ''}.`
        );
        setShowBulkAdjust(false);
      } else {
        const failedIds = new Set(res.failedItems.map((f) => f.productId));
        setBulkRows((prev) => prev.filter((r) => failedIds.has(r.productId)));
        notify(
          res.updatedCount > 0 ? 'info' : 'error',
          'Partial Bulk Adjustment',
          `Updated ${res.updatedCount} item(s); ${res.failedItems.length} failed (${res.failedItems[0]?.error}).`
        );
      }
    } catch (err) {
      notify(
        'error',
        'Bulk Adjustment Failed',
        err instanceof Error ? err.message : 'Unable to complete bulk stock adjustment.'
      );
    } finally {
      setBulkSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Inventory / Stock Control"
        title={`Branch Inventory — ${activeBranch?.branchName || 'Active Branch'}`}
        subtitle={`${activeBranch?.branchCode || 'Branch'} · Total Cost Valuation: ${formatMoney(stockStats.valuationMinor, sym)}`}
        icon={<Boxes className="w-5 h-5" />}
        actions={
          <>
            {canExport && (
              <button
                type="button"
                onClick={handleExportCsv}
                title={`Export ${currentBranchStock.length} filtered inventory item(s) as CSV`}
                className="api-pill-btn px-3.5 py-2 text-xs font-semibold text-[#0F172A] dark:text-white whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                Export CSV
              </button>
            )}
            {canAdjust && allBranchStockRows.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={openBulkAdjustModal}
                  className="api-pill-btn px-3.5 py-2 text-xs font-semibold text-[#0F172A] dark:text-white whitespace-nowrap"
                >
                  <Layers className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                  Bulk Adjust
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const firstRow = allBranchStockRows[0];
                    if (firstRow) {
                      openAdjustFor(
                        firstRow.product.productId,
                        firstRow.reorder,
                        firstRow.inventory?.storageLocation || ''
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/25 transition-all whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 enterprise-swing" />
                  Adjust Stock
                </button>
              </>
            )}
          </>
        }
      />

      {/* Global Real-Time Search & Section Tabs */}
      <div className="api-glass-card p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search inventory by product name, SKU, barcode, zone, or batch..."
              aria-label="Global inventory search by product name or SKU"
              className="w-full pl-10 pr-9 py-2 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-white placeholder:text-slate-500 rounded-xl focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#172033]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear inventory search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {branchLocations.length > 0 && (
            <div className="flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#0D9488] shrink-0" />
              <select
                aria-label="Filter inventory by location"
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                className="px-3 py-2 text-xs font-semibold bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-white rounded-xl focus:outline-none focus:border-[#2563EB]"
              >
                <option value="all">All Locations (Consolidated)</option>
                {branchLocations.map((loc) => (
                  <option key={loc.locationId} value={loc.locationId}>
                    {loc.code} · {loc.name}
                    {loc.status !== 'active' ? ' (Inactive)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <span className="text-xs font-mono tabular-nums text-[#64748B] dark:text-slate-400 px-1.5">
            {tab === 'stock'
              ? `${currentBranchStock.length} / ${allBranchStockRows.length} SKUs`
              : tab === 'consumables'
                ? `${stockConsumptions.filter((c) => c.branchId === activeBranchId && (locationFilter === 'all' || c.locationId === locationFilter)).length} issuances`
                : tab === 'conversions'
                  ? `${stockConversions.filter((c) => c.branchId === activeBranchId && (locationFilter === 'all' || c.locationId === locationFilter)).length} conversions`
                  : tab === 'movements'
                    ? `${branchMovements.length} movements`
                    : tab === 'batches'
                      ? `${branchBatches.length} batches`
                      : `${allBranchStocktakes.length} stocktakes`}
          </span>
        </div>

        <nav className="flex items-center gap-1 overflow-x-auto pt-1 border-t border-[#E2E8F0]/70 dark:border-slate-800/80" aria-label="Inventory sections">
          <button
            type="button"
            onClick={() => setTab('stock')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
              tab === 'stock'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-white/5'
            }`}
          >
            Stock Levels
          </button>
          <button
            type="button"
            onClick={() => setTab('consumables')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
              tab === 'consumables'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-white/5'
            }`}
          >
            <PackageCheck className="w-3.5 h-3.5" />
            Non-Sellable &amp; Consumables (
            {stockConsumptions.filter((c) => c.branchId === activeBranchId).length})
          </button>
          <button
            type="button"
            onClick={() => setTab('conversions')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
              tab === 'conversions'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-white/5'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            Conversions &amp; Repacking (
            {stockConversions.filter((c) => c.branchId === activeBranchId).length})
          </button>
          <button
            type="button"
            onClick={() => setTab('movements')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
              tab === 'movements'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-white/5'
            }`}
          >
            Stock Ledger ({branchMovements.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('batches')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
              tab === 'batches'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-white/5'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" />
            Batches &amp; Expiry ({branchBatches.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('stocktakes')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
              tab === 'stocktakes'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-white/5'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            Cycle Counts &amp; Stocktakes ({allBranchStocktakes.length})
            {!stocktakesPlanEnabled && (
              <span className="text-[10px] font-medium opacity-80">
                (Pro+)
              </span>
            )}
          </button>
        </nav>
      </div>

      {tab === 'stock' ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <KpiCard
              title="Branch Catalog SKUs"
              value={stockStats.totalSkus}
              icon={<Boxes className="w-4 h-4" />}
              iconTone="blue"
              subtitle={`${stockStats.sellableCount} sellable · ${stockStats.nonSellableCount} supplies/raw (${trackedBranchStockRows.length} tracked)`}
            />
            <KpiCard
              title="Branch Valuation"
              value={formatMoney(stockStats.valuationMinor, sym)}
              icon={<Layers className="w-4 h-4" />}
              iconTone="success"
              subtitle={`${activeBranch?.branchCode || 'Branch'} on-hand cost value`}
            />
            <button
              type="button"
              onClick={() => setOnlyLowStock((prev) => !prev)}
              className="text-left focus:outline-none"
            >
              <KpiCard
                title="Low / Out Stock Alerts"
                value={`${stockStats.lowCount} SKU(s)`}
                icon={<AlertTriangle className="w-4 h-4" />}
                iconTone={stockStats.outCount > 0 ? 'danger' : stockStats.lowCount > 0 ? 'warning' : 'success'}
                badge={
                  onlyLowStock ? (
                    <StatusBadge tone="warning">Filtered</StatusBadge>
                  ) : stockStats.outCount > 0 ? (
                    <StatusBadge tone="danger">{stockStats.outCount} Out</StatusBadge>
                  ) : undefined
                }
                subtitle={
                  stockStats.lowCount > 0
                    ? `${stockStats.outCount} out of stock · Click to ${onlyLowStock ? 'show all' : 'filter'}`
                    : 'All tracked items above reorder level'
                }
              />
            </button>
            <button
              type="button"
              onClick={() => setTab('batches')}
              className="text-left focus:outline-none"
            >
              <KpiCard
                title="Batches & Transfers"
                value={batchExpirySummary.expiringSoonCount + batchExpirySummary.expiredCount}
                icon={<CalendarClock className="w-4 h-4" />}
                iconTone={
                  batchExpirySummary.expiredCount > 0
                    ? 'danger'
                    : batchExpirySummary.expiringSoonCount > 0 || pendingTransfersCount > 0
                      ? 'warning'
                      : 'teal'
                }
                subtitle={`${batchExpirySummary.expiredCount} expired · ${pendingTransfersCount} pending transfer(s)`}
              />
            </button>
          </div>

          <div className="api-glass-card p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All Types' },
                  { id: 'sellable', label: 'Sellable' },
                  { id: 'raw_material', label: 'Raw Material' },
                  { id: 'consumable', label: 'Consumable' },
                  { id: 'packaging', label: 'Packaging' },
                  { id: 'component', label: 'Component' },
                  { id: 'service', label: 'Service' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setClassificationFilter(opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                    classificationFilter === opt.id
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#F5F7FB] dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F5F7FB] dark:bg-slate-800/80 border border-[#E2E8F0] dark:border-slate-700 text-xs font-semibold text-[#172033] dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyLowStock}
                onChange={(e) => setOnlyLowStock(e.target.checked)}
                className="rounded border-slate-400 dark:border-slate-600 accent-[#2563EB]"
              />
              Show Low-Stock Items Only ({stockStats.lowCount})
            </label>
          </div>

          <div className="api-glass-card overflow-hidden">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="api-glass-header-strip text-xs text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Product · Classification</th>
                    <th className="text-left px-4 py-2.5 font-semibold">SKU</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Zone / Bin</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Available</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Reorder Level</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Stock Status</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Cost Valuation</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {paginatedStock.map((row) => {
                    const deficit = Math.max(0, row.reorder - row.qty);
                    const isStockActive =
                      (showAdjust && adjProductId === row.product.productId) ||
                      selectedStockProductId === row.product.productId;
                    return (
                      <tr
                        key={row.product.productId}
                        data-active={isStockActive ? 'true' : undefined}
                        aria-selected={isStockActive}
                        onClick={() => setSelectedStockProductId(row.product.productId)}
                        className={`cursor-pointer transition-colors ${
                          !isStockActive && row.isOut
                            ? 'bg-rose-50/50 dark:bg-rose-950/30'
                            : !isStockActive && row.isLow
                              ? 'bg-amber-50/45 dark:bg-amber-950/25'
                              : ''
                        }`}
                      >
                        <td className="px-4 py-2.5 text-xs">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            {row.product.name}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {ITEM_CLASSIFICATION_LABELS[row.norm.itemType]}
                            {row.norm.units.length > 1 ? ` · ${row.norm.units.length} units` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                          {row.product.sku}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400 max-w-[220px] truncate" title={row.locationBreakdown || 'Unassigned'}>
                          {row.locationBreakdown || (
                            <span className="text-slate-400 dark:text-slate-500">Unassigned</span>
                          )}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono text-xs font-bold tabular-nums ${
                            !row.norm.trackInventory
                              ? 'text-indigo-600 dark:text-indigo-400'
                              : row.isOut
                                ? 'text-rose-700 dark:text-rose-400'
                                : row.isLow
                                  ? 'text-amber-800 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {row.norm.trackInventory ? `${row.qty} ${row.norm.baseUnit}` : 'Untracked'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {row.norm.trackInventory ? row.reorder : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          {!row.norm.trackInventory ? (
                            <StatusBadge tone="neutral">Service</StatusBadge>
                          ) : row.isLow ? (
                            <StatusBadge tone={row.isOut ? 'danger' : 'warning'}>
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {row.isOut
                                ? 'Out of stock'
                                : deficit > 0
                                  ? `Low · ${deficit} below`
                                  : 'At reorder'}
                            </StatusBadge>
                          ) : (
                            <StatusBadge tone="success">In Stock</StatusBadge>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                          {formatMoney(row.valuationMinor, sym)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {canAdjust && row.norm.trackInventory ? (
                            <button
                              type="button"
                              onClick={() =>
                                openAdjustFor(
                                  row.product.productId,
                                  row.reorder,
                                  row.inventory?.storageLocation || ''
                                )
                              }
                              className="api-pill-btn px-3 py-1 text-xs font-semibold text-[#0F172A] dark:text-white whitespace-nowrap"
                            >
                              <ArrowDownUp className="w-3 h-3 text-[#0D9488] dark:text-teal-400" />
                              Adjust
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-500">
                              {row.norm.trackInventory ? 'Read-only' : '—'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {currentBranchStock.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                        No inventory rows match your filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {paginatedStock.map((row) => (
                <div key={row.product.productId} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-[#172033] dark:text-white truncate">{row.product.name}</p>
                      <p className="font-mono text-[11px] text-slate-500">{row.product.sku} · {row.locationBreakdown || 'Unassigned'}</p>
                    </div>
                    <StatusBadge tone={!row.norm.trackInventory ? 'neutral' : row.isOut ? 'danger' : row.isLow ? 'warning' : 'success'}>
                      {!row.norm.trackInventory ? 'Service' : row.isOut ? 'Out' : row.isLow ? 'Low' : 'In Stock'}
                    </StatusBadge>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold">
                      {row.norm.trackInventory ? `${row.qty} ${row.norm.baseUnit}` : 'Untracked'} · {formatMoney(row.valuationMinor, sym)}
                    </span>
                    {canAdjust && row.norm.trackInventory && (
                      <button
                        type="button"
                        onClick={() => openAdjustFor(row.product.productId, row.reorder, row.inventory?.storageLocation || '')}
                        className="api-pill-btn px-2.5 py-1 text-[11px] font-semibold"
                      >
                        Adjust
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <TablePagination
              page={stockPage}
              pageSize={pageSize}
              totalItems={currentBranchStock.length}
              onPageChange={setStockPage}
            />
          </div>
        </>
      ) : tab === 'consumables' ? (
        <ConsumablesIssuanceTab
          organizationId={organization?.organizationId || ''}
          branchId={activeBranchId}
          branchName={activeBranch?.branchName || 'Active Branch'}
          products={products}
          branchInventory={branchInventory}
          inventoryLocations={branchLocations}
          locationInventory={locationInventory}
          selectedLocationId={locationFilter}
          stockConsumptions={stockConsumptions}
          search={search}
          canIssue={canIssueConsumables}
          canApprove={canApproveStocktake}
        />
      ) : tab === 'conversions' ? (
        <StockConversionsTab
          organizationId={organization?.organizationId || ''}
          branchId={activeBranchId}
          currencySymbol={sym}
          products={products}
          branchInventory={branchInventory}
          inventoryLocations={branchLocations}
          locationInventory={locationInventory}
          selectedLocationId={locationFilter}
          stockConversions={stockConversions}
          search={search}
          canConvert={canConvertStock}
          canApprove={canApproveStocktake}
        />
      ) : tab === 'movements' ? (
        <div className="api-glass-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="api-glass-header-strip text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-left px-4 py-2.5 font-medium">Timestamp</th>
                  <th className="text-left px-4 py-2.5 font-medium">Location</th>
                  <th className="text-left px-4 py-2.5 font-medium">Product</th>
                  <th className="text-left px-4 py-2.5 font-medium">Type</th>
                  <th className="text-right px-4 py-2.5 font-medium">Entered Qty</th>
                  <th className="text-right px-4 py-2.5 font-medium">Base Delta</th>
                  <th className="text-right px-4 py-2.5 font-medium">Prev → New</th>
                  <th className="text-left px-4 py-2.5 font-medium">Ref #</th>
                  <th className="text-left px-4 py-2.5 font-medium">Reason</th>
                  <th className="text-left px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {paginatedMovements.map((m) => {
                  const prod = productMap.get(m.productId);
                  const baseUnit = m.baseUnit || prod?.baseUnit || prod?.unit || 'PCS';
                  const locLabel =
                    m.locationName ||
                    (m.locationId ? locationById.get(m.locationId)?.name : undefined) ||
                    'Branch Consolidated';
                  return (
                    <tr key={m.movementId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatDateTime(m.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {locLabel}
                      </td>
                      <td className="px-4 py-2.5 text-xs font-medium text-slate-900 dark:text-slate-100">
                        {prod?.name || m.productId}
                      </td>
                      <td className="px-4 py-2.5 text-xs capitalize text-slate-600 dark:text-slate-400">
                        {m.movementType.replace(/_/g, ' ')}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {m.enteredQuantity !== undefined && m.enteredUnit
                          ? `${m.enteredQuantity} ${m.enteredUnit}${
                              m.conversionFactor && m.conversionFactor > 1
                                ? ` (×${m.conversionFactor})`
                                : ''
                            }`
                          : '—'}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                          m.quantity >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {m.quantity >= 0 ? `+${m.quantity}` : m.quantity} {baseUnit}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {m.previousQuantity} → {m.newQuantity}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {m.referenceNumber || m.referenceType || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs truncate">
                        {m.reason || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <StatusBadge tone={m.status === 'reversed' ? 'warning' : 'success'}>
                          {m.status || 'posted'}
                        </StatusBadge>
                      </td>
                    </tr>
                  );
                })}
                {branchMovements.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No stock movements recorded for this branch or location yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={movementsPage}
            pageSize={pageSize}
            totalItems={branchMovements.length}
            onPageChange={setMovementsPage}
          />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="api-glass-card grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800">
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Expired Batches</p>
              <p
                className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${
                  batchExpirySummary.expiredCount > 0
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-[#2563EB] dark:text-blue-400'
                }`}
              >
                {batchExpirySummary.expiredCount}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">Active expired lots</p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Expiring ≤ 30 Days</p>
              <p className="text-lg font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-0.5">
                {batchExpirySummary.expiringSoonCount}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">FEFO dispatch priority</p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Watch Window (≤ 90d)</p>
              <p className="text-lg font-bold text-[#2563EB] dark:text-blue-400 font-mono tabular-nums mt-0.5">
                {batchExpirySummary.watchCount}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">Monitor rotation</p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">At-Risk Value (≤ 30d + Exp)</p>
              <p className="text-lg font-bold text-[#172033] dark:text-white font-mono tabular-nums mt-0.5">
                {formatMoney(batchExpirySummary.atRiskCostMinor, sym)}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                {batchExpirySummary.atRiskUnits} unit(s) at risk
              </p>
            </div>
          </div>

          <div className="api-glass-card p-3 flex flex-wrap items-center justify-between gap-2.5">
            <p className="text-xs text-[#64748B] dark:text-slate-400">
              Showing <strong className="font-mono tabular-nums text-[#172033] dark:text-white">{branchBatches.length}</strong> expiry-tracked lot(s) sorted FEFO
            </p>
            {canAdjust && allBranchStockRows.length > 0 && (
              <button
                type="button"
                onClick={openLogBatchModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm transition-all whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 enterprise-swing" />
                Log Batch
              </button>
            )}
          </div>

          <div className="api-glass-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="api-glass-header-strip text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Product · SKU</th>
                    <th className="text-left px-4 py-2.5 font-medium">Batch #</th>
                    <th className="text-left px-4 py-2.5 font-medium">Mfg Date</th>
                    <th className="text-left px-4 py-2.5 font-medium">Expiry (FEFO)</th>
                    <th className="text-left px-4 py-2.5 font-medium">Health</th>
                    <th className="text-right px-4 py-2.5 font-medium">Remaining / Initial</th>
                    <th className="text-right px-4 py-2.5 font-medium">Cost Value</th>
                    <th className="text-right px-4 py-2.5 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {branchBatches.map((batch) => {
                    const cls = getBatchExpiryClassification(batch.expiryDate);
                    const valMinor = batch.quantityRemaining * batch.costPriceMinor;
                    const healthClass =
                      batch.status === 'written_off'
                        ? 'text-slate-500 dark:text-slate-400'
                        : cls.health === 'expired'
                          ? 'text-rose-700 dark:text-rose-400 font-semibold'
                          : cls.health === 'expiring_soon'
                            ? 'text-amber-700 dark:text-amber-400 font-semibold'
                            : cls.health === 'watch'
                              ? 'text-indigo-700 dark:text-indigo-400 font-medium'
                              : 'text-emerald-700 dark:text-emerald-400 font-medium';

                    const isBatchActive =
                      writingOffBatchId === batch.batchId || activeBatchId === batch.batchId;
                    return (
                      <tr
                        key={batch.batchId}
                        data-active={isBatchActive ? 'true' : undefined}
                        aria-selected={isBatchActive}
                        onClick={() => setActiveBatchId(batch.batchId)}
                        className="cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-2.5">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            {batch.productName}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {batch.sku || batch.productId}
                            {batch.supplierName ? ` · ${batch.supplierName}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-800 dark:text-slate-200">
                          {batch.batchNumber}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400">
                          {batch.manufactureDate || '—'}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-800 dark:text-slate-200">
                          {batch.expiryDate}
                        </td>
                        <td className={`px-4 py-2.5 ${healthClass}`}>
                          {batch.status === 'written_off'
                            ? 'Written off'
                            : batch.status === 'depleted'
                              ? 'Depleted'
                              : cls.label}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {batch.quantityRemaining} / {batch.quantityInitial}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {formatMoney(valMinor, sym)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {canAdjust && batch.status === 'active' && batch.quantityRemaining > 0 ? (
                            <button
                              type="button"
                              disabled={writingOffBatchId === batch.batchId}
                              onClick={() => void handleWriteOffBatch(batch.batchId, batch.batchNumber)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 disabled:opacity-50"
                            >
                              {writingOffBatchId === batch.batchId ? 'Writing Off...' : 'Write Off'}
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 capitalize">
                              {batch.status.replace('_', ' ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {branchBatches.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                        No tracked expiry batches for this branch yet. Log a batch to track FEFO and pre-expiry alerts.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'stocktakes' && (
        <FeatureGate
          feature="advanced_inventory"
          title="Barcode Cycle Counts & Stocktakes"
          description="Run barcode scan-as-you-go cycle counts, audit low-stock shelves, and enforce supervisor variance approval on the Professional plan and above."
        >
        <div className="space-y-3">
          <div className="api-glass-card grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800">
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">In Progress</p>
              <p className="text-lg font-bold text-[#2563EB] dark:text-blue-400 font-mono tabular-nums mt-0.5">
                {stocktakeSummary.openCount}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Active draft count sheets</p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Pending Approval</p>
              <p className="text-lg font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums mt-0.5">
                {stocktakeSummary.pendingApprovalCount}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Awaiting supervisor sign-off</p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Approved Counts</p>
              <p className="text-lg font-bold text-[#059669] dark:text-emerald-400 font-mono tabular-nums mt-0.5">
                {stocktakeSummary.approvedCount}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Reconciled{stocktakeSummary.rejectedCount > 0 ? ` · ${stocktakeSummary.rejectedCount} rejected` : ' to branch stock'}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Approved Variance Value</p>
              <p
                className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${
                  stocktakeSummary.netVarianceMinor >= 0
                    ? 'text-[#059669] dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {formatMoney(stocktakeSummary.netVarianceMinor, sym)}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                Short: {formatMoney(stocktakeSummary.shortageMinor, sym)} · Surp: +{formatMoney(stocktakeSummary.surplusMinor, sym)}
              </p>
            </div>
          </div>

          {(canPerformStocktake || trackedBranchStockRows.length > 0) && (
            <div className="api-glass-card p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Run branch-specific cycle counts, blind shelf audits, or print counting sheets.
                </p>
                <button
                  type="button"
                  onClick={() => setStocktakeBlindMode((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                    stocktakeBlindMode
                      ? 'bg-indigo-600 border-indigo-600 text-white'
                      : 'border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {stocktakeBlindMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {stocktakeBlindMode ? 'Blind Count ON' : 'Blind Count OFF'}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {trackedBranchStockRows.length > 0 && (
                  <button
                    type="button"
                    onClick={handlePrintAllTrackedSheet}
                    className="api-pill-btn px-3.5 py-1.5 text-xs font-semibold text-[#172033] dark:text-white"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                    Print {stocktakeBlindMode ? 'Blind ' : ''}Sheet ({trackedBranchStockRows.length})
                  </button>
                )}
                {canPerformStocktake && (
                  <>
                    <button
                      type="button"
                      onClick={() => openNewStocktakeModal('empty')}
                      className="api-pill-btn px-3.5 py-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400"
                    >
                      <Barcode className="w-3.5 h-3.5" />
                      Scan-As-You-Go Count
                    </button>
                    <button
                      type="button"
                      onClick={() => openNewStocktakeModal('low')}
                      className="api-pill-btn px-3.5 py-1.5 text-xs font-semibold text-[#172033] dark:text-white"
                    >
                      Low-Stock Audit
                    </button>
                    <button
                      type="button"
                      disabled={trackedBranchStockRows.length === 0}
                      onClick={() => openNewStocktakeModal('all')}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Full Branch Count ({trackedBranchStockRows.length})
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="api-glass-card overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `All (${allBranchStocktakes.length})` },
                    { id: 'in_progress', label: `In Progress (${stocktakeSummary.openCount})` },
                    { id: 'pending_approval', label: `Pending (${stocktakeSummary.pendingApprovalCount})` },
                    { id: 'approved', label: `Approved (${stocktakeSummary.approvedCount})` },
                    { id: 'rejected', label: `Rejected (${stocktakeSummary.rejectedCount})` },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setStocktakeStatusFilter(chip.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      stocktakeStatusFilter === chip.id
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-[#F5F7FB] dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              {activeBranchLocations.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    value={stocktakeLocationFilter}
                    onChange={(e) => setStocktakeLocationFilter(e.target.value)}
                    className="px-2.5 py-1 text-[11px] font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-slate-700 dark:text-slate-200"
                  >
                    <option value="all">All Locations</option>
                    <option value="consolidated">Branch Consolidated</option>
                    {activeBranchLocations.map((loc) => (
                      <option key={loc.locationId} value={loc.locationId}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="api-glass-header-strip text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Stocktake #</th>
                    <th className="text-left px-4 py-2.5 font-medium">Location</th>
                    <th className="text-right px-4 py-2.5 font-medium">SKUs / Match</th>
                    <th className="text-right px-4 py-2.5 font-medium">Expected → Counted</th>
                    <th className="text-right px-4 py-2.5 font-medium">Variance Qty</th>
                    <th className="text-right px-4 py-2.5 font-medium">Variance Value</th>
                    <th className="text-left px-4 py-2.5 font-medium">Status</th>
                    <th className="text-right px-4 py-2.5 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {branchStocktakes.map((stk) => {
                    const isFinal = stk.status === 'approved' || stk.status === 'rejected';
                    const isStkActive =
                      editingStocktake?.stocktakeId === stk.stocktakeId ||
                      decidingStocktakeId === stk.stocktakeId;
                    const matchedSkus = stk.items.filter(
                      (it) => roundStockQty(it.countedQty - it.expectedQty) === 0
                    ).length;
                    const varianceSkus = stk.items.length - matchedSkus;
                    const locLabel =
                      stk.locationName ||
                      (stk.locationId ? locationById.get(stk.locationId)?.name : undefined) ||
                      'Branch Consolidated';
                    return (
                      <tr
                        key={stk.stocktakeId}
                        data-active={isStkActive ? 'true' : undefined}
                        aria-selected={isStkActive}
                        className="transition-colors"
                      >
                        <td className="px-4 py-2.5">
                          <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {stk.stocktakeNumber}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDateTime(stk.createdAt)}
                            {stk.notes ? ` · ${stk.notes}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300 font-medium">
                          {locLabel}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {stk.items.length}
                          </span>
                          <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                            {matchedSkus} matched{varianceSkus > 0 ? ` · ${varianceSkus} var` : ''}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {stk.totalExpectedQty} → <strong>{stk.totalCountedQty}</strong>
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${
                            stk.totalVarianceQty > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : stk.totalVarianceQty < 0
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {stk.totalVarianceQty > 0 ? `+${stk.totalVarianceQty}` : stk.totalVarianceQty}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${
                            stk.varianceValueMinor > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : stk.varianceValueMinor < 0
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {formatMoney(stk.varianceValueMinor, sym)}
                        </td>
                        <td className="px-4 py-2.5 capitalize">
                          <StatusBadge
                            tone={
                              stk.status === 'approved'
                                ? 'success'
                                : stk.status === 'rejected'
                                  ? 'danger'
                                  : stk.status === 'pending_approval'
                                    ? 'warning'
                                    : 'info'
                            }
                          >
                            {stk.status.replace('_', ' ')}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {stk.items.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handlePrintStocktakeSheet(stk.items, stk)}
                                title="Print physical counting sheet"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Printer className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />
                                Print
                              </button>
                            )}
                            {canExport && stk.items.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleExportStocktakeCsv(stk.items, stk)}
                                title="Export variance CSV"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Download className="w-3 h-3 text-slate-500" />
                                CSV
                              </button>
                            )}
                            {!isFinal && canPerformStocktake && (
                              <button
                                type="button"
                                onClick={() => openEditStocktakeModal(stk)}
                                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                              >
                                Edit Count
                              </button>
                            )}
                            {!isFinal && canApproveStocktake && (
                              <>
                                <button
                                  type="button"
                                  disabled={decidingStocktakeId === stk.stocktakeId}
                                  onClick={() => setConfirmStocktakeDecision({ stk, decision: 'approved' })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={decidingStocktakeId === stk.stocktakeId}
                                  onClick={() => setConfirmStocktakeDecision({ stk, decision: 'rejected' })}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                                >
                                  <XCircle className="w-3 h-3" />
                                  Reject
                                </button>
                              </>
                            )}
                            {isFinal && (
                              <button
                                type="button"
                                onClick={() => openEditStocktakeModal(stk)}
                                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                View
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {branchStocktakes.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                        {allBranchStocktakes.length === 0
                          ? 'No cycle count or stocktake sessions recorded for this branch yet.'
                          : 'No stocktake sessions match your current search or filter.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {branchStocktakes.map((stk) => {
                const isFinal = stk.status === 'approved' || stk.status === 'rejected';
                const matchedSkus = stk.items.filter(
                  (it) => roundStockQty(it.countedQty - it.expectedQty) === 0
                ).length;
                const locLabel =
                  stk.locationName ||
                  (stk.locationId ? locationById.get(stk.locationId)?.name : undefined) ||
                  'Branch Consolidated';
                return (
                  <div key={stk.stocktakeId} className="p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono font-bold text-[#2563EB] dark:text-blue-400">
                          {stk.stocktakeNumber}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 font-medium truncate">
                          {locLabel} · {stk.items.length} SKUs ({matchedSkus} matched)
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          {formatDateTime(stk.createdAt)}
                          {stk.notes ? ` · ${stk.notes}` : ''}
                        </p>
                      </div>
                      <StatusBadge
                        tone={
                          stk.status === 'approved'
                            ? 'success'
                            : stk.status === 'rejected'
                              ? 'danger'
                              : stk.status === 'pending_approval'
                                ? 'warning'
                                : 'info'
                        }
                      >
                        {stk.status.replace('_', ' ')}
                      </StatusBadge>
                    </div>
                    <div className="flex items-center justify-between bg-[#F5F7FB] dark:bg-slate-900/60 rounded-lg px-3 py-2 font-mono text-[11px]">
                      <span className="text-slate-600 dark:text-slate-400">
                        {stk.totalExpectedQty} → <strong className="text-slate-900 dark:text-white">{stk.totalCountedQty}</strong>
                      </span>
                      <span
                        className={`font-bold ${
                          stk.totalVarianceQty > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : stk.totalVarianceQty < 0
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {stk.totalVarianceQty > 0 ? `+${stk.totalVarianceQty}` : stk.totalVarianceQty} ({formatMoney(stk.varianceValueMinor, sym)})
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {stk.items.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handlePrintStocktakeSheet(stk.items, stk)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                        >
                          <Printer className="w-3 h-3 text-[#2563EB]" /> Print
                        </button>
                      )}
                      {canExport && stk.items.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleExportStocktakeCsv(stk.items, stk)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                        >
                          <Download className="w-3 h-3" /> CSV
                        </button>
                      )}
                      {!isFinal && canPerformStocktake && (
                        <button
                          type="button"
                          onClick={() => openEditStocktakeModal(stk)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold"
                        >
                          Edit Count
                        </button>
                      )}
                      {isFinal && (
                        <button
                          type="button"
                          onClick={() => openEditStocktakeModal(stk)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                        >
                          View
                        </button>
                      )}
                      {!isFinal && canApproveStocktake && (
                        <>
                          <button
                            type="button"
                            disabled={decidingStocktakeId === stk.stocktakeId}
                            onClick={() => setConfirmStocktakeDecision({ stk, decision: 'approved' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Approve
                          </button>
                          <button
                            type="button"
                            disabled={decidingStocktakeId === stk.stocktakeId}
                            onClick={() => setConfirmStocktakeDecision({ stk, decision: 'rejected' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 font-semibold disabled:opacity-50"
                          >
                            <XCircle className="w-3 h-3" /> Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
              {branchStocktakes.length === 0 && (
                <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {allBranchStocktakes.length === 0
                    ? 'No cycle count or stocktake sessions recorded for this branch yet.'
                    : 'No stocktake sessions match your current search or filter.'}
                </div>
              )}
            </div>
          </div>
        </div>
        </FeatureGate>
      )}

      <StockAdjustmentModal
        open={showAdjust}
        onClose={() => setShowAdjust(false)}
        onSubmit={(e) => void handleAdjustSubmit(e)}
        saving={saving}
        activeBranchLocations={activeBranchLocations}
        allBranchStockRows={allBranchStockRows}
        selectedProduct={productMap.get(adjProductId)}
        branchStorageZones={branchStorageZones}
        adjLocationId={adjLocationId}
        setAdjLocationId={setAdjLocationId}
        adjProductId={adjProductId}
        setAdjProductId={setAdjProductId}
        adjType={adjType}
        setAdjType={setAdjType}
        adjUnitCode={adjUnitCode}
        setAdjUnitCode={setAdjUnitCode}
        adjQty={adjQty}
        setAdjQty={setAdjQty}
        adjReorder={adjReorder}
        setAdjReorder={setAdjReorder}
        adjStorageLocation={adjStorageLocation}
        setAdjStorageLocation={setAdjStorageLocation}
        adjReason={adjReason}
        setAdjReason={setAdjReason}
      />

      <BulkStockAdjustmentModal
        open={showBulkAdjust}
        onClose={() => setShowBulkAdjust(false)}
        onSubmit={(e) => void handleBulkSubmit(e)}
        bulkSaving={bulkSaving}
        branchName={activeBranch?.branchName}
        branchCode={activeBranch?.branchCode}
        activeBranchLocations={activeBranchLocations}
        bulkLocationId={bulkLocationId}
        setBulkLocationId={setBulkLocationId}
        getScopedLocationQty={getScopedLocationQty}
        bulkRows={bulkRows}
        setBulkRows={setBulkRows}
        lowCount={stockStats.lowCount}
        filteredCount={currentBranchStock.length}
        onLoadSubset={handleBulkLoadSubset}
        bulkGlobalMode={bulkGlobalMode}
        setBulkGlobalMode={setBulkGlobalMode}
        onApplyModeToAll={handleBulkApplyModeToAll}
        bulkSearch={bulkSearch}
        setBulkSearch={setBulkSearch}
        availableBulkCandidates={availableBulkCandidates}
        bulkAddProductId={bulkAddProductId}
        setBulkAddProductId={setBulkAddProductId}
        onAddSingleProduct={handleBulkAddSingleProduct}
        bulkReason={bulkReason}
        setBulkReason={setBulkReason}
        negativeViolationsCount={negativeViolationsCount}
        computeBulkNextQty={computeBulkNextQty}
        allowNegativeStock={allowNegativeStock}
        activeBulkProductId={activeBulkProductId}
        setActiveBulkProductId={setActiveBulkProductId}
      />

      <LogBatchModal
        open={showBatchModal}
        onClose={() => setShowBatchModal(false)}
        onSubmit={(e) => void handleLogBatchSubmit(e)}
        savingBatch={savingBatch}
        currencySymbol={sym}
        allBranchStockRows={allBranchStockRows}
        activeBranchLocations={activeBranchLocations}
        batchProductId={batchProductId}
        setBatchProductId={setBatchProductId}
        batchNumber={batchNumber}
        setBatchNumber={setBatchNumber}
        batchSupplierName={batchSupplierName}
        setBatchSupplierName={setBatchSupplierName}
        batchMfgDate={batchMfgDate}
        setBatchMfgDate={setBatchMfgDate}
        batchExpiryDate={batchExpiryDate}
        setBatchExpiryDate={setBatchExpiryDate}
        batchQty={batchQty}
        setBatchQty={setBatchQty}
        batchCostStr={batchCostStr}
        setBatchCostStr={setBatchCostStr}
        batchAlsoReceive={batchAlsoReceive}
        setBatchAlsoReceive={setBatchAlsoReceive}
        batchLocationId={batchLocationId}
        setBatchLocationId={setBatchLocationId}
        batchNotes={batchNotes}
        setBatchNotes={setBatchNotes}
      />

      <FullCountPickerModal
        open={showFullCountPicker}
        onClose={() => setShowFullCountPicker(false)}
        activeBranchName={activeBranch?.branchName}
        activeBranchLocations={activeBranchLocations}
        trackedCount={trackedBranchStockRows.length}
        filteredRows={fullCountFilteredTrackedRows}
        stocktakeLocationId={stocktakeLocationId}
        setStocktakeLocationId={setStocktakeLocationId}
        stocktakeBlindMode={stocktakeBlindMode}
        setStocktakeBlindMode={setStocktakeBlindMode}
        fullCountQuery={fullCountQuery}
        setFullCountQuery={setFullCountQuery}
        fullCountFilter={fullCountFilter}
        setFullCountFilter={setFullCountFilter}
        fullCountSelectedIds={fullCountSelectedIds}
        setFullCountSelectedIds={setFullCountSelectedIds}
        getScopedLocationQty={getScopedLocationQty}
        onPrintSelection={handlePrintFullCountSelection}
        onStartFullBranchCount={handleStartFullBranchCount}
      />

      <StocktakeModal
        open={showStocktakeModal}
        onClose={() => setShowStocktakeModal(false)}
        editingStocktake={editingStocktake}
        canPerformStocktake={canPerformStocktake}
        canExport={canExport}
        savingStocktake={savingStocktake}
        activeBranchName={activeBranch?.branchName}
        currencySymbol={sym}
        stocktakeBlindMode={stocktakeBlindMode}
        setStocktakeBlindMode={setStocktakeBlindMode}
        activeBranchLocations={activeBranchLocations}
        locationById={locationById}
        stocktakeLocationId={stocktakeLocationId}
        setStocktakeLocationId={setStocktakeLocationId}
        stocktakeItems={stocktakeItems}
        setStocktakeItems={setStocktakeItems}
        visibleStocktakeItems={visibleStocktakeItems}
        getScopedLocationQty={getScopedLocationQty}
        stocktakeScanInputRef={stocktakeScanInputRef}
        stocktakeScanCode={stocktakeScanCode}
        setStocktakeScanCode={setStocktakeScanCode}
        onStocktakeCountScan={handleStocktakeCountScan}
        onOpenScanner={() => setShowStocktakeScanner(true)}
        stocktakeLookupMatches={stocktakeLookupMatches}
        onAddOrIncrementRow={addOrIncrementStocktakeRow}
        stocktakeNotes={stocktakeNotes}
        setStocktakeNotes={setStocktakeNotes}
        stocktakeModalStats={stocktakeModalStats}
        stocktakeVarianceFilter={stocktakeVarianceFilter}
        setStocktakeVarianceFilter={setStocktakeVarianceFilter}
        onApplyBulkCount={applyStocktakeBulkCount}
        stocktakeSheetQuery={stocktakeSheetQuery}
        setStocktakeSheetQuery={setStocktakeSheetQuery}
        activeStocktakeProductId={activeStocktakeProductId}
        setActiveStocktakeProductId={setActiveStocktakeProductId}
        onUpdateItemCount={updateStocktakeItemCount}
        onRemoveRow={removeStocktakeRow}
        onExportCsv={handleExportStocktakeCsv}
        onPrintSheet={handlePrintStocktakeSheet}
        onSaveStocktake={(submit) => void handleSaveStocktake(submit)}
      />

      <BarcodeScannerModal
        open={showStocktakeScanner}
        onClose={() => setShowStocktakeScanner(false)}
        onDetected={handleStocktakeCountScan}
        mode="capture"
        title="Scan Barcode to Count Stock"
        subtitle="Each scan increments the physical count by 1 unit"
      />

      <PrintOptionsModal
        open={Boolean(countPrintDoc)}
        onClose={() => setCountPrintDoc(null)}
        document={countPrintDoc}
      />

      <ConfirmDialog
        open={Boolean(confirmStocktakeDecision)}
        title={
          confirmStocktakeDecision?.decision === 'approved'
            ? `Approve & Post ${confirmStocktakeDecision.stk.stocktakeNumber}?`
            : `Reject ${confirmStocktakeDecision?.stk.stocktakeNumber}?`
        }
        description={
          confirmStocktakeDecision
            ? confirmStocktakeDecision.decision === 'approved'
              ? `This will update live inventory for ${confirmStocktakeDecision.stk.locationName || activeBranch?.branchName || 'this branch'} across ${confirmStocktakeDecision.stk.items.length} SKU(s). Net variance: ${confirmStocktakeDecision.stk.totalVarianceQty > 0 ? `+${confirmStocktakeDecision.stk.totalVarianceQty}` : confirmStocktakeDecision.stk.totalVarianceQty} units (${formatMoney(confirmStocktakeDecision.stk.varianceValueMinor, sym)}).`
              : `This will close ${confirmStocktakeDecision.stk.stocktakeNumber} as rejected with zero changes to branch inventory.`
            : ''
        }
        confirmLabel={confirmStocktakeDecision?.decision === 'approved' ? 'Approve & Post' : 'Reject Session'}
        destructive={confirmStocktakeDecision?.decision === 'rejected'}
        loading={Boolean(confirmStocktakeDecision && decidingStocktakeId === confirmStocktakeDecision.stk.stocktakeId)}
        onCancel={() => setConfirmStocktakeDecision(null)}
        onConfirm={() => {
          if (confirmStocktakeDecision) {
            void handleDecideStocktake(
              confirmStocktakeDecision.stk,
              confirmStocktakeDecision.decision
            );
          }
        }}
      />
    </div>
  );
}
