import React, { useMemo, useState } from 'react';
import { CheckCircle2, PackageCheck, Plus, X, XCircle } from 'lucide-react';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import {
  convertToBaseQty,
  ITEM_CLASSIFICATION_LABELS,
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatDateTime } from '../lib/money';
import {
  decideStockConsumption,
  postInternalStockConsumption,
} from '../services/inventoryEngine';
import { StatusBadge } from './ui/EnterprisePrimitives';
import type {
  BranchInventory,
  InventoryLocation,
  LocationInventory,
  Product,
  StockConsumption,
  StockConsumptionOperationType,
} from '../types/pos';

interface ConsumablesIssuanceTabProps {
  organizationId: string;
  branchId: string;
  branchName: string;
  products: Product[];
  branchInventory: BranchInventory[];
  inventoryLocations?: InventoryLocation[];
  locationInventory?: LocationInventory[];
  selectedLocationId?: string;
  stockConsumptions: StockConsumption[];
  search: string;
  canIssue: boolean;
  canApprove: boolean;
}

const OPERATION_LABELS: Record<StockConsumptionOperationType, string> = {
  opening_stock: 'Opening Stock (+)',
  internal_issuance: 'Internal Issuance (-)',
  internal_consumption: 'Internal Consumption (-)',
  damaged: 'Damaged / Breakage (-)',
  expired: 'Expired Write-off (-)',
  stock_return: 'Internal Return (+)',
};

export function ConsumablesIssuanceTab({
  organizationId,
  branchId,
  branchName,
  products,
  branchInventory,
  inventoryLocations = [],
  locationInventory = [],
  selectedLocationId = 'all',
  stockConsumptions,
  search,
  canIssue,
  canApprove,
}: ConsumablesIssuanceTabProps) {
  const { notify } = useToast();
  const [showModal, setShowModal] = useState(false);
  const [showAllItems, setShowAllItems] = useState(false);
  const [operationType, setOperationType] =
    useState<StockConsumptionOperationType>('internal_issuance');
  const [locationId, setLocationId] = useState('');
  const [productId, setProductId] = useState('');
  const [unitCode, setUnitCode] = useState('');
  const [qtyStr, setQtyStr] = useState('1');
  const [department, setDepartment] = useState('Front Counter');
  const [destination, setDestination] = useState('');
  const [reason, setReason] = useState('');
  const [requireApproval, setRequireApproval] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [decidingId, setDecidingId] = useState<string | null>(null);

  const activeLocations = useMemo(
    () => inventoryLocations.filter((l) => l.branchId === branchId && l.status === 'active'),
    [inventoryLocations, branchId]
  );

  const defaultLocation = useMemo(
    () => activeLocations.find((l) => l.isDefault) || activeLocations[0] || null,
    [activeLocations]
  );

  const effectiveScopeLocId =
    showModal
      ? locationId || (selectedLocationId !== 'all' ? selectedLocationId : defaultLocation?.locationId || '')
      : selectedLocationId !== 'all'
        ? selectedLocationId
        : '';

  const invByProductId = useMemo(
    () =>
      new Map(
        branchInventory
          .filter((i) => i.branchId === branchId)
          .map((i) => [i.productId, i])
      ),
    [branchInventory, branchId]
  );

  const locInvByProductId = useMemo(() => {
    if (!effectiveScopeLocId) return new Map<string, LocationInventory>();
    return new Map(
      locationInventory
        .filter((li) => li.branchId === branchId && li.locationId === effectiveScopeLocId)
        .map((li) => [li.productId, li])
    );
  }, [locationInventory, branchId, effectiveScopeLocId]);

  const getScopedQty = (pid: string) => {
    if (effectiveScopeLocId) {
      const locRow = locInvByProductId.get(pid);
      if (locRow) return locRow.quantityOnHand;
      const locObj = activeLocations.find((l) => l.locationId === effectiveScopeLocId);
      if (locObj?.isDefault) return invByProductId.get(pid)?.quantityAvailable ?? 0;
      return 0;
    }
    return invByProductId.get(pid)?.quantityAvailable ?? 0;
  };

  const branchTrackedProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          p.status === 'active' &&
          isProductAvailableAtBranch(p, branchId) &&
          normalizeProduct(p).trackInventory
      ),
    [products, branchId]
  );

  const nonSellableProducts = useMemo(
    () =>
      branchTrackedProducts.filter((p) => {
        const norm = normalizeProduct(p);
        return (
          !norm.canSell ||
          norm.isInternalUse ||
          norm.itemType === 'consumable' ||
          norm.itemType === 'packaging' ||
          norm.itemType === 'raw_material' ||
          norm.itemType === 'component'
        );
      }),
    [branchTrackedProducts]
  );

  const modalCandidateProducts =
    showAllItems || nonSellableProducts.length === 0
      ? branchTrackedProducts
      : nonSellableProducts;

  const selectedProduct = useMemo(
    () =>
      products.find((p) => p.productId === productId) || modalCandidateProducts[0] || null,
    [products, productId, modalCandidateProducts]
  );

  const selectedNorm = useMemo(
    () => (selectedProduct ? normalizeProduct(selectedProduct) : null),
    [selectedProduct]
  );

  const selectedUnit = useMemo(() => {
    if (!selectedNorm) return null;
    return (
      selectedNorm.units.find((u) => u.unitCode === unitCode) ||
      selectedNorm.units.find((u) => u.conversionFactor === 1) ||
      selectedNorm.units[0] ||
      null
    );
  }, [selectedNorm, unitCode]);

  const branchConsumptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stockConsumptions.filter((c) => {
      if (c.branchId !== branchId) return false;
      if (selectedLocationId !== 'all' && c.locationId && c.locationId !== selectedLocationId) {
        return false;
      }
      if (!q) return true;
      return (
        c.productName.toLowerCase().includes(q) ||
        (c.sku && c.sku.toLowerCase().includes(q)) ||
        c.referenceNumber.toLowerCase().includes(q) ||
        (c.locationName && c.locationName.toLowerCase().includes(q)) ||
        (c.department && c.department.toLowerCase().includes(q)) ||
        c.reason.toLowerCase().includes(q)
      );
    });
  }, [stockConsumptions, branchId, selectedLocationId, search]);

  const stats = useMemo(() => {
    let pending = 0;
    let issuedCount = 0;
    let damagedCount = 0;
    for (const c of branchConsumptions) {
      if (c.status === 'pending_approval') pending += 1;
      if (
        (c.operationType === 'internal_issuance' || c.operationType === 'internal_consumption') &&
        c.status === 'completed'
      ) {
        issuedCount += 1;
      }
      if (
        (c.operationType === 'damaged' || c.operationType === 'expired') &&
        c.status === 'completed'
      ) {
        damagedCount += 1;
      }
    }
    return {
      nonSellableCatalogCount: nonSellableProducts.length,
      pending,
      issuedCount,
      damagedCount,
    };
  }, [branchConsumptions, nonSellableProducts.length]);

  const openModalForProduct = (prod?: Product) => {
    const target = prod || modalCandidateProducts[0] || branchTrackedProducts[0];
    if (target) {
      const norm = normalizeProduct(target);
      setProductId(target.productId);
      setUnitCode(norm.baseUnit);
    } else {
      setProductId('');
      setUnitCode('PCS');
    }
    const preferredLoc =
      selectedLocationId !== 'all' && activeLocations.some((l) => l.locationId === selectedLocationId)
        ? selectedLocationId
        : defaultLocation?.locationId || '';
    setLocationId(preferredLoc);
    setOperationType('internal_issuance');
    setQtyStr('1');
    setDepartment('Operations');
    setDestination('');
    setReason('');
    setRequireApproval(false);
    setShowModal(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct || !selectedNorm || !selectedUnit) {
      notify('error', 'Item Required', 'Select an inventory item.');
      return;
    }
    const qty = Number.parseFloat(qtyStr || '0');
    if (!Number.isFinite(qty) || qty <= 0) {
      notify('error', 'Invalid Quantity', 'Enter a positive quantity.');
      return;
    }
    if (!reason.trim()) {
      notify('error', 'Reason Required', 'Provide an operational reason or reference.');
      return;
    }

    setSubmitting(true);
    try {
      const chosenLoc = activeLocations.find((l) => l.locationId === locationId) || defaultLocation;
      await postInternalStockConsumption({
        organizationId,
        branchId,
        locationId: chosenLoc?.locationId || undefined,
        locationName: chosenLoc?.name || undefined,
        operationType,
        productId: selectedProduct.productId,
        productName: selectedProduct.name,
        sku: selectedProduct.sku,
        unitCode: selectedUnit.unitCode,
        conversionFactor: selectedUnit.conversionFactor,
        enteredQuantity: roundStockQty(qty, selectedNorm.allowDecimalQty ? 4 : 0),
        department: department.trim() || undefined,
        destination: destination.trim() || undefined,
        reason: reason.trim(),
        requireApproval,
      });
      notify(
        'success',
        requireApproval ? 'Issuance Submitted for Approval' : 'Stock Consumption Recorded',
        `${selectedProduct.name} · ${qty} ${selectedUnit.unitCode} posted.`
      );
      setShowModal(false);
    } catch (err) {
      notify(
        'error',
        'Issuance Failed',
        err instanceof Error ? err.message : 'Unable to record stock issuance.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecide = async (c: StockConsumption, decision: 'approve' | 'reject') => {
    setDecidingId(c.consumptionId);
    try {
      await decideStockConsumption({
        consumptionId: c.consumptionId,
        organizationId,
        decision,
      });
      notify(
        decision === 'approve' ? 'success' : 'info',
        decision === 'approve' ? 'Issuance Approved' : 'Issuance Rejected',
        `${c.referenceNumber} (${c.productName}) ${decision === 'approve' ? 'posted to stock ledger' : 'was rejected'}.`
      );
    } catch (err) {
      notify(
        'error',
        'Approval Failed',
        err instanceof Error ? err.message : 'Unable to process approval.'
      );
    } finally {
      setDecidingId(null);
    }
  };

  const previewBaseQty = useMemo(() => {
    const qty = Number.parseFloat(qtyStr || '0');
    if (!selectedNorm || !selectedUnit || !Number.isFinite(qty) || qty <= 0) return 0;
    try {
      return convertToBaseQty(qty, selectedUnit.conversionFactor, selectedNorm.allowDecimalQty);
    } catch {
      return 0;
    }
  }, [qtyStr, selectedNorm, selectedUnit]);

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800">
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Non-Sellable &amp; Supplies SKUs
          </p>
          <p className="text-lg font-bold tabular-nums text-[#2563EB] dark:text-blue-400 mt-0.5">
            {stats.nonSellableCatalogCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Consumables, raw &amp; packaging
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Internal Issuances Posted
          </p>
          <p className="text-lg font-bold tabular-nums text-[#0D9488] dark:text-teal-400 mt-0.5">
            {stats.issuedCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Completed branch issues
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Pending Approval
          </p>
          <p className="text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
            {stats.pending}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Awaiting supervisor sign-off
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Damaged / Expired Logs
          </p>
          <p className="text-lg font-bold tabular-nums text-rose-700 dark:text-rose-400 mt-0.5">
            {stats.damagedCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Write-offs recorded
          </p>
        </div>
      </div>

      {/* Non-Sellable Stock Snapshot Strip */}
      {nonSellableProducts.length > 0 && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-[#0F172A] dark:text-white">
                Non-Sellable Stock Balances ({branchName})
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Packaging, consumables, raw materials &amp; components tracked separately from POS catalog
              </p>
            </div>
            {canIssue && (
              <button
                type="button"
                onClick={() => openModalForProduct()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm transition-all whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Record Issuance / Consumption
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 p-3">
            {nonSellableProducts.slice(0, 8).map((p) => {
              const norm = normalizeProduct(p);
              const inv = invByProductId.get(p.productId);
              const qty = getScopedQty(p.productId);
              const low = qty <= (inv?.reorderLevel ?? p.minimumStock);
              return (
                <div
                  key={p.productId}
                  className="p-3 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">
                      {p.name}
                    </p>
                    <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {p.sku} · {ITEM_CLASSIFICATION_LABELS[norm.itemType]}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`text-xs font-bold tabular-nums ${
                        low
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-[#16A34A] dark:text-emerald-400'
                      }`}
                    >
                      {qty} {norm.baseUnit}
                    </p>
                    {canIssue && (
                      <button
                        type="button"
                        onClick={() => openModalForProduct(p)}
                        className="text-[10px] font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                      >
                        Issue / Log
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Issuance Ledger */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-[#0D9488] dark:text-teal-400" />
            <h3 className="text-xs font-bold text-[#0F172A] dark:text-white">
              Internal Issuance &amp; Consumption Ledger ({branchConsumptions.length})
            </h3>
          </div>
          {canIssue && nonSellableProducts.length === 0 && (
            <button
              type="button"
              onClick={() => openModalForProduct()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] text-white text-xs font-semibold shadow-sm whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Record Issuance / Consumption
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 border-b border-[#E2E8F0] dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Reference · Date</th>
                <th className="text-left px-4 py-2.5 font-semibold">Item · SKU</th>
                <th className="text-left px-4 py-2.5 font-semibold">Operation</th>
                <th className="text-right px-4 py-2.5 font-semibold">Entered Qty</th>
                <th className="text-right px-4 py-2.5 font-semibold">Base Qty</th>
                <th className="text-left px-4 py-2.5 font-semibold">Dept / Reason</th>
                <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                <th className="text-right px-4 py-2.5 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {branchConsumptions.map((c) => {
                const isAdd =
                  c.operationType === 'opening_stock' || c.operationType === 'stock_return';
                return (
                  <tr key={c.consumptionId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5">
                      <p className="font-mono font-semibold text-[#0F172A] dark:text-white">
                        {c.referenceNumber}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatDateTime(c.createdAt)}
                      </p>
                    </td>
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                        {c.productName}
                      </p>
                      {c.sku && (
                        <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {c.sku}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-slate-700 dark:text-slate-300">
                      {c.operationType.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-800 dark:text-slate-200">
                      {isAdd ? '+' : '-'}
                      {c.enteredQuantity} {c.unitCode}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right tabular-nums font-semibold ${
                        isAdd
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {isAdd ? '+' : '-'}
                      {c.baseQuantity}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 max-w-xs">
                      {(c.locationName || c.department || c.destination) && (
                        <p className="font-semibold text-[#0F172A] dark:text-slate-100">
                          {c.locationName ? `${c.locationName} · ` : ''}
                          {[c.department, c.destination].filter(Boolean).join(' → ')}
                        </p>
                      )}
                      <p className="truncate">{c.reason}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        tone={
                          c.status === 'completed' || c.status === 'approved'
                            ? 'success'
                            : c.status === 'rejected'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {c.status.replace(/_/g, ' ')}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {c.status === 'pending_approval' && canApprove ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={decidingId === c.consumptionId}
                            onClick={() => void handleDecide(c, 'approve')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={decidingId === c.consumptionId}
                            onClick={() => void handleDecide(c, 'reject')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                          >
                            <XCircle className="w-3 h-3" />
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {branchConsumptions.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                    No internal stock issuances, consumptions, or write-offs recorded for this branch yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Issuance Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/60 p-4"
          onClick={() => !submitting && setShowModal(false)}
        >
          <form
            onSubmit={(e) => void handleSubmit(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto my-auto"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 text-[#0D9488] dark:text-teal-400">
                  <PackageCheck className="w-4 h-4" />
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Record Internal Issuance / Consumption
                </h3>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-[#0F172A] dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Operation Type *
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAllItems}
                  onChange={(e) => setShowAllItems(e.target.checked)}
                  className="rounded accent-[#2563EB]"
                />
                Include sellable retail items
              </label>
            </div>

            <select
              value={operationType}
              onChange={(e) => setOperationType(e.target.value as StockConsumptionOperationType)}
              className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            >
              {(Object.keys(OPERATION_LABELS) as StockConsumptionOperationType[]).map((op) => (
                <option key={op} value={op}>
                  {OPERATION_LABELS[op]}
                </option>
              ))}
            </select>

            {activeLocations.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Warehouse / Inventory Location *
                </label>
                <select
                  value={locationId || defaultLocation?.locationId || ''}
                  onChange={(e) => setLocationId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  {activeLocations.map((loc) => (
                    <option key={loc.locationId} value={loc.locationId}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Inventory Item *
              </label>
              <select
                value={selectedProduct?.productId || ''}
                onChange={(e) => {
                  const p = products.find((item) => item.productId === e.target.value);
                  setProductId(e.target.value);
                  if (p) setUnitCode(normalizeProduct(p).baseUnit);
                }}
                className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                {modalCandidateProducts.map((p) => {
                  const norm = normalizeProduct(p);
                  const qty = getScopedQty(p.productId);
                  return (
                    <option key={p.productId} value={p.productId}>
                      {p.name} ({p.sku}) · {qty} {norm.baseUnit} · {ITEM_CLASSIFICATION_LABELS[norm.itemType]}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Unit *
                </label>
                <select
                  value={selectedUnit?.unitCode || ''}
                  onChange={(e) => setUnitCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  {(selectedNorm?.units || []).map((u) => (
                    <option key={u.unitCode} value={u.unitCode}>
                      {u.unitCode} ({u.conversionFactor} {selectedNorm?.baseUnit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Quantity *
                </label>
                <input
                  type="number"
                  required
                  step={selectedNorm?.allowDecimalQty ? '0.01' : '1'}
                  min={selectedNorm?.allowDecimalQty ? '0.01' : '1'}
                  value={qtyStr}
                  onChange={(e) => setQtyStr(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {selectedNorm && (
              <p className="text-[11px] font-mono text-[#0D9488] dark:text-teal-400">
                Base stock impact: {operationType === 'opening_stock' || operationType === 'stock_return' ? '+' : '-'}
                {previewBaseQty} {selectedNorm.baseUnit}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Department / Station
                </label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g., Front Counter, Kitchen"
                  className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Destination / Staff
                </label>
                <input
                  type="text"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Reason / Audit Reference *
              </label>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., Weekly POS counter shopping bags issue"
                className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={requireApproval}
                onChange={(e) => setRequireApproval(e.target.checked)}
                className="rounded accent-[#2563EB]"
              />
              Queue for supervisor approval before modifying branch stock
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowModal(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !selectedProduct}
                className="px-5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : requireApproval ? 'Submit Request' : 'Post Issuance'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
