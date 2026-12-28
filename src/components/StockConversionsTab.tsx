import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Plus, Trash2, X, XCircle } from 'lucide-react';
import { useToast } from '../contexts/ToastContext';
import { isProductAvailableAtBranch } from '../lib/barcode';
import {
  convertToBaseQty,
  normalizeProduct,
  roundStockQty,
} from '../lib/inventoryEngineMath';
import { formatDateTime, formatMoney, toMinorUnits } from '../lib/money';
import {
  decideStockConversion,
  executeStockConversion,
} from '../services/inventoryEngine';
import { StatusBadge } from './ui/EnterprisePrimitives';
import type {
  BranchInventory,
  InventoryLocation,
  LocationInventory,
  Product,
  StockConversion,
  StockConversionLineItem,
  StockConversionType,
} from '../types/pos';

interface DraftLine {
  productId: string;
  unitCode: string;
  qtyStr: string;
}

interface StockConversionsTabProps {
  organizationId: string;
  branchId: string;
  currencySymbol: string;
  products: Product[];
  branchInventory: BranchInventory[];
  inventoryLocations?: InventoryLocation[];
  locationInventory?: LocationInventory[];
  selectedLocationId?: string;
  stockConversions: StockConversion[];
  search: string;
  canConvert: boolean;
  canApprove: boolean;
}

export function StockConversionsTab({
  organizationId,
  branchId,
  currencySymbol,
  products,
  branchInventory,
  inventoryLocations = [],
  locationInventory: _locationInventory = [],
  selectedLocationId = 'all',
  stockConversions,
  search,
  canConvert,
  canApprove,
}: StockConversionsTabProps) {
  const { notify } = useToast();
  const [showModal, setShowModal] = useState(false);
  const [locationId, setLocationId] = useState('');
  const [conversionType, setConversionType] = useState<StockConversionType>('carton_break');
  const [sourceDrafts, setSourceDrafts] = useState<DraftLine[]>([]);
  const [targetDrafts, setTargetDrafts] = useState<DraftLine[]>([]);
  const [packagingDrafts, setPackagingDrafts] = useState<DraftLine[]>([]);
  const [wastageStr, setWastageStr] = useState('0');
  const [conversionCostStr, setConversionCostStr] = useState('0');
  const [notes, setNotes] = useState('');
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

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const invMap = useMemo(
    () =>
      new Map(
        branchInventory
          .filter((i) => i.branchId === branchId)
          .map((i) => [i.productId, i])
      ),
    [branchInventory, branchId]
  );

  const trackedProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          p.status === 'active' &&
          isProductAvailableAtBranch(p, branchId) &&
          normalizeProduct(p).trackInventory
      ),
    [products, branchId]
  );

  const branchConversions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stockConversions.filter((c) => {
      if (c.branchId !== branchId) return false;
      if (selectedLocationId !== 'all' && c.locationId && c.locationId !== selectedLocationId) {
        return false;
      }
      if (!q) return true;
      return (
        c.referenceNumber.toLowerCase().includes(q) ||
        c.conversionType.toLowerCase().includes(q) ||
        (c.locationName && c.locationName.toLowerCase().includes(q)) ||
        c.sourceItems.some((s) => s.productName.toLowerCase().includes(q)) ||
        c.targetItems.some((t) => t.productName.toLowerCase().includes(q)) ||
        (c.notes && c.notes.toLowerCase().includes(q))
      );
    });
  }, [stockConversions, branchId, selectedLocationId, search]);

  const openModal = () => {
    const preferredLoc =
      selectedLocationId !== 'all' && activeLocations.some((l) => l.locationId === selectedLocationId)
        ? selectedLocationId
        : defaultLocation?.locationId || '';
    setLocationId(preferredLoc);
    const multiUnitProd = trackedProducts.find((p) => normalizeProduct(p).units.length > 1) || trackedProducts[0];
    if (multiUnitProd) {
      const norm = normalizeProduct(multiUnitProd);
      const packUnit = norm.units.find((u) => u.conversionFactor > 1) || norm.units[0];
      setConversionType('carton_break');
      setSourceDrafts([{ productId: multiUnitProd.productId, unitCode: packUnit.unitCode, qtyStr: '1' }]);
      setTargetDrafts([
        {
          productId: multiUnitProd.productId,
          unitCode: norm.baseUnit,
          qtyStr: String(packUnit.conversionFactor),
        },
      ]);
    } else {
      setConversionType('repack');
      setSourceDrafts([]);
      setTargetDrafts([]);
    }
    setPackagingDrafts([]);
    setWastageStr('0');
    setConversionCostStr('0');
    setNotes('');
    setRequireApproval(false);
    setShowModal(true);
  };

  const buildConversionLines = (drafts: DraftLine[]): StockConversionLineItem[] => {
    const result: StockConversionLineItem[] = [];
    for (const d of drafts) {
      const prod = productMap.get(d.productId);
      if (!prod) continue;
      const norm = normalizeProduct(prod);
      const unitCfg =
        norm.units.find((u) => u.unitCode === d.unitCode) ||
        norm.units[0];
      const entered = Number.parseFloat(d.qtyStr || '0');
      if (!Number.isFinite(entered) || entered <= 0) {
        throw new Error(`Enter a valid quantity greater than 0 for ${prod.name}.`);
      }
      const baseQty = convertToBaseQty(entered, unitCfg.conversionFactor, norm.allowDecimalQty);
      const inv = invMap.get(prod.productId);
      result.push({
        productId: prod.productId,
        productName: prod.name,
        sku: prod.sku,
        unitCode: unitCfg.unitCode,
        conversionFactor: unitCfg.conversionFactor,
        enteredQuantity: roundStockQty(entered, norm.allowDecimalQty ? 4 : 0),
        baseQuantity: baseQty,
        unitCostMinor: Number(inv?.costPriceMinor ?? prod.costPriceMinor ?? 0),
      });
    }
    return result;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const sourceItems = buildConversionLines(sourceDrafts);
      const targetItems = buildConversionLines(targetDrafts);
      const packagingItems = buildConversionLines(packagingDrafts);
      if (sourceItems.length === 0 || targetItems.length === 0) {
        throw new Error('Add at least one source input and one target output item.');
      }

      const wastage = Math.max(0, roundStockQty(Number.parseFloat(wastageStr || '0') || 0));
      const conversionCostMinor = Math.max(0, toMinorUnits(conversionCostStr || '0'));

      const chosenLoc = activeLocations.find((l) => l.locationId === locationId) || defaultLocation;
      await executeStockConversion({
        organizationId,
        branchId,
        locationId: chosenLoc?.locationId || undefined,
        locationName: chosenLoc?.name || undefined,
        conversionType,
        sourceItems,
        targetItems,
        packagingItems: packagingItems.length > 0 ? packagingItems : undefined,
        wastageQuantity: wastage > 0 ? wastage : undefined,
        conversionCostMinor,
        notes: notes.trim() || undefined,
        requireApproval,
      });

      notify(
        'success',
        requireApproval ? 'Conversion Submitted' : 'Stock Conversion Completed',
        `${sourceItems.length} input(s) converted to ${targetItems.length} output(s).`
      );
      setShowModal(false);
    } catch (err) {
      notify(
        'error',
        'Conversion Failed',
        err instanceof Error ? err.message : 'Unable to execute stock conversion.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecide = async (cnv: StockConversion, decision: 'complete' | 'cancel') => {
    setDecidingId(cnv.conversionId);
    try {
      await decideStockConversion({
        conversionId: cnv.conversionId,
        organizationId,
        decision,
      });
      notify(
        decision === 'complete' ? 'success' : 'info',
        decision === 'complete' ? 'Conversion Posted' : 'Conversion Cancelled',
        `${cnv.referenceNumber} ${decision === 'complete' ? 'updated branch stock balances' : 'was cancelled'}.`
      );
    } catch (err) {
      notify(
        'error',
        'Decision Failed',
        err instanceof Error ? err.message : 'Unable to process conversion.'
      );
    } finally {
      setDecidingId(null);
    }
  };

  const renderDraftList = (
    title: string,
    drafts: DraftLine[],
    setDrafts: React.Dispatch<React.SetStateAction<DraftLine[]>>,
    allowEmpty = false,
    filterPackagingOnly = false
  ) => {
    const candidates = filterPackagingOnly
      ? trackedProducts.filter((p) => {
          const itemType = normalizeProduct(p).itemType;
          return itemType === 'packaging' || itemType === 'consumable';
        })
      : trackedProducts;
    const list = candidates.length > 0 ? candidates : trackedProducts;

    return (
      <div className="p-3 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#0F172A] dark:text-white">{title}</span>
          <button
            type="button"
            disabled={list.length === 0}
            onClick={() => {
              const first = list[0];
              if (!first) return;
              setDrafts((prev) => [
                { productId: first.productId, unitCode: normalizeProduct(first).baseUnit, qtyStr: '1' },
                ...prev,
              ]);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold disabled:opacity-50"
          >
            <Plus className="w-3 h-3" />
            Add Row
          </button>
        </div>

        {drafts.map((row, idx) => {
          const prod = productMap.get(row.productId) || list[0];
          const norm = prod ? normalizeProduct(prod) : null;
          const unitCfg =
            norm?.units.find((u) => u.unitCode === row.unitCode) || norm?.units[0];
          const qtyNum = Number.parseFloat(row.qtyStr || '0');
          const basePreview =
            norm && unitCfg && Number.isFinite(qtyNum) && qtyNum > 0
              ? roundStockQty(qtyNum * unitCfg.conversionFactor, 4)
              : 0;

          return (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center">
              <select
                value={row.productId}
                onChange={(e) => {
                  const p = productMap.get(e.target.value);
                  const nextUnit = p ? normalizeProduct(p).baseUnit : 'PCS';
                  setDrafts((prev) =>
                    prev.map((r, i) =>
                      i === idx ? { ...r, productId: e.target.value, unitCode: nextUnit } : r
                    )
                  );
                }}
                className="col-span-5 px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                {list.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.name} ({p.sku})
                  </option>
                ))}
              </select>
              <select
                value={row.unitCode}
                onChange={(e) => {
                  const nextUnit = e.target.value;
                  setDrafts((prev) => {
                    const updated = prev.map((r, i) => (i === idx ? { ...r, unitCode: nextUnit } : r));
                    // Helpful sync for carton_break: auto-update target qty if 1-to-1 same product
                    if (
                      conversionType === 'carton_break' &&
                      drafts === sourceDrafts &&
                      targetDrafts.length === 1 &&
                      targetDrafts[0].productId === row.productId &&
                      norm
                    ) {
                      const chosen = norm.units.find((u) => u.unitCode === nextUnit);
                      const srcQty = Number.parseFloat(row.qtyStr || '1') || 1;
                      if (chosen) {
                        setTargetDrafts([
                          {
                            productId: row.productId,
                            unitCode: norm.baseUnit,
                            qtyStr: String(roundStockQty(srcQty * chosen.conversionFactor, 4)),
                          },
                        ]);
                      }
                    }
                    return updated;
                  });
                }}
                className="col-span-3 px-2 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                {(norm?.units || []).map((u) => (
                  <option key={u.unitCode} value={u.unitCode}>
                    {u.unitCode} ({u.conversionFactor}×)
                  </option>
                ))}
              </select>
              <div className="col-span-3 flex items-center gap-1">
                <input
                  type="number"
                  step={norm?.allowDecimalQty ? '0.01' : '1'}
                  min="0.01"
                  value={row.qtyStr}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDrafts((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, qtyStr: val } : r))
                    );
                    if (
                      conversionType === 'carton_break' &&
                      drafts === sourceDrafts &&
                      targetDrafts.length === 1 &&
                      targetDrafts[0].productId === row.productId &&
                      norm &&
                      unitCfg
                    ) {
                      const num = Number.parseFloat(val || '0');
                      if (Number.isFinite(num) && num > 0) {
                        setTargetDrafts([
                          {
                            productId: row.productId,
                            unitCode: norm.baseUnit,
                            qtyStr: String(roundStockQty(num * unitCfg.conversionFactor, 4)),
                          },
                        ]);
                      }
                    }
                  }}
                  className="w-full px-2 py-1.5 text-xs font-mono text-right border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
                {norm && (
                  <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap">
                    ={basePreview}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={!allowEmpty && drafts.length <= 1}
                onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== idx))}
                className="col-span-1 p-1 text-slate-400 hover:text-rose-600 disabled:opacity-30 flex justify-center"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
        {drafts.length === 0 && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            No items added in this section.
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            <div>
              <h3 className="text-xs font-bold text-[#0F172A] dark:text-white">
                Stock Conversions, Carton Breaks &amp; Repacking ({branchConversions.length})
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Break cartons/bags into retail units, repack bulk into smaller bags with packaging, or transform stock
              </p>
            </div>
          </div>
          {canConvert && (
            <button
              type="button"
              onClick={openModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-xs font-semibold shadow-sm transition-all whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Stock Conversion
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 border-b border-[#E2E8F0] dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Reference · Date</th>
                <th className="text-left px-4 py-2.5 font-semibold">Type</th>
                <th className="text-left px-4 py-2.5 font-semibold">Source Inputs (-)</th>
                <th className="text-left px-4 py-2.5 font-semibold">Target Outputs (+)</th>
                <th className="text-right px-4 py-2.5 font-semibold">Wastage / Extra Cost</th>
                <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                <th className="text-right px-4 py-2.5 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {branchConversions.map((cnv) => (
                <tr key={cnv.conversionId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5">
                    <p className="font-mono font-semibold text-[#0F172A] dark:text-white">
                      {cnv.referenceNumber}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatDateTime(cnv.createdAt)}
                      {cnv.locationName ? ` · ${cnv.locationName}` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-2.5 capitalize font-semibold text-slate-700 dark:text-slate-300">
                    {cnv.conversionType.replace(/_/g, ' ')}
                  </td>
                  <td className="px-4 py-2.5 text-rose-700 dark:text-rose-400 font-mono">
                    {cnv.sourceItems.map((s, idx) => (
                      <div key={idx}>
                        -{s.enteredQuantity} {s.unitCode} {s.productName} ({s.baseQuantity} base)
                      </div>
                    ))}
                    {cnv.packagingItems?.map((p, idx) => (
                      <div key={`pkg-${idx}`} className="text-[11px] text-slate-500 dark:text-slate-400">
                        Pkg: -{p.enteredQuantity} {p.unitCode} {p.productName}
                      </div>
                    ))}
                  </td>
                  <td className="px-4 py-2.5 text-emerald-700 dark:text-emerald-400 font-mono">
                    {cnv.targetItems.map((t, idx) => (
                      <div key={idx}>
                        +{t.enteredQuantity} {t.unitCode} {t.productName} ({t.baseQuantity} base)
                      </div>
                    ))}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                    <div>{cnv.wastageQuantity ? `${cnv.wastageQuantity} waste` : '0 waste'}</div>
                    <div className="text-[11px] text-slate-500">
                      {formatMoney(cnv.conversionCostMinor || 0, currencySymbol)}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge
                      tone={
                        cnv.status === 'completed'
                          ? 'success'
                          : cnv.status === 'cancelled'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {cnv.status.replace(/_/g, ' ')}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {(cnv.status === 'pending_approval' || cnv.status === 'draft') && canApprove ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={decidingId === cnv.conversionId}
                          onClick={() => void handleDecide(cnv, 'complete')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          Complete
                        </button>
                        <button
                          type="button"
                          disabled={decidingId === cnv.conversionId}
                          onClick={() => void handleDecide(cnv, 'cancel')}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                        >
                          <XCircle className="w-3 h-3" />
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {branchConversions.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                    No stock conversions or repacking logs for this branch yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Conversion Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center bg-[#14243A]/60 p-4"
          onClick={() => !submitting && setShowModal(false)}
        >
          <form
            onSubmit={(e) => void handleSubmit(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-3xl w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto my-auto"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 text-[#2563EB] dark:text-blue-400">
                  <ArrowRightLeft className="w-4 h-4" />
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Stock Conversion / Repacking / Transformation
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

            {activeLocations.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Warehouse / Inventory Location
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Conversion Type
                </label>
                <select
                  value={conversionType}
                  onChange={(e) => setConversionType(e.target.value as StockConversionType)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="carton_break">Carton / Bulk Unit Break</option>
                  <option value="repack">Bulk Repacking (e.g., 50KG → 1KG)</option>
                  <option value="transformation">Stock Transformation</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Wastage Quantity (Base Units)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={wastageStr}
                  onChange={(e) => setWastageStr(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Conversion Cost ({currencySymbol})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={conversionCostStr}
                  onChange={(e) => setConversionCostStr(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {renderDraftList('Source Stock Consumed (-)', sourceDrafts, setSourceDrafts)}
            {renderDraftList('Target Output Stock Added (+)', targetDrafts, setTargetDrafts)}
            {renderDraftList(
              'Packaging Materials Consumed (Optional -)',
              packagingDrafts,
              setPackagingDrafts,
              true,
              true
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Notes / Reference
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g., Repacked 1 × 50KG Sugar bag into 50 × 1KG retail pouches"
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
              Submit for supervisor approval before executing stock changes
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
                disabled={submitting}
                className="px-5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl disabled:opacity-50"
              >
                {submitting ? 'Processing...' : requireApproval ? 'Submit Request' : 'Execute Conversion'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
