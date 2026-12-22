import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Banknote,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  PackageCheck,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { PrintOptionsModal } from '../components/PrintOptionsModal';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import {
  convertToBaseQty,
  getPurchaseUnitsForProduct,
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatDateTime, formatMoney, getDateKey, toMinorUnits } from '../lib/money';
import { validateProductLocationAssignment } from '../lib/multiLocationInventory';
import { recordPurchaseReturn } from '../services/inventoryEngine';
import { resolveEffectiveBranchLocation } from '../services/locationService';
import {
  createPurchaseOrder,
  createSupplier,
  fetchPurchaseItems,
  updatePurchaseWorkflow,
} from '../services/operationsService';
import type { Product, Purchase, PurchaseItem } from '../types/pos';

function addDaysToKey(dateKey: string, days: number): string {
  const safeDays = Math.max(0, Math.round(days));
  const [y, m, d] = dateKey.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + safeDays);
  return dt.toISOString().slice(0, 10);
}

interface ReceiveLineDraft {
  itemId: string;
  productId: string;
  productName: string;
  unitCode: string;
  ordered: number;
  alreadyReceived: number;
  remaining: number;
  receiveNowStr: string;
  allowDecimal: boolean;
}

interface AutoReorderNavState {
  autoReorderItems?: Array<{ productId: string; quantity: number }>;
  branchId?: string;
}

interface DraftLine {
  productId: string;
  productName: string;
  unitCode: string;
  unitName: string;
  conversionFactor: number;
  baseUnit: string;
  allowDecimalQty: boolean;
  quantity: number;
  unitCostStr: string;
  discountStr: string;
  taxStr: string;
}

function buildDraftLineFromProduct(prod: Product): DraftLine {
  const norm = normalizeProduct(prod);
  const purchaseUnits = getPurchaseUnitsForProduct(prod);
  const chosen = purchaseUnits[0] || norm.units[0];
  const factor = chosen?.conversionFactor && chosen.conversionFactor > 0 ? chosen.conversionFactor : 1;
  const costMinor = Math.round((prod.costPriceMinor || 0) * factor);
  return {
    productId: prod.productId,
    productName: prod.name,
    unitCode: chosen?.unitCode || norm.baseUnit,
    unitName: chosen?.unitName || norm.baseUnit,
    conversionFactor: factor,
    baseUnit: norm.baseUnit,
    allowDecimalQty: norm.allowDecimalQty,
    quantity: norm.allowDecimalQty ? 1 : 10,
    unitCostStr: (costMinor / 100).toFixed(2),
    discountStr: '0.00',
    taxStr: '0.00',
  };
}

export default function PurchasesPage() {
  const { organization, authorizedBranches, activeBranchId, hasPermission } = useAuth();
  const { purchases, suppliers, products, inventoryLocations, locationInventory } = useData();
  const { notify } = useToast();

  const location = useLocation();
  const navigate = useNavigate();

  const canCreate = hasPermission('purchases.create');
  const canApprove = hasPermission('purchases.approve');
  const canManageSuppliers = hasPermission('suppliers.manage');
  const currency = organization?.currencySymbol || 'GH₵';
  const todayKey = getDateKey();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [createOpen, setCreateOpen] = useState(false);
  const [poBranchId, setPoBranchId] = useState(activeBranchId);
  const [poLocationId, setPoLocationId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [paymentTermsDays, setPaymentTermsDays] = useState<number>(30);
  const [poDueDate, setPoDueDate] = useState<string>(() => addDaysToKey(getDateKey(), 30));
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [showQuickSupplier, setShowQuickSupplier] = useState(false);
  const [quickSupplierName, setQuickSupplierName] = useState('');
  const [quickSupplierPhone, setQuickSupplierPhone] = useState('');
  const [savingSupplier, setSavingSupplier] = useState(false);

  const [selectedPurchaseId, setSelectedPurchaseId] = useState<string | null>(null);
  const [detailPo, setDetailPo] = useState<Purchase | null>(null);
  const [detailItems, setDetailItems] = useState<PurchaseItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [receiveModalPo, setReceiveModalPo] = useState<Purchase | null>(null);
  const [receiveLocationId, setReceiveLocationId] = useState('');
  const [receiveLines, setReceiveLines] = useState<ReceiveLineDraft[]>([]);
  const [loadingReceiveItems, setLoadingReceiveItems] = useState(false);
  const [landedCostStr, setLandedCostStr] = useState('0.00');
  const [paymentModalPo, setPaymentModalPo] = useState<Purchase | null>(null);
  const [paymentAmountStr, setPaymentAmountStr] = useState('');
  const [printPoOpen, setPrintPoOpen] = useState(false);
  const [returnTarget, setReturnTarget] = useState<{
    po: Purchase;
    item: PurchaseItem;
  } | null>(null);
  const [returnUnitCode, setReturnUnitCode] = useState('');
  const [returnQtyStr, setReturnQtyStr] = useState('1');
  const [returnReason, setReturnReason] = useState('Damaged or supplier return');

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of authorizedBranches) map.set(b.branchId, `${b.branchCode} · ${b.branchName}`);
    return map;
  }, [authorizedBranches]);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.productId, p);
    return map;
  }, [products]);

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.status === 'active'),
    [suppliers]
  );

  const activeProducts = useMemo(() => {
    const targetBranch = poBranchId || activeBranchId;
    return products.filter(
      (p) => isProductAvailableAtBranch(p, targetBranch) && normalizeProduct(p).canPurchase
    );
  }, [products, poBranchId, activeBranchId]);

  const deferredSearch = useDeferredValue(search);
  const filteredPurchases = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return purchases.filter((po) => {
      if (statusFilter !== 'all' && po.status !== statusFilter) return false;
      if (branchFilter !== 'all' && po.branchId !== branchFilter) return false;
      if (!q) return true;
      return (
        po.purchaseNumber.toLowerCase().includes(q) ||
        (po.supplierName || '').toLowerCase().includes(q) ||
        (po.invoiceNumber || '').toLowerCase().includes(q)
      );
    });
  }, [purchases, deferredSearch, statusFilter, branchFilter]);

  useEffect(() => {
    setPage(1);
  }, [deferredSearch, statusFilter, branchFilter]);

  const paginatedPurchases = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredPurchases.slice(start, start + pageSize);
  }, [filteredPurchases, page]);

  const purchaseKpis = useMemo(() => {
    let pendingOrApproved = 0;
    let receivedCount = 0;
    let totalSpendMinor = 0;
    let balanceDueMinor = 0;
    for (const po of filteredPurchases) {
      if (
        po.status === 'pending_approval' ||
        po.status === 'approved' ||
        po.status === 'partially_received'
      ) {
        pendingOrApproved += 1;
      }
      if (po.status === 'received') receivedCount += 1;
      if (po.status !== 'rejected') {
        totalSpendMinor += po.totalMinor;
        balanceDueMinor += Math.max(0, po.totalMinor - po.paidMinor);
      }
    }
    return {
      totalCount: filteredPurchases.length,
      pendingOrApproved,
      receivedCount,
      totalSpendMinor,
      balanceDueMinor,
    };
  }, [filteredPurchases]);

  useEffect(() => {
    const state = location.state as AutoReorderNavState | null;
    if (!state?.autoReorderItems || state.autoReorderItems.length === 0 || !canCreate) return;
    if (products.length === 0) return;

    const targetBranch = state.branchId || activeBranchId || authorizedBranches[0]?.branchId || '';
    const nextLines: DraftLine[] = [];
    for (const req of state.autoReorderItems) {
      const prod = productById.get(req.productId);
      if (!prod || !isProductAvailableAtBranch(prod, targetBranch)) continue;
      const line = buildDraftLineFromProduct(prod);
      const suggested = Math.max(line.allowDecimalQty ? 1 : 1, roundStockQty(req.quantity));
      nextLines.push({
        ...line,
        quantity: suggested,
      });
    }

    setPoBranchId(targetBranch);
    setPoLocationId(
      resolveEffectiveBranchLocation({
        branchId: targetBranch,
        locations: inventoryLocations,
      }).location?.locationId || ''
    );
    setSupplierId(activeSuppliers[0]?.supplierId || '');
    setInvoiceNumber('');
    setPaymentTermsDays(30);
    setPoDueDate(addDaysToKey(getDateKey(), 30));
    setShowQuickSupplier(activeSuppliers.length === 0 && canManageSuppliers);
    setQuickSupplierName('');
    setQuickSupplierPhone('');
    const nextBranchLines = nextLines;
    setLines(nextBranchLines);
    setCreateOpen(true);

    navigate(location.pathname, { replace: true, state: null });
  }, [
    location.state,
    location.pathname,
    navigate,
    canCreate,
    products.length,
    productById,
    activeBranchId,
    authorizedBranches,
    activeSuppliers,
    canManageSuppliers,
    inventoryLocations,
  ]);

  const resolveDefaultReceiveLocationId = (branchId: string) => {
    const resolved = resolveEffectiveBranchLocation({
      branchId,
      locations: inventoryLocations,
    });
    return resolved.location?.locationId || '';
  };

  const checkProductForLocation = (params: {
    branchId: string;
    locationId: string;
    productId: string;
    productName: string;
  }) => {
    const prod = productById.get(params.productId);
    if (prod && !normalizeProduct(prod).trackInventory) {
      return {
        allowed: true,
        outcome: 'new_to_locations' as const,
        existingLocationIds: [] as string[],
        existingLocationNames: [] as string[],
      };
    }
    const locObj = params.locationId
      ? inventoryLocations.find((l) => l.locationId === params.locationId)
      : undefined;
    return validateProductLocationAssignment({
      branchId: params.branchId,
      targetLocationId: params.locationId,
      targetLocationName: locObj?.name,
      productId: params.productId,
      productName: prod?.name || params.productName,
      products,
      locationInventory,
      locations: inventoryLocations,
    });
  };

  const openCreateModal = () => {
    const targetBranch = activeBranchId || authorizedBranches[0]?.branchId || '';
    const defaultLocId = resolveDefaultReceiveLocationId(targetBranch);
    setPoBranchId(targetBranch);
    setPoLocationId(defaultLocId);
    setSupplierId(activeSuppliers[0]?.supplierId || '');
    setInvoiceNumber('');
    setPaymentTermsDays(30);
    setPoDueDate(addDaysToKey(getDateKey(), 30));
    setShowQuickSupplier(activeSuppliers.length === 0 && canManageSuppliers);
    setQuickSupplierName('');
    setQuickSupplierPhone('');
    const branchProds = products.filter(
      (p) => isProductAvailableAtBranch(p, targetBranch) && normalizeProduct(p).canPurchase
    );
    const preferredProd =
      branchProds.find(
        (p) =>
          checkProductForLocation({
            branchId: targetBranch,
            locationId: defaultLocId,
            productId: p.productId,
            productName: p.name,
          }).allowed
      ) || branchProds[0];
    setLines(preferredProd ? [buildDraftLineFromProduct(preferredProd)] : []);
    setCreateOpen(true);
  };

  const handleQuickCreateSupplier = async () => {
    if (!organization) return;
    const cleanName = quickSupplierName.trim();
    if (cleanName.length < 2) {
      notify('error', 'Supplier Name Required', 'Enter at least 2 characters for supplier name.');
      return;
    }
    setSavingSupplier(true);
    try {
      const newId = await createSupplier(organization.organizationId, {
        name: cleanName,
        phone: quickSupplierPhone.trim() || undefined,
      });
      setSupplierId(newId);
      setShowQuickSupplier(false);
      setQuickSupplierName('');
      setQuickSupplierPhone('');
      notify('success', 'Supplier Added', `${cleanName} is ready for this purchase order.`);
    } catch (err) {
      notify('error', 'Add Supplier Failed', err instanceof Error ? err.message : 'Unable to add supplier.');
    } finally {
      setSavingSupplier(false);
    }
  };

  const addDraftLine = () => {
    if (activeProducts.length === 0) return;
    const preferredProd =
      activeProducts.find(
        (p) =>
          checkProductForLocation({
            branchId: poBranchId,
            locationId: poLocationId,
            productId: p.productId,
            productName: p.name,
          }).allowed
      ) || activeProducts[0];
    setLines((prev) => [buildDraftLineFromProduct(preferredProd), ...prev]);
  };

  const updateLineProduct = (idx: number, prodId: string) => {
    const prod = activeProducts.find((p) => p.productId === prodId);
    if (!prod) return;
    setLines((prev) => prev.map((l, i) => (i === idx ? buildDraftLineFromProduct(prod) : l)));
  };

  const updateLineUnit = (idx: number, unitCode: string) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const prod = productById.get(l.productId);
        if (!prod) return l;
        const units = getPurchaseUnitsForProduct(prod);
        const target = units.find((u) => u.unitCode === unitCode) || normalizeProduct(prod).units[0];
        if (!target) return l;
        const factor = target.conversionFactor > 0 ? target.conversionFactor : 1;
        const costMinor = Math.round((prod.costPriceMinor || 0) * factor);
        return {
          ...l,
          unitCode: target.unitCode,
          unitName: target.unitName,
          conversionFactor: factor,
          unitCostStr: (costMinor / 100).toFixed(2),
        };
      })
    );
  };

  const draftSummary = useMemo(() => {
    let subtotal = 0;
    let discount = 0;
    let tax = 0;
    for (const l of lines) {
      subtotal += Math.round(Math.max(0, l.quantity) * Math.max(0, toMinorUnits(l.unitCostStr)));
      discount += Math.max(0, toMinorUnits(l.discountStr));
      tax += Math.max(0, toMinorUnits(l.taxStr));
    }
    return {
      subtotal,
      discount,
      tax,
      total: Math.max(0, subtotal - discount + tax),
    };
  }, [lines]);

  const handleCreatePo = async (submitForApproval: boolean) => {
    if (!organization) return;
    if (!poBranchId) {
      notify('error', 'Missing Branch', 'Select a destination branch.');
      return;
    }
    const sup = suppliers.find((s) => s.supplierId === supplierId);
    if (!sup) {
      notify('error', 'Missing Supplier', 'Select a supplier before creating the PO.');
      return;
    }
    if (lines.length === 0) {
      notify('error', 'Empty Order', 'Add at least one line item.');
      return;
    }
    for (const l of lines) {
      if (!Number.isFinite(l.quantity) || l.quantity <= 0) {
        notify('error', 'Invalid Quantity', `Enter a quantity greater than zero for ${l.productName}.`);
        return;
      }
    }

    const branchActiveLocs = inventoryLocations.filter(
      (l) => l.branchId === poBranchId && l.status === 'active'
    );
    const destLocObj = poLocationId
      ? branchActiveLocs.find((l) => l.locationId === poLocationId)
      : undefined;
    if (branchActiveLocs.length > 0 && !destLocObj) {
      notify(
        'error',
        'Missing Receiving Location',
        'Select which warehouse or internal location will receive this purchase order.'
      );
      return;
    }

    if (destLocObj) {
      for (const l of lines) {
        const locCheck = checkProductForLocation({
          branchId: poBranchId,
          locationId: destLocObj.locationId,
          productId: l.productId,
          productName: l.productName,
        });
        if (!locCheck.allowed) {
          notify(
            'error',
            'Product Belongs to Another Location',
            locCheck.message ||
              `Product "${l.productName}" already exists in another location.`
          );
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      await createPurchaseOrder({
        organizationId: organization.organizationId,
        branchId: poBranchId,
        destinationLocationId: destLocObj?.locationId || undefined,
        destinationLocationName: destLocObj?.name || undefined,
        supplierId: sup.supplierId,
        supplierName: sup.name,
        invoiceNumber: invoiceNumber.trim() || undefined,
        supplierPaymentTermsDays: paymentTermsDays,
        dueDate: poDueDate.trim() || undefined,
        submitForApproval,
        items: lines.map((l) => ({
          productId: l.productId,
          productName: l.productName,
          unitCode: l.unitCode,
          unitName: l.unitName,
          conversionFactor: l.conversionFactor,
          quantity: roundStockQty(l.quantity),
          unitCostMinor: Math.max(0, toMinorUnits(l.unitCostStr)),
          discountMinor: Math.max(0, toMinorUnits(l.discountStr)),
          taxMinor: Math.max(0, toMinorUnits(l.taxStr)),
        })),
      });
      notify(
        'success',
        submitForApproval ? 'PO Submitted' : 'Draft PO Created',
        `Purchase order for ${sup.name} recorded.`
      );
      setCreateOpen(false);
    } catch (err) {
      notify('error', 'Create PO Failed', err instanceof Error ? err.message : 'Error creating PO.');
    } finally {
      setSubmitting(false);
    }
  };

  const openPoDetail = async (po: Purchase) => {
    if (!organization) return;
    setDetailPo(po);
    setLoadingItems(true);
    try {
      const items = await fetchPurchaseItems(po.purchaseId, organization.organizationId);
      setDetailItems(items);
    } catch (err) {
      notify('error', 'Load Error', err instanceof Error ? err.message : 'Unable to load PO items.');
    } finally {
      setLoadingItems(false);
    }
  };

  const openReceiveModal = async (po: Purchase) => {
    if (!organization) return;
    setReceiveModalPo(po);
    setReceiveLocationId(
      resolveEffectiveBranchLocation({
        branchId: po.branchId,
        preferredLocationId: po.destinationLocationId,
        locations: inventoryLocations,
      }).location?.locationId || ''
    );
    setLandedCostStr('0.00');
    setLoadingReceiveItems(true);
    try {
      const items = await fetchPurchaseItems(po.purchaseId, organization.organizationId);
      setReceiveLines(
        items.map((it) => {
          const alreadyReceived = Math.max(0, roundStockQty(Number(it.receivedQuantity || 0)));
          const remaining = Math.max(0, roundStockQty(it.quantity - alreadyReceived));
          const prod = productById.get(it.productId);
          const allowDecimal = prod ? normalizeProduct(prod).allowDecimalQty : false;
          return {
            itemId: it.itemId,
            productId: it.productId,
            productName: it.productName,
            unitCode: it.unitCode || 'PCS',
            ordered: it.quantity,
            alreadyReceived,
            remaining,
            receiveNowStr: remaining > 0 ? String(remaining) : '0',
            allowDecimal,
          };
        })
      );
    } catch (err) {
      notify('error', 'Load Error', err instanceof Error ? err.message : 'Unable to load PO items.');
      setReceiveModalPo(null);
    } finally {
      setLoadingReceiveItems(false);
    }
  };

  const handleConfirmReceiveLines = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !receiveModalPo) return;
    const receivedItems = receiveLines.map((row) => {
      const parsed = Math.max(0, Number.parseFloat(row.receiveNowStr) || 0);
      return {
        itemId: row.itemId,
        receiveNowQty: Math.min(row.remaining, roundStockQty(parsed)),
      };
    });
    const totalToReceive = receivedItems.reduce((s, r) => s + r.receiveNowQty, 0);
    if (totalToReceive <= 0) {
      notify('error', 'Nothing to Receive', 'Enter a Receive Now quantity greater than zero.');
      return;
    }

    const recLocObj = receiveLocationId
      ? inventoryLocations.find((l) => l.locationId === receiveLocationId)
      : undefined;

    if (recLocObj) {
      for (const entry of receivedItems) {
        if (entry.receiveNowQty <= 0) continue;
        const row = receiveLines.find((r) => r.itemId === entry.itemId);
        if (!row) continue;
        const locCheck = checkProductForLocation({
          branchId: receiveModalPo.branchId,
          locationId: recLocObj.locationId,
          productId: row.productId,
          productName: row.productName,
        });
        if (!locCheck.allowed) {
          notify(
            'error',
            'Product Belongs to Another Location',
            locCheck.message ||
              `Product "${row.productName}" already exists in another location.`
          );
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      await updatePurchaseWorkflow({
        purchaseId: receiveModalPo.purchaseId,
        organizationId: organization.organizationId,
        branchId: receiveModalPo.branchId,
        action: 'receive',
        destinationLocationId: recLocObj?.locationId || undefined,
        destinationLocationName: recLocObj?.name || undefined,
        landedCostMinor: Math.max(0, toMinorUnits(landedCostStr)),
        receivedItems,
      });
      notify(
        'success',
        'Goods Received Into Stock',
        `Stock updated for ${receiveModalPo.purchaseNumber}.`
      );
      setReceiveModalPo(null);
      setDetailPo(null);
    } catch (err) {
      notify('error', 'Receive Failed', err instanceof Error ? err.message : 'Failed to receive PO.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWorkflow = async (
    po: Purchase,
    action: 'submit' | 'approve' | 'reject' | 'receive'
  ) => {
    if (!organization) return;
    if (action === 'receive') {
      await openReceiveModal(po);
      return;
    }
    setSubmitting(true);
    try {
      await updatePurchaseWorkflow({
        purchaseId: po.purchaseId,
        organizationId: organization.organizationId,
        branchId: po.branchId,
        action,
      });
      notify('success', 'Purchase Order Updated', `${po.purchaseNumber} action: ${action}`);
      setDetailPo(null);
    } catch (err) {
      notify('error', 'Action Failed', err instanceof Error ? err.message : 'Failed to update PO.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !paymentModalPo) return;
    const addedMinor = toMinorUnits(paymentAmountStr);
    if (addedMinor <= 0) {
      notify('error', 'Invalid Amount', 'Enter a positive payment amount.');
      return;
    }
    const currentPaid = Math.max(0, Math.round(Number(paymentModalPo.paidMinor || 0)));
    const nextPaid = Math.min(paymentModalPo.totalMinor, currentPaid + addedMinor);
    setSubmitting(true);
    try {
      await updatePurchaseWorkflow({
        purchaseId: paymentModalPo.purchaseId,
        organizationId: organization.organizationId,
        branchId: paymentModalPo.branchId,
        action: 'record_payment',
        paidMinor: nextPaid,
      });
      notify(
        'success',
        'Supplier Payment Recorded',
        `${formatMoney(addedMinor, currency)} applied to ${paymentModalPo.purchaseNumber}.`
      );
      setPaymentModalPo(null);
    } catch (err) {
      notify('error', 'Payment Failed', err instanceof Error ? err.message : 'Failed to save payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const openPurchaseReturnModal = (po: Purchase, item: PurchaseItem) => {
    const prod = productById.get(item.productId);
    const norm = prod ? normalizeProduct(prod) : null;
    const defaultUnit = item.unitCode || norm?.baseUnit || 'PCS';
    setReturnTarget({ po, item });
    setReturnUnitCode(defaultUnit);
    setReturnQtyStr('1');
    setReturnReason('Damaged or supplier return');
  };

  const handleSubmitPurchaseReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !returnTarget) return;
    const qty = Number(returnQtyStr);
    if (!Number.isFinite(qty) || qty <= 0) {
      notify('error', 'Invalid Return Qty', 'Enter a positive return quantity.');
      return;
    }
    const cleanReason = returnReason.trim();
    if (cleanReason.length < 3) {
      notify('error', 'Reason Required', 'Provide a reason for the purchase return.');
      return;
    }
    const prod = productById.get(returnTarget.item.productId);
    const units = prod ? getPurchaseUnitsForProduct(prod) : [];
    const matchedUnit =
      units.find((u) => u.unitCode === returnUnitCode) ||
      (prod ? normalizeProduct(prod).units.find((u) => u.unitCode === returnUnitCode) : undefined);
    const factor =
      matchedUnit?.conversionFactor ||
      (returnUnitCode === returnTarget.item.unitCode ? returnTarget.item.conversionFactor || 1 : 1);

    setSubmitting(true);
    try {
      await recordPurchaseReturn({
        organizationId: organization.organizationId,
        branchId: returnTarget.po.branchId,
        purchaseId: returnTarget.po.purchaseId,
        purchaseNumber: returnTarget.po.purchaseNumber,
        productId: returnTarget.item.productId,
        productName: returnTarget.item.productName,
        unitCode: returnUnitCode || returnTarget.item.unitCode || 'PCS',
        conversionFactor: factor,
        returnQuantity: roundStockQty(qty),
        reason: cleanReason,
      });
      notify(
        'success',
        'Purchase Return Posted',
        `Returned ${qty} ${returnUnitCode || 'PCS'} of ${returnTarget.item.productName} and deducted branch stock.`
      );
      setReturnTarget(null);
    } catch (err) {
      notify(
        'error',
        'Purchase Return Failed',
        err instanceof Error ? err.message : 'Unable to post purchase return.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const statusTone = (
    status: Purchase['status']
  ): 'success' | 'blue' | 'warning' | 'danger' | 'neutral' => {
    switch (status) {
      case 'received':
        return 'success';
      case 'partially_received':
        return 'warning';
      case 'approved':
        return 'blue';
      case 'pending_approval':
        return 'warning';
      case 'rejected':
        return 'danger';
      default:
        return 'neutral';
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Purchases & Goods Receiving"
        subtitle="Issue branch purchase orders, approve supplier invoices, and atomically receive goods into stock."
        breadcrumb="Procurement / Purchase Orders"
        icon={<ClipboardList className="w-5 h-5" />}
        actions={
          canCreate ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              New Purchase Order
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Purchase Orders"
          value={purchaseKpis.totalCount}
          icon={<ClipboardList className="w-4 h-4" />}
          iconTone="blue"
          subtitle="Filtered procurement orders"
        />
        <KpiCard
          title="In Approval / Transit"
          value={purchaseKpis.pendingOrApproved}
          icon={<Clock className="w-4 h-4" />}
          iconTone={purchaseKpis.pendingOrApproved > 0 ? 'warning' : 'navy'}
          subtitle="Awaiting approval or receipt"
        />
        <KpiCard
          title="Goods Received"
          value={purchaseKpis.receivedCount}
          icon={<PackageCheck className="w-4 h-4" />}
          iconTone="teal"
          subtitle="Posted to branch inventory"
        />
        <KpiCard
          title="Payable Balance Due"
          value={formatMoney(purchaseKpis.balanceDueMinor, currency)}
          icon={<Banknote className="w-4 h-4" />}
          iconTone={purchaseKpis.balanceDueMinor > 0 ? 'warning' : 'navy'}
          subtitle={`of ${formatMoney(purchaseKpis.totalSpendMinor, currency)} ordered`}
        />
      </div>

      {/* Filters */}
      <div className="api-glass-card p-3 flex flex-col md:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search PO number, supplier, or invoice..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
          />
        </div>
        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
        >
          <option value="all">All Authorized Branches</option>
          {authorizedBranches.map((b) => (
            <option key={b.branchId} value={b.branchId}>
              {b.branchCode} — {b.branchName}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
        >
          <option value="all">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="pending_approval">Pending Approval</option>
          <option value="approved">Approved (Awaiting Receipt)</option>
          <option value="partially_received">Partially Received (Backorder)</option>
          <option value="received">Received</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>

      {/* PO Table */}
      <div className="api-glass-card overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="api-glass-header-strip text-xs font-semibold text-slate-700 dark:text-slate-200">
              <tr>
                <th className="py-2.5 px-4">PO Number</th>
                <th className="py-2.5 px-4">Supplier / Invoice</th>
                <th className="py-2.5 px-4">Branch</th>
                <th className="py-2.5 px-4 text-right">Total</th>
                <th className="py-2.5 px-4 text-right">Paid</th>
                <th className="py-2.5 px-4 text-right">Balance</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-xs">
              {filteredPurchases.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 px-4">
                    <EmptyState
                      icon={<ClipboardList className="w-5 h-5" />}
                      title="No purchase orders found"
                      description="No purchase orders match the selected branch, status, or search filter."
                    />
                  </td>
                </tr>
              ) : (
                paginatedPurchases.map((po) => {
                  const balance = Math.max(0, po.totalMinor - po.paidMinor);
                  const isRowActive =
                    detailPo?.purchaseId === po.purchaseId ||
                    paymentModalPo?.purchaseId === po.purchaseId ||
                    selectedPurchaseId === po.purchaseId;
                  return (
                    <tr
                      key={po.purchaseId}
                      data-active={isRowActive ? 'true' : undefined}
                      aria-selected={isRowActive}
                      onClick={() => setSelectedPurchaseId(po.purchaseId)}
                      className="cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <p className="font-mono font-semibold text-[#172033] dark:text-white">
                          {po.purchaseNumber}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                          {formatDateTime(po.createdAt)}
                        </p>
                      </td>
                      <td className="py-2.5 px-4">
                        <p className="font-semibold text-[#172033] dark:text-white">
                          {po.supplierName || po.supplierId}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                          Inv: {po.invoiceNumber || '—'}
                          {po.dueDate ? (
                            <span
                              className={
                                balance > 0 && po.dueDate < todayKey
                                  ? ' · text-[#DC2626] dark:text-red-400 font-semibold'
                                  : ' · text-slate-500 dark:text-slate-400'
                              }
                            >
                              {` · Due: ${po.dueDate}`}
                            </span>
                          ) : null}
                        </p>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 dark:text-slate-200">
                        <div>{branchMap.get(po.branchId) || po.branchId}</div>
                        {po.destinationLocationName && (
                          <div className="text-[11px] text-[#0D9488] dark:text-teal-400 font-medium">
                            Loc: {po.destinationLocationName}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-white">
                        {formatMoney(po.totalMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                        {formatMoney(po.paidMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        <span
                          className={
                            balance > 0
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-slate-600 dark:text-slate-300'
                          }
                        >
                          {formatMoney(balance, currency)}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 capitalize">
                        <StatusBadge tone={statusTone(po.status)}>
                          {po.status.replace('_', ' ')}
                        </StatusBadge>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openPoDetail(po)}
                            className="api-pill-btn p-1.5 cursor-pointer"
                            title="Inspect PO"
                          >
                            <Eye className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          </button>
                          {po.status === 'draft' && canCreate && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => void handleWorkflow(po, 'submit')}
                              className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/20 whitespace-nowrap shrink-0 transition-all cursor-pointer"
                            >
                              Submit
                            </button>
                          )}
                          {po.status === 'pending_approval' && canApprove && (
                            <>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleWorkflow(po, 'approve')}
                                className="p-1.5 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white shadow-sm shadow-emerald-600/20 transition-all cursor-pointer"
                                title="Approve PO"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 enterprise-swing" />
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleWorkflow(po, 'reject')}
                                className="p-1.5 rounded-xl bg-gradient-to-br from-rose-600 to-red-600 hover:from-rose-700 hover:to-red-700 text-white shadow-sm shadow-rose-600/20 transition-all cursor-pointer"
                                title="Reject PO"
                              >
                                <XCircle className="w-3.5 h-3.5 enterprise-swing" />
                              </button>
                            </>
                          )}
                          {(po.status === 'approved' || po.status === 'partially_received') &&
                            canApprove && (
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void openReceiveModal(po)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-semibold shadow-sm shadow-emerald-600/20 whitespace-nowrap shrink-0 transition-all cursor-pointer"
                              >
                                <PackageCheck className="w-3.5 h-3.5 enterprise-swing" />
                                {po.status === 'partially_received'
                                  ? 'Receive Backorder'
                                  : 'Receive Goods'}
                              </button>
                            )}
                          {(po.status === 'approved' ||
                            po.status === 'partially_received' ||
                            po.status === 'received') &&
                            balance > 0 &&
                            canApprove && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentModalPo(po);
                                  setPaymentAmountStr((balance / 100).toFixed(2));
                                }}
                                className="api-pill-btn p-1.5 cursor-pointer"
                                title="Record supplier payment"
                              >
                                <Wallet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                              </button>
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
        <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
          {paginatedPurchases.map((po) => {
            const balance = Math.max(0, po.totalMinor - po.paidMinor);
            return (
              <div key={po.purchaseId} className="p-3.5 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono font-bold text-[#172033] dark:text-white">{po.purchaseNumber}</p>
                    <p className="text-[11px] text-slate-500 truncate">{po.supplierName || po.supplierId}</p>
                  </div>
                  <StatusBadge tone={statusTone(po.status)}>{po.status.replace('_', ' ')}</StatusBadge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono">
                    <strong>{formatMoney(po.totalMinor, currency)}</strong> · Bal {formatMoney(balance, currency)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => void openPoDetail(po)} className="api-pill-btn px-2.5 py-1 text-[11px] font-semibold">View</button>
                    {(po.status === 'approved' || po.status === 'partially_received') && canApprove && (
                      <button type="button" onClick={() => void openReceiveModal(po)} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold">Receive</button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <TablePagination
          page={page}
          pageSize={pageSize}
          totalItems={filteredPurchases.length}
          onPageChange={setPage}
        />
      </div>

      {/* Create PO Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-4xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <span className="api-medallion w-8 h-8 shrink-0">
                <ClipboardList className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
              </span>
              <h3 className="text-base font-bold text-[#172033] dark:text-white">Create Purchase Order</h3>
            </div>

            <div className="space-y-3 mb-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Receiving Branch *
                  </label>
                  <select
                    value={poBranchId}
                    onChange={(e) => {
                      const nextBranch = e.target.value;
                      setPoBranchId(nextBranch);
                      setPoLocationId(resolveDefaultReceiveLocationId(nextBranch));
                      const allowedIds = new Set(
                        products
                          .filter((p) => isProductAvailableAtBranch(p, nextBranch) && normalizeProduct(p).canPurchase)
                          .map((p) => p.productId)
                      );
                      setLines((prev) => prev.filter((l) => allowedIds.has(l.productId)));
                    }}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {authorizedBranches.map((b) => (
                      <option key={b.branchId} value={b.branchId}>
                        {b.branchCode} — {b.branchName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Receiving Warehouse / Location *
                  </label>
                  <select
                    value={poLocationId}
                    onChange={(e) => setPoLocationId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {inventoryLocations.filter(
                      (l) => l.branchId === poBranchId && l.status === 'active'
                    ).length === 0 ? (
                      <option value="">Default Branch Location</option>
                    ) : (
                      inventoryLocations
                        .filter((l) => l.branchId === poBranchId && l.status === 'active')
                        .map((loc) => (
                          <option key={loc.locationId} value={loc.locationId}>
                            {loc.code} — {loc.name}
                            {loc.isDefault ? ' (Default)' : ''}
                          </option>
                        ))
                    )}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Supplier *
                    </label>
                    {canManageSuppliers && (
                      <button
                        type="button"
                        onClick={() => setShowQuickSupplier((v) => !v)}
                        className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {showQuickSupplier ? 'Use Existing' : '+ Quick Add'}
                      </button>
                    )}
                  </div>
                  {activeSuppliers.length === 0 && !showQuickSupplier ? (
                    <div className="px-3 py-2 text-xs bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl text-amber-800 dark:text-amber-300">
                      No active suppliers yet.{' '}
                      <Link to="/suppliers" className="font-semibold underline">
                        Add Supplier
                      </Link>
                    </div>
                  ) : (
                    <select
                      value={supplierId}
                      onChange={(e) => setSupplierId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="">Select supplier...</option>
                      {activeSuppliers.map((s) => (
                        <option key={s.supplierId} value={s.supplierId}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Supplier Invoice #
                  </label>
                  <input
                    type="text"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    placeholder="Optional reference"
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Payment Terms
                  </label>
                  <select
                    value={paymentTermsDays}
                    onChange={(e) => {
                      const days = Number(e.target.value);
                      setPaymentTermsDays(days);
                      setPoDueDate(addDaysToKey(getDateKey(), days));
                    }}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value={0}>Immediate (Due on Receipt)</option>
                    <option value={7}>Net 7 Days</option>
                    <option value={14}>Net 14 Days</option>
                    <option value={30}>Net 30 Days</option>
                    <option value={45}>Net 45 Days</option>
                    <option value={60}>Net 60 Days</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Payment Due Date
                  </label>
                  <input
                    type="date"
                    value={poDueDate}
                    onChange={(e) => setPoDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
            </div>

            {showQuickSupplier && canManageSuppliers && (
              <div className="mb-4 p-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex flex-col sm:flex-row items-end gap-2">
                <div className="flex-1 w-full">
                  <label className="block text-[11px] font-semibold text-emerald-900 dark:text-emerald-300 mb-1">
                    New Supplier Name *
                  </label>
                  <input
                    type="text"
                    value={quickSupplierName}
                    onChange={(e) => setQuickSupplierName(e.target.value)}
                    placeholder="e.g. Accra Wholesale Ltd."
                    className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 border border-[#E2E8F0] dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="sm:w-44 w-full">
                  <label className="block text-[11px] font-semibold text-emerald-900 dark:text-emerald-300 mb-1">
                    Phone (Optional)
                  </label>
                  <input
                    type="text"
                    value={quickSupplierPhone}
                    onChange={(e) => setQuickSupplierPhone(e.target.value)}
                    placeholder="+233..."
                    className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 border border-[#E2E8F0] dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <button
                  type="button"
                  disabled={savingSupplier}
                  onClick={() => void handleQuickCreateSupplier()}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  {savingSupplier ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            )}

            <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden mb-4">
              <div className="api-glass-header-strip px-3.5 py-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Order Line Items</span>
                <button
                  type="button"
                  disabled={activeProducts.length === 0}
                  onClick={addDraftLine}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Line
                </button>
              </div>
              {activeProducts.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-600 dark:text-slate-300">
                  No purchasable items in catalog yet.{' '}
                  <Link to="/products" className="font-semibold text-[#2563EB] dark:text-blue-400 underline">
                    Add a purchasable item first
                  </Link>{' '}
                  to populate purchase order lines.
                </div>
              ) : (
                <div className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {lines.map((line, idx) => {
                    const lineProd = productById.get(line.productId);
                    const purchaseUnits = lineProd ? getPurchaseUnitsForProduct(lineProd) : [];
                    const unitOptions =
                      purchaseUnits.length > 0
                        ? purchaseUnits
                        : lineProd
                          ? normalizeProduct(lineProd).units
                          : [];
                    const baseTotal =
                      line.quantity > 0
                        ? convertToBaseQty(line.quantity, line.conversionFactor, line.allowDecimalQty)
                        : 0;
                    const lineLocCheck = poLocationId
                      ? checkProductForLocation({
                          branchId: poBranchId,
                          locationId: poLocationId,
                          productId: line.productId,
                          productName: line.productName,
                        })
                      : null;
                    return (
                      <div key={idx} className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Item
                          </label>
                          <select
                            value={line.productId}
                            onChange={(e) => updateLineProduct(idx, e.target.value)}
                            className={`w-full px-2.5 py-1.5 text-sm border rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] ${
                              lineLocCheck && !lineLocCheck.allowed
                                ? 'border-rose-500 dark:border-rose-500'
                                : 'border-[#E2E8F0] dark:border-slate-700'
                            }`}
                          >
                            {activeProducts.map((p) => {
                              const optCheck = poLocationId
                                ? checkProductForLocation({
                                    branchId: poBranchId,
                                    locationId: poLocationId,
                                    productId: p.productId,
                                    productName: p.name,
                                  })
                                : null;
                              const tag =
                                optCheck?.outcome === 'conflict_other_location'
                                  ? ` — @ ${optCheck.existingLocationNames.join(', ')}`
                                  : optCheck?.outcome === 'existing_same_location'
                                    ? ' — In this location'
                                    : '';
                              return (
                                <option key={p.productId} value={p.productId}>
                                  {p.name} ({p.sku}){tag}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Purchase Unit
                          </label>
                          <select
                            value={line.unitCode}
                            onChange={(e) => updateLineUnit(idx, e.target.value)}
                            className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                          >
                            {unitOptions.map((u) => (
                              <option key={u.unitCode} value={u.unitCode}>
                                {u.unitCode} (×{u.conversionFactor})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Qty ({line.unitCode})
                          </label>
                          <input
                            type="number"
                            min={line.allowDecimalQty ? '0.01' : '1'}
                            step={line.allowDecimalQty ? '0.01' : '1'}
                            value={line.quantity || ''}
                            onChange={(e) => {
                              const parsed = Number.parseFloat(e.target.value);
                              setLines((prev) =>
                                prev.map((l, i) =>
                                  i === idx
                                    ? {
                                        ...l,
                                        quantity: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                                      }
                                    : l
                                )
                              );
                            }}
                            className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Cost / {line.unitCode}
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={line.unitCostStr}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l, i) =>
                                  i === idx ? { ...l, unitCostStr: e.target.value } : l
                                )
                              )
                            }
                            className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                          />
                        </div>
                        <div className="sm:col-span-1">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Disc.
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={line.discountStr}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l, i) =>
                                  i === idx ? { ...l, discountStr: e.target.value } : l
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                          />
                        </div>
                        <div className="sm:col-span-1">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Tax
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={line.taxStr}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l, i) => (i === idx ? { ...l, taxStr: e.target.value } : l))
                              )
                            }
                            className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                          />
                        </div>
                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl cursor-pointer"
                            aria-label="Remove line"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="sm:col-span-12 space-y-1">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                            Base receipt: <strong className="text-[#172033] dark:text-slate-200">{baseTotal} {line.baseUnit}</strong>
                            {line.conversionFactor !== 1 && ` (${line.quantity} ${line.unitCode} × ${line.conversionFactor})`}
                            {lineLocCheck?.outcome === 'existing_same_location' && (
                              <span className="ml-2 text-emerald-700 dark:text-emerald-400 font-sans font-medium">
                                · Will add quantity to existing stock in this location
                              </span>
                            )}
                            {lineLocCheck?.outcome === 'new_to_locations' && poLocationId && (
                              <span className="ml-2 text-[#2563EB] dark:text-blue-400 font-sans font-medium">
                                · New to this location (will be added on receipt)
                              </span>
                            )}
                          </div>
                          {lineLocCheck && !lineLocCheck.allowed && (
                            <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-lg px-2.5 py-1">
                              {lineLocCheck.message}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#F5F7FB] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 mb-5">
              <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                <span>Subtotal: {formatMoney(draftSummary.subtotal, currency)}</span>
                <span>Discount: -{formatMoney(draftSummary.discount, currency)}</span>
                <span>Tax: {formatMoney(draftSummary.tax, currency)}</span>
              </div>
              <div className="text-sm font-bold text-[#172033] dark:text-white font-mono tabular-nums">
                Total: {formatMoney(draftSummary.total, currency)}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCreatePo(false)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#172033] dark:text-white disabled:opacity-50 cursor-pointer"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCreatePo(true)}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitting ? 'Submitting...' : 'Submit for Approval'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PO Detail Modal */}
      {detailPo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-3xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
              <div>
                <h3 className="text-base font-bold text-[#172033] dark:text-white font-mono">
                  {detailPo.purchaseNumber}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  {detailPo.supplierName} · {branchMap.get(detailPo.branchId) || detailPo.branchId}
                </p>
              </div>
              <StatusBadge tone={statusTone(detailPo.status)}>
                {detailPo.status.replace('_', ' ')}
              </StatusBadge>
            </div>

            {loadingItems ? (
              <p className="py-8 text-center text-sm text-slate-600 dark:text-slate-300">Loading order items...</p>
            ) : (
              <table className="w-full text-left border-collapse mb-4">
                <thead>
                  <tr className="border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-2">Product</th>
                    <th className="py-2 text-right">Qty / Unit</th>
                    <th className="py-2 text-right">Received</th>
                    <th className="py-2 text-right">Unit Cost</th>
                    <th className="py-2 text-right">Line Total</th>
                    {(detailPo.status === 'received' || detailPo.status === 'partially_received') &&
                      canCreate && <th className="py-2 text-right">Return</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800 text-sm">
                  {detailItems.map((it) => {
                    const factor = it.conversionFactor && it.conversionFactor > 0 ? it.conversionFactor : 1;
                    const baseTotal = it.baseQuantity ?? roundStockQty(it.quantity * factor);
                    const recQty = roundStockQty(Number(it.receivedQuantity || 0));
                    return (
                      <tr key={it.itemId}>
                        <td className="py-2 font-medium text-[#172033] dark:text-white">{it.productName}</td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {it.quantity} {it.unitCode || ''}
                          {factor !== 1 && (
                            <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                              ({baseTotal} base)
                            </span>
                          )}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-200">
                          {recQty} / {it.quantity} {it.unitCode || ''}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {formatMoney(it.unitCostMinor, currency)}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums font-semibold text-[#172033] dark:text-white">
                          {formatMoney(it.lineTotalMinor, currency)}
                        </td>
                        {(detailPo.status === 'received' || detailPo.status === 'partially_received') &&
                          canCreate && (
                            <td className="py-2 text-right">
                              {recQty > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => openPurchaseReturnModal(detailPo, it)}
                                  className="api-pill-btn inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 cursor-pointer"
                                  title="Return items to supplier"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Return
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-400">—</span>
                              )}
                            </td>
                          )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            <div className="border-t border-[#E2E8F0] dark:border-slate-800 pt-3 flex flex-wrap items-center justify-between gap-2 text-sm mb-5">
              <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
                <span>
                  Paid: <strong className="font-mono tabular-nums text-[#172033] dark:text-white">{formatMoney(detailPo.paidMinor, currency)}</strong>
                </span>
                {detailPo.dueDate && (
                  <span className="inline-flex items-center gap-1 text-xs font-mono">
                    <CalendarClock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                    Due: {detailPo.dueDate}
                  </span>
                )}
              </div>
              <span className="font-bold text-[#172033] dark:text-white font-mono tabular-nums">
                Total: {formatMoney(detailPo.totalMinor, currency)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={loadingItems}
                onClick={() => setPrintPoOpen(true)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-[#172033] dark:text-slate-200 disabled:opacity-50 cursor-pointer"
              >
                <Printer className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                Print PO
              </button>
              <button
                type="button"
                onClick={() => setDetailPo(null)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Close
              </button>
              {(detailPo.status === 'approved' || detailPo.status === 'partially_received') &&
                canApprove && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void openReceiveModal(detailPo)}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                  >
                    {detailPo.status === 'partially_received'
                      ? 'Receive Remaining Backorder'
                      : 'Receive Goods Into Stock'}
                  </button>
                )}
            </div>
          </div>
        </div>
      )}

      {/* Line-by-Line Partial Goods Receiving Modal */}
      {receiveModalPo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <form
            onSubmit={(e) => void handleConfirmReceiveLines(e)}
            className="api-glass-card rounded-2xl max-w-3xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto space-y-4"
          >
            <div className="flex items-start justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-[#172033] dark:text-white flex items-center gap-2">
                  <PackageCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  Receive Purchase Order Items
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  {receiveModalPo.purchaseNumber} · {receiveModalPo.supplierName} · Enter partial or full quantities received now.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiveModalPo(null)}
                className="api-pill-btn p-1.5 cursor-pointer"
                aria-label="Close receiving modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {loadingReceiveItems ? (
              <p className="py-8 text-center text-sm text-slate-600 dark:text-slate-300">
                Loading purchase order lines...
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600 dark:text-slate-300">
                    Unreceived items stay on <strong className="text-[#172033] dark:text-white">Backorder (Partially Received)</strong> until delivered.
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setReceiveLines((prev) =>
                          prev.map((r) => ({ ...r, receiveNowStr: String(r.remaining) }))
                        )
                      }
                      className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Fill All Remaining
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setReceiveLines((prev) => prev.map((r) => ({ ...r, receiveNowStr: '0' })))
                      }
                      className="text-xs font-semibold text-slate-500 hover:underline cursor-pointer"
                    >
                      Zero All
                    </button>
                  </div>
                </div>

                <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="api-glass-header-strip text-slate-700 dark:text-slate-200">
                      <tr>
                        <th className="py-2.5 px-3">Product</th>
                        <th className="py-2.5 px-3 text-right">Ordered</th>
                        <th className="py-2.5 px-3 text-right">Already Received</th>
                        <th className="py-2.5 px-3 text-right">Remaining</th>
                        <th className="py-2.5 px-3 text-right">Receive Now</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                      {receiveLines.map((row, idx) => {
                        const qtyNow = Math.max(0, Number.parseFloat(row.receiveNowStr) || 0);
                        const recLocCheck =
                          receiveLocationId && qtyNow > 0
                            ? checkProductForLocation({
                                branchId: receiveModalPo.branchId,
                                locationId: receiveLocationId,
                                productId: row.productId,
                                productName: row.productName,
                              })
                            : null;
                        return (
                        <tr key={row.itemId}>
                          <td className="py-2.5 px-3 font-medium text-[#172033] dark:text-white">
                            {row.productName}
                            <span className="block text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              Unit: {row.unitCode}
                            </span>
                            {recLocCheck && !recLocCheck.allowed && (
                              <span className="block mt-1 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                                {recLocCheck.message}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                            {row.ordered}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {row.alreadyReceived}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-300">
                            {row.remaining}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <input
                              type="number"
                              min="0"
                              max={row.remaining}
                              step={row.allowDecimal ? '0.01' : '1'}
                              disabled={row.remaining <= 0}
                              value={row.receiveNowStr}
                              onChange={(e) => {
                                const val = e.target.value;
                                setReceiveLines((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, receiveNowStr: val } : item
                                  )
                                );
                              }}
                              className="w-24 px-2.5 py-1.5 text-right text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 disabled:opacity-50 focus:outline-none focus:border-[#2563EB]"
                            />
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Receiving Warehouse / Location *
                    </label>
                    <select
                      value={receiveLocationId}
                      onChange={(e) => setReceiveLocationId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    >
                      {inventoryLocations.filter(
                        (l) => l.branchId === receiveModalPo.branchId && l.status === 'active'
                      ).length === 0 ? (
                        <option value="">Default Branch Location</option>
                      ) : (
                        inventoryLocations
                          .filter(
                            (l) => l.branchId === receiveModalPo.branchId && l.status === 'active'
                          )
                          .map((loc) => (
                            <option key={loc.locationId} value={loc.locationId}>
                              {loc.code} — {loc.name}
                              {loc.isDefault ? ' (Default)' : ''}
                            </option>
                          ))
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      Freight / Landed Cost for This Receipt ({currency})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={landedCostStr}
                      onChange={(e) => setLandedCostStr(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
              </>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setReceiveModalPo(null)}
                className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || loadingReceiveItems}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitting ? 'Posting Receipt...' : 'Post Receipt Into Stock'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Purchase Return Modal */}
      {returnTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-md w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <h3 className="text-base font-bold text-[#172033] dark:text-white mb-1">
              Return Stock to Supplier
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mb-4">
              {returnTarget.po.purchaseNumber} · <strong>{returnTarget.item.productName}</strong>
            </p>
            <form onSubmit={(e) => void handleSubmitPurchaseReturn(e)} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Return Unit
                  </label>
                  <select
                    value={returnUnitCode}
                    onChange={(e) => setReturnUnitCode(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {(() => {
                      const prod = productById.get(returnTarget.item.productId);
                      const list = prod ? normalizeProduct(prod).units : [];
                      if (list.length === 0) {
                        const code = returnTarget.item.unitCode || 'PCS';
                        return <option value={code}>{code}</option>;
                      }
                      return list.map((u) => (
                        <option key={u.unitCode} value={u.unitCode}>
                          {u.unitCode} (×{u.conversionFactor})
                        </option>
                      ));
                    })()}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Return Quantity *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={returnQtyStr}
                    onChange={(e) => setReturnQtyStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              {(() => {
                const prod = productById.get(returnTarget.item.productId);
                const norm = prod ? normalizeProduct(prod) : null;
                const matched = norm?.units.find((u) => u.unitCode === returnUnitCode);
                const factor = matched?.conversionFactor || returnTarget.item.conversionFactor || 1;
                const qtyNum = Number(returnQtyStr);
                if (!Number.isFinite(qtyNum) || qtyNum <= 0) return null;
                const baseDeduct = convertToBaseQty(qtyNum, factor, true);
                return (
                  <p className="text-[11px] font-mono text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl px-3 py-2">
                    Deducts {baseDeduct} {norm?.baseUnit || 'base units'} from branch stock.
                  </p>
                );
              })()}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Reason *
                </label>
                <input
                  type="text"
                  required
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Damaged on arrival, wrong batch, expired..."
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setReturnTarget(null)}
                  className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                >
                  {submitting ? 'Posting...' : 'Confirm Return'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <PrintOptionsModal
        open={printPoOpen && Boolean(detailPo)}
        onClose={() => setPrintPoOpen(false)}
        document={
          printPoOpen && detailPo
            ? {
                kind: 'purchase_order',
                title: `Purchase Order ${detailPo.purchaseNumber}`,
                subtitle: `Supplier: ${detailPo.supplierName}${detailPo.invoiceNumber ? ` · Invoice: ${detailPo.invoiceNumber}` : ''} · Status: ${detailPo.status.replace('_', ' ').toUpperCase()}`,
                organizationName: organization?.businessName || 'Multi-Branch POS System',
                branchLabel: branchMap.get(detailPo.branchId) || detailPo.branchId,
                summaryItems: [
                  { label: 'PO Number', value: detailPo.purchaseNumber },
                  { label: 'Order Total', value: formatMoney(detailPo.totalMinor, currency) },
                  { label: 'Paid', value: formatMoney(detailPo.paidMinor, currency) },
                  {
                    label: 'Balance Due',
                    value: formatMoney(Math.max(0, detailPo.totalMinor - detailPo.paidMinor), currency),
                  },
                ],
                tableData: {
                  filename: `po_${detailPo.purchaseNumber}`,
                  headers: ['Product', 'Qty / Unit', 'Unit Cost', 'Discount', 'Tax', 'Line Total'],
                  rows: detailItems.map((it) => [
                    it.productName,
                    `${it.quantity} ${it.unitCode || ''}`.trim(),
                    formatMoney(it.unitCostMinor, currency),
                    formatMoney(it.discountMinor, currency),
                    formatMoney(it.taxMinor, currency),
                    formatMoney(it.lineTotalMinor, currency),
                  ]),
                  footerNote: `Created ${formatDateTime(detailPo.createdAt)} · Authorized branch purchase order.`,
                },
              }
            : null
        }
      />

      {/* Supplier Payment Modal */}
      {paymentModalPo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 backdrop-blur-xs p-4">
          <div className="api-glass-card rounded-2xl max-w-md w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
            <h3 className="text-base font-bold text-[#172033] dark:text-white mb-1">Record Supplier Payment</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mb-4">
              {paymentModalPo.purchaseNumber} · Balance due:{' '}
              <span className="font-mono font-semibold text-[#172033] dark:text-white">
                {formatMoney(paymentModalPo.totalMinor - paymentModalPo.paidMinor, currency)}
              </span>
            </p>
            <form onSubmit={(e) => void handleRecordPayment(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Payment Amount ({organization?.currency || 'GHS'})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={paymentAmountStr}
                  onChange={(e) => setPaymentAmountStr(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPaymentModalPo(null)}
                  className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                >
                  Save Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
