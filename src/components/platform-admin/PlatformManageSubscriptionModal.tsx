import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type {
  BillingCycle,
  SubscriptionPlan,
  SubscriptionStatus,
  Tenant,
} from '../../types/pos';

export interface PlatformAssignSubscriptionFormState {
  planId: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  periodDays: string;
  maxBranches: string;
  maxTerminals: string;
  maxStaff: string;
  maxProducts: string;
}

export interface PlatformManageSubscriptionModalProps {
  tenant: Tenant | null;
  plans: SubscriptionPlan[];
  form: PlatformAssignSubscriptionFormState;
  saving: boolean;
  onFormChange: (next: PlatformAssignSubscriptionFormState) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const PlatformManageSubscriptionModal = React.memo(
  function PlatformManageSubscriptionModal({
    tenant,
    plans,
    form,
    saving,
    onFormChange,
    onClose,
    onSubmit,
  }: PlatformManageSubscriptionModalProps) {
    useEffect(() => {
      if (!tenant) return;
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !saving) {
          onClose();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [tenant, saving, onClose]);

    if (!tenant) return null;

    return (
      <div
        className="fixed inset-0 z-50 bg-[#0B1320]/72 backdrop-blur-xs flex items-center justify-center p-4"
        onClick={() => {
          if (!saving) onClose();
        }}
      >
        <form
          onSubmit={onSubmit}
          onClick={(e) => e.stopPropagation()}
          className="api-glass-card rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto"
        >
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-base font-bold text-[#172033] dark:text-white">
                Manage Subscription — {tenant.businessName}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Assign plan, change lifecycle status, or set custom Enterprise quotas.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-500 hover:text-[#172033] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              aria-label="Close manage subscription modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Plan
              </label>
              <select
                value={form.planId}
                onChange={(e) => onFormChange({ ...form, planId: e.target.value })}
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              >
                {plans.map((p) => (
                  <option key={p.planId} value={p.planId}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Status
              </label>
              <select
                value={form.status}
                onChange={(e) =>
                  onFormChange({
                    ...form,
                    status: e.target.value as SubscriptionStatus,
                  })
                }
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              >
                <option value="trial">Trial</option>
                <option value="active">Active</option>
                <option value="grace_period">Grace Period</option>
                <option value="expired">Expired</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Billing Cycle
              </label>
              <select
                value={form.billingCycle}
                onChange={(e) =>
                  onFormChange({
                    ...form,
                    billingCycle: e.target.value as BillingCycle,
                  })
                }
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#2563EB]"
              >
                <option value="monthly">Monthly</option>
                <option value="annual">Annual</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Period Length (Days)
              </label>
              <input
                type="number"
                autoFocus
                min="1"
                value={form.periodDays}
                onChange={(e) => onFormChange({ ...form, periodDays: e.target.value })}
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 rounded-xl font-mono focus:outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
              Custom Tenant Limit Overrides (Optional, e.g. Enterprise)
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Branches
                </label>
                <input
                  type="number"
                  placeholder="Plan default"
                  value={form.maxBranches}
                  onChange={(e) => onFormChange({ ...form, maxBranches: e.target.value })}
                  className="w-full px-3 py-1.5 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Terminals
                </label>
                <input
                  type="number"
                  placeholder="Plan default"
                  value={form.maxTerminals}
                  onChange={(e) => onFormChange({ ...form, maxTerminals: e.target.value })}
                  className="w-full px-3 py-1.5 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Staff
                </label>
                <input
                  type="number"
                  placeholder="Plan default"
                  value={form.maxStaff}
                  onChange={(e) => onFormChange({ ...form, maxStaff: e.target.value })}
                  className="w-full px-3 py-1.5 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Products
                </label>
                <input
                  type="number"
                  placeholder="Plan default"
                  value={form.maxProducts}
                  onChange={(e) => onFormChange({ ...form, maxProducts: e.target.value })}
                  className="w-full px-3 py-1.5 text-sm bg-white dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-700 text-[#172033] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="api-pill-btn px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-60 transition-colors"
            >
              {saving ? 'Saving...' : 'Apply Subscription'}
            </button>
          </div>
        </form>
      </div>
    );
  }
);
