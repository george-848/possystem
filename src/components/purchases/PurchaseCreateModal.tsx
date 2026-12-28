import React, { memo, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, Plus, Trash2 } from 'lucide-react';
import { isProductAvailableAtBranch } from '../../lib/barcode';
import {
  convertToBaseQty,
  getPurchaseUnitsForProduct,
  normalizeProduct,
} from '../../lib/inventoryEngineMath';
import { formatMoney, getDateKey } from '../../lib/money';
import type {
  Branch,
  InventoryLocation,
  Product,
  Supplier,
} from '../../types/pos';
import type { ProductLocationAssignmentCheck } from '../../lib/multiLocationInventory';

export interface PurchaseDraftLine {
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

function addDaysToKey(dateKey: string, days: number): string {
  const safeDays = Math.max(0, Math.round(days));
  const [y, m, d] = dateKey.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + safeDays);
  return dt.toISOString().slice(0, 10);
}

export interface PurchaseCreateModalProps {
  open: boolean;
  currency: string;
  poBranchId: string;
  setPoBranchId: (id: string) => void;
  poLocationId: string;
  setPoLocationId: (id: string) => void;
  authorizedBranches: Branch[];
  inventoryLocations: InventoryLocation[];
  products: Product[];
  activeProducts: Product[];
  productById: Map<string, Product>;
  activeSuppliers: Supplier[];
  supplierId: string;
  setSupplierId: (id: string) => void;
  canManageSuppliers: boolean;
  showQuickSupplier: boolean;
  setShowQuickSupplier: React.Dispatch<React.SetStateAction<boolean>>;
  quickSupplierName: string;
  setQuickSupplierName: (val: string) => void;
  quickSupplierPhone: string;
  setQuickSupplierPhone: (val: string) => void;
  savingSupplier: boolean;
  onQuickCreateSupplier: () => void;
  invoiceNumber: string;
  setInvoiceNumber: (val: string) => void;
  paymentTermsDays: number;
  setPaymentTermsDays: (val: number) => void;
  poDueDate: string;
  setPoDueDate: (val: string) => void;
  lines: PurchaseDraftLine[];
  setLines: React.Dispatch<React.SetStateAction<PurchaseDraftLine[]>>;
  draftSummary: { subtotal: number; discount: number; tax: number; total: number };
  submitting: boolean;
  resolveDefaultReceiveLocationId: (branchId: string) => string;
  checkProductForLocation: (params: {
    branchId: string;
    locationId: string;
    productId: string;
    productName: string;
  }) => ProductLocationAssignmentCheck;
  addDraftLine: () => void;
  updateLineProduct: (idx: number, productId: string) => void;
  updateLineUnit: (idx: number, unitCode: string) => void;
  onClose: () => void;
  onSubmit: (submitNow: boolean) => void;
}

export const PurchaseCreateModal = memo(function PurchaseCreateModal({
  open,
  currency,
  poBranchId,
  setPoBranchId,
  poLocationId,
  setPoLocationId,
  authorizedBranches,
  inventoryLocations,
  products,
  activeProducts,
  productById,
  activeSuppliers,
  supplierId,
  setSupplierId,
  canManageSuppliers,
  showQuickSupplier,
  setShowQuickSupplier,
  quickSupplierName,
  setQuickSupplierName,
  quickSupplierPhone,
  setQuickSupplierPhone,
  savingSupplier,
  onQuickCreateSupplier,
  invoiceNumber,
  setInvoiceNumber,
  paymentTermsDays,
  setPaymentTermsDays,
  poDueDate,
  setPoDueDate,
  lines,
  setLines,
  draftSummary,
  submitting,
  resolveDefaultReceiveLocationId,
  checkProductForLocation,
  addDraftLine,
  updateLineProduct,
  updateLineUnit,
  onClose,
  onSubmit,
}: PurchaseCreateModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-4xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto my-auto">
        <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] dark:border-slate-800 pb-3 mb-4">
          <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 shrink-0">
            <ClipboardList className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
          </span>
          <h3 className="text-base font-bold text-[#0F172A] dark:text-white">Create Purchase Order</h3>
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
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                {authorizedBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.branchName}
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
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                        {loc.name}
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
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                autoFocus
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="Optional reference"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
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
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 border border-[#E2E8F0] dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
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
                className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 border border-[#E2E8F0] dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <button
              type="button"
              disabled={savingSupplier}
              onClick={onQuickCreateSupplier}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              {savingSupplier ? 'Saving...' : 'Save Supplier'}
            </button>
          </div>
        )}

        <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden mb-4">
          <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between">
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
                        className={`w-full px-2.5 py-1.5 text-sm border rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] ${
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
                        className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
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
                        className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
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
                        className="w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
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
                        className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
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
                        className="w-full px-2 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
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
                        Base receipt:{' '}
                        <strong className="text-[#0F172A] dark:text-slate-200">
                          {baseTotal} {line.baseUnit}
                        </strong>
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

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3.5 mb-5">
          <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            <span>Subtotal: {formatMoney(draftSummary.subtotal, currency)}</span>
            <span>Discount: -{formatMoney(draftSummary.discount, currency)}</span>
            <span>Tax: {formatMoney(draftSummary.tax, currency)}</span>
          </div>
          <div className="text-sm font-bold text-[#0F172A] dark:text-white tabular-nums">
            Total: {formatMoney(draftSummary.total, currency)}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onSubmit(false)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-white disabled:opacity-50 cursor-pointer"
          >
            Save Draft
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onSubmit(true)}
            className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
          >
            {submitting ? 'Submitting...' : 'Submit for Approval'}
          </button>
        </div>
      </div>
    </div>
  );
});
