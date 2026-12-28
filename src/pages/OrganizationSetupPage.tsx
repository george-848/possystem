import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Globe2,
  Loader2,
  LogOut,
  Minus,
  Monitor,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  Users,
  X,
} from 'lucide-react';
import { SkymaxLogo } from '../components/SkymaxLogo';
import { useAuth } from '../contexts/AuthContext';
import { useEntitlements } from '../contexts/EntitlementContext';
import { useToast } from '../contexts/ToastContext';
import {
  FEATURE_CATALOG,
  formatPlanProductLimit,
  getIncrementalPlanFeatures,
  getPlanAnnualSavings,
  getPlanPriceMinor,
} from '../lib/entitlements';
import { formatMoney } from '../lib/money';
import { registerTenantBusiness } from '../services/saasService';
import type { BillingCycle } from '../types/pos';

type SelectablePlanId = 'starter' | 'professional' | 'business' | 'enterprise';

interface CountryPreset {
  code: string;
  country: string;
  currency: string;
  currencySymbol: string;
  taxRatePct: string;
  taxLabel: string;
  timezone: string;
}

const COUNTRY_PRESETS: CountryPreset[] = [
  {
    code: 'GH',
    country: 'Ghana',
    currency: 'GHS',
    currencySymbol: 'GH₵',
    taxRatePct: '15',
    taxLabel: 'VAT / NHIL',
    timezone: 'Africa/Accra',
  },
  {
    code: 'NG',
    country: 'Nigeria',
    currency: 'NGN',
    currencySymbol: '₦',
    taxRatePct: '7.5',
    taxLabel: 'VAT',
    timezone: 'Africa/Lagos',
  },
  {
    code: 'KE',
    country: 'Kenya',
    currency: 'KES',
    currencySymbol: 'KSh',
    taxRatePct: '16',
    taxLabel: 'VAT',
    timezone: 'Africa/Nairobi',
  },
  {
    code: 'ZA',
    country: 'South Africa',
    currency: 'ZAR',
    currencySymbol: 'R',
    taxRatePct: '15',
    taxLabel: 'VAT',
    timezone: 'Africa/Johannesburg',
  },
  {
    code: 'GB',
    country: 'United Kingdom',
    currency: 'GBP',
    currencySymbol: '£',
    taxRatePct: '20',
    taxLabel: 'VAT',
    timezone: 'Europe/London',
  },
  {
    code: 'US',
    country: 'United States',
    currency: 'USD',
    currencySymbol: '$',
    taxRatePct: '0',
    taxLabel: 'Sales Tax',
    timezone: 'America/New_York',
  },
  {
    code: 'EU',
    country: 'European Union',
    currency: 'EUR',
    currencySymbol: '€',
    taxRatePct: '20',
    taxLabel: 'VAT',
    timezone: 'Europe/Berlin',
  },
];

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 text-sm bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#DCE4F0] dark:border-slate-700 rounded-lg text-[#0F172A] dark:text-slate-100 placeholder:text-[#94A3B8] dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-[#0F172A] focus:border-[#2563EB] focus:ring-2 focus:ring-blue-500/20 transition-colors';

const LABEL_CLASS = 'block text-xs font-semibold text-[#334155] dark:text-slate-200 mb-1.5';

function formatLimitCount(val: number | null | undefined): string {
  return val !== null && val !== undefined ? val.toLocaleString() : 'Unlimited';
}

export function OrganizationSetupPage() {
  const {
    firebaseUser,
    userProfile,
    pendingInvitation,
    isSuperAdmin,
    logout,
  } = useAuth();
  const { plans, isPlatformAdmin, memberships } = useEntitlements();
  const { notify } = useToast();
  const navigate = useNavigate();

  const hasOwnedMembership = memberships.some((m) => m.isOwner && m.status === 'active');
  const isBlockedExistingStaff = Boolean(
    pendingInvitation ||
      (userProfile && !isSuperAdmin && !isPlatformAdmin && !hasOwnedMembership)
  );

  const [businessName, setBusinessName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [email, setEmail] = useState(firebaseUser?.email || '');

  useEffect(() => {
    if (!email && firebaseUser?.email) {
      setEmail(firebaseUser.email);
    }
  }, [email, firebaseUser?.email]);

  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [selectedPresetCode, setSelectedPresetCode] = useState('GH');
  const [country, setCountry] = useState('Ghana');
  const [currency, setCurrency] = useState('GHS');
  const [currencySymbol, setCurrencySymbol] = useState('GH₵');
  const [timezone, setTimezone] = useState('Africa/Accra');
  const [taxRatePct, setTaxRatePct] = useState('15');
  const [taxLabel, setTaxLabel] = useState('VAT / NHIL');

  const [branchName, setBranchName] = useState('Head Office Flagship Store');
  const [branchCity, setBranchCity] = useState('Accra');
  const [branchRegion, setBranchRegion] = useState('Greater Accra');
  const [planId, setPlanId] = useState<SelectablePlanId>('professional');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [seedStarterCategories, setSeedStarterCategories] = useState(true);
  const [showCompareMatrix, setShowCompareMatrix] = useState(false);
  const [showTailoredModal, setShowTailoredModal] = useState(false);
  const [quoteNotes, setQuoteNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const trialPlans = useMemo(
    () => plans.filter((p) => p.status !== 'archived' && !p.isCustomPricing),
    [plans]
  );

  const tailoredPlan = useMemo(
    () => plans.find((p) => p.status !== 'archived' && p.isCustomPricing) || null,
    [plans]
  );

  const matrixPlans = useMemo(
    () => (tailoredPlan ? [...trialPlans, tailoredPlan] : trialPlans),
    [trialPlans, tailoredPlan]
  );

  useEffect(() => {
    if (trialPlans.length > 0 && !trialPlans.some((p) => p.planId === planId)) {
      const preferred =
        trialPlans.find((p) => p.planId === 'professional') || trialPlans[0];
      setPlanId(preferred.planId as SelectablePlanId);
    }
  }, [trialPlans, planId]);

  const maxAnnualSavingsPct = useMemo(
    () =>
      trialPlans.reduce(
        (max, p) => Math.max(max, getPlanAnnualSavings(p).savingsPct),
        0
      ),
    [trialPlans]
  );

  const selectedPlan = useMemo(
    () => trialPlans.find((p) => p.planId === planId) || trialPlans[0] || null,
    [trialPlans, planId]
  );

  const selectedPlanSavings = selectedPlan ? getPlanAnnualSavings(selectedPlan) : null;
  const selectedPlanSymbol = selectedPlan?.currency === 'USD' ? '$' : 'GH₵';
  const selectedPlanPriceMinor = selectedPlan
    ? getPlanPriceMinor(selectedPlan, billingCycle)
    : 0;
  const selectedTrialDays = selectedPlan?.trialDays && selectedPlan.trialDays > 0
    ? selectedPlan.trialDays
    : 14;

  const handleApplyCountryPreset = (code: string) => {
    setSelectedPresetCode(code);
    if (code === 'CUSTOM') return;
    const preset = COUNTRY_PRESETS.find((p) => p.code === code);
    if (!preset) return;
    setCountry(preset.country);
    setCurrency(preset.currency);
    setCurrencySymbol(preset.currencySymbol);
    setTaxRatePct(preset.taxRatePct);
    setTaxLabel(preset.taxLabel);
    setTimezone(preset.timezone);
  };

  const handleCopyTailoredBrief = async () => {
    const lines = [
      `Plan Inquiry: ${tailoredPlan?.name || 'Tailored'} Enterprise`,
      `Billing Cycle Preference: ${billingCycle}`,
      `Business Name: ${businessName.trim() || '(Not provided)'}`,
      `Contact Email: ${email.trim() || firebaseUser?.email || '(Not provided)'}`,
      `Phone: ${phone.trim() || '(Not provided)'}`,
      `Country: ${country.trim() || '(Not provided)'}`,
      `Notes: ${quoteNotes.trim() || 'Interested in custom branches, deployment, and pricing.'}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      notify('success', 'Inquiry Copied', 'Custom quote summary copied to your clipboard.');
    } catch {
      notify('error', 'Copy Failed', 'Unable to copy automatically. Select and copy the details manually.');
    }
  };

  useEffect(() => {
    if (!showTailoredModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowTailoredModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showTailoredModal]);

  useEffect(() => {
    if (!firebaseUser) {
      navigate('/login', { replace: true });
    }
  }, [firebaseUser, navigate]);

  if (!firebaseUser) {
    return null;
  }

  if (isBlockedExistingStaff) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1320] flex items-center justify-center p-5">
        <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl shadow-sm p-8 max-w-md w-full text-center">
          <span className="w-12 h-12 rounded-xl bg-gradient-to-br from-rose-500 to-red-600 text-white shadow-sm shadow-rose-600/25 flex items-center justify-center mx-auto mb-4">
            <ShieldAlert className="w-6 h-6" />
          </span>
          <h2 className="text-lg font-bold text-[#0F172A] dark:text-white">
            Business Owner Access Required
          </h2>
          <p className="text-sm text-[#64748B] dark:text-slate-400 mt-1.5 leading-relaxed">
            Only Business Owners (Super Admins) or Platform Administrators can register a new business workspace.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            {userProfile && (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Workspace
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBlockedExistingStaff) {
      notify(
        'error',
        'Access Restricted',
        'Only Business Owners (Super Admins) or Platform Administrators can create a new business.'
      );
      return;
    }
    setSubmitting(true);
    try {
      const taxBps = Math.round(Number.parseFloat(taxRatePct || '0') * 100);
      await registerTenantBusiness({
        businessName,
        registrationNumber,
        email,
        phone,
        address,
        country,
        currency,
        currencySymbol,
        timezone,
        defaultTaxRateBps: Number.isFinite(taxBps) ? taxBps : 0,
        taxLabel,
        branchName,
        branchCity,
        branchRegion,
        branchAddress: address,
        branchPhone: phone,
        planId,
        billingCycle,
        seedStarterCategories,
      });
      notify(
        'success',
        'Business Workspace Created',
        `Your workspace is ready on the ${selectedPlan?.name || 'Starter'} (${billingCycle}) ${selectedTrialDays}-day free trial.`
      );
      navigate('/dashboard');
    } catch (err) {
      notify(
        'error',
        'Setup Failed',
        err instanceof Error ? err.message : 'Unable to register retail business.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1320] text-[#0F172A] dark:text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-white/95 dark:bg-[#111C2E]/95 border-b border-[#DCE4F0] dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <SkymaxLogo className="h-9 w-auto max-w-[100px] shrink-0" roundedClassName="rounded-lg" />
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-white truncate">
                Register New Business
              </h1>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                Signed in as{' '}
                {firebaseUser?.displayName
                  ? `${firebaseUser.displayName} · ${firebaseUser.email}`
                  : firebaseUser?.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {userProfile && (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Back to Workspace</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-10">
          {/* STEP 1: PACKAGE SELECTION */}
          <section className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#2563EB] dark:text-blue-400">
                  Step 1 of 2 · Starting Package
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A] dark:text-white mt-1">
                  Choose the right plan for your store
                </h2>
                <p className="text-sm text-[#64748B] dark:text-slate-400 mt-1">
                  Start with a free {selectedTrialDays}-day trial on any package. No payment charged today.
                </p>
              </div>

              {/* Monthly / Annual Segmented Switch */}
              <div
                role="group"
                aria-label="Billing cycle"
                className="inline-flex items-center p-1 rounded-xl bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.04)] self-start md:self-auto"
              >
                <button
                  type="button"
                  aria-pressed={billingCycle === 'monthly'}
                  onClick={() => setBillingCycle('monthly')}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                    billingCycle === 'monthly'
                      ? 'bg-[#0F1F38] dark:bg-[#2563EB] text-white shadow-sm'
                      : 'text-[#64748B] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  aria-pressed={billingCycle === 'annual'}
                  onClick={() => setBillingCycle('annual')}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                    billingCycle === 'annual'
                      ? 'bg-[#0F1F38] dark:bg-[#2563EB] text-white shadow-sm'
                      : 'text-[#64748B] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  Annual
                  {maxAnnualSavingsPct > 0 && (
                    <span
                      className={`text-[11px] font-bold ${
                        billingCycle === 'annual'
                          ? 'text-emerald-300'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      Save {maxAnnualSavingsPct}%
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Responsive 4-Card Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
              {trialPlans.map((plan) => {
                const selected = planId === plan.planId;
                const isPopular = plan.planId === 'professional';
                const symbol = plan.currency === 'USD' ? '$' : 'GH₵';
                const displayPriceMinor = getPlanPriceMinor(plan, billingCycle);
                const savings = getPlanAnnualSavings(plan);
                const trialDays = plan.trialDays > 0 ? plan.trialDays : 14;
                const featureSummary = getIncrementalPlanFeatures(plan, trialPlans);

                return (
                  <button
                    key={plan.planId}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setPlanId(plan.planId as SelectablePlanId)}
                    className={`group relative flex flex-col text-left rounded-2xl overflow-hidden border transition-all duration-150 ${
                      selected
                        ? 'bg-white dark:bg-[#111C2E] border-[#2563EB] dark:border-blue-400 ring-2 ring-[#2563EB]/20 dark:ring-blue-400/25 shadow-lg shadow-blue-950/10'
                        : isPopular
                          ? 'bg-white dark:bg-[#111C2E] border-[#CBD5E1] dark:border-slate-700 hover:border-[#2563EB]/70 dark:hover:border-blue-500/70 shadow-sm'
                          : 'bg-white dark:bg-[#111C2E] border-[#DCE4F0] dark:border-slate-800 hover:border-[#94A3B8] dark:hover:border-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                    }`}
                  >
                    <div
                      className={`h-1.5 w-full transition-colors ${
                        selected
                          ? 'bg-gradient-to-r from-[#2563EB] to-[#0D9488]'
                          : isPopular
                            ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                            : 'bg-transparent group-hover:bg-slate-200 dark:group-hover:bg-slate-700'
                      }`}
                    />

                    <div className="p-5 flex-1 flex flex-col w-full">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                              {plan.name}
                            </h3>
                            {isPopular && (
                              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                                Popular
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 min-h-[2rem] leading-snug">
                            {plan.tagline}
                          </p>
                        </div>

                        <span
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                            selected
                              ? 'bg-[#2563EB] border-[#2563EB] text-white'
                              : 'border-[#CBD5E1] dark:border-slate-600 bg-white dark:bg-[#0B1320]'
                          }`}
                        >
                          {selected && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                      </div>

                      {/* Price Display */}
                      <div className="mt-4 pb-4 border-b border-[#E2E8F0] dark:border-slate-800">
                        <div className="flex items-baseline gap-1 tabular-nums">
                          <span className="text-3xl font-bold tracking-tight text-[#0F172A] dark:text-white">
                            {formatMoney(displayPriceMinor, symbol)}
                          </span>
                          <span className="text-xs font-semibold text-[#64748B] dark:text-slate-400">
                            /{billingCycle === 'annual' ? 'yr' : 'mo'}
                          </span>
                        </div>

                        {billingCycle === 'annual' ? (
                          <p className="text-[11px] mt-1.5 tabular-nums text-[#64748B] dark:text-slate-400 leading-snug">
                            <span className="font-semibold text-[#0F172A] dark:text-slate-200">
                              {formatMoney(savings.effectiveMonthlyMinor, symbol)}/mo
                            </span>{' '}
                            billed annually
                            {savings.savingsMinor > 0 && (
                              <span className="block text-emerald-700 dark:text-emerald-400 font-semibold mt-0.5">
                                Save {formatMoney(savings.savingsMinor, symbol)}/yr
                                {savings.savingsPct > 0 ? ` (${savings.savingsPct}% off)` : ''}
                              </span>
                            )}
                          </p>
                        ) : (
                          <p className="text-[11px] mt-1.5 tabular-nums text-[#64748B] dark:text-slate-400 leading-snug">
                            or{' '}
                            <span className="font-semibold text-[#0F172A] dark:text-slate-200">
                              {formatMoney(plan.annualPriceMinor, symbol)}/yr
                            </span>
                            {savings.savingsPct > 0 && (
                              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                {' '}· save {savings.savingsPct}%
                              </span>
                            )}
                            <span className="block mt-0.5">
                              {trialDays}-day free trial · {symbol}0.00 today
                            </span>
                          </p>
                        )}
                      </div>

                      {/* Limits Mini-Grid */}
                      <div className="grid grid-cols-3 gap-2 py-3.5 border-b border-[#E2E8F0] dark:border-slate-800">
                        <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] px-2 py-2 text-center">
                          <Store className="w-3.5 h-3.5 mx-auto text-[#64748B] dark:text-slate-400 mb-1" />
                          <p className="text-xs font-bold tabular-nums text-[#0F172A] dark:text-white leading-none">
                            {formatLimitCount(plan.limits.maxBranches)}
                          </p>
                          <p className="text-[10px] text-[#64748B] dark:text-slate-400 mt-1">
                            {plan.limits.maxBranches === 1 ? 'Branch' : 'Branches'}
                          </p>
                        </div>
                        <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] px-2 py-2 text-center">
                          <Users className="w-3.5 h-3.5 mx-auto text-[#64748B] dark:text-slate-400 mb-1" />
                          <p className="text-xs font-bold tabular-nums text-[#0F172A] dark:text-white leading-none">
                            {formatLimitCount(plan.limits.maxStaff)}
                          </p>
                          <p className="text-[10px] text-[#64748B] dark:text-slate-400 mt-1">
                            Users
                          </p>
                        </div>
                        <div className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1320] px-2 py-2 text-center">
                          <Monitor className="w-3.5 h-3.5 mx-auto text-[#64748B] dark:text-slate-400 mb-1" />
                          <p className="text-xs font-bold tabular-nums text-[#0F172A] dark:text-white leading-none">
                            {formatLimitCount(plan.limits.maxTerminals)}
                          </p>
                          <p className="text-[10px] text-[#64748B] dark:text-slate-400 mt-1">
                            Registers
                          </p>
                        </div>
                      </div>

                      {/* Features Checklist */}
                      <div className="pt-3.5 space-y-2 flex-1">
                        {featureSummary.includedFromPlanName && (
                          <p className="text-[11px] font-bold text-[#2563EB] dark:text-blue-400">
                            Everything in {featureSummary.includedFromPlanName}
                            {featureSummary.additionalFeatures.length > 0 ? ', plus:' : ''}
                          </p>
                        )}
                        <ul className="space-y-1.5">
                          {featureSummary.additionalFeatures.map((feat) => (
                            <li
                              key={feat.key}
                              className="text-xs text-[#334155] dark:text-slate-300 flex items-start gap-2 leading-snug"
                            >
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                              <span>{feat.label}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div
                        className={`mt-5 w-full py-2.5 rounded-xl text-center text-xs font-semibold transition-colors ${
                          selected
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-[#F1F5F9] dark:bg-slate-800/80 text-[#334155] dark:text-slate-200 group-hover:bg-[#E2E8F0] dark:group-hover:bg-slate-700'
                        }`}
                      >
                        {selected ? `Selected · ${plan.name}` : `Select ${plan.name}`}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Tailored Custom Enterprise Callout */}
            {tailoredPlan && (
              <div className="rounded-2xl border border-[#DCE4F0] dark:border-slate-800 bg-gradient-to-r from-[#0F1F38] via-[#142946] to-[#1E3352] text-white p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 text-sky-300 text-xs font-bold uppercase tracking-[0.1em]">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{tailoredPlan.name} · Custom Quote</span>
                  </div>
                  <h3 className="text-base sm:text-lg font-bold">
                    {tailoredPlan.tagline}
                  </h3>
                  <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                    {tailoredPlan.description}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowTailoredModal(true)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-[#0F1F38] hover:bg-sky-50 text-xs font-bold transition-colors whitespace-nowrap"
                  >
                    Request Custom Quote
                  </button>
                </div>
              </div>
            )}

            {/* Collapsible Side-by-Side Feature Comparison Matrix */}
            <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <button
                type="button"
                aria-expanded={showCompareMatrix}
                onClick={() => setShowCompareMatrix((prev) => !prev)}
                className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] dark:hover:bg-slate-900/50 transition-colors"
              >
                <div>
                  <span className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Compare all features across plans
                  </span>
                  <span className="block text-xs text-[#64748B] dark:text-slate-400">
                    Side-by-side breakdown of limits and modules across {matrixPlans.length} packages.
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400 shrink-0">
                  {showCompareMatrix ? 'Hide matrix' : 'Show matrix'}
                  {showCompareMatrix ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </span>
              </button>

              {showCompareMatrix && (
                <div className="border-t border-[#E2E8F0] dark:border-slate-800 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs min-w-[680px]">
                    <thead>
                      <tr className="bg-[#F8FAFC] dark:bg-slate-900/60 border-b border-[#E2E8F0] dark:border-slate-800">
                        <th className="py-3 px-4 font-bold text-[#334155] dark:text-slate-200 w-[260px]">
                          Capability / Limit
                        </th>
                        {matrixPlans.map((p) => {
                          const activeCol = p.planId === planId;
                          const sym = p.currency === 'USD' ? '$' : 'GH₵';
                          const pPrice = getPlanPriceMinor(p, billingCycle);
                          return (
                            <th
                              key={p.planId}
                              className={`py-3 px-3 text-center align-bottom ${
                                activeCol ? 'bg-blue-50/70 dark:bg-blue-950/35' : ''
                              }`}
                            >
                              <div className="font-bold text-[#0F172A] dark:text-white">
                                {p.name}
                              </div>
                              <div className="text-[11px] font-medium tabular-nums text-[#64748B] dark:text-slate-400 mt-0.5">
                                {p.isCustomPricing && pPrice <= 0
                                  ? 'Custom'
                                  : `${formatMoney(pPrice, sym)}/${billingCycle === 'annual' ? 'yr' : 'mo'}`}
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                      {[
                        {
                          label: 'Branches',
                          render: (p: (typeof matrixPlans)[number]) => formatLimitCount(p.limits.maxBranches),
                        },
                        {
                          label: 'Staff Accounts',
                          render: (p: (typeof matrixPlans)[number]) => formatLimitCount(p.limits.maxStaff),
                        },
                        {
                          label: 'POS Registers',
                          render: (p: (typeof matrixPlans)[number]) => formatLimitCount(p.limits.maxTerminals),
                        },
                        {
                          label: 'Products / SKUs',
                          render: (p: (typeof matrixPlans)[number]) => formatPlanProductLimit(p.limits),
                        },
                        {
                          label: 'Free Trial',
                          render: (p: (typeof matrixPlans)[number]) =>
                            `${p.trialDays > 0 ? p.trialDays : 14} days`,
                        },
                      ].map((row) => (
                        <tr key={row.label}>
                          <td className="py-2.5 px-4 font-semibold text-[#334155] dark:text-slate-200">
                            {row.label}
                          </td>
                          {matrixPlans.map((p) => (
                            <td
                              key={p.planId}
                              className={`py-2.5 px-3 text-center tabular-nums font-medium text-[#0F172A] dark:text-slate-100 ${
                                p.planId === planId ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                              }`}
                            >
                              {row.render(p)}
                            </td>
                          ))}
                        </tr>
                      ))}

                      {FEATURE_CATALOG.map((feat) => (
                        <tr key={feat.key}>
                          <td className="py-2.5 px-4">
                            <span className="font-medium text-[#334155] dark:text-slate-200">
                              {feat.label}
                            </span>
                          </td>
                          {matrixPlans.map((p) => {
                            const included = Boolean(p.features?.[feat.key]);
                            return (
                              <td
                                key={p.planId}
                                className={`py-2.5 px-3 text-center ${
                                  p.planId === planId ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                                }`}
                              >
                                {included ? (
                                  <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mx-auto" />
                                ) : (
                                  <Minus className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 mx-auto" />
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* STEP 2: BUSINESS DETAILS + STICKY SUMMARY */}
          <section className="space-y-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#2563EB] dark:text-blue-400">
                Step 2 of 2 · Workspace Setup
              </p>
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#0F172A] dark:text-white mt-1">
                Tell us about your business
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Form Cards */}
              <div className="lg:col-span-8 space-y-5">
                {/* Business Information */}
                <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6">
                  <div className="flex items-center gap-2.5 pb-4 mb-5 border-b border-[#E2E8F0] dark:border-slate-800">
                    <span className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                      <Building2 className="w-4 h-4" />
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                        Business Information
                      </h3>
                      <p className="text-xs text-[#64748B] dark:text-slate-400">
                        Displayed on receipts, reports, and your workspace profile.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="md:col-span-2">
                      <label className={LABEL_CLASS}>Business / Organization Name *</label>
                      <input
                        type="text"
                        required
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        placeholder="e.g., GoldCoast Retail Group Ltd"
                        className={INPUT_CLASS}
                      />
                    </div>

                    <div>
                      <label className={LABEL_CLASS}>Business Registration No.</label>
                      <input
                        type="text"
                        value={registrationNumber}
                        onChange={(e) => setRegistrationNumber(e.target.value)}
                        placeholder="CS123456789"
                        className={INPUT_CLASS}
                      />
                    </div>

                    <div>
                      <label className={LABEL_CLASS}>Official Contact Email</label>
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="hello@yourbusiness.com"
                        className={INPUT_CLASS}
                      />
                    </div>

                    <div>
                      <label className={LABEL_CLASS}>Phone Number</label>
                      <input
                        type="text"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+233 30 200 0000"
                        className={INPUT_CLASS}
                      />
                    </div>

                    <div>
                      <label className={LABEL_CLASS}>Country Preset</label>
                      <select
                        value={selectedPresetCode}
                        onChange={(e) => handleApplyCountryPreset(e.target.value)}
                        className={INPUT_CLASS}
                      >
                        {COUNTRY_PRESETS.map((preset) => (
                          <option key={preset.code} value={preset.code}>
                            {preset.country} ({preset.currency} · {preset.currencySymbol})
                          </option>
                        ))}
                        <option value="CUSTOM">Other / Custom Country</option>
                      </select>
                    </div>

                    {selectedPresetCode === 'CUSTOM' && (
                      <div className="md:col-span-2">
                        <label className={LABEL_CLASS}>Country Name *</label>
                        <input
                          type="text"
                          required
                          value={country}
                          onChange={(e) => setCountry(e.target.value)}
                          placeholder="Enter country name"
                          className={INPUT_CLASS}
                        />
                      </div>
                    )}

                    <div className="md:col-span-2">
                      <label className={LABEL_CLASS}>Head Office Address</label>
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Liberation Road, Airport Residential Area, Accra"
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>
                </div>

                {/* Currency, Tax & Locale */}
                <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-5 border-b border-[#E2E8F0] dark:border-slate-800">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                        <Globe2 className="w-4 h-4" />
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                          Currency, Tax & Locale
                        </h3>
                        <p className="text-xs text-[#64748B] dark:text-slate-400">
                          Auto-filled from your country preset — adjust any value anytime.
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                      Country: <strong className="text-[#0F172A] dark:text-white">{country}</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                    <div>
                      <label className={LABEL_CLASS}>Currency *</label>
                      <input
                        type="text"
                        required
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Symbol *</label>
                      <input
                        type="text"
                        required
                        value={currencySymbol}
                        onChange={(e) => setCurrencySymbol(e.target.value)}
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Tax Rate (%) *</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="50"
                        required
                        value={taxRatePct}
                        onChange={(e) => setTaxRatePct(e.target.value)}
                        className={`${INPUT_CLASS} tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Tax Label</label>
                      <input
                        type="text"
                        value={taxLabel}
                        onChange={(e) => setTaxLabel(e.target.value)}
                        placeholder="VAT"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <label className={LABEL_CLASS}>Timezone *</label>
                      <input
                        type="text"
                        required
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                        className={`${INPUT_CLASS} font-mono text-xs`}
                      />
                    </div>
                  </div>
                </div>

                {/* Primary Branch & Starter Catalog */}
                <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:p-6">
                  <div className="flex items-center gap-2.5 pb-4 mb-5 border-b border-[#E2E8F0] dark:border-slate-800">
                    <span className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <Store className="w-4 h-4" />
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                        First Store Branch
                      </h3>
                      <p className="text-xs text-[#64748B] dark:text-slate-400">
                        We will automatically set up its main warehouse and first POS register.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className={LABEL_CLASS}>Primary Branch Name *</label>
                      <input
                        type="text"
                        required
                        value={branchName}
                        onChange={(e) => setBranchName(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>City</label>
                      <input
                        type="text"
                        value={branchCity}
                        onChange={(e) => setBranchCity(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Region</label>
                      <input
                        type="text"
                        value={branchRegion}
                        onChange={(e) => setBranchRegion(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>

                  <label className="mt-5 flex items-start gap-3 rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1320] p-3.5 cursor-pointer hover:border-[#CBD5E1] dark:hover:border-slate-700 transition-colors">
                    <input
                      type="checkbox"
                      checked={seedStarterCategories}
                      onChange={(e) => setSeedStarterCategories(e.target.checked)}
                      className="mt-0.5 rounded border-[#DCE4F0] dark:border-slate-600 bg-white dark:bg-[#0B1320] text-[#2563EB] accent-[#2563EB] focus:ring-[#2563EB]"
                    />
                    <span className="text-xs text-[#334155] dark:text-slate-300 leading-relaxed">
                      <strong className="text-[#0F172A] dark:text-white font-semibold">
                        Add starter product categories
                      </strong>
                      <span className="block text-[#64748B] dark:text-slate-400 mt-0.5">
                        Pre-populates Beverages & Drinks, Groceries & Pantry, Electronics & Accessories, Personal Care, and Household Supplies.
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              {/* Right Sticky Trial Summary */}
              <aside className="lg:col-span-4 lg:sticky lg:top-24">
                <div className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
                  <div className="bg-gradient-to-br from-[#0F1F38] to-[#1E3352] px-5 py-5 text-white">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-sky-300">
                        Trial Summary
                      </p>
                      <span className="text-[11px] font-semibold text-emerald-300">
                        {selectedTrialDays} days free
                      </span>
                    </div>
                    <h3 className="text-xl font-bold mt-1.5">
                      {selectedPlan?.name || 'Professional'} Plan
                    </h3>
                    <p className="text-xs text-slate-300 mt-0.5 capitalize">
                      {billingCycle} billing selected
                    </p>

                    <div className="mt-4 pt-4 border-t border-white/15 flex items-baseline justify-between gap-2">
                      <span className="text-xs text-slate-300">Due today</span>
                      <span className="text-2xl font-bold tabular-nums">
                        {selectedPlanSymbol}0.00
                      </span>
                    </div>
                  </div>

                  <div className="p-5 space-y-4">
                    <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 p-3.5 space-y-1.5 text-xs tabular-nums">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#64748B] dark:text-slate-400">
                          After {selectedTrialDays}-day trial
                        </span>
                        <span className="font-bold text-[#0F172A] dark:text-white">
                          {formatMoney(selectedPlanPriceMinor, selectedPlanSymbol)}/
                          {billingCycle === 'annual' ? 'yr' : 'mo'}
                        </span>
                      </div>
                      {billingCycle === 'annual' && selectedPlanSavings && (
                        <>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-slate-400">
                            <span>Effective monthly</span>
                            <span>
                              {formatMoney(selectedPlanSavings.effectiveMonthlyMinor, selectedPlanSymbol)}/mo
                            </span>
                          </div>
                          {selectedPlanSavings.savingsMinor > 0 && (
                            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              <span>Annual savings</span>
                              <span>
                                -{formatMoney(selectedPlanSavings.savingsMinor, selectedPlanSymbol)} ({selectedPlanSavings.savingsPct}%)
                              </span>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[#64748B] dark:text-slate-400">Business</span>
                        <span className="font-semibold text-[#0F172A] dark:text-white truncate max-w-[180px]">
                          {businessName.trim() || 'Not entered yet'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[#64748B] dark:text-slate-400">Locale</span>
                        <span className="font-semibold text-[#0F172A] dark:text-white truncate max-w-[180px]">
                          {country} · {currency}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[#64748B] dark:text-slate-400">First branch</span>
                        <span className="font-semibold text-[#0F172A] dark:text-white truncate max-w-[180px]">
                          {branchName.trim() || 'Head Office'}
                        </span>
                      </div>
                      {selectedPlan && (
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-[#64748B] dark:text-slate-400">Capacity</span>
                          <span className="font-semibold text-[#0F172A] dark:text-white tabular-nums">
                            {formatLimitCount(selectedPlan.limits.maxBranches)} br ·{' '}
                            {formatLimitCount(selectedPlan.limits.maxStaff)} users
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-[#E2E8F0] dark:border-slate-800 space-y-2">
                      <div className="flex items-center gap-2 text-xs text-[#475569] dark:text-slate-300">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>No card required to start trial</span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-[#475569] dark:text-slate-300">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>Switch plans or billing cycle anytime</span>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold shadow-sm shadow-blue-600/20 transition-colors disabled:opacity-50"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Creating Workspace...
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          Create Business & Start Trial
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </aside>
            </div>
          </section>
        </form>
      </main>

      {/* Tailored Custom Quote Modal */}
      {showTailoredModal && tailoredPlan && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1320]/70 flex items-center justify-center p-4"
          onClick={() => setShowTailoredModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#111C2E] border border-[#DCE4F0] dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden"
          >
            <div className="bg-gradient-to-br from-[#0F1F38] to-[#1E3352] px-6 py-5 text-white flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-sky-300">
                  Custom Enterprise Quote
                </p>
                <h2 className="text-lg font-bold mt-1">{tailoredPlan.name} Plan</h2>
                <p className="text-xs text-slate-300 mt-0.5">{tailoredPlan.tagline}</p>
              </div>
              <button
                type="button"
                aria-label="Close custom quote dialog"
                onClick={() => setShowTailoredModal(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B1320] border border-[#E2E8F0] dark:border-slate-800 p-3.5 text-xs space-y-1.5">
                <p className="font-semibold text-[#0F172A] dark:text-white">
                  What is included in {tailoredPlan.name}
                </p>
                <p className="text-[#64748B] dark:text-slate-400 leading-relaxed">
                  {tailoredPlan.description}
                </p>
              </div>

              <div>
                <label className={LABEL_CLASS}>Tell us about your requirements</label>
                <textarea
                  rows={3}
                  value={quoteNotes}
                  onChange={(e) => setQuoteNotes(e.target.value)}
                  placeholder="Number of branches, staff size, ERP integrations, or dedicated hosting needs..."
                  className={INPUT_CLASS}
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0] dark:border-slate-800">
                {userProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowTailoredModal(false);
                      navigate('/billing');
                    }}
                    className="px-4 py-2 rounded-lg border border-[#DCE4F0] dark:border-slate-700 bg-white dark:bg-[#0B1320] hover:border-[#2563EB] text-xs font-semibold text-[#334155] dark:text-slate-200 transition-colors"
                  >
                    Open Billing Support
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopyTailoredBrief()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy Quote Brief
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
