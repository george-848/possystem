import React, { useMemo, useState } from 'react';
import { Plus, Ruler, Sparkles, Trash2, X } from 'lucide-react';
import { useToast } from '../contexts/ToastContext';
import { DEFAULT_STANDARD_UOMS } from '../lib/inventoryEngineMath';
import {
  createCustomUnitOfMeasure,
  deleteInactiveUnitOfMeasure,
  seedDefaultUnitsOfMeasure,
  updateUnitOfMeasure,
} from '../services/inventoryEngine';
import type { UnitOfMeasure, UomCategory } from '../types/pos';
import { ConfirmDialog } from './ConfirmDialog';
import { StatusBadge } from './ui/EnterprisePrimitives';

interface ManageUomsModalProps {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  unitsOfMeasure: UnitOfMeasure[];
  canManage: boolean;
}

const UOM_CATEGORIES: Array<{ value: UomCategory; label: string }> = [
  { value: 'count', label: 'Count' },
  { value: 'packaging', label: 'Packaging' },
  { value: 'weight', label: 'Weight' },
  { value: 'volume', label: 'Volume' },
  { value: 'length', label: 'Length' },
];

export function ManageUomsModal({
  open,
  onClose,
  organizationId,
  unitsOfMeasure,
  canManage,
}: ManageUomsModalProps) {
  const { notify } = useToast();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<UomCategory>('count');
  const [allowDecimal, setAllowDecimal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UnitOfMeasure | null>(null);
  const [deleting, setDeleting] = useState(false);

  const sortedUoms = useMemo(
    () => [...unitsOfMeasure].sort((a, b) => a.code.localeCompare(b.code)),
    [unitsOfMeasure]
  );

  const missingPresetsCount = useMemo(() => {
    const existing = new Set(unitsOfMeasure.map((u) => u.code.toUpperCase()));
    return DEFAULT_STANDARD_UOMS.filter((p) => !existing.has(p.code)).length;
  }, [unitsOfMeasure]);

  if (!open) return null;

  const handleSeed = async () => {
    setSeeding(true);
    try {
      const added = await seedDefaultUnitsOfMeasure(organizationId, unitsOfMeasure);
      notify(
        'success',
        'Standard Units Loaded',
        added > 0 ? `Added ${added} standard unit(s) of measurement.` : 'All 19 standard units are already present.'
      );
    } catch (err) {
      notify('error', 'Load Failed', err instanceof Error ? err.message : 'Unable to load standard UOMs.');
    } finally {
      setSeeding(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setSaving(true);
    try {
      await createCustomUnitOfMeasure({
        organizationId,
        code: code.trim().toUpperCase(),
        name: name.trim(),
        category,
        allowDecimal,
      });
      setCode('');
      setName('');
      setCategory('count');
      setAllowDecimal(false);
      notify('success', 'Unit Created', `Unit ${code.trim().toUpperCase()} added to organization registry.`);
    } catch (err) {
      notify('error', 'Create Failed', err instanceof Error ? err.message : 'Unable to create unit.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (uom: UnitOfMeasure) => {
    try {
      const next = uom.status === 'active' ? 'inactive' : 'active';
      await updateUnitOfMeasure(uom.uomId, organizationId, { status: next });
      notify('info', 'Unit Updated', `${uom.code} marked ${next}.`);
    } catch (err) {
      notify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update unit.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteInactiveUnitOfMeasure({
        uomId: deleteTarget.uomId,
        organizationId,
      });
      notify('success', 'Unit Deleted', `${deleteTarget.code} permanently removed.`);
      setDeleteTarget(null);
    } catch (err) {
      notify(
        'error',
        'Delete Failed',
        err instanceof Error ? err.message : 'Unable to permanently delete unit.'
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1320]/72 p-4 overflow-y-auto">
      <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl max-w-3xl w-full max-h-[90vh] my-auto flex flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center justify-center bg-[#EFF6FF] dark:bg-blue-950/50 border border-[#DBEAFE] dark:border-blue-800/60 text-[#2563EB] dark:text-blue-400 w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
              <Ruler className="w-4 h-4 text-[#0D9488] dark:text-teal-400" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[#0F172A] dark:text-white truncate">
                Units of Measurement (UOM) Registry
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                Configure standard and custom base, purchase, and selling units for your catalog.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1.5"
            aria-label="Close UOM registry modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              <strong className="tabular-nums text-[#0F172A] dark:text-white">{sortedUoms.length}</strong>{' '}
              configured unit(s)
              {missingPresetsCount > 0 && (
                <span>
                  {' '}
                  · <span className="text-amber-700 dark:text-amber-400">{missingPresetsCount} standard preset(s) missing</span>
                </span>
              )}
            </div>
            {canManage && missingPresetsCount > 0 && (
              <button
                type="button"
                disabled={seeding}
                onClick={() => void handleSeed()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] dark:text-slate-200 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-400" />
                {seeding ? 'Loading Presets...' : `Load 19 Standard Units (${missingPresetsCount})`}
              </button>
            )}
          </div>

          {canManage && (
            <form
              onSubmit={(e) => void handleCreate(e)}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 p-3.5 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]"
            >
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Code *
                </label>
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="CASE"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-white"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Unit Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Master Case"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-white"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as UomCategory)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-white"
                >
                  {UOM_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2 flex flex-col justify-between">
                <label className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={allowDecimal}
                    onChange={(e) => setAllowDecimal(e.target.checked)}
                    className="accent-[#2563EB]"
                  />
                  Decimal
                </label>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add
                </button>
              </div>
            </form>
          )}

          <div className="border border-[#E2E8F0] dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#111C2E]">
            <div className="max-h-80 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F8FAFC] dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 border-b border-[#E2E8F0] dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Code</th>
                    <th className="text-left px-3 py-2 font-semibold">Unit Name</th>
                    <th className="text-left px-3 py-2 font-semibold">Category</th>
                    <th className="text-left px-3 py-2 font-semibold">Precision</th>
                    <th className="text-left px-3 py-2 font-semibold">Status</th>
                    {canManage && <th className="text-right px-3 py-2 font-semibold">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                  {sortedUoms.map((u) => (
                    <tr key={u.uomId}>
                      <td className="px-3 py-2 font-mono font-semibold text-[#0F172A] dark:text-white">
                        {u.code}
                      </td>
                      <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{u.name}</td>
                      <td className="px-3 py-2 capitalize text-slate-600 dark:text-slate-400">
                        {u.category}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                        {u.allowDecimal ? 'Decimal (4 dp)' : 'Whole Units'}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge tone={u.status === 'active' ? 'success' : 'neutral'}>
                          {u.status}
                        </StatusBadge>
                      </td>
                      {canManage && (
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleToggleStatus(u)}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-2.5 py-1 text-[11px] cursor-pointer"
                            >
                              {u.status === 'active' ? 'Deactivate' : 'Activate'}
                            </button>
                            {u.status === 'inactive' && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(u)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 p-1 border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                                title="Delete Unit Permanently"
                                aria-label={`Delete unit ${u.code} permanently`}
                              >
                                <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                  {sortedUoms.length === 0 && (
                    <tr>
                      <td colSpan={canManage ? 6 : 5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        No custom units saved yet. Click "Load 19 Standard Units" above to populate standard retail & manufacturing UOMs.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="flex justify-end px-6 py-3.5 border-t border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-4 py-2 text-xs font-semibold text-[#0F172A] dark:text-slate-200"
          >
            Close
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        destructive
        loading={deleting}
        confirmLabel="Delete Permanently"
        title={deleteTarget ? `Permanently Delete UOM "${deleteTarget.code}"?` : 'Delete Unit?'}
        description={
          deleteTarget
            ? `This will permanently remove ${deleteTarget.code} (${deleteTarget.name}) from your UOM registry. Existing products or historical transactions storing this unit code keep their snapshots. This action cannot be undone.`
            : ''
        }
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
