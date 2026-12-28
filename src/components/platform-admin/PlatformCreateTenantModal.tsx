import React, { useEffect } from 'react';
import { Building2, X } from 'lucide-react';
import type { BillingCycle, SubscriptionPlan } from '../../types/pos';

export interface PlatformNewTenantFormState {
  businessName: string;
  ownerEmail: string;
  ownerName: string;
  contactPhone: string;
  planId: string;
  billingCycle: BillingCycle;
  status: 'trial' | 'active';
  deploymentMode: 'shared' | 'dedicated';
}

export interface PlatformCreateTenantModalProps {
  open: boolean;
  plans: SubscriptionPlan[];
  form: PlatformNewTenantFormState;
  creating: boolean;
  onFormChange: (next: PlatformNewTenantFormState) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const PlatformCreateTenantModal = React.memo(function PlatformCreateTenantModal({
  open,
  plans,
  form,
  creating,
  onFormChange,
  onClose,
  onSubmit,
}: PlatformCreateTenantModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !creating) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, creating, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1320]/70 flex items-center justify-center p-4"
      onClick={() => {
        if (!creating) onClose();
      }}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl max-h-[92vh] overflow-y-auto overflow-x-hidden"
      >
        <div className="bg-gradient-to-br from-[#0F1F38] to-[#1E3352] px-6 py-4 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4 text-sky-300" />
            </span>
            <div>
              <h2 className="text-base font-bold">Register Business Tenant</h2>
              <p className="text-xs text-slate-300">Provision a new tenant workspace and owner access.</p>
            </div>
          </div>
          <button
            type="button"
            disabled={creating}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-50"
            aria-label="Close register tenant modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
                Business Name
              </label>
              <input
                type="text"
                autoFocus
                required
                value={form.businessName}
                onChange={(e) => onFormChange({ ...form, businessName: e.target.value })}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
                Owner Email
              </label>
              <input
                type="email"
                required
                value={form.ownerEmail}
                onChange={(e) => onFormChange({ ...form, ownerEmail: e.target.value })}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
                Owner Name
              </label>
              <input
                type="text"
                value={form.ownerName}
                onChange={(e) => onFormChange({ ...form, ownerName: e.target.value })}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
                Subscription Plan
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
                Initial Status
              </label>
              <select
                value={form.status}
                onChange={(e) =>
                  onFormChange({
                    ...form,
                    status: e.target.value as 'trial' | 'active',
                  })
                }
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
              >
                <option value="trial">Trial Period</option>
                <option value="active">Active Paid</option>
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
                Deployment Mode
              </label>
              <select
                value={form.deploymentMode}
                onChange={(e) =>
                  onFormChange({
                    ...form,
                    deploymentMode: e.target.value as 'shared' | 'dedicated',
                  })
                }
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 text-[#0F172A] dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
              >
                <option value="shared">Shared Multi-Tenant SaaS</option>
                <option value="dedicated">Dedicated Enterprise GCP</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-slate-800">
            <button
              type="button"
              disabled={creating}
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs disabled:opacity-60 transition-colors"
            >
              {creating ? 'Provisioning...' : 'Create Tenant'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
});
