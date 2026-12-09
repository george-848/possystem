import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Eye,
  MapPin,
  Navigation,
  PackageCheck,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { PrintOptionsModal, type PrintDocumentPayload } from '../components/PrintOptionsModal';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import {
  convertToBaseQty,
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatDateTime } from '../lib/money';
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
  transitionStockTransfer,
} from '../services/operationsService';
import {
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import type { Branch, BranchInventory, Product, StockTransfer, TransferItem } from '../types/pos';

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

const TRANSIT_CHECKPOINT_PRESETS = [
  'Picked & Packed at Origin',
  'Departed Origin Branch',
  'In Transit — Regional Highway',
  'Arrived at Transit Hub',
  'Out for Final Delivery',
  'Arrived at Destination Gate',
];

export default function TransfersPage() {
  const { organization, branches, authorizedBranches, activeBranchId, hasPermission, canAccessBranch } = useAuth();
  const { stockTransfers, products, branchInventory } = useData();
  const { notify } = useToast();

  const canTransfer = hasPermission('inventory.transfer');
  const canApprove = hasPermission('inventory.approve');

  // Location & status filters
  const [searchQuery, setSearchQuery] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [directionFilter, setDirectionFilter] = useState<TransferDirectionFilter>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [sourceBranchId, setSourceBranchId] = useState(activeBranchId);
  const [destinationBranchId, setDestinationBranchId] = useState('');
  const [sourceLocation, setSourceLocation] = useState('');
  const [destinationLocation, setDestinationLocation] = useState('');
  const [dispatchCarrier, setDispatchCarrier] = useState('');
  const [estimatedArrival, setEstimatedArrival] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftTransferLine[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Inspect / Receive modal state
  const [selectedTransferId, setSelectedTransferId] = useState<string | null>(null);
  const [activeTransfer, setActiveTransfer] = useState<StockTransfer | null>(null);
  const [transferItems, setTransferItems] = useState<TransferItem[]>([]);
  const [activeTransferItemId, setActiveTransferItemId] = useState<string | null>(null);
  const [receiveMode, setReceiveMode] = useState(false);
  const [receiveDestLocation, setReceiveDestLocation] = useState('');
  const [receiptInputs, setReceiptInputs] = useState<
    Record<
      string,
      { receivedQuantity: number; damagedQuantity: number; destinationLocation: string }
    >
  >({});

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

  const activeProducts = useMemo(() => {
    const srcBranch = sourceBranchId || activeBranchId;
    return products.filter(
      (p) => isProductAvailableAtBranch(p, srcBranch) && normalizeProduct(p).allowBranchTransfer
    );
  }, [products, sourceBranchId, activeBranchId]);

  const filteredTransfers = useMemo(
    () =>
      filterStockTransfersByLocation(stockTransfers, branchesById, {
        statusFilter,
        branchFilter,
        direction: directionFilter,
        searchQuery,
      }),
    [stockTransfers, branchesById, statusFilter, branchFilter, directionFilter, searchQuery]
  );

  React.useEffect(() => {
    setPage(1);
  }, [searchQuery, branchFilter, directionFilter, statusFilter]);

  const paginatedTransfers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredTransfers.slice(start, start + pageSize);
  }, [filteredTransfers, page]);

  const transferStats = useMemo(() => {
    let awaitingDispatch = 0;
    let inTransit = 0;
    let completed = 0;
    for (const tr of stockTransfers) {
      if (['draft', 'pending_approval', 'approved'].includes(tr.status)) {
        awaitingDispatch += 1;
      } else if (
        tr.status === 'dispatched' ||
        tr.status === 'in_transit' ||
        tr.status === 'partially_received'
      ) {
        inTransit += 1;
      } else if (tr.status === 'received') {
        completed += 1;
      }
    }
    return {
      total: stockTransfers.length,
      awaitingDispatch,
      inTransit,
      completed,
    };
  }, [stockTransfers]);

  const hasActiveFilters =
    statusFilter !== 'all' ||
    branchFilter !== 'all' ||
    directionFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const resetFilters = () => {
    setSearchQuery('');
    setBranchFilter('all');
    setDirectionFilter('all');
    setStatusFilter('all');
  };

  const openCreateModal = () => {
    const src = activeBranchId || authorizedBranches[0]?.branchId || '';
    const dst = branches.find((b) => b.branchId !== src && b.status === 'active')?.branchId || '';
    const srcObj = branchesById.get(src);
    const dstObj = branchesById.get(dst);
    const srcZones = getBranchStorageLocations(srcObj);
    const dstZones = getBranchStorageLocations(dstObj);

    setSourceBranchId(src);
    setDestinationBranchId(dst);
    setSourceLocation(srcZones[0] || 'Main Sales Floor');
    setDestinationLocation(dstZones[0] || 'Receiving Dock');
    setDispatchCarrier('');
    setEstimatedArrival('');
    setNotes('');
    const p = products.find(
      (prod) => isProductAvailableAtBranch(prod, src) && normalizeProduct(prod).allowBranchTransfer
    );
    setLines(p ? [buildDraftTransferLine(p)] : []);
    setCreateOpen(true);
  };

  const handleSourceBranchChange = (nextSrc: string) => {
    setSourceBranchId(nextSrc);
    const zones = getBranchStorageLocations(branchesById.get(nextSrc));
    setSourceLocation(zones[0] || '');
    if (destinationBranchId === nextSrc) {
      const nextDst =
        branches.find((b) => b.branchId !== nextSrc && b.status === 'active')?.branchId || '';
      setDestinationBranchId(nextDst);
      setDestinationLocation(getBranchStorageLocations(branchesById.get(nextDst))[0] || '');
    }
  };

  const handleDestinationBranchChange = (nextDst: string) => {
    setDestinationBranchId(nextDst);
    const zones = getBranchStorageLocations(branchesById.get(nextDst));
    setDestinationLocation(zones[0] || '');
  };

  const handleCreateTransfer = async (submitForApproval: boolean) => {
    if (!organization) return;
    if (!sourceBranchId || !destinationBranchId || sourceBranchId === destinationBranchId) {
      notify('error', 'Invalid Branches', 'Source and destination branches must be different.');
      return;
    }
    if (lines.length === 0) {
      notify('error', 'Empty Transfer', 'Add at least one item to transfer.');
      return;
    }
    for (const line of lines) {
      if (!Number.isFinite(line.requestedQuantity) || line.requestedQuantity <= 0) {
        notify('error', 'Invalid Quantity', `Enter a positive quantity for ${line.productName}.`);
        return;
      }
    }
    setSubmitting(true);
    try {
      await createStockTransfer({
        organizationId: organization.organizationId,
        sourceBranchId,
        destinationBranchId,
        sourceLocation: sourceLocation.trim() || undefined,
        destinationLocation: destinationLocation.trim() || undefined,
        dispatchCarrier: dispatchCarrier.trim() || undefined,
        estimatedArrival: estimatedArrival.trim() || undefined,
        notes: notes.trim() || undefined,
        submitForApproval,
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
            sourceLocation: invBin || sourceLocation.trim() || undefined,
            destinationLocation: destinationLocation.trim() || undefined,
          };
        }),
      });
      notify(
        'success',
        submitForApproval ? 'Transfer Submitted' : 'Transfer Draft Saved',
        'Inter-branch stock transfer with location route recorded.'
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
    const dstZones = getBranchStorageLocations(branchesById.get(trf.destinationBranchId));
    const defaultDestLoc = trf.destinationLocation || dstZones[0] || '';
    setReceiveDestLocation(defaultDestLoc);
    try {
      const items = await fetchTransferItems(trf.transferId, organization.organizationId);
      setTransferItems(items);
      setActiveTransferItemId(items[0]?.itemId || null);
      const nextInputs: Record<
        string,
        { receivedQuantity: number; damagedQuantity: number; destinationLocation: string }
      > = {};
      for (const it of items) {
        const remaining = Math.max(
          0,
          it.requestedQuantity - (it.receivedQuantity || 0) - (it.damagedQuantity || 0)
        );
        nextInputs[it.itemId] = {
          receivedQuantity: remaining,
          damagedQuantity: 0,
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
    setLocationModalTransfer(trf);
    setLocationModalMode(mode);
    setLocFormSource(trf.sourceLocation || srcZones[0] || '');
    setLocFormDest(trf.destinationLocation || dstZones[0] || '');
    setLocFormTransit(
      trf.currentTransitLocation ||
        (mode === 'dispatch'
          ? `Departed ${branchNameMap.get(trf.sourceBranchId) || trf.sourceBranchId}`
          : '')
    );
    setLocFormCarrier(trf.dispatchCarrier || '');
    setLocFormEta(trf.estimatedArrival || '');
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
          ? `${locationModalTransfer.transferNumber} dispatched from ${locFormSource || 'origin'}.`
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
    action: 'submit' | 'approve' | 'reject' | 'cancel'
  ) => {
    if (!organization) return;
    setSubmitting(true);
    try {
      await transitionStockTransfer({
        transferId: trf.transferId,
        organizationId: organization.organizationId,
        action,
      });
      notify('success', 'Transfer Updated', `${trf.transferNumber} action: ${action}`);
      setActiveTransfer(null);
    } catch (err) {
      notify('error', 'Transfer Failed', err instanceof Error ? err.message : 'Transition error.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeTransfer) return;
    let totalNow = 0;
    for (const it of transferItems) {
      const remaining = Math.max(
        0,
        roundStockQty(it.requestedQuantity - (it.receivedQuantity || 0) - (it.damagedQuantity || 0))
      );
      const rec = receiptInputs[it.itemId] || {
        receivedQuantity: 0,
        damagedQuantity: 0,
        destinationLocation: receiveDestLocation,
      };
      if (rec.receivedQuantity < 0 || rec.damagedQuantity < 0) {
        notify('error', 'Invalid Quantities', 'Quantities cannot be negative.');
        return;
      }
      if (roundStockQty(rec.receivedQuantity + rec.damagedQuantity) > roundStockQty(remaining + 0.0001)) {
        notify(
          'error',
          'Quantity Exceeds Remaining',
          `${it.productName}: received + damaged cannot exceed remaining quantity (${remaining}).`
        );
        return;
      }
      totalNow += rec.receivedQuantity + rec.damagedQuantity;
    }
    if (totalNow <= 0) {
      notify('error', 'No Quantities Entered', 'Enter a positive received or damaged quantity to confirm receipt.');
      return;
    }

    setSubmitting(true);
    try {
      await transitionStockTransfer({
        transferId: activeTransfer.transferId,
        organizationId: organization.organizationId,
        action: 'receive',
        destinationLocation: receiveDestLocation.trim() || undefined,
        receipts: transferItems.map((it) => {
          const remaining = Math.max(
            0,
            it.requestedQuantity - (it.receivedQuantity || 0) - (it.damagedQuantity || 0)
          );
          return {
            itemId: it.itemId,
            receivedQuantity: receiptInputs[it.itemId]?.receivedQuantity ?? remaining,
            damagedQuantity: receiptInputs[it.itemId]?.damagedQuantity ?? 0,
            destinationLocation:
              receiptInputs[it.itemId]?.destinationLocation?.trim() ||
              receiveDestLocation.trim() ||
              undefined,
          };
        }),
      });
      notify(
        'success',
        'Transfer Received',
        `Destination stock and storage bins updated for ${activeTransfer.transferNumber}.`
      );
      setActiveTransfer(null);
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

  const handleOpenWaybill = async (trf: StockTransfer, loadedItems?: TransferItem[]) => {
    if (!organization) return;
    setSelectedTransferId(trf.transferId);
    try {
      const items =
        loadedItems || (await fetchTransferItems(trf.transferId, organization.organizationId));
      const route = buildTransferRouteSummary(trf, branchesById);
      setWaybillDoc({
        kind: 'report',
        title: `Stock Transfer Waybill — ${trf.transferNumber}`,
        subtitle: `${route.originBranchLabel} → ${route.destinationBranchLabel} · ${formatDateTime(trf.createdAt)}`,
        organizationName: organization.businessName,
        branchLabel: `${route.originBranchLabel} (${route.originAddress})`,
        summaryItems: [
          {
            label: 'Origin Location',
            value: `${route.originBranchLabel} · Zone: ${route.originZone}`,
          },
          {
            label: 'Destination Location',
            value: `${route.destinationBranchLabel} · Put-Away: ${route.destinationZone}`,
          },
          {
            label: 'Transit Checkpoint',
            value: route.transitCheckpoint,
          },
          {
            label: 'Carrier / ETA',
            value: `${route.carrier} · ETA: ${route.eta}`,
          },
        ],
        tableData: {
          filename: `transfer_waybill_${trf.transferNumber}`,
          headers: [
            'Product',
            'Pick Bin (Origin)',
            'Put-Away Bin (Dest)',
            'Requested',
            'Received',
            'Damaged',
          ],
          rows: items.map((it) => [
            it.productName,
            it.sourceLocation || route.originZone,
            it.destinationLocation || route.destinationZone,
            `${it.requestedQuantity} ${it.unitCode || ''}`.trim(),
            `${it.receivedQuantity} ${it.unitCode || ''}`.trim(),
            `${it.damagedQuantity} ${it.unitCode || ''}`.trim(),
          ]),
          footerNote: `Origin Address: ${route.originAddress} | Destination Address: ${route.destinationAddress}${trf.notes ? ` | Notes: ${trf.notes}` : ''}`,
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

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Multi-Branch / Logistics"
        title="Inter-Branch Stock Transfers"
        subtitle="Track pick-up zones, live transit checkpoints, carriers, and destination put-away bins across branches."
        icon={<ArrowLeftRight className="w-5 h-5" />}
        actions={
          canTransfer ? (
            <button
              type="button"
              onClick={openCreateModal}
              disabled={branches.length < 2 || activeProducts.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              New Stock Transfer
            </button>
          ) : undefined
        }
      />

      {branches.length < 2 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/70 rounded-xl p-3.5 text-xs text-amber-800 dark:text-amber-300">
          Register at least two active branches in Administration &rarr; Branches to create inter-branch stock transfers.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          title="Total Transfers"
          value={transferStats.total}
          icon={<ArrowLeftRight className="w-4 h-4" />}
          iconTone="navy"
          subtitle="All recorded transfer routes"
        />
        <KpiCard
          title="Pending / Staged"
          value={transferStats.awaitingDispatch}
          icon={<Send className="w-4 h-4" />}
          iconTone="warning"
          subtitle="Draft, approval, or staged"
        />
        <KpiCard
          title="In Transit"
          value={transferStats.inTransit}
          icon={<Truck className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Active dispatches & partial"
        />
        <KpiCard
          title="Completed Receipts"
          value={transferStats.completed}
          icon={<PackageCheck className="w-4 h-4" />}
          iconTone="success"
          subtitle="Verified into destination bin"
        />
      </div>

      {/* Location & Route Filter Toolbar */}
      <div className="api-glass-card p-3.5 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2">
          <div className="lg:col-span-5 relative">
            <Search className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search transfer #, branch, city, zone/bin, checkpoint, carrier..."
              className="w-full pl-8 pr-3 py-2 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 rounded-xl focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#172033]"
            />
          </div>

          <div className="lg:col-span-3">
            <select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                if (e.target.value === 'all') setDirectionFilter('all');
              }}
              className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Branch Locations</option>
              {branches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.branchCode} · {b.branchName}
                  {b.city ? ` (${b.city})` : ''}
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
              <option value="dispatched">Dispatched (In Transit)</option>
              <option value="in_transit">In Transit</option>
              <option value="partially_received">Partially Received</option>
              <option value="received">Received</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
          <span>
            Showing <strong className="font-mono text-[#172033] dark:text-slate-200">{filteredTransfers.length}</strong>{' '}
            of <strong className="font-mono text-[#172033] dark:text-slate-200">{stockTransfers.length}</strong>{' '}
            transfer route(s)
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

      {/* Transfers Table */}
      <div className="api-glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] dark:border-slate-800 api-glass-header-strip text-xs font-semibold text-slate-700 dark:text-slate-200">
                <th className="py-3 px-4">Transfer #</th>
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
                    No stock transfers match the selected location filters.
                  </td>
                </tr>
              ) : (
                paginatedTransfers.map((trf) => {
                  const route = buildTransferRouteSummary(trf, branchesById);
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
                        <p className="font-mono font-semibold text-[#172033] dark:text-slate-100">
                          {trf.transferNumber}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          {formatDateTime(trf.createdAt)}
                        </p>
                        {trf.notes && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px] mt-0.5">
                            {trf.notes}
                          </p>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                          {route.originBranchLabel}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                          {route.originAddress}
                        </p>
                        <p className="text-[11px] text-slate-700 dark:text-slate-300 mt-0.5">
                          Pick Zone: <span className="font-medium">{route.originZone}</span>
                        </p>
                      </td>

                      <td className="py-3 px-4 max-w-[240px]">
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-200 flex items-start gap-1">
                          <MapPin className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5" />
                          <span>{route.transitCheckpoint}</span>
                        </p>
                        {(trf.dispatchCarrier || trf.estimatedArrival) && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                            {trf.dispatchCarrier ? `Carrier: ${trf.dispatchCarrier}` : ''}
                            {trf.dispatchCarrier && trf.estimatedArrival ? ' · ' : ''}
                            {trf.estimatedArrival ? `ETA: ${trf.estimatedArrival}` : ''}
                          </p>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                          {route.destinationBranchLabel}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                          {route.destinationAddress}
                        </p>
                        <p className="text-[11px] text-slate-700 dark:text-slate-300 mt-0.5">
                          Put-Away: <span className="font-medium">{route.destinationZone}</span>
                        </p>
                      </td>

                      <td className="py-3 px-4">
                        <StatusBadge tone={statusBadgeTone(trf.status)} className="capitalize">
                          {trf.status.replace('_', ' ')}
                        </StatusBadge>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                          <button
                            type="button"
                            onClick={() => void openInspectModal(trf, false)}
                            className="api-pill-btn p-1.5"
                            title="Inspect transfer items & route"
                          >
                            <Eye className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleOpenWaybill(trf)}
                            className="api-pill-btn p-1.5"
                            title="Print transfer waybill / manifest"
                          >
                            <Printer className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                          </button>
                          {trf.status === 'draft' && canTransfer && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => void handleTransition(trf, 'submit')}
                              className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/20 whitespace-nowrap"
                            >
                              Submit
                            </button>
                          )}
                          {trf.status === 'pending_approval' && canApprove && (
                            <>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleTransition(trf, 'approve')}
                                className="p-1.5 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-600 text-white hover:from-emerald-700 hover:to-teal-700 shadow-sm shadow-emerald-600/20"
                                title="Approve"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 enterprise-swing" />
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleTransition(trf, 'reject')}
                                className="p-1.5 rounded-xl bg-gradient-to-br from-rose-600 to-red-600 text-white hover:from-rose-700 hover:to-red-700 shadow-sm shadow-rose-600/20"
                                title="Reject"
                              >
                                <XCircle className="w-3.5 h-3.5 enterprise-swing" />
                              </button>
                            </>
                          )}
                          {trf.status === 'approved' && canTransfer && canAccessBranch(trf.sourceBranchId) && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => openLocationModal(trf, 'dispatch')}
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
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={() => openLocationModal(trf, 'update_location')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-xs font-semibold whitespace-nowrap"
                                  title="Update live transit checkpoint & carrier"
                                >
                                  <Navigation className="w-3 h-3 text-sky-600 dark:text-sky-400 enterprise-swing" />
                                  Track
                                </button>
                                {canAccessBranch(trf.destinationBranchId) && (
                                  <button
                                    type="button"
                                    onClick={() => void openInspectModal(trf, true)}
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

      {/* Create Transfer Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-3xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3.5 mb-4">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
                  <ArrowLeftRight className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-[#172033] dark:text-white">
                    Create Inter-Branch Stock Transfer
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Specify origin pick-up zone, destination put-away bin, and dispatch logistics.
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

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              {/* Origin Card */}
              <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 bg-[#F5F7FB] dark:bg-[#0B1320] space-y-2.5">
                <p className="text-xs font-semibold text-[#172033] dark:text-slate-200">
                  Origin (Source Location)
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Source Branch *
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
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {formatBranchAddressSummary(sourceBranchObj) || 'Branch address not configured'}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Pick-Up Storage Zone / Bin
                  </label>
                  <input
                    type="text"
                    list="create-source-zones"
                    maxLength={120}
                    value={sourceLocation}
                    onChange={(e) => setSourceLocation(e.target.value)}
                    placeholder="e.g., Main Warehouse · Bay 2"
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
                  />
                  <datalist id="create-source-zones">
                    {sourceStorageZones.map((zone) => (
                      <option key={zone} value={zone} />
                    ))}
                  </datalist>
                </div>
              </div>

              {/* Destination Card */}
              <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 bg-[#F5F7FB] dark:bg-[#0B1320] space-y-2.5">
                <p className="text-xs font-semibold text-[#172033] dark:text-slate-200">
                  Destination (Receiving Location)
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Destination Branch *
                  </label>
                  <select
                    value={destinationBranchId}
                    onChange={(e) => handleDestinationBranchChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {branches
                      .filter((b) => b.branchId !== sourceBranchId && b.status === 'active')
                      .map((b) => (
                        <option key={b.branchId} value={b.branchId}>
                          {b.branchCode} — {b.branchName}
                        </option>
                      ))}
                  </select>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {formatBranchAddressSummary(destinationBranchObj) ||
                      'Branch address not configured'}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Target Put-Away Zone / Bin
                  </label>
                  <input
                    type="text"
                    list="create-dest-zones"
                    maxLength={120}
                    value={destinationLocation}
                    onChange={(e) => setDestinationLocation(e.target.value)}
                    placeholder="e.g., Receiving Dock · Aisle B1"
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#111C2E] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
                  />
                  <datalist id="create-dest-zones">
                    {destinationStorageZones.map((zone) => (
                      <option key={zone} value={zone} />
                    ))}
                  </datalist>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Carrier / Driver / Vehicle
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={dispatchCarrier}
                  onChange={(e) => setDispatchCarrier(e.target.value)}
                  placeholder="e.g., Internal Van #2 · Kojo"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Estimated Arrival (ETA)
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={estimatedArrival}
                  onChange={(e) => setEstimatedArrival(e.target.value)}
                  placeholder="e.g., Today 16:30"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Notes</label>
                <input
                  type="text"
                  maxLength={400}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Replenishment reason or manifest ref"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden mb-5">
              <div className="api-glass-header-strip px-3.5 py-2.5 border-b border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#172033] dark:text-slate-200">Transfer Items</span>
                <button
                  type="button"
                  onClick={() => {
                    const p = activeProducts[0];
                    if (p) {
                      setLines((prev) => [...prev, buildDraftTransferLine(p, 1)]);
                    }
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Item
                </button>
              </div>
              <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800 bg-white dark:bg-[#111C2E]">
                {lines.map((line, idx) => {
                  const invRec = inventoryRecordMap.get(`${sourceBranchId}_${line.productId}`);
                  const avail = invRec?.quantityAvailable ?? 0;
                  const currentBin = invRec?.storageLocation;
                  const lineProd = productById.get(line.productId);
                  const lineUnits = lineProd ? normalizeProduct(lineProd).units.filter((u) => u.isActive) : [];
                  const baseTransferQty =
                    line.requestedQuantity > 0
                      ? convertToBaseQty(
                          line.requestedQuantity,
                          line.conversionFactor,
                          line.allowDecimalQty
                        )
                      : 0;
                  const destMatch = destinationBranchId
                    ? resolveDestinationBranchProduct({
                        sourceProductId: line.productId,
                        sourceProductName: line.productName,
                        destinationBranchId,
                        products,
                        branchInventory,
                      })
                    : null;
                  const destQty = destMatch
                    ? inventoryRecordMap.get(`${destinationBranchId}_${destMatch.targetProductId}`)
                        ?.quantityAvailable ?? 0
                    : 0;
                  const destBranchCode =
                    branchesById.get(destinationBranchId)?.branchCode || 'Destination';
                  const destBranchLabel =
                    branchNameMap.get(destinationBranchId) || destBranchCode;
                  return (
                    <div key={idx} className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                          Item (Avail:{' '}
                          <span className="font-mono font-semibold text-[#172033] dark:text-slate-200">
                            {avail} {line.baseUnit}
                          </span>
                          {currentBin ? ` · Bin: ${currentBin}` : ''})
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
                          {activeProducts.map((p) => (
                            <option key={p.productId} value={p.productId}>
                              {p.name} ({p.sku})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                          Transfer Unit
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
                              {u.unitCode} (×{u.conversionFactor})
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
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="sm:col-span-12 text-[11px] text-slate-600 dark:text-slate-400">
                        Base transfer: <strong className="font-mono">{baseTransferQty} {line.baseUnit}</strong>
                        {baseTransferQty > avail && (
                          <span className="ml-2 text-rose-600 dark:text-rose-400 font-semibold">
                            (exceeds available {avail} {line.baseUnit})
                          </span>
                        )}
                        {destMatch && (
                          <>
                            {' · '}
                            {destMatch.matchType === 'new_to_branch' ? (
                              <>
                                Not yet in <strong className="font-mono">{destBranchLabel}</strong> — will register product for{' '}
                                <strong className="font-mono">{destBranchCode}</strong> (+{baseTransferQty} {line.baseUnit})
                              </>
                            ) : (
                              <>
                                Exists in <strong className="font-mono">{destBranchLabel}</strong> (stock:{' '}
                                <strong className="font-mono">{destQty}</strong>) — adds +{baseTransferQty} {line.baseUnit}
                              </>
                            )}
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
                disabled={submitting}
                onClick={() => void handleCreateTransfer(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#172033] dark:text-slate-100"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCreateTransfer(true)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
              >
                Submit for Approval
              </button>
            </div>
          </div>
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
                      ? `Confirm Dispatch Location — ${locationModalTransfer.transferNumber}`
                      : `Update Transit Location — ${locationModalTransfer.transferNumber}`}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {branchNameMap.get(locationModalTransfer.sourceBranchId)} &rarr;{' '}
                    {branchNameMap.get(locationModalTransfer.destinationBranchId)}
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
                <strong>{branchNameMap.get(locationModalTransfer.sourceBranchId)}</strong> and marks the shipment as In Transit.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Origin Pick Zone / Bin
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
                  Destination Put-Away Zone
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
                Current Transit Checkpoint / Hub Location *
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={locFormTransit}
                onChange={(e) => setLocFormTransit(e.target.value)}
                placeholder="e.g., Nkawkaw Transit Checkpoint · En Route to Kumasi"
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
                  Carrier / Driver / Vehicle
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={locFormCarrier}
                  onChange={(e) => setLocFormCarrier(e.target.value)}
                  placeholder="Driver / Van / Waybill Ref"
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
                    ? 'Confirm Dispatch & Deduct Stock'
                    : 'Save Transit Location'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inspect / Receive Modal */}
      {activeTransfer && activeRouteSummary && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-3xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3.5 mb-4">
              <div>
                <h3 className="text-base font-bold text-[#172033] dark:text-white font-mono">
                  {activeTransfer.transferNumber}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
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

            {/* 3-Stage Location Route Banner */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4 bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 text-xs">
              <div>
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  1. Origin Pick-Up
                </p>
                <p className="font-semibold text-[#172033] dark:text-slate-100 mt-0.5">
                  {activeRouteSummary.originBranchLabel}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeRouteSummary.originAddress}
                </p>
                <p className="text-[11px] text-slate-700 dark:text-slate-300 mt-1">
                  Zone: <span className="font-semibold">{activeRouteSummary.originZone}</span>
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
                  Carrier: {activeRouteSummary.carrier}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                  ETA: {activeRouteSummary.eta}
                </p>
              </div>

              <div>
                <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  3. Destination Put-Away
                </p>
                <p className="font-semibold text-[#172033] dark:text-slate-100 mt-0.5">
                  {activeRouteSummary.destinationBranchLabel}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeRouteSummary.destinationAddress}
                </p>
                <p className="text-[11px] text-slate-700 dark:text-slate-300 mt-1">
                  Put-Away:{' '}
                  <span className="font-semibold">{activeRouteSummary.destinationZone}</span>
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleConfirmReceive(e)}>
              {receiveMode && (
                <div className="mb-4 p-3 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30">
                  <label className="block text-xs font-semibold text-emerald-950 dark:text-emerald-300 mb-1">
                    Confirm Destination Put-Away Storage Zone / Bin (Applied to Destination Inventory)
                  </label>
                  <input
                    type="text"
                    list="receive-dest-zones"
                    maxLength={120}
                    value={receiveDestLocation}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setReceiveDestLocation(nextVal);
                      setReceiptInputs((prev) => {
                        const updated = { ...prev };
                        for (const id of Object.keys(updated)) {
                          updated[id] = { ...updated[id], destinationLocation: nextVal };
                        }
                        return updated;
                      });
                    }}
                    placeholder="e.g., Main Sales Floor or Backroom Shelf C2"
                    className="w-full px-3 py-2 text-sm border border-emerald-300 dark:border-emerald-800 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-emerald-600"
                  />
                  <datalist id="receive-dest-zones">
                    {getBranchStorageLocations(
                      branchesById.get(activeTransfer.destinationBranchId)
                    ).map((zone) => (
                      <option key={zone} value={zone} />
                    ))}
                  </datalist>
                </div>
              )}

              <div className="overflow-x-auto border border-[#E2E8F0] dark:border-slate-800 rounded-xl mb-5">
                <table className="w-full text-left border-collapse">
                  <thead className="api-glass-header-strip text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800 text-xs">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Product</th>
                      <th className="py-2.5 px-3 font-semibold">Origin Bin</th>
                      <th className="py-2.5 px-3 font-semibold">Target Bin</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Dispatched</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Received Good</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Damaged / Short</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs bg-white dark:bg-[#111C2E]">
                    {transferItems.map((it) => {
                      const input = receiptInputs[it.itemId] || {
                        receivedQuantity: it.receivedQuantity,
                        damagedQuantity: it.damagedQuantity,
                        destinationLocation:
                          it.destinationLocation || activeRouteSummary.destinationZone,
                      };
                      const destMatch = resolveDestinationBranchProduct({
                        sourceProductId: it.productId,
                        sourceProductName: it.productName,
                        destinationBranchId: activeTransfer.destinationBranchId,
                        products,
                        branchInventory,
                      });
                      const destStock =
                        inventoryRecordMap.get(
                          `${activeTransfer.destinationBranchId}_${destMatch.targetProductId}`
                        )?.quantityAvailable ?? 0;
                      const destBranchCode =
                        branchesById.get(activeTransfer.destinationBranchId)?.branchCode ||
                        activeTransfer.destinationBranchId;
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
                            <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                              {destMatch.matchType === 'matched_by_name' && destMatch.matchedProduct
                                ? `Adds to existing "${destMatch.matchedProduct.name}" in ${destBranchCode} (stock: ${destStock})`
                                : destMatch.matchType === 'same_product'
                                  ? `Adds to existing stock in ${destBranchCode} (stock: ${destStock})`
                                  : `New to ${destBranchCode} — will register product for ${destBranchCode} on receipt`}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                            {it.sourceLocation || activeRouteSummary.originZone}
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
                                className="w-32 px-2 py-1 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                            {receiveMode && (it.receivedQuantity > 0 || it.damagedQuantity > 0) && (
                              <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                                rem: {Math.max(0, roundStockQty(it.requestedQuantity - (it.receivedQuantity || 0) - (it.damagedQuantity || 0)))}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[#172033] dark:text-slate-100">
                            {receiveMode ? (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                max={Math.max(0, it.requestedQuantity - (it.receivedQuantity || 0) - (it.damagedQuantity || 0))}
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
                                max={Math.max(0, it.requestedQuantity - (it.receivedQuantity || 0) - (it.damagedQuantity || 0))}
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
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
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
                  activeTransfer.status === 'pending_approval') &&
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
                {(activeTransfer.status === 'dispatched' ||
                  activeTransfer.status === 'in_transit' ||
                  activeTransfer.status === 'partially_received') &&
                  !receiveMode &&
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
                    {submitting ? 'Receiving...' : 'Confirm Receipt Into Destination Stock'}
                  </button>
                )}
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
