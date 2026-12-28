import React, { memo } from 'react';
import {
  Barcode,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  MapPin,
  Plus,
  Printer,
  XCircle,
} from 'lucide-react';
import { FeatureGate } from '../FeatureGate';
import { StatusBadge } from '../ui/EnterprisePrimitives';
import { roundStockQty } from '../../lib/inventoryEngineMath';
import { formatDateTime, formatMoney } from '../../lib/money';
import type { InventoryLocation, StocktakeItem, StocktakeSession } from '../../types/pos';

export interface StocktakeSummary {
  openCount: number;
  pendingApprovalCount: number;
  approvedCount: number;
  rejectedCount: number;
  netVarianceMinor: number;
  shortageMinor: number;
  surplusMinor: number;
}

export interface InventoryStocktakesTabProps {
  currencySymbol: string;
  stocktakeSummary: StocktakeSummary;
  canPerformStocktake: boolean;
  canApproveStocktake: boolean;
  canExport: boolean;
  trackedCount: number;
  stocktakeBlindMode: boolean;
  onToggleBlindMode: () => void;
  onPrintAllTrackedSheet: () => void;
  onOpenNewStocktake: (mode: 'empty' | 'low' | 'all') => void;
  allBranchStocktakesCount: number;
  stocktakeStatusFilter: 'all' | 'in_progress' | 'pending_approval' | 'approved' | 'rejected';
  onStatusFilterChange: (
    value: 'all' | 'in_progress' | 'pending_approval' | 'approved' | 'rejected'
  ) => void;
  activeBranchLocations: InventoryLocation[];
  stocktakeLocationFilter: string;
  onLocationFilterChange: (value: string) => void;
  branchStocktakes: StocktakeSession[];
  locationById: Map<string, InventoryLocation>;
  editingStocktakeId: string | null;
  decidingStocktakeId: string | null;
  onPrintStocktakeSheet: (items: StocktakeItem[], stk: StocktakeSession) => void;
  onExportStocktakeCsv: (items: StocktakeItem[], stk: StocktakeSession) => void;
  onOpenEditStocktake: (stk: StocktakeSession) => void;
  onRequestDecision: (stk: StocktakeSession, decision: 'approved' | 'rejected') => void;
}

export const InventoryStocktakesTab = memo(function InventoryStocktakesTab({
  currencySymbol: sym,
  stocktakeSummary,
  canPerformStocktake,
  canApproveStocktake,
  canExport,
  trackedCount,
  stocktakeBlindMode,
  onToggleBlindMode,
  onPrintAllTrackedSheet,
  onOpenNewStocktake,
  allBranchStocktakesCount,
  stocktakeStatusFilter,
  onStatusFilterChange,
  activeBranchLocations,
  stocktakeLocationFilter,
  onLocationFilterChange,
  branchStocktakes,
  locationById,
  editingStocktakeId,
  decidingStocktakeId,
  onPrintStocktakeSheet,
  onExportStocktakeCsv,
  onOpenEditStocktake,
  onRequestDecision,
}: InventoryStocktakesTabProps) {
  return (
    <FeatureGate
      feature="advanced_inventory"
      title="Barcode Cycle Counts & Stocktakes"
      description="Run barcode scan-as-you-go cycle counts, audit low-stock shelves, and enforce supervisor variance approval on the Professional plan and above."
    >
      <div className="space-y-3">
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800">
          <div className="p-4">
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              In Progress
            </p>
            <p className="text-lg font-bold text-[#2563EB] dark:text-blue-400 tabular-nums mt-0.5">
              {stocktakeSummary.openCount}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Active draft count sheets
            </p>
          </div>
          <div className="p-4">
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              Pending Approval
            </p>
            <p className="text-lg font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
              {stocktakeSummary.pendingApprovalCount}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Awaiting supervisor sign-off
            </p>
          </div>
          <div className="p-4">
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              Approved Counts
            </p>
            <p className="text-lg font-bold text-[#059669] dark:text-emerald-400 tabular-nums mt-0.5">
              {stocktakeSummary.approvedCount}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Reconciled
              {stocktakeSummary.rejectedCount > 0
                ? ` · ${stocktakeSummary.rejectedCount} rejected`
                : ' to branch stock'}
            </p>
          </div>
          <div className="p-4">
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              Approved Variance Value
            </p>
            <p
              className={`text-lg font-bold tabular-nums mt-0.5 ${
                stocktakeSummary.netVarianceMinor >= 0
                  ? 'text-[#059669] dark:text-emerald-400'
                  : 'text-rose-700 dark:text-rose-400'
              }`}
            >
              {formatMoney(stocktakeSummary.netVarianceMinor, sym)}
            </p>
            <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400 truncate">
              Short: {formatMoney(stocktakeSummary.shortageMinor, sym)} · Surp: +
              {formatMoney(stocktakeSummary.surplusMinor, sym)}
            </p>
          </div>
        </div>

        {(canPerformStocktake || trackedCount > 0) && (
          <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Run branch-specific cycle counts, blind shelf audits, or print counting sheets.
              </p>
              <button
                type="button"
                onClick={onToggleBlindMode}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                  stocktakeBlindMode
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {stocktakeBlindMode ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                {stocktakeBlindMode ? 'Blind Count ON' : 'Blind Count OFF'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {trackedCount > 0 && (
                <button
                  type="button"
                  onClick={onPrintAllTrackedSheet}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-white"
                >
                  <Printer className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                  Print {stocktakeBlindMode ? 'Blind ' : ''}Sheet ({trackedCount})
                </button>
              )}
              {canPerformStocktake && (
                <>
                  <button
                    type="button"
                    onClick={() => onOpenNewStocktake('empty')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400"
                  >
                    <Barcode className="w-3.5 h-3.5" />
                    Scan-As-You-Go Count
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenNewStocktake('low')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-white"
                  >
                    Low-Stock Audit
                  </button>
                  <button
                    type="button"
                    disabled={trackedCount === 0}
                    onClick={() => onOpenNewStocktake('all')}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Full Branch Count ({trackedCount})
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${allBranchStocktakesCount})` },
                  { id: 'in_progress', label: `In Progress (${stocktakeSummary.openCount})` },
                  {
                    id: 'pending_approval',
                    label: `Pending (${stocktakeSummary.pendingApprovalCount})`,
                  },
                  { id: 'approved', label: `Approved (${stocktakeSummary.approvedCount})` },
                  { id: 'rejected', label: `Rejected (${stocktakeSummary.rejectedCount})` },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => onStatusFilterChange(chip.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
 stocktakeStatusFilter === chip.id
 ? 'bg-[#2563EB] text-white'
 : 'bg-[#F8FAFC] dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
 }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            {activeBranchLocations.length > 0 && (
              <div className="flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-400" />
                <select
                  value={stocktakeLocationFilter}
                  onChange={(e) => onLocationFilterChange(e.target.value)}
                  className="px-2.5 py-1 text-[11px] font-semibold border border-[#E2E8F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#0B1320] text-slate-700 dark:text-slate-200"
                >
                  <option value="all">All Locations</option>
                  <option value="consolidated">Branch Consolidated</option>
                  {activeBranchLocations.map((loc) => (
                    <option key={loc.locationId} value={loc.locationId}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-left px-4 py-2.5 font-medium">Stocktake #</th>
                  <th className="text-left px-4 py-2.5 font-medium">Location</th>
                  <th className="text-right px-4 py-2.5 font-medium">SKUs / Match</th>
                  <th className="text-right px-4 py-2.5 font-medium">Expected → Counted</th>
                  <th className="text-right px-4 py-2.5 font-medium">Variance Qty</th>
                  <th className="text-right px-4 py-2.5 font-medium">Variance Value</th>
                  <th className="text-left px-4 py-2.5 font-medium">Status</th>
                  <th className="text-right px-4 py-2.5 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branchStocktakes.map((stk) => {
                  const isFinal = stk.status === 'approved' || stk.status === 'rejected';
                  const isStkActive =
                    editingStocktakeId === stk.stocktakeId ||
                    decidingStocktakeId === stk.stocktakeId;
                  const matchedSkus = stk.items.filter(
                    (it) => roundStockQty(it.countedQty - it.expectedQty) === 0
                  ).length;
                  const varianceSkus = stk.items.length - matchedSkus;
                  const locLabel =
                    stk.locationName ||
                    (stk.locationId ? locationById.get(stk.locationId)?.name : undefined) ||
                    'Branch Consolidated';
                  return (
                    <tr
                      key={stk.stocktakeId}
                      data-active={isStkActive ? 'true' : undefined}
                      aria-selected={isStkActive}
                      className="transition-colors"
                    >
                      <td className="px-4 py-2.5">
                        <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {stk.stocktakeNumber}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatDateTime(stk.createdAt)}
                          {stk.notes ? ` · ${stk.notes}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300 font-medium">
                        {locLabel}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {stk.items.length}
                        </span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                          {matchedSkus} matched
                          {varianceSkus > 0 ? ` · ${varianceSkus} var` : ''}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {stk.totalExpectedQty} → <strong>{stk.totalCountedQty}</strong>
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right tabular-nums font-semibold ${
                          stk.totalVarianceQty > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : stk.totalVarianceQty < 0
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {stk.totalVarianceQty > 0
                          ? `+${stk.totalVarianceQty}`
                          : stk.totalVarianceQty}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right tabular-nums font-semibold ${
                          stk.varianceValueMinor > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : stk.varianceValueMinor < 0
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {formatMoney(stk.varianceValueMinor, sym)}
                      </td>
                      <td className="px-4 py-2.5 capitalize">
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
                        <div className="inline-flex items-center gap-1.5">
                          {stk.items.length > 0 && (
                            <button
                              type="button"
                              onClick={() => onPrintStocktakeSheet(stk.items, stk)}
                              title="Print physical counting sheet"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Printer className="w-3 h-3 text-[#2563EB] dark:text-blue-400" />
                              Print
                            </button>
                          )}
                          {canExport && stk.items.length > 0 && (
                            <button
                              type="button"
                              onClick={() => onExportStocktakeCsv(stk.items, stk)}
                              title="Export variance CSV"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Download className="w-3 h-3 text-slate-500" />
                              CSV
                            </button>
                          )}
                          {!isFinal && canPerformStocktake && (
                            <button
                              type="button"
                              onClick={() => onOpenEditStocktake(stk)}
                              className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                            >
                              Edit Count
                            </button>
                          )}
                          {!isFinal && canApproveStocktake && (
                            <>
                              <button
                                type="button"
                                disabled={decidingStocktakeId === stk.stocktakeId}
                                onClick={() => onRequestDecision(stk, 'approved')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={decidingStocktakeId === stk.stocktakeId}
                                onClick={() => onRequestDecision(stk, 'rejected')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                              >
                                <XCircle className="w-3 h-3" />
                                Reject
                              </button>
                            </>
                          )}
                          {isFinal && (
                            <button
                              type="button"
                              onClick={() => onOpenEditStocktake(stk)}
                              className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              View
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {branchStocktakes.length === 0 && (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                    >
                      {allBranchStocktakesCount === 0
                        ? 'No cycle count or stocktake sessions recorded for this branch yet.'
                        : 'No stocktake sessions match your current search or filter.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {branchStocktakes.map((stk) => {
              const isFinal = stk.status === 'approved' || stk.status === 'rejected';
              const matchedSkus = stk.items.filter(
                (it) => roundStockQty(it.countedQty - it.expectedQty) === 0
              ).length;
              const locLabel =
                stk.locationName ||
                (stk.locationId ? locationById.get(stk.locationId)?.name : undefined) ||
                'Branch Consolidated';
              return (
                <div key={stk.stocktakeId} className="p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono font-bold text-[#2563EB] dark:text-blue-400">
                        {stk.stocktakeNumber}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 font-medium truncate">
                        {locLabel} · {stk.items.length} SKUs ({matchedSkus} matched)
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {formatDateTime(stk.createdAt)}
                        {stk.notes ? ` · ${stk.notes}` : ''}
                      </p>
                    </div>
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
                  </div>
                  <div className="flex items-center justify-between bg-[#F8FAFC] dark:bg-slate-900/60 rounded-lg px-3 py-2 font-mono text-[11px]">
                    <span className="text-slate-600 dark:text-slate-400">
                      {stk.totalExpectedQty} →{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {stk.totalCountedQty}
                      </strong>
                    </span>
                    <span
                      className={`font-bold ${
                        stk.totalVarianceQty > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : stk.totalVarianceQty < 0
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {stk.totalVarianceQty > 0
                        ? `+${stk.totalVarianceQty}`
                        : stk.totalVarianceQty}{' '}
                      ({formatMoney(stk.varianceValueMinor, sym)})
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {stk.items.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onPrintStocktakeSheet(stk.items, stk)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                      >
                        <Printer className="w-3 h-3 text-[#2563EB]" /> Print
                      </button>
                    )}
                    {canExport && stk.items.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onExportStocktakeCsv(stk.items, stk)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                      >
                        <Download className="w-3 h-3" /> CSV
                      </button>
                    )}
                    {!isFinal && canPerformStocktake && (
                      <button
                        type="button"
                        onClick={() => onOpenEditStocktake(stk)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold"
                      >
                        Edit Count
                      </button>
                    )}
                    {isFinal && (
                      <button
                        type="button"
                        onClick={() => onOpenEditStocktake(stk)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                      >
                        View
                      </button>
                    )}
                    {!isFinal && canApproveStocktake && (
                      <>
                        <button
                          type="button"
                          disabled={decidingStocktakeId === stk.stocktakeId}
                          onClick={() => onRequestDecision(stk, 'approved')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Approve
                        </button>
                        <button
                          type="button"
                          disabled={decidingStocktakeId === stk.stocktakeId}
                          onClick={() => onRequestDecision(stk, 'rejected')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 font-semibold disabled:opacity-50"
                        >
                          <XCircle className="w-3 h-3" /> Reject
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            {branchStocktakes.length === 0 && (
              <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {allBranchStocktakesCount === 0
                  ? 'No cycle count or stocktake sessions recorded for this branch yet.'
                  : 'No stocktake sessions match your current search or filter.'}
              </div>
            )}
          </div>
        </div>
      </div>
    </FeatureGate>
  );
});
