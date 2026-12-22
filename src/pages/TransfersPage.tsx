import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  Lock,
  MapPin,
  Navigation,
  PackageCheck,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Truck,
  Warehouse,
  X,
  XCircle,
} from 'lucide-react';
import { PrintOptionsModal, type PrintDocumentPayload } from '../components/PrintOptionsModal';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import {
  convertToBaseQty,
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatDateTime } from '../lib/money';
import {
  canUserAccessLocation,
  computeInTransitRows,
  hasLocationPermission,
  PRESET_LOCATION_TYPES,
  validateTransferRequest,
} from '../lib/multiLocationInventory';
import {
  buildTransferRouteSummary,
  filterStockTransfersByLocation,
  formatBranchAddressSummary,
  getBranchStorageLocations,
  resolveDestinationBranchProduct,
  type TransferDirectionFilter,
} from '../lib/transferLocations';
import {
  createStockTransfer,
  fetchTransferItems,
  resolveTransferDiscrepancy,
  transitionStockTransfer,
} from '../services/operationsService';
import { createInventoryLocation } from '../services/locationService';
import {
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import type {
  Branch,
  BranchInventory,
  InventoryLocation,
  PresetLocationType,
  Product,
  StockTransfer,
  TransferItem,
  TransferType,
} from '../types/pos';

type TransfersViewTab =
  | 'all'
  | 'intra_branch'
  | 'inter_branch'
  | 'pending_approval'
  | 'in_transit'
  | 'discrepancies'
  | 'completed';

interface DraftTransferLine {
  productId: string;
  productName: string;
  unitCode: string;
  unitName: string;
  conversionFactor: number;
  baseUnit: string;
  allowDecimalQty: boolean;
  requestedQuantity: number;
}

function buildDraftTransferLine(prod: Product, defaultQty?: number): DraftTransferLine {
  const norm = normalizeProduct(prod);
  const unit = norm.units.find((u) => u.isActive) || norm.units[0];
  return {
    productId: prod.productId,
    productName: prod.name,
    unitCode: unit?.unitCode || norm.baseUnit,
    unitName: unit?.unitName || norm.baseUnit,
    conversionFactor: unit?.conversionFactor || 1,
    baseUnit: norm.baseUnit,
    allowDecimalQty: norm.allowDecimalQty,
    requestedQuantity: defaultQty ?? (norm.allowDecimalQty ? 1 : 5),
  };
}

function getTodayDateString(): string {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

const TRANSIT_CHECKPOINT_PRESETS = [
  'Picked & Packed at Origin',
  'Departed Origin Location',
  'In Transit — Internal Corridor',
  'In Transit — Regional Highway',
  'Arrived at Transit Hub',
  'Arrived at Destination Gate',
];

export default function TransfersPage() {
  const {
    userProfile,
    userRole,
    organization,
    branches,
    authorizedBranches,
    activeBranchId,
    hasPermission,
    canAccessBranch,
  } = useAuth();
  const {
    stockTransfers,
    products,
    branchInventory,
    inventoryLocations,
    locationInventory,
  } = useData();
  const { notify } = useToast();
  const { hasFeature } = useEntitlements();

  const [searchParams, setSearchParams] = useSearchParams();
  const canInterTransfer = hasPermission('inventory.transfer');
  const canTransfer = canInterTransfer || hasPermission('inventory.transfer.intra');
  const canApprove = hasPermission('inventory.approve');
  const canManageLocations =
    hasPermission('locations.manage') ||
    hasPermission('locations.permissions') ||
    hasPermission('branches.edit');
  const interBranchAllowed = hasFeature('stock_transfers');
  const autoOpenedFromQueryRef = useRef(false);

  // Quick Add Internal Location modal state (for single-branch Starter shops setting up a 2nd location)
  const [quickLocOpen, setQuickLocOpen] = useState(false);
  const [quickLocBranchId, setQuickLocBranchId] = useState('');
  const [quickLocName, setQuickLocName] = useState('');
  const [quickLocType, setQuickLocType] = useState<PresetLocationType>('sales_floor');
  const [quickLocSellable, setQuickLocSellable] = useState(true);
  const [quickLocSubmitting, setQuickLocSubmitting] = useState(false);

  // Active tab & filters
  const [activeTab, setActiveTab] = useState<TransfersViewTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [branchFilter, setBranchFilter] = useState('all');
  const [locationFilter, setLocationFilter] = useState('all');
  const [directionFilter, setDirectionFilter] = useState<TransferDirectionFilter>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // Cached transfer items for In-Transit & Discrepancy reporting
  const [transferItemsByTransferId, setTransferItemsByTransferId] = useState<
    Record<string, TransferItem[]>
  >({});
  const [loadingTransitItems, setLoadingTransitItems] = useState(false);

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [transferType, setTransferType] = useState<TransferType>('intra_branch');
  const [sourceBranchId, setSourceBranchId] = useState(activeBranchId);
  const [destinationBranchId, setDestinationBranchId] = useState('');
  const [sourceLocationId, setSourceLocationId] = useState('');
  const [destinationLocationId, setDestinationLocationId] = useState('');
  const [sourceLocation, setSourceLocation] = useState('');
  const [destinationLocation, setDestinationLocation] = useState('');
  const [transferDate, setTransferDate] = useState(getTodayDateString());
  const [expectedArrivalDate, setExpectedArrivalDate] = useState('');
  const [dispatchCarrier, setDispatchCarrier] = useState('');
  const [estimatedArrival, setEstimatedArrival] = useState('');
  const [notes, setNotes] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [lines, setLines] = useState<DraftTransferLine[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Inspect / Receive modal state
  const [selectedTransferId, setSelectedTransferId] = useState<string | null>(null);
  const [activeTransfer, setActiveTransfer] = useState<StockTransfer | null>(null);
  const [transferItems, setTransferItems] = useState<TransferItem[]>([]);
  const [activeTransferItemId, setActiveTransferItemId] = useState<string | null>(null);
  const [receiveMode, setReceiveMode] = useState(false);
  const [receiveDestLocationId, setReceiveDestLocationId] = useState('');
  const [receiveDestLocation, setReceiveDestLocation] = useState('');
  const [discrepancyNotes, setDiscrepancyNotes] = useState('');
  const [receiptInputs, setReceiptInputs] = useState<
    Record<
      string,
      {
        receivedQuantity: number;
        damagedQuantity: number;
        missingQuantity: number;
        destinationLocation: string;
      }
    >
  >({});

  // Mandatory Reject Reason modal state
  const [rejectModalTransfer, setRejectModalTransfer] = useState<StockTransfer | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Discrepancy Resolution modal state
  const [discrepancyModalTransfer, setDiscrepancyModalTransfer] = useState<StockTransfer | null>(
    null
  );
  const [discrepancyAction, setDiscrepancyAction] = useState<
    'write_off' | 'return_to_source' | 'accept_variance'
  >('accept_variance');
  const [discrepancyResolveNotes, setDiscrepancyResolveNotes] = useState('');

  // Dispatch / Live Transit Location update modal state
  const [locationModalTransfer, setLocationModalTransfer] = useState<StockTransfer | null>(null);
  const [locationModalMode, setLocationModalMode] = useState<'dispatch' | 'update_location'>(
    'update_location'
  );
  const [locFormSource, setLocFormSource] = useState('');
  const [locFormDest, setLocFormDest] = useState('');
  const [locFormTransit, setLocFormTransit] = useState('');
  const [locFormCarrier, setLocFormCarrier] = useState('');
  const [locFormEta, setLocFormEta] = useState('');
  const [locFormNotes, setLocFormNotes] = useState('');

  // Waybill / Manifest printing
  const [waybillDoc, setWaybillDoc] = useState<PrintDocumentPayload | null>(null);
  const [waybillOpen, setWaybillOpen] = useState(false);

  const branchesById = useMemo(() => {
    const map = new Map<string, Branch>();
    for (const b of branches) map.set(b.branchId, b);
    return map;
  }, [branches]);

  const branchNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of branches) map.set(b.branchId, `${b.branchCode} · ${b.branchName}`);
    return map;
  }, [branches]);

  const locationsById = useMemo(() => {
    const map = new Map<string, InventoryLocation>();
    for (const loc of inventoryLocations) map.set(loc.locationId, loc);
    return map;
  }, [inventoryLocations]);

  const activeInventoryLocations = useMemo(
    () => inventoryLocations.filter((l) => l.status !== 'inactive'),
    [inventoryLocations]
  );

  const inventoryRecordMap = useMemo(() => {
    const map = new Map<string, BranchInventory>();
    for (const inv of branchInventory) {
      map.set(`${inv.branchId}_${inv.productId}`, inv);
    }
    return map;
  }, [branchInventory]);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.productId, p);
    return map;
  }, [products]);

  const resolveTransferType = (trf: StockTransfer): TransferType =>
    trf.transferType ||
    (trf.sourceBranchId === trf.destinationBranchId ? 'intra_branch' : 'inter_branch');

  const resolveSourceLocationLabel = (trf: StockTransfer): string => {
    if (trf.sourceLocationId) {
      const loc = locationsById.get(trf.sourceLocationId);
      if (loc) return `${loc.code} · ${loc.name}`;
    }
    return trf.sourceLocation?.trim() || 'Main Storage';
  };

  const resolveDestinationLocationLabel = (trf: StockTransfer): string => {
    if (trf.destinationLocationId) {
      const loc = locationsById.get(trf.destinationLocationId);
      if (loc) return `${loc.code} · ${loc.name}`;
    }
    return trf.destinationLocation?.trim() || 'Receiving Dock';
  };

  const sourceBranchObj = branchesById.get(sourceBranchId);
  const destinationBranchObj = branchesById.get(destinationBranchId);
  const sourceStorageZones = useMemo(
    () => getBranchStorageLocations(sourceBranchObj),
    [sourceBranchObj]
  );
  const destinationStorageZones = useMemo(
    () => getBranchStorageLocations(destinationBranchObj),
    [destinationBranchObj]
  );

  const activeSourceLocations = useMemo(
    () =>
      activeInventoryLocations.filter(
        (l) =>
          l.branchId === sourceBranchId &&
          (!userProfile || canUserAccessLocation(userProfile, userRole, l))
      ),
    [activeInventoryLocations, sourceBranchId, userProfile, userRole]
  );

  const activeDestinationLocations = useMemo(() => {
    const targetBranchId = transferType === 'intra_branch' ? sourceBranchId : destinationBranchId;
    return activeInventoryLocations.filter(
      (l) =>
        l.branchId === targetBranchId &&
        (transferType !== 'intra_branch' || l.locationId !== sourceLocationId)
    );
  }, [
    activeInventoryLocations,
    transferType,
    sourceBranchId,
    destinationBranchId,
    sourceLocationId,
  ]);

  const filterLocationOptions = useMemo(() => {
    if (branchFilter === 'all') return inventoryLocations;
    return inventoryLocations.filter((l) => l.branchId === branchFilter);
  }, [inventoryLocations, branchFilter]);

  const activeBranchesList = useMemo(
    () => branches.filter((b) => b.status !== 'suspended'),
    [branches]
  );

  const authorizedActiveBranches = useMemo(
    () => authorizedBranches.filter((b) => b.status !== 'suspended'),
    [authorizedBranches]
  );

  const intraEligibleBranches = useMemo(
    () =>
      authorizedActiveBranches.filter((b) => {
        const branchLocs = activeInventoryLocations.filter((l) => l.branchId === b.branchId);
        if (branchLocs.length < 2) return false;
        const accessibleSrc = branchLocs.some(
          (l) => !userProfile || canUserAccessLocation(userProfile, userRole, l)
        );
        return accessibleSrc;
      }),
    [authorizedActiveBranches, activeInventoryLocations, userProfile, userRole]
  );

  // Intra-branch (internal) transfers allow any active inventory-tracked / non-service item,
  // regardless of the "Allow Branch Transfer" flag (which governs inter-branch transfers).
  const intraTransferableProducts = useMemo(
    () =>
      products.filter((p) => {
        if (p.status !== 'active') return false;
        const norm = normalizeProduct(p);
        return norm.trackInventory || norm.itemType !== 'service';
      }),
    [products]
  );

  const interTransferableProducts = useMemo(
    () =>
      products.filter(
        (p) => p.status === 'active' && normalizeProduct(p).allowBranchTransfer
      ),
    [products]
  );

  const getProductsForBranch = (branchId: string, mode: TransferType = transferType): Product[] => {
    const pool = mode === 'intra_branch' ? intraTransferableProducts : interTransferableProducts;
    return pool.filter((p) => isProductAvailableAtBranch(p, branchId));
  };

  const activeProducts = useMemo(() => {
    const srcBranch = sourceBranchId || activeBranchId || authorizedActiveBranches[0]?.branchId || '';
    const pool =
      transferType === 'intra_branch' ? intraTransferableProducts : interTransferableProducts;
    return pool.filter((p) => isProductAvailableAtBranch(p, srcBranch));
  }, [
    transferType,
    intraTransferableProducts,
    interTransferableProducts,
    sourceBranchId,
    activeBranchId,
    authorizedActiveBranches,
  ]);

  const searchedProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return activeProducts;
    return activeProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
    );
  }, [activeProducts, productSearch]);

  const hasIntraProducts = useMemo(
    () =>
      intraEligibleBranches.some((b) =>
        intraTransferableProducts.some((p) => isProductAvailableAtBranch(p, b.branchId))
      ),
    [intraEligibleBranches, intraTransferableProducts]
  );

  const hasInterProducts = useMemo(
    () =>
      authorizedActiveBranches.some((b) =>
        interTransferableProducts.some((p) => isProductAvailableAtBranch(p, b.branchId))
      ),
    [authorizedActiveBranches, interTransferableProducts]
  );

  const hasTwoActiveBranches = activeBranchesList.length >= 2;
  const hasIntraLocations = intraEligibleBranches.length > 0;
  const canCreateIntra = canTransfer && hasIntraLocations && hasIntraProducts;
  const canCreateInter =
    canInterTransfer && interBranchAllowed && hasTwoActiveBranches && hasInterProducts;

  // Keep sourceBranchId synced when activeBranchId resolves asynchronously or changes while modal is closed
  useEffect(() => {
    if (createOpen) return;
    const nextBranch = activeBranchId || authorizedActiveBranches[0]?.branchId || '';
    if (nextBranch && nextBranch !== sourceBranchId) {
      setSourceBranchId(nextBranch);
    }
  }, [activeBranchId, authorizedActiveBranches, createOpen, sourceBranchId]);

  // Helper to get available stock quantity at selected source location (with default fallback to legacy branchInventory)
  const getSourceAvailableQty = (branchId: string, locId: string, prodId: string): number => {
    if (locId) {
      const locRow = locationInventory.find(
        (li) => li.locationId === locId && li.productId === prodId && li.status !== 'archived'
      );
      if (locRow) {
        return roundStockQty(Number(locRow.availableQuantity ?? locRow.quantityOnHand ?? 0), 4);
      }
      const loc = locationsById.get(locId);
      if (loc?.isDefault) {
        return roundStockQty(
          Number(inventoryRecordMap.get(`${branchId}_${prodId}`)?.quantityAvailable ?? 0),
          4
        );
      }
      return 0;
    }
    return roundStockQty(
      Number(inventoryRecordMap.get(`${branchId}_${prodId}`)?.quantityAvailable ?? 0),
      4
    );
  };

  // Load items for in-transit & open-discrepancy transfers when needed
  useEffect(() => {
    if (!organization) return;
    if (activeTab !== 'in_transit' && activeTab !== 'discrepancies') return;

    const relevantTransfers = stockTransfers.filter((trf) =>
      activeTab === 'in_transit'
        ? ['in_transit', 'dispatched', 'partially_received'].includes(trf.status)
        : trf.status === 'partially_received' || trf.discrepancyStatus === 'open'
    );

    const missingIds = relevantTransfers
      .map((t) => t.transferId)
      .filter((id) => !transferItemsByTransferId[id]);

    if (missingIds.length === 0) return;

    let cancelled = false;
    setLoadingTransitItems(true);
    void Promise.all(
      missingIds.map(async (id) => {
        try {
          const items = await fetchTransferItems(id, organization.organizationId);
          return [id, items] as const;
        } catch {
          return [id, [] as TransferItem[]] as const;
        }
      })
    ).then((results) => {
      if (cancelled) return;
      setTransferItemsByTransferId((prev) => {
        const next = { ...prev };
        for (const [id, items] of results) {
          next[id] = [...items];
        }
        return next;
      });
      setLoadingTransitItems(false);
    });

    return () => {
      cancelled = true;
    };
  }, [activeTab, organization, stockTransfers, transferItemsByTransferId]);

  const inTransitRows = useMemo(() => {
    const rows = computeInTransitRows({
      transfers: stockTransfers,
      transferItemsByTransferId,
      branches,
      locations: inventoryLocations,
    });
    const q = deferredSearchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (
        locationFilter !== 'all' &&
        row.sourceLocationId !== locationFilter &&
        row.destinationLocationId !== locationFilter
      ) {
        return false;
      }
      if (q) {
        const hay = `${row.transferNumber} ${row.productName} ${row.sourceLocationName} ${row.destinationLocationName} ${row.branchName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [stockTransfers, transferItemsByTransferId, branches, inventoryLocations, locationFilter, deferredSearchQuery]);

  const discrepancyTransfers = useMemo(() => {
    return stockTransfers.filter((trf) => {
      const isDisc = trf.status === 'partially_received' || trf.discrepancyStatus === 'open';
      if (!isDisc) return false;
      if (
        branchFilter !== 'all' &&
        trf.sourceBranchId !== branchFilter &&
        trf.destinationBranchId !== branchFilter
      ) {
        return false;
      }
      if (
        locationFilter !== 'all' &&
        trf.sourceLocationId !== locationFilter &&
        trf.destinationLocationId !== locationFilter
      ) {
        return false;
      }
      return true;
    });
  }, [stockTransfers, branchFilter, locationFilter]);

  const filteredTransfers = useMemo(() => {
    const base = filterStockTransfersByLocation(stockTransfers, branchesById, {
      statusFilter,
      branchFilter,
      direction: directionFilter,
      searchQuery: deferredSearchQuery,
    });

    return base.filter((trf) => {
      const tType = resolveTransferType(trf);
      if (activeTab === 'intra_branch' && tType !== 'intra_branch') return false;
      if (activeTab === 'inter_branch' && tType !== 'inter_branch') return false;
      if (activeTab === 'pending_approval' && trf.status !== 'pending_approval' && trf.status !== 'draft') {
        return false;
      }
      if (
        activeTab === 'completed' &&
        trf.status !== 'received' &&
        trf.status !== 'completed'
      ) {
        return false;
      }
      if (
        locationFilter !== 'all' &&
        trf.sourceLocationId !== locationFilter &&
        trf.destinationLocationId !== locationFilter
      ) {
        return false;
      }
      return true;
    });
  }, [
    stockTransfers,
    branchesById,
    statusFilter,
    branchFilter,
    directionFilter,
    deferredSearchQuery,
    activeTab,
    locationFilter,
  ]);

  useEffect(() => {
    setPage(1);
  }, [deferredSearchQuery, branchFilter, locationFilter, directionFilter, statusFilter, activeTab]);

  const paginatedTransfers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredTransfers.slice(start, start + pageSize);
  }, [filteredTransfers, page]);

  const transferStats = useMemo(() => {
    let awaitingDispatch = 0;
    let inTransit = 0;
    let completed = 0;
    let intraCount = 0;
    let discrepancies = 0;
    for (const trf of stockTransfers) {
      if (resolveTransferType(trf) === 'intra_branch') intraCount += 1;
      if (['draft', 'pending_approval', 'approved'].includes(trf.status)) {
        awaitingDispatch += 1;
      } else if (
        trf.status === 'dispatched' ||
        trf.status === 'in_transit' ||
        trf.status === 'partially_received'
      ) {
        inTransit += 1;
      } else if (trf.status === 'received' || trf.status === 'completed') {
        completed += 1;
      }
      if (trf.status === 'partially_received' || trf.discrepancyStatus === 'open') {
        discrepancies += 1;
      }
    }
    return {
      total: stockTransfers.length,
      intraCount,
      awaitingDispatch,
      inTransit,
      completed,
      discrepancies,
    };
  }, [stockTransfers]);

  const clientValidation = useMemo(() => {
    if (!createOpen) return { valid: true, errors: [] };
    const srcLoc = sourceLocationId ? locationsById.get(sourceLocationId) || null : null;
    const dstLoc = destinationLocationId ? locationsById.get(destinationLocationId) || null : null;
    const effectiveDestBranch = transferType === 'intra_branch' ? sourceBranchId : destinationBranchId;

    return validateTransferRequest({
      organization,
      transferType,
      sourceLocation: srcLoc,
      destinationLocation: dstLoc,
      sourceBranchId,
      destinationBranchId: effectiveDestBranch,
      items: lines.map((l) => ({
        productId: l.productId,
        productName: l.productName,
        requestedQuantity: l.requestedQuantity,
        unitCode: l.unitCode,
        conversionFactor: l.conversionFactor,
      })),
      locationInventory,
      branchInventory,
    });
  }, [
    createOpen,
    organization,
    transferType,
    sourceLocationId,
    destinationLocationId,
    sourceBranchId,
    destinationBranchId,
    lines,
    locationsById,
    locationInventory,
    branchInventory,
  ]);

  const hasActiveFilters =
    statusFilter !== 'all' ||
    branchFilter !== 'all' ||
    locationFilter !== 'all' ||
    directionFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const resetFilters = () => {
    setSearchQuery('');
    setBranchFilter('all');
    setLocationFilter('all');
    setDirectionFilter('all');
    setStatusFilter('all');
  };

  const initLocationsForType = (
    nextType: TransferType,
    srcBrId: string,
    dstBrId: string
  ) => {
    const srcLocs = activeInventoryLocations.filter((l) => l.branchId === srcBrId);
    const firstSrc = srcLocs.find((l) => l.isDefault) || srcLocs[0];
    setSourceLocationId(firstSrc?.locationId || '');
    setSourceLocation(
      firstSrc?.name || getBranchStorageLocations(branchesById.get(srcBrId))[0] || 'Main Warehouse'
    );

    if (nextType === 'intra_branch') {
      const firstDst = srcLocs.find((l) => l.locationId !== firstSrc?.locationId) || null;
      setDestinationLocationId(firstDst?.locationId || '');
      setDestinationLocation(firstDst?.name || '');
    } else {
      const dstLocs = activeInventoryLocations.filter((l) => l.branchId === dstBrId);
      const firstDst = dstLocs.find((l) => l.isDefault) || dstLocs[0] || null;
      setDestinationLocationId(firstDst?.locationId || '');
      setDestinationLocation(
        firstDst?.name ||
          getBranchStorageLocations(branchesById.get(dstBrId))[0] ||
          'Receiving Dock'
      );
    }
  };

  const openQuickLocationModal = (targetBranchId?: string) => {
    const fallbackBranch =
      targetBranchId || activeBranchId || authorizedActiveBranches[0]?.branchId || '';
    setQuickLocBranchId(fallbackBranch);
    setQuickLocName('');
    setQuickLocType('sales_floor');
    setQuickLocSellable(true);
    setQuickLocOpen(true);
  };

  const handleQuickCreateLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization) return;
    const branch = branchesById.get(quickLocBranchId);
    if (!branch) {
      notify('error', 'Branch Required', 'Select a branch for the new internal location.');
      return;
    }
    const trimmed = quickLocName.trim();
    if (trimmed.length < 2) {
      notify('error', 'Name Required', 'Enter a location name of at least 2 characters.');
      return;
    }
    setQuickLocSubmitting(true);
    try {
      await createInventoryLocation(
        {
          organizationId: organization.organizationId,
          branchId: branch.branchId,
          branchCode: branch.branchCode,
          name: trimmed,
          locationType: quickLocType,
          customTypeName: quickLocType === 'other' ? trimmed : undefined,
          isSellableLocation: quickLocSellable,
          status: 'active',
        },
        inventoryLocations
      );
      const existingCount = activeInventoryLocations.filter(
        (l) => l.branchId === branch.branchId
      ).length;
      notify(
        'success',
        'Internal Location Added',
        existingCount >= 1
          ? `"${trimmed}" added to ${branch.branchName}. You can now transfer stock internally.`
          : `"${trimmed}" added to ${branch.branchName}. Add one more location to start transferring stock.`
      );
      if (existingCount >= 1) {
        setQuickLocOpen(false);
      } else {
        setQuickLocName('');
      }
    } catch (err) {
      notify(
        'error',
        'Could Not Add Location',
        err instanceof Error ? err.message : 'Unable to create internal location.'
      );
    } finally {
      setQuickLocSubmitting(false);
    }
  };

  const openCreateModal = (preferredType?: TransferType) => {
    const requestedType: TransferType =
      preferredType ||
      (canCreateIntra ? 'intra_branch' : canCreateInter ? 'inter_branch' : 'intra_branch');

    const defaultType: TransferType =
      requestedType === 'inter_branch' && (!interBranchAllowed || !hasTwoActiveBranches || !canInterTransfer)
        ? 'intra_branch'
        : requestedType;

    if (defaultType === 'intra_branch' && !hasIntraLocations) {
      if (canManageLocations) {
        openQuickLocationModal(activeBranchId || authorizedActiveBranches[0]?.branchId);
      } else {
        notify(
          'info',
          'Second Internal Location Needed',
          'Ask an owner or manager to add a second internal location (e.g. Sales Floor, Bar, Kitchen) under Warehouses & Locations.'
        );
      }
      return;
    }

    if (defaultType === 'intra_branch' && !hasIntraProducts) {
      notify(
        'info',
        'Products Required',
        'Add at least one active inventory-tracked product to transfer stock between locations.'
      );
      return;
    }

    // Pick a source branch that is genuinely ready for the selected transfer mode
    let src = activeBranchId || authorizedActiveBranches[0]?.branchId || '';
    if (defaultType === 'intra_branch') {
      const preferredIntra =
        intraEligibleBranches.find(
          (b) => b.branchId === src && getProductsForBranch(b.branchId, 'intra_branch').length > 0
        ) ||
        intraEligibleBranches.find((b) => getProductsForBranch(b.branchId, 'intra_branch').length > 0) ||
        intraEligibleBranches.find((b) => b.branchId === src) ||
        intraEligibleBranches[0];
      if (preferredIntra) {
        src = preferredIntra.branchId;
      }
    } else {
      const preferredInter =
        authorizedActiveBranches.find(
          (b) => b.branchId === src && getProductsForBranch(b.branchId, 'inter_branch').length > 0
        ) ||
        authorizedActiveBranches.find((b) => getProductsForBranch(b.branchId, 'inter_branch').length > 0) ||
        authorizedActiveBranches.find((b) => b.branchId === src) ||
        authorizedActiveBranches[0];
      if (preferredInter) {
        src = preferredInter.branchId;
      }
    }

    const otherActiveBranch =
      activeBranchesList.find((b) => b.branchId !== src)?.branchId || '';
    const dst = defaultType === 'intra_branch' ? src : otherActiveBranch;

    const srcLocs = activeInventoryLocations.filter(
      (l) =>
        l.branchId === src &&
        (!userProfile || canUserAccessLocation(userProfile, userRole, l))
    );
    const firstSrc = srcLocs.find((l) => l.isDefault) || srcLocs[0];
    const srcLocId = firstSrc?.locationId || '';

    setTransferType(defaultType);
    setSourceBranchId(src);
    setDestinationBranchId(dst);
    setSourceLocationId(srcLocId);
    setSourceLocation(
      firstSrc?.name || getBranchStorageLocations(branchesById.get(src))[0] || 'Main Warehouse'
    );

    if (defaultType === 'intra_branch') {
      const allSrcBranchLocs = activeInventoryLocations.filter((l) => l.branchId === src);
      const firstDst = allSrcBranchLocs.find((l) => l.locationId !== srcLocId) || null;
      setDestinationLocationId(firstDst?.locationId || '');
      setDestinationLocation(firstDst?.name || '');
    } else {
      const dstLocs = activeInventoryLocations.filter((l) => l.branchId === dst);
      const firstDst = dstLocs.find((l) => l.isDefault) || dstLocs[0] || null;
      setDestinationLocationId(firstDst?.locationId || '');
      setDestinationLocation(
        firstDst?.name ||
          getBranchStorageLocations(branchesById.get(dst))[0] ||
          'Receiving Dock'
      );
    }

    setTransferDate(getTodayDateString());
    setExpectedArrivalDate('');
    setDispatchCarrier('');
    setEstimatedArrival('');
    setNotes('');
    setProductSearch('');
    setIdempotencyKey(`trf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

    // Prefer a product with available stock > 0 at the selected source location so validation passes on open
    const branchProds = getProductsForBranch(src, defaultType);
    const stockedProduct = branchProds.find(
      (prod) => getSourceAvailableQty(src, srcLocId, prod.productId) > 0
    );
    const initialProduct = stockedProduct || branchProds[0];
    setLines(initialProduct ? [buildDraftTransferLine(initialProduct, 1)] : []);
    setCreateOpen(true);
  };

  // Honor ?type=intra_branch when navigated from Warehouses & Locations
  useEffect(() => {
    const paramType = searchParams.get('type');
    if (paramType !== 'intra_branch' || autoOpenedFromQueryRef.current) return;
    if (!canTransfer || !organization || authorizedActiveBranches.length === 0) return;
    if (activeInventoryLocations.length === 0) return;
    autoOpenedFromQueryRef.current = true;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('type');
    setSearchParams(nextParams, { replace: true });
    if (hasIntraLocations && hasIntraProducts) {
      openCreateModal('intra_branch');
    } else if (!hasIntraLocations && canManageLocations) {
      openQuickLocationModal(activeBranchId || authorizedActiveBranches[0]?.branchId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    searchParams,
    canTransfer,
    organization,
    authorizedActiveBranches.length,
    activeInventoryLocations.length,
    hasIntraLocations,
    hasIntraProducts,
    canManageLocations,
  ]);

  const handleTransferTypeChange = (nextType: TransferType) => {
    if (nextType === 'inter_branch' && !interBranchAllowed) {
      notify(
        'error',
        'Plan Upgrade Required',
        'Inter-branch stock transfers require the Professional plan or higher. Use Intra-Branch for internal location transfers.'
      );
      return;
    }
    if (nextType === 'inter_branch' && !hasTwoActiveBranches) {
      notify(
        'error',
        'Second Branch Required',
        'Add at least two active branches to create an inter-branch stock transfer.'
      );
      return;
    }
    setTransferType(nextType);
    if (nextType === 'intra_branch') {
      const targetSrc =
        intraEligibleBranches.find((b) => b.branchId === sourceBranchId)?.branchId ||
        intraEligibleBranches[0]?.branchId ||
        sourceBranchId;
      setSourceBranchId(targetSrc);
      setDestinationBranchId(targetSrc);
      initLocationsForType('intra_branch', targetSrc, targetSrc);
    } else {
      const nextDst =
        destinationBranchId && destinationBranchId !== sourceBranchId
          ? destinationBranchId
          : activeBranchesList.find((b) => b.branchId !== sourceBranchId)?.branchId || '';
      setDestinationBranchId(nextDst);
      initLocationsForType('inter_branch', sourceBranchId, nextDst);
    }
  };

  const handleSourceBranchChange = (nextSrc: string) => {
    setSourceBranchId(nextSrc);
    let nextDst = destinationBranchId;
    if (transferType === 'intra_branch') {
      nextDst = nextSrc;
      setDestinationBranchId(nextSrc);
    } else if (destinationBranchId === nextSrc) {
      nextDst = activeBranchesList.find((b) => b.branchId !== nextSrc)?.branchId || '';
      setDestinationBranchId(nextDst);
    }
    initLocationsForType(transferType, nextSrc, nextDst);
  };

  const handleDestinationBranchChange = (nextDst: string) => {
    setDestinationBranchId(nextDst);
    const dstLocs = activeInventoryLocations.filter((l) => l.branchId === nextDst);
    const firstDst = dstLocs[0] || null;
    setDestinationLocationId(firstDst?.locationId || '');
    setDestinationLocation(
      firstDst?.name || getBranchStorageLocations(branchesById.get(nextDst))[0] || ''
    );
  };

  const handleCreateTransfer = async (
    submitForApproval: boolean,
    completeImmediately = false
  ) => {
    if (!organization) return;
    if (transferType === 'inter_branch' && !interBranchAllowed) {
      notify(
        'error',
        'Plan Upgrade Required',
        'Inter-branch stock transfers require the Professional plan or higher.'
      );
      return;
    }
    const effectiveDestBranch =
      transferType === 'intra_branch' ? sourceBranchId : destinationBranchId;

    if (!clientValidation.valid) {
      notify('error', 'Validation Failed', clientValidation.errors[0]);
      return;
    }

    const srcLocObj = sourceLocationId ? locationsById.get(sourceLocationId) : undefined;
    const dstLocObj = destinationLocationId ? locationsById.get(destinationLocationId) : undefined;

    if (userProfile && srcLocObj && !hasLocationPermission(userProfile, userRole, srcLocObj, 'transfer')) {
      notify(
        'error',
        'Location Access Denied',
        `You do not have transfer permission for "${srcLocObj.name}".`
      );
      return;
    }

    const isDirectIntra = transferType === 'intra_branch' && completeImmediately;
    setSubmitting(true);
    try {
      await createStockTransfer({
        organizationId: organization.organizationId,
        transferType,
        sourceBranchId,
        destinationBranchId: effectiveDestBranch,
        sourceLocationId: sourceLocationId || undefined,
        destinationLocationId: destinationLocationId || undefined,
        sourceLocationCode: srcLocObj?.code,
        destinationLocationCode: dstLocObj?.code,
        sourceLocation: srcLocObj?.name || sourceLocation.trim() || undefined,
        destinationLocation: dstLocObj?.name || destinationLocation.trim() || undefined,
        dispatchCarrier: isDirectIntra ? undefined : dispatchCarrier.trim() || undefined,
        transferDate: transferDate || undefined,
        expectedArrivalDate: isDirectIntra ? undefined : expectedArrivalDate || undefined,
        estimatedArrival: isDirectIntra
          ? undefined
          : estimatedArrival.trim() || expectedArrivalDate || undefined,
        notes: notes.trim() || undefined,
        idempotencyKey: idempotencyKey || undefined,
        submitForApproval,
        completeImmediately: isDirectIntra,
        items: lines.map((line) => {
          const invBin = inventoryRecordMap.get(
            `${sourceBranchId}_${line.productId}`
          )?.storageLocation;
          return {
            productId: line.productId,
            productName: line.productName,
            unitCode: line.unitCode,
            unitName: line.unitName,
            conversionFactor: line.conversionFactor,
            requestedQuantity: roundStockQty(line.requestedQuantity),
            sourceLocationId: sourceLocationId || undefined,
            destinationLocationId: destinationLocationId || undefined,
            sourceLocation: srcLocObj?.name || invBin || sourceLocation.trim() || undefined,
            destinationLocation: dstLocObj?.name || destinationLocation.trim() || undefined,
          };
        }),
      });
      notify(
        'success',
        isDirectIntra
          ? 'Internal Transfer Completed'
          : submitForApproval
            ? 'Transfer Submitted'
            : 'Transfer Draft Saved',
        isDirectIntra
          ? `Stock moved directly from ${srcLocObj?.name || 'source'} to ${dstLocObj?.name || 'destination'}.`
          : transferType === 'intra_branch'
            ? 'Internal location transfer recorded.'
            : 'Inter-branch stock transfer recorded.'
      );
      setCreateOpen(false);
    } catch (err) {
      notify(
        'error',
        'Create Failed',
        err instanceof Error ? err.message : 'Unable to create transfer.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const openInspectModal = async (trf: StockTransfer, startReceive = false) => {
    if (!organization) return;
    setSelectedTransferId(trf.transferId);
    setActiveTransfer(trf);
    setReceiveMode(startReceive);
    setDiscrepancyNotes('');

    const dstBranchLocs = activeInventoryLocations.filter(
      (l) => l.branchId === trf.destinationBranchId
    );
    const matchedDstLoc =
      (trf.destinationLocationId && locationsById.get(trf.destinationLocationId)) ||
      dstBranchLocs[0] ||
      null;
    setReceiveDestLocationId(matchedDstLoc?.locationId || trf.destinationLocationId || '');
    const dstZones = getBranchStorageLocations(branchesById.get(trf.destinationBranchId));
    const defaultDestLoc =
      matchedDstLoc?.name || trf.destinationLocation || dstZones[0] || '';
    setReceiveDestLocation(defaultDestLoc);

    try {
      const items = await fetchTransferItems(trf.transferId, organization.organizationId);
      setTransferItems(items);
      setTransferItemsByTransferId((prev) => ({ ...prev, [trf.transferId]: items }));
      setActiveTransferItemId(items[0]?.itemId || null);
      const nextInputs: Record<
        string,
        {
          receivedQuantity: number;
          damagedQuantity: number;
          missingQuantity: number;
          destinationLocation: string;
        }
      > = {};
      for (const it of items) {
        const remaining = Math.max(
          0,
          roundStockQty(
            it.requestedQuantity -
              (it.receivedQuantity || 0) -
              (it.damagedQuantity || 0) -
              (it.missingQuantity || 0)
          )
        );
        nextInputs[it.itemId] = {
          receivedQuantity: remaining,
          damagedQuantity: 0,
          missingQuantity: 0,
          destinationLocation: it.destinationLocation || defaultDestLoc,
        };
      }
      setReceiptInputs(nextInputs);
    } catch (err) {
      notify('error', 'Load Error', err instanceof Error ? err.message : 'Failed to load items.');
    }
  };

  const openLocationModal = (
    trf: StockTransfer,
    mode: 'dispatch' | 'update_location'
  ) => {
    setSelectedTransferId(trf.transferId);
    const srcZones = getBranchStorageLocations(branchesById.get(trf.sourceBranchId));
    const dstZones = getBranchStorageLocations(branchesById.get(trf.destinationBranchId));
    const srcLabel =
      (trf.sourceLocationId && locationsById.get(trf.sourceLocationId)?.name) ||
      trf.sourceLocation ||
      srcZones[0] ||
      '';
    const dstLabel =
      (trf.destinationLocationId && locationsById.get(trf.destinationLocationId)?.name) ||
      trf.destinationLocation ||
      dstZones[0] ||
      '';

    setLocationModalTransfer(trf);
    setLocationModalMode(mode);
    setLocFormSource(srcLabel);
    setLocFormDest(dstLabel);
    setLocFormTransit(
      trf.currentTransitLocation ||
        (mode === 'dispatch'
          ? `Dispatched from ${srcLabel || branchNameMap.get(trf.sourceBranchId) || trf.sourceBranchId}`
          : '')
    );
    setLocFormCarrier(trf.dispatchCarrier || '');
    setLocFormEta(trf.estimatedArrival || trf.expectedArrivalDate || '');
    setLocFormNotes(trf.notes || '');
  };

  const handleSaveLocationOrDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !locationModalTransfer) return;
    setSubmitting(true);
    try {
      await transitionStockTransfer({
        transferId: locationModalTransfer.transferId,
        organizationId: organization.organizationId,
        action: locationModalMode,
        sourceLocation: locFormSource.trim() || undefined,
        destinationLocation: locFormDest.trim() || undefined,
        currentTransitLocation: locFormTransit.trim() || undefined,
        dispatchCarrier: locFormCarrier.trim() || undefined,
        estimatedArrival: locFormEta.trim() || undefined,
        notes: locFormNotes.trim() || undefined,
      });
      notify(
        'success',
        locationModalMode === 'dispatch' ? 'Transfer Dispatched' : 'Transit Location Updated',
        locationModalMode === 'dispatch'
          ? `${locationModalTransfer.transferNumber} dispatched and source inventory moved to in-transit.`
          : `Updated transit checkpoint for ${locationModalTransfer.transferNumber}.`
      );
      setLocationModalTransfer(null);
    } catch (err) {
      notify(
        'error',
        locationModalMode === 'dispatch' ? 'Dispatch Failed' : 'Update Failed',
        err instanceof Error ? err.message : 'Unable to save transfer location update.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransition = async (
    trf: StockTransfer,
    action: 'submit' | 'approve' | 'reject' | 'cancel' | 'complete_intra',
    rejectionReasonText?: string
  ) => {
    if (!organization) return;
    if (action === 'reject' && !rejectionReasonText?.trim()) {
      setRejectModalTransfer(trf);
      setRejectReason('');
      return;
    }
    setSubmitting(true);
    try {
      await transitionStockTransfer({
        transferId: trf.transferId,
        organizationId: organization.organizationId,
        action,
        rejectionReason: rejectionReasonText?.trim() || undefined,
      });
      notify(
        'success',
        action === 'complete_intra' ? 'Internal Transfer Completed' : 'Transfer Updated',
        action === 'complete_intra'
          ? `${trf.transferNumber} completed and stock moved directly between locations.`
          : `${trf.transferNumber} action: ${action}`
      );
      setActiveTransfer(null);
      setRejectModalTransfer(null);
    } catch (err) {
      notify('error', 'Transfer Failed', err instanceof Error ? err.message : 'Transition error.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeTransfer) return;

    const dstLocObj = receiveDestLocationId
      ? locationsById.get(receiveDestLocationId)
      : activeTransfer.destinationLocationId
        ? locationsById.get(activeTransfer.destinationLocationId)
        : undefined;

    if (userProfile && dstLocObj && !hasLocationPermission(userProfile, userRole, dstLocObj, 'receive')) {
      notify(
        'error',
        'Location Permission Denied',
        `You do not have permission to receive inventory into "${dstLocObj.name}".`
      );
      return;
    }

    let totalNow = 0;
    for (const it of transferItems) {
      const remaining = Math.max(
        0,
        roundStockQty(
          it.requestedQuantity -
            (it.receivedQuantity || 0) -
            (it.damagedQuantity || 0) -
            (it.missingQuantity || 0)
        )
      );
      const rec = receiptInputs[it.itemId] || {
        receivedQuantity: 0,
        damagedQuantity: 0,
        missingQuantity: 0,
        destinationLocation: receiveDestLocation,
      };
      if (rec.receivedQuantity < 0 || rec.damagedQuantity < 0 || rec.missingQuantity < 0) {
        notify('error', 'Invalid Quantities', 'Quantities cannot be negative.');
        return;
      }
      if (
        roundStockQty(rec.receivedQuantity + rec.damagedQuantity + rec.missingQuantity) >
        roundStockQty(remaining + 0.0001)
      ) {
        notify(
          'error',
          'Quantity Exceeds Remaining',
          `${it.productName}: received + damaged + missing cannot exceed remaining quantity (${remaining}).`
        );
        return;
      }
      totalNow += rec.receivedQuantity + rec.damagedQuantity + rec.missingQuantity;
    }
    if (totalNow <= 0) {
      notify(
        'error',
        'No Quantities Entered',
        'Enter at least one received, damaged, or missing quantity to confirm receipt.'
      );
      return;
    }

    setSubmitting(true);
    try {
      await transitionStockTransfer({
        transferId: activeTransfer.transferId,
        organizationId: organization.organizationId,
        action: 'receive',
        destinationLocationId: receiveDestLocationId || undefined,
        destinationLocation: dstLocObj?.name || receiveDestLocation.trim() || undefined,
        discrepancyNotes: discrepancyNotes.trim() || undefined,
        receipts: transferItems.map((it) => {
          const remaining = Math.max(
            0,
            roundStockQty(
              it.requestedQuantity -
                (it.receivedQuantity || 0) -
                (it.damagedQuantity || 0) -
                (it.missingQuantity || 0)
            )
          );
          return {
            itemId: it.itemId,
            receivedQuantity: receiptInputs[it.itemId]?.receivedQuantity ?? remaining,
            damagedQuantity: receiptInputs[it.itemId]?.damagedQuantity ?? 0,
            missingQuantity: receiptInputs[it.itemId]?.missingQuantity ?? 0,
            destinationLocation:
              receiptInputs[it.itemId]?.destinationLocation?.trim() ||
              dstLocObj?.name ||
              receiveDestLocation.trim() ||
              undefined,
          };
        }),
      });
      notify(
        'success',
        'Transfer Receipt Recorded',
        `Destination stock updated and reconciled for ${activeTransfer.transferNumber}.`
      );
      setActiveTransfer(null);
      setTransferItemsByTransferId((prev) => {
        const copy = { ...prev };
        delete copy[activeTransfer.transferId];
        return copy;
      });
    } catch (err) {
      notify(
        'error',
        'Receive Failed',
        err instanceof Error ? err.message : 'Unable to receive transfer.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolveDiscrepancy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !discrepancyModalTransfer) return;
    setSubmitting(true);
    try {
      await resolveTransferDiscrepancy({
        transferId: discrepancyModalTransfer.transferId,
        organizationId: organization.organizationId,
        action: discrepancyAction,
        notes: discrepancyResolveNotes.trim() || undefined,
      });
      notify(
        'success',
        'Discrepancy Resolved',
        `${discrepancyModalTransfer.transferNumber} variance resolved (${discrepancyAction.replace(/_/g, ' ')}).`
      );
      setDiscrepancyModalTransfer(null);
      setDiscrepancyResolveNotes('');
    } catch (err) {
      notify(
        'error',
        'Resolution Failed',
        err instanceof Error ? err.message : 'Unable to resolve discrepancy.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenWaybill = async (trf: StockTransfer, loadedItems?: TransferItem[]) => {
    if (!organization) return;
    setSelectedTransferId(trf.transferId);
    try {
      const items =
        loadedItems || (await fetchTransferItems(trf.transferId, organization.organizationId));
      const route = buildTransferRouteSummary(trf, branchesById);
      const tType = resolveTransferType(trf);
      const srcLocName = resolveSourceLocationLabel(trf);
      const dstLocName = resolveDestinationLocationLabel(trf);

      setWaybillDoc({
        kind: 'report',
        title: `${tType === 'intra_branch' ? 'Internal Location Transfer' : 'Stock Transfer'} Waybill — ${trf.transferNumber}`,
        subtitle: `${srcLocName} → ${dstLocName} · ${formatDateTime(trf.createdAt)}`,
        organizationName: organization.businessName,
        branchLabel: `${route.originBranchLabel} (${route.originAddress})`,
        summaryItems: [
          {
            label: 'Transfer Type',
            value: tType === 'intra_branch' ? 'Intra-Branch (Internal)' : 'Inter-Branch',
          },
          {
            label: 'Origin Location',
            value: `${route.originBranchLabel} · ${srcLocName}`,
          },
          {
            label: 'Destination Location',
            value: `${route.destinationBranchLabel} · ${dstLocName}`,
          },
          {
            label: 'Carrier / ETA',
            value: `${route.carrier} · ETA: ${trf.expectedArrivalDate || route.eta}`,
          },
        ],
        tableData: {
          filename: `transfer_waybill_${trf.transferNumber}`,
          headers: [
            'Product',
            'Origin Location',
            'Destination Location',
            'Requested',
            'Received',
            'Damaged',
            'Missing',
          ],
          rows: items.map((it) => [
            it.productName,
            it.sourceLocation || srcLocName,
            it.destinationLocation || dstLocName,
            `${it.requestedQuantity} ${it.unitCode || ''}`.trim(),
            `${it.receivedQuantity} ${it.unitCode || ''}`.trim(),
            `${it.damagedQuantity} ${it.unitCode || ''}`.trim(),
            `${it.missingQuantity || 0} ${it.unitCode || ''}`.trim(),
          ]),
          footerNote: `Origin: ${route.originAddress} | Destination: ${route.destinationAddress}${trf.notes ? ` | Notes: ${trf.notes}` : ''}`,
        },
      });
      setWaybillOpen(true);
    } catch (err) {
      notify(
        'error',
        'Waybill Error',
        err instanceof Error ? err.message : 'Unable to load transfer items for waybill.'
      );
    }
  };

  const statusBadgeTone = (
    status: StockTransfer['status']
  ): 'success' | 'blue' | 'warning' | 'danger' | 'neutral' => {
    switch (status) {
      case 'received':
      case 'completed':
        return 'success';
      case 'dispatched':
      case 'in_transit':
      case 'approved':
        return 'blue';
      case 'pending_approval':
      case 'partially_received':
        return 'warning';
      case 'rejected':
      case 'cancelled':
        return 'danger';
      default:
        return 'neutral';
    }
  };

  const activeRouteSummary = useMemo(
    () => (activeTransfer ? buildTransferRouteSummary(activeTransfer, branchesById) : null),
    [activeTransfer, branchesById]
  );

  const tabItems: Array<{ id: TransfersViewTab; label: string; count?: number }> = [
    { id: 'all', label: 'All Transfers', count: transferStats.total },
    { id: 'intra_branch', label: 'Intra-Branch (Internal)', count: transferStats.intraCount },
    {
      id: 'inter_branch',
      label: 'Inter-Branch',
      count: transferStats.total - transferStats.intraCount,
    },
    { id: 'pending_approval', label: 'Pending Approval' },
    { id: 'in_transit', label: 'Stock In Transit', count: transferStats.inTransit },
    { id: 'discrepancies', label: 'Discrepancies', count: transferStats.discrepancies },
    { id: 'completed', label: 'Completed', count: transferStats.completed },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Inventory & Logistics"
        title="Stock Transfers & In-Transit Tracking"
        subtitle="Move stock cleanly between warehouses inside a branch or across branches with atomic inventory & in-transit accounting."
        icon={<ArrowLeftRight className="w-5 h-5" />}
        actions={
          canTransfer ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openCreateModal('intra_branch')}
                title={
                  !hasIntraLocations
                    ? 'Set up a second internal location inside your branch to transfer stock internally.'
                    : !hasIntraProducts
                      ? 'Add at least one active inventory-tracked product to start an internal transfer.'
                      : 'Move stock between internal locations inside the same branch'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0"
              >
                <Warehouse className="w-3.5 h-3.5" />
                Internal Location Transfer
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('inter_branch')}
                disabled={!canCreateInter}
                title={
                  !canInterTransfer
                    ? 'Requires inter-branch stock transfer permission.'
                    : !interBranchAllowed
                      ? 'Inter-branch transfers require the Professional plan or higher.'
                      : !hasTwoActiveBranches
                        ? 'Add at least two active branches to enable inter-branch transfers.'
                        : !hasInterProducts
                          ? 'Add at least one active branch-transferable product to enable inter-branch transfers.'
                          : 'Transfer stock from one branch to another'
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {!interBranchAllowed ? (
                  <Lock className="w-3.5 h-3.5" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                Inter-Branch Transfer
              </button>
            </div>
          ) : undefined
        }
      />

      {!canCreateIntra && canTransfer && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/70 rounded-xl p-3.5 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            {!hasIntraLocations ? (
              <p>
                <strong>Internal location transfers are included on your plan.</strong> Add a second internal location inside your branch (e.g. Sales Floor, Stockroom, Bar, or Kitchen) to transfer stock within the same branch.
              </p>
            ) : !hasIntraProducts ? (
              <p>
                <strong>Products required:</strong> Add at least one active inventory-tracked product assigned to a branch with two or more internal locations.
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {!hasIntraLocations && canManageLocations && (
              <button
                type="button"
                onClick={() => openQuickLocationModal(activeBranchId || authorizedActiveBranches[0]?.branchId)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Internal Location
              </button>
            )}
            {!hasIntraLocations && (
              <Link
                to="/locations"
                className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Manage Locations
              </Link>
            )}
            {hasIntraLocations && !hasIntraProducts && (
              <Link
                to="/products"
                className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Add Products
              </Link>
            )}
          </div>
        </div>
      )}

      {!interBranchAllowed && (
        <div className="bg-slate-50 dark:bg-slate-900/50 border border-[#E2E8F0] dark:border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>
              <strong>Inter-branch transfers</strong> between separate branches require the Professional plan or higher. Internal transfers between locations inside your branch are fully available on your current plan.
            </span>
          </p>
          <Link
            to="/billing"
            className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
          >
            Upgrade Plan
          </Link>
        </div>
      )}

      {interBranchAllowed && !canCreateInter && canInterTransfer && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/70 rounded-xl p-3 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
          <p>
            {!hasTwoActiveBranches ? (
              <>
                <strong>Inter-branch transfers:</strong> Add at least two active branches to move stock between branches.
              </>
            ) : (
              <>
                <strong>Inter-branch transfers:</strong> Add at least one active product with branch transfers enabled.
              </>
            )}
          </p>
          <Link
            to={!hasTwoActiveBranches ? '/branches' : '/products'}
            className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
          >
            {!hasTwoActiveBranches ? 'Manage Branches' : 'Add Products'}
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          title="Total Transfers"
          value={transferStats.total}
          icon={<ArrowLeftRight className="w-4 h-4" />}
          iconTone="navy"
          subtitle={`${transferStats.intraCount} internal · ${transferStats.total - transferStats.intraCount} inter-branch`}
        />
        <KpiCard
          title="Pending / Staged"
          value={transferStats.awaitingDispatch}
          icon={<Send className="w-4 h-4" />}
          iconTone="warning"
          subtitle="Draft, awaiting approval, or staged"
        />
        <KpiCard
          title="In Transit"
          value={transferStats.inTransit}
          icon={<Truck className="w-4 h-4" />}
          iconTone="blue"
          subtitle={`${transferStats.discrepancies} with open discrepancies`}
        />
        <KpiCard
          title="Completed Receipts"
          value={transferStats.completed}
          icon={<PackageCheck className="w-4 h-4" />}
          iconTone="success"
          subtitle="Verified into destination location"
        />
      </div>

      {/* View Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-2">
        {tabItems.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'bg-[#F5F7FB] dark:bg-[#0B1320] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Location & Route Filter Toolbar */}
      <div className="api-glass-card p-3.5 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2">
          <div className="lg:col-span-4 relative">
            <Search className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search transfer #, product, location, carrier..."
              className="w-full pl-8 pr-3 py-2 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 rounded-xl focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#172033]"
            />
          </div>

          <div className="lg:col-span-2">
            <select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setLocationFilter('all');
                if (e.target.value === 'all') setDirectionFilter('all');
              }}
              className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Branches</option>
              {branches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.branchCode} · {b.branchName}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Warehouses / Locations</option>
              {filterLocationOptions.map((loc) => (
                <option key={loc.locationId} value={loc.locationId}>
                  {loc.code} · {loc.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={directionFilter}
              disabled={branchFilter === 'all'}
              onChange={(e) => setDirectionFilter(e.target.value as TransferDirectionFilter)}
              className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:opacity-50 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Routes</option>
              <option value="outbound">Outbound From</option>
              <option value="inbound">Inbound To</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="pending_approval">Pending Approval</option>
              <option value="approved">Approved</option>
              <option value="in_transit">In Transit</option>
              <option value="dispatched">Dispatched</option>
              <option value="partially_received">Partially Received</option>
              <option value="received">Received</option>
              <option value="completed">Completed</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
          <span>
            {activeTab === 'in_transit' ? (
              <>
                Showing <strong className="font-mono text-[#172033] dark:text-slate-200">{inTransitRows.length}</strong>{' '}
                product line(s) currently in transit
              </>
            ) : activeTab === 'discrepancies' ? (
              <>
                Showing <strong className="font-mono text-[#172033] dark:text-slate-200">{discrepancyTransfers.length}</strong>{' '}
                transfer(s) with open variances
              </>
            ) : (
              <>
                Showing <strong className="font-mono text-[#172033] dark:text-slate-200">{filteredTransfers.length}</strong>{' '}
                of <strong className="font-mono text-[#172033] dark:text-slate-200">{stockTransfers.length}</strong>{' '}
                transfer(s)
              </>
            )}
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              Reset Location Filters
            </button>
          )}
        </div>
      </div>

      {/* Stock In Transit View */}
      {activeTab === 'in_transit' ? (
        <div className="api-glass-card overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] dark:border-slate-800 api-glass-header-strip text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <th className="py-3 px-4">Transfer # &amp; Type</th>
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Source &rarr; Destination</th>
                  <th className="py-3 px-4 text-right">Dispatched</th>
                  <th className="py-3 px-4 text-right">Received</th>
                  <th className="py-3 px-4 text-right">In Transit</th>
                  <th className="py-3 px-4">ETA &amp; Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                {loadingTransitItems && inTransitRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-500 dark:text-slate-400">
                      Loading in-transit inventory ledger...
                    </td>
                  </tr>
                ) : inTransitRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-500 dark:text-slate-400">
                      <Truck className="w-8 h-8 mx-auto text-[#2563EB] dark:text-blue-400 mb-2" />
                      No stock is currently in transit for the selected filters.
                    </td>
                  </tr>
                ) : (
                  inTransitRows.map((row) => {
                    const trf = stockTransfers.find((t) => t.transferId === row.transferId);
                    return (
                      <tr key={`${row.transferId}_${row.productId}`} className="align-middle">
                        <td className="py-3 px-4">
                          <p className="font-mono font-semibold text-[#172033] dark:text-slate-100">
                            {row.transferNumber}
                          </p>
                          <StatusBadge
                            tone={row.transferType === 'intra_branch' ? 'teal' : 'blue'}
                            className="mt-1"
                          >
                            {row.transferType === 'intra_branch' ? 'Internal' : 'Inter-Branch'}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#172033] dark:text-slate-100">
                          {row.productName}
                        </td>
                        <td className="py-3 px-4">
                          <p className="text-slate-700 dark:text-slate-200 font-medium">
                            {row.sourceLocationName} &rarr; {row.destinationLocationName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {row.branchName}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300">
                          {row.dispatchedEnteredQty} {row.unitCode}
                          <span className="block text-[10px] text-slate-500">
                            ({row.dispatchedBaseQty} base)
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-emerald-700 dark:text-emerald-400">
                          {row.receivedBaseQty}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-[#2563EB] dark:text-blue-400">
                          {row.inTransitBaseQty}
                          {(row.damagedQty > 0 || row.missingQty > 0) && (
                            <span className="block text-[10px] text-amber-600 dark:text-amber-400 font-normal">
                              dmg {row.damagedQty} / miss {row.missingQty}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={statusBadgeTone(row.status)} className="capitalize">
                            {row.status.replace('_', ' ')}
                          </StatusBadge>
                          {row.expectedArrivalDate && (
                            <p className="text-[11px] text-slate-500 font-mono mt-1">
                              ETA: {row.expectedArrivalDate}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {trf && canTransfer && canAccessBranch(trf.destinationBranchId) && (
                            <button
                              type="button"
                              onClick={() => void openInspectModal(trf, true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                            >
                              <PackageCheck className="w-3.5 h-3.5" />
                              Receive
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {inTransitRows.map((row) => {
              const trf = stockTransfers.find((t) => t.transferId === row.transferId);
              return (
                <div key={`${row.transferId}_${row.productId}`} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono font-bold text-[#172033] dark:text-white">{row.transferNumber}</p>
                      <p className="font-semibold text-slate-600 dark:text-slate-300 truncate">{row.productName}</p>
                    </div>
                    <StatusBadge tone={statusBadgeTone(row.status)} className="capitalize">{row.status.replace('_', ' ')}</StatusBadge>
                  </div>
                  <p className="text-[11px] text-slate-500">{row.sourceLocationName} → {row.destinationLocationName}</p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#2563EB]">{row.inTransitBaseQty} in transit</span>
                    {trf && canTransfer && canAccessBranch(trf.destinationBranchId) && (
                      <button type="button" onClick={() => void openInspectModal(trf, true)} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold">
                        Receive
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : activeTab === 'discrepancies' ? (
        /* Open Discrepancies View */
        <div className="api-glass-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] dark:border-slate-800 api-glass-header-strip text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <th className="py-3 px-4">Transfer #</th>
                  <th className="py-3 px-4">Route</th>
                  <th className="py-3 px-4">Discrepancy Notes</th>
                  <th className="py-3 px-4">Item Variances</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
                {discrepancyTransfers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500 dark:text-slate-400">
                      <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-600 dark:text-emerald-400 mb-2" />
                      All transfers are reconciled with no open stock discrepancies.
                    </td>
                  </tr>
                ) : (
                  discrepancyTransfers.map((trf) => {
                    const items = transferItemsByTransferId[trf.transferId] || [];
                    const variances = items.filter(
                      (it) =>
                        (it.damagedQuantity || 0) > 0 ||
                        (it.missingQuantity || 0) > 0 ||
                        it.requestedQuantity - (it.receivedQuantity || 0) > 0.0001
                    );
                    return (
                      <tr key={trf.transferId} className="align-top">
                        <td className="py-3 px-4">
                          <p className="font-mono font-semibold text-[#172033] dark:text-slate-100">
                            {trf.transferNumber}
                          </p>
                          <p className="text-[11px] text-slate-500 font-mono">
                            {formatDateTime(trf.createdAt)}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#172033] dark:text-slate-100">
                            {resolveSourceLocationLabel(trf)} &rarr;{' '}
                            {resolveDestinationLocationLabel(trf)}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {branchNameMap.get(trf.sourceBranchId)}
                            {trf.sourceBranchId !== trf.destinationBranchId
                              ? ` → ${branchNameMap.get(trf.destinationBranchId)}`
                              : ' (Intra-Branch)'}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300 max-w-xs">
                          {trf.discrepancyNotes || trf.notes || 'Short / damaged delivery reported'}
                        </td>
                        <td className="py-3 px-4">
                          {variances.length === 0 ? (
                            <span className="text-slate-400">Open transfer inspect to view</span>
                          ) : (
                            <ul className="space-y-0.5">
                              {variances.map((it) => (
                                <li key={it.itemId} className="font-mono text-[11px]">
                                  {it.productName}: req {it.requestedQuantity}, rec{' '}
                                  {it.receivedQuantity}
                                  {it.damagedQuantity ? `, dmg ${it.damagedQuantity}` : ''}
                                  {it.missingQuantity ? `, miss ${it.missingQuantity}` : ''}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone="warning" className="capitalize">
                            {trf.status.replace('_', ' ')}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-4 text-right space-x-1.5">
                          <button
                            type="button"
                            onClick={() => void openInspectModal(trf, false)}
                            className="api-pill-btn px-2.5 py-1 text-xs font-semibold"
                          >
                            Inspect
                          </button>
                          {(canApprove || canTransfer) && (
                            <button
                              type="button"
                              onClick={() => {
                                setDiscrepancyModalTransfer(trf);
                                setDiscrepancyAction('accept_variance');
                                setDiscrepancyResolveNotes('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              Resolve Variance
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Transfers Table */
        <div className="api-glass-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] dark:border-slate-800 api-glass-header-strip text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <th className="py-3 px-4">Transfer # &amp; Type</th>
                  <th className="py-3 px-4">Origin Location</th>
                  <th className="py-3 px-4">Transit &amp; Carrier</th>
                  <th className="py-3 px-4">Destination Location</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-sm">
                {filteredTransfers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500 dark:text-slate-400">
                      <ArrowLeftRight className="w-8 h-8 mx-auto text-[#0D9488] dark:text-teal-400 mb-2" />
                      No stock transfers match the selected filters.
                    </td>
                  </tr>
                ) : (
                  paginatedTransfers.map((trf) => {
                    const route = buildTransferRouteSummary(trf, branchesById);
                    const tType = resolveTransferType(trf);
                    const srcLocLabel = resolveSourceLocationLabel(trf);
                    const dstLocLabel = resolveDestinationLocationLabel(trf);
                    const isRowActive =
                      activeTransfer?.transferId === trf.transferId ||
                      locationModalTransfer?.transferId === trf.transferId ||
                      selectedTransferId === trf.transferId;
                    return (
                      <tr
                        key={trf.transferId}
                        data-active={isRowActive ? 'true' : undefined}
                        aria-selected={isRowActive}
                        onClick={() => setSelectedTransferId(trf.transferId)}
                        className="cursor-pointer transition-colors align-top"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="font-mono font-semibold text-[#172033] dark:text-slate-100">
                              {trf.transferNumber}
                            </p>
                            <StatusBadge tone={tType === 'intra_branch' ? 'teal' : 'blue'}>
                              {tType === 'intra_branch' ? 'Internal' : 'Inter-Branch'}
                            </StatusBadge>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                            {trf.transferDate || formatDateTime(trf.createdAt)}
                          </p>
                          {trf.rejectionReason && trf.status === 'rejected' && (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 truncate max-w-[200px] mt-0.5">
                              Rejected: {trf.rejectionReason}
                            </p>
                          )}
                          {trf.notes && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px] mt-0.5">
                              {trf.notes}
                            </p>
                          )}
                        </td>

                        <td className="py-3 px-4">
                          <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                            {srcLocLabel}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {route.originBranchLabel}
                          </p>
                        </td>

                        <td className="py-3 px-4 max-w-[240px]">
                          {tType === 'intra_branch' &&
                          !['dispatched', 'in_transit', 'partially_received'].includes(trf.status) ? (
                            <div>
                              <p className="text-xs font-medium text-teal-700 dark:text-teal-300 flex items-center gap-1">
                                <Warehouse className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {trf.status === 'completed' || trf.status === 'received'
                                    ? 'Direct internal move'
                                    : 'Direct move · No transit required'}
                                </span>
                              </p>
                            </div>
                          ) : (
                            <>
                              <p className="text-xs font-medium text-slate-800 dark:text-slate-200 flex items-start gap-1">
                                <MapPin className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
                                <span>{route.transitCheckpoint}</span>
                              </p>
                              {(trf.dispatchCarrier ||
                                trf.expectedArrivalDate ||
                                trf.estimatedArrival) && (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                                  {trf.dispatchCarrier ? `Carrier: ${trf.dispatchCarrier}` : ''}
                                  {trf.dispatchCarrier &&
                                  (trf.expectedArrivalDate || trf.estimatedArrival)
                                    ? ' · '
                                    : ''}
                                  {trf.expectedArrivalDate || trf.estimatedArrival
                                    ? `ETA: ${trf.expectedArrivalDate || trf.estimatedArrival}`
                                    : ''}
                                </p>
                              )}
                            </>
                          )}
                        </td>

                        <td className="py-3 px-4">
                          <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                            {dstLocLabel}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {route.destinationBranchLabel}
                          </p>
                        </td>

                        <td className="py-3 px-4">
                          <StatusBadge tone={statusBadgeTone(trf.status)} className="capitalize">
                            {trf.status.replace('_', ' ')}
                          </StatusBadge>
                          {trf.discrepancyStatus === 'open' && (
                            <span className="block mt-1 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                              Open Variance
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void openInspectModal(trf, false);
                              }}
                              className="api-pill-btn p-1.5"
                              title="Inspect transfer items & route"
                            >
                              <Eye className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleOpenWaybill(trf);
                              }}
                              className="api-pill-btn p-1.5"
                              title="Print transfer waybill / manifest"
                            >
                              <Printer className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                            </button>
                            {tType === 'intra_branch' &&
                              (trf.status === 'draft' ||
                                trf.status === 'pending_approval' ||
                                trf.status === 'approved') &&
                              canTransfer &&
                              canAccessBranch(trf.sourceBranchId) && (
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleTransition(trf, 'complete_intra');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-semibold shadow-sm shadow-emerald-600/20 whitespace-nowrap"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Complete Transfer
                                </button>
                              )}
                            {tType !== 'intra_branch' && trf.status === 'draft' && canTransfer && (
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleTransition(trf, 'submit');
                                }}
                                className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/20 whitespace-nowrap"
                              >
                                Submit
                              </button>
                            )}
                            {tType !== 'intra_branch' && trf.status === 'pending_approval' && canApprove && (
                              <>
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleTransition(trf, 'approve');
                                  }}
                                  className="p-1.5 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-600 text-white hover:from-emerald-700 hover:to-teal-700 shadow-sm shadow-emerald-600/20"
                                  title="Approve"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 enterprise-swing" />
                                </button>
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRejectModalTransfer(trf);
                                    setRejectReason('');
                                  }}
                                  className="p-1.5 rounded-xl bg-gradient-to-br from-rose-600 to-red-600 text-white hover:from-rose-700 hover:to-red-700 shadow-sm shadow-rose-600/20"
                                  title="Reject"
                                >
                                  <XCircle className="w-3.5 h-3.5 enterprise-swing" />
                                </button>
                              </>
                            )}
                            {tType !== 'intra_branch' &&
                              trf.status === 'approved' &&
                              canTransfer &&
                              canAccessBranch(trf.sourceBranchId) && (
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openLocationModal(trf, 'dispatch');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/20 whitespace-nowrap"
                                >
                                  <Send className="w-3 h-3 enterprise-swing" />
                                  Dispatch
                                </button>
                              )}
                            {(trf.status === 'dispatched' ||
                              trf.status === 'in_transit' ||
                              trf.status === 'partially_received') &&
                              canTransfer && (
                                <>
                                  {tType !== 'intra_branch' && (
                                    <button
                                      type="button"
                                      disabled={submitting}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openLocationModal(trf, 'update_location');
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-xs font-semibold whitespace-nowrap"
                                      title="Update live transit checkpoint & carrier"
                                    >
                                      <Navigation className="w-3 h-3 text-sky-600 dark:text-sky-400 enterprise-swing" />
                                      Track
                                    </button>
                                  )}
                                  {canAccessBranch(trf.destinationBranchId) && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void openInspectModal(trf, true);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-semibold shadow-sm shadow-emerald-600/20 whitespace-nowrap"
                                    >
                                      <PackageCheck className="w-3.5 h-3.5 enterprise-swing" />
                                      Receive
                                    </button>
                                  )}
                                </>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={page}
            pageSize={pageSize}
            totalItems={filteredTransfers.length}
            onPageChange={setPage}
          />
        </div>
      )}

      {/* Create Transfer Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-4xl w-full p-6 shadow-2xl max-h-[92vh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3.5 mb-4">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
                  <ArrowLeftRight className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-[#172033] dark:text-white">
                    {transferType === 'intra_branch'
                      ? 'Create Internal Location Transfer (Intra-Branch)'
                      : 'Create Inter-Branch Stock Transfer'}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {transferType === 'intra_branch'
                      ? 'Move inventory between warehouses, cold rooms, or retail stores inside the same branch.'
                      : 'Transfer stock from a location in one branch to a receiving location in another branch.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Transfer Type Switcher */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4">
              <button
                type="button"
                disabled={!hasIntraLocations}
                onClick={() => handleTransferTypeChange('intra_branch')}
                className={`p-3 rounded-xl border text-left transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                  transferType === 'intra_branch'
                    ? 'border-[#0D9488] bg-teal-50/70 dark:bg-teal-950/30 ring-1 ring-[#0D9488]'
                    : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold text-[#172033] dark:text-white">
                  <Warehouse className="w-4 h-4 text-[#0D9488] dark:text-teal-400" />
                  Intra-Branch (Internal Location Transfer)
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  {hasIntraLocations
                    ? 'Same branch — moves stock directly without transit or carrier tracking.'
                    : 'Add at least two active locations in a branch to enable internal transfers.'}
                </p>
              </button>

              <button
                type="button"
                disabled={!canInterTransfer || !interBranchAllowed || !hasTwoActiveBranches}
                onClick={() => handleTransferTypeChange('inter_branch')}
                className={`p-3 rounded-xl border text-left transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                  transferType === 'inter_branch'
                    ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-[#2563EB]'
                    : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#172033] dark:text-white">
                  <span className="inline-flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                    Inter-Branch Transfer
                  </span>
                  {!interBranchAllowed && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      <Lock className="w-3 h-3" />
                      Professional+
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  {!interBranchAllowed
                    ? 'Upgrade to Professional or higher to transfer stock between different branches.'
                    : !hasTwoActiveBranches
                      ? 'Add at least two active branches to transfer stock between branches.'
                      : 'Between two distinct branches — tracked via warehouse & transit checkpoints.'}
                </p>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              {/* Origin Card */}
              <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 bg-[#F5F7FB] dark:bg-[#0B1320] space-y-2.5">
                <p className="text-xs font-semibold text-[#172033] dark:text-slate-200">
                  Origin (Source Branch &amp; Location)
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {transferType === 'intra_branch' ? 'Branch *' : 'Source Branch *'}
                  </label>
                  <select
                    value={sourceBranchId}
                    onChange={(e) => handleSourceBranchChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {authorizedBranches.map((b) => (
                      <option key={b.branchId} value={b.branchId}>
                        {b.branchCode} — {b.branchName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Source Warehouse / Location *
                  </label>
                  <select
                    value={sourceLocationId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSourceLocationId(nextId);
                      const locObj = locationsById.get(nextId);
                      setSourceLocation(locObj?.name || '');
                      if (transferType === 'intra_branch' && destinationLocationId === nextId) {
                        const alt = activeSourceLocations.find((l) => l.locationId !== nextId);
                        setDestinationLocationId(alt?.locationId || '');
                        setDestinationLocation(alt?.name || '');
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {activeSourceLocations.length === 0 ? (
                      <option value="">No active locations in this branch</option>
                    ) : (
                      activeSourceLocations.map((loc) => (
                        <option key={loc.locationId} value={loc.locationId}>
                          {loc.code} — {loc.name} ({loc.locationType.replace(/_/g, ' ')})
                        </option>
                      ))
                    )}
                  </select>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {formatBranchAddressSummary(sourceBranchObj) || 'Branch address not configured'}
                  </p>
                </div>
              </div>

              {/* Destination Card */}
              <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 bg-[#F5F7FB] dark:bg-[#0B1320] space-y-2.5">
                <p className="text-xs font-semibold text-[#172033] dark:text-slate-200">
                  Destination (Receiving Branch &amp; Location)
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Destination Branch *
                  </label>
                  <select
                    value={transferType === 'intra_branch' ? sourceBranchId : destinationBranchId}
                    disabled={transferType === 'intra_branch'}
                    onChange={(e) => handleDestinationBranchChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#172033] dark:text-slate-100 disabled:opacity-65 focus:outline-none focus:border-[#2563EB]"
                  >
                    {(transferType === 'intra_branch'
                      ? branches.filter((b) => b.branchId === sourceBranchId)
                      : branches.filter((b) => b.branchId !== sourceBranchId && b.status !== 'suspended')
                    ).map((b) => (
                      <option key={b.branchId} value={b.branchId}>
                        {b.branchCode} — {b.branchName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Destination Warehouse / Location *
                  </label>
                  <select
                    value={destinationLocationId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setDestinationLocationId(nextId);
                      setDestinationLocation(locationsById.get(nextId)?.name || '');
                    }}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {activeDestinationLocations.length === 0 ? (
                      <option value="">No eligible destination location</option>
                    ) : (
                      activeDestinationLocations.map((loc) => (
                        <option key={loc.locationId} value={loc.locationId}>
                          {loc.code} — {loc.name} ({loc.locationType.replace(/_/g, ' ')})
                        </option>
                      ))
                    )}
                  </select>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {transferType === 'intra_branch'
                      ? 'Same-branch transfer (source and destination cannot match)'
                      : formatBranchAddressSummary(destinationBranchObj) ||
                        'Branch address not configured'}
                  </p>
                </div>
              </div>
            </div>

            <div
              className={`grid grid-cols-1 gap-3 mb-4 ${
                transferType === 'intra_branch' ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-4'
              }`}
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Transfer Date
                </label>
                <input
                  type="date"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              {transferType !== 'intra_branch' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Expected Arrival Date
                    </label>
                    <input
                      type="date"
                      value={expectedArrivalDate}
                      onChange={(e) => setExpectedArrivalDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Carrier / Handler
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={dispatchCarrier}
                      onChange={(e) => setDispatchCarrier(e.target.value)}
                      placeholder="e.g., Forklift / Van #2"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 rounded-xl focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes / Reason *
                </label>
                <input
                  type="text"
                  maxLength={400}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Replenishment or shelf restock"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            {!clientValidation.valid && (
              <div className="mb-4 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs text-rose-800 dark:text-rose-300 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  Transfer Validation Checks:
                </div>
                <ul className="list-disc pl-5 space-y-0.5">
                  {clientValidation.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden mb-5">
              <div className="api-glass-header-strip px-3.5 py-2.5 border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#172033] dark:text-slate-200">
                  Transfer Items ({lines.length})
                </span>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Filter product list..."
                      className="pl-7 pr-2.5 py-1 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const usedIds = new Set(lines.map((l) => l.productId));
                      const p =
                        searchedProducts.find((sp) => !usedIds.has(sp.productId)) ||
                        searchedProducts[0] ||
                        activeProducts[0];
                      if (p) {
                        setLines((prev) => [buildDraftTransferLine(p, 1), ...prev]);
                      }
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Item
                  </button>
                </div>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 bg-white dark:bg-[#111C2E]">
                {lines.map((line, idx) => {
                  const avail = getSourceAvailableQty(
                    sourceBranchId,
                    sourceLocationId,
                    line.productId
                  );
                  const lineProd = productById.get(line.productId);
                  const lineUnits = lineProd
                    ? normalizeProduct(lineProd).units.filter((u) => u.isActive)
                    : [];
                  const baseTransferQty =
                    line.requestedQuantity > 0
                      ? convertToBaseQty(
                          line.requestedQuantity,
                          line.conversionFactor,
                          line.allowDecimalQty
                        )
                      : 0;
                  const remainingAfter = roundStockQty(avail - baseTransferQty, 4);
                  const effectiveDestBranchId =
                    transferType === 'intra_branch' ? sourceBranchId : destinationBranchId;
                  const destQty = destinationLocationId
                    ? getSourceAvailableQty(
                        effectiveDestBranchId,
                        destinationLocationId,
                        line.productId
                      )
                    : 0;
                  const destMatch =
                    transferType === 'inter_branch' && destinationBranchId
                      ? resolveDestinationBranchProduct({
                          sourceProductId: line.productId,
                          sourceProductName: line.productName,
                          destinationBranchId,
                          products,
                          branchInventory,
                        })
                      : null;

                  return (
                    <div key={idx} className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                          Product (Available at source:{' '}
                          <span className="font-mono font-semibold text-[#172033] dark:text-slate-200">
                            {avail} {line.baseUnit}
                          </span>
                          )
                        </label>
                        <select
                          value={line.productId}
                          onChange={(e) => {
                            const prod = activeProducts.find((p) => p.productId === e.target.value);
                            if (!prod) return;
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? buildDraftTransferLine(prod, 1) : l))
                            );
                          }}
                          className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                        >
                          {line.productId &&
                            !searchedProducts.some((p) => p.productId === line.productId) && (
                              <option value={line.productId}>
                                {line.productName}
                              </option>
                            )}
                          {searchedProducts.map((p) => (
                            <option key={p.productId} value={p.productId}>
                              {p.name} ({p.sku})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                          Unit of Measure
                        </label>
                        <select
                          value={line.unitCode}
                          onChange={(e) => {
                            const selected = lineUnits.find((u) => u.unitCode === e.target.value);
                            if (!selected) return;
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx
                                  ? {
                                      ...l,
                                      unitCode: selected.unitCode,
                                      unitName: selected.unitName,
                                      conversionFactor: selected.conversionFactor,
                                    }
                                  : l
                              )
                            );
                          }}
                          className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                        >
                          {lineUnits.map((u) => (
                            <option key={u.unitCode} value={u.unitCode}>
                              {u.unitCode} (&times;{u.conversionFactor} {line.baseUnit})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                          Qty ({line.unitCode})
                        </label>
                        <input
                          type="number"
                          min={line.allowDecimalQty ? '0.01' : '1'}
                          step={line.allowDecimalQty ? '0.01' : '1'}
                          value={line.requestedQuantity || ''}
                          onChange={(e) => {
                            const parsed = Number.parseFloat(e.target.value);
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx
                                  ? {
                                      ...l,
                                      requestedQuantity: Number.isFinite(parsed)
                                        ? Math.max(0, parsed)
                                        : 0,
                                    }
                                  : l
                              )
                            );
                          }}
                          className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl font-mono focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors"
                          title="Remove item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="sm:col-span-12 text-[11px] text-slate-600 dark:text-slate-400">
                        Equivalent base qty:{' '}
                        <strong className="font-mono">
                          {baseTransferQty} {line.baseUnit}
                        </strong>
                        {' · '}
                        Remaining source stock after transfer:{' '}
                        <strong
                          className={`font-mono ${
                            remainingAfter < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {remainingAfter} {line.baseUnit}
                        </strong>
                        {destinationLocationId && (
                          <>
                            {' · '}
                            Destination current stock:{' '}
                            <strong className="font-mono">
                              {destQty} {line.baseUnit}
                            </strong>
                            {destMatch?.matchType === 'new_to_branch'
                              ? ' (auto-registers in destination branch on receipt)'
                              : ''}
                          </>
                        )}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || !clientValidation.valid}
                onClick={() => void handleCreateTransfer(false, false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#172033] dark:text-slate-100 disabled:opacity-50"
              >
                Save Draft
              </button>
              {transferType === 'intra_branch' ? (
                <button
                  type="button"
                  disabled={submitting || !clientValidation.valid}
                  onClick={() => void handleCreateTransfer(false, true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {submitting ? 'Moving Stock...' : 'Complete Internal Transfer'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting || !clientValidation.valid}
                  onClick={() => void handleCreateTransfer(true, false)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
                >
                  Submit for Approval
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Rejection Reason Modal */}
      {rejectModalTransfer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleTransition(rejectModalTransfer, 'reject', rejectReason);
            }}
            className="api-glass-card rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Reject Transfer — {rejectModalTransfer.transferNumber}
              </h3>
              <button
                type="button"
                onClick={() => setRejectModalTransfer(null)}
                className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Mandatory Rejection Reason *
              </label>
              <textarea
                rows={3}
                required
                maxLength={400}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Explain why this transfer request is being rejected..."
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-rose-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalTransfer(null)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !rejectReason.trim()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Resolve Discrepancy Modal */}
      {discrepancyModalTransfer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#14243A]/60 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleResolveDiscrepancy(e)}
            className="api-glass-card rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Resolve Discrepancy — {discrepancyModalTransfer.transferNumber}
                </h3>
                <p className="text-xs text-slate-500">
                  {resolveSourceLocationLabel(discrepancyModalTransfer)} &rarr;{' '}
                  {resolveDestinationLocationLabel(discrepancyModalTransfer)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDiscrepancyModalTransfer(null)}
                className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Resolution Action *
              </label>
              {(
                [
                  {
                    value: 'accept_variance',
                    title: 'Accept Variance & Complete Transfer',
                    desc: 'Close out transfer with received quantities recorded and variance logged.',
                  },
                  {
                    value: 'return_to_source',
                    title: 'Return Unreceived Variance to Source Location',
                    desc: 'Restore unreceived units back into the origin warehouse/location on-hand balance.',
                  },
                  {
                    value: 'write_off',
                    title: 'Write Off Missing / Damaged Variance',
                    desc: 'Record shrinkage / transit loss movement and mark transfer completed.',
                  },
                ] as const
              ).map((opt) => (
                <label
                  key={opt.value}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${
                    discrepancyAction === opt.value
                      ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/30'
                      : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320]'
                  }`}
                >
                  <input
                    type="radio"
                    name="discrepancyAction"
                    checked={discrepancyAction === opt.value}
                    onChange={() => setDiscrepancyAction(opt.value)}
                    className="mt-0.5"
                  />
                  <div>
                    <p className="text-xs font-semibold text-[#172033] dark:text-white">
                      {opt.title}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{opt.desc}</p>
                  </div>
                </label>
              ))}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Resolution Notes
              </label>
              <input
                type="text"
                maxLength={300}
                value={discrepancyResolveNotes}
                onChange={(e) => setDiscrepancyResolveNotes(e.target.value)}
                placeholder="Investigation outcome, claim reference, or supervisor sign-off"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setDiscrepancyModalTransfer(null)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {submitting ? 'Resolving...' : 'Confirm Resolution'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Dispatch / Live Transit Location Checkpoint Modal */}
      {locationModalTransfer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleSaveLocationOrDispatch(e)}
            className="api-glass-card rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto my-auto"
          >
            <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
                  <Truck className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    {locationModalMode === 'dispatch'
                      ? `Confirm Dispatch — ${locationModalTransfer.transferNumber}`
                      : `Update Transit Location — ${locationModalTransfer.transferNumber}`}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {resolveSourceLocationLabel(locationModalTransfer)} &rarr;{' '}
                    {resolveDestinationLocationLabel(locationModalTransfer)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLocationModalTransfer(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {locationModalMode === 'dispatch' && (
              <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 rounded-xl px-3.5 py-2.5 text-xs text-blue-950 dark:text-blue-200">
                Dispatching deducts stock from{' '}
                <strong>{resolveSourceLocationLabel(locationModalTransfer)}</strong> and tracks those units as{' '}
                <strong>Inventory In Transit</strong> until received at{' '}
                <strong>{resolveDestinationLocationLabel(locationModalTransfer)}</strong>.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Origin Pick Zone / Location
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={locFormSource}
                  onChange={(e) => setLocFormSource(e.target.value)}
                  disabled={locationModalMode === 'update_location'}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:bg-[#F5F7FB] dark:disabled:bg-slate-800/50 disabled:text-slate-500 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Destination Location / Put-Away
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={locFormDest}
                  onChange={(e) => setLocFormDest(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Current Transit Checkpoint *
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={locFormTransit}
                onChange={(e) => setLocFormTransit(e.target.value)}
                placeholder="e.g., En route to Retail Store / Nkawkaw Transit Hub"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {TRANSIT_CHECKPOINT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setLocFormTransit(preset)}
                    className="api-pill-btn px-2.5 py-1 text-[11px]"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Carrier / Handler
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={locFormCarrier}
                  onChange={(e) => setLocFormCarrier(e.target.value)}
                  placeholder="Driver / Van / Staff Name"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Estimated Arrival (ETA)
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={locFormEta}
                  onChange={(e) => setLocFormEta(e.target.value)}
                  placeholder="e.g., Today 17:00"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Dispatch / Route Notes
              </label>
              <input
                type="text"
                maxLength={400}
                value={locFormNotes}
                onChange={(e) => setLocFormNotes(e.target.value)}
                placeholder="Optional seal number or route remarks"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setLocationModalTransfer(null)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {submitting
                  ? 'Saving...'
                  : locationModalMode === 'dispatch'
                    ? 'Confirm Dispatch & Deduct Source'
                    : 'Save Transit Location'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inspect / Receive Modal */}
      {activeTransfer && activeRouteSummary && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-4xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3.5 mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-[#172033] dark:text-white font-mono">
                    {activeTransfer.transferNumber}
                  </h3>
                  <StatusBadge
                    tone={resolveTransferType(activeTransfer) === 'intra_branch' ? 'teal' : 'blue'}
                  >
                    {resolveTransferType(activeTransfer) === 'intra_branch'
                      ? 'Internal Location Transfer'
                      : 'Inter-Branch Transfer'}
                  </StatusBadge>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Created {formatDateTime(activeTransfer.createdAt)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge tone={statusBadgeTone(activeTransfer.status)} className="capitalize">
                  {activeTransfer.status.replace('_', ' ')}
                </StatusBadge>
                <button
                  type="button"
                  onClick={() => void handleOpenWaybill(activeTransfer, transferItems)}
                  className="api-pill-btn inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold"
                >
                  <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                  Waybill
                </button>
              </div>
            </div>

            {/* Route Banner */}
            {resolveTransferType(activeTransfer) === 'intra_branch' &&
            !['dispatched', 'in_transit', 'partially_received'].includes(activeTransfer.status) ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4 bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 text-xs">
                <div>
                  <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    1. Origin Location
                  </p>
                  <p className="font-semibold text-[#172033] dark:text-slate-100 mt-0.5">
                    {resolveSourceLocationLabel(activeTransfer)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {activeRouteSummary.originBranchLabel}
                  </p>
                </div>
                <div className="md:border-l border-[#E2E8F0] dark:border-slate-800 md:pl-3">
                  <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                    <ArrowRight className="w-3 h-3" />
                    2. Destination Location (Direct Internal Move)
                  </p>
                  <p className="font-semibold text-[#172033] dark:text-slate-100 mt-0.5">
                    {resolveDestinationLocationLabel(activeTransfer)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {activeRouteSummary.destinationBranchLabel}
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4 bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 text-xs">
                <div>
                  <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    1. Origin Location
                  </p>
                  <p className="font-semibold text-[#172033] dark:text-slate-100 mt-0.5">
                    {resolveSourceLocationLabel(activeTransfer)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {activeRouteSummary.originBranchLabel}
                  </p>
                </div>

                <div className="md:border-l md:border-r border-[#E2E8F0] dark:border-slate-800 md:px-3">
                  <p className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 flex items-center gap-1">
                    <ArrowRight className="w-3 h-3" />
                    2. Transit Checkpoint
                  </p>
                  <p className="font-semibold text-[#172033] dark:text-slate-100 mt-0.5">
                    {activeRouteSummary.transitCheckpoint}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 font-mono">
                    Carrier: {activeRouteSummary.carrier} · ETA:{' '}
                    {activeTransfer.expectedArrivalDate || activeRouteSummary.eta}
                  </p>
                </div>

                <div>
                  <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                    3. Destination Location
                  </p>
                  <p className="font-semibold text-[#172033] dark:text-slate-100 mt-0.5">
                    {resolveDestinationLocationLabel(activeTransfer)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {activeRouteSummary.destinationBranchLabel}
                  </p>
                </div>
              </div>
            )}

            <form onSubmit={(e) => void handleConfirmReceive(e)}>
              {receiveMode && (
                <div className="mb-4 p-3 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-emerald-950 dark:text-emerald-300 mb-1">
                      Receiving Warehouse / Location
                    </label>
                    <select
                      value={receiveDestLocationId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setReceiveDestLocationId(nextId);
                        const locName = locationsById.get(nextId)?.name || '';
                        if (locName) {
                          setReceiveDestLocation(locName);
                          setReceiptInputs((prev) => {
                            const updated = { ...prev };
                            for (const id of Object.keys(updated)) {
                              updated[id] = { ...updated[id], destinationLocation: locName };
                            }
                            return updated;
                          });
                        }
                      }}
                      className="w-full px-3 py-2 text-sm border border-emerald-300 dark:border-emerald-800 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-emerald-600"
                    >
                      {activeInventoryLocations
                        .filter((l) => l.branchId === activeTransfer.destinationBranchId)
                        .map((loc) => (
                          <option key={loc.locationId} value={loc.locationId}>
                            {loc.code} — {loc.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-emerald-950 dark:text-emerald-300 mb-1">
                      Discrepancy / Receiving Notes
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={discrepancyNotes}
                      onChange={(e) => setDiscrepancyNotes(e.target.value)}
                      placeholder="Optional note on shortages or damaged cartons"
                      className="w-full px-3 py-2 text-sm border border-emerald-300 dark:border-emerald-800 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>
              )}

              <div className="overflow-x-auto border border-[#E2E8F0] dark:border-slate-800 rounded-xl mb-5">
                <table className="w-full text-left border-collapse">
                  <thead className="api-glass-header-strip text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800 text-xs">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Product</th>
                      <th className="py-2.5 px-3 font-semibold">Put-Away Bin</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Dispatched</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Received Good</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Damaged</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Missing / Short</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs bg-white dark:bg-[#111C2E]">
                    {transferItems.map((it) => {
                      const remaining = Math.max(
                        0,
                        roundStockQty(
                          it.requestedQuantity -
                            (it.receivedQuantity || 0) -
                            (it.damagedQuantity || 0) -
                            (it.missingQuantity || 0)
                        )
                      );
                      const input = receiptInputs[it.itemId] || {
                        receivedQuantity: it.receivedQuantity,
                        damagedQuantity: it.damagedQuantity,
                        missingQuantity: it.missingQuantity || 0,
                        destinationLocation:
                          it.destinationLocation || activeRouteSummary.destinationZone,
                      };
                      const isIntra = resolveTransferType(activeTransfer) === 'intra_branch';
                      const destMatch = isIntra
                        ? null
                        : resolveDestinationBranchProduct({
                            sourceProductId: it.productId,
                            sourceProductName: it.productName,
                            destinationBranchId: activeTransfer.destinationBranchId,
                            products,
                            branchInventory,
                          });
                      const isItemActive = activeTransferItemId === it.itemId;
                      return (
                        <tr
                          key={it.itemId}
                          data-active={isItemActive ? 'true' : undefined}
                          data-active-tone={isItemActive && receiveMode ? 'teal' : undefined}
                          aria-selected={isItemActive}
                          onClick={() => setActiveTransferItemId(it.itemId)}
                          onFocusCapture={() => setActiveTransferItemId(it.itemId)}
                          className="cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-3 font-medium text-[#172033] dark:text-slate-100">
                            <div>{it.productName}</div>
                            {destMatch?.matchType === 'new_to_branch' && (
                              <div className="text-[10px] font-normal text-blue-600 dark:text-blue-400">
                                Will register product in receiving branch on receipt
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                            {receiveMode ? (
                              <input
                                type="text"
                                list="receive-dest-zones"
                                maxLength={80}
                                value={input.destinationLocation}
                                onChange={(e) =>
                                  setReceiptInputs((prev) => ({
                                    ...prev,
                                    [it.itemId]: {
                                      ...input,
                                      destinationLocation: e.target.value,
                                    },
                                  }))
                                }
                                className="w-28 px-2 py-1 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                              />
                            ) : (
                              it.destinationLocation || activeRouteSummary.destinationZone
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                            {it.requestedQuantity} {it.unitCode || ''}
                            {(it.conversionFactor || 1) !== 1 && (
                              <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                                ({roundStockQty(it.requestedQuantity * (it.conversionFactor || 1))} base)
                              </span>
                            )}
                            {receiveMode && remaining < it.requestedQuantity && (
                              <span className="block text-[10px] text-amber-600 dark:text-amber-400">
                                rem: {remaining}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[#172033] dark:text-slate-100">
                            {receiveMode ? (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                max={remaining}
                                value={input.receivedQuantity}
                                onChange={(e) => {
                                  const parsed = Number.parseFloat(e.target.value);
                                  setReceiptInputs((prev) => ({
                                    ...prev,
                                    [it.itemId]: {
                                      ...input,
                                      receivedQuantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                                    },
                                  }));
                                }}
                                className="w-20 px-2 py-1 text-right border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                              />
                            ) : (
                              `${it.receivedQuantity} ${it.unitCode || ''}`.trim()
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[#172033] dark:text-slate-100">
                            {receiveMode ? (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                max={remaining}
                                value={input.damagedQuantity}
                                onChange={(e) => {
                                  const parsed = Number.parseFloat(e.target.value);
                                  setReceiptInputs((prev) => ({
                                    ...prev,
                                    [it.itemId]: {
                                      ...input,
                                      damagedQuantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                                    },
                                  }));
                                }}
                                className="w-20 px-2 py-1 text-right border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                              />
                            ) : (
                              `${it.damagedQuantity} ${it.unitCode || ''}`.trim()
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[#172033] dark:text-slate-100">
                            {receiveMode ? (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                max={remaining}
                                value={input.missingQuantity}
                                onChange={(e) => {
                                  const parsed = Number.parseFloat(e.target.value);
                                  setReceiptInputs((prev) => ({
                                    ...prev,
                                    [it.itemId]: {
                                      ...input,
                                      missingQuantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                                    },
                                  }));
                                }}
                                className="w-20 px-2 py-1 text-right border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                              />
                            ) : (
                              `${it.missingQuantity || 0} ${it.unitCode || ''}`.trim()
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <datalist id="receive-dest-zones">
                  {getBranchStorageLocations(
                    branchesById.get(activeTransfer.destinationBranchId)
                  ).map((zone) => (
                    <option key={zone} value={zone} />
                  ))}
                </datalist>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setActiveTransfer(null)}
                  className="api-pill-btn px-4 py-2 text-xs font-semibold"
                >
                  Close
                </button>
                {(activeTransfer.status === 'draft' ||
                  activeTransfer.status === 'pending_approval' ||
                  activeTransfer.status === 'approved') &&
                  canTransfer && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleTransition(activeTransfer, 'cancel')}
                      className="px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-400 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      Cancel Transfer
                    </button>
                  )}
                {(activeTransfer.status === 'draft' ||
                  activeTransfer.status === 'pending_approval' ||
                  activeTransfer.status === 'approved') &&
                  resolveTransferType(activeTransfer) === 'intra_branch' &&
                  canTransfer &&
                  canAccessBranch(activeTransfer.sourceBranchId) && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleTransition(activeTransfer, 'complete_intra')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {submitting ? 'Completing...' : 'Complete Internal Transfer'}
                    </button>
                  )}
                {(activeTransfer.status === 'dispatched' ||
                  activeTransfer.status === 'in_transit' ||
                  activeTransfer.status === 'partially_received') &&
                  !receiveMode &&
                  resolveTransferType(activeTransfer) !== 'intra_branch' &&
                  canTransfer && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = activeTransfer;
                        setActiveTransfer(null);
                        openLocationModal(target, 'update_location');
                      }}
                      className="api-pill-btn inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#2563EB] dark:text-blue-400"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      Update Transit Location
                    </button>
                  )}
                {receiveMode && (
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
                  >
                    {submitting ? 'Receiving...' : 'Confirm Receipt & Reconcile Stock'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {quickLocOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-lg w-full p-6 shadow-2xl my-auto">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3.5 mb-4">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
                  <Warehouse className="w-4 h-4 text-[#0D9488] dark:text-teal-400" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-[#172033] dark:text-white">
                    Add Internal Location
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Create a second stock location inside your branch to transfer products internally.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickLocOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white hover:bg-[#F5F7FB] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleQuickCreateLocation(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Branch *
                </label>
                <select
                  value={quickLocBranchId}
                  onChange={(e) => setQuickLocBranchId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#0D9488]"
                >
                  {authorizedActiveBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.branchCode} — {b.branchName}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Current locations in this branch:{' '}
                  {activeInventoryLocations
                    .filter((l) => l.branchId === quickLocBranchId)
                    .map((l) => l.name)
                    .join(', ') || 'None yet'}
                </p>
              </div>

              <div>
                <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Quick Presets
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { name: 'Sales Floor', type: 'sales_floor' as PresetLocationType, sellable: true },
                      { name: 'Stockroom', type: 'stockroom' as PresetLocationType, sellable: false },
                      { name: 'Cold Room', type: 'cold_room' as PresetLocationType, sellable: false },
                      { name: 'Bar', type: 'other' as PresetLocationType, sellable: true },
                      { name: 'Kitchen', type: 'other' as PresetLocationType, sellable: false },
                    ]
                  ).map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => {
                        setQuickLocName(preset.name);
                        setQuickLocType(preset.type);
                        setQuickLocSellable(preset.sellable);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] hover:border-[#0D9488] text-[11px] font-medium text-[#172033] dark:text-slate-200 transition-colors"
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Location Name *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={quickLocName}
                    onChange={(e) => setQuickLocName(e.target.value)}
                    placeholder="e.g. Sales Floor or Bar"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#0D9488]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Location Type
                  </label>
                  <select
                    value={quickLocType}
                    onChange={(e) => {
                      const next = e.target.value as PresetLocationType;
                      setQuickLocType(next);
                      const meta = PRESET_LOCATION_TYPES.find((t) => t.value === next);
                      if (meta) setQuickLocSellable(meta.defaultSellable);
                    }}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#0D9488]"
                  >
                    {PRESET_LOCATION_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={quickLocSellable}
                  onChange={(e) => setQuickLocSellable(e.target.checked)}
                  className="rounded border-slate-300 text-[#0D9488] focus:ring-[#0D9488]"
                />
                Allow POS selling directly from this location
              </label>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Note: Storage zones typed under Branches are only text labels. Internal locations created here track separate stock balances for transfers.
              </p>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                <Link
                  to="/locations"
                  className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                >
                  Open All Locations
                </Link>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQuickLocOpen(false)}
                    className="api-pill-btn px-3.5 py-2 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={quickLocSubmitting}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {quickLocSubmitting ? 'Saving...' : 'Create Location'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <PrintOptionsModal
        open={waybillOpen}
        onClose={() => setWaybillOpen(false)}
        document={waybillDoc}
      />
    </div>
  );
}
