import React, { useEffect } from 'react';
import { Factory, Trash2, X } from 'lucide-react';
import {
  computeBomCostAndAvailability,
  ITEM_CLASSIFICATION_LABELS,
  normalizeProduct,
} from '../../lib/inventoryEngineMath';
import { formatMoney } from '../../lib/money';
import type { BomWorkflowType, ManufacturingBom, Product } from '../../types/pos';

export interface BomDraftRow {
  productId: string;
  unitCode: string;
  conversionFactor: number;
  quantityPerUnit: string;
  isOptional: boolean;
}

export interface BomFormModalProps {
  open: boolean;
  editingBom: ManufacturingBom | null;
  outputProductId: string;
  outputUnitCode: string;
  workflowType: BomWorkflowType;
  bomVersion: string;
  effectiveDate: string;
  isDefaultBom: boolean;
  batchYieldQty: string;
  overheadCostStr: string;
  bomNotes: string;
  bomRows: BomDraftRow[];
  savingBom: boolean;
  products: Product[];
  productMap: Map<string, Product>;
  draftBomPreview: ReturnType<typeof computeBomCostAndAvailability>;
  sym: string;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onOutputProductChange: (prodId: string) => void;
  onOutputUnitCodeChange: (unitCode: string) => void;
  onWorkflowTypeChange: (workflowType: BomWorkflowType) => void;
  onBatchYieldQtyChange: (value: string) => void;
  onOverheadCostStrChange: (value: string) => void;
  onBomVersionChange: (value: string) => void;
  onEffectiveDateChange: (value: string) => void;
  onIsDefaultBomChange: (value: boolean) => void;
  onBomNotesChange: (value: string) => void;
  onAddRow: () => void;
  onComponentProductChange: (idx: number, prodId: string) => void;
  onComponentUnitChange: (idx: number, unitCode: string) => void;
  onRowQtyChange: (idx: number, value: string) => void;
  onRowOptionalChange: (idx: number, value: boolean) => void;
  onRemoveRow: (idx: number) => void;
}

export default function BomFormModal({
  open,
  editingBom,
  outputProductId,
  outputUnitCode,
  workflowType,
  bomVersion,
  effectiveDate,
  isDefaultBom,
  batchYieldQty,
  overheadCostStr,
  bomNotes,
  bomRows,
  savingBom,
  products,
  productMap,
  draftBomPreview,
  sym,
  onClose,
  onSubmit,
  onOutputProductChange,
  onOutputUnitCodeChange,
  onWorkflowTypeChange,
  onBatchYieldQtyChange,
  onOverheadCostStrChange,
  onBomVersionChange,
  onEffectiveDateChange,
  onIsDefaultBomChange,
  onBomNotesChange,
  onAddRow,
  onComponentProductChange,
  onComponentUnitChange,
  onRowQtyChange,
  onRowOptionalChange,
  onRemoveRow,
}: BomFormModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingBom) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, savingBom, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1320]/72 flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => {
        if (!savingBom) onClose();
      }}
    >
      <div
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl w-full max-w-2xl p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
              <Factory className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            </span>
            <h2 className="font-bold text-sm text-[#0F172A] dark:text-white">
              {editingBom ? `Edit BOM Recipe — ${editingBom.outputProductName}` : 'Create Bill of Materials (BOM)'}
            </h2>
          </div>
          <button
            type="button"
            disabled={savingBom}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Finished Output Product *
              </label>
              <select
                required
                autoFocus={!editingBom}
                disabled={Boolean(editingBom)}
                value={outputProductId}
                onChange={(e) => onOutputProductChange(e.target.value)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="">Select finished product...</option>
                {products.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.name} ({p.sku}) — {ITEM_CLASSIFICATION_LABELS[normalizeProduct(p).itemType]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Workflow Type *
              </label>
              <select
                autoFocus={Boolean(editingBom)}
                value={workflowType}
                onChange={(e) => onWorkflowTypeChange(e.target.value as BomWorkflowType)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                <option value="production_bom">Batch Production / Assembly BOM</option>
                <option value="sale_deduction">POS Sale Auto-Deduction (Recipe)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Output Unit
              </label>
              <select
                value={outputUnitCode}
                onChange={(e) => onOutputUnitCodeChange(e.target.value)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              >
                {(() => {
                  const outProd = productMap.get(outputProductId);
                  const units = outProd ? normalizeProduct(outProd).units : [];
                  if (units.length === 0) return <option value="PCS">PCS</option>;
                  return units.map((u) => (
                    <option key={u.unitCode} value={u.unitCode}>
                      {u.unitCode}
                    </option>
                  ));
                })()}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Batch Yield Qty *
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={batchYieldQty}
                onChange={(e) => onBatchYieldQtyChange(e.target.value)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Overhead ({sym})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={overheadCostStr}
                onChange={(e) => onOverheadCostStrChange(e.target.value)}
                className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Version / Eff. Date
              </label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min="1"
                  value={bomVersion}
                  onChange={(e) => onBomVersionChange(e.target.value)}
                  className="w-14 px-2 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                  title="Recipe Version"
                />
                <input
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => onEffectiveDateChange(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={isDefaultBom}
              onChange={(e) => onIsDefaultBomChange(e.target.checked)}
              className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
            />
            Set as default active recipe for this product
          </label>

          <div className="space-y-2 border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3 bg-[#F8FAFC]/50 dark:bg-[#0B1320]/40">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-slate-700 dark:text-slate-300">
                Recipe Components (Raw Materials, Packaging, Sub-Components)
              </label>
              <button
                type="button"
                onClick={onAddRow}
                className="text-[#2563EB] dark:text-blue-400 font-semibold hover:underline cursor-pointer"
              >
                + Add Material
              </button>
            </div>
            {bomRows.map((row, idx) => {
              const compProd = productMap.get(row.productId);
              const compNorm = compProd ? normalizeProduct(compProd) : null;
              const unitChoices = compNorm ? compNorm.units.filter((u) => u.isActive) : [];
              return (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    required
                    value={row.productId}
                    onChange={(e) => onComponentProductChange(idx, e.target.value)}
                    className="col-span-5 px-2.5 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    <option value="">Select component...</option>
                    {products
                      .filter(
                        (p) =>
                          p.productId !== outputProductId &&
                          (normalizeProduct(p).isBomComponent || p.productId === row.productId)
                      )
                      .map((p) => (
                        <option key={p.productId} value={p.productId}>
                          {p.name} ({p.sku})
                        </option>
                      ))}
                  </select>
                  <select
                    value={row.unitCode}
                    onChange={(e) => onComponentUnitChange(idx, e.target.value)}
                    className="col-span-3 px-2 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {unitChoices.length === 0 ? (
                      <option value={row.unitCode || 'PCS'}>{row.unitCode || 'PCS'}</option>
                    ) : (
                      unitChoices.map((u) => (
                        <option key={u.unitCode} value={u.unitCode}>
                          {u.unitCode} (×{u.conversionFactor})
                        </option>
                      ))
                    )}
                  </select>
                  <input
                    type="number"
                    step="0.0001"
                    min="0.0001"
                    required
                    value={row.quantityPerUnit}
                    onChange={(e) => onRowQtyChange(idx, e.target.value)}
                    className="col-span-2 px-2 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB]"
                    placeholder="Qty"
                  />
                  <label
                    className="col-span-1 flex items-center justify-center gap-1 text-[10px] text-slate-600 dark:text-slate-400 cursor-pointer"
                    title="Optional ingredient"
                  >
                    <input
                      type="checkbox"
                      checked={row.isOptional}
                      onChange={(e) => onRowOptionalChange(idx, e.target.checked)}
                    />
                    Opt
                  </label>
                  {bomRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onRemoveRow(idx)}
                      className="col-span-1 text-rose-500 flex justify-center hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Live Cost & Availability Preview */}
          <div className="bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="space-y-0.5">
              <p className="text-slate-600 dark:text-slate-400">
                Material Cost/Batch:{' '}
                <strong className="font-mono text-[#0F172A] dark:text-white">
                  {formatMoney(draftBomPreview.materialCostPerBatchMinor, sym)}
                </strong>{' '}
                · Est. Unit Cost:{' '}
                <strong className="font-mono text-teal-700 dark:text-teal-400">
                  {formatMoney(draftBomPreview.estimatedUnitCostMinor, sym)}
                </strong>
              </p>
              {draftBomPreview.missingIngredients.length > 0 && (
                <p className="text-amber-700 dark:text-amber-400">
                  Branch shortfall: {draftBomPreview.missingIngredients.join(', ')}
                </p>
              )}
            </div>
            <span className="font-mono font-semibold text-[#2563EB] dark:text-blue-400">
              Max buildable at branch: {draftBomPreview.maxUnitsAvailable}
            </span>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Notes</label>
            <input
              value={bomNotes}
              onChange={(e) => onBomNotesChange(e.target.value)}
              className="w-full px-3 py-2 border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <button
              type="button"
              disabled={savingBom}
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 font-semibold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingBom}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              {savingBom ? 'Saving...' : editingBom ? 'Update BOM Recipe' : 'Save BOM Recipe'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
