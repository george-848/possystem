import React, { useMemo, useState } from 'react';
import {
  Calculator,
  Download,
  FileText,
  HardDrive,
  Plus,
  X,
} from 'lucide-react';
import { KpiCard, PageHeader } from '../components/ui/EnterprisePrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useBackOfficeData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { calculateMonthlyDepreciationMinor } from '../lib/accountingEngine';
import { downloadCsvFile } from '../lib/csv';
import { formatMoney, getDateKey, toMinorUnits } from '../lib/money';
import { downloadStructuredPdf } from '../lib/printPdf';
import {
  createFixedAsset,
  disposeFixedAsset,
  runMonthlyAssetDepreciation,
} from '../services/enterpriseService';
import type { DepreciationMethod } from '../types/pos';
import { isCashierOnlyRole } from '../lib/permissions';

export default function AssetsPage() {
  const { organization, authorizedBranches, activeBranchId, hasPermission, userRole, isSuperAdmin } = useAuth();
  const isCashierOnly = isCashierOnlyRole(userRole, isSuperAdmin);
  const { fixedAssets, accountingAccounts } = useBackOfficeData();
  const { notify } = useToast();

  const sym = organization?.currencySymbol || 'GH₵';
  const currencyCode = organization?.currency || 'GHS';
  const canManage = hasPermission('assets.manage');

  const [monthKey, setMonthKey] = useState(getDateKey().slice(0, 7));
  const [runningDep, setRunningDep] = useState(false);

  const [showModal, setShowModal] = useState(false);
  const [assetCode, setAssetCode] = useState('');
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState('POS Hardware');
  const [assetBranchId, setAssetBranchId] = useState(activeBranchId);
  const [purchaseDate, setPurchaseDate] = useState(getDateKey());
  const [costStr, setCostStr] = useState('');
  const [salvageStr, setSalvageStr] = useState('0.00');
  const [lifeMonths, setLifeMonths] = useState('36');
  const [method, setMethod] = useState<DepreciationMethod>('straight_line');
  const [serialNumber, setSerialNumber] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [saving, setSaving] = useState(false);

  const branchMap = useMemo(
    () => new Map(authorizedBranches.map((b) => [b.branchId, b.branchName])),
    [authorizedBranches]
  );

  const metrics = useMemo(() => {
    let grossCostMinor = 0;
    let accumDepMinor = 0;
    let activeCount = 0;
    for (const a of fixedAssets) {
      if (a.status !== 'disposed') {
        grossCostMinor += a.costMinor;
        accumDepMinor += a.accumulatedDepreciationMinor;
      }
      if (a.status === 'active') activeCount += 1;
    }
    return {
      grossCostMinor,
      accumDepMinor,
      netBookMinor: Math.max(0, grossCostMinor - accumDepMinor),
      activeCount,
    };
  }, [fixedAssets]);

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !assetName.trim() || !assetCode.trim()) return;
    setSaving(true);
    try {
      await createFixedAsset({
        organizationId: organization.organizationId,
        branchId: assetBranchId || activeBranchId,
        assetCode: assetCode.trim(),
        name: assetName.trim(),
        category: assetCategory.trim(),
        purchaseDate,
        costMinor: toMinorUnits(costStr || '0'),
        salvageValueMinor: toMinorUnits(salvageStr || '0'),
        usefulLifeMonths: Number.parseInt(lifeMonths || '36', 10) || 36,
        depreciationMethod: method,
        serialNumber: serialNumber.trim() || undefined,
        assignedTo: assignedTo.trim() || undefined,
      });
      notify('success', 'Asset Registered', `${assetCode.trim()} · ${assetName.trim()} added.`);
      setShowModal(false);
      setAssetName('');
      setCostStr('');
      setSerialNumber('');
      setAssignedTo('');
    } catch (err) {
      notify('error', 'Failed', err instanceof Error ? err.message : 'Unable to save fixed asset.');
    } finally {
      setSaving(false);
    }
  };

  const handleRunDepreciation = async () => {
    if (!organization) return;
    setRunningDep(true);
    try {
      const res = await runMonthlyAssetDepreciation({
        organizationId: organization.organizationId,
        monthKey,
        assets: fixedAssets,
        accounts: accountingAccounts,
      });
      if (res.processedCount === 0) {
        notify('info', 'No Depreciation Due', `All active assets already posted for ${monthKey} or fully depreciated.`);
      } else {
        notify(
          'success',
          'Monthly Depreciation Posted',
          `Depreciated ${res.processedCount} asset(s) totaling ${formatMoney(res.totalDepreciationMinor, sym)}.`
        );
      }
    } catch (err) {
      notify('error', 'Depreciation Failed', err instanceof Error ? err.message : 'Unable to post depreciation.');
    } finally {
      setRunningDep(false);
    }
  };

  const handleExportCsv = () => {
    downloadCsvFile(
      `fixed_assets_${getDateKey()}`,
      [
        'Asset Code',
        'Name',
        'Category',
        'Branch',
        'Method',
        `Cost (${currencyCode})`,
        `Accum. Dep (${currencyCode})`,
        `Net Book Value (${currencyCode})`,
        'Status',
      ],
      fixedAssets.map((a) => [
        a.assetCode,
        a.name,
        a.category,
        branchMap.get(a.branchId) || a.branchId,
        a.depreciationMethod,
        (a.costMinor / 100).toFixed(2),
        (a.accumulatedDepreciationMinor / 100).toFixed(2),
        (Math.max(0, a.costMinor - a.accumulatedDepreciationMinor) / 100).toFixed(2),
        a.status,
      ])
    );
  };

  const handleExportPdf = () => {
    downloadStructuredPdf({
      title: 'Fixed Asset Register & Net Book Value Schedule',
      organizationName: organization?.businessName || 'Organization',
      subtitle: `As of ${getDateKey()}`,
      filename: `fixed_assets_${getDateKey()}`,
      summaryItems: [
        { label: 'Gross Asset Cost', value: formatMoney(metrics.grossCostMinor, sym) },
        { label: 'Accumulated Dep.', value: formatMoney(metrics.accumDepMinor, sym) },
        { label: 'Net Book Value', value: formatMoney(metrics.netBookMinor, sym) },
        { label: 'Active Assets', value: String(metrics.activeCount) },
      ],
      headers: ['Code', 'Asset Name', 'Branch', `Cost (${currencyCode})`, `Accum Dep (${currencyCode})`, `NBV (${currencyCode})`, 'Status'],
      rows: fixedAssets.map((a) => [
        a.assetCode,
        a.name,
        branchMap.get(a.branchId) || a.branchId,
        (a.costMinor / 100).toFixed(2),
        (a.accumulatedDepreciationMinor / 100).toFixed(2),
        (Math.max(0, a.costMinor - a.accumulatedDepreciationMinor) / 100).toFixed(2),
        a.status,
      ]),
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Fixed Assets"
        subtitle="Track equipment, vehicles, value, and monthly wear."
        breadcrumb="Finance / Fixed Assets"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-[#0F172A] dark:text-slate-100 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" /> CSV
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 text-xs font-semibold text-[#0F172A] dark:text-slate-100 transition-colors"
            >
              <FileText className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" /> PDF
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setAssetCode(`AST-${(fixedAssets.length + 1).toString().padStart(3, '0')}`);
                  setShowModal(true);
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors"
              >
                <Plus className="w-3.5 h-3.5" /> Register Asset
              </button>
            )}
          </div>
        }
      />

      {/* KPI Strip */}
      {!isCashierOnly && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          title="Gross Asset Cost"
          value={formatMoney(metrics.grossCostMinor, sym)}
          icon={<HardDrive className="w-4 h-4" />}
          iconTone="blue"
        />
        <KpiCard
          title="Accumulated Depreciation"
          value={formatMoney(metrics.accumDepMinor, sym)}
          icon={<Calculator className="w-4 h-4" />}
          iconTone="danger"
        />
        <KpiCard
          title="Net Book Value (NBV)"
          value={formatMoney(metrics.netBookMinor, sym)}
          icon={<FileText className="w-4 h-4" />}
          iconTone="success"
        />
        <KpiCard
          title="Active Depreciating Assets"
          value={`${metrics.activeCount} / ${fixedAssets.length}`}
          icon={<HardDrive className="w-4 h-4" />}
          iconTone="teal"
        />
      </div>
      )}

      {/* Monthly Depreciation Runner */}
      {canManage && (
        <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
            <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-7 h-7 rounded-lg flex items-center justify-center shrink-0">
              <Calculator className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
            </span>
            <span>
              Run monthly straight-line or declining-balance depreciation and post Dr Depreciation Expense / Cr Accumulated Depreciation.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
              className="h-9 px-3 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
            />
            <button
              type="button"
              disabled={runningDep || metrics.activeCount === 0}
              onClick={() => void handleRunDepreciation()}
              className="h-9 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
            >
              {runningDep ? 'Posting...' : 'Run Monthly Depreciation'}
            </button>
          </div>
        </div>
      )}

      {/* Asset Table */}
      <div className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Code · Asset</th>
                <th className="text-left px-4 py-2.5 font-semibold">Branch · Method</th>
                <th className="text-right px-4 py-2.5 font-semibold">Cost</th>
                <th className="text-right px-4 py-2.5 font-semibold">Monthly Charge</th>
                <th className="text-right px-4 py-2.5 font-semibold">Accum. Dep</th>
                <th className="text-right px-4 py-2.5 font-semibold">Net Book Value</th>
                <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                <th className="text-right px-4 py-2.5 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {fixedAssets.map((a) => {
                const nbv = Math.max(0, a.costMinor - a.accumulatedDepreciationMinor);
                const monthly = calculateMonthlyDepreciationMinor(a);
                return (
                  <tr key={a.assetId} className="hover:bg-[#F8FAFC]/70 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-[#0F172A] dark:text-white">
                        {a.assetCode} · {a.name}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        {a.category}
                        {a.assignedTo ? ` · Assigned: ${a.assignedTo}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                      {branchMap.get(a.branchId) || a.branchId} · {a.depreciationMethod.replace('_', ' ')} ({a.usefulLifeMonths}m)
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-[#0F172A] dark:text-white">{formatMoney(a.costMinor, sym)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-[#2563EB] dark:text-blue-400">
                      {formatMoney(monthly, sym)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-rose-700 dark:text-rose-400">
                      {formatMoney(a.accumulatedDepreciationMinor, sym)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                      {formatMoney(nbv, sym)}
                    </td>
                    <td className="px-4 py-2.5 capitalize font-semibold">
                      <span
                        className={
                          a.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : a.status === 'disposed'
                              ? 'text-slate-500 dark:text-slate-400'
                              : 'text-[#2563EB] dark:text-blue-400'
                        }
                      >
                        {a.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {canManage && a.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => void disposeFixedAsset(a.assetId)}
                          className="px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-300 text-[11px] font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                        >
                          Dispose
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {fixedAssets.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-600 dark:text-slate-400">
                    No fixed assets registered yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Fixed Asset Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/72 p-4"
          onClick={() => !saving && setShowModal(false)}
        >
          <form
            onSubmit={(e) => void handleCreateAsset(e)}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111C2E] border border-[#E2E8F0] dark:border-slate-800 rounded-xl shadow-xs rounded-2xl max-w-lg w-full p-5 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center rounded-lg bg-[#EFF6FF] dark:bg-blue-950/50 w-8 h-8 rounded-xl flex items-center justify-center shrink-0">
                  <HardDrive className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                </span>
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">Register Fixed Asset</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Asset Code *</label>
                <input
                  type="text"
                  required
                  value={assetCode}
                  onChange={(e) => setAssetCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Branch *</label>
                <select
                  value={assetBranchId}
                  onChange={(e) => setAssetBranchId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  {authorizedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Asset Name *</label>
              <input
                type="text"
                required
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="e.g., Sunmi D3 Pro Dual-Screen POS"
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Category *</label>
                <input
                  type="text"
                  required
                  value={assetCategory}
                  onChange={(e) => setAssetCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Purchase Date *</label>
                <input
                  type="date"
                  required
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Cost ({sym}) *</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={costStr}
                  onChange={(e) => setCostStr(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Salvage ({sym})</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={salvageStr}
                  onChange={(e) => setSalvageStr(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Useful Life (m)</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={lifeMonths}
                  onChange={(e) => setLifeMonths(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Depreciation Method</label>
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as DepreciationMethod)}
                  className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="straight_line">Straight Line</option>
                  <option value="declining_balance">Declining Balance</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Serial Number</label>
                <input
                  type="text"
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  placeholder="Optional S/N"
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Assigned Staff / Cust.</label>
                <input
                  type="text"
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  placeholder="Staff or desk"
                  className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-white dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 shadow-sm transition-colors disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Asset'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
