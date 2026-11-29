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
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Factory className="w-5 h-5 text-teal-600" />
            Manufacturing & Production (BOM)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Define Bills of Materials, deduct raw materials transactionally, and log batch expiry on finished goods.
          </p>
        </div>

        {canManage && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBomModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white"
            >
              <Plus className="w-3.5 h-3.5" /> Create BOM Recipe
            </button>
            <button
              type="button"
              disabled={manufacturingBoms.length === 0}
              onClick={() => openRunModal()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" /> Run Production
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Active BOM Recipes</p>
          <p className="text-2xl font-bold font-mono tabular-nums mt-1">
            {manufacturingBoms.length}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Total Units Produced</p>
          <p className="text-2xl font-bold font-mono tabular-nums mt-1 text-teal-600 dark:text-teal-400">
            {totalUnitsProduced.toLocaleString()}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Cumulative Production Cost</p>
          <p className="text-2xl font-bold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {formatMoney(totalProductionCostMinor, sym)}
          </p>
        </div>
      </div>

      <div className="flex gap-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-1 w-fit">
        <button
          type="button"
          onClick={() => setTab('boms')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-semibold ${
            tab === 'boms'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          BOM Recipes ({manufacturingBoms.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('runs')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-semibold ${
            tab === 'runs'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Production Runs ({productionRuns.length})
        </button>
      </div>

      {tab === 'boms' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {manufacturingBoms.length === 0 ? (
            <div className="col-span-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
              No Bill of Materials recipes yet. Create a recipe linking raw materials to a finished product.
            </div>
          ) : (
            manufacturingBoms.map((bom) => (
              <div
                key={bom.bomId}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                      {bom.outputProductName}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Yield: <span className="font-mono font-semibold">{bom.batchYieldQuantity}</span> units / batch · Overhead:{' '}
                      <span className="font-mono">{formatMoney(bom.overheadCostMinor, sym)}</span>
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold tabular-nums bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 px-2 py-1 rounded">
                    Est. {formatMoney(bom.estimatedUnitCostMinor, sym)}/unit
                  </span>
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-2.5 space-y-1">
                  <p className="text-[11px] font-semibold uppercase text-slate-400">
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
                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => openRunModal(bom.bomId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                    >
                      <Play className="w-3 h-3" /> Execute Batch
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'runs' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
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
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {productionRuns.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      No production runs executed yet.
                    </td>
                  </tr>
                ) : (
                  productionRuns.map((run) => (
                    <tr key={run.runId}>
                      <td className="px-4 py-3">
                        <span className="font-mono font-semibold">{run.runNumber}</span>
                        <p className="text-[11px] text-slate-400">
                          {formatDateTime(run.createdAt)}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-medium">{run.outputProductName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                        +{run.quantityProduced}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatMoney(run.materialCostMinor, sym)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatMoney(run.overheadCostMinor, sym)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                        {formatMoney(run.totalCostMinor, sym)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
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
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm">Create Bill of Materials (BOM)</h2>
              <button
                type="button"
                onClick={() => setBomModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateBom} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Finished Output Product *</label>
                <select
                  required
                  value={outputProductId}
                  onChange={(e) => setOutputProductId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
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
                  <label className="block font-medium mb-1">Batch Yield Qty *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={batchYieldQty}
                    onChange={(e) => setBatchYieldQty(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Overhead Cost / Batch ({sym})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={overheadCostStr}
                    onChange={(e) => setOverheadCostStr(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-semibold">Raw Material Components</label>
                  <button
                    type="button"
                    onClick={() =>
                      setBomRows((prev) => [...prev, { productId: '', quantityPerUnit: '1' }])
                    }
                    className="text-teal-600 font-semibold hover:underline"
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
                      className="col-span-8 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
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
                      className="col-span-3 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-mono"
                    />
                    {bomRows.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setBomRows((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="col-span-1 text-rose-500 flex justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div>
                <label className="block font-medium mb-1">Notes</label>
                <input
                  value={bomNotes}
                  onChange={(e) => setBomNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBomModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBom}
                  className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold disabled:opacity-50"
                >
                  {savingBom ? 'Saving...' : 'Save BOM Recipe'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {runModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm">Execute Production Run</h2>
              <button
                type="button"
                onClick={() => setRunModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRunProduction} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">BOM Recipe *</label>
                <select
                  required
                  value={selectedBomId}
                  onChange={(e) => setSelectedBomId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                >
                  {manufacturingBoms.map((b) => (
                    <option key={b.bomId} value={b.bomId}>
                      {b.outputProductName} (Yield {b.batchYieldQuantity}/batch)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Batches Multiplier *</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={batchesCount}
                  onChange={(e) => setBatchesCount(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Lot / Batch # (optional)</label>
                  <input
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value)}
                    placeholder="LOT-2026-01"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Expiry Date (optional)</label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                If both Batch # and Expiry Date are supplied, an active FEFO stock batch is automatically registered.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRunModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={runningProd}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold disabled:opacity-50"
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
