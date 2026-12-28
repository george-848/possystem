import React from 'react';
import { FEATURE_CATALOG } from '../../lib/entitlements';
import { formatDateTime } from '../../lib/money';
import type { PlatformOverviewPayload } from '../../services/platformAdminService';
import type { FeatureKey, Tenant } from '../../types/pos';

export interface PlatformOverrideFormState {
  tenantId: string;
  featureKey: FeatureKey;
  enabled: boolean;
  durationDays: string;
  reason: string;
  maxBranches: string;
  maxTerminals: string;
  maxStaff: string;
  maxProducts: string;
}

export interface PlatformOverridesTabProps {
  tenants: Tenant[];
  overrides: PlatformOverviewPayload['overrides'];
  tenantNameMap: Map<string, string>;
  overrideForm: PlatformOverrideFormState;
  grantingOverride: boolean;
  onOverrideFormChange: (next: PlatformOverrideFormState) => void;
  onGrantOverride: (e: React.FormEvent) => void;
  onRevokeOverride: (overrideId: string) => void;
}

export const PlatformOverridesTab = React.memo(function PlatformOverridesTab({
  tenants,
  overrides,
  tenantNameMap,
  overrideForm,
  grantingOverride,
  onOverrideFormChange,
  onGrantOverride,
  onRevokeOverride,
}: PlatformOverridesTabProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <form
        onSubmit={onGrantOverride}
        className="lg:col-span-5 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 space-y-3.5"
      >
        <div>
          <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
            Grant Temporary Feature / Quota Override
          </h2>
          <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
            Unlock specific features or raise quotas temporarily for trials, migrations, or
            onboarding exceptions.
          </p>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
            Target Tenant
          </label>
          <select
            value={overrideForm.tenantId}
            onChange={(e) => onOverrideFormChange({ ...overrideForm, tenantId: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
            required
          >
            <option value="">Select tenant...</option>
            {tenants.map((t) => (
              <option key={t.tenantId} value={t.tenantId}>
                {t.businessName} ({t.currentPlanId})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
              Feature
            </label>
            <select
              value={overrideForm.featureKey}
              onChange={(e) =>
                onOverrideFormChange({
                  ...overrideForm,
                  featureKey: e.target.value as FeatureKey,
                })
              }
              className="w-full px-3.5 py-2 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
            >
              {FEATURE_CATALOG.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
              Duration (Days)
            </label>
            <input
              type="number"
              min="1"
              max="365"
              value={overrideForm.durationDays}
              onChange={(e) =>
                onOverrideFormChange({ ...overrideForm, durationDays: e.target.value })
              }
              className="w-full px-3.5 py-2 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 tabular-nums focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-slate-400 mb-1">
              Override Max Branches
            </label>
            <input
              type="number"
              placeholder="Optional"
              value={overrideForm.maxBranches}
              onChange={(e) =>
                onOverrideFormChange({ ...overrideForm, maxBranches: e.target.value })
              }
              className="w-full px-3 py-1.5 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 tabular-nums focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-slate-400 mb-1">
              Override Max Staff
            </label>
            <input
              type="number"
              placeholder="Optional"
              value={overrideForm.maxStaff}
              onChange={(e) => onOverrideFormChange({ ...overrideForm, maxStaff: e.target.value })}
              className="w-full px-3 py-1.5 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 tabular-nums focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1">
            Audit Reason
          </label>
          <input
            type="text"
            required
            placeholder="e.g. 14-day pilot for warehouse module"
            value={overrideForm.reason}
            onChange={(e) => onOverrideFormChange({ ...overrideForm, reason: e.target.value })}
            className="w-full px-3.5 py-2 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
          />
        </div>

        <button
          type="submit"
          disabled={grantingOverride}
          className="w-full py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-60"
        >
          {grantingOverride ? 'Granting...' : 'Grant Temporary Override'}
        </button>
      </form>

      <div className="lg:col-span-7 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-slate-800">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
            Active &amp; Historical Overrides
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800 text-xs font-semibold text-[#334155] dark:text-slate-200">
                <th className="px-4 py-2.5">Tenant &amp; Feature</th>
                <th className="px-4 py-2.5">Reason</th>
                <th className="px-4 py-2.5">Expires</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
              {overrides.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-4 py-8 text-center text-[#64748B] dark:text-slate-400"
                  >
                    No feature overrides configured.
                  </td>
                </tr>
              ) : (
                overrides.map((ov) => (
                  <tr
                    key={ov.overrideId}
                    className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-[#0F172A] dark:text-slate-100">
                        {tenantNameMap.get(ov.tenantId) || ov.tenantId}
                      </div>
                      <div className="text-xs font-mono text-[#64748B] dark:text-slate-400">
                        {ov.featureKey || 'Quota override'} · {ov.status}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-[#334155] dark:text-slate-300">
                      {ov.reason}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-[#64748B] dark:text-slate-400 tabular-nums">
                      {ov.expiresAt && new Date(ov.expiresAt).getUTCFullYear() >= 2090
                        ? 'Permanent'
                        : formatDateTime(ov.expiresAt)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {ov.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => onRevokeOverride(ov.overrideId)}
                          className="px-3 py-1 rounded-lg border border-rose-300 dark:border-rose-800/60 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          Revoke
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">Revoked</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
});
