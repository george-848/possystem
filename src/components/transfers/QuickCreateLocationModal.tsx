import React, { memo, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Warehouse, X } from 'lucide-react';
import { PRESET_LOCATION_TYPES } from '../../lib/multiLocationInventory';
import type { Branch, InventoryLocation, PresetLocationType } from '../../types/pos';

export interface QuickCreateLocationModalProps {
  open: boolean;
  quickLocBranchId: string;
  setQuickLocBranchId: (id: string) => void;
  quickLocName: string;
  setQuickLocName: (name: string) => void;
  quickLocType: PresetLocationType;
  setQuickLocType: (type: PresetLocationType) => void;
  quickLocSellable: boolean;
  setQuickLocSellable: (sellable: boolean) => void;
  quickLocSubmitting: boolean;
  authorizedActiveBranches: Branch[];
  activeInventoryLocations: InventoryLocation[];
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const QuickCreateLocationModal = memo(function QuickCreateLocationModal({
  open,
  quickLocBranchId,
  setQuickLocBranchId,
  quickLocName,
  setQuickLocName,
  quickLocType,
  setQuickLocType,
  quickLocSellable,
  setQuickLocSellable,
  quickLocSubmitting,
  authorizedActiveBranches,
  activeInventoryLocations,
  onClose,
  onSubmit,
}: QuickCreateLocationModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !quickLocSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, quickLocSubmitting, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#14243A]/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !quickLocSubmitting) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl my-auto">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3.5 mb-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
              <Warehouse className="w-4 h-4 text-[#0D9488] dark:text-teal-400" />
            </span>
            <div>
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                Add Internal Location
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Create a second stock location inside your branch to transfer products internally.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Branch *
            </label>
            <select
              value={quickLocBranchId}
              onChange={(e) => setQuickLocBranchId(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#0D9488]"
            >
              {authorizedActiveBranches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.branchName}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Current locations in this branch:{' '}
              {activeInventoryLocations
                .filter((l) => l.branchId === quickLocBranchId)
                .map((l) => l.name)
                .join(', ') || 'None yet'}
            </p>
          </div>

          <div>
            <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Quick Presets
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { name: 'Sales Floor', type: 'sales_floor' as PresetLocationType, sellable: true },
                  { name: 'Stockroom', type: 'stockroom' as PresetLocationType, sellable: false },
                  { name: 'Cold Room', type: 'cold_room' as PresetLocationType, sellable: false },
                  { name: 'Bar', type: 'other' as PresetLocationType, sellable: true },
                  { name: 'Kitchen', type: 'other' as PresetLocationType, sellable: false },
                ]
              ).map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => {
                    setQuickLocName(preset.name);
                    setQuickLocType(preset.type);
                    setQuickLocSellable(preset.sellable);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-[#0B1320] hover:border-[#0D9488] text-[11px] font-medium text-[#0F172A] dark:text-slate-200 transition-colors"
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Location Name *
              </label>
              <input
                type="text"
                autoFocus
                required
                minLength={2}
                maxLength={120}
                value={quickLocName}
                onChange={(e) => setQuickLocName(e.target.value)}
                placeholder="e.g. Sales Floor or Bar"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#0D9488]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Location Type
              </label>
              <select
                value={quickLocType}
                onChange={(e) => {
                  const next = e.target.value as PresetLocationType;
                  setQuickLocType(next);
                  const meta = PRESET_LOCATION_TYPES.find((t) => t.value === next);
                  if (meta) setQuickLocSellable(meta.defaultSellable);
                }}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#0D9488]"
              >
                {PRESET_LOCATION_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={quickLocSellable}
              onChange={(e) => setQuickLocSellable(e.target.checked)}
              className="rounded border-slate-300 text-[#0D9488] focus:ring-[#0D9488]"
            />
            Allow POS selling directly from this location
          </label>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Note: Storage zones typed under Branches are only text labels. Internal locations created here track separate stock balances for transfers.
          </p>

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
            <Link
              to="/locations"
              className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
            >
              Open All Locations
            </Link>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={quickLocSubmitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                {quickLocSubmitting ? 'Saving...' : 'Create Location'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
});
