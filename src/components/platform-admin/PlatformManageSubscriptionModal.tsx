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
        className="fixed inset-0 z-50 bg-[#0B1320]/70 flex items-center justify-center p-4"
        onClick={() => {
          if (!saving) onClose();
        }}
      >
        <form
          onSubmit={onSubmit}
          onClick={(e) => e.stopPropagation()}
          className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl max-h-[92vh] overflow-y-auto overflow-x-hidden"
        >
          <div className="bg-gradient-to-br from-[#0F1F38] to-[#1E3352] px-6 py-4 text-white flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold truncate">
                Manage Subscription — {tenant.businessName}
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                Assign plan, change lifecycle status, or set custom quotas.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-50"
              aria-label="Close manage subscription modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-6 space-y-4">
            <div className="grid grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
                  Plan
                </label>
                <select
                  value={form.planId}
                  onChange={(e) => onFormChange({ ...form, planId: e.target.value })}
                  className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                >
                  {plans.map((p) => (
                    <option key={p.planId} value={p.planId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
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
                  className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                >
                  <option value="trial">Trial</option>
                  <option value="active">Active</option>
                  <option value="grace_period">Grace Period</option>
                  <option value="expired">Expired</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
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
                  className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                >
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
                  Period Length (Days)
                </label>
                <input
                  type="number"
                  autoFocus
                  min="1"
                  value={form.periodDays}
                  onChange={(e) => onFormChange({ ...form, periodDays: e.target.value })}
                  className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg tabular-nums focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400 mb-2">
                Custom Limit Overrides (Optional)
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[#475569] dark:text-slate-400 mb-1">
                    Branches
                  </label>
                  <input
                    type="number"
                    placeholder="Default"
                    value={form.maxBranches}
                    onChange={(e) => onFormChange({ ...form, maxBranches: e.target.value })}
                    className="w-full px-3 py-1.5 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 rounded-lg tabular-nums focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#475569] dark:text-slate-400 mb-1">
                    Terminals
                  </label>
                  <input
                    type="number"
                    placeholder="Default"
                    value={form.maxTerminals}
                    onChange={(e) => onFormChange({ ...form, maxTerminals: e.target.value })}
                    className="w-full px-3 py-1.5 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 rounded-lg tabular-nums focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#475569] dark:text-slate-400 mb-1">
                    Staff
                  </label>
                  <input
                    type="number"
                    placeholder="Default"
                    value={form.maxStaff}
                    onChange={(e) => onFormChange({ ...form, maxStaff: e.target.value })}
                    className="w-full px-3 py-1.5 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 rounded-lg tabular-nums focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#475569] dark:text-slate-400 mb-1">
                    Products
                  </label>
                  <input
                    type="number"
                    placeholder="Default"
                    value={form.maxProducts}
                    onChange={(e) => onFormChange({ ...form, maxProducts: e.target.value })}
                    className="w-full px-3 py-1.5 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 rounded-lg tabular-nums focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-60 transition-colors"
              >
                {saving ? 'Saving...' : 'Apply Subscription'}
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }
);
