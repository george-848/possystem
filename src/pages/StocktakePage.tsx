import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  Plus,
  Printer,
  Search,
  Send,
  XCircle,
} from 'lucide-react';
import { KpiCard, PageHeader, StatusBadge } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime, formatMoney } from '../lib/money';
import {
  createStocktakeSession,
  decideStocktakeSession,
  updateStocktakeSession,
} from '../services/enterpriseService';
import type { StocktakeItem, StocktakeSession } from '../types/pos';

export default function StocktakePage() {
  const { organization, activeBranchId, hasPermission } = useAuth();
  const { products, branchInventory, inventoryLocations, stocktakes } = useData();
  const { notify } = useToast();

  const orgId = organization?.organizationId || '';
  const sym = organization?.currencySymbol || 'GH₵';
  const canCount = hasPermission('inventory.adjust') || hasPermission('inventory.view');
  const canApprove = hasPermission('inventory.adjust');

  const [blindMode, setBlindMode] = useState(true);
  const [scanQuery, setScanQuery] = useState('');
  const [locationId, setLocationId] = useState('');
  const [notes, setNotes] = useState('');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [items, setItems] = useState<StocktakeItem[]>([]);
  const [saving, setSaving] = useState(false);

  const invByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of branchInventory) {
      if (inv.branchId === activeBranchId) {
        map.set(inv.productId, inv.quantityAvailable);
      }
    }
    return map;
  }, [branchInventory, activeBranchId]);

  const branchLocations = useMemo(
    () => inventoryLocations.filter((l) => l.branchId === activeBranchId && l.status === 'active'),
    [inventoryLocations, activeBranchId]
  );

  const handleLoadCatalog = () => {
    const loaded: StocktakeItem[] = products
      .filter((p) => p.status === 'active')
      .map((p) => {
        const expectedQty = invByProduct.get(p.productId) ?? 0;
        return {
          productId: p.productId,
          productName: p.name,
          sku: p.sku || '',
          barcode: p.barcode,
          expectedQty,
          countedQty: expectedQty,
          varianceQty: 0,
          unitCostMinor: p.costPriceMinor,
          varianceValueMinor: 0,
        };
      });
    setActiveSessionId(null);
    setItems(loaded);
    notify('info', 'Count Sheet Loaded', `Loaded ${loaded.length} active product(s) for counting.`);
  };

  const handleOpenSession = (stk: StocktakeSession) => {
    setActiveSessionId(stk.stocktakeId);
    setLocationId(stk.locationId || '');
    setNotes(stk.notes || '');
    setItems(stk.items.map((it) => ({ ...it })));
  };

  const handleScanIncrement = (e: React.FormEvent) => {
    e.preventDefault();
    const q = scanQuery.trim().toLowerCase();
    if (!q) return;
    const matchIdx = items.findIndex(
      (it) =>
        (it.barcode || '').toLowerCase() === q ||
        it.sku.toLowerCase() === q ||
        it.productName.toLowerCase().includes(q)
    );
    if (matchIdx >= 0) {
      setItems((prev) =>
        prev.map((it, idx) => {
          if (idx !== matchIdx) return it;
          const countedQty = it.countedQty + 1;
          const varianceQty = countedQty - it.expectedQty;
          return {
            ...it,
            countedQty,
            varianceQty,
            varianceValueMinor: varianceQty * it.unitCostMinor,
            lastScannedAt: new Date().toISOString(),
          };
        })
      );
      setScanQuery('');
      notify('success', 'Scanned +1', `${items[matchIdx].productName} incremented.`);
    } else {
      notify('error', 'Not in Sheet', 'Load catalog first or verify barcode/SKU.');
    }
  };

  const handleChangeCount = (productId: string, rawVal: string) => {
    const countedQty = Math.max(0, Number(rawVal) || 0);
    setItems((prev) =>
      prev.map((it) => {
        if (it.productId !== productId) return it;
        const varianceQty = countedQty - it.expectedQty;
        return {
          ...it,
          countedQty,
          varianceQty,
          varianceValueMinor: varianceQty * it.unitCostMinor,
        };
      })
    );
  };

  const handleSave = async (status: 'in_progress' | 'pending_approval') => {
    if (!orgId || !activeBranchId || items.length === 0) {
      notify('error', 'Empty Sheet', 'Load products or add items before saving.');
      return;
    }
    setSaving(true);
    try {
      const loc = branchLocations.find((l) => l.locationId === locationId);
      if (activeSessionId) {
        await updateStocktakeSession({
          stocktakeId: activeSessionId,
          status,
          items,
          notes,
        });
      } else {
        const newId = await createStocktakeSession({
          organizationId: orgId,
          branchId: activeBranchId,
          locationId: loc?.locationId,
          locationName: loc?.name,
          status,
          items,
          notes,
        });
        setActiveSessionId(newId);
      }
      notify(
        'success',
        status === 'pending_approval' ? 'Submitted for Approval' : 'Draft Saved',
        `Stocktake sheet saved (${items.length} products).`
      );
    } catch (err) {
      notify('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save stocktake.');
    } finally {
      setSaving(false);
    }
  };

  const handleDecision = async (stk: StocktakeSession, decision: 'approved' | 'rejected') => {
    try {
      await decideStocktakeSession({
        stocktakeId: stk.stocktakeId,
        organizationId: stk.organizationId,
        branchId: stk.branchId,
        decision,
      });
      notify('success', decision === 'approved' ? 'Stocktake Approved' : 'Stocktake Rejected', `${stk.stocktakeNumber} finalized.`);
    } catch (err) {
      notify('error', 'Decision Failed', err instanceof Error ? err.message : 'Unable to finalize stocktake.');
    }
  };

  const visibleItems = useMemo(() => {
    const q = scanQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.productName.toLowerCase().includes(q) ||
        it.sku.toLowerCase().includes(q) ||
        (it.barcode || '').toLowerCase().includes(q)
    );
  }, [items, scanQuery]);

  const totalVarianceQty = items.reduce((s, i) => s + (i.countedQty - i.expectedQty), 0);
  const totalVarianceValue = items.reduce((s, i) => s + (i.countedQty - i.expectedQty) * i.unitCostMinor, 0);
  const pendingCount = stocktakes.filter((s) => s.status === 'pending_approval').length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Physical Stocktake & Cycle Counts"
        subtitle="Run blind or guided stock counts with barcode scan increment, variance review, and approval workflow."
        breadcrumb="Catalog & Stock / Stocktake"
        icon={<ClipboardCheck className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={() => setBlindMode((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs font-semibold"
            >
              {blindMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {blindMode ? 'Blind Count ON' : 'Expected Qty Shown'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-xs font-semibold"
            >
              <Printer className="w-3.5 h-3.5" /> Print Sheet
            </button>
            {canCount && (
              <button
                type="button"
                onClick={handleLoadCatalog}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" /> New Count Sheet
              </button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 print:hidden">
        <KpiCard title="Total Sessions" value={stocktakes.length} icon={<ClipboardCheck className="w-4 h-4" />} iconTone="teal" />
        <KpiCard title="Pending Approval" value={pendingCount} icon={<Send className="w-4 h-4" />} iconTone={pendingCount > 0 ? 'warning' : 'navy'} />
        <KpiCard title="Sheet Variance Qty" value={totalVarianceQty > 0 ? `+${totalVarianceQty}` : totalVarianceQty} icon={<Search className="w-4 h-4" />} iconTone={totalVarianceQty === 0 ? 'success' : 'warning'} />
        <KpiCard title="Variance Value" value={formatMoney(totalVarianceValue, sym)} icon={<CheckCircle2 className="w-4 h-4" />} iconTone={totalVarianceValue === 0 ? 'success' : 'danger'} />
      </div>

      {items.length > 0 && (
        <div className="api-glass-card overflow-hidden space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
            <form onSubmit={handleScanIncrement} className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={scanQuery}
                onChange={(e) => setScanQuery(e.target.value)}
                placeholder="Scan barcode / SKU + Enter to count +1..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
              />
            </form>
            <select
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
            >
              <option value="">All Branch Stock</option>
              {branchLocations.map((l) => (
                <option key={l.locationId} value={l.locationId}>
                  {l.name}
                </option>
              ))}
            </select>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Cycle count notes..."
              className="px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
            />
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800">
                <tr>
                  <th className="px-3 py-2 font-semibold">Product</th>
                  <th className="px-3 py-2 font-semibold">SKU / Barcode</th>
                  {!blindMode && <th className="px-3 py-2 font-semibold text-right">Expected</th>}
                  <th className="px-3 py-2 font-semibold text-right">Counted</th>
                  {!blindMode && <th className="px-3 py-2 font-semibold text-right">Variance</th>}
                  {!blindMode && <th className="px-3 py-2 font-semibold text-right">Variance Value</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {visibleItems.map((it) => {
                  const variance = it.countedQty - it.expectedQty;
                  return (
                    <tr key={it.productId}>
                      <td className="px-3 py-2 font-semibold text-[#172033] dark:text-white">{it.productName}</td>
                      <td className="px-3 py-2 font-mono text-slate-500">{it.sku || it.barcode || '—'}</td>
                      {!blindMode && <td className="px-3 py-2 text-right font-mono">{it.expectedQty}</td>}
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          value={it.countedQty}
                          onChange={(e) => handleChangeCount(it.productId, e.target.value)}
                          className="w-24 px-2 py-1 text-right font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                        />
                      </td>
                      {!blindMode && (
                        <td className={`px-3 py-2 text-right font-mono font-bold ${variance === 0 ? 'text-emerald-600' : variance > 0 ? 'text-blue-600' : 'text-rose-600'}`}>
                          {variance > 0 ? `+${variance}` : variance}
                        </td>
                      )}
                      {!blindMode && (
                        <td className="px-3 py-2 text-right font-mono">
                          {formatMoney(variance * it.unitCostMinor, sym)}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
            {visibleItems.map((it) => (
              <div key={it.productId} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-[#172033] dark:text-white truncate">{it.productName}</p>
                  <p className="font-mono text-slate-500">
                    {it.sku || '—'} {!blindMode ? `· Exp: ${it.expectedQty}` : ''}
                  </p>
                </div>
                <input
                  type="number"
                  min={0}
                  value={it.countedQty}
                  onChange={(e) => handleChangeCount(it.productId, e.target.value)}
                  className="w-20 px-2 py-1.5 text-right font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320]"
                />
              </div>
            ))}
          </div>

          {canCount && (
            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800 print:hidden">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave('in_progress')}
                className="px-4 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 text-xs font-semibold"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave('pending_approval')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <Send className="w-3.5 h-3.5" /> Submit for Approval
              </button>
            </div>
          )}
        </div>
      )}

      <div className="api-glass-card overflow-hidden print:hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">Stocktake History ({stocktakes.length})</h3>
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F5F7FB] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Session #</th>
                <th className="px-4 py-2.5 font-semibold">Location</th>
                <th className="px-4 py-2.5 font-semibold text-right">Items</th>
                <th className="px-4 py-2.5 font-semibold text-right">Variance Qty</th>
                <th className="px-4 py-2.5 font-semibold text-right">Variance Value</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {stocktakes.map((stk) => (
                <tr key={stk.stocktakeId}>
                  <td className="px-4 py-2.5 font-mono font-bold text-[#2563EB]">
                    {stk.stocktakeNumber}
                    <span className="block text-[10px] font-normal text-slate-500">{formatDateTime(stk.createdAt)}</span>
                  </td>
                  <td className="px-4 py-2.5">{stk.locationName || 'All Branch'}</td>
                  <td className="px-4 py-2.5 text-right font-mono">{stk.items.length}</td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold">
                    {stk.totalVarianceQty > 0 ? `+${stk.totalVarianceQty}` : stk.totalVarianceQty}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono">{formatMoney(stk.varianceValueMinor, sym)}</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge
                      tone={
                        stk.status === 'approved'
                          ? 'success'
                          : stk.status === 'rejected'
                            ? 'danger'
                            : stk.status === 'pending_approval'
                              ? 'warning'
                              : 'info'
                      }
                    >
                      {stk.status.replace('_', ' ')}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex gap-1.5">
                      {(stk.status === 'in_progress' || stk.status === 'pending_approval') && (
                        <button
                          type="button"
                          onClick={() => handleOpenSession(stk)}
                          className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] dark:border-slate-700 font-semibold"
                        >
                          Open
                        </button>
                      )}
                      {canApprove && stk.status === 'pending_approval' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleDecision(stk, 'approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDecision(stk, 'rejected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold"
                          >
                            <XCircle className="w-3 h-3" /> Reject
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {stocktakes.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No stocktake sessions recorded yet. Click New Count Sheet above to begin.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-slate-800">
          {stocktakes.map((stk) => (
            <div key={stk.stocktakeId} className="p-3.5 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono font-bold text-[#2563EB]">{stk.stocktakeNumber}</p>
                  <p className="text-slate-500">{stk.locationName || 'All Branch'} · {stk.items.length} items</p>
                </div>
                <StatusBadge tone={stk.status === 'approved' ? 'success' : stk.status === 'rejected' ? 'danger' : 'warning'}>
                  {stk.status.replace('_', ' ')}
                </StatusBadge>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-mono">Var: {stk.totalVarianceQty} ({formatMoney(stk.varianceValueMinor, sym)})</span>
                {(stk.status === 'in_progress' || stk.status === 'pending_approval') && (
                  <button type="button" onClick={() => handleOpenSession(stk)} className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white font-semibold">
                    Open
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
