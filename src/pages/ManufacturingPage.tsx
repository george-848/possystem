import React, { useMemo, useState } from 'react';
import { Factory, Play, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney, toMinorUnits } from '../lib/money';
import {
  createManufacturingBom,
  executeProductionRun,
} from '../services/enterpriseService';
import type { BomComponent } from '../types/pos';

interface BomDraftRow {
  productId: string;
  quantityPerUnit: string;
}

export default function ManufacturingPage() {
  const { organization, activeBranchId, hasPermission } = useAuth();
  const { manufacturingBoms, productionRuns, products, branchInventory } = useData();
  const { notify } = useToast();

  const sym = organization?.currencySymbol || 'GH₵';
  const canManage = hasPermission('manufacturing.manage');
  const [tab, setTab] = useState<'boms' | 'runs'>('boms');

  const [bomModalOpen, setBomModalOpen] = useState(false);
  const [outputProductId, setOutputProductId] = useState('');
  const [batchYieldQty, setBatchYieldQty] = useState('1');
  const [overheadCostStr, setOverheadCostStr] = useState('0');
  const [bomNotes, setBomNotes] = useState('');
  const [bomRows, setBomRows] = useState<BomDraftRow[]>([
    { productId: '', quantityPerUnit: '1' },
  ]);
  const [savingBom, setSavingBom] = useState(false);

  const [runModalOpen, setRunModalOpen] = useState(false);
  const [selectedBomId, setSelectedBomId] = useState('');
  const [batchesCount, setBatchesCount] = useState('1');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [runningProd, setRunningProd] = useState(false);

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const invMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of branchInventory) {
      if (inv.branchId === activeBranchId) {
        map.set(inv.productId, inv.costPriceMinor);
      }
    }
    return map;
  }, [branchInventory, activeBranchId]);

  const handleCreateBom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !outputProductId) return;
    const outputProd = productMap.get(outputProductId);
    if (!outputProd) {
      notify('error', 'Output Product Required', 'Select a valid finished product.');
      return;
    }

    const components: BomComponent[] = [];
    for (const row of bomRows) {
      const compProd = productMap.get(row.productId);
      if (!compProd || compProd.productId === outputProductId) continue;
      components.push({
        productId: compProd.productId,
        productName: compProd.name,
        sku: compProd.sku,
        quantityPerUnit: Math.max(0.01, Number(row.quantityPerUnit) || 1),
        unitCostMinor: invMap.get(compProd.productId) ?? compProd.costPriceMinor,
      });
    }

    if (components.length === 0) {
      notify(
        'error',
        'Components Required',
        'Select at least one raw material component distinct from the finished good.'
      );
      return;
    }

    setSavingBom(true);
    try {
      await createManufacturingBom({
        organizationId: organization.organizationId,
        outputProductId: outputProd.productId,
        outputProductName: outputProd.name,
        outputSku: outputProd.sku,
        batchYieldQuantity: Math.max(1, Math.round(Number(batchYieldQty) || 1)),
        overheadCostMinor: toMinorUnits(overheadCostStr || '0'),
        components,
        notes: bomNotes || undefined,
      });
      notify('success', 'BOM Created', `Recipe created for ${outputProd.name}.`);
      setBomModalOpen(false);
      setOutputProductId('');
      setBatchYieldQty('1');
      setOverheadCostStr('0');
      setBomNotes('');
      setBomRows([{ productId: '', quantityPerUnit: '1' }]);
    } catch (err) {
      notify('error', 'Creation Failed', err instanceof Error ? err.message : 'Unable to create BOM.');
    } finally {
      setSavingBom(false);
    }
  };

  const openRunModal = (bomId?: string) => {
    setSelectedBomId(bomId || manufacturingBoms[0]?.bomId || '');
    setBatchesCount('1');
    setBatchNumber('');
    setExpiryDate('');
    setRunModalOpen(true);
  };

  const handleRunProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !activeBranchId || !selectedBomId) return;
    setRunningProd(true);
    try {
      await executeProductionRun({
        organizationId: organization.organizationId,
        branchId: activeBranchId,
        bomId: selectedBomId,
        batchesCount: Math.max(1, Math.round(Number(batchesCount) || 1)),
        batchNumber: batchNumber.trim() || undefined,
        expiryDate: expiryDate.trim() || undefined,
      });
      notify(
        'success',
        'Production Completed',
        'Raw materials deducted and finished stock received into branch inventory.'
      );
      setRunModalOpen(false);
    } catch (err) {
      notify(
        'error',
        'Production Blocked',
        err instanceof Error ? err.message : 'Unable to execute production run.'
      );
    } finally {
      setRunningProd(false);
    }
  };

  const totalUnitsProduced = useMemo(
    () => productionRuns.reduce((s, r) => s + r.quantityProduced, 0),
    [productionRuns]
  );

  const totalProductionCostMinor = useMemo(
    () => productionRuns.reduce((s, r) => s + r.totalCostMinor, 0),
    [productionRuns]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="api-medallion w-10 h-10 rounded-xl flex items-center justify-center shrink-0">
            <Factory className="w-5 h-5 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
          </span>
          <div>
            <h1 className="text-lg font-bold text-[#0F172A] dark:text-white font-display">
              Manufacturing & Production (BOM)
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Define Bills of Materials, deduct raw materials transactionally, and log batch expiry on finished goods.
            </p>
          </div>
        </div>

        {canManage && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setBomModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors"
            >
              <Plus className="w-3.5 h-3.5 hubnet-icon-swing" /> Create BOM Recipe
            </button>
            <button
              type="button"
              disabled={manufacturingBoms.length === 0}
              onClick={() => openRunModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#2546D0] hover:bg-[#1C36AD] text-white shadow-sm transition-colors disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5 hubnet-icon-swing" /> Run Production
            </button>
          </div>
        )}
      </div>

      <div className="api-glass-card overflow-hidden grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#DAE4F2] dark:divide-slate-800">
        <div className="p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">Active BOM Recipes</p>
          <p className="text-xl font-bold text-[#0F172A] dark:text-white font-mono tabular-nums mt-1">
            {manufacturingBoms.length}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">Total Units Produced</p>
          <p className="text-xl font-bold font-mono tabular-nums mt-1 text-teal-700 dark:text-teal-400">
            {totalUnitsProduced.toLocaleString()}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">Cumulative Production Cost</p>
          <p className="text-xl font-bold font-mono tabular-nums mt-1 text-[#2546D0] dark:text-blue-400">
            {formatMoney(totalProductionCostMinor, sym)}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1 border-b border-[#DAE4F2] dark:border-slate-800 overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab('boms')}
          className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
            tab === 'boms'
              ? 'border-[#2546D0] text-[#2546D0] dark:border-blue-400 dark:text-blue-400'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
          }`}
        >
          BOM Recipes ({manufacturingBoms.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('runs')}
          className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
            tab === 'runs'
              ? 'border-[#2546D0] text-[#2546D0] dark:border-blue-400 dark:text-blue-400'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
          }`}
        >
          Production Runs ({productionRuns.length})
        </button>
      </div>

      {tab === 'boms' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {manufacturingBoms.length === 0 ? (
            <div className="col-span-full api-glass-card p-10 text-center text-xs text-slate-600 dark:text-slate-400">
              <Factory className="w-8 h-8 mx-auto text-[#2546D0] dark:text-blue-400 mb-2 hubnet-icon-swing-idle" />
              No Bill of Materials recipes yet. Create a recipe linking raw materials to a finished product.
            </div>
          ) : (
            manufacturingBoms.map((bom) => (
              <div
                key={bom.bomId}
                className="api-glass-card corp-card-hover p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm text-[#0F172A] dark:text-white">
                      {bom.outputProductName}
                    </h3>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      Yield: <span className="font-mono font-semibold text-[#0F172A] dark:text-slate-200">{bom.batchYieldQuantity}</span> units / batch · Overhead:{' '}
                      <span className="font-mono">{formatMoney(bom.overheadCostMinor, sym)}</span>
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold tabular-nums bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800/60 px-2.5 py-1 rounded-lg">
                    Est. {formatMoney(bom.estimatedUnitCostMinor, sym)}/unit
                  </span>
                </div>

                <div className="border-t border-[#DAE4F2] dark:border-slate-800 pt-2.5 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Raw Materials per Batch
                  </p>
                  {bom.components.map((c) => (
                    <div
                      key={c.productId}
                      className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300"
                    >
                      <span>{c.productName}</span>
                      <span className="font-mono tabular-nums">
                        {c.quantityPerUnit} × {formatMoney(c.unitCostMinor, sym)}
                      </span>
                    </div>
                  ))}
                </div>

                {canManage && (
                  <div className="pt-2 flex justify-end border-t border-[#DAE4F2] dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => openRunModal(bom.bomId)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white text-xs font-semibold shadow-sm transition-colors"
                    >
                      <Play className="w-3 h-3 hubnet-icon-swing" /> Execute Batch
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'runs' && (
        <div className="api-glass-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="api-glass-header-strip border-b border-[#DAE4F2] dark:border-slate-800 text-slate-700 dark:text-slate-200 uppercase">
                <tr>
                  <th className="px-4 py-3 font-semibold">Run #</th>
                  <th className="px-4 py-3 font-semibold">Finished Product</th>
                  <th className="px-4 py-3 font-semibold text-right">Produced</th>
                  <th className="px-4 py-3 font-semibold text-right">Material Cost</th>
                  <th className="px-4 py-3 font-semibold text-right">Overhead</th>
                  <th className="px-4 py-3 font-semibold text-right">Total Cost</th>
                  <th className="px-4 py-3 font-semibold">Batch / Expiry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DAE4F2] dark:divide-slate-800">
                {productionRuns.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-600 dark:text-slate-400">
                      No production runs executed yet.
                    </td>
                  </tr>
                ) : (
                  productionRuns.map((run) => (
                    <tr key={run.runId} className="hover:bg-[#E9EFF8]/70 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="px-4 py-3">
                        <span className="font-mono font-semibold text-[#2546D0] dark:text-blue-400">{run.runNumber}</span>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatDateTime(run.createdAt)}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-semibold text-[#0F172A] dark:text-white">{run.outputProductName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        +{run.quantityProduced}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatMoney(run.materialCostMinor, sym)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatMoney(run.overheadCostMinor, sym)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-[#0F172A] dark:text-white">
                        {formatMoney(run.totalCostMinor, sym)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {run.batchNumber ? `${run.batchNumber} (${run.expiryDate})` : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {bomModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#040B1B]/72 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="api-glass-card rounded-2xl w-full max-w-xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#DAE4F2] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                  <Factory className="w-4 h-4 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                </span>
                <h2 className="font-bold text-sm text-[#0F172A] dark:text-white font-display">Create Bill of Materials (BOM)</h2>
              </div>
              <button
                type="button"
                onClick={() => setBomModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#E9EFF8] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4 hubnet-icon-swing" />
              </button>
            </div>
            <form onSubmit={handleCreateBom} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Finished Output Product *</label>
                <select
                  required
                  value={outputProductId}
                  onChange={(e) => setOutputProductId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                >
                  <option value="">Select finished product...</option>
                  {products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Batch Yield Qty *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={batchYieldQty}
                    onChange={(e) => setBatchYieldQty(e.target.value)}
                    className="w-full px-3 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2546D0]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Overhead Cost / Batch ({sym})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={overheadCostStr}
                    onChange={(e) => setOverheadCostStr(e.target.value)}
                    className="w-full px-3 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2546D0]"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Raw Material Components</label>
                  <button
                    type="button"
                    onClick={() =>
                      setBomRows((prev) => [...prev, { productId: '', quantityPerUnit: '1' }])
                    }
                    className="text-[#2546D0] dark:text-blue-400 font-semibold hover:underline"
                  >
                    + Add Material
                  </button>
                </div>
                {bomRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      required
                      value={row.productId}
                      onChange={(e) =>
                        setBomRows((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, productId: e.target.value } : r
                          )
                        )
                      }
                      className="col-span-8 px-2.5 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                    >
                      <option value="">Select raw material...</option>
                      {products
                        .filter((p) => p.productId !== outputProductId)
                        .map((p) => (
                          <option key={p.productId} value={p.productId}>
                            {p.name} ({p.sku})
                          </option>
                        ))}
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={row.quantityPerUnit}
                      onChange={(e) =>
                        setBomRows((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, quantityPerUnit: e.target.value } : r
                          )
                        )
                      }
                      className="col-span-3 px-2.5 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2546D0]"
                    />
                    {bomRows.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setBomRows((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="col-span-1 text-rose-500 flex justify-center hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5 hubnet-icon-swing" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Notes</label>
                <input
                  value={bomNotes}
                  onChange={(e) => setBomNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#DAE4F2] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBomModalOpen(false)}
                  className="api-pill-btn px-4 py-2 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBom}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm transition-colors disabled:opacity-50"
                >
                  {savingBom ? 'Saving...' : 'Save BOM Recipe'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {runModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#040B1B]/72 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="api-glass-card rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#DAE4F2] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="api-medallion w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                  <Play className="w-4 h-4 text-[#2546D0] dark:text-blue-400 hubnet-icon-swing" />
                </span>
                <h2 className="font-bold text-sm text-[#0F172A] dark:text-white font-display">Execute Production Run</h2>
              </div>
              <button
                type="button"
                onClick={() => setRunModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#E9EFF8] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4 hubnet-icon-swing" />
              </button>
            </div>
            <form onSubmit={handleRunProduction} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">BOM Recipe *</label>
                <select
                  required
                  value={selectedBomId}
                  onChange={(e) => setSelectedBomId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                >
                  {manufacturingBoms.map((b) => (
                    <option key={b.bomId} value={b.bomId}>
                      {b.outputProductName} (Yield {b.batchYieldQuantity}/batch)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Batches Multiplier *</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={batchesCount}
                  onChange={(e) => setBatchesCount(e.target.value)}
                  className="w-full px-3 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2546D0]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Lot / Batch # (optional)</label>
                  <input
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value)}
                    placeholder="LOT-2026-01"
                    className="w-full px-3 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2546D0]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Expiry Date (optional)</label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full px-3 py-2 border border-[#CBD8EA] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0A1120] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2546D0]"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                If both Batch # and Expiry Date are supplied, an active FEFO stock batch is automatically registered.
              </p>
              <div className="flex justify-end gap-2 pt-3 border-t border-[#DAE4F2] dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setRunModalOpen(false)}
                  className="api-pill-btn px-4 py-2 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={runningProd}
                  className="px-4 py-2 rounded-xl bg-[#2546D0] hover:bg-[#1C36AD] text-white font-semibold shadow-sm transition-colors disabled:opacity-50"
                >
                  {runningProd ? 'Executing...' : 'Complete Production Run'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
