import React from 'react';
import { Loader2 } from 'lucide-react';
import { FEATURE_CATALOG } from '../../lib/entitlements';
import { formatMoney, toMinorUnits } from '../../lib/money';
import type { SubscriptionPlan } from '../../types/pos';

function formatLimitInput(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

function parseNullableLimit(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number.parseInt(trimmed, 10);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export interface PlatformPlansTabProps {
  plans: SubscriptionPlan[];
  editingPlanId: string;
  planDraft: SubscriptionPlan | null;
  monthlyPriceInput: string;
  annualPriceInput: string;
  savingPlan: boolean;
  onSelectPlan: (plan: SubscriptionPlan) => void;
  onPlanDraftChange: (draft: SubscriptionPlan) => void;
  onMonthlyPriceInputChange: (val: string) => void;
  onAnnualPriceInputChange: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const PlatformPlansTab = React.memo(function PlatformPlansTab({
  plans,
  editingPlanId,
  planDraft,
  monthlyPriceInput,
  annualPriceInput,
  savingPlan,
  onSelectPlan,
  onPlanDraftChange,
  onMonthlyPriceInputChange,
  onAnnualPriceInputChange,
  onSubmit,
}: PlatformPlansTabProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-4 space-y-2.5">
        {plans.map((p) => {
          const selected = p.planId === editingPlanId;
          return (
            <button
              key={p.planId}
              type="button"
              onClick={() => onSelectPlan(p)}
              className={`w-full text-left p-4 rounded-2xl border transition-all ${
                selected
                  ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-md'
                  : 'api-glass-card corp-card-hover text-[#172033] dark:text-slate-100'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm">{p.name}</span>
                <span className="text-xs font-mono opacity-85">
                  {p.isCustomPricing && p.monthlyPriceMinor <= 0
                    ? 'Custom'
                    : `${formatMoney(p.monthlyPriceMinor, 'GH₵')}/mo`}
                </span>
              </div>
              <p
                className={`text-xs mt-0.5 ${
                  selected ? 'text-blue-100' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {p.tagline}
              </p>
            </button>
          );
        })}
      </div>

      {planDraft && (
        <form onSubmit={onSubmit} className="lg:col-span-8 api-glass-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-base font-bold text-[#172033] dark:text-white">
                Configure {planDraft.name} Plan
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Changes propagate immediately to the Entitlement Engine and Billing checkout.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingPlan}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {savingPlan && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Plan Configuration
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Monthly Price (GH₵)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={monthlyPriceInput}
                onChange={(e) => {
                  const val = e.target.value;
                  onMonthlyPriceInputChange(val);
                  onPlanDraftChange({
                    ...planDraft,
                    monthlyPriceMinor: toMinorUnits(val),
                  });
                }}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Annual Price (GH₵)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={annualPriceInput}
                onChange={(e) => {
                  const val = e.target.value;
                  onAnnualPriceInputChange(val);
                  onPlanDraftChange({
                    ...planDraft,
                    annualPriceMinor: toMinorUnits(val),
                  });
                }}
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Trial Days
              </label>
              <input
                type="number"
                min="0"
                value={planDraft.trialDays}
                onChange={(e) =>
                  onPlanDraftChange({
                    ...planDraft,
                    trialDays: Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0),
                  })
                }
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Grace Period Days
              </label>
              <input
                type="number"
                min="0"
                value={planDraft.gracePeriodDays}
                onChange={(e) =>
                  onPlanDraftChange({
                    ...planDraft,
                    gracePeriodDays: Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0),
                  })
                }
                className="w-full px-3.5 py-2 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 font-mono focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(planDraft.isCustomPricing)}
                  onChange={(e) =>
                    onPlanDraftChange({
                      ...planDraft,
                      isCustomPricing: e.target.checked,
                    })
                  }
                  className="rounded border-[#E2E8F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                />
                Custom Quote Pricing (Talk to Sales instead of self-serve Paystack checkout when price is 0)
              </label>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
              Usage Limits (Leave Blank for Unlimited)
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  Max Branches
                </label>
                <input
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  value={formatLimitInput(planDraft.limits.maxBranches)}
                  onChange={(e) =>
                    onPlanDraftChange({
                      ...planDraft,
                      limits: {
                        ...planDraft.limits,
                        maxBranches: parseNullableLimit(e.target.value),
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 font-mono focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  Max Terminals
                </label>
                <input
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  value={formatLimitInput(planDraft.limits.maxTerminals)}
                  onChange={(e) =>
                    onPlanDraftChange({
                      ...planDraft,
                      limits: {
                        ...planDraft.limits,
                        maxTerminals: parseNullableLimit(e.target.value),
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 font-mono focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  Max Staff
                </label>
                <input
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  value={formatLimitInput(planDraft.limits.maxStaff)}
                  onChange={(e) =>
                    onPlanDraftChange({
                      ...planDraft,
                      limits: {
                        ...planDraft.limits,
                        maxStaff: parseNullableLimit(e.target.value),
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 font-mono focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  Max Products
                </label>
                <input
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  value={formatLimitInput(planDraft.limits.maxProducts)}
                  onChange={(e) =>
                    onPlanDraftChange({
                      ...planDraft,
                      limits: {
                        ...planDraft.limits,
                        maxProducts: parseNullableLimit(e.target.value),
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 font-mono focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  Fair-Use Cap
                </label>
                <input
                  type="number"
                  min="1"
                  placeholder="Optional"
                  value={formatLimitInput(planDraft.limits.fairUseProductCap)}
                  onChange={(e) =>
                    onPlanDraftChange({
                      ...planDraft,
                      limits: {
                        ...planDraft.limits,
                        fairUseProductCap: parseNullableLimit(e.target.value) ?? undefined,
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] dark:border-slate-700 rounded-xl bg-[#F5F7FB] dark:bg-[#0B1320] text-[#172033] dark:text-slate-100 placeholder:text-slate-400 font-mono focus:outline-none focus:border-[#2563EB] focus:bg-white dark:focus:bg-[#0F172A]"
                />
              </div>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
              Entitled Features
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {FEATURE_CATALOG.map((feat) => {
                const checked = Boolean(planDraft.features?.[feat.key]);
                return (
                  <label
                    key={feat.key}
                    className="flex items-start gap-2.5 p-2.5 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F5F7FB] dark:bg-[#0B1320]/60 hover:bg-[#F5F7FB]/70 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        onPlanDraftChange({
                          ...planDraft,
                          features: {
                            ...planDraft.features,
                            [feat.key]: e.target.checked,
                          },
                        })
                      }
                      className="mt-0.5 rounded border-[#E2E8F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                        {feat.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {feat.description}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </form>
      )}
    </div>
  );
});
