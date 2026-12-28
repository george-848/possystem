import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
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
  Truck,
  Warehouse,
  XCircle,
} from 'lucide-react';
import { PrintOptionsModal, type PrintDocumentPayload } from '../components/PrintOptionsModal';
import { TransferRejectModal } from '../components/transfers/TransferRejectModal';
import { TransferResolveDiscrepancyModal } from '../components/transfers/TransferResolveDiscrepancyModal';
import { TransferDispatchCheckpointModal } from '../components/transfers/TransferDispatchCheckpointModal';
import { TransfersInTransitTab } from '../components/transfers/TransfersInTransitTab';
import { TransfersDiscrepanciesTab } from '../components/transfers/TransfersDiscrepanciesTab';
import { TransferCreateModal } from '../components/transfers/TransferCreateModal';
import { TransferInspectReceiveModal } from '../components/transfers/TransferInspectReceiveModal';
import { QuickCreateLocationModal } from '../components/transfers/QuickCreateLocationModal';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import {
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatDateTime } from '../lib/money';
import {
  canUserAccessLocation,
  computeInTransitRows,
  hasLocationPermission,
  validateTransferRequest,
} from '../lib/multiLocationInventory';
import {
  buildTransferRouteSummary,
  filterStockTransfersByLocation,
  getBranchStorageLocations,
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
import { isCashierOnlyRole } from '../lib/permissions';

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
    isSuperAdmin,
  } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const {
    stockTransfers,
    products,
    branchInventory,
    inventoryLocations,
    locationInventory,
  } = useCoreData();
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
    for (const b of branches) map.set(b.branchId, b.branchName);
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
      if (loc) return loc.name;
    }
    return trf.sourceLocation?.trim() || 'Main Storage';
  };

  const resolveDestinationLocationLabel = (trf: StockTransfer): string => {
    if (trf.destinationLocationId) {
      const loc = locationsById.get(trf.destinationLocationId);
      if (loc) return loc.name;
    }
    return trf.destinationLocation?.trim() || 'Receiving Dock';
  };

  const sourceBranchObj = branchesById.get(sourceBranchId);
  const destinationBranchObj = branchesById.get(destinationBranchId);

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
        breadcrumb="Inventory / Transfers"
        title="Stock Transfers"
        subtitle="Move stock between rooms or branches and track deliveries."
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

      {!isCashierOnly && (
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
      )}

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
 : 'bg-[#F8FAFC] dark:bg-[#0B1320] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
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
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2">
          <div className="lg:col-span-4 relative">
            <Search className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search transfer #, product, location, carrier..."
              className="w-full pl-8 pr-3 py-2 text-xs bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 rounded-xl focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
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
              className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Branches</option>
              {branches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.branchName}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Warehouses / Locations</option>
              {filterLocationOptions.map((loc) => (
                <option key={loc.locationId} value={loc.locationId}>
                  {loc.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={directionFilter}
              disabled={branchFilter === 'all'}
              onChange={(e) => setDirectionFilter(e.target.value as TransferDirectionFilter)}
              className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 disabled:opacity-50 focus:outline-none focus:border-[#2563EB]"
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
              className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                Showing <strong className="font-mono text-[#0F172A] dark:text-slate-200">{inTransitRows.length}</strong>{' '}
                product line(s) currently in transit
              </>
            ) : activeTab === 'discrepancies' ? (
              <>
                Showing <strong className="font-mono text-[#0F172A] dark:text-slate-200">{discrepancyTransfers.length}</strong>{' '}
                transfer(s) with open variances
              </>
            ) : (
              <>
                Showing <strong className="font-mono text-[#0F172A] dark:text-slate-200">{filteredTransfers.length}</strong>{' '}
                of <strong className="font-mono text-[#0F172A] dark:text-slate-200">{stockTransfers.length}</strong>{' '}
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
        <TransfersInTransitTab
          loadingTransitItems={loadingTransitItems}
          inTransitRows={inTransitRows}
          stockTransfers={stockTransfers}
          canTransfer={canTransfer}
          canAccessBranch={canAccessBranch}
          statusBadgeTone={statusBadgeTone}
          onOpenReceive={(trf) => void openInspectModal(trf, true)}
        />
      ) : activeTab === 'discrepancies' ? (
        /* Open Discrepancies View */
        <TransfersDiscrepanciesTab
          discrepancyTransfers={discrepancyTransfers}
          transferItemsByTransferId={transferItemsByTransferId}
          branchNameMap={branchNameMap}
          canApprove={canApprove}
          canTransfer={canTransfer}
          resolveSourceLocationLabel={resolveSourceLocationLabel}
          resolveDestinationLocationLabel={resolveDestinationLocationLabel}
          onInspect={(trf) => void openInspectModal(trf, false)}
          onResolveVariance={(trf) => {
            setDiscrepancyModalTransfer(trf);
            setDiscrepancyAction('accept_variance');
            setDiscrepancyResolveNotes('');
          }}
        />
      ) : (
        /* Transfers Table */
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-200">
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
                            <p className="font-mono font-semibold text-[#0F172A] dark:text-slate-100">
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
                          <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-100">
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
                          <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-100">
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
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5"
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
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5"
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
                                  <CheckCircle2 className="w-3.5 h-3.5" />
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
                                  <XCircle className="w-3.5 h-3.5" />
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
                                  <Send className="w-3 h-3" />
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
                                      <Navigation className="w-3 h-3 text-sky-600 dark:text-sky-400" />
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
                                      <PackageCheck className="w-3.5 h-3.5" />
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

      <TransferCreateModal
        open={createOpen}
        transferType={transferType}
        hasIntraLocations={hasIntraLocations}
        canInterTransfer={canInterTransfer}
        interBranchAllowed={interBranchAllowed}
        hasTwoActiveBranches={hasTwoActiveBranches}
        authorizedBranches={authorizedBranches}
        branches={branches}
        sourceBranchId={sourceBranchId}
        sourceLocationId={sourceLocationId}
        sourceBranchObj={sourceBranchObj}
        activeSourceLocations={activeSourceLocations}
        destinationBranchId={destinationBranchId}
        destinationLocationId={destinationLocationId}
        destinationBranchObj={destinationBranchObj}
        activeDestinationLocations={activeDestinationLocations}
        locationsById={locationsById}
        transferDate={transferDate}
        setTransferDate={setTransferDate}
        expectedArrivalDate={expectedArrivalDate}
        setExpectedArrivalDate={setExpectedArrivalDate}
        dispatchCarrier={dispatchCarrier}
        setDispatchCarrier={setDispatchCarrier}
        notes={notes}
        setNotes={setNotes}
        clientValidation={clientValidation}
        lines={lines}
        setLines={setLines}
        productSearch={productSearch}
        setProductSearch={setProductSearch}
        searchedProducts={searchedProducts}
        activeProducts={activeProducts}
        productById={productById}
        products={products}
        branchInventory={branchInventory}
        submitting={submitting}
        buildDraftLine={buildDraftTransferLine}
        getSourceAvailableQty={getSourceAvailableQty}
        onTransferTypeChange={handleTransferTypeChange}
        onSourceBranchChange={handleSourceBranchChange}
        onDestinationBranchChange={handleDestinationBranchChange}
        setSourceLocationId={setSourceLocationId}
        setSourceLocation={setSourceLocation}
        setDestinationLocationId={setDestinationLocationId}
        setDestinationLocation={setDestinationLocation}
        onClose={() => setCreateOpen(false)}
        onSubmit={(submitNow, completeNow) => void handleCreateTransfer(submitNow, completeNow)}
      />

      <TransferRejectModal
        transfer={rejectModalTransfer}
        onClose={() => setRejectModalTransfer(null)}
        reason={rejectReason}
        setReason={setRejectReason}
        submitting={submitting}
        onConfirm={(transfer, reason) => void handleTransition(transfer, 'reject', reason)}
      />

      <TransferResolveDiscrepancyModal
        transfer={discrepancyModalTransfer}
        onClose={() => setDiscrepancyModalTransfer(null)}
        sourceLabel={discrepancyModalTransfer ? resolveSourceLocationLabel(discrepancyModalTransfer) : ''}
        destinationLabel={discrepancyModalTransfer ? resolveDestinationLocationLabel(discrepancyModalTransfer) : ''}
        action={discrepancyAction}
        setAction={setDiscrepancyAction}
        notes={discrepancyResolveNotes}
        setNotes={setDiscrepancyResolveNotes}
        submitting={submitting}
        onSubmit={(e) => void handleResolveDiscrepancy(e)}
      />

      <TransferDispatchCheckpointModal
        transfer={locationModalTransfer}
        mode={locationModalMode}
        onClose={() => setLocationModalTransfer(null)}
        sourceLabel={locationModalTransfer ? resolveSourceLocationLabel(locationModalTransfer) : ''}
        destinationLabel={locationModalTransfer ? resolveDestinationLocationLabel(locationModalTransfer) : ''}
        checkpointPresets={TRANSIT_CHECKPOINT_PRESETS}
        locFormSource={locFormSource}
        setLocFormSource={setLocFormSource}
        locFormDest={locFormDest}
        setLocFormDest={setLocFormDest}
        locFormTransit={locFormTransit}
        setLocFormTransit={setLocFormTransit}
        locFormCarrier={locFormCarrier}
        setLocFormCarrier={setLocFormCarrier}
        locFormEta={locFormEta}
        setLocFormEta={setLocFormEta}
        locFormNotes={locFormNotes}
        setLocFormNotes={setLocFormNotes}
        submitting={submitting}
        onSubmit={(e) => void handleSaveLocationOrDispatch(e)}
      />

      <TransferInspectReceiveModal
        activeTransfer={activeTransfer}
        activeRouteSummary={activeRouteSummary}
        transferItems={transferItems}
        receiveMode={receiveMode}
        receiveDestLocationId={receiveDestLocationId}
        setReceiveDestLocationId={setReceiveDestLocationId}
        setReceiveDestLocation={setReceiveDestLocation}
        discrepancyNotes={discrepancyNotes}
        setDiscrepancyNotes={setDiscrepancyNotes}
        receiptInputs={receiptInputs}
        setReceiptInputs={setReceiptInputs}
        activeTransferItemId={activeTransferItemId}
        setActiveTransferItemId={setActiveTransferItemId}
        activeInventoryLocations={activeInventoryLocations}
        locationsById={locationsById}
        branchesById={branchesById}
        products={products}
        branchInventory={branchInventory}
        canTransfer={canTransfer}
        canAccessBranch={canAccessBranch}
        submitting={submitting}
        resolveTransferType={resolveTransferType}
        resolveSourceLocationLabel={resolveSourceLocationLabel}
        resolveDestinationLocationLabel={resolveDestinationLocationLabel}
        statusBadgeTone={statusBadgeTone}
        onClose={() => setActiveTransfer(null)}
        onOpenWaybill={(trf, items) => void handleOpenWaybill(trf, items)}
        onConfirmReceive={(e) => void handleConfirmReceive(e)}
        onTransition={(trf, action) => void handleTransition(trf, action)}
        onUpdateTransitLocation={(trf) => {
          setActiveTransfer(null);
          openLocationModal(trf, 'update_location');
        }}
      />

      <QuickCreateLocationModal
        open={quickLocOpen}
        quickLocBranchId={quickLocBranchId}
        setQuickLocBranchId={setQuickLocBranchId}
        quickLocName={quickLocName}
        setQuickLocName={setQuickLocName}
        quickLocType={quickLocType}
        setQuickLocType={setQuickLocType}
        quickLocSellable={quickLocSellable}
        setQuickLocSellable={setQuickLocSellable}
        quickLocSubmitting={quickLocSubmitting}
        authorizedActiveBranches={authorizedActiveBranches}
        activeInventoryLocations={activeInventoryLocations}
        onClose={() => setQuickLocOpen(false)}
        onSubmit={(e) => void handleQuickCreateLocation(e)}
      />

      <PrintOptionsModal
        open={waybillOpen}
        onClose={() => setWaybillOpen(false)}
        document={waybillDoc}
      />
    </div>
  );
}
