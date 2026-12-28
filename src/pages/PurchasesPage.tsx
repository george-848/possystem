import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Banknote,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  PackageCheck,
  Plus,
  Search,
  Wallet,
  XCircle,
} from 'lucide-react';
import { PrintOptionsModal } from '../components/PrintOptionsModal';
import { PurchaseCreateModal } from '../components/purchases/PurchaseCreateModal';
import { PurchaseDetailModal } from '../components/purchases/PurchaseDetailModal';
import { PurchaseReceiveModal } from '../components/purchases/PurchaseReceiveModal';
import { PurchaseReturnModal } from '../components/purchases/PurchaseReturnModal';
import { PurchasePaymentModal } from '../components/purchases/PurchasePaymentModal';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  TablePagination,
} from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useCoreData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import {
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
import { isCashierOnlyRole } from '../lib/permissions';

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
  const { organization, authorizedBranches, activeBranchId, hasPermission, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { purchases, suppliers, products, inventoryLocations, locationInventory } = useCoreData();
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
    for (const b of authorizedBranches) map.set(b.branchId, b.branchName);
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
        title="Purchases"
        subtitle="Create purchase orders, approve bills, and receive stock."
        breadcrumb="Purchases / Orders"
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

      {!isCashierOnly && (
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
      )}

      {/* Filters */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 flex flex-col md:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#2563EB] dark:text-blue-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search PO number, supplier, or invoice..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#111C2E]"
          />
        </div>
        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
        >
          <option value="all">All Authorized Branches</option>
          {authorizedBranches.map((b) => (
            <option key={b.branchId} value={b.branchId}>
              {b.branchName}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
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
                        <p className="font-mono font-semibold text-[#0F172A] dark:text-white">
                          {po.purchaseNumber}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                          {formatDateTime(po.createdAt)}
                        </p>
                      </td>
                      <td className="py-2.5 px-4">
                        <p className="font-semibold text-[#0F172A] dark:text-white">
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
                        <div>{branchMap.get(po.branchId) || 'Branch'}</div>
                        {po.destinationLocationName && (
                          <div className="text-[11px] text-[#0D9488] dark:text-teal-400 font-medium">
                            Loc: {po.destinationLocationName}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-[#0F172A] dark:text-white">
                        {formatMoney(po.totalMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                        {formatMoney(po.paidMinor, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums">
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
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 cursor-pointer"
                            title="Inspect PO"
                          >
                            <Eye className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          </button>
                          {po.status === 'draft' && canCreate && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => void handleWorkflow(po, 'submit')}
                              className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm shadow-blue-600/20 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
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
                                className="p-1.5 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white shadow-sm shadow-emerald-600/20 transition-colors cursor-pointer"
                                title="Approve PO"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleWorkflow(po, 'reject')}
                                className="p-1.5 rounded-xl bg-gradient-to-br from-rose-600 to-red-600 hover:from-rose-700 hover:to-red-700 text-white shadow-sm shadow-rose-600/20 transition-colors cursor-pointer"
                                title="Reject PO"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {(po.status === 'approved' || po.status === 'partially_received') &&
                            canApprove && (
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void openReceiveModal(po)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-semibold shadow-sm shadow-emerald-600/20 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                              >
                                <PackageCheck className="w-3.5 h-3.5" />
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
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5 cursor-pointer"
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
                    <p className="font-mono font-bold text-[#0F172A] dark:text-white">{po.purchaseNumber}</p>
                    <p className="text-[11px] text-slate-500 truncate">{po.supplierName || po.supplierId}</p>
                  </div>
                  <StatusBadge tone={statusTone(po.status)}>{po.status.replace('_', ' ')}</StatusBadge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono">
                    <strong>{formatMoney(po.totalMinor, currency)}</strong> · Bal {formatMoney(balance, currency)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => void openPoDetail(po)} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-[11px] font-semibold">View</button>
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

      <PurchaseCreateModal
        open={createOpen}
        currency={currency}
        poBranchId={poBranchId}
        setPoBranchId={setPoBranchId}
        poLocationId={poLocationId}
        setPoLocationId={setPoLocationId}
        authorizedBranches={authorizedBranches}
        inventoryLocations={inventoryLocations}
        products={products}
        activeProducts={activeProducts}
        productById={productById}
        activeSuppliers={activeSuppliers}
        supplierId={supplierId}
        setSupplierId={setSupplierId}
        canManageSuppliers={canManageSuppliers}
        showQuickSupplier={showQuickSupplier}
        setShowQuickSupplier={setShowQuickSupplier}
        quickSupplierName={quickSupplierName}
        setQuickSupplierName={setQuickSupplierName}
        quickSupplierPhone={quickSupplierPhone}
        setQuickSupplierPhone={setQuickSupplierPhone}
        savingSupplier={savingSupplier}
        onQuickCreateSupplier={() => void handleQuickCreateSupplier()}
        invoiceNumber={invoiceNumber}
        setInvoiceNumber={setInvoiceNumber}
        paymentTermsDays={paymentTermsDays}
        setPaymentTermsDays={setPaymentTermsDays}
        poDueDate={poDueDate}
        setPoDueDate={setPoDueDate}
        lines={lines}
        setLines={setLines}
        draftSummary={draftSummary}
        submitting={submitting}
        resolveDefaultReceiveLocationId={resolveDefaultReceiveLocationId}
        checkProductForLocation={checkProductForLocation}
        addDraftLine={addDraftLine}
        updateLineProduct={updateLineProduct}
        updateLineUnit={updateLineUnit}
        onClose={() => setCreateOpen(false)}
        onSubmit={(submitNow) => void handleCreatePo(submitNow)}
      />

      <PurchaseDetailModal
        detailPo={detailPo}
        detailItems={detailItems}
        loadingItems={loadingItems}
        currency={currency}
        branchMap={branchMap}
        canCreate={canCreate}
        canApprove={canApprove}
        submitting={submitting}
        statusTone={statusTone}
        onOpenReturn={openPurchaseReturnModal}
        onPrintPo={() => setPrintPoOpen(true)}
        onOpenReceive={(po) => void openReceiveModal(po)}
        onClose={() => setDetailPo(null)}
      />

      <PurchaseReceiveModal
        receiveModalPo={receiveModalPo}
        loadingReceiveItems={loadingReceiveItems}
        receiveLines={receiveLines}
        setReceiveLines={setReceiveLines}
        receiveLocationId={receiveLocationId}
        setReceiveLocationId={setReceiveLocationId}
        inventoryLocations={inventoryLocations}
        currency={currency}
        landedCostStr={landedCostStr}
        setLandedCostStr={setLandedCostStr}
        submitting={submitting}
        checkProductForLocation={checkProductForLocation}
        onClose={() => setReceiveModalPo(null)}
        onSubmit={(e) => void handleConfirmReceiveLines(e)}
      />

      <PurchaseReturnModal
        returnTarget={returnTarget}
        productById={productById}
        returnUnitCode={returnUnitCode}
        setReturnUnitCode={setReturnUnitCode}
        returnQtyStr={returnQtyStr}
        setReturnQtyStr={setReturnQtyStr}
        returnReason={returnReason}
        setReturnReason={setReturnReason}
        submitting={submitting}
        onClose={() => setReturnTarget(null)}
        onSubmit={(e) => void handleSubmitPurchaseReturn(e)}
      />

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

      <PurchasePaymentModal
        paymentModalPo={paymentModalPo}
        currency={currency}
        paymentAmountStr={paymentAmountStr}
        setPaymentAmountStr={setPaymentAmountStr}
        submitting={submitting}
        onClose={() => setPaymentModalPo(null)}
        onSubmit={(e) => void handleRecordPayment(e)}
      />
    </div>
  );
}
