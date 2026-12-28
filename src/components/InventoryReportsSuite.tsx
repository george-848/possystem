import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Boxes,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileSpreadsheet,
  FlaskConical,
  Layers,
  MapPin,
  Package,
  PackageOpen,
  Printer,
  RefreshCw,
  Scissors,
  TrendingUp,
  Warehouse,
} from 'lucide-react';
import type { Sheet as WriteSheet, SheetData } from 'write-excel-file/browser';
import type { PrintDocumentPayload } from './PrintOptionsModal';
import { useToast } from '../contexts/ToastContext';
import { getBatchExpiryClassification } from '../lib/batchExpiry';
import { downloadCsvFile } from '../lib/csv';
import {
  ITEM_CLASSIFICATION_LABELS,
  computeBomCostAndAvailability,
  computeBundleCostMarginAndAvailability,
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatDateTime, formatMoney, getDateKey, timestampToDate } from '../lib/money';
import {
  buildBranchConsolidatedReport,
  buildInterLocationTransferReport,
  buildLocationMovementLedgerReport,
  buildLocationPerformanceReport,
  buildLocationStockReport,
} from '../lib/multiLocationInventory';
import { fetchTransferItems } from '../services/operationsService';
import type {
  Branch,
  BranchInventory,
  Category,
  InventoryLocation,
  ItemClassification,
  LocationInventory,
  ManufacturingBom,
  Product,
  ProductionRun,
  StockBatch,
  StockConsumption,
  StockConversion,
  StockMovement,
  StockTransfer,
  StocktakeSession,
  TransferItem,
  UserProfile,
} from '../types/pos';

export type InventoryReportId =
  | 'stock_on_hand'
  | 'low_stock'
  | 'valuation'
  | 'movement_ledger'
  | 'consumables_issuance'
  | 'stock_conversions'
  | 'packaging_usage'
  | 'bom_costing'
  | 'production_output'
  | 'bundle_analytics'
  | 'transfers'
  | 'batch_expiry'
  | 'velocity_vs_slow'
  | 'stocktake_variance'
  | 'location_stock'
  | 'branch_consolidated'
  | 'inter_location_transfers'
  | 'location_movement_ledger'
  | 'location_performance';

interface ReportMeta {
  id: InventoryReportId;
  label: string;
  shortLabel: string;
  description: string;
  icon: typeof Package;
}

const INVENTORY_REPORT_LIST: ReportMeta[] = [
  {
    id: 'stock_on_hand',
    label: '1. Stock On Hand',
    shortLabel: 'Stock On Hand',
    description: 'Live base-unit balances and packaging unit equivalents across branches.',
    icon: Package,
  },
  {
    id: 'low_stock',
    label: '2. Low Stock & Out-of-Stock',
    shortLabel: 'Low / Out Stock',
    description: 'Tracked inventory items at or below branch reorder thresholds.',
    icon: AlertTriangle,
  },
  {
    id: 'valuation',
    label: '3. Inventory Valuation',
    shortLabel: 'Valuation',
    description: 'Weighted cost value, retail value, and unrealized margin by item & classification.',
    icon: Layers,
  },
  {
    id: 'movement_ledger',
    label: '4. Stock Movement Ledger',
    shortLabel: 'Movement Ledger',
    description: 'Audited ledger of entered qty/units, base deltas, references, and actors.',
    icon: RefreshCw,
  },
  {
    id: 'consumables_issuance',
    label: '5. Consumables & Issuance',
    shortLabel: 'Consumables',
    description: 'Internal stock issuance, consumption, opening stock, damage & expiry logs.',
    icon: PackageOpen,
  },
  {
    id: 'stock_conversions',
    label: '6. Conversions & Repacking',
    shortLabel: 'Conversions',
    description: 'Carton breaking, bulk repacking, packaging used, wastage, and conversion cost.',
    icon: Scissors,
  },
  {
    id: 'packaging_usage',
    label: '7. Packaging Usage & Breakage',
    shortLabel: 'Packaging',
    description: 'Consumption, conversion, and damage telemetry for packaging materials.',
    icon: Boxes,
  },
  {
    id: 'bom_costing',
    label: '8. BOM Costing & Availability',
    shortLabel: 'BOM Costing',
    description: 'Recipe unit cost, material + overhead breakdown, and max buildable units.',
    icon: FlaskConical,
  },
  {
    id: 'production_output',
    label: '9. Production Output & Wastage',
    shortLabel: 'Production',
    description: 'Planned vs actual output, wastage, unit cost, and batch numbers by run.',
    icon: CheckCircle2,
  },
  {
    id: 'bundle_analytics',
    label: '10. Bundle Cost, Margin & Sales',
    shortLabel: 'Bundles',
    description: 'Component cost vs bundle price, standalone savings, and POS bundle sales.',
    icon: Layers,
  },
  {
    id: 'transfers',
    label: '11. Transfers & In-Transit',
    shortLabel: 'Transfers',
    description: 'Inter-branch dispatch, in-transit tracking, carrier logs, and receipts.',
    icon: ArrowRightLeft,
  },
  {
    id: 'batch_expiry',
    label: '12. Batch & Expiry Tracking',
    shortLabel: 'Batch & Expiry',
    description: 'FEFO batch monitoring across expired, <=30 day warning, and healthy stock.',
    icon: Clock,
  },
  {
    id: 'velocity_vs_slow',
    label: '13. Top Moving vs Slow Stock',
    shortLabel: 'Velocity / Slow',
    description: 'POS sales velocity leaders compared against zero-sale capital-tied stock.',
    icon: TrendingUp,
  },
  {
    id: 'stocktake_variance',
    label: '14. Stocktake Variance',
    shortLabel: 'Stocktake',
    description: 'Physical cycle count expected vs counted quantities and value variance.',
    icon: ClipboardCheck,
  },
  {
    id: 'location_stock',
    label: '15. Location Stock Levels',
    shortLabel: 'Location Stock',
    description: 'On-hand, available, in-transit, damaged & reorder levels by warehouse or location.',
    icon: MapPin,
  },
  {
    id: 'branch_consolidated',
    label: '16. Consolidated Branch Stock',
    shortLabel: 'Branch Consolidated',
    description: 'Summed branch totals across warehouses, retail floors, and storage rooms.',
    icon: Building2,
  },
  {
    id: 'inter_location_transfers',
    label: '17. Inter-Location Transfers',
    shortLabel: 'Location Transfers',
    description: 'Intra-branch and inter-branch transfer quantities, receipts, and discrepancies.',
    icon: ArrowRightLeft,
  },
  {
    id: 'location_movement_ledger',
    label: '18. Location Movement Audit',
    shortLabel: 'Location Ledger',
    description: 'Granular stock movement ledger scoped to warehouse and inventory locations.',
    icon: RefreshCw,
  },
  {
    id: 'location_performance',
    label: '19. Warehouse & Location Summary',
    shortLabel: 'Location Summary',
    description: 'Valuation, SKU coverage, low-stock exposure, and throughput per location.',
    icon: Warehouse,
  },
];

interface ProductVelocityRow {
  productId: string;
  name: string;
  sku: string;
  categoryName: string;
  unitsSold: number;
  estRevenueMinor: number;
  estCogsMinor: number;
  estProfitMinor: number;
}

interface SlowMovingRow {
  inventoryId: string;
  productId: string;
  name: string;
  sku: string;
  categoryName: string;
  branchLabel: string;
  quantityAvailable: number;
  tiedCapitalMinor: number;
  retailPotentialMinor: number;
}

export interface InventoryReportsSuiteProps {
  currency: string;
  currencyCode: string;
  canExport: boolean;
  range: { start: Date; end: Date };
  branchFilter: string;
  locationFilter?: string;
  onLocationFilterChange?: (locationId: string) => void;
  categoryFilter: string;
  staffFilter: string;
  searchQuery: string;
  authorizedBranches: Branch[];
  products: Product[];
  categories: Category[];
  branchInventory: BranchInventory[];
  inventoryLocations?: InventoryLocation[];
  locationInventory?: LocationInventory[];
  transferItemsByTransferId?: Record<string, TransferItem[]>;
  stockMovements: StockMovement[];
  stockConsumptions: StockConsumption[];
  stockConversions: StockConversion[];
  stockBatches: StockBatch[];
  stockTransfers: StockTransfer[];
  manufacturingBoms: ManufacturingBom[];
  productionRuns: ProductionRun[];
  stocktakes: StocktakeSession[];
  users: UserProfile[];
  productSalesVelocity: ProductVelocityRow[];
  slowMovingInventory: SlowMovingRow[];
  onPrintReport?: (doc: PrintDocumentPayload) => void;
}

export function InventoryReportsSuite(props: InventoryReportsSuiteProps) {
  const {
    currency,
    currencyCode,
    canExport,
    range,
    branchFilter,
    locationFilter: controlledLocationFilter,
    onLocationFilterChange,
    categoryFilter,
    staffFilter,
    searchQuery,
    authorizedBranches,
    products,
    categories,
    branchInventory,
    inventoryLocations = [],
    locationInventory = [],
    transferItemsByTransferId: providedTransferItemsByTransferId,
    stockMovements,
    stockConsumptions,
    stockConversions,
    stockBatches,
    stockTransfers,
    manufacturingBoms,
    productionRuns,
    stocktakes,
    users,
    productSalesVelocity,
    slowMovingInventory,
    onPrintReport,
  } = props;

  const { notify } = useToast();
  const [activeReport, setActiveReport] = useState<InventoryReportId>('stock_on_hand');
  const [classificationFilter, setClassificationFilter] = useState<'all' | ItemClassification>('all');
  const [internalLocationFilter, setInternalLocationFilter] = useState<string>('all');
  const [loadedTransferItems, setLoadedTransferItems] = useState<Record<string, TransferItem[]>>({});
  const [exportingXlsx, setExportingXlsx] = useState(false);

  const locationFilter = controlledLocationFilter ?? internalLocationFilter;
  const setLocationFilter = (nextLocId: string) => {
    if (onLocationFilterChange) {
      onLocationFilterChange(nextLocId);
    } else {
      setInternalLocationFilter(nextLocId);
    }
  };

  const accessibleLocations = useMemo(
    () =>
      inventoryLocations.filter(
        (l) => branchFilter === 'all' || l.branchId === branchFilter
      ),
    [inventoryLocations, branchFilter]
  );

  useEffect(() => {
    if (
      locationFilter !== 'all' &&
      !accessibleLocations.some((l) => l.locationId === locationFilter)
    ) {
      setLocationFilter('all');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchFilter, accessibleLocations]);

  useEffect(() => {
    if (activeReport !== 'inter_location_transfers' || providedTransferItemsByTransferId) return;
    const candidates = stockTransfers
      .filter((t) => !loadedTransferItems[t.transferId] && t.organizationId)
      .slice(0, 40);
    if (candidates.length === 0) return;

    let cancelled = false;
    void Promise.all(
      candidates.map(async (tr) => {
        try {
          const items = await fetchTransferItems(tr.transferId, tr.organizationId);
          return [tr.transferId, items] as const;
        } catch {
          return [tr.transferId, [] as TransferItem[]] as const;
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      setLoadedTransferItems((prev) => {
        const next = { ...prev };
        for (const [id, items] of entries) {
          next[id] = items;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [activeReport, stockTransfers, providedTransferItemsByTransferId, loadedTransferItems]);

  const effectiveTransferItemsById =
    providedTransferItemsByTransferId || loadedTransferItems;

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of authorizedBranches) {
      map.set(b.branchId, b.branchName);
    }
    return map;
  }, [authorizedBranches]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) map.set(c.categoryId, c.name);
    return map;
  }, [categories]);

  const userMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) map.set(u.uid, u.fullName);
    return map;
  }, [users]);

  const productMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.productId, p);
    return map;
  }, [products]);

  const effectiveBomBranchId =
    branchFilter !== 'all' ? branchFilter : authorizedBranches[0]?.branchId || '';

  const matchesProductFilters = (prod?: Product | null): boolean => {
    if (!prod) return classificationFilter === 'all' && categoryFilter === 'all';
    const norm = normalizeProduct(prod);
    if (classificationFilter !== 'all' && norm.itemType !== classificationFilter) return false;
    if (categoryFilter !== 'all' && prod.categoryId !== categoryFilter) return false;
    return true;
  };

  const reportDataset = useMemo<{
    title: string;
    filename: string;
    headers: string[];
    numericCols: Set<number>;
    rows: Array<Array<string | number>>;
    summary: Array<{ label: string; value: string; tone?: 'default' | 'good' | 'warn' | 'bad' }>;
  }>(() => {
    const inRange = (ts: unknown) => {
      const d = timestampToDate(ts);
      return d >= range.start && d <= range.end;
    };

    if (activeReport === 'stock_on_hand') {
      const filtered = branchInventory.filter((inv) => {
        if (branchFilter !== 'all' && inv.branchId !== branchFilter) return false;
        const prod = productMap.get(inv.productId);
        if (!prod || !matchesProductFilters(prod)) return false;
        const norm = normalizeProduct(prod);
        if (!norm.trackInventory) return false;
        if (normalizedQuery) {
          const hay = `${prod.name} ${prod.sku} ${norm.itemType} ${branchMap.get(inv.branchId) || ''}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let totalQty = 0;
      let lowCount = 0;
      const rows = filtered.map((inv) => {
        const prod = productMap.get(inv.productId)!;
        const norm = normalizeProduct(prod);
        totalQty = roundStockQty(totalQty + Math.max(0, inv.quantityAvailable), 4);
        if (inv.quantityAvailable <= inv.reorderLevel) lowCount += 1;

        const packEquiv = norm.units
          .filter((u) => u.conversionFactor > 1 && u.isActive)
          .map((u) => {
            const eq = roundStockQty(inv.quantityAvailable / u.conversionFactor, 2);
            return `${eq} ${u.unitCode}`;
          })
          .join(' · ');

        const status =
          inv.quantityAvailable <= 0
            ? 'Out of Stock'
            : inv.quantityAvailable <= inv.reorderLevel
              ? 'Low Stock'
              : 'Healthy';

        return [
          branchMap.get(inv.branchId) || inv.branchId,
          prod.name,
          prod.sku,
          ITEM_CLASSIFICATION_LABELS[norm.itemType],
          norm.baseUnit,
          roundStockQty(inv.quantityAvailable, 4),
          packEquiv || '—',
          roundStockQty(inv.reorderLevel, 4),
          status,
        ];
      });

      return {
        title: 'Stock On Hand & Multi-Unit Equivalents',
        filename: `report_stock_on_hand_${getDateKey()}`,
        headers: [
          'Branch',
          'Product',
          'SKU',
          'Classification',
          'Base Unit',
          'Qty On Hand',
          'Unit Equivalents',
          'Reorder Level',
          'Status',
        ],
        numericCols: new Set([5, 7]),
        rows,
        summary: [
          { label: 'Tracked Records', value: String(filtered.length) },
          { label: 'Total Base Qty', value: totalQty.toLocaleString() },
          { label: 'At / Below Reorder', value: String(lowCount), tone: lowCount > 0 ? 'warn' : 'good' },
        ],
      };
    }

    if (activeReport === 'low_stock') {
      const filtered = branchInventory.filter((inv) => {
        if (branchFilter !== 'all' && inv.branchId !== branchFilter) return false;
        const prod = productMap.get(inv.productId);
        if (!prod || !matchesProductFilters(prod)) return false;
        const norm = normalizeProduct(prod);
        if (!norm.trackInventory) return false;
        if (inv.quantityAvailable > inv.reorderLevel) return false;
        if (normalizedQuery) {
          const hay = `${prod.name} ${prod.sku} ${branchMap.get(inv.branchId) || ''}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let outCount = 0;
      let totalReplenishMinor = 0;
      const rows = filtered.map((inv) => {
        const prod = productMap.get(inv.productId)!;
        const norm = normalizeProduct(prod);
        const shortage = roundStockQty(Math.max(0, inv.reorderLevel - inv.quantityAvailable), 4);
        const replenishCost = Math.round(shortage * inv.costPriceMinor);
        if (inv.quantityAvailable <= 0) outCount += 1;
        totalReplenishMinor += replenishCost;
        return [
          branchMap.get(inv.branchId) || inv.branchId,
          prod.name,
          prod.sku,
          ITEM_CLASSIFICATION_LABELS[norm.itemType],
          norm.baseUnit,
          roundStockQty(inv.quantityAvailable, 4),
          roundStockQty(inv.reorderLevel, 4),
          shortage,
          formatMoney(replenishCost, currency),
          inv.quantityAvailable <= 0 ? 'Out of Stock' : 'Low Stock',
        ];
      });

      return {
        title: 'Low Stock & Out-of-Stock Replenishment',
        filename: `report_low_stock_${getDateKey()}`,
        headers: [
          'Branch',
          'Product',
          'SKU',
          'Classification',
          'Unit',
          'On Hand',
          'Reorder Level',
          'Shortage Qty',
          `Replenish Cost (${currencyCode})`,
          'Severity',
        ],
        numericCols: new Set([5, 6, 7, 8]),
        rows,
        summary: [
          { label: 'Low Stock Items', value: String(filtered.length), tone: filtered.length > 0 ? 'warn' : 'good' },
          { label: 'Out of Stock', value: String(outCount), tone: outCount > 0 ? 'bad' : 'good' },
          { label: 'Est. Replenishment Cost', value: formatMoney(totalReplenishMinor, currency) },
        ],
      };
    }

    if (activeReport === 'valuation') {
      const filtered = branchInventory.filter((inv) => {
        if (branchFilter !== 'all' && inv.branchId !== branchFilter) return false;
        const prod = productMap.get(inv.productId);
        if (!prod || !matchesProductFilters(prod)) return false;
        if (!normalizeProduct(prod).trackInventory) return false;
        if (normalizedQuery) {
          const hay = `${prod.name} ${prod.sku} ${branchMap.get(inv.branchId) || ''}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let costTotal = 0;
      let retailTotal = 0;
      const rows = filtered.map((inv) => {
        const prod = productMap.get(inv.productId)!;
        const norm = normalizeProduct(prod);
        const qty = Math.max(0, inv.quantityAvailable);
        const costVal = Math.round(qty * inv.costPriceMinor);
        const retailVal = norm.canSell ? Math.round(qty * inv.sellingPriceMinor) : 0;
        const margin = retailVal - costVal;
        costTotal += costVal;
        retailTotal += retailVal;
        return [
          branchMap.get(inv.branchId) || inv.branchId,
          prod.name,
          prod.sku,
          ITEM_CLASSIFICATION_LABELS[norm.itemType],
          prod.categoryId ? categoryMap.get(prod.categoryId) || 'Uncategorized' : 'Uncategorized',
          `${roundStockQty(qty, 4)} ${norm.baseUnit}`,
          formatMoney(inv.costPriceMinor, currency),
          formatMoney(costVal, currency),
          norm.canSell ? formatMoney(retailVal, currency) : 'Non-Sellable',
          norm.canSell ? formatMoney(margin, currency) : '—',
        ];
      });

      return {
        title: 'Inventory Valuation & Unrealized Margin',
        filename: `report_inventory_valuation_${getDateKey()}`,
        headers: [
          'Branch',
          'Product',
          'SKU',
          'Classification',
          'Category',
          'Base Qty',
          `Avg Cost (${currencyCode})`,
          `Cost Value (${currencyCode})`,
          `Retail Value (${currencyCode})`,
          `Unrealized Margin (${currencyCode})`,
        ],
        numericCols: new Set([6, 7, 8, 9]),
        rows,
        summary: [
          { label: 'Total Cost Value', value: formatMoney(costTotal, currency) },
          { label: 'Total Retail Value', value: formatMoney(retailTotal, currency), tone: 'good' },
          { label: 'Unrealized Gross Margin', value: formatMoney(retailTotal - costTotal, currency) },
        ],
      };
    }

    if (activeReport === 'movement_ledger') {
      const filtered = stockMovements.filter((m) => {
        if (branchFilter !== 'all' && m.branchId !== branchFilter) return false;
        if (staffFilter !== 'all' && m.performedBy !== staffFilter) return false;
        if (!inRange(m.createdAt)) return false;
        const prod = productMap.get(m.productId);
        if (!matchesProductFilters(prod)) return false;
        if (normalizedQuery) {
          const hay = `${prod?.name || ''} ${prod?.sku || ''} ${m.movementType} ${m.referenceNumber || ''} ${m.reason || ''}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let additions = 0;
      let reductions = 0;
      const rows = filtered.slice(0, 200).map((m) => {
        const prod = productMap.get(m.productId);
        if (m.quantity > 0) additions = roundStockQty(additions + m.quantity, 4);
        else reductions = roundStockQty(reductions + Math.abs(m.quantity), 4);
        const enteredDisplay =
          m.enteredQuantity !== undefined && m.enteredUnit
            ? `${m.enteredQuantity} ${m.enteredUnit}`
            : `${m.quantity} ${m.baseUnit || prod?.baseUnit || 'PCS'}`;
        return [
          formatDateTime(m.createdAt),
          branchMap.get(m.branchId) || m.branchId,
          prod ? `${prod.name} (${prod.sku})` : m.productId,
          m.movementType.replace(/_/g, ' '),
          enteredDisplay,
          `${m.quantity > 0 ? '+' : ''}${roundStockQty(m.quantity, 4)} ${m.baseUnit || prod?.baseUnit || ''}`,
          `${roundStockQty(m.previousQuantity, 4)} → ${roundStockQty(m.newQuantity, 4)}`,
          m.referenceNumber || m.referenceId || '—',
          m.reason || '—',
          userMap.get(m.performedBy) || m.performedBy,
        ];
      });

      return {
        title: 'Stock Movement Audit Ledger',
        filename: `report_stock_ledger_${getDateKey()}`,
        headers: [
          'Timestamp',
          'Branch',
          'Item',
          'Movement Type',
          'Entered Qty',
          'Base Delta',
          'Balance Change',
          'Ref #',
          'Reason',
          'Performed By',
        ],
        numericCols: new Set([5]),
        rows,
        summary: [
          { label: 'Ledger Events', value: String(filtered.length) },
          { label: 'Total Base In (+)', value: `+${additions}`, tone: 'good' },
          { label: 'Total Base Out (-)', value: `-${reductions}`, tone: 'warn' },
        ],
      };
    }

    if (activeReport === 'consumables_issuance') {
      const filtered = stockConsumptions.filter((c) => {
        if (branchFilter !== 'all' && c.branchId !== branchFilter) return false;
        if (staffFilter !== 'all' && c.issuedBy !== staffFilter && c.approvedBy !== staffFilter) return false;
        if (!inRange(c.createdAt)) return false;
        const prod = productMap.get(c.productId);
        if (!matchesProductFilters(prod)) return false;
        if (normalizedQuery) {
          const hay = `${c.referenceNumber} ${c.productName} ${c.sku || ''} ${c.department || ''} ${c.destination || ''} ${c.reason}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let totalBaseQty = 0;
      let pendingCount = 0;
      const rows = filtered.map((c) => {
        totalBaseQty = roundStockQty(totalBaseQty + c.baseQuantity, 4);
        if (c.status === 'pending_approval') pendingCount += 1;
        return [
          c.referenceNumber,
          formatDateTime(c.createdAt),
          branchMap.get(c.branchId) || c.branchId,
          c.operationType.replace(/_/g, ' '),
          c.productName,
          `${c.enteredQuantity} ${c.unitCode}`,
          roundStockQty(c.baseQuantity, 4),
          c.department || c.destination || '—',
          c.reason,
          c.status.replace(/_/g, ' '),
          userMap.get(c.issuedBy) || c.issuedBy,
        ];
      });

      return {
        title: 'Non-Sellable Inventory & Internal Issuance',
        filename: `report_consumables_issuance_${getDateKey()}`,
        headers: [
          'Ref #',
          'Date',
          'Branch',
          'Operation',
          'Item',
          'Entered Qty',
          'Base Qty',
          'Department / Dest.',
          'Reason',
          'Status',
          'Issued By',
        ],
        numericCols: new Set([6]),
        rows,
        summary: [
          { label: 'Issuance Records', value: String(filtered.length) },
          { label: 'Total Base Qty', value: totalBaseQty.toLocaleString() },
          { label: 'Pending Approval', value: String(pendingCount), tone: pendingCount > 0 ? 'warn' : 'good' },
        ],
      };
    }

    if (activeReport === 'stock_conversions') {
      const filtered = stockConversions.filter((cv) => {
        if (branchFilter !== 'all' && cv.branchId !== branchFilter) return false;
        if (staffFilter !== 'all' && cv.performedBy !== staffFilter) return false;
        if (!inRange(cv.createdAt)) return false;
        if (normalizedQuery) {
          const srcNames = cv.sourceItems.map((i) => `${i.productName} ${i.sku || ''}`).join(' ');
          const tgtNames = cv.targetItems.map((i) => `${i.productName} ${i.sku || ''}`).join(' ');
          const hay = `${cv.referenceNumber} ${cv.conversionType} ${srcNames} ${tgtNames} ${cv.notes || ''}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let totalCostMinor = 0;
      let totalWastage = 0;
      const rows = filtered.map((cv) => {
        totalCostMinor += cv.conversionCostMinor || 0;
        totalWastage = roundStockQty(totalWastage + (cv.wastageQuantity || 0), 4);
        const srcText = cv.sourceItems
          .map((i) => `${i.enteredQuantity} ${i.unitCode} ${i.productName}`)
          .join('; ');
        const tgtText = cv.targetItems
          .map((i) => `${i.enteredQuantity} ${i.unitCode} ${i.productName}`)
          .join('; ');
        const pkgText = (cv.packagingItems || [])
          .map((i) => `${i.enteredQuantity} ${i.unitCode} ${i.productName}`)
          .join('; ');
        return [
          cv.referenceNumber,
          formatDateTime(cv.createdAt),
          branchMap.get(cv.branchId) || cv.branchId,
          cv.conversionType.replace(/_/g, ' '),
          srcText,
          tgtText,
          pkgText || 'None',
          roundStockQty(cv.wastageQuantity || 0, 4),
          formatMoney(cv.conversionCostMinor || 0, currency),
          cv.status,
          userMap.get(cv.performedBy) || cv.performedBy,
        ];
      });

      return {
        title: 'Stock Conversions, Carton Breaks & Repacking',
        filename: `report_stock_conversions_${getDateKey()}`,
        headers: [
          'Ref #',
          'Date',
          'Branch',
          'Type',
          'Source Inputs',
          'Target Outputs',
          'Packaging Used',
          'Wastage',
          `Conversion Cost (${currencyCode})`,
          'Status',
          'Performed By',
        ],
        numericCols: new Set([7, 8]),
        rows,
        summary: [
          { label: 'Conversions', value: String(filtered.length) },
          { label: 'Total Wastage Qty', value: totalWastage.toLocaleString(), tone: totalWastage > 0 ? 'warn' : 'good' },
          { label: 'Conversion Cost', value: formatMoney(totalCostMinor, currency) },
        ],
      };
    }

    if (activeReport === 'packaging_usage') {
      const packagingProducts = products.filter((p) => normalizeProduct(p).itemType === 'packaging');
      const pkgMap = new Map(packagingProducts.map((p) => [p.productId, p]));

      const stats = new Map<
        string,
        {
          productId: string;
          name: string;
          sku: string;
          baseUnit: string;
          issuedOrConsumed: number;
          repackUsed: number;
          damagedOrExpired: number;
          onHand: number;
          unitCostMinor: number;
        }
      >();

      for (const p of packagingProducts) {
        const norm = normalizeProduct(p);
        const onHand = branchInventory
          .filter((i) => i.productId === p.productId && (branchFilter === 'all' || i.branchId === branchFilter))
          .reduce((sum, i) => sum + i.quantityAvailable, 0);
        stats.set(p.productId, {
          productId: p.productId,
          name: p.name,
          sku: p.sku,
          baseUnit: norm.baseUnit,
          issuedOrConsumed: 0,
          repackUsed: 0,
          damagedOrExpired: 0,
          onHand: roundStockQty(onHand, 4),
          unitCostMinor: p.costPriceMinor,
        });
      }

      for (const m of stockMovements) {
        if (!pkgMap.has(m.productId)) continue;
        if (branchFilter !== 'all' && m.branchId !== branchFilter) continue;
        if (!inRange(m.createdAt)) continue;
        const row = stats.get(m.productId);
        if (!row) continue;
        const absQty = Math.abs(m.quantity);
        if (m.movementType === 'damaged' || m.movementType === 'expired' || m.movementType === 'wastage') {
          row.damagedOrExpired = roundStockQty(row.damagedOrExpired + absQty, 4);
        } else if (m.movementType === 'conversion_out') {
          row.repackUsed = roundStockQty(row.repackUsed + absQty, 4);
        } else if (
          m.movementType === 'internal_issuance' ||
          m.movementType === 'internal_consumption' ||
          m.movementType === 'bom_consumption' ||
          m.movementType === 'production_consumption'
        ) {
          row.issuedOrConsumed = roundStockQty(row.issuedOrConsumed + absQty, 4);
        }
      }

      const list = Array.from(stats.values()).filter((r) => {
        if (!normalizedQuery) return true;
        return `${r.name} ${r.sku}`.toLowerCase().includes(normalizedQuery);
      });

      let totalUsed = 0;
      let totalDamaged = 0;
      let totalCostMinor = 0;
      const rows = list.map((r) => {
        const totalOut = roundStockQty(r.issuedOrConsumed + r.repackUsed + r.damagedOrExpired, 4);
        const usageCost = Math.round(totalOut * r.unitCostMinor);
        totalUsed = roundStockQty(totalUsed + totalOut, 4);
        totalDamaged = roundStockQty(totalDamaged + r.damagedOrExpired, 4);
        totalCostMinor += usageCost;
        return [
          r.name,
          r.sku,
          r.baseUnit,
          r.issuedOrConsumed,
          r.repackUsed,
          r.damagedOrExpired,
          totalOut,
          formatMoney(usageCost, currency),
          r.onHand,
        ];
      });

      return {
        title: 'Packaging Material Usage & Breakage',
        filename: `report_packaging_usage_${getDateKey()}`,
        headers: [
          'Packaging Item',
          'SKU',
          'Unit',
          'Issued / BOM',
          'Repack Used',
          'Damaged / Wastage',
          'Total Used',
          `Usage Cost (${currencyCode})`,
          'Remaining On Hand',
        ],
        numericCols: new Set([3, 4, 5, 6, 7, 8]),
        rows,
        summary: [
          { label: 'Packaging SKUs', value: String(list.length) },
          { label: 'Total Units Used', value: totalUsed.toLocaleString() },
          { label: 'Breakage / Damaged', value: totalDamaged.toLocaleString(), tone: totalDamaged > 0 ? 'warn' : 'good' },
        ],
      };
    }

    if (activeReport === 'bom_costing') {
      const filtered = manufacturingBoms.filter((bom) => {
        const prod = productMap.get(bom.outputProductId);
        if (!matchesProductFilters(prod)) return false;
        if (normalizedQuery) {
          const comps = bom.components.map((c) => c.productName).join(' ');
          const hay = `${bom.outputProductName} ${bom.outputSku || ''} ${comps}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let blockedCount = 0;
      const rows = filtered.map((bom) => {
        const calc = computeBomCostAndAvailability({
          bom,
          products,
          branchInventory,
          branchId: effectiveBomBranchId,
        });
        if (calc.maxUnitsAvailable <= 0) blockedCount += 1;
        return [
          bom.outputProductName,
          bom.outputSku || '—',
          (bom.workflowType || 'production_bom') === 'sale_deduction'
            ? 'Auto-Deduct on Sale'
            : 'Production BOM',
          `v${bom.version || 1}${bom.isDefault ? ' (Default)' : ''}`,
          `${bom.batchYieldQuantity} ${bom.outputUnitCode || 'PCS'}`,
          bom.components.length,
          formatMoney(calc.materialCostPerBatchMinor, currency),
          formatMoney(bom.overheadCostMinor, currency),
          formatMoney(calc.estimatedUnitCostMinor, currency),
          calc.maxUnitsAvailable,
          calc.missingIngredients.length > 0 ? calc.missingIngredients.join('; ') : 'Ready',
        ];
      });

      return {
        title: `BOM / Recipe Costing & Branch Availability (${branchMap.get(effectiveBomBranchId) || 'Branch'})`,
        filename: `report_bom_costing_${getDateKey()}`,
        headers: [
          'Finished Item',
          'SKU',
          'Workflow',
          'Version',
          'Batch Yield',
          'Components',
          `Material Cost (${currencyCode})`,
          `Overhead (${currencyCode})`,
          `Unit Cost (${currencyCode})`,
          'Max Buildable',
          'Readiness / Shortfalls',
        ],
        numericCols: new Set([5, 6, 7, 8, 9]),
        rows,
        summary: [
          { label: 'Active Recipes', value: String(filtered.length) },
          { label: 'Buildable Recipes', value: String(filtered.length - blockedCount), tone: 'good' },
          { label: 'Blocked by Shortfall', value: String(blockedCount), tone: blockedCount > 0 ? 'warn' : 'good' },
        ],
      };
    }

    if (activeReport === 'production_output') {
      const filtered = productionRuns.filter((run) => {
        if (branchFilter !== 'all' && run.branchId !== branchFilter) return false;
        if (staffFilter !== 'all' && run.performedBy !== staffFilter) return false;
        if (!inRange(run.createdAt)) return false;
        const prod = productMap.get(run.outputProductId);
        if (!matchesProductFilters(prod)) return false;
        if (normalizedQuery) {
          const hay = `${run.runNumber} ${run.outputProductName} ${run.batchNumber || ''} ${run.status}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let totalProduced = 0;
      let totalWastage = 0;
      let totalCost = 0;
      const rows = filtered.map((run) => {
        totalProduced = roundStockQty(totalProduced + (run.quantityProduced || 0), 4);
        totalWastage = roundStockQty(totalWastage + (run.wastageQuantity || 0), 4);
        totalCost += run.totalCostMinor || 0;
        const unitCost =
          run.quantityProduced > 0 ? Math.round((run.totalCostMinor || 0) / run.quantityProduced) : 0;
        return [
          run.runNumber,
          formatDateTime(run.createdAt),
          branchMap.get(run.branchId) || run.branchId,
          run.outputProductName,
          run.status.replace(/_/g, ' '),
          `${run.plannedQuantity ?? run.quantityProduced} ${run.unitCode || 'PCS'}`,
          `${run.quantityProduced} ${run.unitCode || 'PCS'}`,
          run.wastageQuantity ?? 0,
          formatMoney(run.totalCostMinor || 0, currency),
          formatMoney(unitCost, currency),
          run.batchNumber || '—',
        ];
      });

      return {
        title: 'Production Output, Yield & Wastage Report',
        filename: `report_production_output_${getDateKey()}`,
        headers: [
          'Run #',
          'Date',
          'Branch',
          'Output Product',
          'Status',
          'Planned Qty',
          'Actual Produced',
          'Wastage',
          `Total Cost (${currencyCode})`,
          `Unit Cost (${currencyCode})`,
          'Batch #',
        ],
        numericCols: new Set([7, 8, 9]),
        rows,
        summary: [
          { label: 'Production Orders', value: String(filtered.length) },
          { label: 'Units Produced', value: totalProduced.toLocaleString(), tone: 'good' },
          { label: 'Total Wastage', value: totalWastage.toLocaleString(), tone: totalWastage > 0 ? 'warn' : 'good' },
          { label: 'Total Production Cost', value: formatMoney(totalCost, currency) },
        ],
      };
    }

    if (activeReport === 'bundle_analytics') {
      const bundleProducts = products.filter((p) => {
        if (!p.isBundle) return false;
        if (!matchesProductFilters(p)) return false;
        if (normalizedQuery) {
          const hay = `${p.name} ${p.sku}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      const velocityById = new Map(productSalesVelocity.map((v) => [v.productId, v]));
      let totalBundleRev = 0;
      const rows = bundleProducts.map((bundle) => {
        const calc = computeBundleCostMarginAndAvailability({
          bundleProduct: bundle,
          products,
          branchInventory,
          branchId: effectiveBomBranchId,
        });
        const vel = velocityById.get(bundle.productId);
        totalBundleRev += vel?.estRevenueMinor || 0;
        const savings = Math.max(0, calc.totalStandaloneSellingMinor - calc.bundleSellingPriceMinor);
        return [
          bundle.name,
          bundle.sku,
          bundle.bundleDeductionMode === 'assembled_stock'
            ? 'Pre-Assembled Stock'
            : 'Components On Sale',
          (bundle.bundleItems || []).length,
          formatMoney(calc.totalComponentCostMinor, currency),
          formatMoney(calc.totalStandaloneSellingMinor, currency),
          formatMoney(calc.bundleSellingPriceMinor, currency),
          formatMoney(savings, currency),
          `${formatMoney(calc.marginMinor, currency)} (${calc.marginPct}%)`,
          calc.maxBundlesAvailable,
          vel?.unitsSold || 0,
        ];
      });

      return {
        title: 'Product Bundles Cost, Margin & Sales',
        filename: `report_bundle_analytics_${getDateKey()}`,
        headers: [
          'Bundle',
          'SKU',
          'Deduction Mode',
          'Items',
          `Component Cost (${currencyCode})`,
          `Standalone Value (${currencyCode})`,
          `Bundle Price (${currencyCode})`,
          `Customer Savings (${currencyCode})`,
          'Margin',
          'Max Available',
          'Period Units Sold',
        ],
        numericCols: new Set([3, 4, 5, 6, 7, 9, 10]),
        rows,
        summary: [
          { label: 'Active Bundles', value: String(bundleProducts.length) },
          { label: 'Bundle Sales Est.', value: formatMoney(totalBundleRev, currency), tone: 'good' },
        ],
      };
    }

    if (activeReport === 'transfers') {
      const filtered = stockTransfers.filter((tr) => {
        if (
          branchFilter !== 'all' &&
          tr.sourceBranchId !== branchFilter &&
          tr.destinationBranchId !== branchFilter
        ) {
          return false;
        }
        if (!inRange(tr.createdAt)) return false;
        if (normalizedQuery) {
          const hay = `${tr.transferNumber} ${tr.dispatchCarrier || ''} ${tr.currentTransitLocation || ''} ${tr.notes || ''} ${tr.status}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let inTransitCount = 0;
      let receivedCount = 0;
      const rows = filtered.map((tr) => {
        if (['approved', 'dispatched', 'in_transit', 'partially_received'].includes(tr.status)) {
          inTransitCount += 1;
        }
        if (tr.status === 'received') receivedCount += 1;
        return [
          tr.transferNumber,
          formatDateTime(tr.createdAt),
          branchMap.get(tr.sourceBranchId) || tr.sourceBranchId,
          branchMap.get(tr.destinationBranchId) || tr.destinationBranchId,
          tr.dispatchCarrier || '—',
          tr.currentTransitLocation || '—',
          tr.estimatedArrival || '—',
          tr.status.replace(/_/g, ' '),
          tr.notes || '—',
        ];
      });

      return {
        title: 'Inter-Branch Stock Transfers & In-Transit Log',
        filename: `report_interbranch_transfers_${getDateKey()}`,
        headers: [
          'Transfer #',
          'Created',
          'Source Branch',
          'Destination Branch',
          'Carrier',
          'Transit Location',
          'ETA',
          'Status',
          'Notes',
        ],
        numericCols: new Set(),
        rows,
        summary: [
          { label: 'Total Transfers', value: String(filtered.length) },
          { label: 'In Transit / Active', value: String(inTransitCount), tone: inTransitCount > 0 ? 'warn' : 'good' },
          { label: 'Completed Receipts', value: String(receivedCount), tone: 'good' },
        ],
      };
    }

    if (activeReport === 'batch_expiry') {
      const filtered = stockBatches.filter((b) => {
        if (branchFilter !== 'all' && b.branchId !== branchFilter) return false;
        const prod = productMap.get(b.productId);
        if (!matchesProductFilters(prod)) return false;
        if (normalizedQuery) {
          const hay = `${b.productName} ${b.sku || ''} ${b.batchNumber} ${b.supplierName || ''}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let expiredCount = 0;
      let warningCount = 0;
      let atRiskMinor = 0;
      const rows = filtered.map((b) => {
        const cls = getBatchExpiryClassification(b.expiryDate);
        const val = Math.round(b.quantityRemaining * b.costPriceMinor);
        if (b.status === 'active' && cls.health === 'expired') {
          expiredCount += 1;
          atRiskMinor += val;
        } else if (b.status === 'active' && cls.health === 'expiring_soon') {
          warningCount += 1;
          atRiskMinor += val;
        }
        return [
          b.productName,
          b.sku || '—',
          b.batchNumber,
          branchMap.get(b.branchId) || b.branchId,
          b.expiryDate,
          b.status === 'active' ? cls.label : b.status.replace(/_/g, ' '),
          roundStockQty(b.quantityRemaining, 4),
          formatMoney(val, currency),
          b.supplierName || '—',
        ];
      });

      return {
        title: 'Batch & Expiry Tracking (FEFO)',
        filename: `report_batch_expiry_${getDateKey()}`,
        headers: [
          'Product',
          'SKU',
          'Batch #',
          'Branch',
          'Expiry Date',
          'Expiry Health',
          'Remaining Qty',
          `Cost Value (${currencyCode})`,
          'Supplier',
        ],
        numericCols: new Set([6, 7]),
        rows,
        summary: [
          { label: 'Expired Batches', value: String(expiredCount), tone: expiredCount > 0 ? 'bad' : 'good' },
          { label: 'Expiring <=30d', value: String(warningCount), tone: warningCount > 0 ? 'warn' : 'good' },
          { label: 'Cost Value at Risk', value: formatMoney(atRiskMinor, currency) },
        ],
      };
    }

    if (activeReport === 'velocity_vs_slow') {
      const fastRows = productSalesVelocity.map((v) => {
        const prod = productMap.get(v.productId);
        const norm = prod ? normalizeProduct(prod) : null;
        return [
          'Top Moving',
          v.name,
          v.sku,
          norm ? ITEM_CLASSIFICATION_LABELS[norm.itemType] : 'Product',
          v.categoryName,
          roundStockQty(v.unitsSold, 4),
          '—',
          formatMoney(v.estRevenueMinor, currency),
          formatMoney(v.estProfitMinor, currency),
        ];
      });
      const slowRows = slowMovingInventory.map((s) => {
        const prod = productMap.get(s.productId);
        const norm = prod ? normalizeProduct(prod) : null;
        return [
          'Zero-Sale / Slow',
          s.name,
          s.sku,
          norm ? ITEM_CLASSIFICATION_LABELS[norm.itemType] : 'Product',
          s.categoryName,
          0,
          `${roundStockQty(s.quantityAvailable, 4)} (${s.branchLabel})`,
          formatMoney(s.tiedCapitalMinor, currency) + ' tied',
          formatMoney(s.retailPotentialMinor, currency),
        ];
      });

      const combined = [...fastRows, ...slowRows];
      return {
        title: 'Top Moving vs Slow / Non-Moving Items',
        filename: `report_velocity_vs_slow_${getDateKey()}`,
        headers: [
          'Tier',
          'Product',
          'SKU',
          'Classification',
          'Category',
          'Units Sold',
          'Stock On Hand',
          `Revenue / Tied Cost (${currencyCode})`,
          `Est. Margin / Retail (${currencyCode})`,
        ],
        numericCols: new Set([5]),
        rows: combined,
        summary: [
          { label: 'Top-Moving SKUs', value: String(fastRows.length), tone: 'good' },
          { label: 'Slow / Zero-Sale SKUs', value: String(slowRows.length), tone: slowRows.length > 0 ? 'warn' : 'good' },
        ],
      };
    }

    if (activeReport === 'location_stock') {
      const baseRows = buildLocationStockReport({
        locations: inventoryLocations,
        branches: authorizedBranches,
        products,
        locationInventory,
        branchFilter,
        locationFilter,
      });
      const filtered = baseRows.filter((row) => {
        const prod = productMap.get(row.productId);
        if (prod && !matchesProductFilters(prod)) return false;
        if (normalizedQuery) {
          const hay = `${row.branchName} ${row.locationName} ${row.locationCode} ${row.productName} ${row.sku}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let totalOnHand = 0;
      let totalValueMinor = 0;
      let alertCount = 0;
      const rows = filtered.map((row) => {
        totalOnHand = roundStockQty(totalOnHand + Math.max(0, row.quantityOnHand), 4);
        totalValueMinor += row.stockValueMinor;
        if (row.stockStatus === 'low' || row.stockStatus === 'out') alertCount += 1;
        return [
          row.branchName,
          row.locationName,
          row.locationType,
          row.productName,
          row.sku,
          row.baseUnit,
          row.quantityOnHand,
          row.availableQuantity,
          row.inTransitQuantity,
          row.damagedQuantity,
          row.reorderLevel,
          formatMoney(row.stockValueMinor, currency),
          row.stockStatus === 'untracked'
            ? 'Untracked'
            : row.stockStatus === 'out'
              ? 'Out of Stock'
              : row.stockStatus === 'low'
                ? 'Low Stock'
                : 'Healthy',
        ];
      });

      return {
        title: 'Multi-Location Inventory Balances',
        filename: `report_location_stock_${getDateKey()}`,
        headers: [
          'Branch',
          'Location',
          'Location Type',
          'Product',
          'SKU',
          'Base Unit',
          'On Hand',
          'Available',
          'In Transit',
          'Damaged',
          'Reorder',
          `Cost Value (${currencyCode})`,
          'Status',
        ],
        numericCols: new Set([6, 7, 8, 9, 10, 11]),
        rows,
        summary: [
          { label: 'Location SKU Rows', value: String(filtered.length) },
          { label: 'Total On Hand', value: totalOnHand.toLocaleString() },
          { label: 'Total Value', value: formatMoney(totalValueMinor, currency), tone: 'good' },
          { label: 'Low / Out Alerts', value: String(alertCount), tone: alertCount > 0 ? 'warn' : 'good' },
        ],
      };
    }

    if (activeReport === 'branch_consolidated') {
      const baseRows = buildBranchConsolidatedReport({
        branches: authorizedBranches,
        locations: inventoryLocations,
        products,
        locationInventory,
        branchFilter,
      });
      const filtered = baseRows.filter((row) => {
        const prod = productMap.get(row.productId);
        if (prod && !matchesProductFilters(prod)) return false;
        if (normalizedQuery) {
          const hay = `${row.branchName} ${row.productName} ${row.sku} ${row.locationBreakdown}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let totalOnHand = 0;
      let totalInTransit = 0;
      let totalValueMinor = 0;
      const rows = filtered.map((row) => {
        totalOnHand = roundStockQty(totalOnHand + row.totalOnHand, 4);
        totalInTransit = roundStockQty(totalInTransit + row.totalInTransit, 4);
        totalValueMinor += row.totalValueMinor;
        return [
          row.branchName,
          row.productName,
          row.sku,
          row.locationCount,
          row.locationBreakdown || '—',
          row.totalOnHand,
          row.totalInTransit,
          row.totalDamaged,
          formatMoney(row.totalValueMinor, currency),
        ];
      });

      return {
        title: 'Consolidated Branch Inventory (Across Locations)',
        filename: `report_branch_consolidated_${getDateKey()}`,
        headers: [
          'Branch',
          'Product',
          'SKU',
          'Locations',
          'Location Breakdown',
          'Total On Hand',
          'Total In Transit',
          'Total Damaged',
          `Total Value (${currencyCode})`,
        ],
        numericCols: new Set([3, 5, 6, 7, 8]),
        rows,
        summary: [
          { label: 'Consolidated SKUs', value: String(filtered.length) },
          { label: 'Total On Hand', value: totalOnHand.toLocaleString() },
          { label: 'In Transit', value: totalInTransit.toLocaleString(), tone: totalInTransit > 0 ? 'warn' : 'good' },
          { label: 'Total Cost Value', value: formatMoney(totalValueMinor, currency), tone: 'good' },
        ],
      };
    }

    if (activeReport === 'inter_location_transfers') {
      const transfersInRange = stockTransfers.filter((tr) => inRange(tr.createdAt));
      const baseRows = buildInterLocationTransferReport({
        transfers: transfersInRange,
        transferItemsByTransferId: effectiveTransferItemsById,
        branches: authorizedBranches,
        locations: inventoryLocations,
        branchFilter,
        locationFilter,
      });
      const filtered = baseRows.filter((row) => {
        if (!normalizedQuery) return true;
        const hay = `${row.transferNumber} ${row.transferType} ${row.sourceBranchName} ${row.destinationBranchName} ${row.sourceLocationName} ${row.destinationLocationName} ${row.status}`.toLowerCase();
        return hay.includes(normalizedQuery);
      });

      let totalVariance = 0;
      let discrepancyCount = 0;
      const rows = filtered.map((row) => {
        totalVariance = roundStockQty(totalVariance + row.totalVarianceQty, 4);
        if (row.discrepancyStatus !== 'none' || row.totalVarianceQty > 0) discrepancyCount += 1;
        return [
          row.transferNumber,
          row.transferType === 'intra_branch' ? 'Intra-Branch' : 'Inter-Branch',
          `${row.sourceBranchName} · ${row.sourceLocationName}`,
          `${row.destinationBranchName} · ${row.destinationLocationName}`,
          row.status.replace(/_/g, ' '),
          row.discrepancyStatus.replace(/_/g, ' '),
          row.itemCount,
          row.totalRequestedBaseQty,
          row.totalReceivedBaseQty,
          row.totalVarianceQty,
          row.transferDate || '—',
        ];
      });

      return {
        title: 'Intra-Branch & Inter-Location Stock Transfers',
        filename: `report_location_transfers_${getDateKey()}`,
        headers: [
          'Transfer #',
          'Transfer Scope',
          'Source Location',
          'Destination Location',
          'Status',
          'Discrepancy',
          'Line Items',
          'Requested Base Qty',
          'Received Base Qty',
          'Variance Qty',
          'Transfer Date',
        ],
        numericCols: new Set([6, 7, 8, 9]),
        rows,
        summary: [
          { label: 'Transfers Matched', value: String(filtered.length) },
          { label: 'Discrepancies', value: String(discrepancyCount), tone: discrepancyCount > 0 ? 'warn' : 'good' },
          { label: 'Variance Base Qty', value: totalVariance.toLocaleString(), tone: totalVariance > 0 ? 'warn' : 'good' },
        ],
      };
    }

    if (activeReport === 'location_movement_ledger') {
      const movementsInRange = stockMovements.filter((m) => {
        if (staffFilter !== 'all' && m.performedBy !== staffFilter) return false;
        if (!inRange(m.createdAt)) return false;
        const prod = productMap.get(m.productId);
        return matchesProductFilters(prod);
      });
      const movById = new Map(movementsInRange.map((m) => [m.movementId, m]));
      const baseRows = buildLocationMovementLedgerReport({
        movements: movementsInRange,
        branches: authorizedBranches,
        locations: inventoryLocations,
        products,
        branchFilter,
        locationFilter,
      });
      const filtered = baseRows.filter((row) => {
        if (!normalizedQuery) return true;
        const hay = `${row.branchName} ${row.locationName} ${row.productName} ${row.sku} ${row.movementType} ${row.referenceNumber} ${row.reason}`.toLowerCase();
        return hay.includes(normalizedQuery);
      });

      let additions = 0;
      let reductions = 0;
      const rows = filtered.slice(0, 200).map((row) => {
        if (row.quantity > 0) additions = roundStockQty(additions + row.quantity, 4);
        else reductions = roundStockQty(reductions + Math.abs(row.quantity), 4);
        const orig = movById.get(row.movementId);
        return [
          orig ? formatDateTime(orig.createdAt) : row.createdAt || '—',
          row.branchName,
          row.locationName,
          `${row.productName} (${row.sku})`,
          row.movementType.replace(/_/g, ' '),
          `${row.quantity > 0 ? '+' : ''}${row.quantity}`,
          `${row.previousQuantity} → ${row.newQuantity}`,
          row.referenceNumber,
          row.reason,
        ];
      });

      return {
        title: 'Location Stock Movement Ledger',
        filename: `report_location_movements_${getDateKey()}`,
        headers: [
          'Timestamp',
          'Branch',
          'Location',
          'Product',
          'Movement Type',
          'Base Delta',
          'Prev → New',
          'Ref #',
          'Reason',
        ],
        numericCols: new Set([5]),
        rows,
        summary: [
          { label: 'Location Events', value: String(filtered.length) },
          { label: 'Total In (+)', value: `+${additions}`, tone: 'good' },
          { label: 'Total Out (-)', value: `-${reductions}`, tone: 'warn' },
        ],
      };
    }

    if (activeReport === 'location_performance') {
      const baseRows = buildLocationPerformanceReport({
        locations: inventoryLocations,
        branches: authorizedBranches,
        products,
        locationInventory,
        movements: stockMovements,
        branchFilter,
      });
      const filtered = baseRows.filter((row) => {
        if (locationFilter !== 'all' && row.locationId !== locationFilter) return false;
        if (normalizedQuery) {
          const hay = `${row.locationName} ${row.locationCode} ${row.locationType} ${row.branchName}`.toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      });

      let totalCostMinor = 0;
      let totalUnits = 0;
      const rows = filtered.map((row) => {
        totalCostMinor += row.stockValueMinor;
        totalUnits = roundStockQty(totalUnits + row.totalOnHandQty, 4);
        return [
          row.locationName,
          row.locationType,
          row.branchName,
          row.status,
          row.distinctProducts,
          row.totalOnHandQty,
          row.totalInTransitQty,
          row.totalDamagedQty,
          formatMoney(row.stockValueMinor, currency),
          formatMoney(row.retailValueMinor, currency),
          `${row.lowStockCount} low / ${row.outOfStockCount} out`,
          row.movementCount,
        ];
      });

      return {
        title: 'Warehouse & Inventory Location Performance',
        filename: `report_location_performance_${getDateKey()}`,
        headers: [
          'Location',
          'Type',
          'Branch',
          'Status',
          'SKUs',
          'On Hand Qty',
          'In Transit Qty',
          'Damaged Qty',
          `Cost Value (${currencyCode})`,
          `Retail Value (${currencyCode})`,
          'Stock Alerts',
          'Movements',
        ],
        numericCols: new Set([4, 5, 6, 7, 8, 9, 11]),
        rows,
        summary: [
          { label: 'Locations', value: String(filtered.length) },
          { label: 'Total Units On Hand', value: totalUnits.toLocaleString() },
          { label: 'Total Cost Valuation', value: formatMoney(totalCostMinor, currency), tone: 'good' },
        ],
      };
    }

    // 14. stocktake_variance
    const filteredTakes = stocktakes.filter((st) => {
      if (branchFilter !== 'all' && st.branchId !== branchFilter) return false;
      if (locationFilter !== 'all' && st.locationId !== locationFilter) return false;
      if (!inRange(st.createdAt)) return false;
      if (normalizedQuery) {
        const hay = `${st.stocktakeNumber} ${st.locationName || ''} ${st.notes || ''} ${st.status}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });

    let netVarQty = 0;
    let netVarMinor = 0;
    const rows = filteredTakes.map((st) => {
      netVarQty = roundStockQty(netVarQty + st.totalVarianceQty, 4);
      netVarMinor += st.varianceValueMinor || 0;
      return [
        st.stocktakeNumber,
        formatDateTime(st.createdAt),
        branchMap.get(st.branchId) || st.branchId,
        st.status.replace(/_/g, ' '),
        st.items.length,
        roundStockQty(st.totalExpectedQty, 4),
        roundStockQty(st.totalCountedQty, 4),
        `${st.totalVarianceQty > 0 ? '+' : ''}${roundStockQty(st.totalVarianceQty, 4)}`,
        formatMoney(st.varianceValueMinor || 0, currency),
        userMap.get(st.createdBy) || st.createdBy,
      ];
    });

    return {
      title: 'Physical Stocktake & Cycle Count Variance',
      filename: `report_stocktake_variance_${getDateKey()}`,
      headers: [
        'Stocktake #',
        'Date',
        'Branch',
        'Status',
        'Lines Counted',
        'Expected Qty',
        'Counted Qty',
        'Variance Qty',
        `Variance Value (${currencyCode})`,
        'Created By',
      ],
      numericCols: new Set([4, 5, 6, 7, 8]),
      rows,
      summary: [
        { label: 'Stocktake Sessions', value: String(filteredTakes.length) },
        { label: 'Net Variance Qty', value: `${netVarQty > 0 ? '+' : ''}${netVarQty}`, tone: netVarQty === 0 ? 'good' : 'warn' },
        { label: 'Net Variance Value', value: formatMoney(netVarMinor, currency) },
      ],
    };
  }, [
    activeReport,
    authorizedBranches,
    branchInventory,
    inventoryLocations,
    locationInventory,
    effectiveTransferItemsById,
    branchFilter,
    locationFilter,
    categoryFilter,
    classificationFilter,
    staffFilter,
    normalizedQuery,
    range,
    products,
    productMap,
    branchMap,
    categoryMap,
    userMap,
    stockMovements,
    stockConsumptions,
    stockConversions,
    stockBatches,
    stockTransfers,
    manufacturingBoms,
    productionRuns,
    stocktakes,
    productSalesVelocity,
    slowMovingInventory,
    effectiveBomBranchId,
    currency,
    currencyCode,
  ]);

  const handleExportReportCsv = () => {
    if (!canExport) return;
    if (reportDataset.rows.length === 0) {
      notify('info', 'Nothing to Export', 'No records match this report and filter selection.');
      return;
    }
    downloadCsvFile(reportDataset.filename, reportDataset.headers, reportDataset.rows);
    notify('success', 'CSV Downloaded', `${reportDataset.filename}.csv exported.`);
  };

  const handleExportReportXlsx = async () => {
    if (!canExport) return;
    if (reportDataset.rows.length === 0) {
      notify('info', 'Nothing to Export', 'No records match this report and filter selection.');
      return;
    }
    setExportingXlsx(true);
    try {
      const sheetData: SheetData = [
        reportDataset.headers.map((h) => ({
          type: String,
          value: h,
          fontWeight: 'bold' as const,
        })),
        ...reportDataset.rows.map((row) =>
          row.map((cell) => {
            if (typeof cell === 'number') {
              return { type: Number, value: cell };
            }
            return { type: String, value: String(cell ?? '') };
          })
        ),
      ];

      const sheets: WriteSheet<File>[] = [
        {
          sheet: 'Report',
          columns: reportDataset.headers.map((h) => ({ width: Math.max(14, Math.min(34, h.length + 6)) })),
          data: sheetData,
        },
      ];
      const { default: writeXlsxFile } = await import('write-excel-file/browser');
      await writeXlsxFile(sheets).toFile(`${reportDataset.filename}.xlsx`);
      notify('success', 'Excel Exported', `${reportDataset.filename}.xlsx saved.`);
    } catch (err) {
      notify(
        'error',
        'Excel Export Failed',
        err instanceof Error ? err.message : 'Unable to generate Excel workbook.'
      );
    } finally {
      setExportingXlsx(false);
    }
  };

  const activeMeta = INVENTORY_REPORT_LIST.find((r) => r.id === activeReport)!;

  return (
    <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
      {/* Header + Controls */}
      <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
            <activeMeta.icon className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            Inventory &amp; Catalog Intelligence Suite ({INVENTORY_REPORT_LIST.length} Reports)
          </h3>
          <p className="text-xs text-[#64748B] dark:text-slate-300 mt-0.5">
            {activeMeta.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {accessibleLocations.length > 0 && (
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              aria-label="Filter by inventory location"
              className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Locations</option>
              {accessibleLocations.map((loc) => (
                <option key={loc.locationId} value={loc.locationId}>
                  {loc.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={classificationFilter}
            onChange={(e) => setClassificationFilter(e.target.value as 'all' | ItemClassification)}
            aria-label="Filter by item classification"
            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="all">All Classifications</option>
            <option value="sellable">Sellable Products</option>
            <option value="raw_material">Raw Materials</option>
            <option value="consumable">Consumables</option>
            <option value="packaging">Packaging Materials</option>
            <option value="component">Components</option>
            <option value="service">Services</option>
          </select>

          {onPrintReport && (
            <button
              type="button"
              disabled={reportDataset.rows.length === 0}
              onClick={() => {
                const branchLabel =
                  branchFilter === 'all'
                    ? 'All Authorized Branches'
                    : branchMap.get(branchFilter) || branchFilter;
                onPrintReport({
                  kind: 'report',
                  title: reportDataset.title,
                  subtitle: `Range: ${range.start.toLocaleDateString()} to ${range.end.toLocaleDateString()}`,
                  organizationName: 'SkymaxPOS',
                  branchLabel,
                  summaryItems: reportDataset.summary.map((s) => ({
                    label: s.label,
                    value: s.value,
                  })),
                  tableData: {
                    filename: reportDataset.filename,
                    headers: reportDataset.headers,
                    rows: reportDataset.rows,
                  },
                });
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-100 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              Print
            </button>
          )}

          {canExport && (
            <>
              <button
                type="button"
                onClick={handleExportReportCsv}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-100"
              >
                <Download className="w-3.5 h-3.5 text-[#0D9488]" />
                CSV
              </button>
              <button
                type="button"
                disabled={exportingXlsx}
                onClick={() => void handleExportReportXlsx()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                {exportingXlsx ? 'Exporting...' : 'Excel (.xlsx)'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* 14-Report Selector Grid */}
      <div className="p-3 sm:px-5 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
          {INVENTORY_REPORT_LIST.map((rep) => {
            const selected = rep.id === activeReport;
            const Icon = rep.icon;
            return (
              <button
                key={rep.id}
                type="button"
                onClick={() => setActiveReport(rep.id)}
                className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-left text-[11px] font-semibold transition-all border ${
                  selected
                    ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                    : 'bg-white dark:bg-[#111C2E] text-slate-700 dark:text-slate-200 border-[#E2E8F0] dark:border-slate-800 hover:border-[#2563EB]/50'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${selected ? 'text-white' : 'text-[#2563EB] dark:text-blue-400'}`} />
                <span className="truncate">{rep.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="px-4 sm:px-5 py-2.5 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          {reportDataset.summary.map((item) => (
            <div key={item.label} className="text-xs">
              <span className="text-slate-500 dark:text-slate-400 mr-1.5">{item.label}:</span>
              <span
                className={`font-bold tabular-nums ${
 item.tone === 'good'
 ? 'text-emerald-700 dark:text-emerald-400'
 : item.tone === 'warn'
 ? 'text-amber-700 dark:text-amber-400'
 : item.tone === 'bad'
 ? 'text-rose-700 dark:text-rose-400'
 : 'text-[#0F172A] dark:text-white'
 }`}
              >
                {item.value}
              </span>
            </div>
          ))}
        </div>
        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
          {reportDataset.rows.length} row(s)
        </span>
      </div>

      {/* Report Table */}
      <div className="overflow-x-auto max-h-[420px]">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="sticky top-0 bg-[#F8FAFC] dark:bg-[#0B1320] border-b border-[#E2E8F0] dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-200 z-10">
            <tr>
              {reportDataset.headers.map((header, idx) => (
                <th
                  key={header}
                  className={`py-2.5 px-3 whitespace-nowrap ${
                    reportDataset.numericCols.has(idx) ? 'text-right' : 'text-left'
                  }`}
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {reportDataset.rows.slice(0, 150).map((row, rIdx) => (
              <tr
                key={rIdx}
                className="hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/50 transition-colors"
              >
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className={`py-2 px-3 whitespace-nowrap ${
 reportDataset.numericCols.has(cIdx)
 ? 'text-right tabular-nums font-semibold text-[#0F172A] dark:text-slate-100'
 : 'text-slate-800 dark:text-slate-200'
 }`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
            {reportDataset.rows.length === 0 && (
              <tr>
                <td
                  colSpan={reportDataset.headers.length}
                  className="py-10 text-center text-slate-500 dark:text-slate-400"
                >
                  No records found for &ldquo;{activeMeta.shortLabel}&rdquo; with the active filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
