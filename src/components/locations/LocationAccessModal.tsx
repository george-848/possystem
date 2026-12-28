import React, { memo, useEffect } from 'react';
import { X } from 'lucide-react';
import { StatusBadge } from '../ui/EnterprisePrimitives';
import type {
  InventoryLocation,
  LocationPermissionAction,
  UserProfile,
} from '../../types/pos';

export interface LocationAccessModalProps {
  accessLocation: InventoryLocation | null;
  users: UserProfile[];
  usersById: Map<string, UserProfile>;
  accessManagerUserId: string;
  setAccessManagerUserId: (uid: string) => void;
  accessManagerName: string;
  setAccessManagerName: (name: string) => void;
  accessAssignedUsers: string[];
  accessPermMatrix: Record<string, LocationPermissionAction[]>;
  allLocationActions: ReadonlyArray<{ action: LocationPermissionAction; label: string }>;
  submitting: boolean;
  onToggleUserAssignment: (uid: string) => void;
  onToggleUserAction: (uid: string, action: LocationPermissionAction) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const LocationAccessModal = memo(function LocationAccessModal({
  accessLocation,
  users,
  usersById,
  accessManagerUserId,
  setAccessManagerUserId,
  accessManagerName,
  setAccessManagerName,
  accessAssignedUsers,
  accessPermMatrix,
  allLocationActions,
  submitting,
  onToggleUserAssignment,
  onToggleUserAction,
  onClose,
  onSubmit,
}: LocationAccessModalProps) {
  useEffect(() => {
    if (!accessLocation) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [accessLocation, submitting, onClose]);

  if (!accessLocation) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={onSubmit}
        className="w-full max-w-2xl bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-4 my-6"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
              Staff &amp; Location Permissions · {accessLocation.name}
            </h3>
            <p className="text-xs text-slate-500">
              Assign responsible manager, authorized staff, and granular location actions.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Location Manager</label>
            <select
              value={accessManagerUserId}
              onChange={(e) => {
                const uid = e.target.value;
                setAccessManagerUserId(uid);
                const u = usersById.get(uid);
                setAccessManagerName(u?.fullName || '');
              }}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
            >
              <option value="">-- Unassigned --</option>
              {users.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.fullName} ({u.email})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Manager Display Name</label>
            <input
              type="text"
              autoFocus
              value={accessManagerName}
              onChange={(e) => setAccessManagerName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-[#0B1320]"
            />
          </div>
        </div>

        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
          <p className="text-xs font-semibold text-[#0F172A] dark:text-white">
            Assigned Staff &amp; Granular Actions
          </p>
          {users.length === 0 ? (
            <p className="text-xs text-slate-500">No staff users found in this organization.</p>
          ) : (
            users.map((u) => {
              const isAssigned = accessAssignedUsers.includes(u.uid);
              const userActions = accessPermMatrix[u.uid] || [];
              return (
                <div
                  key={u.uid}
                  className="p-2.5 rounded-lg border border-[#E2E8F0] dark:border-slate-800 space-y-2 text-xs"
                >
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="flex items-center gap-2 font-semibold">
                      <input
                        type="checkbox"
                        checked={isAssigned}
                        onChange={() => onToggleUserAssignment(u.uid)}
                      />
                      {u.fullName}
                      <span className="font-normal text-slate-500">({u.email})</span>
                    </span>
                    {isAssigned && <StatusBadge tone="success">Assigned</StatusBadge>}
                  </label>
                  {isAssigned && (
                    <div className="flex flex-wrap gap-2 pl-5">
                      {allLocationActions.map((item) => {
                        const checked = userActions.includes(item.action);
                        return (
                          <label
                            key={item.action}
                            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                              checked
                                ? 'bg-blue-50 border-blue-300 text-blue-700 dark:bg-blue-950/60 dark:border-blue-700 dark:text-blue-300'
                                : 'border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleUserAction(u.uid, item.action)}
                            />
                            {item.label}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] hover:bg-[#F8FAFC] dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 px-3.5 py-2 text-xs"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
          >
            {submitting ? 'Saving...' : 'Save Permissions'}
          </button>
        </div>
      </form>
    </div>
  );
});
