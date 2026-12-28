import React, { useState } from 'react';
import {
  CalendarDays,
  Check,
  Eye,
  Info,
  Loader2,
  Monitor,
  Sparkles,
  Store,
  Users,
} from 'lucide-react';
import { FEATURE_CATALOG, getPlanAnnualSavings } from '../../lib/entitlements';
import { formatMoney, fromMinorUnits, toMinorUnits } from '../../lib/money';
import type { BillingCycle, SubscriptionPlan } from '../../types/pos';

function formatLimitInput(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}

function parseNullableLimit(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number.parseInt(trimmed, 10);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function formatPriceValueForInput(minor: number): string {
  const value = fromMinorUnits(Math.max(0, Math.round(minor)));
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function formatLimitPreview(val: number | null | undefined): string {
  return val !== null && val !== undefined ? val.toLocaleString() : 'Unlimited';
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
  const [previewCycle, setPreviewCycle] = useState<BillingCycle>('monthly');

  const draftCurrencySymbol = planDraft?.currency === 'USD' ? '$' : 'GH₵';
  const liveMonthlyMinor = Math.max(0, toMinorUnits(monthlyPriceInput));
  const liveAnnualMinor = Math.max(0, toMinorUnits(annualPriceInput));
  const draftSavings = planDraft
    ? getPlanAnnualSavings({
        ...planDraft,
        monthlyPriceMinor: liveMonthlyMinor,
        annualPriceMinor: liveAnnualMinor,
      })
    : null;
  const annualExceedsMonthlyYear =
    draftSavings !== null &&
    liveMonthlyMinor > 0 &&
    liveAnnualMinor > draftSavings.fullYearMinor;

  const isPreviewCustomQuote = Boolean(
    planDraft?.isCustomPricing && liveMonthlyMinor <= 0 && liveAnnualMinor <= 0
  );
  const previewPriceMinor =
    previewCycle === 'annual' ? liveAnnualMinor : liveMonthlyMinor;
  const enabledFeaturesPreview = planDraft
    ? FEATURE_CATALOG.filter((f) => Boolean(planDraft.features?.[f.key]))
    : [];

  const handleApplyAnnualMultiplier = (multiplier: number) => {
    if (!planDraft) return;
    const computedMinor = Math.max(0, Math.round(liveMonthlyMinor * multiplier));
    onAnnualPriceInputChange(formatPriceValueForInput(computedMinor));
    onPlanDraftChange({
      ...planDraft,
      annualPriceMinor: computedMinor,
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Plan Selector + Live Card Preview */}
      <div className="lg:col-span-4 space-y-4">
        <div className="space-y-2.5">
          {plans.map((p) => {
            const selected = p.planId === editingPlanId;
            const isCustomQuote =
              p.isCustomPricing && p.monthlyPriceMinor <= 0 && p.annualPriceMinor <= 0;
            const symbol = p.currency === 'USD' ? '$' : 'GH₵';
            const savings = getPlanAnnualSavings(p);

            return (
              <button
                key={p.planId}
                type="button"
                onClick={() => onSelectPlan(p)}
                className={`w-full text-left p-4 rounded-xl border transition-all ${
                  selected
                    ? 'bg-gradient-to-br from-[#0F1F38] to-[#1E3352] text-white border-[#1E3352] shadow-md'
                    : 'bg-white dark:bg-[#111C2E] border-[#DCE4F0] dark:border-slate-800 text-[#0F172A] dark:text-slate-100 hover:border-[#2563EB]/60 dark:hover:border-blue-500/60 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm truncate">{p.name}</span>
                      {p.status === 'archived' && (
                        <span
                          className={`text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                            selected
                              ? 'bg-white/15 text-slate-200'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          Archived
                        </span>
                      )}
                    </div>
                    <p
                      className={`text-xs mt-0.5 line-clamp-2 ${
                        selected ? 'text-slate-300' : 'text-[#64748B] dark:text-slate-400'
                      }`}
                    >
                      {p.tagline}
                    </p>
                  </div>
                  {selected && (
                    <span className="w-5 h-5 rounded-full bg-[#2563EB] text-white flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="w-3 h-3" />
                    </span>
                  )}
                </div>

                <div
                  className={`mt-3 pt-2.5 border-t flex items-center justify-between gap-2 text-xs tabular-nums ${
                    selected ? 'border-white/15' : 'border-[#E2E8F0] dark:border-slate-800'
                  }`}
                >
                  {isCustomQuote ? (
                    <span
                      className={
                        selected
                          ? 'text-sky-200 font-semibold'
                          : 'text-[#64748B] dark:text-slate-400 font-medium'
                      }
                    >
                      Custom Quote Pricing
                    </span>
                  ) : (
                    <>
                      <div className="flex flex-col">
                        <span
                          className={`text-[10px] uppercase tracking-wider ${
                            selected ? 'text-slate-300' : 'text-[#64748B] dark:text-slate-400'
                          }`}
                        >
                          Monthly
                        </span>
                        <span className="font-bold">
                          {formatMoney(p.monthlyPriceMinor, symbol)}
                          <span
                            className={`font-normal ${
                              selected ? 'text-slate-300' : 'text-[#64748B] dark:text-slate-400'
                            }`}
                          >
                            /mo
                          </span>
                        </span>
                      </div>
                      <div className="flex flex-col text-right">
                        <span
                          className={`text-[10px] uppercase tracking-wider ${
                            selected ? 'text-slate-300' : 'text-[#64748B] dark:text-slate-400'
                          }`}
                        >
                          Annual
                          {savings.savingsPct > 0 && (
                            <span
                              className={`ml-1 font-semibold ${
                                selected
                                  ? 'text-emerald-300'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              -{savings.savingsPct}%
                            </span>
                          )}
                        </span>
                        <span className="font-bold">
                          {formatMoney(p.annualPriceMinor, symbol)}
                          <span
                            className={`font-normal ${
                              selected ? 'text-slate-300' : 'text-[#64748B] dark:text-slate-400'
                            }`}
                          >
                            /yr
                          </span>
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Live Package Card Preview */}
        {planDraft && (
          <div className="rounded-xl border border-[#DCE4F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#334155] dark:text-slate-200">
                <Eye className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                Live Card Preview
              </div>
              <div className="inline-flex rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewCycle('monthly')}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors ${
                    previewCycle === 'monthly'
                      ? 'bg-[#0F1F38] dark:bg-[#2563EB] text-white'
                      : 'text-[#64748B] dark:text-slate-400'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewCycle('annual')}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors ${
                    previewCycle === 'annual'
                      ? 'bg-[#0F1F38] dark:bg-[#2563EB] text-white'
                      : 'text-[#64748B] dark:text-slate-400'
                  }`}
                >
                  Annual
                </button>
              </div>
            </div>

            <div className="bg-white dark:bg-[#111C2E] border border-[#2563EB] dark:border-blue-400/70 rounded-2xl overflow-hidden shadow-sm">
              <div className="h-1.5 w-full bg-gradient-to-r from-[#2563EB] to-[#0D9488]" />
              <div className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-[#0F172A] dark:text-white truncate">
                      {planDraft.name || 'Untitled Plan'}
                    </h4>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5 leading-snug">
                      {planDraft.tagline || 'Add a short tagline for this plan'}
                    </p>
                  </div>
                  {planDraft.status === 'archived' && (
                    <span className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-400 shrink-0">
                      Hidden
                    </span>
                  )}
                </div>

                <div className="pb-3 border-b border-[#E2E8F0] dark:border-slate-800">
                  {isPreviewCustomQuote ? (
                    <p className="text-2xl font-bold text-[#0F172A] dark:text-white">
                      Custom
                      <span className="block text-[11px] font-normal text-[#64748B] dark:text-slate-400 mt-0.5">
                        Tailored enterprise quote
                      </span>
                    </p>
                  ) : (
                    <>
                      <p className="text-2xl font-bold tabular-nums text-[#0F172A] dark:text-white">
                        {formatMoney(previewPriceMinor, draftCurrencySymbol)}
                        <span className="text-xs font-semibold text-[#64748B] dark:text-slate-400 ml-0.5">
                          /{previewCycle === 'annual' ? 'yr' : 'mo'}
                        </span>
                      </p>
                      {previewCycle === 'annual' && draftSavings && (
                        <p className="text-[11px] mt-1 tabular-nums text-[#64748B] dark:text-slate-400">
                          {formatMoney(draftSavings.effectiveMonthlyMinor, draftCurrencySymbol)}/mo effective
                          {draftSavings.savingsMinor > 0 && (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                              {' '}· Save {draftSavings.savingsPct}%
                            </span>
                          )}
                        </p>
                      )}
                    </>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] py-1.5 px-1">
                    <Store className="w-3 h-3 mx-auto text-[#64748B] dark:text-slate-400 mb-0.5" />
                    <p className="text-[11px] font-bold tabular-nums text-[#0F172A] dark:text-white leading-none">
                      {formatLimitPreview(planDraft.limits.maxBranches)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] py-1.5 px-1">
                    <Users className="w-3 h-3 mx-auto text-[#64748B] dark:text-slate-400 mb-0.5" />
                    <p className="text-[11px] font-bold tabular-nums text-[#0F172A] dark:text-white leading-none">
                      {formatLimitPreview(planDraft.limits.maxStaff)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] py-1.5 px-1">
                    <Monitor className="w-3 h-3 mx-auto text-[#64748B] dark:text-slate-400 mb-0.5" />
                    <p className="text-[11px] font-bold tabular-nums text-[#0F172A] dark:text-white leading-none">
                      {formatLimitPreview(planDraft.limits.maxTerminals)}
                    </p>
                  </div>
                </div>

                <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                  {enabledFeaturesPreview.length} module{enabledFeaturesPreview.length === 1 ? '' : 's'} enabled ·{' '}
                  {planDraft.trialDays}-day trial
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right Plan Editor */}
      {planDraft && (
        <form
          onSubmit={onSubmit}
          className="lg:col-span-8 bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                Configure {planDraft.name} Plan
              </h2>
              <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
                Updates propagate immediately to Register New Business, Billing, and the Entitlement Engine.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingPlan}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {savingPlan && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Plan Configuration
            </button>
          </div>

          {/* Plan Identity & Status */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
              Plan Details & Visibility
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
                  Plan Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={planDraft.name}
                  onChange={(e) =>
                    onPlanDraftChange({ ...planDraft, name: e.target.value })
                  }
                  className="w-full px-3.5 py-2 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
                  Status
                </label>
                <select
                  value={planDraft.status || 'active'}
                  onChange={(e) =>
                    onPlanDraftChange({
                      ...planDraft,
                      status: e.target.value as 'active' | 'archived',
                    })
                  }
                  className="w-full px-3.5 py-2 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                >
                  <option value="active">Active (Visible)</option>
                  <option value="archived">Archived (Hidden)</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
                  Tagline
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={planDraft.tagline}
                  onChange={(e) =>
                    onPlanDraftChange({ ...planDraft, tagline: e.target.value })
                  }
                  placeholder="Short one-line summary shown on package cards"
                  className="w-full px-3.5 py-2 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
                  Description
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={planDraft.description}
                  onChange={(e) =>
                    onPlanDraftChange({ ...planDraft, description: e.target.value })
                  }
                  placeholder="Detailed summary shown on custom quote and billing views"
                  className="w-full px-3.5 py-2 text-sm border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
            </div>
          </div>

          {/* Dedicated Monthly & Annual Pricing Panel */}
          <div className="rounded-xl border border-[#DCE4F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-[#2563EB] dark:text-blue-400" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Monthly & Annual Pricing
                </h3>
              </div>
              <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                Currency: {planDraft.currency || 'GHS'} ({draftCurrencySymbol})
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
                  Monthly Amount
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3 text-xs font-semibold text-[#64748B] dark:text-slate-400 pointer-events-none">
                    {draftCurrencySymbol}
                  </span>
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
                    placeholder="0.00"
                    className="w-full pl-11 pr-12 py-2.5 text-sm font-semibold tabular-nums border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-white focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20"
                  />
                  <span className="absolute right-3 text-xs font-medium text-[#64748B] dark:text-slate-400 pointer-events-none">
                    /mo
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-1.5 tabular-nums">
                  12 months at monthly rate: {formatMoney(liveMonthlyMinor * 12, draftCurrencySymbol)}/yr
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
                  Annual Amount
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3 text-xs font-semibold text-[#64748B] dark:text-slate-400 pointer-events-none">
                    {draftCurrencySymbol}
                  </span>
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
                    placeholder="0.00"
                    className="w-full pl-11 pr-12 py-2.5 text-sm font-semibold tabular-nums border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-white dark:bg-[#111C2E] text-[#0F172A] dark:text-white focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20"
                  />
                  <span className="absolute right-3 text-xs font-medium text-[#64748B] dark:text-slate-400 pointer-events-none">
                    /yr
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={liveMonthlyMinor <= 0}
                    onClick={() => handleApplyAnnualMultiplier(10)}
                    className="px-2 py-0.5 rounded-md border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:border-[#2563EB] text-[11px] font-medium text-[#334155] dark:text-slate-300 transition-colors disabled:opacity-40"
                  >
                    10× monthly (2 mo free)
                  </button>
                  <button
                    type="button"
                    disabled={liveMonthlyMinor <= 0}
                    onClick={() => handleApplyAnnualMultiplier(12)}
                    className="px-2 py-0.5 rounded-md border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#111C2E] hover:border-[#2563EB] text-[11px] font-medium text-[#334155] dark:text-slate-300 transition-colors disabled:opacity-40"
                  >
                    12× monthly
                  </button>
                </div>
              </div>
            </div>

            {draftSavings && (liveMonthlyMinor > 0 || liveAnnualMinor > 0) && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs tabular-nums ${
                  annualExceedsMonthlyYear
                    ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-200'
                    : draftSavings.savingsMinor > 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                      : 'bg-white dark:bg-[#111C2E] border-[#DCE4F0] dark:border-slate-800 text-[#475569] dark:text-slate-300'
                }`}
              >
                <div className="flex items-center gap-2">
                  {draftSavings.savingsMinor > 0 ? (
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Info className="w-3.5 h-3.5 shrink-0" />
                  )}
                  {annualExceedsMonthlyYear ? (
                    <span>
                      Annual amount is higher than 12 monthly payments (
                      {formatMoney(draftSavings.fullYearMinor, draftCurrencySymbol)}).
                    </span>
                  ) : draftSavings.savingsMinor > 0 ? (
                    <span>
                      Annual billing saves{' '}
                      <strong>{formatMoney(draftSavings.savingsMinor, draftCurrencySymbol)}/yr</strong>{' '}
                      ({draftSavings.savingsPct}% off
                      {draftSavings.monthsFree > 0 ? ` · ~${draftSavings.monthsFree} mo free` : ''})
                    </span>
                  ) : (
                    <span>No annual discount configured — billed at standard 12-month rate.</span>
                  )}
                </div>
                {liveAnnualMinor > 0 && (
                  <span className="font-semibold">
                    Effective: {formatMoney(draftSavings.effectiveMonthlyMinor, draftCurrencySymbol)}/mo
                  </span>
                )}
              </div>
            )}

            <div className="pt-1 border-t border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334155] dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(planDraft.isCustomPricing)}
                  onChange={(e) =>
                    onPlanDraftChange({
                      ...planDraft,
                      isCustomPricing: e.target.checked,
                    })
                  }
                  className="rounded border-[#DCE4F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                />
                Custom Quote Pricing (Talk to Sales instead of self-serve checkout when price is 0)
              </label>
            </div>
          </div>

          {/* Trial & Grace Period */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
                Trial Days
              </label>
              <input
                type="number"
                min="0"
                max="90"
                value={planDraft.trialDays}
                onChange={(e) =>
                  onPlanDraftChange({
                    ...planDraft,
                    trialDays: Math.max(0, Math.min(90, Number.parseInt(e.target.value || '0', 10) || 0)),
                  })
                }
                className="w-full px-3.5 py-2 text-sm tabular-nums border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5">
                Grace Period Days
              </label>
              <input
                type="number"
                min="0"
                max="60"
                value={planDraft.gracePeriodDays}
                onChange={(e) =>
                  onPlanDraftChange({
                    ...planDraft,
                    gracePeriodDays: Math.max(0, Math.min(60, Number.parseInt(e.target.value || '0', 10) || 0)),
                  })
                }
                className="w-full px-3.5 py-2 text-sm tabular-nums border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
              />
            </div>
          </div>

          {/* Usage Limits */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400 mb-2.5">
              Usage Limits (Leave Blank for Unlimited)
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-slate-400 mb-1">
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
                  className="w-full px-3 py-1.5 text-sm tabular-nums border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-slate-400 mb-1">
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
                  className="w-full px-3 py-1.5 text-sm tabular-nums border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-slate-400 mb-1">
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
                  className="w-full px-3 py-1.5 text-sm tabular-nums border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-slate-400 mb-1">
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
                  className="w-full px-3 py-1.5 text-sm tabular-nums border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-slate-400 mb-1">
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
                  className="w-full px-3 py-1.5 text-sm tabular-nums border border-[#DCE4F0] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 focus:bg-white dark:focus:bg-[#111C2E]"
                />
              </div>
            </div>
          </div>

          {/* Entitled Features */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400 mb-2.5">
              Entitled Features
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {FEATURE_CATALOG.map((feat) => {
                const checked = Boolean(planDraft.features?.[feat.key]);
                return (
                  <label
                    key={feat.key}
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'border-blue-200 dark:border-blue-800/70 bg-blue-50/50 dark:bg-blue-950/25'
                        : 'border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320]/60 hover:border-[#CBD5E1] dark:hover:border-slate-700'
                    }`}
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
                      className="mt-0.5 rounded border-[#DCE4F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#0F172A] dark:text-slate-100">
                        {feat.label}
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-slate-400">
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
