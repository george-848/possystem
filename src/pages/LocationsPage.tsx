import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  Boxes,
  Building2,
  CheckCircle2,
  Coins,
  Edit2,
  Eye,
  FolderPlus,
  Layers,
  MapPin,
  PackageCheck,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Shield,
  Store,
  Trash2,
  UserCheck,
  Warehouse,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney } from '../lib/money';
import {
  computeLocationMetrics,
  generateLocationCode,
  getLocationTypeLabel,
  isWarehouseLocationType,
  PRESET_LOCATION_TYPES,
} from '../lib/multiLocationInventory';
import { normalizeProduct, roundStockQty } from '../lib/inventoryEngineMath';
import {
  addCustomLocationType,
  adjustLocationInventory,
  createInventoryLocation,
  deleteArchivedLocationProduct,
  migrateOrganizationToMultiLocation,
  setLocationProductArchiveStatus,
  toggleInventoryLocationStatus,
  updateInventoryLocation,
  updateLocationAccessConfig,
} from '../services/locationService';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
  TableToolbar,
} from '../components/ui/EnterprisePrimitives';
import type {
  InventoryLocation,
  LocationPermissionAction,
  PresetLocationType,
  StockMovementType,
} from '../types/pos';

const ALL_LOCATION_ACTIONS: Array<{ action: LocationPermissionAction; label: string }> = [
  { action: 'view', label: 'View Stock' },
  { action: 'adjust', label: 'Adjust Qty' },
  { action: 'transfer', label: 'Transfer Out' },
  { action: 'receive', label: 'Receive Stock' },
  { action: 'approve', label: 'Approve' },
  { action: 'sell', label: 'POS Sell' },
];

function formatDateInputValue(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val.slice(0, 10);
  if (typeof val === 'number') return new Date(val).toISOString().slice(0, 10);
  if (typeof val === 'object' && val !== null) {
    const ts = val as { toDate?: () => Date; seconds?: number };
    if (typeof ts.toDate === 'function') return ts.toDate().toISOString().slice(0, 10);
    if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000).toISOString().slice(0, 10);
  }
  return '';
}

function formatLocationActionError(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback;
  const raw = err.message.trim();
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      // fall through
    }
  }
  return raw;
}

export default function LocationsPage() {
  const { locationId } = useParams<{ locationId?: string }>();
  const navigate = useNavigate();
  const {
    organization,
    branches,
    authorizedBranches,
    activeBranchId,
    hasPermission,
    isSuperAdmin,
  } = useAuth();
  const {
    inventoryLocations,
    locationInventory,
    branchInventory,
    products,
    stockTransfers,
    stockMovements,
    users,
  } = useData();
  const { notify } = useToast();

  const canManage = hasPermission('locations.manage') || hasPermission('branches.manage');
  const canCreate = hasPermission('locations.create') || canManage;
  const canEdit = hasPermission('locations.edit') || canManage;
  const canConfigurePermissions = hasPermission('locations.permissions') || canManage;
  const canAdjust = hasPermission('locations.adjust') || hasPermission('inventory.adjust');
  const canRemoveFromLocation = canAdjust || canManage || hasPermission('products.delete');

  const currency = organization?.currencySymbol || 'GH₵';
  const orgId = organization?.organizationId || '';
  const customTypes = organization?.customLocationTypes || [];

  // Overview filters
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [page, setPage] = useState(1);
  const pageSize = 12;

  // Create / Edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingLocation, setEditingLocation] = useState<InventoryLocation | null>(null);
  const [formBranchId, setFormBranchId] = useState(activeBranchId || branches[0]?.branchId || '');
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formType, setFormType] = useState<PresetLocationType>('main_warehouse');
  const [formCustomType, setFormCustomType] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formManagerUserId, setFormManagerUserId] = useState('');
  const [formManagerName, setFormManagerName] = useState('');
  const [formStatus, setFormStatus] = useState<'active' | 'inactive'>('active');
  const [formIsDefault, setFormIsDefault] = useState(false);
  const [formIsSellable, setFormIsSellable] = useState(true);
  const [formAllowNegative, setFormAllowNegative] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Status toggle confirmation
  const [confirmToggle, setConfirmToggle] = useState<InventoryLocation | null>(null);

  // Custom Location Type modal
  const [customTypeOpen, setCustomTypeOpen] = useState(false);
  const [newCustomTypeName, setNewCustomTypeName] = useState('');

  // Access & Permissions modal
  const [accessLocation, setAccessLocation] = useState<InventoryLocation | null>(null);
  const [accessManagerUserId, setAccessManagerUserId] = useState('');
  const [accessManagerName, setAccessManagerName] = useState('');
  const [accessAssignedUsers, setAccessAssignedUsers] = useState<string[]>([]);
  const [accessPermMatrix, setAccessPermMatrix] = useState<Record<string, LocationPermissionAction[]>>({});

  // Migration state
  const [migrating, setMigrating] = useState(false);

  // Location Details state
  const [detailTab, setDetailTab] = useState<'inventory' | 'alerts' | 'transfers' | 'movements'>('inventory');
  const [invSearch, setInvSearch] = useState('');
  const [invArchiveFilter, setInvArchiveFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [invHealthFilter, setInvHealthFilter] = useState<'all' | 'healthy' | 'low' | 'out'>('all');
  const [invSort, setInvSort] = useState<'name' | 'qty_desc' | 'qty_asc' | 'value_desc'>('name');
  const [invPage, setInvPage] = useState(1);

  const [movSearch, setMovSearch] = useState('');
  const [movTypeFilter, setMovTypeFilter] = useState('all');
  const [movDateFrom, setMovDateFrom] = useState('');
  const [movDateTo, setMovDateTo] = useState('');
  const [movSort, setMovSort] = useState<'newest' | 'oldest' | 'qty_desc'>('newest');
  const [movPage, setMovPage] = useState(1);

  // Quick stock adjustment & archive/delete modals inside Location Details
  const [adjustTarget, setAdjustTarget] = useState<{
    productId: string;
    productName: string;
    sku: string;
    currentQty: number;
    baseUnit: string;
  } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<{
    productId: string;
    productName: string;
    sku: string;
    qty: number;
    reserved: number;
    inTransit: number;
    baseUnit: string;
    locationCount: number;
  } | null>(null);
  const [deleteArchivedTarget, setDeleteArchivedTarget] = useState<{
    productId: string;
    productName: string;
    sku: string;
    qty: number;
    reserved: number;
    inTransit: number;
    baseUnit: string;
    locationCount: number;
    isOrphaned: boolean;
  } | null>(null);
  const [adjustMode, setAdjustMode] = useState<'add' | 'reduce' | 'set'>('add');
  const [adjustQty, setAdjustQty] = useState('1');
  const [adjustReason, setAdjustReason] = useState('');

  const branchesById = useMemo(
    () => new Map(branches.map((b) => [b.branchId, b])),
    [branches]
  );
  const productsById = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );
  const usersById = useMemo(
    () => new Map(users.map((u) => [u.uid, u])),
    [users]
  );

  const locationSummaries = useMemo(
    () =>
      inventoryLocations.map((loc) =>
        computeLocationMetrics({
          location: loc,
          branches,
          products,
          locationInventory,
        })
      ),
    [inventoryLocations, branches, products, locationInventory]
  );

  const overviewKpis = useMemo(() => {
    const activeBranches = authorizedBranches.filter((b) => b.status === 'active').length;
    const totalWarehouses = inventoryLocations.filter((l) =>
      isWarehouseLocationType(l.locationType)
    ).length;
    const totalLocations = inventoryLocations.length;
    const distinctProductsSet = new Set<string>();
    let totalStockValueMinor = 0;
    let locationsWithLowStock = 0;

    for (const s of locationSummaries) {
      totalStockValueMinor += s.totalStockValueMinor;
      if (s.lowStockCount > 0 || s.outOfStockCount > 0) {
        locationsWithLowStock += 1;
      }
    }
    for (const li of locationInventory) {
      if (li.status === 'archived') continue;
      const prod = productsById.get(li.productId);
      if (products.length > 0 && (!prod || prod.status === 'archived')) continue;
      if (Number(li.quantityOnHand || 0) > 0) {
        distinctProductsSet.add(li.productId);
      }
    }

    return {
      activeBranches: activeBranches || branches.length,
      totalWarehouses,
      totalLocations,
      totalProductsAcrossLocations: distinctProductsSet.size,
      totalStockValueMinor,
      locationsWithLowStock,
    };
  }, [authorizedBranches, branches.length, inventoryLocations, locationSummaries, locationInventory, productsById, products.length]);

  const unmigratedBranchCount = useMemo(() => {
    const coveredBranches = new Set(inventoryLocations.map((l) => l.branchId));
    return branches.filter((b) => !coveredBranches.has(b.branchId)).length;
  }, [branches, inventoryLocations]);

  const filteredSummaries = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return locationSummaries.filter((s) => {
      if (branchFilter !== 'all' && s.location.branchId !== branchFilter) return false;
      if (typeFilter !== 'all' && s.location.locationType !== typeFilter) return false;
      if (statusFilter !== 'all' && s.location.status !== statusFilter) return false;
      if (needle) {
        const hay = `${s.location.name} ${s.location.code} ${s.branchName} ${s.location.managerName || ''} ${getLocationTypeLabel(s.location.locationType, s.location.customTypeName)}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [locationSummaries, branchFilter, typeFilter, statusFilter, search]);

  const paginatedSummaries = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredSummaries.slice(start, start + pageSize);
  }, [filteredSummaries, page]);

  // Selected Location for Details View
  const selectedLocation = useMemo(
    () => (locationId ? inventoryLocations.find((l) => l.locationId === locationId) || null : null),
    [locationId, inventoryLocations]
  );

  const selectedSummary = useMemo(
    () =>
      selectedLocation
        ? computeLocationMetrics({
            location: selectedLocation,
            branches,
            products,
            locationInventory,
          })
        : null,
    [selectedLocation, branches, products, locationInventory]
  );

  const productLocationCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const li of locationInventory) {
      counts.set(li.productId, (counts.get(li.productId) || 0) + 1);
    }
    return counts;
  }, [locationInventory]);

  const allSelectedInventoryRows = useMemo(() => {
    if (!selectedLocation) return [];
    return locationInventory
      .filter((li) => li.locationId === selectedLocation.locationId)
      .map((li) => {
        const prod = productsById.get(li.productId);
        const isTracked = prod ? normalizeProduct(prod).trackInventory : true;
        const qty = isTracked ? roundStockQty(Number(li.quantityOnHand || 0), 4) : 0;
        const avail = isTracked ? roundStockQty(Number(li.availableQuantity ?? qty), 4) : 0;
        const reserved = isTracked ? roundStockQty(Number(li.reservedQuantity || 0), 4) : 0;
        const inTransit = isTracked ? roundStockQty(Number(li.inTransitQuantity || 0), 4) : 0;
        const damaged = isTracked ? roundStockQty(Number(li.damagedQuantity || 0), 4) : 0;
        const reorder = isTracked ? Number(li.reorderLevel ?? prod?.minimumStock ?? 0) : 0;
        const cost = Number(li.costPriceMinor ?? prod?.costPriceMinor ?? 0);
        const valueMinor = isTracked ? Math.max(0, Math.round(qty * cost)) : 0;
        const health: 'healthy' | 'low' | 'out' | 'untracked' = !isTracked
          ? 'untracked'
          : qty <= 0
            ? 'out'
            : reorder > 0 && qty <= reorder
              ? 'low'
              : 'healthy';

        const isOrphaned = products.length > 0 && !prod;
        const isCatalogArchived = prod?.status === 'archived';
        const productLocationCount = productLocationCounts.get(li.productId) || 1;
        return {
          ...li,
          isOrphaned,
          isCatalogArchived,
          productLocationCount,
          itemStatus:
            li.status === 'archived' || isOrphaned || isCatalogArchived
              ? ('archived' as const)
              : ('active' as const),
          isTracked,
          productName: prod?.name || li.productId,
          sku: prod?.sku || li.sku || '—',
          baseUnit: prod?.baseUnit || prod?.unit || 'PCS',
          qty,
          avail,
          reserved,
          inTransit,
          damaged,
          reorder,
          cost,
          valueMinor,
          health,
        };
      });
  }, [selectedLocation, locationInventory, productsById, products.length, productLocationCounts]);

  const activeLocationInvCount = useMemo(
    () => allSelectedInventoryRows.filter((r) => r.itemStatus === 'active').length,
    [allSelectedInventoryRows]
  );

  const archivedLocationInvCount = useMemo(
    () => allSelectedInventoryRows.filter((r) => r.itemStatus === 'archived').length,
    [allSelectedInventoryRows]
  );

  const selectedInventoryRows = useMemo(() => {
    const needle = invSearch.trim().toLowerCase();
    const filtered = allSelectedInventoryRows.filter((r) => {
      if (invArchiveFilter !== 'all' && r.itemStatus !== invArchiveFilter) return false;
      if (invArchiveFilter !== 'archived' && invHealthFilter !== 'all' && r.health !== invHealthFilter) {
        return false;
      }
      if (needle) {
        const hay = `${r.productName} ${r.sku} ${r.binLabel || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (invSort === 'qty_desc') return b.qty - a.qty;
      if (invSort === 'qty_asc') return a.qty - b.qty;
      if (invSort === 'value_desc') return b.valueMinor - a.valueMinor;
      return a.productName.localeCompare(b.productName);
    });
    return filtered;
  }, [allSelectedInventoryRows, invSearch, invArchiveFilter, invHealthFilter, invSort]);

  const paginatedInvRows = useMemo(() => {
    const start = (invPage - 1) * 15;
    return selectedInventoryRows.slice(start, start + 15);
  }, [selectedInventoryRows, invPage]);

  const alertInventoryRows = useMemo(
    () =>
      allSelectedInventoryRows
        .filter((r) => r.itemStatus === 'active' && (r.health === 'out' || r.health === 'low'))
        .sort((a, b) => a.qty - b.qty),
    [allSelectedInventoryRows]
  );

  const locationTransfers = useMemo(() => {
    if (!selectedLocation) return { incoming: [], outgoing: [] };
    const incoming = stockTransfers.filter(
      (t) =>
        t.destinationLocationId === selectedLocation.locationId ||
        (!t.destinationLocationId &&
          selectedLocation.isDefault &&
          t.destinationBranchId === selectedLocation.branchId)
    );
    const outgoing = stockTransfers.filter(
      (t) =>
        t.sourceLocationId === selectedLocation.locationId ||
        (!t.sourceLocationId &&
          selectedLocation.isDefault &&
          t.sourceBranchId === selectedLocation.branchId)
    );
    return { incoming, outgoing };
  }, [selectedLocation, stockTransfers]);

  const filteredLocationMovements = useMemo(() => {
    if (!selectedLocation) return [];
    const needle = movSearch.trim().toLowerCase();
    const rows = stockMovements.filter((m) => {
      const belongs =
        m.locationId === selectedLocation.locationId ||
        m.sourceLocationId === selectedLocation.locationId ||
        m.destinationLocationId === selectedLocation.locationId ||
        (!m.locationId && selectedLocation.isDefault && m.branchId === selectedLocation.branchId);
      if (!belongs) return false;
      if (movTypeFilter !== 'all' && m.movementType !== movTypeFilter) return false;

      const dKey = formatDateInputValue(m.createdAt);
      if (movDateFrom && dKey && dKey < movDateFrom) return false;
      if (movDateTo && dKey && dKey > movDateTo) return false;

      if (needle) {
        const prod = productsById.get(m.productId);
        const hay = `${prod?.name || ''} ${prod?.sku || ''} ${m.movementType} ${m.referenceNumber || ''} ${m.reason || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    if (movSort === 'oldest') {
      return [...rows].reverse();
    }
    if (movSort === 'qty_desc') {
      return [...rows].sort((a, b) => Math.abs(b.quantity) - Math.abs(a.quantity));
    }
    return rows;
  }, [
    selectedLocation,
    stockMovements,
    movSearch,
    movTypeFilter,
    movDateFrom,
    movDateTo,
    movSort,
    productsById,
  ]);

  const paginatedMovements = useMemo(() => {
    const start = (movPage - 1) * 15;
    return filteredLocationMovements.slice(start, start + 15);
  }, [filteredLocationMovements, movPage]);

  const openCreateModal = () => {
    const defaultBrId = activeBranchId || authorizedBranches[0]?.branchId || branches[0]?.branchId || '';
    const br = branchesById.get(defaultBrId);
    const existingCodes = inventoryLocations.map((l) => l.code);
    setEditingLocation(null);
    setFormBranchId(defaultBrId);
    setFormName('');
    setFormType('retail_store');
    setFormCustomType('');
    setFormCode(generateLocationCode(br?.branchCode || 'BR', 'retail_store', existingCodes));
    setFormDescription('');
    setFormAddress(br?.address || '');
    setFormManagerUserId('');
    setFormManagerName('');
    setFormStatus('active');
    setFormIsDefault(false);
    setFormIsSellable(true);
    setFormAllowNegative(false);
    setFormOpen(true);
  };

  const openEditModal = (loc: InventoryLocation) => {
    setEditingLocation(loc);
    setFormBranchId(loc.branchId);
    setFormName(loc.name);
    setFormCode(loc.code);
    setFormType(loc.locationType);
    setFormCustomType(loc.customTypeName || '');
    setFormDescription(loc.description || '');
    setFormAddress(loc.address || '');
    setFormManagerUserId(loc.managerUserId || '');
    setFormManagerName(loc.managerName || '');
    setFormStatus(loc.status);
    setFormIsDefault(loc.isDefault);
    setFormIsSellable(loc.isSellableLocation !== false);
    setFormAllowNegative(Boolean(loc.allowNegativeStock));
    setFormOpen(true);
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    setSubmitting(true);
    try {
      const br = branchesById.get(formBranchId);
      const selectedMgr = formManagerUserId ? usersById.get(formManagerUserId) : undefined;
      const mgrName = selectedMgr?.fullName || formManagerName.trim();

      if (editingLocation) {
        await updateInventoryLocation({
          locationId: editingLocation.locationId,
          organizationId: orgId,
          branchId: editingLocation.branchId,
          updates: {
            name: formName,
            code: formCode,
            locationType: formType,
            customTypeName: formType === 'other' ? formCustomType : '',
            description: formDescription,
            address: formAddress,
            managerUserId: formManagerUserId,
            managerName: mgrName,
            status: formStatus,
            isDefault: formIsDefault,
            isSellableLocation: formIsSellable,
            allowNegativeStock: formAllowNegative,
          },
          existingLocations: inventoryLocations,
        });
        notify('success', 'Location Updated', `"${formName}" settings saved.`);
      } else {
        await createInventoryLocation(
          {
            organizationId: orgId,
            branchId: formBranchId,
            branchCode: br?.branchCode || 'BR',
            name: formName,
            code: formCode,
            locationType: formType,
            customTypeName: formType === 'other' ? formCustomType : undefined,
            description: formDescription,
            address: formAddress,
            managerUserId: formManagerUserId || undefined,
            managerName: mgrName || undefined,
            assignedUserIds: formManagerUserId ? [formManagerUserId] : [],
            status: formStatus,
            isDefault: formIsDefault,
            isSellableLocation: formIsSellable,
            allowNegativeStock: formAllowNegative,
          },
          inventoryLocations
        );
        notify('success', 'Location Created', `"${formName}" is now ready for stock tracking.`);
      }
      setFormOpen(false);
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save location.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!confirmToggle) return;
    setSubmitting(true);
    try {
      const nextStatus = confirmToggle.status === 'active' ? 'inactive' : 'active';
      const branchLocs = inventoryLocations.filter((l) => l.branchId === confirmToggle.branchId);
      await toggleInventoryLocationStatus({
        location: confirmToggle,
        nextStatus,
        branchLocations: branchLocs,
      });
      notify(
        'success',
        nextStatus === 'active' ? 'Location Activated' : 'Location Deactivated',
        `"${confirmToggle.name}" is now ${nextStatus}.`
      );
      setConfirmToggle(null);
    } catch (err) {
      notify('error', 'Action Blocked', err instanceof Error ? err.message : 'Unable to update status.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddCustomType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    setSubmitting(true);
    try {
      await addCustomLocationType({
        organizationId: orgId,
        currentCustomTypes: customTypes,
        newTypeName: newCustomTypeName,
      });
      notify('success', 'Custom Type Added', `"${newCustomTypeName}" is now available.`);
      setNewCustomTypeName('');
      setCustomTypeOpen(false);
    } catch (err) {
      notify('error', 'Cannot Add Type', err instanceof Error ? err.message : 'Failed to add type.');
    } finally {
      setSubmitting(false);
    }
  };

  const openAccessModal = (loc: InventoryLocation) => {
    setAccessLocation(loc);
    setAccessManagerUserId(loc.managerUserId || '');
    setAccessManagerName(loc.managerName || '');
    setAccessAssignedUsers(loc.assignedUserIds || []);
    const validSet = new Set<LocationPermissionAction>(ALL_LOCATION_ACTIONS.map((a) => a.action));
    const parsedPerms: Record<string, LocationPermissionAction[]> = {};
    for (const [uid, actions] of Object.entries(loc.locationPermissions || {})) {
      parsedPerms[uid] = (actions || []).filter((a): a is LocationPermissionAction =>
        validSet.has(a as LocationPermissionAction)
      );
    }
    setAccessPermMatrix(parsedPerms);
  };

  const handleToggleUserAssignment = (uid: string) => {
    setAccessAssignedUsers((prev) => {
      if (prev.includes(uid)) {
        return prev.filter((id) => id !== uid);
      }
      return [...prev, uid];
    });
    setAccessPermMatrix((prev) => {
      if (prev[uid]) return prev;
      return { ...prev, [uid]: ['view', 'receive'] };
    });
  };

  const handleToggleUserAction = (uid: string, action: LocationPermissionAction) => {
    setAccessPermMatrix((prev) => {
      const current = prev[uid] || [];
      const next = current.includes(action)
        ? current.filter((a) => a !== action)
        : [...current, action];
      return { ...prev, [uid]: next };
    });
  };

  const handleSaveAccessConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessLocation) return;
    setSubmitting(true);
    try {
      const mgrUser = accessManagerUserId ? usersById.get(accessManagerUserId) : undefined;
      await updateLocationAccessConfig({
        location: accessLocation,
        managerUserId: accessManagerUserId,
        managerName: mgrUser?.fullName || accessManagerName,
        assignedUserIds: accessAssignedUsers,
        locationPermissions: accessPermMatrix,
      });
      notify('success', 'Permissions Saved', `Access matrix updated for "${accessLocation.name}".`);
      setAccessLocation(null);
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save permissions.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunMigration = async () => {
    if (!orgId) return;
    setMigrating(true);
    try {
      const res = await migrateOrganizationToMultiLocation({
        organizationId: orgId,
        branches,
        existingLocations: inventoryLocations,
        branchInventory,
        existingLocationInventory: locationInventory,
      });
      notify(
        'success',
        'Multi-Location Synced',
        `Created ${res.locationsCreated} default warehouse(s) and migrated ${res.inventoryRowsMigrated} product balance(s).`
      );
    } catch (err) {
      notify('error', 'Migration Error', err instanceof Error ? err.message : 'Unable to migrate stock.');
    } finally {
      setMigrating(false);
    }
  };

  const handleQuickAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLocation || !adjustTarget || !orgId) return;
    const parsedQty = Number(adjustQty);
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      notify('error', 'Invalid Quantity', 'Enter a valid non-negative quantity.');
      return;
    }
    setSubmitting(true);
    try {
      const movementType: StockMovementType =
        adjustMode === 'reduce'
          ? 'adjustment_reduce'
          : adjustMode === 'set'
            ? parsedQty >= adjustTarget.currentQty
              ? 'adjustment_add'
              : 'adjustment_reduce'
            : 'adjustment_add';

      await adjustLocationInventory({
        organizationId: orgId,
        branchId: selectedLocation.branchId,
        locationId: selectedLocation.locationId,
        locationName: selectedLocation.name,
        productId: adjustTarget.productId,
        productName: adjustTarget.productName,
        sku: adjustTarget.sku,
        movementType,
        quantityDelta: adjustMode === 'reduce' ? -parsedQty : parsedQty,
        setExactQuantity: adjustMode === 'set' ? parsedQty : undefined,
        reason: adjustReason.trim() || `Adjusted from ${selectedLocation.name} details`,
      });
      notify('success', 'Location Stock Adjusted', `Updated ${adjustTarget.productName} at ${selectedLocation.name}.`);
      setAdjustTarget(null);
      setAdjustQty('1');
      setAdjustReason('');
    } catch (err) {
      notify('error', 'Adjustment Failed', err instanceof Error ? err.message : 'Unable to adjust stock.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleArchiveLocationProduct = async () => {
    if (!selectedLocation || !archiveTarget || !orgId) return;
    if (archiveTarget.reserved > 0 || archiveTarget.inTransit > 0) {
      notify(
        'error',
        'Cannot Archive Product',
        'Release reserved stock or complete in-transit transfers before archiving this product from the location.'
      );
      return;
    }
    setSubmitting(true);
    try {
      const res = await setLocationProductArchiveStatus({
        organizationId: orgId,
        branchId: selectedLocation.branchId,
        locationId: selectedLocation.locationId,
        locationName: selectedLocation.name,
        productId: archiveTarget.productId,
        productName: archiveTarget.productName,
        nextStatus: 'archived',
      });
      notify(
        'success',
        'Product Archived',
        res.updatedCatalogProduct
          ? `Archived "${archiveTarget.productName}" at ${selectedLocation.name} and in Products & Catalog because it was the only location holding it.`
          : `Archived "${archiveTarget.productName}" at ${selectedLocation.name} only. It remains active in ${res.totalProductLocations - 1} other location(s) and in Products & Catalog.`
      );
      setArchiveTarget(null);
    } catch (err) {
      notify(
        'error',
        'Archive Failed',
        formatLocationActionError(err, 'Unable to archive product.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRestoreLocationProduct = async (row: {
    productId: string;
    productName: string;
    baseUnit: string;
  }) => {
    if (!selectedLocation || !orgId) return;
    setSubmitting(true);
    try {
      const res = await setLocationProductArchiveStatus({
        organizationId: orgId,
        branchId: selectedLocation.branchId,
        locationId: selectedLocation.locationId,
        locationName: selectedLocation.name,
        productId: row.productId,
        productName: row.productName,
        nextStatus: 'active',
      });
      notify(
        'success',
        'Product Restored',
        res.updatedCatalogProduct
          ? `Restored "${row.productName}" at ${selectedLocation.name} and in Products & Catalog.`
          : `Restored "${row.productName}" at ${selectedLocation.name}.`
      );
    } catch (err) {
      notify(
        'error',
        'Restore Failed',
        formatLocationActionError(err, 'Unable to restore product.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteArchivedLocationProduct = async () => {
    if (!selectedLocation || !deleteArchivedTarget || !orgId) return;
    setSubmitting(true);
    try {
      const res = await deleteArchivedLocationProduct({
        organizationId: orgId,
        branchId: selectedLocation.branchId,
        locationId: selectedLocation.locationId,
        locationName: selectedLocation.name,
        productId: deleteArchivedTarget.productId,
        productName: deleteArchivedTarget.productName,
      });
      notify(
        'success',
        res.deletedCatalogProduct ? 'Product Deleted Permanently' : 'Removed from Location',
        res.deletedCatalogProduct
          ? `Permanently deleted "${deleteArchivedTarget.productName}" from ${selectedLocation.name} and Products & Catalog.`
          : res.remainingLocations > 0
            ? `Removed "${deleteArchivedTarget.productName}" from ${selectedLocation.name} only. It remains in ${res.remainingLocations} other location(s) and in Products & Catalog.`
            : `Removed leftover record for "${deleteArchivedTarget.productName}" from ${selectedLocation.name}.`
      );
      setDeleteArchivedTarget(null);
    } catch (err) {
      notify(
        'error',
        'Delete Failed',
        formatLocationActionError(err, 'Unable to permanently delete archived product.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const branchObj = selectedLocation ? branchesById.get(selectedLocation.branchId) : undefined;

  return (
    <>
      {locationId ? (
        !selectedLocation || !selectedSummary ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => navigate('/locations')}
              className="api-pill-btn px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Warehouses & Locations
            </button>
            <EmptyState
              icon={<Warehouse className="w-6 h-6" />}
              title="Inventory Location Not Found"
              description="This location may not exist in your branch scope or is still syncing."
            />
          </div>
        ) : (
          <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigate('/locations')}
            className="api-pill-btn px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Warehouses & Locations
          </button>
          <div className="flex flex-wrap items-center gap-2">
            {canConfigurePermissions && (
              <button
                type="button"
                onClick={() => openAccessModal(selectedLocation)}
                className="api-pill-btn px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Shield className="w-3.5 h-3.5" />
                Staff & Permissions
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => openEditModal(selectedLocation)}
                className="api-pill-btn px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Edit Location
              </button>
            )}
            <Link
              to="/transfers?type=intra_branch"
              className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              New Internal Transfer
            </Link>
          </div>
        </div>

        <PageHeader
          breadcrumb={`Warehouses & Locations · ${branchObj?.branchName || selectedLocation.branchId}`}
          title={selectedLocation.name}
          subtitle={`${selectedLocation.code} · ${getLocationTypeLabel(
            selectedLocation.locationType,
            selectedLocation.customTypeName
          )}${selectedLocation.address ? ` · ${selectedLocation.address}` : ''}`}
          iconTone="teal"
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge tone={selectedLocation.status === 'active' ? 'success' : 'neutral'}>
                {selectedLocation.status === 'active' ? 'Active' : 'Inactive'}
              </StatusBadge>
              {selectedLocation.isDefault && <StatusBadge tone="blue">Default Branch Location</StatusBadge>}
              {selectedLocation.isSellableLocation !== false && (
                <StatusBadge tone="teal">POS Sellable</StatusBadge>
              )}
            </div>
          }
        />

        {/* Location Info Bar */}
        <div className="api-glass-card p-4 grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
          <div>
            <p className="text-[#64748B] dark:text-slate-400 font-medium">Assigned Branch</p>
            <p className="font-semibold text-[#172033] dark:text-white mt-0.5 flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5 text-teal-600" />
              {branchObj ? `${branchObj.branchCode} · ${branchObj.branchName}` : selectedLocation.branchId}
            </p>
          </div>
          <div>
            <p className="text-[#64748B] dark:text-slate-400 font-medium">Location Manager</p>
            <p className="font-semibold text-[#172033] dark:text-white mt-0.5 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-blue-600" />
              {selectedLocation.managerName || 'Unassigned'}
            </p>
          </div>
          <div>
            <p className="text-[#64748B] dark:text-slate-400 font-medium">Assigned Staff</p>
            <p className="font-semibold text-[#172033] dark:text-white mt-0.5">
              {(selectedLocation.assignedUserIds || []).length} user(s) configured
            </p>
          </div>
          <div>
            <p className="text-[#64748B] dark:text-slate-400 font-medium">Negative Stock Policy</p>
            <p className="font-semibold text-[#172033] dark:text-white mt-0.5">
              {selectedLocation.allowNegativeStock || organization?.allowNegativeInventory
                ? 'Allowed by Policy'
                : 'Strictly Blocked'}
            </p>
          </div>
        </div>

        {/* 6 KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
          <KpiCard
            title="Distinct Products"
            value={selectedSummary.distinctProducts}
            icon={<Layers className="w-4 h-4" />}
            iconTone="teal"
          />
          <KpiCard
            title="Total Stock Qty"
            value={selectedSummary.totalOnHandQty.toLocaleString()}
            icon={<Boxes className="w-4 h-4" />}
            iconTone="blue"
          />
          <KpiCard
            title="Total Stock Value"
            value={formatMoney(selectedSummary.totalStockValueMinor, currency)}
            icon={<Coins className="w-4 h-4" />}
            iconTone="success"
          />
          <KpiCard
            title="In Transit Units"
            value={selectedSummary.totalInTransitQty.toLocaleString()}
            icon={<ArrowLeftRight className="w-4 h-4" />}
            iconTone="info"
          />
          <KpiCard
            title="Low-Stock Items"
            value={selectedSummary.lowStockCount}
            icon={<AlertTriangle className="w-4 h-4" />}
            iconTone={selectedSummary.lowStockCount > 0 ? 'warning' : 'success'}
          />
          <KpiCard
            title="Out-of-Stock"
            value={selectedSummary.outOfStockCount}
            icon={<AlertTriangle className="w-4 h-4" />}
            iconTone={selectedSummary.outOfStockCount > 0 ? 'danger' : 'success'}
          />
        </div>

        {/* Sub-navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-2">
          {[
            { id: 'inventory', label: `Stored Inventory (${activeLocationInvCount})` },
            { id: 'alerts', label: `Low & Out of Stock (${alertInventoryRows.length})` },
            {
              id: 'transfers',
              label: `Transfers (${locationTransfers.incoming.length + locationTransfers.outgoing.length})`,
            },
            { id: 'movements', label: `Stock Movement History (${filteredLocationMovements.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDetailTab(tab.id as typeof detailTab)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                detailTab === tab.id
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'bg-white dark:bg-[#111C2E] text-[#475569] dark:text-slate-300 border border-[#E2E8F0] dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Stored Inventory */}
        {detailTab === 'inventory' && (
          <div className="space-y-3">
            <TableToolbar
              search={invSearch}
              onSearchChange={(v) => {
                setInvSearch(v);
                setInvPage(1);
              }}
              searchPlaceholder="Search product name, SKU, or bin..."
              filters={
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F5F7FB] dark:bg-[#0B1320] p-0.5 text-xs">
                    {(
                      [
                        { value: 'active', label: `Active (${activeLocationInvCount})` },
                        { value: 'archived', label: `Archived (${archivedLocationInvCount})` },
                        { value: 'all', label: 'All' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setInvArchiveFilter(opt.value);
                          setInvPage(1);
                        }}
                        className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                          invArchiveFilter === opt.value
                            ? 'bg-white dark:bg-[#17253B] text-[#172033] dark:text-white shadow-xs'
                            : 'text-slate-500 dark:text-slate-400 hover:text-[#172033] dark:hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <select
                    value={invHealthFilter}
                    onChange={(e) => {
                      setInvHealthFilter(e.target.value as typeof invHealthFilter);
                      setInvPage(1);
                    }}
                    className="px-2.5 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg"
                  >
                    <option value="all">All Stock Status</option>
                    <option value="healthy">Healthy</option>
                    <option value="low">Low Stock</option>
                    <option value="out">Out of Stock</option>
                  </select>
                  <select
                    value={invSort}
                    onChange={(e) => setInvSort(e.target.value as typeof invSort)}
                    className="px-2.5 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg"
                  >
                    <option value="name">Sort: Product A–Z</option>
                    <option value="qty_desc">Sort: Highest Quantity</option>
                    <option value="qty_asc">Sort: Lowest Quantity</option>
                    <option value="value_desc">Sort: Highest Value</option>
                  </select>
                </div>
              }
            />

            <div className="api-glass-card overflow-hidden">
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0E1829] text-[#64748B] dark:text-slate-400">
                      <th className="py-2.5 px-4 font-semibold">Product</th>
                      <th className="py-2.5 px-3 font-semibold">SKU</th>
                      <th className="py-2.5 px-3 font-semibold text-right">On Hand</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Available</th>
                      <th className="py-2.5 px-3 font-semibold text-right">In Transit</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Damaged</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Value</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                      {(canAdjust || canRemoveFromLocation) && (
                        <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                    {paginatedInvRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={canAdjust || canRemoveFromLocation ? 9 : 8}
                          className="py-8 text-center text-slate-500"
                        >
                          No stock records match your filter at this location yet.
                        </td>
                      </tr>
                    ) : (
                      paginatedInvRows.map((row) => (
                        <tr key={row.locationInventoryId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-4 font-semibold text-[#172033] dark:text-white">
                            {row.productName}
                            {row.binLabel && (
                              <span className="ml-2 text-[10px] font-normal text-slate-500">
                                Bin: {row.binLabel}
                              </span>
                            )}
                            {row.isOrphaned && (
                              <span className="block text-[10px] font-medium text-rose-600 dark:text-rose-400">
                                Removed from Products &amp; Catalog — delete to clear
                              </span>
                            )}
                            {!row.isOrphaned && row.isCatalogArchived && row.productLocationCount > 1 && (
                              <span className="block text-[10px] font-medium text-amber-600 dark:text-amber-400">
                                Archived in Products &amp; Catalog — restore there to reactivate
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-500">{row.sku}</td>
                          <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                            {row.qty} {row.baseUnit}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                            {row.avail}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-sky-600 dark:text-sky-400">
                            {row.inTransit}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-rose-600 dark:text-rose-400">
                            {row.damaged}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                            {formatMoney(row.valueMinor, currency)}
                          </td>
                          <td className="py-2.5 px-3">
                            {row.itemStatus === 'archived' ? (
                              <StatusBadge tone="neutral">Archived</StatusBadge>
                            ) : (
                              <StatusBadge
                                tone={
                                  row.health === 'untracked'
                                    ? 'neutral'
                                    : row.health === 'out'
                                      ? 'danger'
                                      : row.health === 'low'
                                        ? 'warning'
                                        : 'success'
                                }
                              >
                                {row.health === 'untracked'
                                  ? 'Untracked'
                                  : row.health === 'out'
                                    ? 'Out of Stock'
                                    : row.health === 'low'
                                      ? `Low (≤ ${row.reorder})`
                                      : 'Healthy'}
                              </StatusBadge>
                            )}
                          </td>
                          {(canAdjust || canRemoveFromLocation) && (
                            <td className="py-2.5 px-4 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {row.itemStatus === 'active' ? (
                                  <>
                                    {canAdjust && row.isTracked && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setAdjustTarget({
                                            productId: row.productId,
                                            productName: row.productName,
                                            sku: row.sku,
                                            currentQty: row.qty,
                                            baseUnit: row.baseUnit,
                                          });
                                          setAdjustMode('add');
                                          setAdjustQty('1');
                                          setAdjustReason('');
                                        }}
                                        className="px-2.5 py-1 rounded-md border border-[#E2E8F0] dark:border-slate-700 hover:border-blue-500 text-[11px] font-semibold"
                                      >
                                        Adjust
                                      </button>
                                    )}
                                    {canRemoveFromLocation && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setArchiveTarget({
                                            productId: row.productId,
                                            productName: row.productName,
                                            sku: row.sku,
                                            qty: row.qty,
                                            reserved: row.reserved,
                                            inTransit: row.inTransit,
                                            baseUnit: row.baseUnit,
                                            locationCount: row.productLocationCount,
                                          })
                                        }
                                        title={
                                          row.productLocationCount > 1
                                            ? `Archive ${row.productName} from ${selectedLocation.name} only`
                                            : `Archive ${row.productName} from ${selectedLocation.name} and Products & Catalog`
                                        }
                                        aria-label={
                                          row.productLocationCount > 1
                                            ? `Archive ${row.productName} from ${selectedLocation.name} only`
                                            : `Archive ${row.productName} from ${selectedLocation.name} and Products & Catalog`
                                        }
                                        className="api-pill-btn p-1.5 cursor-pointer"
                                      >
                                        <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                                      </button>
                                    )}
                                  </>
                                ) : (
                                  canRemoveFromLocation && (
                                    <>
                                      {!row.isOrphaned &&
                                        !(row.isCatalogArchived && row.productLocationCount > 1) && (
                                          <button
                                            type="button"
                                            disabled={submitting}
                                            onClick={() => void handleRestoreLocationProduct(row)}
                                            title={
                                              row.productLocationCount <= 1
                                                ? `Restore ${row.productName} here and in Products & Catalog`
                                                : `Restore ${row.productName} to ${selectedLocation.name}`
                                            }
                                            aria-label={
                                              row.productLocationCount <= 1
                                                ? `Restore ${row.productName} here and in Products & Catalog`
                                                : `Restore ${row.productName} to ${selectedLocation.name}`
                                            }
                                            className="api-pill-btn p-1.5 cursor-pointer disabled:opacity-50"
                                          >
                                            <RotateCcw className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                                          </button>
                                        )}
                                      <button
                                        type="button"
                                        disabled={submitting}
                                        onClick={() =>
                                          setDeleteArchivedTarget({
                                            productId: row.productId,
                                            productName: row.productName,
                                            sku: row.sku,
                                            qty: row.qty,
                                            reserved: row.reserved,
                                            inTransit: row.inTransit,
                                            baseUnit: row.baseUnit,
                                            locationCount: row.productLocationCount,
                                            isOrphaned: row.isOrphaned,
                                          })
                                        }
                                        title={
                                          row.productLocationCount > 1
                                            ? `Remove ${row.productName} from ${selectedLocation.name} only`
                                            : `Delete ${row.productName} permanently from ${selectedLocation.name} and Products & Catalog`
                                        }
                                        aria-label={
                                          row.productLocationCount > 1
                                            ? `Remove ${row.productName} from ${selectedLocation.name} only`
                                            : `Delete ${row.productName} permanently from ${selectedLocation.name} and Products & Catalog`
                                        }
                                        className="api-pill-btn p-1.5 border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer disabled:opacity-50"
                                      >
                                        <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                                      </button>
                                    </>
                                  )
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {paginatedInvRows.map((row) => (
                  <div key={row.locationInventoryId} className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-[#172033] dark:text-white truncate">{row.productName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{row.sku}{row.binLabel ? ` · Bin ${row.binLabel}` : ''}</p>
                      </div>
                      <StatusBadge tone={row.health === 'out' ? 'danger' : row.health === 'low' ? 'warning' : row.health === 'untracked' ? 'neutral' : 'success'}>
                        {row.itemStatus === 'archived' ? 'Archived' : row.health === 'untracked' ? 'Untracked' : row.health === 'out' ? 'Out' : row.health === 'low' ? 'Low' : 'Healthy'}
                      </StatusBadge>
                    </div>
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span>{row.qty} {row.baseUnit} · Avail {row.avail}</span>
                      <span className="font-bold">{formatMoney(row.valueMinor, currency)}</span>
                    </div>
                  </div>
                ))}
              </div>
              <TablePagination
                page={invPage}
                pageSize={15}
                totalItems={selectedInventoryRows.length}
                onPageChange={setInvPage}
              />
            </div>
          </div>
        )}

        {/* Tab 2: Low & Out-of-Stock Alerts */}
        {detailTab === 'alerts' && (
          <div className="api-glass-card overflow-hidden">
            {alertInventoryRows.length === 0 ? (
              <EmptyState
                icon={<PackageCheck className="w-6 h-6 text-emerald-600" />}
                title="No Low-Stock or Out-of-Stock Alerts"
                description="All tracked products at this location are above their reorder thresholds."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0E1829] text-[#64748B]">
                      <th className="py-2.5 px-4 font-semibold">Product</th>
                      <th className="py-2.5 px-3 font-semibold">SKU</th>
                      <th className="py-2.5 px-3 font-semibold text-right">On Hand</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Reorder Threshold</th>
                      <th className="py-2.5 px-3 font-semibold">Alert Level</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                    {alertInventoryRows.map((row) => (
                      <tr key={row.locationInventoryId}>
                        <td className="py-2.5 px-4 font-semibold">{row.productName}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-500">{row.sku}</td>
                        <td className="py-2.5 px-3 text-right font-bold tabular-nums">
                          {row.qty} {row.baseUnit}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">{row.reorder}</td>
                        <td className="py-2.5 px-3">
                          <StatusBadge tone={row.health === 'out' ? 'danger' : 'warning'}>
                            {row.health === 'out' ? 'Out of Stock' : 'Low Stock'}
                          </StatusBadge>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <Link
                            to="/transfers"
                            className="text-blue-600 dark:text-blue-400 font-semibold hover:underline"
                          >
                            Replenish via Transfer
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Recent Incoming & Outgoing Transfers */}
        {detailTab === 'transfers' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {[
              { title: 'Recent Incoming Transfers', list: locationTransfers.incoming },
              { title: 'Recent Outgoing Transfers', list: locationTransfers.outgoing },
            ].map((group) => (
              <div key={group.title} className="api-glass-card p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">{group.title}</h3>
                  <Link to="/transfers" className="text-xs font-semibold text-blue-600 hover:underline">
                    Open Transfers
                  </Link>
                </div>
                {group.list.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No transfers recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {group.list.slice(0, 10).map((t) => (
                      <div
                        key={t.transferId}
                        className="p-2.5 rounded-lg border border-[#E2E8F0] dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#172033] dark:text-white truncate">
                            {t.transferNumber}
                            {t.transferType === 'intra_branch' && (
                              <span className="ml-1.5 text-[10px] font-semibold text-teal-600">
                                (Internal)
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {t.sourceLocation || t.sourceBranchId} → {t.destinationLocation || t.destinationBranchId}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <StatusBadge
                            tone={
                              t.status === 'completed' || t.status === 'received'
                                ? 'success'
                                : t.status === 'rejected' || t.status === 'cancelled'
                                  ? 'danger'
                                  : 'info'
                            }
                          >
                            {t.status.replace(/_/g, ' ')}
                          </StatusBadge>
                          <p className="text-[10px] text-slate-400 mt-0.5">{t.transferDate || 'Transfer'}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Tab 4: Stock Movement History (Search, Filter, Sort, Pagination) */}
        {detailTab === 'movements' && (
          <div className="space-y-3">
            <TableToolbar
              search={movSearch}
              onSearchChange={(v) => {
                setMovSearch(v);
                setMovPage(1);
              }}
              searchPlaceholder="Search product, SKU, reference, reason..."
              filters={
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={movTypeFilter}
                    onChange={(e) => {
                      setMovTypeFilter(e.target.value);
                      setMovPage(1);
                    }}
                    className="px-2.5 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg"
                  >
                    <option value="all">All Movement Types</option>
                    <option value="sale">Sale</option>
                    <option value="purchase_receipt">Purchase Receipt</option>
                    <option value="transfer_out">Transfer Out</option>
                    <option value="transfer_in">Transfer In</option>
                    <option value="adjustment_add">Adjustment (+)</option>
                    <option value="adjustment_reduce">Adjustment (-)</option>
                    <option value="stock_count">Stocktake</option>
                    <option value="refund_restock">Refund Restock</option>
                  </select>
                  <input
                    type="date"
                    value={movDateFrom}
                    onChange={(e) => {
                      setMovDateFrom(e.target.value);
                      setMovPage(1);
                    }}
                    className="px-2 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg"
                    title="From date"
                  />
                  <input
                    type="date"
                    value={movDateTo}
                    onChange={(e) => {
                      setMovDateTo(e.target.value);
                      setMovPage(1);
                    }}
                    className="px-2 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg"
                    title="To date"
                  />
                  <select
                    value={movSort}
                    onChange={(e) => setMovSort(e.target.value as typeof movSort)}
                    className="px-2.5 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg"
                  >
                    <option value="newest">Newest First</option>
                    <option value="oldest">Oldest First</option>
                    <option value="qty_desc">Largest Quantity</option>
                  </select>
                </div>
              }
            />

            <div className="api-glass-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0E1829] text-[#64748B]">
                      <th className="py-2.5 px-4 font-semibold">Date</th>
                      <th className="py-2.5 px-3 font-semibold">Product</th>
                      <th className="py-2.5 px-3 font-semibold">Type</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Qty Change</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Balance</th>
                      <th className="py-2.5 px-4 font-semibold">Reference / Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                    {paginatedMovements.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500">
                          No stock movements found for this location.
                        </td>
                      </tr>
                    ) : (
                      paginatedMovements.map((m) => {
                        const prod = productsById.get(m.productId);
                        return (
                          <tr key={m.movementId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="py-2.5 px-4 whitespace-nowrap text-slate-500">
                              {formatDateTime(m.createdAt)}
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-[#172033] dark:text-white">
                              {prod?.name || m.productId}
                            </td>
                            <td className="py-2.5 px-3">
                              <StatusBadge tone="neutral">{m.movementType.replace(/_/g, ' ')}</StatusBadge>
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-bold tabular-nums ${
                                m.quantity > 0
                                  ? 'text-emerald-600'
                                  : m.quantity < 0
                                    ? 'text-rose-600'
                                    : ''
                              }`}
                            >
                              {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums">
                              {m.previousQuantity} → <strong>{m.newQuantity}</strong>
                            </td>
                            <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                              {m.referenceNumber ? `[${m.referenceNumber}] ` : ''}
                              {m.reason || '—'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <TablePagination
                page={movPage}
                pageSize={15}
                totalItems={filteredLocationMovements.length}
                onPageChange={setMovPage}
              />
            </div>
          </div>
        )}

        {/* Quick Stock Adjust Modal */}
        {adjustTarget && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <form
              onSubmit={handleQuickAdjustSubmit}
              className="w-full max-w-md api-glass-card p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                    Adjust Location Stock
                  </h3>
                  <p className="text-xs text-slate-500">
                    {adjustTarget.productName} · {selectedLocation.name} (Current: {adjustTarget.currentQty} {adjustTarget.baseUnit})
                  </p>
                </div>
                <button type="button" onClick={() => setAdjustTarget(null)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'add', label: 'Add (+)' },
                  { id: 'reduce', label: 'Reduce (-)' },
                  { id: 'set', label: 'Set Exact' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAdjustMode(opt.id as typeof adjustMode)}
                    className={`py-2 rounded-lg text-xs font-semibold border ${
                      adjustMode === opt.id
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'border-[#E2E8F0] dark:border-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Quantity ({adjustTarget.baseUnit})
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Reason / Reference</label>
                <input
                  type="text"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Cycle count reconciliation, damage, restock..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="api-pill-btn px-3 py-1.5 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Save Adjustment'}
                </button>
              </div>
            </form>
          </div>
        )}
          </div>
        )
      ) : (
        <div className="space-y-5">
      <PageHeader
        breadcrumb="Inventory Management · Multi-Location Architecture"
        title="Warehouses & Locations"
        subtitle="Manage warehouses, stockrooms, cold rooms, retail stores, and sales floors across branches."
        icon={<Warehouse className="w-5 h-5" />}
        iconTone="teal"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManage && unmigratedBranchCount > 0 && (
              <button
                type="button"
                onClick={handleRunMigration}
                disabled={migrating}
                className="api-pill-btn px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${migrating ? 'animate-spin' : ''}`} />
                {migrating ? 'Migrating...' : `Sync ${unmigratedBranchCount} Legacy Branch(es)`}
              </button>
            )}
            {(isSuperAdmin || hasPermission('organizations.customLocationTypes') || canManage) && (
              <button
                type="button"
                onClick={() => setCustomTypeOpen(true)}
                className="api-pill-btn px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Custom Type
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={openCreateModal}
                className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
              >
                <Plus className="w-4 h-4" />
                New Location
              </button>
            )}
          </div>
        }
      />

      {/* 6 Required Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
        <KpiCard
          title="Total Branches"
          value={overviewKpis.activeBranches}
          icon={<Building2 className="w-4 h-4" />}
          iconTone="blue"
        />
        <KpiCard
          title="Total Warehouses"
          value={overviewKpis.totalWarehouses}
          icon={<Warehouse className="w-4 h-4" />}
          iconTone="teal"
        />
        <KpiCard
          title="Total Locations"
          value={overviewKpis.totalLocations}
          icon={<MapPin className="w-4 h-4" />}
          iconTone="indigo"
        />
        <KpiCard
          title="Products Tracked"
          value={overviewKpis.totalProductsAcrossLocations}
          icon={<Boxes className="w-4 h-4" />}
          iconTone="violet"
        />
        <KpiCard
          title="Total Stock Value"
          value={formatMoney(overviewKpis.totalStockValueMinor, currency)}
          icon={<Coins className="w-4 h-4" />}
          iconTone="success"
        />
        <KpiCard
          title="Low-Stock Locations"
          value={overviewKpis.locationsWithLowStock}
          icon={<AlertTriangle className="w-4 h-4" />}
          iconTone={overviewKpis.locationsWithLowStock > 0 ? 'warning' : 'success'}
        />
      </div>

      {/* Filters & Toolbar */}
      <TableToolbar
        search={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        searchPlaceholder="Search location name, code, branch, or manager..."
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Branches</option>
              {authorizedBranches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.branchCode} · {b.branchName}
                </option>
              ))}
            </select>
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Location Types</option>
              {PRESET_LOCATION_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as typeof statusFilter);
                setPage(1);
              }}
              className="px-2.5 py-1.5 text-xs bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="inactive">Inactive Only</option>
            </select>
          </div>
        }
      />

      {/* Locations Table */}
      <div className="api-glass-card overflow-hidden">
        {paginatedSummaries.length === 0 ? (
          <EmptyState
            icon={<Warehouse className="w-6 h-6" />}
            title="No Inventory Locations Found"
            description="Create warehouses, retail stores, cold rooms, or stockrooms under your branches to track location stock."
            action={
              canCreate ? (
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
                >
                  Create First Location
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0E1829] text-[#64748B] dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Location</th>
                    <th className="py-3 px-3 font-semibold">Branch</th>
                    <th className="py-3 px-3 font-semibold">Type</th>
                    <th className="py-3 px-3 font-semibold">Manager / Staff</th>
                    <th className="py-3 px-3 font-semibold text-right">SKUs / Qty</th>
                    <th className="py-3 px-3 font-semibold text-right">Stock Value</th>
                    <th className="py-3 px-3 font-semibold">Health & Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {paginatedSummaries.map((item) => {
                    const loc = item.location;
                    return (
                      <tr key={loc.locationId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <Link
                              to={`/locations/${loc.locationId}`}
                              className="font-bold text-[#172033] dark:text-white hover:text-[#2563EB] dark:hover:text-blue-400"
                            >
                              {loc.name}
                            </Link>
                            {loc.isDefault && <StatusBadge tone="blue">Default</StatusBadge>}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {loc.code}
                            {loc.isSellableLocation !== false && (
                              <span className="ml-2 font-sans text-teal-600 dark:text-teal-400">
                                · POS Sellable
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-semibold text-[#172033] dark:text-slate-200">
                            {item.branchName}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">{item.branchCode}</p>
                        </td>
                        <td className="py-3 px-3">
                          <StatusBadge tone="teal">
                            {getLocationTypeLabel(loc.locationType, loc.customTypeName)}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-medium text-[#172033] dark:text-slate-200">
                            {loc.managerName || '—'}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {(loc.assignedUserIds || []).length} assigned user(s)
                          </p>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums">
                          <p className="font-bold text-[#172033] dark:text-white">
                            {item.totalOnHandQty.toLocaleString()}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {item.distinctProducts} product(s)
                          </p>
                        </td>
                        <td className="py-3 px-3 text-right font-bold tabular-nums text-[#172033] dark:text-white">
                          {formatMoney(item.totalStockValueMinor, currency)}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <StatusBadge tone={loc.status === 'active' ? 'success' : 'neutral'}>
                              {loc.status === 'active' ? 'Active' : 'Inactive'}
                            </StatusBadge>
                            {item.outOfStockCount > 0 && (
                              <StatusBadge tone="danger">{item.outOfStockCount} OOS</StatusBadge>
                            )}
                            {item.lowStockCount > 0 && (
                              <StatusBadge tone="warning">{item.lowStockCount} Low</StatusBadge>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Link
                              to={`/locations/${loc.locationId}`}
                              className="p-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="View location details"
                            >
                              <Eye className="w-3.5 h-3.5 text-blue-600" />
                            </Link>
                            {canConfigurePermissions && (
                              <button
                                type="button"
                                onClick={() => openAccessModal(loc)}
                                className="p-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Staff & permissions"
                              >
                                <Shield className="w-3.5 h-3.5 text-indigo-600" />
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openEditModal(loc)}
                                className="p-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Edit location"
                              >
                                <Edit2 className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => setConfirmToggle(loc)}
                                className="p-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title={loc.status === 'active' ? 'Deactivate' : 'Activate'}
                              >
                                <Power
                                  className={`w-3.5 h-3.5 ${
                                    loc.status === 'active' ? 'text-amber-600' : 'text-emerald-600'
                                  }`}
                                />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalItems={filteredSummaries.length}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </div>
  )}

      {/* Create / Edit Location Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveLocation}
            className="w-full max-w-xl api-glass-card p-5 space-y-4 my-6"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-[#172033] dark:text-white">
                  {editingLocation ? `Edit Location · ${editingLocation.name}` : 'Create Inventory Location'}
                </h2>
                <p className="text-xs text-slate-500">
                  Organisation: {organization?.businessName || 'Current Tenant'} (automatically inherited)
                </p>
              </div>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Branch *</label>
                <select
                  required
                  disabled={Boolean(editingLocation)}
                  value={formBranchId}
                  onChange={(e) => {
                    const nextBrId = e.target.value;
                    setFormBranchId(nextBrId);
                    if (!editingLocation) {
                      const br = branchesById.get(nextBrId);
                      setFormCode(
                        generateLocationCode(
                          br?.branchCode || 'BR',
                          formType,
                          inventoryLocations.map((l) => l.code)
                        )
                      );
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] disabled:opacity-60"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.branchCode} · {b.branchName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Location Type *</label>
                <select
                  value={formType}
                  onChange={(e) => {
                    const nextType = e.target.value as PresetLocationType;
                    setFormType(nextType);
                    const meta = PRESET_LOCATION_TYPES.find((t) => t.value === nextType);
                    if (!editingLocation) {
                      const br = branchesById.get(formBranchId);
                      setFormCode(
                        generateLocationCode(
                          br?.branchCode || 'BR',
                          nextType,
                          inventoryLocations.map((l) => l.code)
                        )
                      );
                      if (meta) setFormIsSellable(meta.defaultSellable);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                >
                  {PRESET_LOCATION_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              {formType === 'other' && (
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Custom Location Type Name *</label>
                  <input
                    type="text"
                    required
                    list="org-custom-location-types"
                    value={formCustomType}
                    onChange={(e) => setFormCustomType(e.target.value)}
                    placeholder="e.g., Bonded Annex, Pharmacy Vault, Wholesale Depot"
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                  />
                  <datalist id="org-custom-location-types">
                    {customTypes.map((ct) => (
                      <option key={ct} value={ct} />
                    ))}
                  </datalist>
                </div>
              )}

              <div>
                <label className="block font-semibold mb-1">Location Name *</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g., Cold Room A, Main Warehouse"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Location Code *</label>
                <input
                  type="text"
                  required
                  value={formCode}
                  onChange={(e) => setFormCode(e.target.value.toUpperCase())}
                  placeholder="ACC-WH-01"
                  className="w-full px-3 py-2 font-mono rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Location Manager (Optional)</label>
                <select
                  value={formManagerUserId}
                  onChange={(e) => {
                    const uid = e.target.value;
                    setFormManagerUserId(uid);
                    const u = usersById.get(uid);
                    if (u) setFormManagerName(u.fullName);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                >
                  <option value="">-- Select Staff Manager --</option>
                  {users.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.fullName} ({u.email})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Status</label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as 'active' | 'inactive')}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Physical Address (Optional)</label>
                <input
                  type="text"
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                  placeholder="Building / aisle / street address"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Description</label>
                <textarea
                  rows={2}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Purpose of this storage area, temperature control, bin structure..."
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                />
              </div>

              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formIsDefault}
                    onChange={(e) => setFormIsDefault(e.target.checked)}
                  />
                  <span>Default Branch Location</span>
                </label>
                <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formIsSellable}
                    onChange={(e) => setFormIsSellable(e.target.checked)}
                  />
                  <span>POS Sellable</span>
                </label>
                <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formAllowNegative}
                    onChange={(e) => setFormAllowNegative(e.target.checked)}
                  />
                  <span>Allow Negative Stock</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="api-pill-btn px-3.5 py-2 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
              >
                {submitting ? 'Saving...' : editingLocation ? 'Update Location' : 'Create Location'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Custom Location Type Modal */}
      {customTypeOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleAddCustomType} className="w-full max-w-md api-glass-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Custom Location Types
              </h3>
              <button type="button" onClick={() => setCustomTypeOpen(false)} className="p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            {customTypes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {customTypes.map((ct) => (
                  <StatusBadge key={ct} tone="teal">
                    {ct}
                  </StatusBadge>
                ))}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1">New Custom Location Type</label>
              <input
                type="text"
                required
                value={newCustomTypeName}
                onChange={(e) => setNewCustomTypeName(e.target.value)}
                placeholder="e.g., Refrigerated Bay, Packaging Zone"
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCustomTypeOpen(false)}
                className="api-pill-btn px-3 py-1.5 text-xs"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
              >
                Add Type
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Location Access & Staff Permissions Modal */}
      {accessLocation && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveAccessConfig}
            className="w-full max-w-2xl api-glass-card p-5 space-y-4 my-6"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-[#172033] dark:text-white">
                  Staff & Location Permissions · {accessLocation.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Assign responsible manager, authorized staff, and granular location actions.
                </p>
              </div>
              <button type="button" onClick={() => setAccessLocation(null)} className="p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Location Manager</label>
                <select
                  value={accessManagerUserId}
                  onChange={(e) => {
                    const uid = e.target.value;
                    setAccessManagerUserId(uid);
                    const u = usersById.get(uid);
                    setAccessManagerName(u?.fullName || '');
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                >
                  <option value="">-- Unassigned --</option>
                  {users.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.fullName} ({u.email})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Manager Display Name</label>
                <input
                  type="text"
                  value={accessManagerName}
                  onChange={(e) => setAccessManagerName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
                />
              </div>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              <p className="text-xs font-semibold text-[#172033] dark:text-white">
                Assigned Staff & Granular Actions
              </p>
              {users.length === 0 ? (
                <p className="text-xs text-slate-500">No staff users found in this organization.</p>
              ) : (
                users.map((u) => {
                  const isAssigned = accessAssignedUsers.includes(u.uid);
                  const userActions = accessPermMatrix[u.uid] || [];
                  return (
                    <div
                      key={u.uid}
                      className="p-2.5 rounded-lg border border-[#E2E8F0] dark:border-slate-800 space-y-2 text-xs"
                    >
                      <label className="flex items-center justify-between cursor-pointer">
                        <span className="flex items-center gap-2 font-semibold">
                          <input
                            type="checkbox"
                            checked={isAssigned}
                            onChange={() => handleToggleUserAssignment(u.uid)}
                          />
                          {u.fullName}
                          <span className="font-normal text-slate-500">({u.email})</span>
                        </span>
                        {isAssigned && <StatusBadge tone="success">Assigned</StatusBadge>}
                      </label>
                      {isAssigned && (
                        <div className="flex flex-wrap gap-2 pl-5">
                          {ALL_LOCATION_ACTIONS.map((item) => {
                            const checked = userActions.includes(item.action);
                            return (
                              <label
                                key={item.action}
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                                  checked
                                    ? 'bg-blue-50 border-blue-300 text-blue-700 dark:bg-blue-950/60 dark:border-blue-700 dark:text-blue-300'
                                    : 'border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => handleToggleUserAction(u.uid, item.action)}
                                />
                                {item.label}
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAccessLocation(null)}
                className="api-pill-btn px-3.5 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Save Permissions'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Activate / Deactivate Confirmation */}
      <ConfirmDialog
        open={Boolean(confirmToggle)}
        title={
          confirmToggle?.status === 'active'
            ? `Deactivate "${confirmToggle?.name}"?`
            : `Activate "${confirmToggle?.name}"?`
        }
        description={
          confirmToggle?.status === 'active'
            ? 'Inactive locations cannot be used for new transfers, purchases, or POS checkouts. Historical balances and audit logs remain preserved.'
            : 'Reactivating this location will make it selectable for transfers and inventory operations again.'
        }
        confirmLabel={confirmToggle?.status === 'active' ? 'Deactivate Location' : 'Activate Location'}
        destructive={confirmToggle?.status === 'active'}
        loading={submitting}
        onConfirm={handleToggleStatus}
        onCancel={() => setConfirmToggle(null)}
      />

      {/* Archive Product Confirmation (only cascades to catalog if this is the product's sole location) */}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={`Archive "${archiveTarget?.productName || ''}"?`}
        description={
          archiveTarget && (archiveTarget.reserved > 0 || archiveTarget.inTransit > 0)
            ? `This item still has ${archiveTarget.reserved} reserved and ${archiveTarget.inTransit} in-transit unit(s) at ${selectedLocation?.name || 'this location'}. Release reserved stock or complete transfers before archiving it.`
            : archiveTarget && archiveTarget.locationCount > 1
              ? `"${archiveTarget.productName}" exists in ${archiveTarget.locationCount} locations. Archiving here hides it from ${selectedLocation?.name || 'this location'} only — Products & Catalog and the other ${archiveTarget.locationCount - 1} location(s) stay active.`
              : `This is the only location holding "${archiveTarget?.productName || 'this product'}". Archiving here will also archive it in Products & Catalog. You can restore it or permanently delete it from Archived.`
        }
        confirmLabel={
          archiveTarget && archiveTarget.locationCount > 1
            ? 'Archive from Location'
            : 'Archive Product'
        }
        destructive={false}
        loading={submitting}
        onConfirm={handleArchiveLocationProduct}
        onCancel={() => setArchiveTarget(null)}
      />

      {/* Permanently Delete Archived Product Confirmation (only cascades to catalog if this is the sole location) */}
      <ConfirmDialog
        open={Boolean(deleteArchivedTarget)}
        title={
          deleteArchivedTarget && deleteArchivedTarget.locationCount > 1
            ? `Remove "${deleteArchivedTarget.productName}" from ${selectedLocation?.name || 'this location'}?`
            : `Permanently delete "${deleteArchivedTarget?.productName || ''}"?`
        }
        description={
          deleteArchivedTarget && deleteArchivedTarget.locationCount > 1
            ? `"${deleteArchivedTarget.productName}" exists in ${deleteArchivedTarget.locationCount} locations. Removing it here deletes only its record at ${selectedLocation?.name || 'this location'} — Products & Catalog and the other ${deleteArchivedTarget.locationCount - 1} location(s) remain untouched. This cannot be undone.`
            : deleteArchivedTarget?.isOrphaned
              ? `This removes the leftover archived record for "${deleteArchivedTarget.productName}" from ${selectedLocation?.name || 'this location'}. It was already deleted from Products & Catalog.`
              : `This is the only location holding "${deleteArchivedTarget?.productName || 'this product'}". Removing it permanently deletes the product from ${selectedLocation?.name || 'this location'}, branch stock records, and Products & Catalog. Historical sales, stock movements, and audit logs remain preserved. This cannot be undone.`
        }
        confirmLabel={
          deleteArchivedTarget && deleteArchivedTarget.locationCount > 1
            ? 'Remove from Location'
            : 'Delete Permanently'
        }
        destructive={true}
        loading={submitting}
        onConfirm={handleDeleteArchivedLocationProduct}
        onCancel={() => setDeleteArchivedTarget(null)}
      />
    </>
  );
}
