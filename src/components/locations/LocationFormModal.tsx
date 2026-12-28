import React, { memo, useEffect } from 'react';
import { X } from 'lucide-react';
import {
  generateLocationCode,
  PRESET_LOCATION_TYPES,
} from '../../lib/multiLocationInventory';
import type {
  Branch,
  InventoryLocation,
  Organization,
  PresetLocationType,
  UserProfile,
} from '../../types/pos';

export interface LocationFormModalProps {
  open: boolean;
  editingLocation: InventoryLocation | null;
  organization: Organization | null;
  authorizedBranches: Branch[];
  branchesById: Map<string, Branch>;
  inventoryLocations: InventoryLocation[];
  users: UserProfile[];
  usersById: Map<string, UserProfile>;
  customTypes: string[];
  formBranchId: string;
  setFormBranchId: (id: string) => void;
  formType: PresetLocationType;
  setFormType: (type: PresetLocationType) => void;
  formCustomType: string;
  setFormCustomType: (val: string) => void;
  formName: string;
  setFormName: (val: string) => void;
  formCode: string;
  setFormCode: (val: string) => void;
  formManagerUserId: string;
  setFormManagerUserId: (id: string) => void;
  setFormManagerName: (name: string) => void;
  formStatus: 'active' | 'inactive';
  setFormStatus: (status: 'active' | 'inactive') => void;
  formAddress: string;
  setFormAddress: (val: string) => void;
  formDescription: string;
  setFormDescription: (val: string) => void;
  formIsDefault: boolean;
  setFormIsDefault: (val: boolean) => void;
  formIsSellable: boolean;
  setFormIsSellable: (val: boolean) => void;
  formAllowNegative: boolean;
  setFormAllowNegative: (val: boolean) => void;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const LocationFormModal = memo(function LocationFormModal({
  open,
  editingLocation,
  organization,
  authorizedBranches,
  branchesById,
  inventoryLocations,
  users,
  usersById,
  customTypes,
  formBranchId,
  setFormBranchId,
  formType,
  setFormType,
  formCustomType,
  setFormCustomType,
  formName,
  setFormName,
  formCode,
  setFormCode,
  formManagerUserId,
  setFormManagerUserId,
  setFormManagerName,
  formStatus,
  setFormStatus,
  formAddress,
  setFormAddress,
  formDescription,
  setFormDescription,
  formIsDefault,
  setFormIsDefault,
  formIsSellable,
  setFormIsSellable,
  formAllowNegative,
  setFormAllowNegative,
  submitting,
  onClose,
  onSubmit,
}: LocationFormModalProps) {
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
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={onSubmit}
        className="w-full max-w-xl bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4 my-6"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div>
            <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
              {editingLocation ? `Edit Location · ${editingLocation.name}` : 'Create Inventory Location'}
            </h2>
            <p className="text-xs text-slate-500">
              Organisation: {organization?.businessName || 'Current Tenant'} (automatically inherited)
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Branch *</label>
            <select
              required
              disabled={Boolean(editingLocation)}
              value={formBranchId}
              onChange={(e) => {
                const nextBrId = e.target.value;
                setFormBranchId(nextBrId);
                if (!editingLocation) {
                  const br = branchesById.get(nextBrId);
                  setFormCode(
                    generateLocationCode(
                      br?.branchCode || 'BR',
                      formType,
                      inventoryLocations.map((l) => l.code)
                    )
                  );
                }
              }}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] disabled:opacity-60"
            >
              {authorizedBranches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.branchName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Location Type *</label>
            <select
              value={formType}
              onChange={(e) => {
                const nextType = e.target.value as PresetLocationType;
                setFormType(nextType);
                const meta = PRESET_LOCATION_TYPES.find((t) => t.value === nextType);
                if (!editingLocation) {
                  const br = branchesById.get(formBranchId);
                  setFormCode(
                    generateLocationCode(
                      br?.branchCode || 'BR',
                      nextType,
                      inventoryLocations.map((l) => l.code)
                    )
                  );
                  if (meta) setFormIsSellable(meta.defaultSellable);
                }
              }}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
            >
              {PRESET_LOCATION_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          {formType === 'other' && (
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Custom Location Type Name *</label>
              <input
                type="text"
                required
                list="org-custom-location-types"
                value={formCustomType}
                onChange={(e) => setFormCustomType(e.target.value)}
                placeholder="e.g., Bonded Annex, Pharmacy Vault, Wholesale Depot"
                className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
              />
              <datalist id="org-custom-location-types">
                {customTypes.map((ct) => (
                  <option key={ct} value={ct} />
                ))}
              </datalist>
            </div>
          )}

          <div>
            <label className="block font-semibold mb-1">Location Name *</label>
            <input
              type="text"
              autoFocus
              required
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g., Cold Room A, Main Warehouse"
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Location Code *</label>
            <input
              type="text"
              required
              value={formCode}
              onChange={(e) => setFormCode(e.target.value.toUpperCase())}
              placeholder="ACC-WH-01"
              className="w-full px-3 py-2 font-mono rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
            />
          </div>

          <div>
            <label className="block font-semibold mb-1">Location Manager (Optional)</label>
            <select
              value={formManagerUserId}
              onChange={(e) => {
                const uid = e.target.value;
                setFormManagerUserId(uid);
                const u = usersById.get(uid);
                if (u) setFormManagerName(u.fullName);
              }}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
            >
              <option value="">-- Select Staff Manager --</option>
              {users.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.fullName} ({u.email})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Status</label>
            <select
              value={formStatus}
              onChange={(e) => setFormStatus(e.target.value as 'active' | 'inactive')}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Physical Address (Optional)</label>
            <input
              type="text"
              value={formAddress}
              onChange={(e) => setFormAddress(e.target.value)}
              placeholder="Building / aisle / street address"
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Description</label>
            <textarea
              rows={2}
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              placeholder="Purpose of this storage area, temperature control, bin structure..."
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
            />
          </div>

          <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={formIsDefault}
                onChange={(e) => setFormIsDefault(e.target.checked)}
              />
              <span>Default Branch Location</span>
            </label>
            <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={formIsSellable}
                onChange={(e) => setFormIsSellable(e.target.checked)}
              />
              <span>POS Sellable</span>
            </label>
            <label className="flex items-center gap-2 p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={formAllowNegative}
                onChange={(e) => setFormAllowNegative(e.target.checked)}
              />
              <span>Allow Negative Stock</span>
            </label>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-2 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
          >
            {submitting ? 'Saving...' : editingLocation ? 'Update Location' : 'Create Location'}
          </button>
        </div>
      </form>
    </div>
  );
});
